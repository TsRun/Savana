// Fichiers des réglages LoL, dans {userData}/lol-settings :
//   state.json                       par compte Savana : PUUID du client LoL, exclu de l'automatique,
//                                    refus de LoL ; et les « Mes réglages » appliqués automatiquement
//   mine/<id>.json                   « Mes réglages » d'une base Savana, leurs versions précédentes et
//                                    les modifications pas encore appliquées
//   backups/<puuid>/original.json    réglages d'avant la toute première écriture, jamais réécrit
//   backups/<puuid>/<date>.json      réglages d'avant les écritures suivantes, les 20 dernières demandées
//                                    et les 20 dernières automatiques
// Les sauvegardes sont rangées par PUUID du client LoL : supprimer puis rajouter
// un compte dans Savana ne fait pas perdre son historique.
// Le dossier est commun à la version de dev, à la version installée et à tous les
// utilisateurs Savana. Leurs clés de compte diffèrent : c'est par elles qu'une base
// reconnaît ses réglages.
// La première version (synchro automatique) rangeait les réglages du compte modèle dans
// profiles/<clé>.json et sa clé dans state.json (modelKeys) : legacyProfile les relit.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEPT_BACKUPS = 20;
const KEPT_VERSIONS = 20;
const BACKUP_ID = /^(original|\d{4}-[\dTZ-]+)$/;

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

/** Contenu d'un fichier JSON, null s'il est absent ou abîmé. Lève une erreur s'il est verrouillé. */
function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const jsonNames = (folder) => {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
};

function createStore(dir) {
  const stateFile = path.join(dir, 'state.json');
  const mineDir = path.join(dir, 'mine');

  const backupDir = (puuid) => {
    if (!/^[\w-]{8,128}$/.test(puuid)) throw new Error('PUUID inattendu');
    return path.join(dir, 'backups', puuid);
  };
  const backupFile = (puuid, id) => {
    if (!BACKUP_ID.test(id)) throw new Error('Sauvegarde inconnue');
    return path.join(backupDir(puuid), `${id}.json`);
  };
  const datedBackups = (puuid) => jsonNames(backupDir(puuid)).filter(id => id !== 'original' && BACKUP_ID.test(id)).sort();

  const loadState = () => {
    const state = readJson(stateFile);
    // Abîmé : gardé de côté, les liens se refont à la prochaine connexion
    if (!state && fs.existsSync(stateFile)) fs.renameSync(stateFile, path.join(dir, 'state.corrupt.json'));
    return { ...state, accounts: state?.accounts || {} };
  };

  return {
    /** { clé de compte: PUUID du client LoL } */
    loadLinks() {
      return Object.fromEntries(Object.entries(loadState().accounts).map(([key, account]) => [key, account?.puuid]));
    },
    /** Retient quelque chose sur un compte. Repart du fichier : un autre Savana ouvert a pu le changer. */
    saveAccount(key, values) {
      const state = loadState();
      state.accounts[key] = { ...state.accounts[key], ...values };
      writeAtomic(stateFile, state);
    },
    /** { accounts: { clé: { puuid, excluded, refused } }, automatic: { id de mine: true } } */
    loadChoices() {
      const { accounts, automatic } = loadState();
      return { accounts, automatic: automatic || {} };
    },
    saveAutomatic(mineId, on) {
      const state = loadState();
      state.automatic = { ...state.automatic, [mineId]: on };
      writeAtomic(stateFile, state);
    },

    /**
     * « Mes réglages » de la base qui possède l'un de ces comptes, ou null :
     * { id, keys, current: { savedAt, riotId, settings }, previous: [mêmes objets, du plus récent au plus ancien],
     *   edits: { réglage: valeur avant modification }, series: { from, at } | null }
     * Les deux derniers champs manquent dans les fichiers des versions d'avant la page.
     */
    findMine(keys) {
      const owned = jsonNames(mineDir)
        .map(id => ({ ...readJson(path.join(mineDir, `${id}.json`)), id }))
        .filter(mine => mine.current?.settings && mine.keys?.some(k => keys.includes(k)));
      return owned.sort((a, b) => b.current.savedAt.localeCompare(a.current.savedAt))[0] || null;
    },
    saveMine({ id = crypto.randomBytes(8).toString('hex'), keys, current, previous, edits = {}, series = null }) {
      // Une version de plus pendant une série : annuler toute la série doit rendre la liste d'avant
      const kept = previous.slice(0, KEPT_VERSIONS + (series ? 1 : 0));
      writeAtomic(path.join(mineDir, `${id}.json`), { keys, current, previous: kept, edits, series });
    },
    /** Réglages du compte modèle choisi avec la première version, si c'est un de ces comptes. */
    legacyProfile(keys) {
      const key = (loadState().modelKeys || []).find(k => keys.includes(k));
      const profile = key && /^[\w-]+$/.test(key) && readJson(path.join(dir, 'profiles', `${key}.json`));
      return profile?.settings ? { key, savedAt: profile.savedAt, settings: profile.settings } : null;
    },

    /**
     * Garde les réglages d'un compte juste avant une écriture.
     * @param {{ action: string, patch: object, settings: object }} backup  patch = ce qui va être écrit
     */
    saveBackup(puuid, backup) {
      const savedAt = new Date().toISOString();
      const isFirst = !fs.existsSync(backupFile(puuid, 'original'));
      const id = isFirst ? 'original' : savedAt.replace(/[:.]/g, '-');
      writeAtomic(backupFile(puuid, id), { savedAt, ...backup });
      // Comptées à part : l'automatique ne doit pas chasser les sauvegardes demandées
      const isAuto = backup.action === 'auto';
      const alike = datedBackups(puuid).filter(old => (readJson(backupFile(puuid, old))?.action === 'auto') === isAuto);
      for (const old of alike.slice(0, -KEPT_BACKUPS)) fs.rmSync(backupFile(puuid, old), { force: true });
    },
    loadBackup: (puuid, id) => readJson(backupFile(puuid, id)),
    /** Du plus récent au plus ancien, l'original en dernier. Les fichiers abîmés sont ignorés. */
    listBackups(puuid) {
      return ['original', ...datedBackups(puuid)]
        .map(id => ({ ...this.loadBackup(puuid, id), id }))
        .filter(b => b.settings)
        .reverse();
    }
  };
}

module.exports = { createStore };
