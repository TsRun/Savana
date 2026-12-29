// Un site qui fait pointer son nom de domaine vers 127.0.0.1 ne doit rien pouvoir lire ni changer.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { buildBackend, OLD_BASE } = require('./realBackend.cjs');

let backend, app;
before(async () => {
  backend = await buildBackend();
  app = await backend.start(backend.userData(fs.readFileSync(OLD_BASE)));
});
after(() => backend.clean());

const ask = (host, { method = 'GET', path = '/api/smurfs' } = {}) => new Promise((resolve, reject) => {
  http.request({ host: 'localhost', port: app.port, path, method, headers: { Host: host } }, (res) => {
    let body = '';
    res.on('data', d => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode, body, cookie: res.headers['set-cookie'] }));
  }).on('error', reject).end();
});

test('un autre nom de domaine est refusé, sans session ni donnée', async () => {
  for (const host of ['pirate.example', `pirate.example:${app.port}`, `localhost.pirate.example:${app.port}`, `localhost@pirate.example`, '0.0.0.0']) {
    for (const request of [{}, { path: '/api/data/export', method: 'POST' }, { path: '/' }]) {
      const res = await ask(host, request);
      assert.equal(res.status, 403, `${host} ${request.path}`);
      assert.equal(res.cookie, undefined);
      assert.ok(!/Pseudo/.test(res.body));
    }
  }
});

test('l\'application passe toujours, avec ou sans port', async () => {
  for (const host of [`localhost:${app.port}`, `127.0.0.1:${app.port}`, 'localhost', 'localhost:5173']) {
    const res = await ask(host);
    assert.equal(res.status, 200, host);
    assert.ok(JSON.parse(res.body).length > 0);
  }
});

test('les anciennes adresses sans usage ne répondent plus', async () => {
  const gone = [
    ['GET', '/api/riot-client/all-tokens'], ['POST', '/api/riot-client/login-account'],
    ['POST', '/api/smurfs/reset-all'], ['PATCH', '/api/smurfs/1/nickname'],
    ['POST', '/api/auth/register'], ['POST', '/api/auth/login'], ['POST', '/api/auth/logout']
  ];
  for (const [method, path] of gone) {
    const res = await ask(`localhost:${app.port}`, { method, path });
    assert.equal(res.status, 404, `${method} ${path}`);
  }
  assert.equal((await ask(`localhost:${app.port}`, { path: '/api/auth/me' })).status, 200);
});
