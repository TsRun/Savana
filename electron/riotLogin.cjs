// Compte connecté au client Riot, demandé à son API locale.
// Le lockfile contient un mot de passe : il ne sort jamais d'ici, ni dans une erreur, ni dans un log.

const http = require('http');
const https = require('https');
const { readLockfile } = require('./lolSettings/leagueClient.cjs');

const REQUEST_TIMEOUT_MS = 3000;

/** { status, body } ; lève une erreur si Riot ne répond pas. */
function get({ port, password, protocol }, route) {
  return new Promise((resolve, reject) => {
    const req = (protocol === 'http' ? http : https).get({
      host: '127.0.0.1', port, path: route, agent: false, rejectUnauthorized: false,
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
    const timer = setTimeout(() => req.destroy(new Error('délai dépassé')), REQUEST_TIMEOUT_MS);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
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
    let { status, body } = await get(lock, '/rso-auth/v1/authorization');
    if (status === 404) ({ status, body } = await get(lock, '/entitlements/v1/token'));
    if (status === 200 && (body?.subject || body?.accessToken || body?.token)) return answer('in', body.subject || null);
    // Mot de passe refusé (lockfile d'un client déjà fermé) ou client en panne : ça ne dit rien du compte
    if (status === 401 || status === 403 || status >= 500) return answer('unknown');
    return answer('out');
  } catch {
    return answer('unknown');
  }
}

module.exports = { readRiotLogin };
