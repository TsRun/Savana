// Synchronisation des réglages LoL depuis un compte modèle.
// Sans dépendance à Electron : tests/lolSettings le fait tourner contre un faux client.
// Protections reprises de lol-config-sync (MIT), voir THIRD_PARTY_NOTICES.md.

const { EventEmitter } = require('events');
const league = require('./leagueClient.cjs');
const { filterPortable, isUsable, buildPatch, findRefused, isEmptyPatch } = require('./settings.cjs');

const DEFAULT_TIMINGS = {
  pollMs: 2000,
  // Après une connexion, le client peut encore renvoyer les réglages du compte précédent
  settleMs: 5000,
  // Le profil n'est mis à jour que si deux lectures espacées d'autant sont identiques
  debounceMs: 3000,
  verifyMs: 500,
  retryMs: 30000
};
const MAX_ATTEMPTS = 3;

// Seules phases où l'on écrit
const WRITE_PHASES = new Set(['None', 'Lobby']);
// Phases où les réglages du modèle peuvent être lus : tout sauf une partie en cours
const READ_PHASES = new Set([
  'None', 'Lobby', 'Matchmaking', 'ReadyCheck', 'ChampSelect', 'WaitingForStats', 'PreEndOfGame', 'EndOfGame'
]);

class Cancelled extends Error {}
class BackupError extends Error {}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const sameRiotId = (a, b) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

