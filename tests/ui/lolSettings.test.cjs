const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ref, nextTick } = require('vue');
const { loadModules } = require('./helpers.cjs');

const ACCOUNTS = [{ SessionKey: 'cle-1', PUUID: 'p1', Pseudo: 'Zephyr#EUW' }, { SessionKey: 'cle-2', PUUID: 'p2', Pseudo: 'Brume#0042' }];
const settle = async () => { for (let i = 0; i < 10; i++) { await nextTick(); await new Promise(r => setImmediate(r)); } };
const pageOf = value => ({ categories: [{ id: 'keys', label: 'Touches', groups: [], value }] });

/** Interface face à un moteur simulé. `replies` : méthode -> résultat, ou fonction qui lève une erreur. */
async function setup(replies = {}) {
  const calls = [];
  const state = {
    connected: { key: 'cle-1', riotId: 'Zephyr#EUW' }, readOnlyFile: null, busy: null, automatic: false, excluded: [], autoResult: null,
    mine: { edited: 0, savedAt: '2026-01-01T00:00:00Z', riotId: 'Zephyr#EUW', previous: [] }, blocked: { save: null, apply: null, putBack: null }
  };
  let push;
  const reply = { history: () => [], page: () => pageOf('page'), ...replies };
  const method = name => async (...args) => {
    calls.push([name, ...args]);
    try {
      const result = await reply[name]?.(...args);
      return { success: true, result, state: structuredClone(state) };
    } catch (err) {
      return { success: false, error: err.message, state: structuredClone(state) };
    }
  };
  const lolSettings = { onState: fn => { push = fn; } };
  for (const name of ['getState', 'setAccounts', 'history', 'save', 'useVersion', 'apply', 'page', 'edit', 'undo', 'setAutomatic', 'setExcluded', 'putBack']) lolSettings[name] = method(name);
  global.window = { electronAPI: { lolSettings } };
  const ui = await loadModules('composables/useLolSettings.js', 'composables/useToasts.js');
  const accounts = ref([]);
  const selected = ref(ACCOUNTS[0]);
  // Le module chargé a sa propre copie de Vue : ses `watch` suivent les valeurs par le moteur simulé
  const lol = ui.useLolSettings({ accounts, selected });
  await settle();
  return { lol, calls, state, push: () => push(structuredClone(state)), toasts: () => ui.useToasts().toasts.value.map(t => t.message) };
}

test('modification : la page suit la réponse, une seule demande par modification', async () => {
  const { lol, calls, state } = await setup({ edit: (id, value) => { state.mine.edited = 1; return pageOf(value); } });
  calls.length = 0;
  await lol.edit('a', true);
  await settle();
  assert.equal(lol.page.categories[0].value, true);
  assert.deepEqual(calls.map(c => c[0]), ['edit']);
});

test('deux modifications rapprochées : seule la dernière réponse est affichée', async () => {
  let release;
  const first = new Promise(resolve => { release = resolve; });
  const { lol } = await setup({ edit: async (id, value) => { if (value === 1) await first; return pageOf(value); } });
  const slow = lol.edit('a', 1);
  await lol.edit('a', 2);
  release();
  await slow;
  assert.equal(lol.page.categories[0].value, 2);
});

test('modification refusée : la valeur enregistrée revient, avec la raison', async () => {
  const { lol } = await setup({ edit: () => { throw new Error('disque plein'); } });
  await lol.edit('a', 1);
  assert.equal(lol.page.categories[0].value, 'page');
  assert.equal(lol.feedback.tone, 'error');
  assert.match(lol.feedback.text, /^Modification non enregistrée : disque plein/);
});

test('remettre d\'anciens réglages avec l\'automatique : l\'exclusion est dite', async () => {
  const { lol } = await setup({ putBack: () => ({ type: 'written', riotId: 'Zephyr#EUW', count: 2, refused: 0, excluded: true }) });
  await lol.putBack('ancien');
  assert.equal(lol.feedback.text, 'Anciens réglages remis sur Zephyr (2 réglages). Automatique désactivé pour ce compte.');
});

test('application automatique : un message par résultat, aucun au démarrage', async () => {
  const { state, push, toasts } = await setup();
  assert.deepEqual(toasts(), []);
  state.autoResult = { at: '1', riotId: 'Brume#0042', type: 'written', count: 3, refused: 0 };
  push(); await settle();
  push(); await settle();
  state.autoResult = { at: '2', riotId: 'Brume#0042', type: 'error', error: 'LoL ne répond pas.' };
  push(); await settle();
  assert.deepEqual(toasts(), ['Réglages appliqués sur Brume (3 réglages).', 'Réglages non appliqués sur Brume : LoL ne répond pas.']);
});
