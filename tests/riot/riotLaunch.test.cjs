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
 * Dès que LoL démarre, il ferme son interface et s'endort : services toujours là, API muette (`idleLogin`),
 * jusqu'à ce qu'on relance son programme.
 * `dies` : durée de vie de chaque LoL lancé, dans l'ordre (absente : il reste ouvert).
 */
function fakeWindows(riot = {}) {
  const { listensAfter = 3000, session = 'valid', loginAfter = 5000, autoLaunch = false, refuses = 0, updateMs = 0, stubborn = 0,
    uiAfter = 2000, readyAfter = 0, vanguardMs = 2000, dies = [], idleLogin = 'unknown', wakes = true } = riot;
  const pc = { time: 0, processes: [], login: 'unknown', launches: [], requests: [], accepted: 0, focusStolen: 0, injected: 0, messages: [], timers: [], killsNeeded: stubborn,
    asleep: false, wakeUps: 0, updating: false, leagues: 0, doubled: 0, log: [] };
  let pid = 100;

  pc.at = (delay, run) => pc.timers.push({ time: pc.time + delay, run });
  pc.start = (name) => pc.processes.push({ name, pid: pid++ });
  pc.has = (name) => pc.processes.some(p => p.name === name);
  pc.stop = (...names) => { pc.processes = pc.processes.filter(p => !names.includes(p.name)); };
  pc.boot = () => {
    pc.refusals = refuses;
    pc.readyAt = pc.time + readyAfter;
    pc.at(uiAfter, () => pc.start('Riot Client.exe'));
    pc.at(listensAfter, () => { pc.login = 'out'; });
    if (session === 'valid') pc.at(loginAfter, () => { pc.login = 'in'; });
  };
  pc.fallAsleep = () => {
    pc.stop('Riot Client.exe');
    pc.asleep = true;
    pc.login = idleLogin;
  };
  pc.openLeagueWindow = () => {
    if (pc.has('LeagueClient.exe')) return pc.doubled++;
    pc.start('LeagueClient.exe');
    pc.fallAsleep();
    const life = dies[pc.leagues++];
    if (life !== undefined) pc.at(life, () => pc.stop('LeagueClient.exe', 'LeagueClientUx.exe'));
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
      pc.asleep = false;
    },
    async startRiot({ league }) {
      pc.launches.push(pc.time);
      if (pc.asleep) {
        pc.wakeUps++;
        if (!wakes) return;
        pc.asleep = false;
        pc.boot();
      } else if (pc.has('RiotClientServices.exe')) pc.focusStolen++;
      else {
        if (league && autoLaunch) pc.at(loginAfter + updateMs, () => pc.openLeagueWindow());
        pc.start('RiotClientServices.exe');
        pc.boot();
      }
    },
    async requestLaunch() {
      pc.requests.push(pc.time);
      if (!pc.has('RiotClientServices.exe')) return { accepted: false, status: null };
      if (pc.asleep) return { accepted: false, status: 404 };
      if (pc.login !== 'in' || pc.time < pc.readyAt || pc.refusals-- > 0) return { accepted: false, status: 464 };
      pc.accepted++;
      pc.at(updateMs + vanguardMs, () => pc.openLeagueWindow());
      return { accepted: true, status: 200 };
    },
    isUpdating: async () => pc.updating,
    log: (line) => pc.log.push(line),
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
    const answer = await requestLaunch();
    if (pc.requests.length === 3) pc.launcher.cancel();
    return answer;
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

test('compte connecté puis déconnecté par Riot : ce n\'est pas un refus de la session', async () => {
  const pc = fakeWindows({ refuses: Infinity });
  const { sleep } = pc.deps;
  pc.deps.sleep = async (ms) => { await sleep(ms); if (pc.time > 20 * SECOND) pc.login = 'out'; };
  pc.launcher = createRiotLauncher(pc.deps);
  assert.deepEqual(await pc.launcher.switchAccount(() => {}), { opened: false, reason: 'signed-out' });
});

test('chaque demande change le numéro d\'opération, qui ne bouge plus une fois LoL ouvert', async () => {
  const pc = fakeWindows();
  const before = pc.launcher.operation();
  await pc.connect();
  const after = pc.launcher.operation();
  assert.notEqual(after, before);
  assert.equal(pc.launcher.operation(), after);
  await pc.launcher.closeRiot();
  assert.notEqual(pc.launcher.operation(), after);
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
  pc.launcher = createRiotLauncher({ ...pc.deps, startRiot: async () => { launches++; await startRiot({ league: false }); await pc.deps.killProcesses(); } });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'riot-closed' });
  assert.ok(launches <= 4, `${launches} lancements`);
});

