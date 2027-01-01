// Réglages LoL : enregistrer ceux d'un compte, les modifier, les appliquer aux autres, remettre
// d'anciens réglages. LoL n'est écrit que par #write, appelé par un clic (apply, putBack) ou, si
// l'utilisateur a activé l'automatique, par #automate sur les comptes qu'il n'a pas exclus.
// Sans dépendance à Electron : tests/lolSettings le fait tourner contre un faux client.
// Protections reprises de lol-config-sync (MIT), voir THIRD_PARTY_NOTICES.md.

const { EventEmitter } = require('events');
const league = require('./leagueClient.cjs');
const { filterPortable, isUsable, buildPatch, isEmptyPatch, patchKeys, describeChanges } = require('./settings.cjs');
const { buildPage, editSettings, undoEdit, hasConflicts } = require('./page.cjs');

const DEFAULT_TIMINGS = {
  pollMs: 2000,
  // Après une connexion, le client peut encore renvoyer les réglages du compte précédent
  settleMs: 5000,
  verifyMs: 500,
  // Modifications rapprochées : une seule application automatique pour toutes
  autoDelayMs: 3000,
  // Au-delà sans rien changer, la modification suivante commence une nouvelle version
  seriesMs: 30 * 60 * 1000
};

// Seules phases où l'on touche aux réglages : LoL ouvert, hors file, sélection et partie
const OPEN_PHASES = new Set(['None', 'Lobby']);

// Pourquoi les boutons sont inactifs
const BLOCKED = {
  starting: 'Recherche de LoL en cours.',
  'lol-not-found': 'League of Legends est introuvable.',
  'lol-closed': "Ouvre LoL d'abord.",
  'unknown-account': "Ajoute d'abord ce compte à Savana.",
  settling: 'LoL charge les réglages.',
  'in-game': 'LoL est en file ou en partie.'
};
const READ_ONLY = 'Le fichier de réglages de LoL est en lecture seule.';
const NO_SETTINGS = "Enregistre d'abord les réglages d'un compte.";
const CONFLICT = 'Une touche est en double.';

/** Le moment ne convient plus (partie lancée, compte changé) : l'automatique réessaiera. */
const notNow = (message) => Object.assign(new Error(message), { notNow: true });

