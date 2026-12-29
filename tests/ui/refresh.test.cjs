const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadModules } = require('./helpers.cjs');

/** Interface face à un backend simulé : `reply(url, options)` rend le JSON, ou lève une erreur réseau. */
async function setup(t, reply) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const calls = [];
  global.window = { location: { protocol: 'http:' } };
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    const data = await reply(url, options);
    return { ok: true, status: 200, json: async () => data };
  };
  const ui = await loadModules('composables/useRefresh.js', 'composables/useToasts.js', 'composables/useAccounts.js', 'composables/useFriends.js');
  return { calls, ...ui.useRefresh(), load: () => Promise.all([ui.useAccounts().fetchAccounts(), ui.useFriends().fetchFriends()]), toasts: () => ui.useToasts().toasts.value.map(x => x.message) };
}

/** Fait passer `ms` de temps simulé, en laissant travailler les promesses. */
async function elapse(t, ms, step = 2500) {
  for (let passed = 0; passed < ms; passed += step) {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(step);
  }
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
}

const stuck = (url) => {
  if (url.endsWith('/smurfs/refresh-status')) return { queued: [], current: null };
  if (url.endsWith('/friends/refresh-status')) return { refreshing: [1] };
  return [];
};

test('un ami bloqué côté serveur ne laisse pas l\'indicateur allumé pour toujours', async (t) => {
  const ui = await setup(t, stuck);
  const done = ui.refreshFriends([1]);
  await elapse(t, 10000);
  assert.equal(ui.activeFriends.value.size, 1);
  await elapse(t, 16 * 60 * 1000);
  await done;
  assert.equal(ui.activeFriends.value.size, 0);
});

test('backend arrêté en pleine actualisation : l\'indicateur s\'éteint', async (t) => {
  let down = false;
  const ui = await setup(t, (url) => {
    if (down) throw new TypeError('Failed to fetch');
    return stuck(url);
  });
  const done = ui.refreshFriends([1]);
  await elapse(t, 5000);
  down = true;
  await elapse(t, 60000);
  await done;
  assert.equal(ui.activeFriends.value.size, 0);
});

test('chaque requête de l\'actualisation a un délai maximal', async (t) => {
  const ui = await setup(t, (url) => (url.endsWith('refresh-status') ? { queued: [], refreshing: [] } : []));
  const done = ui.refreshAccounts();
  await elapse(t, 5000);
  await done;
  assert.ok(ui.calls.length >= 3);
  for (const { url, options } of ui.calls) assert.ok(options.signal, `${url} peut attendre sans fin`);
});

for (const refused of [true, false]) {
  test(refused ? 'Riot refuse tout : ni « Comptes à jour » ni « Amis à jour »' : 'données reçues : « à jour » est annoncé', async (t) => {
    let date = '2026-01-01 10:00:00';
    const ui = await setup(t, (url) => {
      if (url.endsWith('refresh-status')) return { queued: [], current: null, refreshing: [] };
      if (url.endsWith('/refresh') && !refused) date = '2026-01-02 10:00:00';
      if (url.endsWith('/smurfs') || url.endsWith('/friends')) return [{ id: 1, Pseudo: 'Zephyr#EUW', pseudo: 'Zephyr#EUW', last_updated: date }];
      return {};
    });
    for (const [refresh, good, bad] of [[() => ui.refreshAccounts(true), /Comptes à jour/, /Aucun compte actualisé/], [() => ui.refreshFriends(), /Ami à jour/, /Aucun ami actualisé/]]) {
      date = '2026-01-01 10:00:00';
      await ui.load();
      const done = refresh();
      let message; // un succès disparaît vite
      for (let i = 0; i < 20 && !message; i++) {
        await elapse(t, 500, 500);
        message = ui.toasts().at(-1);
      }
      await done;
      assert.match(message, refused ? bad : good);
      await elapse(t, 15000);
    }
  });
}
