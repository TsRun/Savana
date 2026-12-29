// Faux client LoL : un dossier d'installation avec lockfile et l'API locale utile à la synchro.
// Chaque compte a ses propres réglages côté « serveur Riot », comme en vrai.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');

const PASSWORD = 'mot-de-passe-du-lockfile';

const settingsOf = (overrides = {}) => ({
  game: {
    General: { WindowMode: 0, Width: 1920, Height: 1080, GameMouseSpeed: 10, CameraLock: false, ...overrides.General },
    HUD: { MinimapScale: 1, ShowTimestamps: true, ...overrides.HUD },
    Volume: { MasterVolume: 0.5, ...overrides.Volume },
    Performance: { ShadowQuality: 4, EnableHUDAnimations: true, ...overrides.Performance }
  },
  input: {
    GameEvents: { evtCastSpell1: '[q]', evtCastSpell2: '[w]', evtChampionOnly: '[`]', ...overrides.GameEvents },
    HUDEvents: { evtShowScoreBoard: '[Tab]', ...overrides.HUDEvents },
    ...overrides.champions
  }
});

async function startFakeLeague({ tls } = {}) {
  const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-lol-'));
  fs.mkdirSync(path.join(installDir, 'Config'));
  fs.writeFileSync(path.join(installDir, 'LeagueClient.exe'), '');
  fs.writeFileSync(path.join(installDir, 'Config', 'PersistedSettings.json'), '{}');

  const league = {
    installDir,
    password: PASSWORD,
    accounts: {},          // puuid -> { riotId, settings }
    loggedIn: null,        // puuid
    ready: true,
    phase: 'None',
    refuse: new Set(),     // "Section.clé" acceptées puis ignorées
    fail: {},              // "MÉTHODE /route" -> code HTTP
    onRequest: null,       // (méthode, route) => void, avant la réponse
    writes: [],            // { puuid, route, body }

    addAccount(puuid, riotId, overrides) {
      this.accounts[puuid] = { riotId, settings: settingsOf(overrides) };
    },
    settings(puuid = this.loggedIn) {
      return this.accounts[puuid].settings;
    },
    writeLockfile() {
      fs.writeFileSync(path.join(installDir, 'lockfile'), `LeagueClient:42:${this.port}:${PASSWORD}:${tls ? 'https' : 'http'}`);
    },
    close({ keepLockfile = false } = {}) {
      if (!keepLockfile) fs.rmSync(path.join(installDir, 'lockfile'), { force: true });
      server.closeAllConnections();
      return new Promise(resolve => server.close(resolve));
    },
    async dispose() {
      await this.close();
      fs.rmSync(installDir, { recursive: true, force: true });
    }
  };

  const expectedAuth = 'Basic ' + Buffer.from(`riot:${PASSWORD}`).toString('base64');

  const handler = async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const send = (status, body) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    if (req.headers.authorization !== expectedAuth) return send(401, { message: 'non autorisé' });

    const route = `${req.method} ${req.url}`;
    await league.onRequest?.(route);
    if (league.fail[route]) return send(league.fail[route], { message: 'échec simulé' });

    const account = league.accounts[league.loggedIn];
    if (route === 'GET /lol-summoner/v1/current-summoner') {
      if (!account) return send(404, { message: 'personne' });
      const [gameName, tagLine] = account.riotId.split('#');
      return send(200, { puuid: league.loggedIn, gameName, tagLine });
    }
    if (route === 'GET /lol-game-settings/v1/ready') return send(200, league.ready);
    if (route === 'GET /lol-gameflow/v1/gameflow-phase') return send(200, league.phase);
    if (route === 'POST /lol-game-settings/v1/save') {
      league.writes.push({ puuid: league.loggedIn, route });
      return send(200, true);
    }
    const kind = { '/lol-game-settings/v1/game-settings': 'game', '/lol-game-settings/v1/input-settings': 'input' }[req.url];
    if (!kind || !account) return send(404);
    if (req.method === 'PATCH') {
      const body = JSON.parse(raw);
      league.writes.push({ puuid: league.loggedIn, route, body });
      for (const [section, values] of Object.entries(body)) {
        for (const [key, value] of Object.entries(values)) {
          if (!league.refuse.has(`${section}.${key}`)) (account.settings[kind][section] ??= {})[key] = value;
        }
      }
    }
    return send(200, account.settings[kind]);
  };

  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  league.port = server.address().port;
  league.writeLockfile();
  return league;
}

module.exports = { startFakeLeague, settingsOf };
