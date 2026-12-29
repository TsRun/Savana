// Changement de compte : ferme Riot et LoL, rouvre LoL, et n'annonce la réussite
// que lorsque la fenêtre de LoL est là. Sans Electron ni Windows : les processus,
// le lancement et l'horloge sont fournis par l'appelant (riotTokens.cjs, riotLogin.cjs).

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const CLOSE_TIMEOUT_MS = 15 * SECOND;
const POLL_MS = SECOND;
const STABLE_MS = 3 * SECOND;        // LoL peut se refermer juste après son démarrage
const REFUSED_AFTER_MS = 30 * SECOND; // Riot répond « personne » le temps de valider une bonne session
const LOGIN_TIMEOUT_MS = 5 * MINUTE;
const OPEN_TIMEOUT_MS = 20 * MINUTE; // une mise à jour de LoL se télécharge avant l'ouverture
const UPDATE_HINT_MS = 45 * SECOND;
const RESTART_MS = 15 * SECOND;       // avant de rouvrir Riot, s'il s'est fermé
const RETRY_MS = 2 * SECOND;          // Riot refuse le lancement tant qu'il n'est pas prêt
const LAUNCH_REFUSED_AFTER_MS = MINUTE;
const RELAUNCH_MS = 15 * SECOND;      // LoL s'est refermé : puis deux fois plus à chaque fois, jusqu'à une minute
const MAX_REOPENS = 2;

const LEAGUE = 'leagueclient.exe';        // tourne en arrière-plan, même sans fenêtre
const LEAGUE_WINDOW = 'leagueclientux.exe';
const RIOT = ['riotclientservices.exe', 'riot client.exe', 'riotclientux.exe', 'riotclientuxrender.exe'];
// Tant que l'un d'eux tourne, il peut réécrire la session ou recevoir la commande à la place du nouveau
const MUST_CLOSE = new Set([...RIOT, LEAGUE, LEAGUE_WINDOW, 'leagueclientuxrender.exe', 'league of legends.exe']);

/**
 * @param {object} deps
 * @param {() => Promise<{name: string, pid: number}[]>} deps.listProcesses
 * @param {() => Promise<void>} deps.killProcesses demande la fermeture de Riot et de LoL
 * @param {(options: {league: boolean}) => Promise<void>} deps.startRiot lève une erreur si Riot ne se lance pas
 * @param {() => Promise<boolean>} deps.requestLaunch demande LoL à Riot déjà connecté, true s'il accepte
 * @param {() => Promise<'in'|'out'|'unknown'>} deps.checkLogin 'unknown' : Riot ne répond pas (encore)
 * @param {(message: string|null) => void} deps.report étape en cours, null quand c'est fini
 */
