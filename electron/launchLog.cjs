// Journal des changements de compte, pour comprendre après coup un LoL qui ne s'ouvre pas.
// Il reste sur la machine. Les lignes viennent de riotLaunch.cjs : étapes, codes HTTP et noms
// des processus de Riot et de LoL, jamais un compte, un chemin ni le contenu du lockfile.

const fs = require('fs');

const MAX_BYTES = 100 * 1024;

/** @param {string} file chemin du journal */
function createLaunchLog(file, { maxBytes = MAX_BYTES, now = Date.now } = {}) {
  const localTime = () => {
    const time = now();
    return new Date(time - new Date(time).getTimezoneOffset() * 60000).toISOString().slice(0, 23).replace('T', ' ');
  };

  /** Ajoute une ligne datée. Un journal impossible à écrire ne gêne jamais l'ouverture de LoL. */
  return (line) => {
    try {
      fs.appendFileSync(file, `${localTime()} ${line}\n`);
      if (fs.statSync(file).size <= maxBytes) return;
      const kept = fs.readFileSync(file).subarray(-Math.floor(maxBytes / 2)).toString('utf8');
      fs.writeFileSync(file, kept.slice(kept.indexOf('\n') + 1));
    } catch { /* disque plein, fichier verrouillé */ }
  };
}

module.exports = { createLaunchLog };
