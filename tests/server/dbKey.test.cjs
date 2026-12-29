// Vrai serveur : une clé qui ne sert pas ne doit ni être remplacée, ni faire perdre un identifiant
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { buildBackend, KEY, OLD_BASE } = require('./realBackend.cjs');

let backend;
before(async () => { backend = await buildBackend(); });
after(() => backend.clean());

const OTHER = '12'.repeat(32);
const base = () => backend.userData(fs.readFileSync(OLD_BASE));
const read = (dir) => fs.readFileSync(path.join(dir, 'smurfs.db'));

test('clé scellée non transmise : le serveur ne démarre pas et ne crée rien', async () => {
  const dir = base();
  fs.writeFileSync(path.join(dir, '.savana_key.sealed'), 'scellé');
  const before = read(dir);
  const { type, message } = await backend.start(dir, { SAVANA_DB_KEY: '' });
  assert.equal(type, 'START_ERROR');
  assert.match(message, /scellée par Windows/);
  assert.ok(!fs.existsSync(path.join(dir, '.savana_key')));
  assert.deepEqual(read(dir), before);
});

test('l\'ancien fichier de clé en clair marche toujours', async () => {
  const dir = base();
  fs.writeFileSync(path.join(dir, '.savana_key'), KEY);
  const server = await backend.start(dir, { SAVANA_DB_KEY: '' });
  const { body } = await server.api('/smurfs');
  assert.equal(body.find(a => a.HasPassword).UserName, 'zephyr-login');
  await server.stop();
});

test('première installation sans coffre : le serveur démarre', async () => {
  const server = await backend.start(backend.userData(), { SAVANA_DB_KEY: '' });
  assert.equal(server.type, 'PORT');
  await server.stop();
});

test('identifiants illisibles : signalés, jamais remplacés par du vide ni exportés', async () => {
  const dir = base();
  let server = await backend.start(dir);
  const account = (await server.api('/smurfs')).body.find(a => a.HasPassword);
  const url = `/smurfs/${account.id}/credentials`;
  const { body: saved } = await server.api(url);
  assert.ok(saved.username && saved.password);
  await server.stop();

  server = await backend.start(dir, { SAVANA_DB_KEY: OTHER });
  assert.equal((await server.api('/smurfs')).body.find(a => a.id === account.id).HasPassword, true);
  assert.equal((await server.api(url)).status, 409);
  const exported = await server.api('/data/export', { password: 'x' });
  assert.equal(exported.status, 500);
  assert.match(exported.body.error, /illisibles/);
  // Un champ laissé vide ou absent garde la valeur d'origine
  assert.equal((await server.api(url, { username: '' }, 'PUT')).status, 200);
  await server.stop();

  server = await backend.start(dir);
  assert.deepEqual((await server.api(url)).body, saved);
  await server.stop();
});

test('un identifiant illisible peut être saisi à nouveau', async () => {
  const dir = base();
  const server = await backend.start(dir, { SAVANA_DB_KEY: OTHER });
  const account = (await server.api('/smurfs')).body.find(a => a.HasPassword);
  const url = `/smurfs/${account.id}/credentials`;
  await server.api(url, { username: 'neuf', password: 'nouveau' }, 'PUT');
  assert.deepEqual((await server.api(url)).body, { username: 'neuf', password: 'nouveau' });
  await server.stop();
});
