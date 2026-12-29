const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadModules } = require('./helpers.cjs');

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

/** Interface branchée sur un faux Electron. `calls` : ce qu'elle lui a demandé, dans l'ordre. */
async function setup({ session = { success: true, opened: true }, open = { success: true, opened: true }, launch = { success: true } } = {}) {
  const calls = [];
  let loggedIn = false;
  const answers = {
    loadSession: () => session,
    openLeague: () => open,
    launchRiotOnly: () => launch,
    checkRiotLogin: () => ({ loggedIn, puuid: loggedIn ? 'p1' : null }),
    waitRiotLogin: () => new Promise(() => {}),
    saveSession: () => ({ success: true }),
    getSavedSessions: () => ({ success: true, sessions: [] })
  };
  global.window = {
    location: { protocol: 'http:' },
    electronAPI: new Proxy({}, {
      get: (_, name) => async (...args) => {
        calls.push(name);
        return answers[name] ? answers[name](...args) : { success: true };
      }
    })
  };
  global.fetch = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({}), text: async () => '{}' });

  const ui = await loadModules('composables/useSessions.js', 'composables/useConfirm.js', 'composables/useToasts.js');
  const { dialog, answer } = ui.useConfirm();
  /** Attend la fenêtre suivante, note son texte et répond. */
  const reply = async (action, before = () => {}) => {
    for (let i = 0; i < 400 && !dialog.value; i++) await tick();
    assert.ok(dialog.value, 'une fenêtre devait s\'ouvrir');
    const { title, message } = dialog.value;
    before();
    answer(action);
    await tick();
    return `${title}\n${message}`;
  };
  return {
    calls, dialog, reply,
    sessions: ui.useSessions(),
    toasts: () => ui.useToasts().toasts.value.map(t => `${t.type}: ${t.message}`),
    signIn: () => { loggedIn = true; },
    account: { id: 1, Pseudo: 'Zephyr#EUW', PUUID: 'p1', SessionKey: 'k1', hasSession: true, sessionSavedAt: new Date().toISOString() }
  };
}

test('« Session à refaire » finit par ouvrir LoL', async () => {
  const ui = await setup();
  const done = ui.sessions.redoSession(ui.account);
  await ui.reply('confirm');
  await ui.reply('confirm', ui.signIn);
  await done;
  assert.ok(ui.calls.indexOf('openLeague') > ui.calls.indexOf('saveSession'), ui.calls.join(' '));
  assert.match(ui.toasts().at(-1), /^success: LoL est ouvert sur Zephyr/);
});

test('session refusée par Riot : dit clairement, refaite, puis LoL ouvert', async () => {
  const ui = await setup({ session: { success: true, opened: false, reason: 'session-refused' } });
  const done = ui.sessions.connect(ui.account);
  await ui.reply('confirm');
  assert.match(await ui.reply('confirm', ui.signIn), /Riot refuse la session/);
  await done;
  assert.ok(!ui.calls.includes('launchRiotOnly'), 'Riot est déjà ouvert sur l\'écran de connexion');
  assert.deepEqual(ui.calls.filter(c => c === 'saveSession' || c === 'openLeague'), ['saveSession', 'openLeague']);
  assert.match(ui.toasts().at(-1), /^success: LoL est ouvert/);
});

test('succès annoncé seulement si LoL est ouvert', async () => {
  for (const reason of ['timeout', 'riot-silent', 'riot-closed']) {
    const ui = await setup({ session: { success: true, opened: false, reason } });
    const done = ui.sessions.connect(ui.account);
    await ui.reply('confirm');
    await done;
    assert.equal(ui.toasts().length, 1);
    assert.match(ui.toasts()[0], /^error: LoL n'est pas ouvert sur Zephyr/);
  }
});

test('session encore refusée après la reconnexion : une erreur, pas une boucle', async () => {
  const refused = { success: true, opened: false, reason: 'session-refused' };
  const ui = await setup({ session: refused, open: refused });
  const done = ui.sessions.connect(ui.account);
  await ui.reply('confirm');
  await ui.reply('confirm', ui.signIn);
  await done;
  assert.equal(ui.dialog.value, null);
  assert.match(ui.toasts().at(-1), /^error: LoL n'est pas ouvert/);
});

test('ouverture arrêtée ou remplacée par une autre : aucun message', async () => {
  const ui = await setup({ session: { success: true, opened: false, reason: 'cancelled' } });
  const done = ui.sessions.connect(ui.account);
  await ui.reply('confirm');
  await done;
  assert.deepEqual(ui.toasts(), []);
});

test('Riot ne s\'ouvre pas : erreur au lieu d\'une fenêtre de connexion sans Riot', async () => {
  const ui = await setup({ launch: { success: false, error: 'Riot Client introuvable' } });
  const done = ui.sessions.redoSession(ui.account);
  await ui.reply('confirm');
  await Promise.race([done, new Promise(resolve => setTimeout(resolve, 300))]);
  assert.equal(ui.dialog.value, null);
  assert.match(ui.toasts().at(-1), /^error: .*Riot Client introuvable/);
});