test('après une connexion manuelle : LoL s\'ouvre sans fermer Riot', async () => {
  const pc = fakeWindows();
  pc.start('RiotClientServices.exe');
  pc.start('Riot Client.exe');
  pc.login = 'in';
  pc.readyAt = 0;
  const riot = pc.processes[0].pid;
  assert.deepEqual(await pc.launcher.openLeague(), { opened: true });
  assert.equal(pc.processes.find(p => p.name === 'RiotClientServices.exe').pid, riot);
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

// Chronologie relevée sur le vrai Riot : 464 tant que le compte n'est pas chargé, une dizaine de secondes
// d'attente de Vanguard, LoL qui meurt aussitôt, puis Riot qui s'endort en se croyant en jeu.
const REAL = { listensAfter: 1500, loginAfter: 2000, readyAfter: 5000, vanguardMs: 10.5 * SECOND };

for (const [how, life] of [['aussitôt', 1500], ['entre deux lectures des processus', 300]]) {
  for (const idleLogin of ['unknown', 'out']) {
    test(`LoL meurt ${how}, Riot s'endort (API : ${idleLogin}) : réveillé, puis LoL s'ouvre vite`, async () => {
      const pc = fakeWindows({ ...REAL, dies: [life], idleLogin });
      let seen = false;
      const { listProcesses } = pc.deps;
      pc.launcher = createRiotLauncher({ ...pc.deps, listProcesses: async () => {
        seen ||= pc.leagues === 1 && pc.has('LeagueClient.exe');
        return listProcesses();
      } });
      assert.deepEqual(await pc.connect(), { opened: true });
      assert.equal(seen, life > SECOND);
      assert.equal(pc.wakeUps, 1);
      assert.equal(pc.launches.length, 2);
      assert.equal(pc.focusStolen, 0);
      assert.equal(pc.accepted, 2);
      assert.equal(pc.doubled, 0);
      assert.ok(pc.time < 50 * SECOND, `${pc.time} ms`);
      assert.ok(pc.launches[1] < 25 * SECOND, `réveil à ${pc.launches[1]} ms`);
      assert.ok(pc.messages.some(m => /refermé/.test(m || '')));
    });
  }
}

test('Riot attend Vanguard, interface visible : ni réveil ni seconde demande', async () => {
  const pc = fakeWindows({ ...REAL, vanguardMs: 40 * SECOND });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.accepted, 1);
  assert.equal(pc.launches.length, 1);
});

test('interface de Riot longue à apparaître : pas prise pour un sommeil', async () => {
  const pc = fakeWindows({ uiAfter: 40 * SECOND, listensAfter: 40 * SECOND, loginAfter: 42 * SECOND });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.launches.length, 1);
});

test('LoL qui se referme à chaque fois : relances espacées, puis un arrêt avec sa raison', async () => {
  const pc = fakeWindows({ ...REAL, dies: Array(50).fill(500) });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'league-closed' });
  assert.equal(pc.accepted, 4, 'un lancement et trois relances');
  assert.ok(pc.time < 4 * MINUTE, `${pc.time} ms`);
  assert.equal(pc.messages.at(-1), null);
});

test('réveil sans effet : Riot est fermé et rouvert une fois', async () => {
  const pc = fakeWindows({ ...REAL, dies: [300], wakes: false });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.wakeUps, 1);
  assert.equal(pc.launches.length, 3);
  assert.ok(pc.time < 80 * SECOND, `${pc.time} ms`);
});

test('Riot se rendort après avoir été rouvert, sans se réveiller : arrêt avec sa raison', async () => {
  const pc = fakeWindows({ ...REAL, dies: [300, 300, 300], wakes: false });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'riot-background' });
  assert.equal(pc.wakeUps, 2);
});

test('Riot endormi avant « Ouvrir LoL » : réveillé, sans être fermé', async () => {
  const pc = fakeWindows(REAL);
  pc.start('RiotClientServices.exe');
  pc.fallAsleep();
  const { pid } = pc.processes[0];
  assert.deepEqual(await pc.launcher.openLeague(), { opened: true });
  assert.equal(pc.processes[0].pid, pid);
  assert.equal(pc.wakeUps, 1);
  assert.equal(pc.accepted, 1);
});

