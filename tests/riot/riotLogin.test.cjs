const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { readRiotLogin, readRiotAccount } = require('../../electron/riotLogin.cjs');
const { parseTasklist } = require('../../electron/riotTokens.cjs');

/** Faux client Riot : `routes` associe un chemin à [statut, corps]. */
async function login(t, routes, { password = 'secret', read = readRiotLogin } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-riot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (!routes) return readRiotLogin(dir);
  const server = http.createServer((req, res) => {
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

test('liste des processus Windows', () => {
  assert.deepEqual(parseTasklist('"System","4","Services","0","148 K"\r\n"League of Legends.exe","8123","Console","1","1 204 K"\r\n'),
    [{ name: 'System', pid: 4 }, { name: 'League of Legends.exe', pid: 8123 }]);
  assert.deepEqual(parseTasklist('INFO: No tasks are running'), []);
});
