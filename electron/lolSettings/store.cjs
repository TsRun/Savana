// Fichiers de la synchronisation des réglages LoL, dans {userData}/lol-settings :
//   state.json                       comptes modèles, exclusions, dernier résultat par compte
//   profiles/<clé>.json              réglages d'un compte modèle
//   backups/<puuid>/original.json    réglages d'avant la première synchro, jamais réécrit
//   backups/<puuid>/<date>.json      les 10 dernières sauvegardes avant écriture
// Les sauvegardes sont rangées par PUUID du client LoL : supprimer puis rajouter
// un compte dans Savana ne fait pas perdre ses réglages d'origine.
// Le dossier est commun à la version de dev, à la version installée et à tous les
// utilisateurs Savana : les clés de compte viennent donc de plusieurs bases.

const fs = require('fs');
const path = require('path');

const RECENT_BACKUPS = 10;

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const text = JSON.stringify(data, null, 2);
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (fs.readFileSync(tmp, 'utf-8') !== text) throw new Error('Écriture incomplète');
  fs.renameSync(tmp, file);
}

function createStore(dir) {
  const stateFile = path.join(dir, 'state.json');
  const profileFile = (key) => {
    if (!/^[\w-]+$/.test(key)) throw new Error('Clé de compte inattendue');
    return path.join(dir, 'profiles', `${key}.json`);
  };

  const backupDir = (puuid) => {
    if (!/^[\w-]{8,128}$/.test(puuid)) throw new Error('PUUID inattendu');
    return path.join(dir, 'backups', puuid);
  };
  const originalFile = (puuid) => path.join(backupDir(puuid), 'original.json');

  return {
    /** Lève une erreur si le fichier existe mais ne peut pas être lu (verrou, droits). */
    loadState() {
      const empty = { modelKeys: [], accounts: {} };
      if (!fs.existsSync(stateFile)) return empty;
      const text = fs.readFileSync(stateFile, 'utf-8');
      try {
        const state = JSON.parse(text);
        return { modelKeys: state.modelKeys || [], accounts: state.accounts || {} };
      } catch {
        // Illisible : plus de modèle, donc plus aucune écriture. Le fichier est gardé de côté.
        try { fs.renameSync(stateFile, path.join(dir, 'state.corrupt.json')); } catch { /* tant pis */ }
        return empty;
      }
    },
    saveState: (state) => writeAtomic(stateFile, state),

    loadProfile(key) {
      try {
        return JSON.parse(fs.readFileSync(profileFile(key), 'utf-8'));
      } catch {
        return null;
      }
    },
    saveProfile: (key, profile) => writeAtomic(profileFile(key), profile),
    deleteProfile: (key) => fs.rmSync(profileFile(key), { force: true }),

    hasOriginal: (puuid) => !!puuid && fs.existsSync(originalFile(puuid)),
    loadOriginal: (puuid) => JSON.parse(fs.readFileSync(originalFile(puuid), 'utf-8')).settings,

    /** Sauvegarde d'avant la première synchro. Lève une erreur si elle existe mais n'est plus lisible. */
    ensureOriginal(puuid, settings) {
      if (this.hasOriginal(puuid)) {
        this.loadOriginal(puuid);
        return;
      }
      writeAtomic(originalFile(puuid), { savedAt: new Date().toISOString(), settings });
    },

    saveRecent(puuid, settings) {
      const folder = backupDir(puuid);
      const now = new Date().toISOString();
      writeAtomic(path.join(folder, `${now.replace(/[:.]/g, '-')}.json`), { savedAt: now, settings });
      const recent = fs.readdirSync(folder).filter(f => /^\d{4}-.*\.json$/.test(f)).sort();
      for (const old of recent.slice(0, -RECENT_BACKUPS)) fs.rmSync(path.join(folder, old), { force: true });
    }
  };
}

module.exports = { createStore };
