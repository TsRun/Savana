const test = require('node:test');
const assert = require('node:assert/strict');
const { createRiotLauncher } = require('../../electron/riotLaunch.cjs');

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * Faux Windows : une horloge qui n'avance que par sleep(), des processus et un client Riot.
 * `riot` décrit ce que fait le client Riot une fois lancé (délais en ms depuis son démarrage).
 * Comme le vrai, il ignore la demande de lancement de la ligne de commande (`autoLaunch` désactivé
 * à distance par Riot) : seul l'appel à son API locale, une fois connecté, ouvre LoL.
 */
function fakeWindows(riot = {}) {
  const { listensAfter = 3000, session = 'valid', loginAfter = 5000, autoLaunch = false, refuses = 0, updateMs = 0, stubborn = 0 } = riot;
  const pc = { time: 0, processes: [], login: 'unknown', launches: [], requests: [], accepted: 0, focusStolen: 0, injected: 0, messages: [], timers: [], killsNeeded: stubborn };
  let pid = 100;

  pc.at = (delay, run) => pc.timers.push({ time: pc.time + delay, run });
  pc.start = (name) => pc.processes.push({ name, pid: pid++ });
  pc.has = (name) => pc.processes.some(p => p.name === name);
  pc.openLeagueWindow = () => {
    if (pc.has('LeagueClient.exe')) return;
    pc.start('LeagueClient.exe');
    pc.at(4000, () => { if (pc.has('LeagueClient.exe')) pc.start('LeagueClientUx.exe'); });
  };

  pc.deps = {
    now: () => pc.time,
    async sleep(ms) {
      const end = pc.time + ms;
      for (;;) {
        const next = pc.timers.filter(t => t.time <= end).sort((a, b) => a.time - b.time)[0];
        if (!next) break;
        pc.timers.splice(pc.timers.indexOf(next), 1);
        pc.time = Math.max(pc.time, next.time);
        next.run();
      }
      pc.time = end;
    },
    listProcesses: async () => [...pc.processes],
    async killProcesses() {
      if (pc.killsNeeded-- > 0) return;
      pc.processes = [];
      pc.timers = [];
      pc.login = 'unknown';
    },
    async startRiot({ league }) {
      pc.launches.push(pc.time);
      if (pc.has('RiotClientServices.exe')) pc.focusStolen++;
      else {
        if (league && autoLaunch) pc.at(loginAfter + updateMs, () => pc.openLeagueWindow());
        pc.start('RiotClientServices.exe');
        pc.at(listensAfter, () => { pc.login = 'out'; });
        if (session === 'valid') pc.at(loginAfter, () => { pc.login = 'in'; });
      }
    },
    async requestLaunch() {
      pc.requests.push(pc.time);
      if (!pc.has('RiotClientServices.exe') || pc.login !== 'in' || pc.requests.length <= refuses) return false;
      pc.accepted++;
      pc.at(updateMs + 2000, () => pc.openLeagueWindow());
      return true;
    },
    checkLogin: async () => pc.login,
    report: (message) => pc.messages.push(message)
  };
  pc.launcher = createRiotLauncher(pc.deps);
  pc.connect = () => pc.launcher.switchAccount(() => {
    pc.injected++;
    pc.leftoversAtInjection = pc.processes.map(p => p.name);
  });
  return pc;
}

test('changement de compte : LoL est ouvert quand sa fenêtre est là, pas avant', async () => {
  const pc = fakeWindows();
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.ok(pc.has('LeagueClientUx.exe'), 'réussite annoncée sans fenêtre LoL');
  assert.equal(pc.messages.at(-1), null, 'le message d\'attente doit disparaître');
});

test('LoL qui se referme pendant son démarrage n\'est pas une réussite', async () => {
  const pc = fakeWindows();
  const { openLeagueWindow } = pc;
  pc.openLeagueWindow = () => {
    pc.openLeagueWindow = openLeagueWindow;
    pc.start('LeagueClient.exe');
    pc.at(2000, () => { pc.processes = pc.processes.filter(p => p.name !== 'LeagueClient.exe'); });
  };
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.ok(pc.has('LeagueClientUx.exe'));
});

test('Riot prêt : LoL demandé une seule fois dès la connexion, sans voler le focus', async () => {
  const pc = fakeWindows();
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.requests.length, 1);
  assert.equal(pc.launches.length, 1);
  assert.equal(pc.focusStolen, 0);
  assert.ok(pc.time < 20 * SECOND, `${pc.time} ms`);
});

test('Riot connecté mais pas encore prêt à lancer : la demande est refaite vite', async () => {
  const pc = fakeWindows({ refuses: 3 });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.requests.length, 4);
  assert.equal(pc.accepted, 1);
  assert.equal(pc.focusStolen, 0);
  assert.ok(pc.time < 30 * SECOND, `${pc.time} ms`);
});

test('mise à jour de LoL de 6 minutes : Savana attend, sans second lancement', async () => {
  const pc = fakeWindows({ updateMs: 6 * MINUTE });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.requests.length, 1);
  assert.equal(pc.launches.length, 1);
  assert.ok(pc.messages.some(m => /mise à jour.*« Jouer »/.test(m || '')));
});

test('lancement toujours refusé : l\'attente finit vite, avec sa raison', async () => {
  const pc = fakeWindows({ refuses: Infinity });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'launch-refused' });
  assert.ok(pc.time < 2 * MINUTE, `${pc.time} ms`);
  assert.ok(pc.requests.length <= 31, `${pc.requests.length} demandes`);
  assert.equal(pc.focusStolen, 0);
});

