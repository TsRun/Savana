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
const RELAUNCH_MS = 4 * SECOND;       // LoL s'est refermé : le temps que Riot s'endorme, puis deux fois plus à chaque fois
const MAX_RELAUNCHES = 3;
const ASLEEP_AFTER_MS = 4 * SECOND;   // sans interface depuis ce temps, Riot est en arrière-plan
const LOST_AFTER_MS = 20 * SECOND;    // idem, mais Riot répond encore : sa fenêtre a pu être fermée à la main
const WAKE_TIMEOUT_MS = 20 * SECOND;
const MAX_REOPENS = 2;

const LEAGUE = 'leagueclient.exe';        // tourne en arrière-plan, même sans fenêtre
const LEAGUE_WINDOW = 'leagueclientux.exe';
const RIOT_UI = ['riot client.exe', 'riotclientux.exe', 'riotclientuxrender.exe'];
const RIOT = ['riotclientservices.exe', ...RIOT_UI];
// Tant que l'un d'eux tourne, il peut réécrire la session ou recevoir la commande à la place du nouveau
const MUST_CLOSE = new Set([...RIOT, LEAGUE, LEAGUE_WINDOW, 'leagueclientuxrender.exe', 'league of legends.exe']);
const LOGIN_LABELS = { in: 'connecté', out: 'personne', unknown: 'Riot ne répond pas' };

/**
 * @param {object} deps
 * @param {() => Promise<{name: string, pid: number}[]>} deps.listProcesses
 * @param {() => Promise<void>} deps.killProcesses demande la fermeture de Riot et de LoL
 * @param {(options: {league: boolean}) => Promise<void>} deps.startRiot lève une erreur si Riot ne se lance pas
 * @param {() => Promise<{accepted: boolean, status: number|null}>} deps.requestLaunch demande LoL à Riot déjà connecté
 * @param {() => Promise<'in'|'out'|'unknown'>} deps.checkLogin 'unknown' : Riot ne répond pas (encore)
 * @param {() => Promise<boolean>} deps.isUpdating true si Riot dit qu'il met LoL à jour, false s'il ne dit rien
 * @param {(message: string|null) => void} deps.report étape en cours, null quand c'est fini
 * @param {(line: string) => void} deps.log journal sur disque : jamais de compte, de chemin ni de texte d'erreur
 */
