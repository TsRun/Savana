const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRiotSession, SESSION_FILE } = require('../../electron/riotSession.cjs');

let dir, file, steps, riot;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riot-data-'));
  file = path.join(dir, SESSION_FILE);
  fs.writeFileSync(file, 'compte A');
  steps = [];
  let time = 0;
  riot = {
    dataDirs: () => [dir],
    closeRiot: async () => { steps.push('fermé'); },
    startRiot: async () => { steps.push(`ouvert avec ${fs.existsSync(file) ? fs.readFileSync(file) : 'personne'}`); },
    isRiotOpen: async () => true,
    isAborted: () => false,
    report: (message) => { steps.status = message; steps.shown ||= !!message; },
    now: () => time,
    sleep: async (ms) => { time += ms; }
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Un dossier à la place du fichier : rmSync et writeFileSync échouent, comme sur un fichier verrouillé par Windows. */
const lockFile = () => { fs.rmSync(file); fs.mkdirSync(file); };

test('déconnexion : Riot rouvre sans compte', async () => {
  await createRiotSession(riot).signOut();
  assert.deepEqual([...steps], ['fermé', 'ouvert avec personne']);
});

test('déconnexion : session impossible à effacer, erreur et Riot n\'est pas rouvert dessus', async () => {
  lockFile();
  await assert.rejects(createRiotSession(riot).signOut(), /n'a pas pu être effacée/);
  assert.deepEqual([...steps], ['fermé']);
});

test('session d\'un compte : écrite avant l\'ouverture, et fenêtre absente signalée', async () => {
  assert.deepEqual(await createRiotSession(riot).openWith('compte B', { timeout: 5000 }), { clientStarted: true });
  assert.deepEqual([...steps], ['fermé', 'ouvert avec compte B']);
  assert.deepEqual(await createRiotSession({ ...riot, isRiotOpen: async () => false }).openWith('compte B', { timeout: 5000 }), { clientStarted: false });
});

test('session de départ : remise sans toucher aux autres fichiers de Riot, erreur si elle ne l\'est pas', async () => {
  fs.writeFileSync(path.join(dir, 'autre.txt'), 'à garder');
  await createRiotSession(riot).putBack('départ');
  assert.deepEqual([...steps], ['fermé', 'ouvert avec départ']);
  assert.ok(fs.existsSync(path.join(dir, 'autre.txt')));
  lockFile();
  await assert.rejects(createRiotSession(riot).putBack('départ'));
  await assert.rejects(createRiotSession({ ...riot, dataDirs: () => [path.join(dir, 'absent')] }).putBack('départ'), /introuvable/);
});

test('l\'étape affichée est effacée même en cas d\'échec ou d\'arrêt', async () => {
  const broken = async () => { throw new Error('Riot Client introuvable'); };
  const runs = [
    [{}, s => s.signOut()],
    [{ startRiot: broken }, s => s.signOut()],
    [{ closeRiot: broken }, s => s.openWith('compte B', { timeout: 5000 })],
    [{ isAborted: () => true }, s => s.openWith('compte B', { timeout: 5000 })],
    [{ isRiotOpen: async () => false }, s => s.openWith('compte B', { timeout: 5000 })]
  ];
  for (const [changes, run] of runs) {
    steps.shown = false;
    await run(createRiotSession({ ...riot, ...changes })).catch(() => {});
    assert.equal(steps.shown, true);
    assert.equal(steps.status, null);
  }
});
