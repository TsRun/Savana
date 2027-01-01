const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveDbKey } = require('../../electron/dbKey.cjs');

const KEY = 'cd'.repeat(32);
/** Faux coffre Windows : n'ouvre que ce qu'il a scellé avec le même profil. */
const vault = (profile = 'a', available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from(`${profile}:${text}`),
  decryptString: (data) => {
    if (!available || !data.toString().startsWith(`${profile}:`)) throw new Error('DPAPI');
    return data.toString().slice(profile.length + 1);
  }
});

let dir, plain, sealed;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-key-'));
  plain = path.join(dir, '.savana_key');
  sealed = `${plain}.sealed`;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const resolve = (safeStorage) => resolveDbKey({ dir, safeStorage });
const files = () => fs.readdirSync(dir).sort();

test('première installation : une clé est créée, scellée, et reste la même', () => {
  const key = resolve(vault());
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(resolve(vault()), key);
  assert.deepEqual(files(), ['.savana_key.sealed']);
});

test('l\'ancienne clé en clair est scellée, puis effacée', () => {
  fs.writeFileSync(plain, KEY);
  assert.equal(resolve(vault()), KEY);
  assert.deepEqual(files(), ['.savana_key.sealed']);
});

for (const [name, safeStorage] of [['un autre profil Windows', vault('b')], ['un coffre indisponible', vault('a', false)]]) {
  test(`clé scellée illisible (${name}) : erreur, aucun fichier changé`, () => {
    resolve(vault());
    fs.writeFileSync(plain, KEY); // clé créée à tort par une ancienne version
    const before = fs.readFileSync(sealed);
    assert.throws(() => resolve(safeStorage), /n'arrive pas à ouvrir la clé/);
    assert.deepEqual(fs.readFileSync(sealed), before);
    assert.equal(fs.readFileSync(plain, 'utf8'), KEY);
  });
}

test('clé scellée au contenu abîmé : erreur', () => {
  fs.writeFileSync(sealed, vault().encryptString('pas une clé'));
  assert.throws(() => resolve(vault()), /n'arrive pas à ouvrir la clé/);
});

test('clé en clair abîmée : erreur, elle n\'est pas remplacée', () => {
  fs.writeFileSync(plain, 'abc');
  assert.throws(() => resolve(vault()), /abîmé/);
  assert.deepEqual(files(), ['.savana_key']);
});

test('coffre indisponible sans clé scellée : la clé en clair continue de servir', () => {
  fs.writeFileSync(plain, KEY);
  assert.equal(resolve(vault('a', false)), null);
  assert.deepEqual(files(), ['.savana_key']);
});

test('un scellement qui ne se relit pas ne laisse aucun fichier scellé', () => {
  fs.writeFileSync(plain, KEY);
  const broken = { ...vault(), decryptString: () => 'autre chose' };
  assert.equal(resolve(broken), null);
  assert.deepEqual(files(), ['.savana_key']);
});
