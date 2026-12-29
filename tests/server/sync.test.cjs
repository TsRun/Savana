// Actualisation des comptes et des amis, face à un faux serveur Riot.
process.env.TZ = 'Europe/Paris'; // en UTC, l'erreur de fuseau ne se voit pas
process.env.RIOT_API_KEY = 'RGAPI-test';
process.env.SECRET_KEY = 'test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-sync-'));
process.env.USER_DATA_PATH = dir;

let api, db, limits, queue, riot, savana, base, userId, answer, asked;

before(async () => {
  for (const name of ['log', 'warn', 'error']) console[name] = () => {};
  const axios = (await import('axios')).default;
  const express = (await import('express')).default;
  // `answer(url)` rend [statut, corps, en-têtes], ou null pour un serveur qui ne répond jamais
  riot = http.createServer((req, res) => {
    asked.push(req.url);
    const reply = answer(req.url);
    if (reply) res.writeHead(reply[0], reply[2]).end(JSON.stringify(reply[1] ?? null));
  });
  await new Promise(resolve => riot.listen(0, '127.0.0.1', resolve));
  const send = axios.getAdapter('http');
  axios.defaults.adapter = (config) => send({ ...config, url: `http://127.0.0.1:${riot.address().port}${new URL(config.url).pathname}` });

  const database = await import('../../server/models/database.js');
  db = database.default;
  await database.initDb();
  api = await import('../../server/utils/riotApi.js');
  limits = api.limits || {};
  Object.assign(limits, { intervalMs: 1, requestTimeoutMs: 150, minPauseMs: 60000 });
  queue = await import('../../server/utils/syncQueue.js');
  const smurfs = await import('../../server/routes/smurfs.js');
  const friends = await import('../../server/routes/friends.js');

  const app = express();
  app.use(express.json(), (req, res, next) => { req.session = { user_id: userId }; next(); });
  app.post('/refresh', smurfs.refreshSmurfs);
  app.use('/friends', friends.default);
  savana = app.listen(0, '127.0.0.1');
  await new Promise(resolve => savana.once('listening', resolve));
  base = `http://127.0.0.1:${savana.address().port}`;
});

after(() => {
  for (const server of [riot, savana]) { server.closeAllConnections(); server.close(); }
  fs.rmSync(dir, { recursive: true, force: true });
  setTimeout(() => process.exit(), 50).unref();
});

let users = 0;
beforeEach(() => {
  asked = [];
  answer = healthy;
  api.resetPause?.();
  queue.forgetAttempts?.();
  userId = db.createUser(`joueur${++users}`, 'x');
});

const healthy = (url) => {
  if (url.includes('/by-puuid/') && url.includes('/account/')) return [200, { gameName: 'Zephyr', tagLine: 'EUW' }];
  if (url.includes('/summoners/')) return [200, { summonerLevel: 100 }];
  if (url.includes('/league/')) return [200, [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'I', leaguePoints: 1, wins: 1, losses: 1 }]];
  return [200, []];
};

const post = async (url, body) => (await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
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
const addAccount = (n = 1) => db.addSmurf(userId, `p${users}-${n}`, `Zephyr${n}#EUW`, 'u', 'p');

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
  const id = db.addFriend(userId, 'ami1', 'Ami#EUW');
  await post(`/friends/${id}/refresh`, { auto: true });
  await idle();
  asked = [];
  await post(`/friends/${id}/refresh`, { auto: true });
  await idle();
  assert.equal(asked.length, 0);
  await post(`/friends/${id}/refresh`, {});
  await idle();
  assert.ok(asked.length > 0);
});

test('Riot ne répond jamais : l\'actualisation se termine', async () => {
  answer = () => null;
  addAccount(1); addAccount(2); addAccount(3);
  await refresh(true);
  await idle();
});

test('Riot limite les requêtes sans fin : l\'actualisation se termine', async () => {
  answer = () => [429, {}, { 'Retry-After': '1' }];
  for (let n = 1; n <= 5; n++) addAccount(n);
  await refresh(true);
  await idle(4000);
  assert.ok(asked.length <= 3, `${asked.length} requêtes envoyées malgré la limite`);
});

test('une limite passagère n\'empêche pas l\'actualisation', async () => {
  let limited = false;
  answer = (url) => (limited ? healthy(url) : (limited = true, [429, {}, { 'Retry-After': '1' }]));
  const id = addAccount();
  await refresh(true);
  await idle(4000);
  assert.equal(db.getSmurfById(id).soloq_tier, 'Gold');
});

test('tout a échoué : le compte n\'est pas daté, ni retenté toutes les 5 minutes', async () => {
  answer = () => [500, {}];
  const id = addAccount();
  await refresh(true);
  await idle();
  assert.equal(db.getSmurfById(id).last_updated ?? null, null);
  assert.equal((await refresh()).queued, 0, 'retenté aussitôt');
  assert.equal((await refresh(true)).queued, 1);
  await idle();
});

test('une partie introuvable chez Riot n\'est demandée qu\'une fois', async () => {
  answer = (url) => {
    if (url.includes('/ids')) return [200, ['EUW1_1']];
    if (url.includes('/matches/EUW1_1')) return [404, {}];
    return healthy(url);
  };
  const id = addAccount();
  await refresh(true);
  await idle();
  await refresh(true);
  await idle();
  assert.equal(asked.filter(url => url.includes('/matches/EUW1_1')).length, 1);
  assert.ok('soloq' in JSON.parse(db.getSmurfById(id).stats_json || '{}'), 'et elle ne bloque pas les statistiques');
});
