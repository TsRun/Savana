const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { readRiotLogin, readRiotAccount, requestLeagueLaunch, isLeagueUpdating } = require('../../electron/riotLogin.cjs');
const { parseTasklist } = require('../../electron/riotTokens.cjs');

/** Faux client Riot : `routes` associe un chemin à [statut, corps]. */
async function login(t, routes, { password = 'secret', read = readRiotLogin, received } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-riot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (!routes) return read(dir);
  const server = http.createServer((req, res) => {
    received?.push({ method: req.method, url: req.url, length: req.headers['content-length'] });
    const expected = 'Basic ' + Buffer.from('riot:secret').toString('base64');
    const [status, body] = req.headers.authorization === expected ? routes[req.url] || [404, {}] : [401, {}];
    res.writeHead(status).end(JSON.stringify(body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  fs.writeFileSync(path.join(dir, 'lockfile'), `Riot Client:123:${server.address().port}:${password}:http`);
  return read(dir);
}

test('compte connecté', async (t) => {
  assert.deepEqual(await login(t, { '/rso-auth/v1/authorization': [200, { subject: 'p1' }] }), { state: 'in', loggedIn: true, puuid: 'p1' });
});

test('Riot ID du compte connecté, donné par Riot', async (t) => {
  const riotId = async (routes) => (await login(t, routes, { read: readRiotAccount })).riotId;
  const signedIn = { '/rso-auth/v1/authorization': [200, { subject: 'p1' }] };
  assert.equal(await riotId({ ...signedIn, '/chat/v1/session': [200, { game_name: 'Zephyr', game_tag: 'EUW' }] }), 'Zephyr#EUW');
  assert.equal(await riotId({ ...signedIn, '/chat/v1/session': [200, { game_name: '' }], '/player-account/aliases/v1/current-player': [200, [{ game_name: 'A', tag_line: '1' }]] }), 'A#1');
  assert.equal(await riotId(signedIn), null, 'nom pas encore disponible');
  assert.equal(await riotId({ '/chat/v1/session': [200, { game_name: 'Zephyr', game_tag: 'EUW' }] }), null, 'personne de connecté');
});

test('ancienne version de Riot : la seconde adresse répond', async (t) => {
  assert.equal((await login(t, { '/entitlements/v1/token': [200, { subject: 'p1' }] })).puuid, 'p1');
});

test('personne de connecté', async (t) => {
  assert.equal((await login(t, {})).state, 'out');
});

test('Riot fermé, en panne ou lockfile périmé : on ne sait pas, ce n\'est pas un refus', async (t) => {
  assert.equal((await login(t, null)).state, 'unknown');
  assert.equal((await login(t, { '/rso-auth/v1/authorization': [503, {}] })).state, 'unknown');
  assert.equal((await login(t, {}, { password: 'ancien' })).state, 'unknown');
});

const LAUNCH = '/product-launcher/v1/products/league_of_legends/patchlines/live';

test('lancement de LoL : un POST authentifié, sans corps, comme le bouton « Jouer »', async (t) => {
  const received = [];
  assert.deepEqual(await login(t, { [LAUNCH]: [200, 'id'] }, { read: requestLeagueLaunch, received }), { accepted: true, status: 200 });
  assert.deepEqual(received, [{ method: 'POST', url: LAUNCH, length: '0' }]);
  assert.equal((await login(t, { [LAUNCH]: [204, null] }, { read: requestLeagueLaunch })).accepted, true);
});

test('lancement refusé, Riot fermé ou lockfile périmé : un refus, jamais une erreur', async (t) => {
  const ask = (routes, options) => login(t, routes, { read: requestLeagueLaunch, ...options });
  for (const status of [400, 404, 409, 500]) assert.deepEqual(await ask({ [LAUNCH]: [status, {}] }), { accepted: false, status });
  assert.deepEqual(await ask({}, { password: 'ancien' }), { accepted: false, status: 401 });
  assert.deepEqual(await ask(null), { accepted: false, status: null });
});

test('Riot ne répond pas à temps : un refus, sans mot de passe dans le résultat', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-riot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = http.createServer(() => {}); // reçoit, ne répond jamais
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  fs.writeFileSync(path.join(dir, 'lockfile'), `Riot Client:123:${server.address().port}:secret:http`);
  assert.deepEqual(await requestLeagueLaunch(dir, { timeoutMs: 50 }), { accepted: false, status: null });
});

test('mise à jour de LoL : oui seulement si Riot le dit', async (t) => {
  const PATCH = '/patch/v1/installs/league_of_legends.live/status';
  const updating = (routes, options) => login(t, routes, { read: isLeagueUpdating, ...options });
  assert.equal(await updating({ [PATCH]: [200, { patch: { state: 'updating' } }] }), true);
  assert.equal(await updating({ [PATCH]: [200, { patch: { state: 'up_to_date' } }] }), false);
  assert.equal(await updating({ [PATCH]: [200, {}] }), false);
  assert.equal(await updating({}), false, 'Riot en arrière-plan : adresse absente');
  assert.equal(await updating(null), false);
  assert.equal(await updating({}, { password: 'ancien' }), false);
});

test('Riot réveillé écoute sur un autre port : le lockfile est relu à chaque demande', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-riot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const listen = async (status) => {
    const server = http.createServer((req, res) => res.writeHead(status).end('{}'));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    fs.writeFileSync(path.join(dir, 'lockfile'), `Riot Client:123:${server.address().port}:secret:http`);
  };
  await listen(404);
  assert.deepEqual(await requestLeagueLaunch(dir), { accepted: false, status: 404 });
  await listen(200);
  assert.deepEqual(await requestLeagueLaunch(dir), { accepted: true, status: 200 });
});

test('liste des processus Windows', () => {
  assert.deepEqual(parseTasklist('"System","4","Services","0","148 K"\r\n"League of Legends.exe","8123","Console","1","1 204 K"\r\n'),
    [{ name: 'System', pid: 4 }, { name: 'League of Legends.exe', pid: 8123 }]);
  assert.deepEqual(parseTasklist('INFO: No tasks are running'), []);
});
