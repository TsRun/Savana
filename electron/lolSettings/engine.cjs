// Réglages LoL à la demande : enregistrer ceux d'un compte, les appliquer à un autre,
// remettre d'anciens réglages. Rien n'est écrit dans LoL en dehors de apply() et putBack().
// Sans dépendance à Electron : tests/lolSettings le fait tourner contre un faux client.
// Protections reprises de lol-config-sync (MIT), voir THIRD_PARTY_NOTICES.md.

const { EventEmitter } = require('events');
const league = require('./leagueClient.cjs');
const { filterPortable, isUsable, buildPatch, isEmptyPatch, patchKeys, describeChanges } = require('./settings.cjs');

const DEFAULT_TIMINGS = {
  pollMs: 2000,
  // Après une connexion, le client peut encore renvoyer les réglages du compte précédent
  settleMs: 5000,
  verifyMs: 500
};

// Seules phases où l'on touche aux réglages : LoL ouvert, hors file, sélection et partie
const OPEN_PHASES = new Set(['None', 'Lobby']);

// Pourquoi les boutons sont inactifs
const BLOCKED = {
  starting: 'Recherche de LoL en cours.',
  'lol-not-found': 'League of Legends est introuvable sur ce PC.',
  'lol-closed': "LoL n'est pas ouvert, ou aucun compte n'y est connecté.",
  'unknown-account': "Ce compte n'est pas dans Savana. Ajoute-le d'abord.",
  settling: 'LoL charge les réglages du compte, quelques secondes.',
  'in-game': 'LoL est en file, en sélection ou en partie. Reviens à l\'accueil ou au salon.'
};
const READ_ONLY = 'Le fichier de réglages de LoL est en lecture seule.';
const NO_SETTINGS = "Enregistre d'abord les réglages d'un compte.";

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
    this.mine = null;       // voir store.findMine
    this.mineView = null;   // ce que l'interface en affiche
    this.session = null;    // compte connecté dans LoL
    this.status = 'starting';
    this.readOnlyFile = null;
    this.busy = null;       // 'save' | 'apply' | 'put-back'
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
      // Raison d'inactivité de chaque action, null = possible
      blocked: { save: blocked, apply: writeBlocked || (this.mine ? null : NO_SETTINGS), putBack: writeBlocked }
    };
  }

  /** Clé du compte connecté à LoL, relue maintenant. null si LoL est fermé, occupé ou sur un compte inconnu. */
  async connectedKey() {
    await this.ticking;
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
    if (this.busy) throw new Error('Une opération est déjà en cours.');
    const mine = this.store.findMine(this.#keys());
    const version = mine?.previous.find(v => v.savedAt === savedAt);
    if (!version) throw new Error('Version introuvable.');
    this.#saveMine({ ...mine, previous: mine.previous.filter(v => v !== version) }, version);
    this.#publish();
  }

  /** Écrit « Mes réglages » sur le compte connecté. */
  apply() {
    return this.#run('apply', async (context) => {
      if (!this.mine) throw new Error(NO_SETTINGS);
      return this.#write(context, this.mine.current.settings, 'apply');
    });
  }

  /** Remet d'anciens réglages sur le compte dont ils viennent. */
  putBack(key, id) {
    return this.#run('put-back', async (context) => {
      if (context.session.key !== key) throw new Error("Connecte d'abord à LoL le compte dont viennent ces réglages.");
      const backup = this.store.loadBackup(context.session.puuid, id);
      if (!isUsable(backup?.settings)) throw new Error('Ces anciens réglages sont introuvables ou illisibles.');
      return this.#write(context, backup.settings, 'put-back');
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

  tick() {
    if (this.busy) return Promise.resolve();
    this.ticking ??= this.#poll().finally(() => {
      this.ticking = null;
      this.#publish();
    });
    return this.ticking;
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
        this.store.saveLink(match.key, puuid);
      } catch (err) {
        this.log(`Lien du compte non enregistré : ${err.message}`);
      }
    }
    return match.key;
  }

  // ---------- Opérations demandées ----------

  /** Une seule opération à la fois, sur un état de LoL relu au moment du clic. */
  async #run(name, action) {
    if (this.busy) throw new Error('Une opération est déjà en cours.');
    this.busy = name;
    this.#publish();
    try {
      await this.ticking;
      const lcu = await this.#poll();
      const { blocked } = this.getState();
      const reason = { save: blocked.save, apply: blocked.apply, 'put-back': blocked.putBack }[name];
      if (reason) throw new Error(reason);

      const session = this.session;
      const generation = this.generation;
      const check = async () => {
        const me = await lcu.currentSummoner();
        if (generation !== this.generation || me?.puuid !== session.puuid) {
          throw new Error('Le compte connecté à LoL a changé.');
        }
      };
      const riotId = session.riotId;
      return { riotId, ...await action({ lcu, session, check }) };
    } catch (err) {
      this.log(`${name} : ${err.message}`);
      throw err;
    } finally {
      this.busy = null;
      this.#publish();
      this.#wake();
    }
  }

  async #write({ lcu, session, check }, wanted, action) {
    // Le client a pu changer de compte ou lancer une partie depuis la lecture
    const checkWritable = async () => {
      if (!(await lcu.isReady()) || !OPEN_PHASES.has(await lcu.phase())) throw new Error(BLOCKED['in-game']);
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
      throw new Error(`${err.message} Une partie des réglages a pu être modifiée : les anciens sont dans l'historique.`);
    }

    const refused = patchKeys(patch);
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
    const previous = old ? [old.current, ...old.previous] : [];
    this.store.saveMine({ id: old?.id, keys: this.#keys(), current, previous });
    this.#setMine(this.store.findMine(this.#keys()));
  }

  #setMine(mine) {
    this.mine = mine;
    this.mineView = mine && {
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
