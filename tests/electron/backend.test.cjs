const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createBackend } = require('../../electron/backend.cjs');

const settle = () => new Promise(resolve => setImmediate(resolve));

/** `answers` : bouton choisi à chaque question. */
function setup(answers = []) {
  const seen = { children: [], envs: [], ports: [], asked: [], quits: 0 };
  const backend = createBackend({
    launch: (env) => {
      const child = Object.assign(new EventEmitter(), { kill() { this.emit('exit', null); } });
      seen.envs.push(env);
      seen.children.push(child);
      return child;
    },
    onPort: (port) => seen.ports.push(port),
    ask: async (question) => { seen.asked.push(question); return answers.shift(); },
    quit: () => { seen.quits++; }
  });
  backend.start();
  return { backend, seen };
}

test('serveur qui meurt au démarrage : l\'utilisateur est prévenu et peut réessayer', async () => {
  const { seen } = setup(['Réessayer']);
  seen.children[0].emit('exit', 1);
  await settle();
  assert.match(seen.asked[0].message, /n'a pas démarré/);
  assert.deepEqual(seen.asked[0].buttons, ['Réessayer', 'Quitter']);
  seen.children[1].emit('message', { type: 'PORT', port: 4242 });
  assert.deepEqual(seen.ports, [4242]);
});

test('base illisible : le message du serveur est montré, la copie n\'est reprise qu\'après accord', async () => {
  const { seen } = setup(['Reprendre la copie']);
  seen.children[0].emit('message', { type: 'START_ERROR', message: 'base abîmée', canRestore: true });
  seen.children[0].emit('exit', 1);
  await settle();
  assert.equal(seen.asked[0].message, 'base abîmée');
  assert.deepEqual(seen.envs, [{}, { SAVANA_RESTORE_DB: '1' }]);
});

test('Quitter ferme Savana sans relancer', async () => {
  const { seen } = setup(['Quitter']);
  seen.children[0].emit('exit', 1);
  await settle();
  assert.equal(seen.quits, 1);
  assert.equal(seen.children.length, 1);
});

test('serveur arrêté en cours d\'utilisation : prévenu aussi', async () => {
  const { seen } = setup(['Réessayer']);
  seen.children[0].emit('message', { type: 'PORT', port: 1 });
  seen.children[0].emit('exit', 1);
  await settle();
  assert.match(seen.asked[0].message, /s'est arrêtée/);
});

test('fermeture normale : aucun message', async () => {
  const { backend, seen } = setup();
  backend.stop();
  await settle();
  assert.equal(seen.asked.length, 0);
});
