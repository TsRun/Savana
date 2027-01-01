// Accès au client LoL : dossier d'installation, lockfile et API locale (LCU).
// Le lockfile contient un mot de passe : il ne sort jamais de ce fichier,
// ni dans une erreur, ni dans un log.

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const REQUEST_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 10 * 1024 * 1024;

class LcuError extends Error {
  constructor(message, { status = 0 } = {}) {
    super(message);
    this.name = 'LcuError';
    this.status = status;
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

/** Dossiers où LoL peut être installé, du plus fiable au plus générique. */
function candidateInstallDirs(programData = process.env.ProgramData || 'C:\\ProgramData') {
  const dirs = [];
  const riot = path.join(programData, 'Riot Games');

  const product = readText(path.join(riot, 'Metadata', 'league_of_legends.live', 'league_of_legends.live.product_settings.yaml'));
  const fullPath = product?.match(/^\s*product_install_full_path:\s*["']?(.+?)["']?\s*$/m)?.[1];
  if (fullPath) dirs.push(fullPath);

  try {
    const installs = JSON.parse(readText(path.join(riot, 'RiotClientInstalls.json')) || '{}');
    dirs.push(...Object.keys(installs.associated_client || {}).filter(d => /league of legends/i.test(d)));
  } catch { /* fichier abîmé : on passe aux autres pistes */ }

  dirs.push('C:\\Riot Games\\League of Legends');
  return [...new Set(dirs.map(d => path.normalize(d)))].filter(d => path.isAbsolute(d));
}

function findInstallDir(dirs = candidateInstallDirs()) {
  return dirs.find(dir => fs.existsSync(path.join(dir, 'LeagueClient.exe'))) || null;
}

/** Lit `<LoL>/lockfile` (nom:pid:port:motdepasse:protocole). null = client fermé. */
function readLockfile(installDir) {
  const text = readText(path.join(installDir, 'lockfile'));
  const parts = text?.trim().split(':');
  if (!parts || parts.length !== 5) return null;
  const [, pid, port, password, protocol] = parts;
  const portNumber = Number(port);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535 || !password) return null;
  if (protocol !== 'https' && protocol !== 'http') return null;
  return { id: `${pid}:${port}`, port: portNumber, password, protocol };
}

/** PersistedSettings.json en lecture seule empêche LoL d'enregistrer quoi que ce soit. */
function findReadOnlySettingsFile(installDir) {
  const file = path.join(installDir, 'Config', 'PersistedSettings.json');
  try {
    return (fs.statSync(file).mode & 0o222) === 0 ? file : null;
  } catch {
    return null;
  }
}

/** Client HTTP de l'API locale. L'adresse est toujours 127.0.0.1, d'où le certificat autosigné accepté. */
function createLcuClient({ port, password, protocol }, timeoutMs = REQUEST_TIMEOUT_MS) {
  const transport = protocol === 'http' ? http : https;
  const authorization = 'Basic ' + Buffer.from(`riot:${password}`).toString('base64');

  function request(method, route, body) {
    return new Promise((resolve, reject) => {
      const fail = (reason, status) => reject(new LcuError(`${method} ${route} : ${reason}`, { status }));
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const headers = { Authorization: authorization, Accept: 'application/json' };
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = payload.length;
      }

      const req = transport.request(
        { host: '127.0.0.1', port, path: route, method, headers, agent: false, rejectUnauthorized: false },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) return req.destroy(new Error('réponse trop grosse'));
            chunks.push(chunk);
          });
          res.on('error', () => fail('connexion coupée'));
          res.on('end', () => {
            if (res.statusCode < 200 || res.statusCode > 299) return fail(`HTTP ${res.statusCode}`, res.statusCode);
            const text = Buffer.concat(chunks).toString('utf-8').trim();
            if (!text) return resolve(null);
            try {
              resolve(JSON.parse(text));
            } catch {
              fail('réponse illisible');
            }
          });
        }
      );
      const timer = setTimeout(() => req.destroy(new Error('délai dépassé')), timeoutMs);
      req.on('close', () => clearTimeout(timer));
      req.on('error', (err) => fail(err.code || err.message));
      req.end(payload);
    });
  }

  return {
    /** Compte connecté dans LoL, ou null tant que personne ne l'est. */
    async currentSummoner() {
      try {
        const me = await request('GET', '/lol-summoner/v1/current-summoner');
        if (!me?.puuid) return null;
        return { puuid: me.puuid, riotId: me.gameName && me.tagLine ? `${me.gameName}#${me.tagLine}` : '' };
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },
    async isReady() {
      try {
        return (await request('GET', '/lol-game-settings/v1/ready')) === true;
      } catch (err) {
        if (err.status === 404) return false;
        throw err;
      }
    },
    async phase() {
      try {
        return await request('GET', '/lol-gameflow/v1/gameflow-phase');
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },
    async readSettings() {
      return {
        game: await request('GET', '/lol-game-settings/v1/game-settings'),
        input: await request('GET', '/lol-game-settings/v1/input-settings')
      };
    },
    patchGame: (patch) => request('PATCH', '/lol-game-settings/v1/game-settings', patch),
    patchInput: (patch) => request('PATCH', '/lol-game-settings/v1/input-settings', patch),
    save: () => request('POST', '/lol-game-settings/v1/save')
  };
}

module.exports = { LcuError, candidateInstallDirs, findInstallDir, readLockfile, findReadOnlySettingsFile, createLcuClient };
