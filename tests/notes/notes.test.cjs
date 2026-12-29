const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createNotes } = require('../../electron/notes.cjs');

const tempFile = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-notes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'notes.json');
};

test('garde les notes d\'un lancement à l\'autre, et supprime les notes vidées', (t) => {
  const file = tempFile(t);
  createNotes(file).set('a', ' Compte principal ');
  createNotes(file).set('b', 'Flex');
  assert.deepEqual(createNotes(file).getAll(), { a: 'Compte principal', b: 'Flex' });
  assert.deepEqual(createNotes(file).set('a', '  '), { b: 'Flex' });
});

test('un fichier illisible n\'est jamais écrasé', (t) => {
  const file = tempFile(t);
  fs.writeFileSync(file, '{ abîmé');
  assert.throws(() => createNotes(file).set('a', 'texte'));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ abîmé');
});
