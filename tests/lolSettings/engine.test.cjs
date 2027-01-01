const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { startFakeLeague } = require('./fakeLcu.cjs');
const { createStore } = require('../../electron/lolSettings/store.cjs');
const { LolSettings } = require('../../electron/lolSettings/engine.cjs');

const PATCH_GAME = 'PATCH /lol-game-settings/v1/game-settings';
const PATCH_INPUT = 'PATCH /lol-game-settings/v1/input-settings';
const SAVE = 'POST /lol-game-settings/v1/save';

const MAIN = 'puuid-principal';
const ALT = 'puuid-secondaire';
const ACCOUNTS = [
  { key: 'k-main', puuid: MAIN, riotId: 'Principal#EUW' },
  // PUUID de l'API web, différent de celui du client
  { key: 'k-alt', puuid: 'puuid-chiffre-par-la-cle-api', riotId: 'Secondaire#EUW' }
];

let lol, dir, logs;

const newEngine = (timings, accounts = ACCOUNTS) => {
  const engine = new LolSettings({
    store: createStore(dir),
    locate: () => lol.installDir,
    timings: { settleMs: 0, verifyMs: 0, ...timings },
    log: m => logs.push(m)
  });
  engine.setAccounts(accounts);
  return engine;
};

/** Réglages de MAIN enregistrés, puis ALT connecté. */
async function engineWithMine(timings) {
  const engine = newEngine(timings);
  lol.loggedIn = MAIN;
  await engine.save();
  lol.loggedIn = ALT;
  await engine.tick();
  return engine;
}