function createRiotLauncher({
  listProcesses, killProcesses, startRiot, requestLaunch, checkLogin, report,
  isUpdating = async () => false, log = () => {},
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

  // Relue juste avant d'agir sur Riot : LoL a pu apparaître pendant qu'on l'interrogeait
  const leagueIsClosed = async () => {
    const processes = await readProcesses();
    return !!processes && !processes.some(p => p.key === LEAGUE || p.key === LEAGUE_WINDOW);
  };

  async function close(operation) {
    log('fermeture de Riot et de LoL');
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
    let launches = 0;            // demandes acceptées
    let requestAt = startedAt;
    let refusedSince = null;
    let relaunchDelay = RELAUNCH_MS;
    let leagueSeen = false;
    let leagueLost = false;      // LoL s'est refermé et n'a pas encore été redemandé
    let loggedIn = false;
    let accountSeen = false;     // même avant un redémarrage de Riot : la session marchait
    let loginSince = startedAt;
    let outSince = null;
    let uiSeen = false;          // au démarrage, l'interface de Riot n'est pas encore là : il ne dort pas
    let hiddenSince = null;      // Riot tourne sans interface ni LoL
    let quietSince = null;       // et ne dit pas que le compte est connecté
    let wokenAt = null;          // réveil demandé, Riot ne répond pas encore
    let restarted = false;
    let window = null;           // { pid, since }
    let logged = new Set();
    let loggedLogin = null;

    const lasts = (since, ms) => since !== null && now() - since >= ms;
    const logProcesses = (processes) => {
      const names = new Set(processes.filter(p => MUST_CLOSE.has(p.key)).map(p => p.name));
      for (const name of names) if (!logged.has(name)) log(`+ ${name}`);
      for (const name of logged) if (!names.has(name)) log(`- ${name}`);
      logged = names;
    };

    const loseLeague = (since = now()) => {
      log('LoL s\'est refermé');
      leagueSeen = false;
      leagueLost = true;
      accepted = false;
      refusedSince = null;
      requestAt = since + relaunchDelay;
      relaunchDelay *= 2;
    };

    while (!operation.stopped()) {
      const processes = await readProcesses();
      const running = (...names) => !!processes?.some(p => names.includes(p.key));
      if (processes) logProcesses(processes);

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
        leagueLost = false;
        hiddenSince = quietSince = null;
        wokenAt = null;
      } else if (processes) {
        if (leagueSeen) loseLeague();

        const visible = running(...RIOT_UI);
        if (visible) uiSeen = true;
        hiddenSince = visible || !running(...RIOT) ? null : hiddenSince ?? now();
        const login = await checkLogin();
        if (operation.stopped()) break;
        if (login !== loggedLogin) log(`compte : ${LOGIN_LABELS[login]}`);
        loggedLogin = login;

        quietSince = hiddenSince === null || login === 'in' ? null : quietSince ?? now();
        // Interface jamais vue alors que Savana vient de démarrer Riot : il se lance ou se met à jour
        const asleep = lasts(quietSince, ASLEEP_AFTER_MS) && (uiSeen || starts === 0);
        // LoL a pu mourir entre deux lectures, sans avoir été vu : Riot se croit en jeu et se cache
        if (accepted && uiSeen && (asleep || lasts(hiddenSince, LOST_AFTER_MS))) {
          if (await isUpdating()) hiddenSince = quietSince = now();
          else loseLeague(hiddenSince);
        }

        if (login === 'in') loggedIn = accountSeen = true;
        if (login === 'in' || (login === 'out' && visible)) wokenAt = null;
        // Endormi ou mal réveillé, Riot répond comme si personne n'était connecté
        outSince = login === 'out' && !asleep && wokenAt === null ? outSince ?? now() : null;
        if (outSince !== null && now() - outSince >= REFUSED_AFTER_MS) {
          return { opened: false, reason: accountSeen ? 'signed-out' : 'session-refused' };
        }
        if (!loggedIn && now() - loginSince >= LOGIN_TIMEOUT_MS) return { opened: false, reason: 'riot-silent' };

        if (!running(...RIOT)) {
          accepted = false;
          refusedSince = null;
          wokenAt = null;
          uiSeen = false;
          if (now() >= startAt) {
            if (starts > MAX_REOPENS) return { opened: false, reason: 'riot-closed' };
            starts++;
            log('démarrage de Riot');
            // Riot n'ouvre LoL de lui-même que s'il autorise le lancement automatique. Quand il tourne déjà,
            // cette commande ne fait que ramener sa fenêtre devant : ne jamais la renvoyer.
            await startRiot({ league: true });
            startAt = now() + RESTART_MS;
          }
        } else if (wokenAt !== null) {
          if (now() - wokenAt >= WAKE_TIMEOUT_MS && !(await isUpdating()) && await leagueIsClosed()) {
            if (operation.stopped()) break;
            if (restarted) return { opened: false, reason: 'riot-background' };
            log('réveil sans effet');
            restarted = true;
            await close(operation);
            wokenAt = null;
            hiddenSince = quietSince = null;
            uiSeen = false;
            loggedIn = false;
            loginSince = now();
            startAt = now();
            continue;
          }
        } else if (!accepted && now() >= requestAt && (login === 'in' || asleep)) {
          if (launches > MAX_RELAUNCHES) return { opened: false, reason: 'league-closed' };
          const updating = launches > 0 && await isUpdating();
          if (!updating && await leagueIsClosed()) {
            if (operation.stopped()) break;
            if (login === 'in') {
              const answer = await requestLaunch();
              if (operation.stopped()) break;
              log(`LoL demandé à Riot : ${answer.accepted ? 'accepté' : 'refusé'} (${answer.status ?? 'pas de réponse'})`);
              accepted = answer.accepted;
              if (accepted) {
                launches++;
                leagueLost = false;
                hiddenSince = quietSince = null;
              }
              refusedSince = accepted ? null : refusedSince ?? now();
              if (!accepted && now() - refusedSince >= LAUNCH_REFUSED_AFTER_MS) return { opened: false, reason: 'launch-refused' };
              requestAt = now() + RETRY_MS;
            } else {
              log('réveil de Riot, en arrière-plan');
              // Sans argument : Riot endormi reprend son mode complet, et LoL lui est demandé ensuite.
              // Constaté ailleurs (voir DECISIONS.md), pas encore par Savana : d'où le repli ci-dessus.
              await startRiot({ league: false });
              wokenAt = now();
              refusedSince = null;
            }
          }
        } else if (login === 'out') {
          refusedSince = null;
        }
      }
      if (elapsed >= OPEN_TIMEOUT_MS) return { opened: false, reason: 'timeout' };

      const seconds = `${Math.floor(elapsed / SECOND)} s`;
      const hint = loggedIn && elapsed >= UPDATE_HINT_MS ? ', sans doute une mise à jour de LoL. Sinon, clique sur « Jouer » dans Riot' : '';
      operation.report(leagueLost ? `LoL s'est refermé, Savana le relance... ${seconds}` : `Ouverture de LoL... ${seconds}${hint}`);
      await sleep(POLL_MS);
    }
    return { opened: false, reason: 'cancelled' };
  }

  const run = async (steps) => {
    const operation = begin();
    opening = true;
    try {
      const done = await steps(operation);
      const result = operation.stopped() ? { opened: false, reason: 'cancelled' } : done;
      log(result.opened ? 'LoL ouvert' : `LoL pas ouvert : ${result.reason}`);
      return result;
    } catch (error) {
      log('arrêt sur une erreur');
      throw error;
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
     * @returns {Promise<{opened: boolean, reason?: 'session-refused'|'signed-out'|'riot-silent'|'riot-closed'|'launch-refused'|'league-closed'|'riot-background'|'timeout'|'cancelled'}>}
     */
    switchAccount: (injectSession) => run(async (operation) => {
      await close(operation);
      if (operation.stopped()) return null;
      injectSession();
      return open(operation);
    }),
    /** Ouvre LoL sur le compte déjà connecté à Riot, sans rien fermer. */
    openLeague: () => run(open),
    cancel: stopOpening,
    /** Change à chaque demande, et dès que l'opération en cours finit. Stable tant que rien ne touche à Riot. */
    operation: () => current
  };
}

module.exports = { createRiotLauncher };