/** Erreur en clair : celles du client LoL nomment une requête, utile au journal seulement. */
const inPlain = (err) => {
  if (!(err instanceof league.LcuError)) return err;
  const message = err.status ? `LoL a renvoyé une erreur (HTTP ${err.status}).` : 'LoL ne répond plus.';
  return Object.assign(new Error(message, { cause: err }), { notNow: !err.status });
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const sameRiotId = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

class LolSettings extends EventEmitter {
  /**
   * @param {object} options
   * @param {object} options.store            voir store.cjs
   * @param {() => string|null} [options.locate]  dossier d'installation de LoL
   * @param {object} [options.timings]
   * @param {(message: string) => void} [options.log]
   */
  constructor({ store, locate = league.findInstallDir, timings = {}, log = () => {} }) {
    super();
    this.store = store;
    this.locate = locate;
    this.timings = { ...DEFAULT_TIMINGS, ...timings };
    this.log = log;
    this.accounts = [];     // comptes de la base Savana ouverte : { key, puuid, riotId }
    this.links = {};        // clé de compte -> PUUID du client LoL
    this.choices = { accounts: {}, automatic: {} }; // voir store.loadChoices
    this.mine = null;       // voir store.findMine
    this.mineView = null;   // ce que l'interface en affiche
    this.session = null;    // compte connecté dans LoL
    this.status = 'starting';
    this.readOnlyFile = null;
    this.busy = null;       // 'save' | 'apply' | 'put-back' | 'auto'
    this.editedAt = 0;      // dernière modification faite ici
    this.attempted = null;  // dernière situation où l'automatique a essayé, pour ne pas boucler
    this.autoRun = null;    // application automatique en cours
    this.autoResult = null; // ce qu'elle a donné, pour l'interface
    this.generation = 0;    // change dès que l'opération en cours n'est plus légitime
    this.lastSnapshot = '';
    this.lastLog = '';
  }

  // ---------- Interface ----------

  /** Comptes de la base Savana ouverte : les seuls concernés par tout le reste. */
  setAccounts(accounts) {
    this.accounts = accounts.filter(a => a?.key).map(({ key, puuid, riotId }) => ({ key, puuid, riotId }));
    if (this.session?.key && !this.accounts.some(a => a.key === this.session.key)) this.generation++;
    this.links = this.store.loadLinks();
    this.choices = this.store.loadChoices();
    this.#loadMine();
    this.#publish();
    this.#wake();
  }

  getState() {
    const blocked = this.status === 'ready' ? null : BLOCKED[this.status];
    const writeBlocked = blocked || (this.readOnlyFile ? READ_ONLY : null);
    return {
      connected: this.session ? { key: this.session.key, riotId: this.session.riotId } : null,
      readOnlyFile: this.readOnlyFile,
      busy: this.busy,
      mine: this.mineView,
      automatic: this.#isAutomatic(),
      excluded: this.#keys().filter(key => this.choices.accounts[key]?.excluded),
      autoResult: this.autoResult,
      // Raison d'inactivité de chaque action, null = possible
      blocked: { save: blocked, apply: writeBlocked || this.#applyBlocked(), putBack: writeBlocked }
    };
  }

  /** Clé du compte connecté à LoL, relue maintenant. null si LoL est fermé, occupé ou sur un compte inconnu. */
  async connectedKey() {
    await this.ticking;
    if (this.busy === 'auto') await this.autoRun;
    if (this.busy) return null;
    await this.tick();
    return this.session?.key || null;
  }

  /** Anciens réglages d'un compte, du plus récent au plus ancien, l'état d'origine en dernier. */
  history(key) {
    const account = this.accounts.find(a => a.key === key);
    const puuid = this.session?.key === key ? this.session.puuid : this.links[key] || account?.puuid;
    if (!account || !puuid) return [];
    const backups = this.store.listBackups(puuid);
    return backups.map(({ id, savedAt, action, patch, settings }, index) => ({
      id,
      savedAt,
      action: action || null,
      changes: this.#changesOf(settings, patch, backups.slice(0, index).reverse())
    }));
  }

  /** « Mes réglages » deviennent ceux du compte connecté. La version précédente est gardée. */
  save() {
    return this.#run('save', async ({ lcu, session, check }) => {
      const raw = await lcu.readSettings();
      await check();
      if (!isUsable(raw)) throw new Error('LoL a renvoyé des réglages incomplets, réessaie.');
      const settings = filterPortable(raw);
      const mine = this.store.findMine(this.#keys());
      if (mine && JSON.stringify(mine.current.settings) === JSON.stringify(settings)) return { type: 'unchanged' };
      this.#saveMine(mine, { savedAt: new Date().toISOString(), riotId: session.riotId, settings });
      return { type: 'saved' };
    });
  }

  /** Reprend une version précédente de « Mes réglages ». N'écrit rien dans LoL. */
  useVersion(savedAt) {
    if (this.busy && this.busy !== 'auto') throw new Error('Une opération est déjà en cours.');
    const mine = this.store.findMine(this.#keys());
    const version = mine?.previous.find(v => v.savedAt === savedAt);
    if (!version) throw new Error('Version introuvable.');
    this.#saveMine({ ...mine, previous: mine.previous.filter(v => v !== version) }, version);
    this.#changed();
  }

  /** « Mes réglages » rangés pour la page, voir page.cjs. null si rien n'est enregistré. */
  page() {
    return this.mine && buildPage(this.mine.current.settings, this.mine.edits);
  }

  /** Change un réglage de « Mes réglages ». N'écrit rien dans LoL. */
  edit(id, change) {
    this.#edit((settings, edits) => editSettings(settings, edits, id, change));
    return this.page();
  }

  /** Annule la modification d'un réglage, pas encore appliquée. */
  undo(id) {
    this.#edit((settings, edits) => undoEdit(settings, edits, id));
    return this.page();
  }

  /** Active ou coupe l'application automatique. Coupée tant que l'utilisateur ne l'a pas demandée. */
  setAutomatic(on) {
    if (!this.mine) throw new Error(NO_SETTINGS);
    this.store.saveAutomatic(this.mine.id, !!on);
    this.#choicesChanged();
  }

  /** Exclut un compte de l'automatique, ou l'y remet. */
  setExcluded(key, excluded) {
    if (!this.#keys().includes(key)) throw new Error('Compte introuvable.');
    this.store.saveAccount(key, { excluded: !!excluded });
    this.#choicesChanged();
  }

  /** Écrit « Mes réglages » sur le compte connecté. */
  apply() {
    return this.#run('apply', context => this.#applyMine(context, 'apply'));
  }

  /**
   * Remet d'anciens réglages sur le compte dont ils viennent. Avec l'automatique, ce compte en est
   * exclu : sinon sa prochaine connexion effacerait ce qui vient d'être remis.
   */
  putBack(key, id) {
    return this.#run('put-back', async (context) => {
      if (context.session.key !== key) throw new Error("Connecte d'abord ce compte à LoL.");
      const backup = this.store.loadBackup(context.session.puuid, id);
      if (!isUsable(backup?.settings)) throw new Error('Ces anciens réglages sont illisibles.');
      const excluded = this.#isAutomatic() && !this.choices.accounts[key]?.excluded;
      if (excluded) this.setExcluded(key, true);
      try {
        return { ...await this.#write(context, backup.settings, 'put-back'), excluded };
      } catch (err) {
        if (excluded && !err.partial) this.setExcluded(key, false);
        throw err;
      }
    });
  }

  // ---------- Suivi de LoL (lecture seule) ----------

  start() {
    if (this.running) return;
    this.running = true;
    this.#loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.generation++;
  }

  async #loop() {
    await this.tick();
    if (this.running) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.#loop(), this.timings.pollMs);
    }
  }

  #wake() {
    if (!this.running || this.ticking) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#loop(), 0);
  }

  async tick() {
    if (!this.busy) {
      this.ticking ??= this.#poll().finally(() => {
        this.ticking = null;
        this.#publish();
      });
      await this.ticking;
      if (!this.busy) this.#automate();
    }
    if (this.busy === 'auto') await this.autoRun;
  }

  /** Regarde qui est connecté et si l'on peut agir. Renvoie le client LoL s'il répond. */
  async #poll() {
    try {
      const installDir = this.locate();
      if (!installDir) return this.#disconnect('lol-not-found');
      this.readOnlyFile = league.findReadOnlySettingsFile(installDir);

      const lockfile = league.readLockfile(installDir);
      if (!lockfile) return this.#disconnect('lol-closed');
      const lcu = league.createLcuClient(lockfile);
      const me = await lcu.currentSummoner();
      if (!me) return this.#disconnect('lol-closed');

      if (this.session?.puuid !== me.puuid || this.session.lockId !== lockfile.id) {
        this.session = { ...me, lockId: lockfile.id, since: Date.now() };
      }
      this.session.key = this.#matchAccount(me);
      if (!this.session.key) this.status = 'unknown-account';
      else if (Date.now() - this.session.since < this.timings.settleMs || !(await lcu.isReady())) this.status = 'settling';
      else this.status = OPEN_PHASES.has(await lcu.phase()) ? 'ready' : 'in-game';
      return lcu;
    } catch (err) {
      // Client fermé ou en cours de démarrage : son lockfile peut traîner
      if (err.message !== this.lastLog) this.log(err.message);
      this.lastLog = err.message;
      return this.#disconnect('lol-closed');
    }
  }

  #disconnect(status) {
    this.session = null;
    this.status = status;
    return null;
  }

  /**
   * Le PUUID de la base vient de l'API web, chiffré par clé d'API : il peut différer de
   * celui du client. Le Riot ID fait alors le lien, et le PUUID du client est retenu
   * pour que ce lien survive à un changement de pseudo.
   */
  #matchAccount({ puuid, riotId }) {
    const match = this.accounts.find(a => this.links[a.key] === puuid)
      || this.accounts.find(a => a.puuid && a.puuid === puuid)
      || this.accounts.find(a => !this.links[a.key] && sameRiotId(a.riotId, riotId));
    if (!match) return null;
    if (this.links[match.key] !== puuid) {
      this.links[match.key] = puuid;
      try {
        this.store.saveAccount(match.key, { puuid });
      } catch (err) {
        this.log(`Lien du compte non enregistré : ${err.message}`);
      }
    }
    return match.key;
  }

  // ---------- Automatique ----------

  #isAutomatic() {
    return !!this.mine && this.choices.automatic[this.mine.id] === true;
  }

  /** La connexion et la version de « Mes réglages » : une seule tentative pour chaque couple. */
  #situation() {
    const { puuid, lockId, since } = this.session;
    return [puuid, lockId, since, this.mine.current.savedAt].join('|');
  }

  #isAutoDue() {
    return this.status === 'ready' && !this.readOnlyFile && this.#isAutomatic() && !this.#applyBlocked()
      && !this.choices.accounts[this.session.key]?.excluded
      && Date.now() - this.editedAt >= this.timings.autoDelayMs
      && this.attempted !== this.#situation();
  }

  /** Applique « Mes réglages » au compte connecté s'il y a lieu. Un échec attend la connexion ou la modification suivante. */
  #automate() {
    if (!this.#isAutoDue()) return;
    try {
      // Un autre Savana ouvert a pu changer les réglages ou exclure le compte
      this.choices = this.store.loadChoices();
      this.#setMine(this.store.findMine(this.#keys()));
    } catch (err) {
      return this.log(`auto : ${err.message}`);
    }
    if (!this.#isAutoDue()) return;
    const { riotId } = this.session;
    const situation = this.#situation();
    const report = (result) => { this.autoResult = { at: new Date().toISOString(), riotId, ...result }; };
    this.attempted = situation;
    this.autoRun = this.#run('auto', context => this.#applyMine(context, 'auto')).then(
      (result) => { if (result.type === 'written') report(result); },
      (err) => {
        if (err.notNow) this.attempted = null;
        else report({ type: 'error', error: err.message });
      }
    ).finally(() => {
      this.autoRun = null;
      this.#publish();
    });
  }

  #choicesChanged() {
    this.choices = this.store.loadChoices();
    this.#changed();
  }

  /** Un choix ou un réglage a changé : l'automatique a de nouveau une raison d'essayer. */
  #changed() {
    this.attempted = null;
    this.#publish();
    this.#wake();
  }

  // ---------- Opérations demandées ----------

  /** Une seule opération à la fois, sur un état de LoL relu au moment du clic. */
  async #run(name, action) {
    if (this.busy === 'auto') await this.autoRun;
    if (this.busy) throw new Error('Une opération est déjà en cours.');
    this.busy = name;
    this.#publish();
    try {
      await this.ticking;
      const lcu = await this.#poll();
      const { blocked } = this.getState();
      const reason = { save: blocked.save, apply: blocked.apply, auto: blocked.apply, 'put-back': blocked.putBack }[name];
      if (reason) throw notNow(reason);

      const session = this.session;
      const generation = this.generation;
      const check = async () => {
        const me = await lcu.currentSummoner();
        if (generation !== this.generation || me?.puuid !== session.puuid) {
          throw notNow('Le compte connecté à LoL a changé.');
        }
      };
      const riotId = session.riotId;
      return { riotId, ...await action({ lcu, session, check }) };
    } catch (err) {
      this.log(`${name} : ${(err.cause || err).message}`);
      throw inPlain(err);
    } finally {
      this.busy = null;
      this.#publish();
      this.#wake();
    }
  }

  /** « Mes réglages » sur le compte connecté. Réussi, leurs modifications ne sont plus en attente. */
  async #applyMine(context, action) {
    const mine = this.store.findMine(this.#keys());
    if (!mine) throw new Error(NO_SETTINGS);
    this.#setMine(mine);
    if (this.#applyBlocked()) throw new Error(this.#applyBlocked());
    const situation = this.#situation();
    const result = await this.#write(context, mine.current.settings, action, mine.current.savedAt);
    this.attempted = situation;
    const latest = this.store.findMine(this.#keys());
    if (latest?.current.savedAt === mine.current.savedAt && Object.keys(latest.edits || {}).length) {
      // Appliqués d'un clic, ils méritent leur version. Automatique : la série continue, sinon chaque changement en créerait une
      this.store.saveMine({ ...latest, edits: {}, series: action === 'apply' ? null : latest.series });
      this.#setMine(this.store.findMine(this.#keys()));
    }
    return result;
  }

  async #write({ lcu, session, check }, wanted, action, version = null) {
    // Le client a pu changer de compte ou lancer une partie depuis la lecture
    const checkWritable = async () => {
      if (!(await lcu.isReady()) || !OPEN_PHASES.has(await lcu.phase())) throw notNow(BLOCKED['in-game']);
      await check();
    };
    const read = async () => {
      const settings = await lcu.readSettings();
      await check();
      if (!isUsable(settings)) throw new Error('LoL a renvoyé des réglages incomplets, réessaie.');
      return settings;
    };

    const before = await read();
    let patch = buildPatch(wanted, before);
    if (isEmptyPatch(patch)) return { type: 'identical' };
    // Ce que LoL a déjà refusé de cette même version : l'automatique n'insiste pas à chaque connexion
    const known = this.store.loadChoices().accounts[session.key]?.refused;
    if (action === 'auto' && known?.version === version && patchKeys(patch).every(k => known.keys.includes(k))) return { type: 'identical' };
    const { count } = describeChanges(before, patch);

    await checkWritable();
    try {
      this.store.saveBackup(session.puuid, { action, patch, settings: before });
    } catch (err) {
      throw new Error(`Sauvegarde des réglages actuels impossible (${err.code || err.message}), rien n'a été modifié.`);
    }

    try {
      // Second passage : un raccourci de mode de jeu peut attendre que sa touche soit libérée par le premier
      for (let pass = 0; pass < 2 && !isEmptyPatch(patch); pass++) {
        if (Object.keys(patch.game).length) {
          await checkWritable();
          await lcu.patchGame(patch.game);
        }
        if (Object.keys(patch.input).length) {
          await checkWritable();
          await lcu.patchInput(patch.input);
        }
        await check();
        if ((await lcu.save()) === false) throw new Error("LoL n'a pas enregistré les réglages.");
        await sleep(this.timings.verifyMs);
        patch = buildPatch(wanted, await read());
      }
    } catch (err) {
      const { message, notNow: retry } = inPlain(err);
      throw Object.assign(new Error(`${message} Des réglages ont pu changer : remets les anciens.`, { cause: err }), { notNow: retry, partial: true });
    }

    const refused = patchKeys(patch);
    if (version && (refused.length || known)) this.store.saveAccount(session.key, { refused: refused.length ? { version, keys: refused } : undefined });
    if (refused.length) this.log(`${refused.length} réglage(s) refusé(s) par LoL : ${refused.slice(0, 10).join(', ')}`);
    return { type: 'written', count, refused: refused.length };
  }

  // ---------- Mes réglages ----------

  #keys() {
    return this.accounts.map(a => a.key);
  }

  #loadMine() {
    const keys = this.#keys();
    let mine = this.store.findMine(keys);
    if (!mine) {
      const legacy = this.store.legacyProfile(keys);
      if (legacy) {
        const { riotId } = this.accounts.find(a => a.key === legacy.key);
        this.#saveMine(null, { savedAt: legacy.savedAt, riotId, settings: legacy.settings });
        return;
      }
    } else if (keys.length !== mine.keys.length || keys.some(k => !mine.keys.includes(k))) {
      // Suit les ajouts et suppressions de comptes, pour rester reconnaissable
      mine = { ...mine, keys };
      this.store.saveMine(mine);
    }
    this.#setMine(mine);
  }

  #saveMine(old, current) {
    const previous = old ? [this.#asVersion(old), ...old.previous] : [];
    this.store.saveMine({ id: old?.id, keys: this.#keys(), current, previous, edits: current.edits });
    this.#setMine(this.store.findMine(this.#keys()));
  }

  /** Avec une touche en double, une version garde ses modifications : reprise, elle le signalera encore. */
  #asVersion({ current, edits = {} }) {
    const { edits: _old, ...version } = current;
    return hasConflicts(current.settings, edits) ? { ...version, edits } : version;
  }

  /**
   * Modifie « Mes réglages ». Une série de modifications ne crée qu'une version : celle d'avant la
   * première. Tout annuler rend la liste des versions telle qu'elle était.
   */
  #edit(change) {
    const mine = this.store.findMine(this.#keys());
    if (!mine) throw new Error(NO_SETTINGS);
    const { current, previous, edits = {} } = mine;
    const next = change(current.settings, edits);
    if (JSON.stringify(next.settings) === JSON.stringify(current.settings)) return;

    const now = Date.now();
    const ongoing = !!mine.series && mine.series.from === previous[0]?.savedAt && now - mine.series.at < this.timings.seriesMs;
    const versions = ongoing ? previous : [this.#asVersion(mine), ...previous];
    const undone = JSON.stringify(next.settings) === JSON.stringify(versions[0].settings);
    // Chaque état a sa date : c'est elle qui dit à l'automatique qu'il y a du nouveau
    const savedAt = new Date(Math.max(now, Date.parse(current.savedAt) + 1 || 0)).toISOString();
    this.store.saveMine(undone
      ? { ...mine, current: versions[0], previous: versions.slice(1), edits: next.edits, series: null }
      : { ...mine, current: { ...current, savedAt, settings: next.settings }, previous: versions, edits: next.edits, series: { from: versions[0].savedAt, at: now } });
    this.editedAt = now;
    this.#setMine(this.store.findMine(this.#keys()));
    this.#changed();
  }

  /** Pourquoi « Mes réglages » ne peuvent pas être appliqués, ou null. */
  #applyBlocked() {
    if (!this.mine) return NO_SETTINGS;
    return this.conflict ? CONFLICT : null;
  }

  #setMine(mine) {
    this.mine = mine;
    this.conflict = !!mine && hasConflicts(mine.current.settings, mine.edits);
    this.mineView = mine && {
      edited: Object.keys(mine.edits || {}).length,
      savedAt: mine.current.savedAt,
      riotId: mine.current.riotId,
      previous: mine.previous.map(({ savedAt, riotId, settings }) => ({
        savedAt, riotId, changes: describeChanges(settings, buildPatch(mine.current.settings, settings))
      }))
    };
  }

  /** Ce qu'une écriture a changé. Sauvegarde de la première version : déduit de la suivante, null si inconnu. */
  #changesOf(settings, patch, newer) {
    if (patch) return describeChanges(settings, patch);
    const next = newer.map(b => buildPatch(b.settings, settings)).find(p => !isEmptyPatch(p));
    return next ? describeChanges(settings, next) : null;
  }

  #publish() {
    const state = this.getState();
    const snapshot = JSON.stringify(state);
    if (snapshot === this.lastSnapshot) return;
    this.lastSnapshot = snapshot;
    this.emit('change', state);
  }
}

module.exports = { LolSettings };
