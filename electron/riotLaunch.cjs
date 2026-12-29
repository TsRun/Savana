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
const RELAUNCH_MS = 15 * SECOND;     // puis deux fois plus à chaque renvoi, jusqu'à une minute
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
 * @param {() => Promise<'in'|'out'|'unknown'>} deps.checkLogin 'unknown' : Riot ne répond pas (encore)
 * @param {(message: string|null) => void} deps.report étape en cours, null quand c'est fini
 */
function createRiotLauncher({
  listProcesses, killProcesses, startRiot, checkLogin, report,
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
    let relaunchAt = startedAt;  // première commande tout de suite
    let relaunchDelay = RELAUNCH_MS;
    let reopens = 0;
    let loggedIn = false;
    let outSince = null;
    let window = null;           // { pid, since }

    const launch = async () => {
      await startRiot({ league: true });
      relaunchAt = now() + relaunchDelay;
      relaunchDelay = Math.min(relaunchDelay * 2, MINUTE);
    };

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
      if (processes && !running(LEAGUE, LEAGUE_WINDOW)) {
        const login = await checkLogin();
        if (operation.stopped()) break;
        if (login === 'in' && !loggedIn) {
          loggedIn = true;
          // Une commande reçue avant la connexion est parfois perdue : la suivante part vite
          relaunchDelay = RELAUNCH_MS;
          if (elapsed > 0) relaunchAt = Math.min(relaunchAt, now() + 5 * SECOND);
        }
        outSince = login === 'out' ? outSince ?? now() : null;
        if (outSince !== null && now() - outSince >= REFUSED_AFTER_MS) return { opened: false, reason: 'session-refused' };
        if (!loggedIn && elapsed >= LOGIN_TIMEOUT_MS) return { opened: false, reason: 'riot-silent' };

        // Personne de connecté : relancer ne ferait que gêner la validation
        if (login !== 'out' && now() >= relaunchAt) {
          if (elapsed > 0 && !running(...RIOT) && ++reopens > MAX_REOPENS) return { opened: false, reason: 'riot-closed' };
          await launch();
        }
      }
      if (elapsed >= OPEN_TIMEOUT_MS) return { opened: false, reason: 'timeout' };

      const hint = loggedIn && elapsed >= UPDATE_HINT_MS ? ', sans doute une mise à jour de LoL' : '';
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
     * @returns {Promise<{opened: boolean, reason?: 'session-refused'|'riot-silent'|'riot-closed'|'timeout'|'cancelled'}>}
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
