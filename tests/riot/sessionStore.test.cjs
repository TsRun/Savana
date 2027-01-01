const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSessionStore } = require('../../electron/sessionStore.cjs');

const DAY = 24 * 60 * 60 * 1000;
const PLAIN = 'RiotGamesPrivateSettings.yaml';
const SEALED = `${PLAIN}.enc`;
// Faux coffre Windows : réversible, et illisible tel quel
const vault = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text, 'utf8').reverse(),
  decryptString: (sealed) => Buffer.from(sealed).reverse().toString('utf8')
};

let root, store;
beforeEach(() => {
  root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'savana-sessions-')), 'sessions');
  store = createSessionStore({ root, vault });
});
afterEach(() => fs.rmSync(path.dirname(root), { recursive: true, force: true }));

const refused = (key = 'k1', from = store) => from.list().find(s => s.name === key)?.refused;

test('une session enregistrée se relit, chiffrée, sans fichier de passage', () => {
  store.write('k1', Buffer.from('jetons'));
  assert.equal(store.read('k1').content.toString(), 'jetons');
  assert.deepEqual(fs.readdirSync(path.join(root, 'k1')), [SEALED]);
  assert.ok(!fs.readFileSync(path.join(root, 'k1', SEALED)).includes('jetons'));
  assert.equal(store.read('k2'), null);
});

test('une écriture interrompue laisse la session précédente, chiffrée ou non', (t) => {
  for (const isEncryptionAvailable of [() => true, () => false]) {
    const target = createSessionStore({ root, vault: { ...vault, isEncryptionAvailable } });
    target.write('k1', Buffer.from('ancienne'));
    const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('disque plein'); });
    assert.throws(() => target.write('k1', Buffer.from('nouvelle')), /disque plein/);
    rename.mock.restore();
    assert.equal(target.read('k1').content.toString(), 'ancienne');
    target.remove('k1');
  }
});

test('un nom qui sort du dossier est refusé', () => {
  for (const name of ['..', 'a/b', '', null]) assert.throws(() => store.write(name, Buffer.from('x')), /invalide/);
});

test('un refus de Riot survit à un redémarrage', () => {
  store.write('k1', Buffer.from('jetons'));
  assert.equal(refused(), false);
  store.markRefused('k1', store.read('k1').savedAt);
  assert.equal(refused('k1', createSessionStore({ root, vault })), true);
  assert.equal(store.read('k1').content.toString(), 'jetons', 'la session refusée peut encore être essayée');
});

test('le refus s\'efface quand la session est réenregistrée, marche ou est supprimée', () => {
  const refuse = () => { store.write('k1', Buffer.from('jetons')); store.markRefused('k1', store.read('k1').savedAt); };
  refuse();
  store.write('k1', Buffer.from('nouveaux'));
  assert.equal(refused(), false);

  refuse();
  store.clearRefusal('k1');
  assert.equal(refused(), false);

  refuse();
  store.remove('k1');
  assert.deepEqual(store.list(), []);
  store.clearRefusal('k1');
});

test('un refus ne vise que le fichier essayé', () => {
  store.write('k1', Buffer.from('jetons'));
  const tried = store.read('k1').savedAt;
  store.write('k1', Buffer.from('nouveaux'), new Date(Date.now() + 5000)); // réenregistrée pendant l'essai
  store.markRefused('k1', tried);
  assert.equal(refused(), false);

  store.markRefused('absent', tried);
  assert.ok(!fs.existsSync(path.join(root, 'absent')));
});

test('une marque de refus abîmée ne bloque rien', () => {
  store.write('k1', Buffer.from('jetons'));
  store.markRefused('k1', store.read('k1').savedAt);
  const mark = fs.readdirSync(path.join(root, 'k1')).find(f => f !== SEALED);
  fs.writeFileSync(path.join(root, 'k1', mark), '{');
  assert.equal(refused(), false);
});

test('une session en clair d\'une ancienne version est chiffrée et garde sa date', () => {
  const dir = path.join(root, 'k1');
  const savedAt = new Date(Date.now() - 12 * DAY);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, PLAIN), 'jetons');
  fs.utimesSync(path.join(dir, PLAIN), savedAt, savedAt);
  store.sealLegacy();
  assert.deepEqual(fs.readdirSync(dir), [SEALED]);
  assert.ok(Math.abs(new Date(store.list()[0].savedAt) - savedAt) < 1000);
});

test('un ancien dossier au nom du pseudo passe à la clé du compte, sauf s\'il est ambigu', () => {
  for (const name of ['Zephyr_EUW', 'Double_EUW']) store.write(name, Buffer.from(name));
  const result = store.migrate([
    { key: 'k1', legacy: 'Zephyr_EUW' }, { key: 'k2', legacy: 'Double_EUW' }, { key: 'k3', legacy: 'Double_EUW' }
  ]);
  assert.equal(result.migrated, 1);
  assert.equal(store.read('k1').content.toString(), 'Zephyr_EUW');
  assert.equal(store.read('k2'), null);
});
