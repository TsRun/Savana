// Après une connexion réussie, Riot peut remplacer les jetons de la session : la copie de Savana
// suit son fichier, pour ne pas vieillir à chaque usage. Au moindre doute, la copie ne change pas.
// Tout se lit sur la machine : aucune demande aux serveurs de Riot.

const FOLLOW_MS = 60 * 1000;
const POLL_MS = 3000;
const SETTLE_MS = 1000; // Riot a fini d'écrire si le fichier ne bouge plus pendant ce temps

/** Valeur d'un cookie du YAML de Riot, '' s'il est absent ou vide. */
function cookie(content, name) {
  const block = content.toString('utf8').split(/^\s*-\s+/m).find(b => new RegExp(`^\\s*name:\\s*"?${name}"?\\s*$`, 'm').test(b));
  return block?.match(/^\s*value:\s*"?([^"\r\n]*)"?\s*$/m)?.[1].trim() || '';
}

/** Le fichier contient un jeton de connexion, et rien n'indique un autre compte que la copie. */
function canReplace(saved, fresh) {
  if (!cookie(fresh, 'ssid')) return false;
  const [before, after] = [cookie(saved, 'sub'), cookie(fresh, 'sub')];
  return !before || !after || before === after;
}

/**
 * @param {object} deps
 * @param {{read: Function, write: Function}} deps.store voir sessionStore.cjs
 * @param {() => Buffer|null} deps.readRiotSession session active de Riot
 * @param {() => Promise<string|null>} deps.connectedKey clé du compte que LoL dit connecté, à cet instant
 * @param {() => number} deps.currentOperation change dès que Savana ferme Riot ou change de compte
 * @param {(line: string) => void} deps.log textes fixes seulement
 * @returns {(key: string) => Promise<boolean>} true si la copie de ce compte a été mise à jour
 */
function createSessionRenewal({
  store, readRiotSession, connectedKey, currentOperation, log,
  now = Date.now, sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
}) {
  return async (key) => {
    const operation = currentOperation();
    const startedAt = now();
    const isConnected = async () => await connectedKey() === key && currentOperation() === operation;
    let renewed = false;
    try {
      for (; now() - startedAt < FOLLOW_MS && currentOperation() === operation; await sleep(POLL_MS)) {
        if (!await isConnected()) continue;
        const fresh = readRiotSession();
        const saved = store.read(key)?.content;
        if (!saved) break; // effacée par l'utilisateur : elle ne revient pas
        if (!fresh || fresh.equals(saved) || !canReplace(saved, fresh)) continue;

        await sleep(SETTLE_MS);
        if (!await isConnected() || !readRiotSession()?.equals(fresh) || !store.read(key)) continue;
        store.write(key, fresh);
        renewed = true;
      }
      log(renewed ? 'session renouvelée par Riot, copie mise à jour' : 'session inchangée, copie gardée');
    } catch {
      log('session non relue, copie gardée');
    }
    return renewed;
  };
}

module.exports = { createSessionRenewal };
