const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { readRiotLogin } = require('../../electron/riotLogin.cjs');
const { parseTasklist } = require('../../electron/riotTokens.cjs');

/** Faux client Riot : `routes` associe un chemin à [statut, corps]. */
async function login(t, routes, { password = 'secret' } = {}) {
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
  return readRiotLogin(dir);
}

test('compte connecté', async (t) => {
  assert.deepEqual(await login(t, { '/rso-auth/v1/authorization': [200, { subject: 'p1' }] }), { state: 'in', loggedIn: true, puuid: 'p1' });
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
