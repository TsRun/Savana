const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadModules } = require('./helpers.cjs');

async function setup() {
  let send;
  global.window = { location: { protocol: 'http:' }, electronAPI: { onUpdateStatus: (callback) => { send = callback; } } };
  const ui = await loadModules('composables/useUpdate.js', 'composables/useToasts.js');
  return { send, update: ui.useUpdate().update, toasts: () => ui.useToasts().toasts.value.map(t => `${t.type}: ${t.message}`) };
}

test('téléchargement en échec : l\'avancement disparaît et un message le dit', async () => {
  const { send, update, toasts } = await setup();
  send({ status: 'downloading', version: '9.9.9' });
  send({ status: 'downloading', percent: 40 });
  assert.equal(update.value.percent, 40);
  send({ status: 'error' });
  assert.equal(update.value, null);
  assert.match(toasts().at(-1), /^error: Mise à jour non téléchargée/);
  send({ status: 'downloading', percent: 10 });
  assert.equal(update.value.percent, 10, 'un nouvel essai s\'affiche');
});

test('recherche de mise à jour en échec : aucun message, et une mise à jour prête le reste', async () => {
  const { send, update, toasts } = await setup();
  send({ status: 'error' });
  assert.deepEqual([update.value, toasts().length], [null, 0]);
  send({ status: 'downloading' });
  send({ status: 'ready', version: '9.9.9' });
  send({ status: 'error' });
  assert.equal(update.value.status, 'ready');
});
