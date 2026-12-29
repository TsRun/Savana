// Backend de Savana avec une base neuve, face à un faux serveur Riot. À charger avant tout module de server/.
process.env.TZ = 'Europe/Paris'; // en UTC, une erreur de fuseau ne se voit pas
process.env.RIOT_API_KEY = 'RGAPI-test';
process.env.SECRET_KEY = 'test';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-server-'));
process.env.USER_DATA_PATH = dir;

const healthy = (url) => {
  if (url.includes('/by-puuid/') && url.includes('/account/')) return [200, { gameName: 'Zephyr', tagLine: 'EUW' }];
  if (url.includes('/summoners/')) return [200, { summonerLevel: 100 }];
  if (url.includes('/league/')) return [200, [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'I', leaguePoints: 1, wins: 1, losses: 1 }]];
  return [200, []];
};

/** `riot.answer(url)` rend [statut, corps, en-têtes], ou null pour un serveur qui ne répond jamais. */
async function startSavana() {
  for (const name of ['log', 'warn', 'error']) console[name] = () => {};
  const axios = (await import('axios')).default;
  const express = (await import('express')).default;
  const riot = { answer: healthy, asked: [] };
  const riotServer = http.createServer((req, res) => {
    riot.asked.push(req.url);
    const reply = riot.answer(req.url);
    if (reply) res.writeHead(reply[0], reply[2]).end(JSON.stringify(reply[1] ?? null));
  });
  await new Promise(resolve => riotServer.listen(0, '127.0.0.1', resolve));
  const send = axios.getAdapter('http');
  axios.defaults.adapter = (config) => send({ ...config, url: `http://127.0.0.1:${riotServer.address().port}${new URL(config.url).pathname}` });

  const database = await import('../../server/models/database.js');
  const db = database.default;
  await database.initDb();
  const api = await import('../../server/utils/riotApi.js');
  Object.assign(api.limits || {}, { intervalMs: 1, requestTimeoutMs: 150, minPauseMs: 60000 });
  const queue = await import('../../server/utils/syncQueue.js');
  const smurfs = await import('../../server/routes/smurfs.js');
  const friends = await import('../../server/routes/friends.js');

  const user = { id: null };
  const app = express();
  app.use(express.json(), (req, res, next) => { req.session = { user_id: user.id }; next(); });
  app.post('/refresh', smurfs.refreshSmurfs);
  app.use('/smurfs', smurfs.default);
  app.use('/friends', friends.default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));

  let users = 0;
  return {
    db, queue, riot, user, dir,
    /** Nouvel utilisateur, sans compte ; Riot répond normalement. */
    reset() {
      riot.asked = [];
      riot.answer = healthy;
      api.resetPause?.();
      queue.forgetAttempts?.();
      user.id = db.createUser(`joueur${++users}`, 'x');
    },
    /** { status, body } */
    async post(url, body) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    },
    stop() {
      for (const s of [riotServer, server]) { s.closeAllConnections(); s.close(); }
      fs.rmSync(dir, { recursive: true, force: true });
      setTimeout(() => process.exit(), 50).unref();
    }
  };
}

module.exports = { startSavana, healthy };
