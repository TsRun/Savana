const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { buildBackend, OLD_BASE } = require('./realBackend.cjs');

const base = fs.readFileSync(OLD_BASE);
let backend;
before(async () => { backend = await buildBackend(); });
after(() => backend.clean());

const file = (dir, name = 'smurfs.db') => path.join(dir, name);
const names = async (server) => (await server.api('/smurfs')).body.map(s => s.Pseudo);

test('une base créée par la version 44cd468 s\'ouvre sans perte, et une copie en est gardée', async () => {
  const dir = backend.userData(base);
  const server = await backend.start(dir);
  assert.deepEqual(await names(server), ['Écho Noir#0001', 'Zephyr#EUW']);
  const { body } = await server.api('/smurfs');
  const { body: creds } = await server.api(`/smurfs/${body[1].id}/credentials`);
  assert.equal(creds.password, 'zephyr-mdp');
  assert.equal((await server.api('/friends')).body.length, 1);
  assert.equal((await server.api('/auth/me')).body.preferences.stats_queue, 'flex');
  assert.ok(fs.readFileSync(file(dir, 'smurfs.db.bak')).equals(base), 'copie identique à la base d\'avant ce lancement');
  await server.stop();
});

test('première utilisation : une base neuve, sans copie', async () => {
  const dir = backend.userData();
  const server = await backend.start(dir);
  assert.deepEqual(await names(server), []);
  await server.stop();
  assert.equal(fs.existsSync(file(dir, 'smurfs.db.bak')), false);
});

for (const [what, content] of [['vide', Buffer.alloc(0)], ['tronquée', base.subarray(0, 9000)], ['remplacée par autre chose', Buffer.from('bonjour')]]) {
  test(`base ${what} : rien n'est écrit, la copie est proposée puis remise à sa place`, async () => {
    const dir = backend.userData(content);
    fs.writeFileSync(file(dir, 'smurfs.db.bak'), base);
    const refused = await backend.start(dir);
    assert.equal(refused.type, 'START_ERROR');
    assert.equal(refused.canRestore, true);
    assert.match(refused.message, /comptes : 2/);
    assert.ok(fs.readFileSync(file(dir)).equals(content), 'base laissée telle quelle');
    assert.ok(fs.readFileSync(file(dir, 'smurfs.db.bak')).equals(base), 'copie laissée telle quelle');

    const restored = await backend.start(dir, { SAVANA_RESTORE_DB: '1' });
    assert.equal(restored.type, 'PORT');
    assert.equal((await names(restored)).length, 2);
    await restored.stop();
    const aside = fs.readdirSync(dir).find(f => f.startsWith('smurfs.db.illisible-'));
    assert.ok(fs.readFileSync(file(dir, aside)).equals(content), 'fichier abîmé mis de côté, pas effacé');
  });
}

test('base abîmée sans copie : message, rien n\'est écrit', async () => {
  const dir = backend.userData(Buffer.alloc(0));
  const refused = await backend.start(dir, { SAVANA_RESTORE_DB: '1' });
  assert.equal(refused.type, 'START_ERROR');
  assert.equal(refused.canRestore, false);
  assert.equal(fs.statSync(file(dir)).size, 0);
});

test('base disparue alors qu\'une copie existe : la copie est proposée', async () => {
  const dir = backend.userData();
  fs.writeFileSync(file(dir, 'smurfs.db.bak'), base);
  const refused = await backend.start(dir);
  assert.equal(refused.canRestore, true);
  assert.equal(fs.existsSync(file(dir)), false);
});

test('une base sans compte ne remplace pas la copie', async () => {
  const dir = backend.userData();
  await (await backend.start(dir)).stop();
  fs.writeFileSync(file(dir, 'smurfs.db.bak'), base);
  const server = await backend.start(dir);
  assert.equal(server.type, 'PORT');
  await server.stop();
  assert.ok(fs.readFileSync(file(dir, 'smurfs.db.bak')).equals(base));
});