function createRiotLauncher({
  listProcesses, killProcesses, startRiot, requestLaunch, checkLogin, report,
  now = Date.now, sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
}) {
  let current = 0; // la dernière opération demandée met fin aux précédentes
  let opening = false;

  const stopOpening = () => {
    current++;
    if (opening) report(null);
    opening = false;
  };

  const begin = () => {
    const id = ++current;
    return {
      stopped: () => id !== current,
      report: (message) => { if (id === current) report(message); }
    };
  };

  // null = liste illisible, on n'en déduit rien
  const readProcesses = async () => {
    try {
      return (await listProcesses()).map(p => ({ ...p, key: p.name.toLowerCase() }));
    } catch {
      return null;
    }
  };

  async function close(operation) {
    operation.report('Fermeture de Riot...');
    const startedAt = now();
    let left = null;
    let emptyReads = 0;
    while (!operation.stopped()) {
      if (emptyReads === 0) await killProcesses();
      await sleep(500);
      left = (await readProcesses())?.filter(p => MUST_CLOSE.has(p.key)) ?? null;
      // Deux lectures vides de suite : Riot se relance parfois tout seul
      emptyReads = left?.length === 0 ? emptyReads + 1 : 0;
      if (emptyReads === 2) return;
      if (now() - startedAt > CLOSE_TIMEOUT_MS) break;
    }
    if (operation.stopped()) return;
    if (!left) return console.warn('[Riot] Liste des processus illisible, fermeture non vérifiée');
    const names = [...new Set(left.map(p => p.name))].join(', ');
    if (names) throw new Error(`Windows ne ferme pas ${names}. Ferme Riot et LoL toi-même, puis réessaie`);
  }

  async function open(operation) {
    const startedAt = now();
    let starts = 0;
    let startAt = startedAt;     // premier démarrage tout de suite
    let accepted = false;        // Riot a accepté le lancement, LoL peut mettre longtemps à apparaître
    let requestAt = startedAt;
    let refusedSince = null;
    let relaunchDelay = RELAUNCH_MS;
    let leagueSeen = false;
    let loggedIn = false;
    let outSince = null;
    let window = null;           // { pid, since }

    while (!operation.stopped()) {
      const processes = await readProcesses();
      const running = (...names) => !!processes?.some(p => names.includes(p.key));

      const ux = processes?.find(p => p.key === LEAGUE_WINDOW);
      if (ux) {
        if (window?.pid !== ux.pid) window = { pid: ux.pid, since: now() };
        if (now() - window.since >= STABLE_MS) return { opened: true };
      } else if (processes) {
        window = null;
      }

      const elapsed = now() - startedAt;
      if (running(LEAGUE, LEAGUE_WINDOW)) {
        leagueSeen = true;
      } else if (processes) {
        if (leagueSeen) {
          // LoL s'est refermé : il faudra le redemander
          leagueSeen = false;
          accepted = false;
          requestAt = now() + relaunchDelay;
          relaunchDelay = Math.min(relaunchDelay * 2, MINUTE);
        }
        const login = await checkLogin();
        if (operation.stopped()) break;
        if (login === 'in') loggedIn = true;
        outSince = login === 'out' ? outSince ?? now() : null;
        if (outSince !== null && now() - outSince >= REFUSED_AFTER_MS) return { opened: false, reason: 'session-refused' };
        if (!loggedIn && elapsed >= LOGIN_TIMEOUT_MS) return { opened: false, reason: 'riot-silent' };

        if (!running(...RIOT)) {
          accepted = false;
          refusedSince = null;
          if (now() >= startAt) {
            if (starts > MAX_REOPENS) return { opened: false, reason: 'riot-closed' };
            starts++;
            // Riot n'ouvre LoL de lui-même que s'il autorise le lancement automatique. Quand il tourne déjà,
            // cette commande ne fait que ramener sa fenêtre devant : ne jamais la renvoyer.
            await startRiot({ league: true });
            startAt = now() + RESTART_MS;
          }
        } else if (login === 'in' && !accepted && now() >= requestAt) {
          accepted = await requestLaunch();
          if (operation.stopped()) break;
          refusedSince = accepted ? null : refusedSince ?? now();
          if (!accepted && now() - refusedSince >= LAUNCH_REFUSED_AFTER_MS) return { opened: false, reason: 'launch-refused' };
          requestAt = now() + RETRY_MS;
        } else if (login === 'out') {
          refusedSince = null;
        }
      }
      if (elapsed >= OPEN_TIMEOUT_MS) return { opened: false, reason: 'timeout' };

      const hint = loggedIn && elapsed >= UPDATE_HINT_MS ? ', sans doute une mise à jour de LoL. Sinon, clique sur « Jouer » dans Riot' : '';
      operation.report(`Ouverture de LoL... ${Math.floor(elapsed / SECOND)} s${hint}`);
      await sleep(POLL_MS);
    }
    return { opened: false, reason: 'cancelled' };
  }

  const run = async (steps) => {
    const operation = begin();
    opening = true;
    try {
      const result = await steps(operation);
      return operation.stopped() ? { opened: false, reason: 'cancelled' } : result;
    } finally {
      if (!operation.stopped()) stopOpening();
    }
  };

  return {
    /** Ferme Riot et LoL, et vérifie qu'ils le sont. Met fin à une ouverture en cours. */
    async closeRiot() {
      stopOpening();
      await close({ ...begin(), report: () => {} });
    },
    /**
     * Ferme tout, écrit la session du compte puis ouvre LoL.
     * @returns {Promise<{opened: boolean, reason?: 'session-refused'|'riot-silent'|'riot-closed'|'launch-refused'|'timeout'|'cancelled'}>}
     */
    switchAccount: (injectSession) => run(async (operation) => {
      await close(operation);
      if (operation.stopped()) return null;
      injectSession();
      return open(operation);
    }),
    /** Ouvre LoL sur le compte déjà connecté à Riot, sans rien fermer. */
    openLeague: () => run(open),
    cancel: stopOpening
  };
}

module.exports = { createRiotLauncher };