test('mise à jour en cours après la fermeture de LoL : aucune relance avant la fin', async () => {
  const pc = fakeWindows({ ...REAL, dies: [300] });
  const { startRiot } = pc.deps;
  let end;
  pc.launcher = createRiotLauncher({ ...pc.deps, startRiot: async (options) => {
    if (pc.asleep) { pc.updating = true; end = pc.time + 2 * MINUTE; pc.at(2 * MINUTE, () => { pc.updating = false; }); }
    return startRiot(options);
  } });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.requests.filter(time => time > end - 2 * MINUTE && time < end).length, 0);
  assert.equal(pc.accepted, 2);
});

test('fenêtre de Riot fermée pendant une mise à jour : LoL n\'est pas redemandé', async () => {
  const pc = fakeWindows({ updateMs: 2 * MINUTE });
  const { requestLaunch } = pc.deps;
  pc.launcher = createRiotLauncher({ ...pc.deps, requestLaunch: async () => {
    pc.updating = true;
    pc.at(2 * MINUTE, () => { pc.updating = false; });
    pc.at(10 * SECOND, () => pc.stop('Riot Client.exe'));
    return requestLaunch();
  } });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.requests.length, 1);
  assert.equal(pc.launches.length, 1);
});

test('fenêtre de Riot fermée, une seule lecture du compte manquée : pas pris pour un sommeil', async () => {
  const pc = fakeWindows({ vanguardMs: 12 * SECOND });
  const { requestLaunch, checkLogin } = pc.deps;
  let missed = false;
  pc.launcher = createRiotLauncher({ ...pc.deps,
    requestLaunch: async () => { pc.at(SECOND, () => pc.stop('Riot Client.exe')); return requestLaunch(); },
    checkLogin: async () => {
      if (missed || !pc.accepted || pc.time < pc.requests[0] + 8 * SECOND) return checkLogin();
      missed = true;
      return 'unknown';
    } });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.ok(missed);
  assert.equal(pc.launches.length, 1);
  assert.equal(pc.requests.length, 1);
});

test('LoL apparu pendant la lecture du compte : rien n\'est redemandé', async () => {
  const pc = fakeWindows({ autoLaunch: true });
  const { checkLogin } = pc.deps;
  pc.launcher = createRiotLauncher({ ...pc.deps, checkLogin: async () => {
    const login = await checkLogin();
    if (login === 'in') pc.openLeagueWindow();
    return login;
  } });
  assert.deepEqual(await pc.connect(), { opened: true });
  assert.equal(pc.requests.length, 0);
});

test('arrêt pendant que Riot dort : il n\'est pas réveillé', async () => {
  const pc = fakeWindows({ ...REAL, dies: [300] });
  const { sleep } = pc.deps;
  pc.launcher = createRiotLauncher({ ...pc.deps, sleep: async (ms) => { await sleep(ms); if (pc.asleep) pc.launcher.cancel(); } });
  assert.deepEqual(await pc.connect(), { opened: false, reason: 'cancelled' });
  assert.equal(pc.wakeUps, 0);
});

test('journal : les étapes, les codes de Riot et les processus vus, rien d\'autre', async () => {
  const pc = fakeWindows({ ...REAL, dies: [1500] });
  pc.start('un-programme-personnel.exe');
  await pc.connect();
  const text = pc.log.join('\n');
  for (const part of ['464', '200', '+ LeagueClient.exe', '- LeagueClient.exe', '- Riot Client.exe', 'réveil', 'LoL ouvert']) {
    assert.ok(text.includes(part), `« ${part} » absent :\n${text}`);
  }
  assert.doesNotMatch(text, /personnel/);
  assert.ok(pc.log.length < 60, `${pc.log.length} lignes`);
});

test('journal : une erreur n\'y met pas son texte, qui peut contenir un chemin', async () => {
  const pc = fakeWindows();
  pc.launcher = createRiotLauncher({ ...pc.deps, startRiot: async () => { throw new Error('C:\\Users\\quelqu-un'); } });
  await assert.rejects(pc.connect());
  assert.match(pc.log.at(-1), /erreur/);
  assert.doesNotMatch(pc.log.join('\n'), /Users/);
});
