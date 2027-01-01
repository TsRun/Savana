const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadModules } = require('./helpers.cjs');

test('clé API saisie dans les options : l\'actualisation automatique le sait sans redémarrer', async () => {
  let configured = false;
  global.window = { location: { protocol: 'http:' } };
  global.fetch = async (url, { method } = {}) => {
    if (method === 'PUT') configured = true;
    const body = String(url).endsWith('/riot-key') ? { configured } : String(url).endsWith('/smurfs') ? [] : {};
    return { ok: true, status: 200, json: async () => body };
  };
  const ui = await loadModules('composables/useRiotKey.js', 'composables/useConfirm.js');
  const { dialog, answer } = ui.useConfirm();
  const { hasKey, checkRiotKey, editRiotKey } = ui.useRiotKey();
  const opened = async () => { while (!dialog.value) await new Promise(resolve => setTimeout(resolve, 5)); };

  const start = checkRiotKey();
  await opened();
  answer('cancel');
  assert.equal(await start, false);
  assert.equal(hasKey.value, false);

  const edit = editRiotKey();
  await opened();
  dialog.value.values.riotKey = 'RGAPI-essai';
  answer('confirm');
  await edit;
  assert.equal(hasKey.value, true);
});
