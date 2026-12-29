// Notes des comptes : un fichier local { clé du compte: texte }, hors de la base.
// Le fichier est relu avant chaque écriture : la version installée et la version de dev
// le partagent et peuvent tourner en même temps.

const fs = require('fs');

/** @param {string} file chemin du fichier JSON */
function createNotes(file) {
  const getAll = () => {
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };

  /** Enregistre une note (texte vide : la supprime) et rend toutes les notes. */
  const set = (key, text) => {
    if (!key || typeof key !== 'string') throw new Error('Compte inconnu');
    const notes = getAll();
    if (text?.trim()) notes[key] = text.trim();
    else delete notes[key];
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(notes, null, 2));
    fs.renameSync(tmp, file);
    return notes;
  };

  return { getAll, set };
}

module.exports = { createNotes };
