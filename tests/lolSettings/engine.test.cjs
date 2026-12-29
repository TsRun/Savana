const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { startFakeLeague } = require('./fakeLcu.cjs');
const { createStore } = require('../../electron/lolSettings/store.cjs');
const { SettingsSync } = require('../../electron/lolSettings/engine.cjs');

const PATCH_GAME = 'PATCH /lol-game-settings/v1/game-settings';
const PATCH_INPUT = 'PATCH /lol-game-settings/v1/input-settings';
const SAVE = 'POST /lol-game-settings/v1/save';

const MODEL = 'puuid-modele';
const ALT = 'puuid-secondaire';
const ACCOUNTS = [
  { key: 'k-model', puuid: MODEL, riotId: 'Modele#EUW' },
  // PUUID de l'API web, différent de celui du client
  { key: 'k-alt', puuid: 'puuid-chiffre-par-la-cle-api', riotId: 'Secondaire#EUW' }
];

let lol, dir, logs, notices;

const newEngine = (timings, accounts = ACCOUNTS) => {
  const engine = new SettingsSync({
    store: createStore(dir),
    locate: () => lol.installDir,
    timings: { settleMs: 0, debounceMs: 0, verifyMs: 0, retryMs: 0, ...timings },
    log: m => logs.push(m)
  });
  engine.on('notice', n => notices.push(n));
  engine.setAccounts(accounts);
  return engine;
};

async function login(engine, puuid) {
  lol.loggedIn = null;
  await engine.tick();
  lol.loggedIn = puuid;
}

/** Moteur dont le profil du compte modèle est déjà enregistré, compte secondaire connecté. */
async function engineWithProfile(timings) {
  const engine = newEngine(timings);
  engine.setModel('k-model');
  lol.loggedIn = MODEL;
  await engine.tick();
  await engine.tick();
  assert.ok(engine.getState().profileSavedAt, 'profil enregistré');
  await login(engine, ALT);
  notices.length = 0;
  return engine;
}

const originalPath = () => path.join(dir, 'backups', ALT, 'original.json');
const lastResult = (engine) => engine.getState().accounts['k-alt']?.last?.result;

