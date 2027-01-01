// Sessions Riot enregistrées : un dossier `<session_key>` par compte, où session_key est une clé
// aléatoire stockée en base (jamais le pseudo : un Riot ID change, et deux pseudos peuvent se
// ressembler). Le YAML de Riot, qui contient les jetons de connexion, est chiffré avec le coffre
// Windows (safeStorage / DPAPI), fourni par main.cjs.

const fs = require('fs');
const path = require('path');
const { SESSION_FILE } = require('./riotSession.cjs');

const SEALED_FILE = `${SESSION_FILE}.enc`;
const REFUSED_FILE = 'refused.json'; // Riot a refusé la session enregistrée à cette date
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** Remplace le fichier d'un coup : une coupure laisse l'ancien ou le nouveau, jamais un morceau. */
function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

/**
 * @param {object} deps
 * @param {string} deps.root dossier des sessions
 * @param {Electron.SafeStorage} deps.vault
 */
function createSessionStore({ root, vault }) {
  const dirOf = (key) => {
    if (!NAME.test(String(key || ''))) throw new Error('Nom de session invalide');
    return path.join(root, key);
  };

  const canSeal = () => {
    try { return vault.isEncryptionAvailable(); } catch { return false; }
  };

  /** Fichier de la session et sa date, null s'il n'y en a pas. */
  const find = (key) => {
    for (const name of [SEALED_FILE, SESSION_FILE]) {
      const file = path.join(dirOf(key), name);
      if (fs.existsSync(file)) return { file, sealed: name === SEALED_FILE, savedAt: fs.statSync(file).mtime };
    }
    return null;
  };

  const clearRefusal = (key) => fs.rmSync(path.join(dirOf(key), REFUSED_FILE), { force: true });

  const isRefused = (key, savedAt) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dirOf(key), REFUSED_FILE), 'utf8')).savedAt === savedAt.toISOString();
    } catch {
      return false; // absente ou abîmée
    }
  };

  /** Enregistre la session. `mtime` garde la date d'origine lors d'une migration. */
  const write = (key, content, mtime = null) => {
    const dir = dirOf(key);
    fs.mkdirSync(dir, { recursive: true });
    const plain = path.join(dir, SESSION_FILE);
    const sealed = path.join(dir, SEALED_FILE);
    const file = canSeal() ? sealed : plain;
    if (file === plain) console.warn('[Session] safeStorage indisponible, session écrite en clair');
    writeAtomic(file, file === sealed ? vault.encryptString(content.toString('utf8')) : content);
    fs.rmSync(file === sealed ? plain : sealed, { force: true });
    if (mtime) {
      try { fs.utimesSync(file, mtime, mtime); } catch { /* seule la date affichée change */ }
    }
    clearRefusal(key);
  };

  return {
    write,
    clearRefusal,

    /** { content, savedAt }, ou null si aucune session. Lève une erreur si elle est illisible. */
    read(key) {
      const found = find(key);
      if (!found) return null;
      const data = fs.readFileSync(found.file);
      return { content: found.sealed ? Buffer.from(vault.decryptString(data), 'utf8') : data, savedAt: found.savedAt };
    },

    /** Note que Riot a refusé la session enregistrée à `savedAt`. Sans effet si elle a changé depuis. */
    markRefused(key, savedAt) {
      if (find(key)?.savedAt.getTime() !== savedAt.getTime()) return;
      writeAtomic(path.join(dirOf(key), REFUSED_FILE), JSON.stringify({ savedAt: savedAt.toISOString() }));
    },

    remove: (key) => fs.rmSync(dirOf(key), { recursive: true, force: true }),

    /** [{ name, savedAt, refused }] */
    list() {
      if (!fs.existsSync(root)) return [];
      const sessions = [];
      for (const name of fs.readdirSync(root)) {
        try {
          const found = find(name);
          if (found) sessions.push({ name, savedAt: found.savedAt.toISOString(), refused: isRefused(name, found.savedAt) });
        } catch { /* dossier étranger ou illisible */ }
      }
      return sessions;
    },

    /** Chiffre les sessions encore en clair (versions précédentes). */
    sealLegacy() {
      if (!canSeal() || !fs.existsSync(root)) return;
      for (const name of fs.readdirSync(root)) {
        try {
          const plain = path.join(dirOf(name), SESSION_FILE);
          if (!fs.existsSync(plain)) continue;
          write(name, fs.readFileSync(plain), fs.statSync(plain).mtime);
          console.log(`[Session] Session chiffrée: ${name}`);
        } catch (e) {
          console.error(`[Session] Chiffrement impossible pour ${name}:`, e.message);
        }
      }
    },

    /**
     * Anciens dossiers nommés d'après le pseudo (`Pseudo_TAG`) vers la clé du compte. Un nom partagé
     * par plusieurs comptes est ambigu : laissé tel quel, plutôt que d'attribuer la mauvaise session.
     * @param {{key: string, legacy: string}[]} mappings
     */
    migrate(mappings) {
      const result = { migrated: 0, skipped: 0 };
      const counts = new Map();
      for (const m of mappings) if (m?.legacy) counts.set(m.legacy, (counts.get(m.legacy) || 0) + 1);
      for (const { key, legacy } of mappings) {
        try {
          if (!key || !legacy || key === legacy || !find(legacy)) continue;
          if (counts.get(legacy) > 1 || fs.existsSync(dirOf(key))) {
            result.skipped++;
            console.warn(`[Session] Migration ignorée pour ${legacy} (ambigu ou déjà migré)`);
            continue;
          }
          fs.renameSync(dirOf(legacy), dirOf(key));
          result.migrated++;
          console.log(`[Session] Migrée: ${legacy} -> ${key}`);
        } catch (e) {
          console.error(`[Session] Migration échouée pour ${legacy}:`, e.message);
        }
      }
      return result;
    }
  };
}

module.exports = { createSessionStore };