const read = (...parts) => JSON.parse(fs.readFileSync(path.join(dir, ...parts), 'utf-8'));
const write = (data, ...parts) => {
  const file = path.join(dir, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
};
const copy = (value) => JSON.parse(JSON.stringify(value));
const backups = (puuid = ALT) => {
  const folder = path.join(dir, 'backups', puuid);
  return fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
};
const keysOf = ({ changes }) => changes.keys.map(({ label, from, to }) => `${label} : ${from} → ${to}`);
const spell1 = (puuid) => lol.settings(puuid).input.GameEvents.evtCastSpell1;

beforeEach(async () => {
  logs = [];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-store-'));
  lol = await startFakeLeague();
  lol.addAccount(MAIN, 'Principal#EUW', {
    General: { GameMouseSpeed: 55, Width: 2560 }, HUD: { MinimapScale: 2 }, Volume: { MasterVolume: 0.8 },
    Performance: { ShadowQuality: 0 }, GameEvents: { evtCastSpell1: '[a]' }
  });
  lol.addAccount(ALT, 'secondaire#euw', { champions: { 'Quickbinds.Ahri': { evtCastSpell1smart: '[x]' } } });
});

afterEach(async () => {
  // Quel que soit le scénario, le mot de passe du lockfile ne sort nulle part
  assert.ok(!logs.join('\n').includes(lol.password), 'mot de passe absent des logs');
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    const file = path.join(dir, f);
    if (fs.statSync(file).isFile()) assert.ok(!fs.readFileSync(file, 'utf-8').includes(lol.password));
  }
  await lol.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- Rien sans clic ----------

test('aucune écriture sans clic : démarrage, connexion, changement de compte, retour de partie', async () => {
  await engineWithMine();
  const requests = [];
  lol.onRequest = (route) => { requests.push(route); };

  const engine = newEngine({ pollMs: 5 });
  engine.start();
  for (const puuid of [ALT, null, MAIN, ALT]) {
    lol.loggedIn = puuid;
    await new Promise(r => setTimeout(r, 40));
  }
  lol.phase = 'InProgress';
  await new Promise(r => setTimeout(r, 40));
  lol.phase = 'None';
  await new Promise(r => setTimeout(r, 40));
  engine.stop();

  assert.equal(engine.getState().connected.key, 'k-alt');
  assert.ok(requests.length > 10);
  assert.ok(requests.every(r => r.startsWith('GET ')), 'uniquement des lectures');
  assert.equal(lol.writes.length, 0);
  assert.deepEqual(backups(), []);
});

test('compte connecté : relu à chaque demande, null s\'il est inconnu ou si personne n\'est connecté', async () => {
  const engine = newEngine();
  lol.loggedIn = MAIN;
  assert.equal(await engine.connectedKey(), 'k-main');
  lol.loggedIn = ALT;
  assert.equal(await engine.connectedKey(), 'k-alt');
  engine.setAccounts([ACCOUNTS[0]]);
  assert.equal(await engine.connectedKey(), null);
  lol.loggedIn = null;
  assert.equal(await engine.connectedKey(), null);
});

test('arrêté, le suivi ne demande plus rien à LoL', async () => {
  const engine = newEngine({ pollMs: 5 });
  engine.start();
  await new Promise(r => setTimeout(r, 30));
  engine.stop();
  await engine.ticking;
  let requests = 0;
  lol.onRequest = () => { requests++; };
  await new Promise(r => setTimeout(r, 30));
  assert.equal(requests, 0);
});

// ---------- Mes réglages ----------

test('enregistrer : réglages transférables du compte connecté, rien n\'est écrit dans LoL', async () => {
  const engine = newEngine();
  lol.loggedIn = MAIN;
  assert.deepEqual(await engine.save(), { riotId: 'Principal#EUW', type: 'saved' });
  assert.equal(lol.writes.length, 0);
  assert.equal(engine.getState().mine.riotId, 'Principal#EUW');
  const { settings } = engine.mine.current;
  assert.equal(settings.input.GameEvents.evtCastSpell1, '[a]');
  assert.equal(settings.game.General.Width, undefined);
  assert.equal(settings.game.Performance.ShadowQuality, undefined);

  assert.equal((await engine.save()).type, 'unchanged');
  assert.equal(engine.getState().mine.previous.length, 0);
});

test('ré-enregistrer garde la version précédente, qui peut être reprise', async () => {
  const engine = await engineWithMine();
  await engine.save();
  let { mine } = engine.getState();
  assert.equal(mine.riotId, 'secondaire#euw');
  assert.equal(mine.previous.length, 1);
  assert.equal(mine.previous[0].riotId, 'Principal#EUW');
  assert.ok(keysOf(mine.previous[0]).includes('Sort 1 : [a] → [q]'));

  engine.useVersion(mine.previous[0].savedAt);
  ({ mine } = newEngine().getState());
  assert.equal(mine.riotId, 'Principal#EUW');
  assert.deepEqual(mine.previous.map(v => v.riotId), ['secondaire#euw']);
  assert.equal(lol.writes.length, 0);
  assert.throws(() => engine.useVersion('inconnue'), /introuvable/);
});

test('réponse vide du client : ni enregistrement, ni écriture', async () => {
  const engine = await engineWithMine();
  lol.accounts[ALT].settings = { game: {}, input: {} };
  await assert.rejects(engine.save(), /incomplets/);
  await assert.rejects(engine.apply(), /incomplets/);
  assert.equal(engine.getState().mine.riotId, 'Principal#EUW');
  assert.equal(lol.writes.length, 0);
});

test('compte changé pendant l\'enregistrement : rien n\'est gardé', async () => {
  const engine = newEngine();
  lol.loggedIn = MAIN;
  lol.onRequest = (route) => { if (route.endsWith('/input-settings')) lol.loggedIn = ALT; };
  await assert.rejects(engine.save(), /a changé/);
  assert.equal(engine.getState().mine, null);
});

// ---------- Appliquer ----------

test('appliquer : sauvegarde, écrit, vérifie, laisse les réglages de la machine', async () => {
  const engine = await engineWithMine();
  const before = copy(lol.settings(ALT));
  const result = await engine.apply();
  assert.deepEqual(result, { riotId: 'secondaire#euw', type: 'written', count: 5, refused: 0 });

  const { game, input } = lol.settings(ALT);
  assert.equal(game.General.GameMouseSpeed, 55);
  assert.equal(game.HUD.MinimapScale, 2);
  assert.equal(game.Volume.MasterVolume, 0.8);
  assert.equal(input.GameEvents.evtCastSpell1, '[a]');
  assert.equal(input['Quickbinds.Ahri'].evtCastSpell1smart, '', 'touche de champion absente remise au général');
  assert.equal(game.General.Width, 1920, 'résolution intacte');
  assert.equal(game.Performance.ShadowQuality, 4, 'graphismes intacts');

  assert.ok(lol.writes.every(w => w.puuid === ALT), 'aucun autre compte touché');
  assert.equal(lol.writes.at(-1).route, SAVE);
  assert.deepEqual(read('backups', ALT, 'original.json').settings, before);
  assert.equal(engine.getState().busy, null);
});

test('déjà identiques : ni écriture ni sauvegarde', async () => {
  const engine = await engineWithMine();
  await engine.apply();
  const count = lol.writes.length;
  assert.equal((await engine.apply()).type, 'identical');
  assert.equal(lol.writes.length, count);
  assert.deepEqual(backups(), ['original.json']);
});

test('boutons inactifs avec leur raison, et refus au clic', async () => {
  const engine = newEngine();
  const blockedApply = async (pattern) => {
    await assert.rejects(engine.apply(), pattern);
    assert.match(engine.getState().blocked.apply, pattern);
    assert.equal(lol.writes.length, 0);
  };
  await blockedApply(/Ouvre LoL/);
  lol.loggedIn = ALT;
  await blockedApply(/Enregistre d'abord/);
  assert.equal(engine.getState().blocked.save, null);

  lol.loggedIn = MAIN;
  await engine.save();
  lol.loggedIn = ALT;
  for (const phase of ['InProgress', 'ChampSelect', 'Matchmaking', 'Reconnect', null]) {
    lol.phase = phase;
    await blockedApply(/en partie/);
    assert.match(engine.getState().blocked.putBack, /en partie/);
  }
  lol.phase = 'Lobby';
  lol.ready = false;
  await blockedApply(/charge/);
  lol.ready = true;

  lol.addAccount('puuid-inconnu', 'Inconnu#EUW');
  lol.loggedIn = 'puuid-inconnu';
  await blockedApply(/Ajoute d'abord ce compte/);
  await assert.rejects(engine.save(), /Ajoute d'abord ce compte/);

  lol.loggedIn = ALT;
  engine.locate = () => null;
  await blockedApply(/introuvable/);
  engine.locate = () => lol.installDir;
  assert.equal((await engine.apply()).type, 'written', 'accepté dans un salon');
});

test('attente après une connexion : le client peut servir les réglages du compte précédent', async () => {
  const engine = await engineWithMine({ settleMs: 0 });
  engine.timings.settleMs = 60;
  lol.loggedIn = MAIN;
  await engine.tick();
  await assert.rejects(engine.apply(), /charge les réglages/);
  await assert.rejects(engine.save(), /charge les réglages/);
  await new Promise(r => setTimeout(r, 70));
  await engine.tick();
  assert.equal(engine.getState().blocked.apply, null);
});

test('PersistedSettings.json en lecture seule : signalé, écriture refusée, enregistrement permis', async () => {
  const engine = await engineWithMine();
  const file = path.join(lol.installDir, 'Config', 'PersistedSettings.json');
  fs.chmodSync(file, 0o444);
  await assert.rejects(engine.apply(), /lecture seule/);
  assert.equal(engine.getState().readOnlyFile, file);
  assert.equal(engine.getState().blocked.save, null);
  assert.equal(fs.statSync(file).mode & 0o222, 0, 'fichier laissé tel quel');
  fs.chmodSync(file, 0o644);
  assert.equal((await engine.apply()).type, 'written');
});

test('partie lancée entre deux écritures : la seconde n\'a pas lieu, l\'historique permet de revenir', async () => {
  const engine = await engineWithMine();
  lol.onRequest = (route) => { if (route === PATCH_GAME) lol.phase = 'InProgress'; };
  await assert.rejects(engine.apply(), /en partie.*remets les anciens/s);
  assert.ok(!lol.writes.some(w => w.route === PATCH_INPUT));
  assert.deepEqual(backups(), ['original.json']);
});

test('compte changé avant ou pendant l\'écriture : le suivant n\'est pas touché', async () => {
  const engine = await engineWithMine();
  lol.addAccount('puuid-autre', 'Autre#EUW');
  lol.onRequest = (route) => { if (route.endsWith('/input-settings')) lol.loggedIn = 'puuid-autre'; };
  await assert.rejects(engine.apply(), /a changé/);
  assert.equal(lol.writes.length, 0);
  assert.deepEqual(backups(), []);

  lol.loggedIn = ALT;
  const untouched = copy(lol.settings('puuid-autre'));
  lol.onRequest = (route) => { if (route === SAVE || route === PATCH_INPUT) lol.loggedIn = 'puuid-autre'; };
  // Le changement survient pendant la requête elle-même : aucune requête suivante ne doit partir
  await assert.rejects(engine.apply(), /a changé/);
  assert.ok(!lol.writes.some(w => w.route === SAVE));
  assert.deepEqual(lol.settings('puuid-autre').game, untouched.game);
});

test('compte retiré de Savana ou application fermée pendant une écriture : la suite est annulée', async () => {
  const engine = await engineWithMine();
  lol.onRequest = (route) => { if (route === PATCH_GAME) engine.setAccounts([ACCOUNTS[0]]); };
  await assert.rejects(engine.apply(), /a changé/);
  assert.ok(!lol.writes.some(w => w.route === PATCH_INPUT));

  engine.setAccounts(ACCOUNTS);
  lol.settings(ALT).game.HUD.MinimapScale = 1;
  lol.onRequest = (route) => { if (route === PATCH_GAME) engine.stop(); };
  await assert.rejects(engine.apply(), /a changé/);
  assert.ok(!lol.writes.some(w => w.route === PATCH_INPUT));
});

test('deux clics : une seule opération', async () => {
  const engine = await engineWithMine();
  const first = engine.apply();
  assert.equal(engine.getState().busy, 'apply');
  await assert.rejects(engine.apply(), /déjà en cours/);
  await assert.rejects(engine.save(), /déjà en cours/);
  assert.equal((await first).type, 'written');
  assert.equal(lol.writes.filter(w => w.route === SAVE).length, 1);
});

test('sauvegarde impossible : rien n\'est écrit', async () => {
  const engine = await engineWithMine();
  engine.store.saveBackup = () => { throw Object.assign(new Error('plein'), { code: 'ENOSPC' }); };
  await assert.rejects(engine.apply(), /ENOSPC.*rien n'a été modifié/);
  assert.equal(lol.writes.length, 0);
});

test('valeur refusée par le client : comptée, le reste est appliqué', async () => {
  const engine = await engineWithMine();
  lol.refuse.add('HUD.MinimapScale');
  const result = await engine.apply();
  assert.equal(result.refused, 1);
  assert.equal(spell1(ALT), '[a]');
});

test('erreur ou fermeture du client pendant l\'écriture : échec expliqué, nouvel essai possible', async () => {
  const engine = await engineWithMine();
  lol.fail[PATCH_INPUT] = 500;
  await assert.rejects(engine.apply(), /HTTP 500.*remets les anciens/s);
  lol.fail = {};
  const result = await engine.apply();
  assert.equal(result.type, 'written');
  assert.equal(engine.history('k-alt').length, 2);

  await lol.close({ keepLockfile: true });
  await assert.rejects(engine.apply(), /Ouvre LoL/);
});

// ---------- Historique et remise en place ----------

test('historique : date, touches changées, remise en place toujours réversible', async () => {
  const engine = await engineWithMine();
  const before = copy(lol.settings(ALT));
  await engine.apply();
  const applied = copy(lol.settings(ALT));

  let [entry] = engine.history('k-alt');
  assert.equal(entry.id, 'original');
  assert.equal(entry.action, 'apply');
  assert.ok(Date.parse(entry.savedAt));
  assert.equal(entry.changes.count, 5);
  assert.deepEqual(keysOf(entry).sort(), ['Sort 1 : [q] → [a]', 'Sort 1, lancer rapide (Ahri) : [x] → touche générale']);

  assert.equal((await engine.putBack('k-alt', 'original')).type, 'written');
  assert.deepEqual(lol.settings(ALT), before);
  const history = engine.history('k-alt');
  assert.deepEqual(history.map(h => h.action), ['put-back', 'apply']);
  assert.ok(keysOf(history[0]).includes('Sort 1 : [a] → [q]'));

  await engine.putBack('k-alt', history[0].id);
  assert.deepEqual(lol.settings(ALT), applied);
});

test('raccourci de mode de jeu : remis aussi quand sa touche est libérée au même moment', async () => {
  lol.settings(ALT).input.GameEvents.evtTFTReroll = '[a]';
  lol.settings(MAIN).input.GameEvents.evtTFTReroll = '[f9]';
  const engine = await engineWithMine();
  await engine.apply();
  assert.equal(lol.settings(ALT).input.GameEvents.evtTFTReroll, '[f9]');
  assert.equal((await engine.putBack('k-alt', 'original')).refused, 0);
  assert.equal(lol.settings(ALT).input.GameEvents.evtTFTReroll, '[a]');
  assert.equal(spell1(ALT), '[q]');
});

test('remettre : refusé sur un autre compte, sans LoL, en partie ou pour une entrée inconnue', async () => {
  const engine = await engineWithMine();
  await engine.apply();
  const count = lol.writes.length;

  lol.loggedIn = MAIN;
  await assert.rejects(engine.putBack('k-alt', 'original'), /Connecte d'abord ce compte/);
  assert.equal(engine.history('k-alt').length, 1, 'historique visible même déconnecté');
  lol.loggedIn = null;
  await assert.rejects(engine.putBack('k-alt', 'original'), /Ouvre LoL/);
  lol.loggedIn = ALT;
  lol.phase = 'InProgress';
  await assert.rejects(engine.putBack('k-alt', 'original'), /en partie/);
  lol.phase = 'None';
  await assert.rejects(engine.putBack('k-alt', '2020-01-01T00-00-00-000Z'), /illisibles/);
  await assert.rejects(engine.putBack('k-alt', '../../state'), /inconnue/);
  assert.equal(lol.writes.length, count);
});

test('20 dernières sauvegardes au plus, l\'original jamais réécrit', async () => {
  const engine = await engineWithMine();
  const before = copy(lol.settings(ALT));
  for (let i = 0; i < 24; i++) {
    lol.settings(ALT).game.HUD.MinimapScale = 10 + i;
    await engine.apply();
  }
  assert.equal(backups().length, 21);
  const original = read('backups', ALT, 'original.json').settings;
  assert.equal(original.game.HUD.MinimapScale, 10);
  assert.deepEqual(original.input, before.input);
  assert.equal(engine.history('k-alt')[0].id > engine.history('k-alt')[1].id, true, 'plus récente en premier');
  assert.equal(engine.history('k-alt').at(-1).id, 'original');
});

// ---------- Fichiers de la première version ----------

test('fichiers de la synchro automatique : modèle et sauvegardes repris sans perte', async () => {
  const profile = { savedAt: '2026-12-29T17:00:00.000Z', settings: copy(lol.settings(MAIN)) };
  const old = { savedAt: '2026-12-29T17:50:01.123Z', settings: copy(lol.settings(ALT)) };
  const second = copy(old);
  second.savedAt = '2026-12-29T18:10:00.000Z';
  second.settings.input.GameEvents.evtCastSpell1 = '[e]';
  write({
    modelKeys: ['k-autre-base', 'k-main'],
    accounts: { 'k-main': { puuid: MAIN }, 'k-alt': { puuid: ALT, excluded: true, restorePending: true, last: null } }
  }, 'state.json');
  write(profile, 'profiles', 'k-main.json');
  write(old, 'backups', ALT, 'original.json');
  write(old, 'backups', ALT, '2026-12-29T17-50-01-123Z.json');
  write(second, 'backups', ALT, '2026-12-29T18-10-00-000Z.json');

  const engine = newEngine();
  const { mine } = engine.getState();
  assert.equal(mine.savedAt, profile.savedAt);
  assert.equal(mine.riotId, 'Principal#EUW');

  const history = engine.history('k-alt');
  assert.deepEqual(history.map(h => h.id), ['2026-12-29T18-10-00-000Z', '2026-12-29T17-50-01-123Z', 'original']);
  assert.equal(history[0].changes, null, 'changement inconnu : non inventé');
  assert.deepEqual(keysOf(history[1]), ['Sort 1 : [q] → [e]']);
  assert.deepEqual(keysOf(history[2]), ['Sort 1 : [q] → [e]']);

  // Ni la restauration en attente ni l'exclusion n'ont d'effet
  lol.loggedIn = ALT;
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  await engine.apply();
  assert.equal(spell1(ALT), '[a]');
  assert.deepEqual(read('backups', ALT, 'original.json'), old);
  assert.equal(backups().length, 4);
  assert.deepEqual(read('state.json').modelKeys, ['k-autre-base', 'k-main']);

  await engine.putBack('k-alt', '2026-12-29T18-10-00-000Z');
  assert.equal(spell1(ALT), '[e]');
});

test('fichier abîmé : ignoré ou mis de côté, sans bloquer le reste', async () => {
  const engine = await engineWithMine();
  await engine.apply();
  fs.writeFileSync(path.join(dir, 'state.json'), '{ abîmé');
  fs.writeFileSync(path.join(dir, 'mine', 'abime.json'), '{');
  fs.writeFileSync(path.join(dir, 'backups', ALT, '2026-01-01T00-00-00-000Z.json'), '');
  const next = newEngine();
  assert.equal(next.getState().mine.riotId, 'Principal#EUW');
  assert.ok(fs.existsSync(path.join(dir, 'state.corrupt.json')));
  await next.tick();
  assert.deepEqual(next.history('k-alt').map(h => h.id), ['original']);
});

// ---------- Plusieurs bases, plusieurs comptes ----------

test('deux bases Savana : chacune ses réglages et ses comptes', async () => {
  const other = [{ key: 'autre-alt', puuid: null, riotId: 'Secondaire#EUW' }];
  const engine = await engineWithMine();
  await engine.apply();

  const engine2 = newEngine({}, other);
  assert.equal(engine2.getState().mine, null);
  await assert.rejects(engine2.apply(), /Enregistre d'abord/);
  lol.settings(ALT).input.GameEvents.evtCastSpell1 = '[t]';
  await engine2.save();
  assert.deepEqual(engine2.history('k-alt'), [], 'compte d\'une autre base');

  assert.equal(newEngine().getState().mine.riotId, 'Principal#EUW');
  assert.equal(newEngine({}, other).getState().mine.riotId, 'secondaire#euw');
  assert.deepEqual(Object.keys(read('state.json').accounts).sort(), ['autre-alt', 'k-alt', 'k-main']);
});

test('modèle enregistré par une autre base avec la première version : pas repris', () => {
  write({ modelKeys: ['k-autre-base'], accounts: {} }, 'state.json');
  write({ savedAt: '2026-12-29T17:00:00.000Z', settings: lol.settings(MAIN) }, 'profiles', 'k-autre-base.json');
  assert.equal(newEngine().getState().mine, null);
  assert.ok(fs.existsSync(path.join(dir, 'profiles', 'k-autre-base.json')));
});

test('« Mes réglages » survivent à la suppression du compte dont ils viennent', async () => {
  const engine = await engineWithMine();
  engine.setAccounts([ACCOUNTS[1]]);
  engine.setAccounts([ACCOUNTS[1], { key: 'k-nouveau', puuid: null, riotId: 'Nouveau#EUW' }]);
  engine.setAccounts([{ key: 'k-nouveau', puuid: null, riotId: 'Nouveau#EUW' }]);
  assert.equal(engine.getState().mine.riotId, 'Principal#EUW');
});

test('PUUID différents : lien par Riot ID, conservé après un changement de pseudo', async () => {
  const engine = await engineWithMine();
  await engine.apply();
  lol.accounts[ALT].riotId = 'Renomme#EUW';
  const next = newEngine();
  await next.tick();
  assert.equal(next.getState().connected.key, 'k-alt');
  assert.equal(next.history('k-alt').length, 1);
});

test('certificat autosigné en HTTPS, comme le vrai client', async (t) => {
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-cert-'));
  t.after(() => fs.rmSync(certDir, { recursive: true, force: true }));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=rclient',
      '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')], { stdio: 'ignore' });
  } catch {
    return t.skip('openssl absent');
  }
  const { accounts } = lol;
  await lol.dispose();
  lol = await startFakeLeague({
    tls: { key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }
  });
  lol.accounts = accounts;
  const engine = await engineWithMine();
  assert.equal((await engine.apply()).type, 'written');
});
