const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLaunchLog } = require('../../electron/launchLog.cjs');

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-log-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('une ligne datée par étape, à la suite des précédentes', (t) => {
  const file = path.join(folder(t), 'launch.log');
  createLaunchLog(file)('démarrage de Riot');
  createLaunchLog(file)('LoL ouvert');
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} démarrage de Riot$/);
});

test('taille limitée : les lignes récentes restent, entières', (t) => {
  const file = path.join(folder(t), 'launch.log');
  const log = createLaunchLog(file, { maxBytes: 2000 });
  for (let i = 0; i < 500; i++) {
    log(`étape ${i}`);
    assert.ok(fs.statSync(file).size <= 2000);
  }
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.match(lines.at(-1), /étape 499$/);
  for (const line of lines) assert.match(line, /^\d{4}-.* étape \d+$/);
});

test('journal impossible à écrire : aucune erreur', (t) => {
  assert.doesNotThrow(() => createLaunchLog(path.join(folder(t), 'absent', 'launch.log'))('étape'));
});