test('lancement automatique réactivé par Riot : la ligne de commande suffit', async () => {
  const pc = fakeWindows({ autoLaunch: true, refuses: Infinity });
  assert.deepEqual(await pc.connect(), { opened: true });
});

test('Riot fermé après avoir accepté : rouvert, et LoL redemandé', async () => {
  const pc = fakeWindows({ updateMs: 30 * SECOND });
  pc.at(20 * SECOND, () => { pc.processes = []; pc.timers = []; pc.login = 'unknown'; });
  const { killProcesses } = pc.deps;
  pc.launcher = createRiotLauncher({ ...pc.deps, killProcesses: async () => { const { timers } = pc; await killProcesses(); pc.timers = timers; } });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.launches.length, 2);
  assert.equal(pc.accepted, 2);
});

test('arrêt pendant que Riot refuse : plus aucune demande', async () => {
  const pc = fakeWindows({ refuses: Infinity });
  const { requestLaunch } = pc.deps;
  pc.launcher = createRiotLauncher({ ...pc.deps, requestLaunch: async () => {
    const accepted = await requestLaunch();
    if (pc.requests.length === 3) pc.launcher.cancel();
    return accepted;
  } });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'cancelled' });
  assert.equal(pc.requests.length, 3);
});

test('session refusée : reconnue en moins d\'une minute, sans relancer Riot en boucle', async () => {
  const pc = fakeWindows({ session: 'refused' });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'session-refused' });
  assert.ok(pc.time < MINUTE, `${pc.time} ms`);
  assert.equal(pc.launches.length, 1);
  assert.equal(pc.requests.length, 0);
});

test('session lente à valider : pas prise pour un refus', async () => {
  const pc = fakeWindows({ loginAfter: 20 * SECOND });
  assert.deepEqual(await pc.connect(), { opened: true });
});

test('un ancien processus qui résiste est fermé avant d\'écrire la session', async () => {
  const pc = fakeWindows({ stubborn: 3 });
  pc.start('LeagueClient.exe');
  pc.start('RiotClientServices.exe');
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.deepEqual(pc.leftoversAtInjection, []);
  assert.ok(pc.has('LeagueClientUx.exe'));
});

test('Riot impossible à fermer : erreur qui nomme le processus, session non écrite', async () => {
  const pc = fakeWindows({ stubborn: Infinity });
  pc.start('RiotClientServices.exe');
  await assert.rejects(pc.connect(), /RiotClientServices\.exe/);
  assert.equal(pc.injected, 0);
});

test('Riot impossible à lancer : l\'erreur remonte tout de suite', async () => {
  const pc = fakeWindows();
  pc.launcher = createRiotLauncher({ ...pc.deps, startRiot: async () => { throw new Error('accès refusé'); } });
  await assert.rejects(pc.connect(), /accès refusé/);
});

test('Riot muet : l\'attente finit', async () => {
  const pc = fakeWindows({ listensAfter: Infinity, session: 'none' });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'riot-silent' });
});

test('Riot refermé par l\'utilisateur : Savana ne le rouvre pas sans fin', async () => {
  const pc = fakeWindows();
  const { startRiot } = pc.deps;
  let launches = 0;
  pc.launcher = createRiotLauncher({ ...pc.deps, startRiot: async () => { launches++; await startRiot({ league: false }); pc.processes = []; } });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'riot-closed' });
  assert.ok(launches <= 4, `${launches} lancements`);
});

test('après une connexion manuelle : LoL s\'ouvre sans fermer Riot', async () => {
  const pc = fakeWindows();
  pc.start('RiotClientServices.exe');
  pc.login = 'in';
  const riot = pc.processes[0].pid;
  assert.deepEqual(await pc.launcher.openLeague(), { opened: true });
  assert.equal(pc.processes[0].pid, riot);
  assert.equal(pc.requests.length, 1);
  assert.equal(pc.launches.length, 0, 'Riot tourne : la ligne de commande ne ferait que voler le focus');
});

test('LoL déjà ouvert : rien n\'est demandé à Riot', async () => {
  const pc = fakeWindows();
  pc.start('LeagueClient.exe');
  pc.start('LeagueClientUx.exe');
  assert.deepEqual(await pc.launcher.openLeague(), { opened: true });
  assert.equal(pc.launches.length, 0);
  assert.equal(pc.requests.length, 0);
});

test('un nouveau changement de compte, ou un arrêt, met fin au précédent', async () => {
  const pc = fakeWindows({ updateMs: 10 * MINUTE });
  let stop;
  const sleep = async (ms) => {
    await pc.deps.sleep(ms);
    if (pc.time > MINUTE) stop?.();
  };
  pc.launcher = createRiotLauncher({ ...pc.deps, sleep });
  stop = () => pc.launcher.cancel();
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'cancelled' });
  assert.ok(pc.time < 2 * MINUTE);
});

test('liste des processus illisible un instant : ni réussite, ni échec', async () => {
  const pc = fakeWindows();
  let calls = 0;
  const { listProcesses } = pc.deps;
  pc.launcher = createRiotLauncher({ ...pc.deps, listProcesses: async () => {
    if (++calls % 3 === 0) throw new Error('tasklist');
    return listProcesses();
  } });
  assert.deepEqual(await pc.connect(), { opened: true });
});
