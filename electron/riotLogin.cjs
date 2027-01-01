// API locale du client Riot : compte connecté, et lancement de LoL.
// Le lockfile contient un mot de passe : il ne sort jamais d'ici, ni dans une erreur, ni dans un log.

const http = require('http');
const https = require('https');
const { readLockfile } = require('./lolSettings/leagueClient.cjs');

const REQUEST_TIMEOUT_MS = 3000;
const LAUNCH_TIMEOUT_MS = 10000; // abandonner trop tôt ferait redemander un lancement déjà accepté

/** { status, body } ; lève une erreur si Riot ne répond pas. */
function send({ port, password, protocol }, route, { method = 'GET', timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const req = (protocol === 'http' ? http : https).request({
      method, host: '127.0.0.1', port, path: route, agent: false, rejectUnauthorized: false,
      headers: { Authorization: 'Basic ' + Buffer.from(`riot:${password}`).toString('base64') }
    }, (res) => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        let body = null;
        try { body = JSON.parse(text); } catch { /* réponse sans JSON */ }
        resolve({ status: res.statusCode, body });
      });
    });
    const timer = setTimeout(() => req.destroy(new Error('délai dépassé')), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end();
  });
}

/**
 * @param {string} configDir dossier qui contient le lockfile du client Riot
 * @returns {Promise<{state: 'in'|'out'|'unknown', loggedIn: boolean, puuid: string|null}>}
 *   'out' : Riot répond et personne n'est connecté. 'unknown' : Riot est fermé ou ne répond pas (encore).
 */
async function readRiotLogin(configDir) {
  const answer = (state, puuid = null) => ({ state, loggedIn: state === 'in', puuid });
  const lock = readLockfile(configDir);
  if (!lock) return answer('unknown');
  try {
    let { status, body } = await send(lock, '/rso-auth/v1/authorization');
    if (status === 404) ({ status, body } = await send(lock, '/entitlements/v1/token'));
    if (status === 200 && (body?.subject || body?.accessToken || body?.token)) return answer('in', body.subject || null);
    // Mot de passe refusé (lockfile d'un client déjà fermé) ou client en panne : ça ne dit rien du compte
    if (status === 401 || status === 403 || status >= 500) return answer('unknown');
    return answer('out');
  } catch {
    return answer('unknown');
  }
}

// Adresses qui donnent le Riot ID. Juste après une connexion, elles peuvent ne pas être prêtes.
const NAME_SOURCES = [
  ['/chat/v1/session', body => [body?.game_name, body?.game_tag]],
  ['/player-account/aliases/v1/current-player', body => {
    const alias = Array.isArray(body) && (body.find(a => a?.product === 'lol') || body[0]);
    return [alias?.game_name, alias?.tag_line];
  }]
];

/**
 * Compte connecté, avec son Riot ID quand Riot le donne lui-même. Jamais lu dans les journaux :
 * ils gardent le nom d'un compte déconnecté depuis longtemps.
 * Le PUUID local peut différer de celui en base, que l'API Riot chiffre selon la clé utilisée.
 * @returns {Promise<{state: string, loggedIn: boolean, puuid: string|null, riotId: string|null}>}
 */
async function readRiotAccount(configDir) {
  const login = await readRiotLogin(configDir);
  const lock = login.loggedIn && readLockfile(configDir);
  if (lock) {
    for (const [route, read] of NAME_SOURCES) {
      const [name, tag] = await send(lock, route).then(({ status, body }) => (status === 200 ? read(body) : []), () => []);
      if (name && tag) return { ...login, riotId: `${name}#${tag}` };
    }
  }
  return { ...login, riotId: null };
}

/**
 * Demande à Riot d'ouvrir LoL, comme son bouton « Jouer ». Ne lève jamais d'erreur.
 * @returns {Promise<{accepted: boolean, status: number|null}>} status null : Riot est fermé ou ne répond pas
 */
async function requestLeagueLaunch(configDir, { timeoutMs = LAUNCH_TIMEOUT_MS } = {}) {
  const lock = readLockfile(configDir);
  if (!lock) return { accepted: false, status: null };
  try {
    const { status } = await send(lock, '/product-launcher/v1/products/league_of_legends/patchlines/live', { method: 'POST', timeoutMs });
    return { accepted: status >= 200 && status < 300, status };
  } catch {
    return { accepted: false, status: null };
  }
}

/**
 * Riot dit-il qu'il met LoL à jour ? Ne lève jamais d'erreur. Sans réponse claire (Riot fermé,
 * en arrière-plan ou adresse disparue), false : on ne bloque pas une ouverture sur un doute.
 */
async function isLeagueUpdating(configDir) {
  const lock = readLockfile(configDir);
  if (!lock) return false;
  try {
    const { status, body } = await send(lock, '/patch/v1/installs/league_of_legends.live/status');
    const state = body?.patch?.state;
    return status === 200 && typeof state === 'string' && state !== 'up_to_date';
  } catch {
    return false;
  }
}

module.exports = { readRiotLogin, readRiotAccount, requestLeagueLaunch, isLeagueUpdating };
