// Actualisation des comptes et des amis, face à un faux serveur Riot.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startSavana, healthy } = require('./helpers.cjs');

let savana, db, queue, riot;
before(async () => {
  savana = await startSavana();
  ({ db, queue, riot } = savana);
});
after(() => savana.stop());
beforeEach(() => savana.reset());

const post = async (url, body) => (await savana.post(url, body)).body;
const refresh = (force = false) => post('/refresh', { force });

/** Attend la fin de la file, ou échoue après `ms`. */
const idle = async (ms = 3000) => {
  const deadline = Date.now() + ms;
  const busy = () => queue.activeSyncIds('smurf').size + queue.activeSyncIds('friend').size;
  while (busy()) {
    if (Date.now() > deadline) assert.fail(`toujours en cours après ${ms} ms`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};
const addAccount = (n = 1) => db.addSmurf(savana.user.id, `p${savana.user.id}-${n}`, `Zephyr${n}#EUW`, 'u', 'p');

test('un compte actualisé il y a moins de 10 minutes n\'est pas repris par l\'actualisation automatique', async () => {
  addAccount();
  assert.equal((await refresh()).queued, 1);
  await idle();
  queue.forgetAttempts?.(); // seule la date en base compte ici
  assert.equal((await refresh()).queued, 0);
  assert.equal((await refresh(true)).queued, 1, 'le bouton Actualiser reprend toujours tout');
  await idle();
});

test('même règle pour les amis', async () => {
  const id = db.addFriend(savana.user.id, 'ami1', 'Ami#EUW');
  await post(`/friends/${id}/refresh`, { auto: true });
  await idle();
  riot.asked = [];
  await post(`/friends/${id}/refresh`, { auto: true });
  await idle();
  assert.equal(riot.asked.length, 0);
  await post(`/friends/${id}/refresh`, {});
  await idle();
  assert.ok(riot.asked.length > 0);
});

test('Riot ne répond jamais : l\'actualisation se termine', async () => {
  riot.answer = () => null;
  addAccount(1); addAccount(2); addAccount(3);
  await refresh(true);
  await idle();
});

test('Riot limite les requêtes sans fin : l\'actualisation se termine', async () => {
  riot.answer = () => [429, {}, { 'Retry-After': '1' }];
  for (let n = 1; n <= 5; n++) addAccount(n);
  await refresh(true);
  await idle(4000);
  assert.ok(riot.asked.length <= 3, `${riot.asked.length} requêtes envoyées malgré la limite`);
});

test('une limite passagère n\'empêche pas l\'actualisation', async () => {
  let limited = false;
  riot.answer = (url) => (limited ? healthy(url) : (limited = true, [429, {}, { 'Retry-After': '1' }]));
  const id = addAccount();
  await refresh(true);
  await idle(4000);
  assert.equal(db.getSmurfById(id).soloq_tier, 'Gold');
});

test('tout a échoué : le compte n\'est pas daté, ni retenté toutes les 5 minutes', async () => {
  riot.answer = () => [500, {}];
  const id = addAccount();
  await refresh(true);
  await idle();
  assert.equal(db.getSmurfById(id).last_updated ?? null, null);
  assert.equal((await refresh()).queued, 0, 'retenté aussitôt');
  assert.equal((await refresh(true)).queued, 1);
  await idle();
});

test('une partie introuvable chez Riot n\'est demandée qu\'une fois', async () => {
  riot.answer = (url) => {
    if (url.includes('/ids')) return [200, ['EUW1_1']];
    if (url.includes('/matches/EUW1_1')) return [404, {}];
    return healthy(url);
  };
  const id = addAccount();
  await refresh(true);
  await idle();
  await refresh(true);
  await idle();
  assert.equal(riot.asked.filter(url => url.includes('/matches/EUW1_1')).length, 1);
  assert.ok('soloq' in JSON.parse(db.getSmurfById(id).stats_json || '{}'), 'et elle ne bloque pas les statistiques');
});