beforeEach(async () => {
  logs = [];
  notices = [];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-store-'));
  lol = await startFakeLeague();
  lol.addAccount(MODEL, 'Modele#EUW', {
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

test('sans compte modèle, aucune requête ni écriture', async () => {
  const engine = newEngine();
  let requests = 0;
  lol.onRequest = () => { requests++; };
  lol.loggedIn = ALT;
  await engine.tick();
  assert.equal(requests, 0);
  assert.equal(engine.getState().status, 'idle');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('modèle choisi mais jamais connecté : rien n\'est écrit', async () => {
  const engine = newEngine();
  engine.setModel('k-model');
  lol.loggedIn = ALT;
  await engine.tick();
  assert.equal(engine.getState().status, 'no-profile');
  assert.equal(lol.writes.length, 0);
});

test('applique le profil, vérifie, et laisse les réglages de la machine', async () => {
  const engine = await engineWithProfile();
  await engine.tick();

  const { game, input } = lol.settings(ALT);
  assert.equal(game.General.GameMouseSpeed, 55);
  assert.equal(game.HUD.MinimapScale, 2);
  assert.equal(game.Volume.MasterVolume, 0.8);
  assert.equal(input.GameEvents.evtCastSpell1, '[a]');
  assert.equal(input['Quickbinds.Ahri'].evtCastSpell1smart, '', 'touche de champion absente du modèle remise au global');
  assert.equal(game.General.Width, 1920, 'résolution intacte');
  assert.equal(game.Performance.ShadowQuality, 4, 'graphismes intacts');

  assert.ok(lol.writes.every(w => w.puuid === ALT), 'jamais d\'écriture sur le modèle');
  assert.equal(lol.writes.at(-1).route, SAVE);
  assert.equal(engine.getState().status, 'synced');
  assert.deepEqual(notices, [{ type: 'synced', key: 'k-alt', refused: 0 }]);

  // Une seule synchro par connexion
  const count = lol.writes.length;
  await engine.tick();
  assert.equal(lol.writes.length, count);
});

test('le profil suit les changements du modèle, une fois stables', async () => {
  const engine = newEngine({ debounceMs: 40 });
  engine.setModel('k-model');
  lol.loggedIn = MODEL;
  await engine.tick();
  await engine.tick();
  assert.equal(engine.getState().profileSavedAt, null, 'pas avant le délai');
  await new Promise(r => setTimeout(r, 60));
  await engine.tick();
  assert.equal(engine.profile.settings.game.General.GameMouseSpeed, 55);

  lol.settings().game.General.GameMouseSpeed = 60;
  await engine.tick();
  assert.equal(engine.profile.settings.game.General.GameMouseSpeed, 55);
  await new Promise(r => setTimeout(r, 60));
  await engine.tick();
  assert.equal(engine.profile.settings.game.General.GameMouseSpeed, 60);
  assert.equal(engine.profile.settings.game.General.Width, undefined, 'pas de réglage machine dans le profil');
});

test('pas de fuite vers le modèle : attend la stabilisation après une connexion', async () => {
  const engine = newEngine({ settleMs: 60 });
  engine.setModel('k-model');
  // Le client annonce le modèle mais renvoie encore les réglages du compte précédent
  const real = lol.accounts[MODEL].settings;
  lol.accounts[MODEL].settings = lol.accounts[ALT].settings;
  lol.loggedIn = MODEL;
  await engine.tick();
  await engine.tick();
  await engine.tick();
  assert.equal(engine.getState().profileSavedAt, null);
  lol.accounts[MODEL].settings = real;
  await new Promise(r => setTimeout(r, 80));
  await engine.tick();
  await engine.tick();
  assert.equal(engine.profile.settings.game.General.GameMouseSpeed, 55);
});

test('compte changé pendant la lecture du modèle : profil inchangé', async () => {
  const engine = newEngine();
  engine.setModel('k-model');
  lol.loggedIn = MODEL;
  await engine.tick();
  lol.onRequest = (route) => { if (route.endsWith('/input-settings')) lol.loggedIn = ALT; };
  await engine.tick();
  assert.equal(engine.getState().profileSavedAt, null);
});

test('réponse vide du client : ni profil, ni sauvegarde, ni écriture', async () => {
  const engine = await engineWithProfile();
  const before = JSON.stringify(engine.profile);
  lol.accounts[ALT].settings = { game: {}, input: {} };
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  assert.ok(!fs.existsSync(originalPath()));

  await login(engine, MODEL);
  lol.accounts[MODEL].settings = { game: {}, input: {} };
  await engine.tick();
  await engine.tick();
  assert.equal(JSON.stringify(engine.profile), before);
});

for (const [name, set] of [
  ['client pas prêt', () => { lol.ready = false; }],
  ['ready introuvable', () => { lol.fail['GET /lol-game-settings/v1/ready'] = 404; }],
  ['en partie', () => { lol.phase = 'InProgress'; }],
  ['sélection des champions', () => { lol.phase = 'ChampSelect'; }],
  ['phase inconnue', () => { lol.phase = null; }]
]) {
  test(`${name} : attend, puis applique au retour au calme`, async () => {
    const engine = await engineWithProfile();
    set();
    await engine.tick();
    assert.equal(lol.writes.length, 0);
    assert.equal(engine.getState().status, 'waiting');
    lol.ready = true;
    lol.fail = {};
    lol.phase = 'Lobby';
    await engine.tick();
    assert.equal(engine.getState().status, 'synced');
  });
}

test('partie lancée entre deux écritures : la seconde attend', async () => {
  const engine = await engineWithProfile();
  lol.onRequest = (route) => { if (route === PATCH_GAME) lol.phase = 'ChampSelect'; };
  await engine.tick();
  assert.deepEqual(lol.writes.map(w => w.route), [PATCH_GAME]);
  lol.onRequest = null;
  lol.phase = 'None';
  await engine.tick();
  assert.equal(engine.getState().status, 'synced');
  assert.equal(lol.settings(ALT).input.GameEvents.evtCastSpell1, '[a]');
});

test('changement de compte pendant une écriture : le suivant n\'est pas touché', async () => {
  const engine = await engineWithProfile();
  lol.addAccount('puuid-inconnu', 'Autre#EUW');
  lol.onRequest = (route) => {
    // Le compte change juste après la première écriture
    if (route === 'GET /lol-summoner/v1/current-summoner' && lol.writes.length) lol.loggedIn = 'puuid-inconnu';
  };
  await engine.tick();
  await engine.tick();
  assert.deepEqual(lol.writes.map(w => [w.puuid, w.route]), [[ALT, PATCH_GAME]]);
  assert.equal(engine.getState().status, 'unknown-account');
  assert.equal(notices.length, 0, 'aucun succès annoncé');
});

test('exclusion décidée pendant une écriture : la suite est annulée', async () => {
  const engine = await engineWithProfile();
  lol.onRequest = (route) => { if (route === PATCH_GAME) engine.setExcluded('k-alt', true); };
  await engine.tick();
  await engine.tick();
  assert.deepEqual(lol.writes.map(w => w.route), [PATCH_GAME]);
  assert.equal(engine.getState().status, 'excluded');
});

test('exclusion décidée juste avant l\'écriture : rien n\'est écrit', async () => {
  const engine = await engineWithProfile();
  lol.onRequest = (route) => { if (route.endsWith('/ready')) engine.setExcluded('k-alt', true); };
  await engine.tick();
  assert.equal(lol.writes.length, 0);
});

test('sauvegarde en échec : rien n\'est écrit', async () => {
  const engine = await engineWithProfile();
  // Un fichier à la place du dossier fait échouer la vraie écriture disque
  fs.writeFileSync(path.join(dir, 'backups'), '');
  for (let i = 0; i < 5; i++) await engine.tick();
  assert.equal(lol.writes.length, 0);
  assert.equal(engine.getState().status, 'error');
  assert.equal(lastResult(engine), 'backup-failed');
  assert.deepEqual(notices, [{ type: 'backup-failed', key: 'k-alt' }], 'signalé une seule fois');
});

test('sauvegarde d\'origine illisible : ni réécrite, ni ignorée', async () => {
  const engine = await engineWithProfile();
  fs.mkdirSync(path.dirname(originalPath()), { recursive: true });
  fs.writeFileSync(originalPath(), '{ abîmé');
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  assert.equal(fs.readFileSync(originalPath(), 'utf-8'), '{ abîmé');
});

test('valeur refusée par le client : signalée, le reste est appliqué', async () => {
  const engine = await engineWithProfile();
  lol.refuse.add('HUD.MinimapScale');
  await engine.tick();
  assert.deepEqual(engine.getState().accounts['k-alt'].last.refused, ['HUD.MinimapScale']);
  assert.equal(notices[0].refused, 1);
  assert.equal(lol.settings(ALT).game.General.GameMouseSpeed, 55);
});

test('erreur du client à l\'écriture : trois essais puis arrêt', async () => {
  const engine = await engineWithProfile();
  let tries = 0;
  lol.fail[PATCH_INPUT] = 500;
  lol.onRequest = (route) => { if (route === PATCH_INPUT) tries++; };
  for (let i = 0; i < 6; i++) await engine.tick();
  assert.equal(tries, 3);
  assert.equal(lastResult(engine), 'failed');
  assert.ok(!notices.some(n => n.type === 'synced'));
});

test('client fermé en cours d\'écriture : échec, puis reprise à la connexion suivante', async () => {
  const engine = await engineWithProfile();
  let closing;
  lol.onRequest = (route) => { if (route === PATCH_INPUT) closing = lol.close({ keepLockfile: true }); };
  await engine.tick();
  await closing;
  assert.equal(lastResult(engine), 'failed');
  await engine.tick();
  assert.equal(engine.getState().status, 'lol-closed', 'lockfile périmé = client fermé');

  const accounts = lol.accounts;
  const old = lol;
  lol = await startFakeLeague();
  Object.assign(lol, { accounts, loggedIn: ALT });
  await engine.tick();
  assert.equal(engine.getState().status, 'synced');
  await old.dispose().catch(() => fs.rmSync(old.installDir, { recursive: true, force: true }));
});

test('compte exclu : jamais touché', async () => {
  const engine = await engineWithProfile();
  engine.setExcluded('k-alt', true);
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  engine.setExcluded('k-alt', false);
  await engine.tick();
  assert.equal(engine.getState().status, 'synced');
});

test('restauration : réglages d\'origine rendus, compte exclu, original intact', async () => {
  const engine = await engineWithProfile();
  const before = structuredClone(lol.settings(ALT));
  await engine.tick();
  const original = fs.readFileSync(originalPath(), 'utf-8');

  // Deuxième synchro avec un profil différent : l'original ne bouge pas
  await login(engine, MODEL);
  lol.settings().game.General.GameMouseSpeed = 70;
  await engine.tick();
  await engine.tick();
  await login(engine, ALT);
  await engine.tick();
  assert.equal(lol.settings(ALT).game.General.GameMouseSpeed, 70);
  assert.equal(fs.readFileSync(originalPath(), 'utf-8'), original);

  // Demandée compte déconnecté, faite à la connexion suivante
  lol.loggedIn = null;
  await engine.tick();
  engine.requestRestore('k-alt');
  await engine.tick();
  assert.equal(engine.getState().accounts['k-alt'].restorePending, true);
  lol.loggedIn = ALT;
  await engine.tick();
  assert.deepEqual(lol.settings(ALT), before);
  const { excluded, restorePending } = engine.getState().accounts['k-alt'];
  assert.deepEqual({ excluded, restorePending }, { excluded: true, restorePending: false });

  await login(engine, ALT);
  await engine.tick();
  assert.deepEqual(lol.settings(ALT), before, 'pas réécrasé');
  assert.equal(fs.readFileSync(originalPath(), 'utf-8'), original);
});

test('restauration refusée sans sauvegarde ou sur le modèle', async () => {
  const engine = await engineWithProfile();
  assert.throws(() => engine.requestRestore('k-alt'), /Aucune sauvegarde/);
  assert.throws(() => engine.requestRestore('k-model'), /modèle/);
  assert.throws(() => engine.setExcluded('k-model', true), /modèle/);
});

test('compte absent de Savana : jamais touché', async () => {
  const engine = await engineWithProfile();
  lol.addAccount('puuid-inconnu', 'Autre#EUW');
  await login(engine, 'puuid-inconnu');
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  assert.equal(engine.getState().status, 'unknown-account');
});

test('PUUID différents : lien par Riot ID, conservé après un changement de pseudo', async () => {
  const engine = await engineWithProfile();
  await engine.tick();
  assert.equal(engine.getState().connected.key, 'k-alt');
  lol.accounts[ALT].riotId = 'NouveauPseudo#EUW';
  await login(engine, ALT);
  await engine.tick();
  assert.equal(engine.getState().connected.key, 'k-alt');
});

test('changer de modèle : l\'ancien profil n\'est plus appliqué', async () => {
  const engine = await engineWithProfile();
  engine.setModel('k-alt');
  await login(engine, MODEL);
  await engine.tick();
  assert.equal(engine.getState().status, 'no-profile');
  assert.equal(lol.writes.length, 0);
});

test('supprimer le compte modèle de Savana arrête tout, les sauvegardes restent', async () => {
  const engine = await engineWithProfile();
  await engine.tick();
  engine.forgetAccount('k-model');
  engine.forgetAccount('k-alt');
  lol.writes.length = 0;
  await login(engine, ALT);
  await engine.tick();
  assert.equal(engine.getState().modelKey, null);
  assert.equal(lol.writes.length, 0);
  assert.ok(fs.existsSync(originalPath()));
});

// Le dossier lol-settings est partagé entre version de dev, version installée et
// utilisateurs Savana, dont les bases (donc les clés de compte) diffèrent.
const OTHER_BASE = [
  { key: 'p-model', puuid: MODEL, riotId: 'Modele#EUW' },
  { key: 'p-alt', puuid: ALT, riotId: 'Secondaire#EUW' }
];

test('modèle choisi dans une autre base : rien n\'est lu ni écrit, le choix de l\'autre base reste', async () => {
  await engineWithProfile();
  lol.settings(MODEL).game.General.GameMouseSpeed = 77;

  const other = newEngine({}, OTHER_BASE);
  let requests = 0;
  lol.onRequest = () => { requests++; };
  for (const puuid of [ALT, MODEL]) {
    await login(other, puuid);
    await other.tick();
    await other.tick();
  }
  assert.equal(requests, 0);
  assert.equal(lol.writes.length, 0);
  assert.equal(lol.settings(MODEL).game.General.GameMouseSpeed, 77);
  const { modelKey, profileSavedAt, status, accounts } = other.getState();
  assert.deepEqual({ modelKey, profileSavedAt, status, accounts },
    { modelKey: null, profileSavedAt: null, status: 'idle', accounts: {} });

  const first = newEngine();
  assert.equal(first.getState().modelKey, 'k-model');
  assert.ok(first.getState().profileSavedAt);
});

test('chaque base garde son modèle et son profil', async () => {
  await engineWithProfile();
  const other = newEngine({}, OTHER_BASE);
  other.setModel('p-alt');
  await other.tick();
  await other.tick();
  assert.ok(other.getState().profileSavedAt);
  other.setModel(null);

  const first = newEngine();
  assert.equal(first.getState().modelKey, 'k-model');
  assert.equal(first.profile.settings.game.General.GameMouseSpeed, 55);
  assert.equal(newEngine({}, OTHER_BASE).getState().modelKey, null);
});

test('deux Savana ouverts en même temps : aucun n\'efface les choix de l\'autre', async () => {
  const first = newEngine();
  const other = newEngine({}, OTHER_BASE);
  first.setModel('k-model');
  other.setModel('p-model');
  other.setExcluded('p-alt', true);
  first.setExcluded('k-alt', true);
  assert.equal(newEngine().getState().modelKey, 'k-model');
  const again = newEngine({}, OTHER_BASE).getState();
  assert.equal(again.modelKey, 'p-model');
  assert.equal(again.accounts['p-alt'].excluded, true);
});

test('exclu ou restauré dans une base : pas réécrit par une autre sans modèle', async () => {
  const engine = await engineWithProfile();
  const before = structuredClone(lol.settings(ALT));
  await engine.tick();
  engine.requestRestore('k-alt');

  // Restauration encore en attente : elle appartient à la première base
  lol.writes.length = 0;
  const other = newEngine({}, OTHER_BASE);
  await login(other, ALT);
  await other.tick();
  assert.equal(lol.writes.length, 0);
  assert.equal(other.getState().status, 'idle');

  await login(engine, ALT);
  await engine.tick();
  assert.deepEqual(lol.settings(ALT), before);
  await login(other, ALT);
  await other.tick();
  assert.deepEqual(lol.settings(ALT), before);
});

test('restauration sans modèle : faite pour un compte de la liste, seul touché', async () => {
  const engine = await engineWithProfile();
  const before = structuredClone(lol.settings(ALT));
  await engine.tick();
  engine.setModel(null);
  engine.requestRestore('k-alt');
  lol.writes.length = 0;
  await login(engine, MODEL);
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  assert.equal(engine.getState().status, 'idle');
  await login(engine, ALT);
  await engine.tick();
  assert.deepEqual(lol.settings(ALT), before);
});

test('choix refusés pour un compte hors de la liste', async () => {
  const engine = await engineWithProfile();
  await engine.tick();
  engine.setAccounts(OTHER_BASE);
  assert.throws(() => engine.requestRestore('k-alt'), /absent/);
  assert.throws(() => engine.setExcluded('k-alt', true), /absent/);
  assert.throws(() => engine.setModel('k-model'), /absent/);
});

for (const step of ['GET /lol-game-settings/v1/input-settings', PATCH_GAME]) {
  test(`modèle retiré de la liste pendant ${step} : la suite est annulée`, async () => {
    const engine = await engineWithProfile();
    lol.onRequest = (route) => { if (route === step) engine.setAccounts([ACCOUNTS[1]]); };
    await engine.tick();
    lol.onRequest = null;
    await engine.tick();
    assert.deepEqual(lol.writes.map(w => w.route), step === PATCH_GAME ? [PATCH_GAME] : []);
    assert.equal(engine.getState().status, 'idle');

    // De retour dans la liste : la synchro reprend
    engine.setAccounts(ACCOUNTS);
    await engine.tick();
    assert.equal(engine.getState().status, 'synced');
    assert.equal(lol.settings(ALT).input.GameEvents.evtCastSpell1, '[a]');
  });
}

test('modèle retiré de la liste pendant sa lecture : profil inchangé', async () => {
  const engine = await engineWithProfile();
  await login(engine, MODEL);
  lol.settings().game.General.GameMouseSpeed = 77;
  await engine.tick();
  lol.onRequest = (route) => { if (route.startsWith('GET /lol-game-settings/v1/game')) engine.setAccounts([ACCOUNTS[1]]); };
  await engine.tick();
  lol.onRequest = null;
  engine.setAccounts(ACCOUNTS);
  assert.equal(engine.profile.settings.game.General.GameMouseSpeed, 55);
});

test('PersistedSettings.json en lecture seule : signalé, reprise une fois corrigé', async () => {
  const engine = await engineWithProfile();
  const file = path.join(lol.installDir, 'Config', 'PersistedSettings.json');
  fs.chmodSync(file, 0o444);
  await engine.tick();
  assert.equal(engine.getState().readOnlyFile, file);
  assert.equal(engine.getState().status, 'read-only');
  assert.equal(lol.writes.length, 0);
  fs.chmodSync(file, 0o644);
  await engine.tick();
  assert.equal(engine.getState().status, 'synced');
});

test('choix conservés après redémarrage ; état illisible = aucune écriture', async () => {
  const engine = await engineWithProfile();
  await engine.tick();
  const again = newEngine();
  assert.equal(again.getState().modelKey, 'k-model');
  assert.ok(again.getState().profileSavedAt);

  fs.writeFileSync(path.join(dir, 'state.json'), '{ abîmé');
  lol.writes.length = 0;
  const broken = newEngine();
  await broken.tick();
  assert.equal(broken.getState().modelKey, null);
  assert.equal(lol.writes.length, 0);
  assert.ok(fs.existsSync(path.join(dir, 'state.corrupt.json')));
});

test('dix sauvegardes récentes au plus', async () => {
  const store = createStore(dir);
  for (let i = 0; i < 14; i++) {
    store.saveRecent(ALT, { i });
    await new Promise(r => setTimeout(r, 2));
  }
  const files = fs.readdirSync(path.join(dir, 'backups', ALT)).sort();
  assert.equal(files.length, 10);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'backups', ALT, files.at(-1)))).settings.i, 13);
});

test('boucle réelle : start synchronise seule, stop arrête tout', async () => {
  const engine = await engineWithProfile({ pollMs: 10 });
  engine.start();
  const deadline = Date.now() + 3000;
  while (engine.getState().status !== 'synced' && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
  engine.stop();
  await engine.ticking;
  assert.equal(engine.getState().status, 'synced');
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
  const engine = await engineWithProfile();
  await engine.tick();
  assert.equal(engine.getState().status, 'synced');
});