class SettingsSync extends EventEmitter {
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
    this.state = store.loadState();
    this.profile = store.loadProfile();
    this.accounts = [];     // comptes Savana : { key, puuid, riotId }
    this.session = null;    // compte connecté dans LoL
    this.status = 'idle';
    this.readOnlyFile = null;
    this.generation = 0;    // change dès qu'une écriture en cours n'est plus légitime
    this.lastSnapshot = '';
    this.lastLog = '';
  }

  // ---------- Commandes de l'interface ----------

  setAccounts(accounts) {
    this.accounts = accounts.filter(a => a?.key).map(({ key, puuid, riotId }) => ({ key, puuid, riotId }));
    // Compte retiré de Savana ou déconnexion de Savana pendant une écriture
    if (this.session?.key && !this.accounts.some(a => a.key === this.session.key)) this.#invalidate();
    this.#publish();
    this.#wake();
  }

  setModel(key) {
    const next = key || null;
    if (next === this.state.modelKey) return;
    this.#update(state => {
      state.modelKey = next;
      if (next) Object.assign(this.#entry(state, next), { excluded: false, restorePending: false });
    });
  }

  setExcluded(key, excluded) {
    if (key === this.state.modelKey) throw new Error('Le compte modèle ne peut pas être exclu');
    this.#update(state => Object.assign(this.#entry(state, key), { excluded: !!excluded, restorePending: false }));
  }

  /** Exclut le compte et lui rendra ses réglages d'origine dès qu'il est connecté et prêt. */
  requestRestore(key) {
    if (key === this.state.modelKey) throw new Error('Le compte modèle ne peut pas être restauré');
    if (!this.store.hasOriginal(this.state.accounts[key]?.puuid)) {
      throw new Error("Aucune sauvegarde d'origine pour ce compte");
    }
    this.#update(state => Object.assign(this.#entry(state, key), { excluded: true, restorePending: true }));
  }

  forgetAccount(key) {
    this.#update(state => {
      delete state.accounts[key];
      if (state.modelKey === key) state.modelKey = null;
    });
  }

  getState() {
    const accounts = {};
    for (const [key, entry] of Object.entries(this.state.accounts)) {
      accounts[key] = {
        excluded: !!entry.excluded,
        restorePending: !!entry.restorePending,
        hasOriginal: this.store.hasOriginal(entry.puuid),
        last: entry.last || null
      };
    }
    return {
      modelKey: this.state.modelKey,
      profileSavedAt: this.#activeProfile()?.savedAt || null,
      status: this.status,
      connected: this.session ? { key: this.session.key, riotId: this.session.riotId } : null,
      readOnlyFile: this.readOnlyFile,
      accounts
    };
  }

  // ---------- Boucle ----------

  start() {
    if (this.running) return;
    this.running = true;
    this.#loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.#invalidate();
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

  /** Un passage complet. Jamais deux en parallèle : c'est aussi le verrou des écritures. */
  tick() {
    this.ticking ??= this.#step()
      .catch(err => this.#onError(err))
      .finally(() => {
        this.ticking = null;
        this.#publish();
      });
    return this.ticking;
  }

  async #step() {
    const pendingRestore = Object.values(this.state.accounts).some(a => a.restorePending);
    if (!this.state.modelKey && !pendingRestore) return this.#disconnect('idle');

    const installDir = this.locate();
    if (!installDir) return this.#disconnect('lol-not-found');
    this.readOnlyFile = league.findReadOnlySettingsFile(installDir);

    const lockfile = league.readLockfile(installDir);
    if (!lockfile) return this.#disconnect('lol-closed');

    const lcu = league.createLcuClient(lockfile);
    const me = await lcu.currentSummoner();
    if (!me) return this.#disconnect('lol-closed');

    if (this.session?.puuid !== me.puuid || this.session.lockId !== lockfile.id) {
      this.#invalidate();
      this.session = { ...me, key: null, lockId: lockfile.id, since: Date.now(), done: false, attempts: 0, retryAt: 0 };
    }
    const session = this.session;
    session.key = this.#matchAccount(me);
    if (!session.key) return this.#setStatus('unknown-account');

    // Pris avant toute attente : un choix fait dans Savana entre-temps annule la suite
    const generation = this.generation;
    const entry = this.state.accounts[session.key];
    const isModel = session.key === this.state.modelKey;
    if (!isModel && entry?.excluded && !entry.restorePending) return this.#setStatus('excluded');
    if (!isModel && !entry?.restorePending) {
      if (!this.#activeProfile()) return this.#setStatus('no-profile');
      if (session.done) return;
    }

    if (Date.now() - session.since < this.timings.settleMs) return this.#setStatus('waiting');
    if (!(await lcu.isReady())) return this.#setStatus('waiting');
    const phase = await lcu.phase();

    if (isModel) {
      return READ_PHASES.has(phase) ? this.#capture(lcu, session, generation) : this.#setStatus('waiting');
    }
    if (!WRITE_PHASES.has(phase)) return this.#setStatus('waiting');
    if (this.readOnlyFile) return this.#setStatus('read-only');
    if (session.attempts >= MAX_ATTEMPTS || Date.now() < session.retryAt) return;

    await this.#apply(lcu, session, generation, entry?.restorePending ? 'restored' : 'synced');
  }

  // ---------- Lecture du modèle ----------

  async #capture(lcu, session, generation) {
    const raw = await lcu.readSettings();
    await this.#assertStillValid(lcu, session, generation);
    if (!isUsable(raw)) return this.#setStatus('waiting');

    const settings = filterPortable(raw);
    const hash = JSON.stringify(settings);
    const active = this.#activeProfile();
    if (active && hash === JSON.stringify(active.settings)) {
      session.candidate = null;
      return this.#setStatus('model-connected');
    }
    if (session.candidate?.hash !== hash) {
      session.candidate = { hash, at: Date.now() };
      return this.#setStatus(active ? 'model-connected' : 'waiting');
    }
    if (Date.now() - session.candidate.at < this.timings.debounceMs) return;

    const profile = { modelKey: session.key, savedAt: new Date().toISOString(), settings };
    this.store.saveProfile(profile);
    this.profile = profile;
    session.candidate = null;
    this.#setStatus('model-connected');
    this.emit('notice', { type: 'profile-saved', key: session.key });
  }

  // ---------- Écriture sur un compte ----------

  async #apply(lcu, session, generation, kind) {
    const check = () => this.#assertStillValid(lcu, session, generation);

    try {
      await check();
      this.#setStatus('applying');
      this.#publish();
      const before = await lcu.readSettings();
      if (!isUsable(before)) throw new Error('Réglages du compte incomplets');
      await check();

      const wanted = kind === 'restored' ? this.store.loadOriginal(session.puuid) : this.#activeProfile().settings;
      const patch = buildPatch(wanted, before);
      const changed = !isEmptyPatch(patch.game) || !isEmptyPatch(patch.input);

      try {
        this.store.ensureOriginal(session.puuid, before);
        if (changed) this.store.saveRecent(session.puuid, before);
      } catch (err) {
        throw new BackupError(`Sauvegarde impossible (${err.code || err.message})`);
      }

      let refused = [];
      if (changed) {
        // Le client a pu changer de compte ou lancer une partie depuis la lecture
        if (!isEmptyPatch(patch.game)) {
          await check();
          await this.#assertWritable(lcu);
          await lcu.patchGame(patch.game);
        }
        if (!isEmptyPatch(patch.input)) {
          await check();
          await this.#assertWritable(lcu);
          await lcu.patchInput(patch.input);
        }
        await check();
        if ((await lcu.save()) === false) throw new Error("LoL n'a pas enregistré les réglages");
        await sleep(this.timings.verifyMs);
        const after = await lcu.readSettings();
        await check();
        refused = findRefused(patch, after);
      }

      this.#finish(session, { result: kind, refused });
      if (refused.length) this.log(`${refused.length} réglage(s) refusé(s) par LoL : ${refused.slice(0, 10).join(', ')}`);
      if (changed || kind === 'restored') this.emit('notice', { type: kind, key: session.key, refused: refused.length });
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      session.attempts++;
      session.retryAt = Date.now() + this.timings.retryMs;
      const result = err instanceof BackupError ? 'backup-failed' : 'failed';
      this.#record(session, { result, refused: [] });
      this.#setStatus('error');
      this.log(`Réglages non appliqués : ${err.message}`);
      if (session.attempts === 1) this.emit('notice', { type: result, key: session.key });
    }
  }

  #finish(session, last) {
    session.done = true;
    this.#record(session, last);
    if (last.result === 'restored') {
      this.state.accounts[session.key].restorePending = false;
      this.store.saveState(this.state);
    }
    this.#setStatus(last.result === 'restored' ? 'excluded' : 'synced');
  }

  #record(session, last) {
    this.#entry(this.state, session.key).last = { ...last, at: new Date().toISOString() };
    this.store.saveState(this.state);
  }

  async #assertWritable(lcu) {
    if (!(await lcu.isReady()) || !WRITE_PHASES.has(await lcu.phase())) throw new Cancelled();
  }

  /** Même compte connecté, et aucun changement de choix dans Savana depuis le début. */
  async #assertStillValid(lcu, session, generation) {
    const me = await lcu.currentSummoner();
    if (generation !== this.generation || me?.puuid !== session.puuid) throw new Cancelled();
  }

  // ---------- Outils internes ----------

  /**
   * Le PUUID de la base vient de l'API web, chiffré par clé d'API : il peut différer de
   * celui du client. Le Riot ID fait alors le lien, et le PUUID du client est retenu
   * pour que ce lien survive à un changement de pseudo.
   */
  #matchAccount({ puuid, riotId }) {
    const linked = (a) => this.state.accounts[a.key]?.puuid;
    const match = this.accounts.find(a => linked(a) === puuid)
      || this.accounts.find(a => a.puuid && a.puuid === puuid)
      || this.accounts.find(a => !linked(a) && sameRiotId(a.riotId, riotId));
    if (!match) return null;
    if (linked(match) !== puuid) {
      this.#entry(this.state, match.key).puuid = puuid;
      this.store.saveState(this.state);
    }
    return match.key;
  }

  #activeProfile() {
    return this.state.modelKey && this.profile?.modelKey === this.state.modelKey ? this.profile : null;
  }

  #entry(state, key) {
    return (state.accounts[key] ??= {});
  }

  /** Enregistre un choix de l'utilisateur, puis annule ce qui tournait avec l'ancien. */
  #update(mutate) {
    const next = structuredClone(this.state);
    mutate(next);
    this.store.saveState(next);
    this.state = next;
    this.#invalidate();
    if (this.session) Object.assign(this.session, { done: false, attempts: 0, retryAt: 0, candidate: null });
    this.#publish();
    this.#wake();
  }

  #invalidate() {
    this.generation++;
  }

  #disconnect(status) {
    if (this.session) this.#invalidate();
    this.session = null;
    if (status === 'idle') this.readOnlyFile = null;
    this.#setStatus(status);
  }

  #onError(err) {
    // Annulation voulue : le prochain passage repart de zéro
    if (err instanceof Cancelled) return this.#setStatus('waiting');
    // Client fermé ou en cours de démarrage : son lockfile peut traîner
    this.#disconnect('lol-closed');
    if (err.message !== this.lastLog) this.log(err.message);
    this.lastLog = err.message;
  }

  #setStatus(status) {
    this.status = status;
  }

  #publish() {
    const state = this.getState();
    const snapshot = JSON.stringify(state);
    if (snapshot === this.lastSnapshot) return;
    this.lastSnapshot = snapshot;
    this.emit('change', state);
  }
}

module.exports = { SettingsSync };
