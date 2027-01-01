// Modification de « Mes réglages » et application automatique, contre le faux client LoL.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startFakeLeague } = require('./fakeLcu.cjs');
const { createStore } = require('../../electron/lolSettings/store.cjs');
const { LolSettings } = require('../../electron/lolSettings/engine.cjs');

const MAIN = 'puuid-principal';
const ALT = 'puuid-secondaire';
const ACCOUNTS = [
  { key: 'k-main', puuid: MAIN, riotId: 'Principal#EUW' },
  { key: 'k-alt', puuid: ALT, riotId: 'Secondaire#EUW' }
];
const SPELL1 = 'input|GameEvents|evtCastSpell1';
const SPELL2 = 'input|GameEvents|evtCastSpell2';
const SCALE = 'game|HUD|MinimapScale';
const PATCH_GAME = 'PATCH /lol-game-settings/v1/game-settings';

let lol, dir;
const newEngine = (timings, accounts = ACCOUNTS) => {
  const engine = new LolSettings({
    store: createStore(dir), locate: () => lol.installDir,
    timings: { settleMs: 0, verifyMs: 0, autoDelayMs: 0, ...timings }
  });
  engine.setAccounts(accounts);
  return engine;
};
/** Réglages de MAIN enregistrés, MAIN encore connecté. */
async function ready(timings) {
  const engine = newEngine(timings);
  lol.loggedIn = MAIN;
  await engine.save();
  return engine;
}
async function login(engine, puuid) {
  lol.loggedIn = puuid;
  await engine.tick();
}
const spell1 = (puuid) => lol.settings(puuid).input.GameEvents.evtCastSpell1;
const row = (engine, id) => engine.page().categories.flatMap(c => c.groups.flatMap(g => g.rows)).find(r => r.id === id);

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-auto-'));
  lol = await startFakeLeague();
  lol.addAccount(MAIN, 'Principal#EUW', { GameEvents: { evtCastSpell1: '[a]' } });
  lol.addAccount(ALT, 'Secondaire#EUW');
});
afterEach(async () => {
  await lol.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- Modifier ----------

test('aucun « Mes réglages » : pas de page, modification et automatique refusés', () => {
  const engine = newEngine();
  assert.equal(engine.page(), null);
  assert.throws(() => engine.edit(SPELL1, { chord: '[e]' }), /Enregistre/);
  assert.throws(() => engine.setAutomatic(true), /Enregistre/);
});

test('modifier : gardé au redémarrage, rien dans LoL avant « Appliquer »', async () => {
  let engine = await ready();
  engine.edit(SPELL1, { chord: '[e]' });
  await login(engine, ALT);
  assert.equal(lol.writes.length, 0);

  engine = newEngine();
  assert.deepEqual(row(engine, SPELL1).value, ['[e]']);
  assert.deepEqual(row(engine, SPELL1).before, ['[a]']);
  assert.equal(engine.getState().mine.edited, 1);

  await engine.apply();
  assert.equal(spell1(ALT), '[e]');
  assert.equal(engine.getState().mine.edited, 0);
  assert.equal(row(engine, SPELL1).before, undefined);
});

test('une série de modifications : une seule ancienne version', async () => {
  const engine = await ready();
  for (let i = 0; i < 30; i++) engine.edit(SCALE, 10 + i);
  const { mine } = engine.getState();
  assert.equal(mine.previous.length, 1);
  assert.equal(engine.mine.previous[0].settings.game.HUD.MinimapScale, 1);

  // Appliquée d'un clic : la suite est une nouvelle série
  await engine.apply();
  engine.edit(SCALE, 80);
  assert.equal(engine.getState().mine.previous.length, 2);
  assert.equal(engine.mine.previous[0].settings.game.HUD.MinimapScale, 0.39);
});

test('tout annuler rend « Mes réglages » et leurs 20 versions comme avant', async () => {
  const engine = await ready({ seriesMs: 0 });
  for (let i = 0; i < 25; i++) { engine.edit(SCALE, 10 + i); }
  engine.timings.seriesMs = 60000;
  await engine.apply();
  const before = engine.getState().mine;
  assert.equal(before.previous.length, 20);
  engine.edit(SPELL1, { chord: '[e]' });
  engine.edit(SCALE, 90);
  engine.undo(SPELL1);
  assert.equal(engine.getState().mine.edited, 1);
  engine.undo(SCALE);
  assert.deepEqual(engine.getState().mine, before);
});

test('touche en double : rien ne s\'applique, ni à la main ni tout seul', async () => {
  const engine = await ready();
  engine.setAutomatic(true);
  engine.edit(SPELL1, { chord: '[w]' });
  await login(engine, ALT);
  assert.equal(lol.writes.length, 0);
  assert.match(engine.getState().blocked.apply, /en double/);
  await assert.rejects(engine.apply(), /en double/);

  // Gardé de côté puis repris, le doublon reste signalé
  lol.loggedIn = ALT;
  await engine.save();
  engine.useVersion(engine.getState().mine.previous[0].savedAt);
  assert.match(engine.getState().blocked.apply, /en double/);

  engine.edit(SPELL2, { chord: '' });
  await engine.tick();
  assert.equal(spell1(ALT), '[w]');
});

// ---------- Automatique ----------

test('automatique : coupé au départ, puis appliqué à la connexion, avec une sauvegarde', async () => {
  const engine = await ready();
  assert.equal(engine.getState().automatic, false);
  await login(engine, ALT);
  assert.equal(lol.writes.length, 0);

  engine.setAutomatic(true);
  await engine.tick();
  assert.equal(spell1(ALT), '[a]');
  const [entry] = engine.history('k-alt');
  assert.equal(entry.action, 'auto');
  const { at, ...result } = engine.getState().autoResult;
  assert.ok(Date.parse(at));
  assert.deepEqual(result, { riotId: 'Secondaire#EUW', type: 'written', count: 1, refused: 0 });
});

test('automatique : gardé au redémarrage, sans différence rien n\'est écrit ni gardé', async () => {
  (await ready()).setAutomatic(true);
  const engine = newEngine();
  assert.equal(engine.getState().automatic, true);
  await login(engine, MAIN);
  await engine.tick();
  assert.equal(lol.writes.length, 0);
  assert.deepEqual(engine.history('k-main'), []);
  assert.equal(engine.getState().autoResult, null);
});

test('automatique : des changements rapprochés font une seule application', async () => {
  const engine = await ready({ autoDelayMs: 80 });
  engine.setAutomatic(true);
  await engine.tick();
  for (const value of [20, 30, 40]) {
    engine.edit(SCALE, value);
    await engine.tick();
  }
  assert.equal(lol.writes.length, 0);
  await new Promise(r => setTimeout(r, 90));
  await engine.tick();
  assert.equal(lol.settings(MAIN).game.HUD.MinimapScale, 0.4);
  assert.equal(engine.history('k-main').length, 1);

  // La série continue après une application automatique : toujours une seule version
  engine.edit(SCALE, 50);
  assert.equal(engine.getState().mine.previous.length, 1);
});

test('automatique en partie : attend la fin, même si la partie commence pendant l\'écriture', async () => {
  const engine = await ready();
  engine.setAutomatic(true);
  lol.phase = 'InProgress';
  await login(engine, ALT);
  engine.edit(SCALE, 60);
  await engine.tick();
  assert.equal(lol.writes.length, 0);

  lol.phase = 'None';
  lol.onRequest = (route) => { if (route === PATCH_GAME) lol.phase = 'ChampSelect'; };
  await engine.tick();
  assert.equal(spell1(ALT), '[q]');
  assert.equal(engine.getState().autoResult, null, 'rien à signaler : ce n\'est que partie remise');
  lol.onRequest = null;
  await engine.tick();
  assert.equal(spell1(ALT), '[q]');
  lol.phase = 'None';
  await engine.tick();
  assert.equal(spell1(ALT), '[a]');
});

test('échec automatique : un message, pas de boucle, nouvel essai au changement suivant ou à la reconnexion', async () => {
  const engine = await ready();
  engine.setAutomatic(true);
  let tries = 0;
  lol.onRequest = (route) => { if (route.startsWith('PATCH')) tries++; };
  lol.fail[PATCH_GAME] = 500;
  lol.fail['PATCH /lol-game-settings/v1/input-settings'] = 500;
  await login(engine, ALT);
  for (let i = 0; i < 4; i++) await engine.tick();
  assert.equal(tries, 1);
  assert.match(engine.getState().autoResult.error, /HTTP 500/);

  engine.edit(SCALE, 60);
  for (let i = 0; i < 3; i++) await engine.tick();
  assert.equal(tries, 2);

  await login(engine, null);
  lol.fail = {};
  await login(engine, ALT);
  assert.equal(spell1(ALT), '[a]');
  assert.equal(engine.getState().autoResult.type, 'written');
});

test('réglage refusé par LoL : pas réécrit à chaque connexion', async () => {
  const engine = await ready();
  engine.edit(SCALE, 60);
  engine.setAutomatic(true);
  lol.refuse.add('HUD.MinimapScale');
  await login(engine, ALT);
  assert.equal(engine.getState().autoResult.refused, 1);
  const { length } = lol.writes;
  await login(engine, null);
  await login(engine, ALT);
  assert.equal(lol.writes.length, length);
  assert.equal(engine.history('k-alt').length, 1);
});

test('compte exclu : laissé tel quel, gardé au redémarrage, un nouveau compte est inclus', async () => {
  let engine = await ready();
  engine.setAutomatic(true);
  engine.setExcluded('k-alt', true);
  await login(engine, ALT);
  assert.equal(lol.writes.length, 0);

  engine = newEngine();
  assert.deepEqual(engine.getState().excluded, ['k-alt']);
  await login(engine, ALT);
  assert.equal(lol.writes.length, 0);

  lol.addAccount('puuid-nouveau', 'Nouveau#EUW');
  engine.setAccounts([...ACCOUNTS, { key: 'k-new', puuid: 'puuid-nouveau', riotId: 'Nouveau#EUW' }]);
  await login(engine, 'puuid-nouveau');
  assert.equal(spell1('puuid-nouveau'), '[a]');

  engine.setExcluded('k-alt', false);
  await login(engine, ALT);
  assert.equal(spell1(ALT), '[a]');
  assert.throws(() => engine.setExcluded('k-inconnu', true), /introuvable/);
});

test('remettre avec l\'automatique : le compte est exclu, sinon la connexion suivante l\'effacerait', async () => {
  const engine = await ready();
  engine.setAutomatic(true);
  await login(engine, ALT);
  const result = await engine.putBack('k-alt', 'original');
  assert.equal(result.excluded, true);
  assert.deepEqual(engine.getState().excluded, ['k-alt']);
  await login(engine, null);
  await login(engine, ALT);
  assert.equal(spell1(ALT), '[q]');

  // À la main, ou déjà exclu : rien de plus à dire
  await engine.apply();
  assert.equal((await engine.putBack('k-alt', 'original')).excluded, false);
});

test('remettre qui échoue avant d\'écrire : le compte reste inclus', async () => {
  const engine = await ready();
  engine.setAutomatic(true);
  await login(engine, ALT);
  engine.store.saveBackup = () => { throw new Error('plein'); };
  await assert.rejects(engine.putBack('k-alt', 'original'), /rien n'a été modifié/);
  assert.deepEqual(engine.getState().excluded, []);
});

test('un clic pendant une application automatique attend son tour', async () => {
  const engine = await ready();
  engine.setAutomatic(true);
  lol.loggedIn = ALT;
  const tick = engine.tick();
  while (engine.getState().busy !== 'auto') await new Promise(r => setImmediate(r));
  const [result, key] = await Promise.all([engine.apply(), engine.connectedKey(), tick]);
  assert.equal(result.type, 'identical');
  assert.ok(key === 'k-alt' || key === null);
});

test('les sauvegardes automatiques ne chassent pas celles demandées', async () => {
  const engine = await ready();
  lol.loggedIn = ALT;
  await engine.apply();
  lol.settings(ALT).game.HUD.MinimapScale = 0.11;
  await engine.apply();
  engine.setAutomatic(true);
  for (let i = 0; i < 23; i++) {
    engine.edit(SCALE, 20 + i);
    await engine.tick();
  }
  const actions = engine.history('k-alt').map(h => h.action);
  assert.equal(actions.filter(a => a === 'auto').length, 20);
  assert.equal(actions.filter(a => a === 'apply').length, 2);
});

test('fichiers d\'avant la page : « Mes réglages », versions et historique relus sans perte', async () => {
  const at = (day) => `2026-12-${day}T10:00:00.000Z`;
  const settings = JSON.parse(JSON.stringify(lol.settings(MAIN)));
  const older = { savedAt: at(28), riotId: 'Secondaire#EUW', settings: JSON.parse(JSON.stringify(lol.settings(ALT))) };
  const current = { savedAt: at(29), riotId: 'Principal#EUW', settings };
  const put = (data, ...parts) => {
    fs.mkdirSync(path.dirname(path.join(dir, ...parts)), { recursive: true });
    fs.writeFileSync(path.join(dir, ...parts), JSON.stringify(data));
  };
  put({ accounts: { 'k-alt': { puuid: ALT } } }, 'state.json');
  put({ keys: ['k-main', 'k-alt'], current, previous: [older] }, 'mine', '0011223344556677.json');
  put({ savedAt: at(28), action: 'apply', patch: { game: {}, input: { GameEvents: { evtCastSpell1: '[a]' } } }, settings: older.settings }, 'backups', ALT, 'original.json');

  const engine = newEngine();
  const state = engine.getState();
  assert.equal(state.automatic, false);
  assert.deepEqual(state.excluded, []);
  assert.equal(state.mine.edited, 0);
  assert.deepEqual(engine.mine.current, current);
  assert.deepEqual(engine.mine.previous, [older]);
  assert.equal(engine.history('k-alt').length, 1);

  engine.edit(SPELL1, { chord: '[e]' });
  const { previous } = createStore(dir).findMine(['k-alt']);
  assert.deepEqual(previous, [current, older]);
});
