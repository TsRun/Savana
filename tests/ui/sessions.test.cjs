const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadModules } = require('./helpers.cjs');

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

/** Interface branchée sur un faux Electron. `calls` : ce qu'elle lui a demandé, dans l'ordre. */
async function setup({ session = { success: true, opened: true }, open = { success: true, opened: true }, launch = { success: true }, riot = {}, known = 1, desktop = {} } = {}) {
  const calls = [];
  let loggedIn = !!riot.riotId;
  const login = () => ({ state: loggedIn ? 'in' : 'out', loggedIn, puuid: loggedIn ? 'local' : null, riotId: loggedIn ? riot.riotId || 'Zephyr#EUW' : null });
  const answers = {
    loadSession: () => session,
    loadSessionRiotOnly: () => ({ success: true, clientStarted: true }),
    openLeague: () => open,
    launchRiotOnly: () => launch,
    checkRiotLogin: login,
    readRiotAccount: login,
    waitRiotLogin: () => new Promise(() => {}),
    saveSession: () => ({ success: true }),
    getSavedSessions: () => [{ name: 'k1', savedAt: new Date().toISOString() }, { name: 'k2', savedAt: new Date().toISOString() }],
    ...desktop
  };
  // `known` : id du compte de Savana que le serveur reconnaît, null s'il n'en reconnaît aucun
  const replies = {
    '/smurfs/identify': { id: known },
    '/smurfs': [{ id: 1, Pseudo: 'Zephyr#EUW', PUUID: 'p1', SessionKey: 'k1' }, { id: 2, Pseudo: 'Autre#EUW', PUUID: 'p2', SessionKey: 'k2' }]
  };
  const reply200 = (body) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => JSON.stringify(body) });
  global.window = {
    location: { protocol: 'http:' },
    electronAPI: new Proxy({}, {
      get: (_, name) => (name === 'notes' ? { getAll: async () => ({}), set: async () => (answers.setNote ? answers.setNote() : {}) } : async (...args) => {
        calls.push(name);
        return answers[name] ? answers[name](...args) : { success: true };
      })
    })
  };
  const sent = [];
  global.fetch = async (url, { method, body } = {}) => sent.push({ method, url: String(url), body }) && reply200(replies[Object.keys(replies).find(path => String(url).endsWith(path))] ?? {});

  const ui = await loadModules('composables/useSessions.js', 'composables/useAccounts.js', 'composables/useConfirm.js', 'composables/useToasts.js');
  const { dialog, answer } = ui.useConfirm();
  await ui.useAccounts().fetchAccounts();
  /** Attend la fenêtre suivante, note son texte et répond. */
  const reply = async (action, before = () => {}, typed = {}) => {
    for (let i = 0; i < 400 && !dialog.value; i++) await tick();
    assert.ok(dialog.value, 'une fenêtre devait s\'ouvrir');
    const { title, message } = dialog.value;
    before();
    Object.assign(dialog.value.values, typed);
    answer(action);
    await tick();
    return `${title}\n${message}`;
  };
  return {
    calls, sent, dialog, reply,
    sessions: ui.useSessions(),
    accounts: ui.useAccounts(),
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

for (const [reason, message] of [['launch-refused', /« Jouer »/], ['league-closed', /se referme/], ['riot-background', /zone de notification/]]) {
  test(`LoL pas ouvert (${reason}) : le message dit quoi faire`, async () => {
    const ui = await setup({ session: { success: true, opened: false, reason } });
    const done = ui.sessions.connect(ui.account);
    await ui.reply('confirm');
    await done;
    assert.match(ui.toasts()[0], /^error: /);
    assert.match(ui.toasts()[0], message);
  });
}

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

const saved = (ui) => ui.calls.filter(c => c === 'saveSession').length;

test('« C\'est fait » sans être connecté : la session existante n\'est pas remplacée', async () => {
  const ui = await setup();
  const done = ui.sessions.redoSession(ui.account);
  await ui.reply('confirm');
  await ui.reply('confirm');
  await done;
  assert.equal(saved(ui), 0);
  assert.match(ui.toasts().at(-1), /^error: .*connecté à aucun compte/);
});

test('connecté à un autre compte de Savana : refus', async () => {
  const ui = await setup({ known: 2, riot: { riotId: 'Autre#EUW' } });
  const done = ui.sessions.redoSession(ui.account);
  await ui.reply('confirm');
  await ui.reply('confirm');
  await done;
  assert.equal(saved(ui), 0);
  assert.match(ui.toasts().at(-1), /^error: .*Riot est connecté à Autre/);
});

test('compte connecté non reconnu : Savana montre les deux noms et demande', async () => {
  for (const [action, count] of [['cancel', 0], ['confirm', 1]]) {
    const ui = await setup({ known: null, riot: { riotId: 'NouveauNom#1234' } });
    const done = ui.sessions.redoSession(ui.account);
    await ui.reply('confirm');
    await ui.reply('confirm');
    const question = await ui.reply(action);
    assert.match(question, /NouveauNom#1234/);
    assert.match(question, /Zephyr#EUW/);
    await done;
    assert.equal(saved(ui), count);
  }
});

test('le compte reconnu sous un nouveau pseudo est accepté sans question', async () => {
  const ui = await setup({ known: 1, riot: { riotId: 'NouveauNom#1234' } });
  await ui.sessions.redoSession(ui.account);
  assert.equal(saved(ui), 1);
});

test('« Refaire toutes les sessions » : compte non reconnu jamais enregistré, et dit dans le bilan', async () => {
  const ui = await setup({ known: null, riot: { riotId: 'Inconnu#1' } });
  const done = ui.sessions.redoAllSessions();
  await ui.reply('confirm');
  await done;
  assert.equal(saved(ui), 0);
  assert.match(ui.toasts().at(-1), /^error: Terminé\. .*en échec : 2/);
  assert.match(ui.toasts().at(-1), /Zephyr : Riot est connecté à Inconnu#1/);
});

test('compte supprimé : ce qui n\'a pas pu être effacé du disque est dit', async () => {
  const locked = () => ({ success: false, error: 'fichier utilisé' });
  const broken = () => { throw new Error('disque plein'); };
  for (const [desktop, expected] of [
    [{}, /^success: Compte supprimé$/],
    [{ deleteSession: locked }, /^error: Compte supprimé, mais pas sa session \(fichier utilisé\)$/],
    [{ setNote: broken }, /^error: Compte supprimé, mais pas sa note \(disque plein\)$/],
    [{ deleteSession: locked, setNote: broken }, /^error: Compte supprimé, mais pas sa session .* ni sa note/]
  ]) {
    const ui = await setup({ desktop });
    const done = ui.accounts.deleteAccount(ui.account);
    await ui.reply('confirm');
    await done;
    assert.match(ui.toasts().at(-1), expected);
  }
});

/** « Refaire toutes les sessions », Zephyr déjà connecté au départ, l'autre compte à faire. */
const redoAll = async (desktop) => {
  const ui = await setup({ riot: { riotId: 'Zephyr#EUW' }, desktop });
  const done = ui.sessions.redoAllSessions();
  await ui.reply('confirm');
  return { ...ui, done };
};

test('« Refaire toutes les sessions » : compte de départ non mis de côté ou non remis, dit dans le bilan', async () => {
  const failed = () => ({ success: false, error: 'fichier utilisé' });
  for (const [desktop, expected] of [[{ backupRiotSession: failed }, /n'est pas remis : fichier utilisé/], [{ restoreRiotSession: failed }, /non remis : fichier utilisé/]]) {
    const ui = await redoAll({ ...desktop, loadSessionRiotOnly: () => ({ success: false, error: 'x' }) });
    await ui.done;
    assert.match(ui.toasts().at(-1), /^error: Terminé/);
    assert.match(ui.toasts().at(-1), expected);
    // Sans copie faite aujourd'hui, une ancienne ne doit pas être remise à sa place
    assert.equal(ui.calls.includes('restoreRiotSession'), !desktop.backupRiotSession);
  }
});

test('« Refaire toutes les sessions » : Riot ne se lance pas, une erreur au lieu de la fenêtre de connexion', async () => {
  const ui = await redoAll({ loadSessionRiotOnly: () => ({ success: false, error: 'Riot Client introuvable' }) });
  await Promise.race([ui.done, new Promise(resolve => setTimeout(resolve, 1500))]);
  assert.equal(ui.dialog.value, null);
  assert.match(ui.toasts().at(-1), /Autre : Riot Client introuvable/);
});

test('« Refaire toutes les sessions » : session illisible, Riot est ouvert avant de demander la connexion', async () => {
  const ui = await redoAll({ loadSessionRiotOnly: () => ({ success: false, error: 'no-session' }) });
  assert.match(await ui.reply('cancel'), /Compte 2 sur 2/);
  assert.ok(ui.calls.includes('launchRiotOnly'));
  await ui.done;
});

test('« Refaire toutes les sessions » : Riot tarde à s\'afficher, la fenêtre le dit', async () => {
  const ui = await redoAll({ loadSessionRiotOnly: () => ({ success: true, clientStarted: false }) });
  assert.match(await ui.reply('cancel'), /Riot met du temps à s'ouvrir/);
  await ui.done;
});

test('identifiants saisis pendant une connexion : gardés seulement si elle est confirmée', async () => {
  for (const [action, count] of [['cancel', 0], ['confirm', 1]]) {
    const ui = await setup();
    const done = ui.sessions.redoSession(ui.account);
    await ui.reply('confirm');
    await ui.reply(action, ui.signIn, { username: 'saisi', password: 'essai' });
    await done;
    assert.equal(ui.sent.filter(r => r.method === 'PUT' && r.url.endsWith('/smurfs/1/credentials')).length, count, action);
  }
});

// === ÂGE ET REFUS DE LA SESSION ===

const daysOld = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

test('l\'âge d\'une session ne bloque jamais « Se connecter »', async () => {
  const { sessionState, sessionHint } = await loadModules('composables/useSessions.js');
  for (const days of [0, 7, 12, 400]) assert.equal(sessionState({ hasSession: true, sessionSavedAt: daysOld(days) }), 'ok');
  assert.equal(sessionState({ hasSession: false }), 'missing');
  assert.equal(sessionState({ hasSession: true, sessionRefused: true, sessionSavedAt: daysOld(1) }), 'refused');

  assert.equal(sessionHint({ hasSession: true, sessionSavedAt: daysOld(3) }), '');
  assert.equal(sessionHint({ hasSession: true, sessionSavedAt: daysOld(12) }), 'Session de 12 jours');
  assert.equal(sessionHint({ hasSession: true, sessionRefused: true, sessionSavedAt: daysOld(12) }), 'Refusée par Riot');
  assert.equal(sessionHint({ hasSession: false }), '');
});

test('le refus vient de l\'application, il est relu avec la liste', async () => {
  const ui = await setup({ desktop: { getSavedSessions: () => [{ name: 'k1', savedAt: daysOld(2), refused: true }, { name: 'k2', savedAt: daysOld(20), refused: false }] } });
  assert.deepEqual(ui.accounts.accounts.value.map(a => a.sessionRefused), [true, false]);
});

test('refus de Riot : la liste est relue même si la reconnexion est annulée', async () => {
  let refused = false;
  const ui = await setup({ desktop: {
    loadSession: () => { refused = true; return { success: true, opened: false, reason: 'session-refused' }; },
    getSavedSessions: () => [{ name: 'k1', savedAt: daysOld(2), refused }]
  } });
  const done = ui.sessions.connect(ui.account);
  await ui.reply('confirm');
  await ui.reply('cancel');
  await done;
  assert.equal(ui.accounts.accounts.value[0].sessionRefused, true);
});

test('Riot déconnecte le compte en route : reconnexion proposée, sans parler de refus', async () => {
  const ui = await setup({ session: { success: true, opened: false, reason: 'signed-out' } });
  const done = ui.sessions.connect(ui.account);
  await ui.reply('confirm');
  const text = await ui.reply('confirm', ui.signIn);
  assert.match(text, /s'est déconnecté/);
  assert.doesNotMatch(text, /refuse/);
  await done;
  assert.match(ui.toasts().at(-1), /^success: LoL est ouvert/);
});

test('LoL ouvert avec une session refusée avant : la marque disparaît, la session est renouvelée', async () => {
  let refused = true;
  const renewed = [];
  const ui = await setup({ desktop: {
    loadSession: () => { refused = false; return { success: true, opened: true }; },
    renewSession: (key) => { renewed.push(key); return { renewed: true }; },
    getSavedSessions: () => [{ name: 'k1', savedAt: daysOld(12), refused }]
  } });
  const done = ui.sessions.connect(ui.accounts.accounts.value[0]);
  await ui.reply('confirm');
  await done;
  await tick();
  assert.equal(ui.accounts.accounts.value[0].sessionRefused, false);
  assert.deepEqual(renewed, ['k1']);
});

test('LoL pas ouvert : aucun renouvellement, et un renouvellement en échec ne dérange personne', async () => {
  const closed = await setup({ session: { success: true, opened: false, reason: 'timeout' } });
  let done = closed.sessions.connect(closed.account);
  await closed.reply('confirm');
  await done;
  assert.ok(!closed.calls.includes('renewSession'));

  const failing = await setup({ desktop: { renewSession: () => { throw new Error('disque'); } } });
  done = failing.sessions.connect(failing.account);
  await failing.reply('confirm');
  await done;
  await tick();
  assert.deepEqual(failing.toasts(), ['success: LoL est ouvert sur Zephyr']);
});
