// Session active de Riot (son fichier YAML) : la remplacer, l'effacer, la remettre.
// Sans Electron ni Windows : processus, dossiers et horloge viennent de main.cjs.
// Chaque opération lève une erreur si elle n'a pas abouti : jamais de succès supposé.

const fs = require('fs');
const path = require('path');

const SESSION_FILE = 'RiotGamesPrivateSettings.yaml';

/**
 * @param {object} deps
 * @param {() => string[]} deps.dataDirs dossiers Data de Riot, existants ou non
 * @param {() => Promise<void>} deps.closeRiot lève une erreur si Riot ne se ferme pas
 * @param {() => Promise<void>} deps.startRiot lève une erreur si Riot ne se lance pas
 * @param {() => Promise<boolean>} deps.isRiotOpen sa fenêtre est là
 * @param {() => boolean} deps.isAborted l'utilisateur a tout arrêté
 * @param {(message: string|null) => void} deps.report étape en cours, null quand c'est fini
 */
function createRiotSession({
  dataDirs, closeRiot, startRiot, isRiotOpen, isAborted, report,
  now = Date.now, sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
}) {
  const write = (content) => {
    const dirs = dataDirs().filter(dir => fs.existsSync(dir));
    if (!dirs.length) throw new Error('Dossier Data Riot introuvable');
    for (const dir of dirs) fs.writeFileSync(path.join(dir, SESSION_FILE), content);
  };

  const read = () => {
    const file = dataDirs().map(dir => path.join(dir, SESSION_FILE)).find(f => fs.existsSync(f));
    return file ? fs.readFileSync(file) : null;
  };

  const erase = () => {
    for (const dir of dataDirs()) {
      try {
        fs.rmSync(path.join(dir, SESSION_FILE), { force: true });
      } catch (err) {
        throw new Error(`la session de Riot n'a pas pu être effacée (${err.code || err.message})`);
      }
    }
  };

  /** Efface l'étape affichée, que l'opération réussisse, échoue ou soit arrêtée. */
  const withSteps = async (run) => {
    try {
      return await run();
    } finally {
      report(null);
    }
  };

  return {
    read,
    write,

    /** Rouvre Riot sans compte. */
    signOut: () => withSteps(async () => {
      report('Fermeture de Riot...');
      await closeRiot();
      await sleep(1500);
      erase();
      report('Ouverture de Riot...');
      await startRiot();
    }),

    /** Ouvre Riot, sans LoL, avec cette session. Rend false si l'utilisateur a arrêté, sinon { clientStarted }. */
    openWith: (content, { timeout, label = '' }) => withSteps(async () => {
      const step = (message) => report(label ? `${label} : ${message}` : message);
      step('Fermeture de Riot...');
      await closeRiot();
      await sleep(500);
      write(content);
      step('Ouverture de Riot...');
      await startRiot();

      const start = now();
      while (now() - start < timeout) {
        if (isAborted()) return false;
        if (await isRiotOpen()) return { clientStarted: true };
        step(`Attente de Riot... ${Math.floor((now() - start) / 1000)} s sur ${Math.floor(timeout / 1000)}`);
        await sleep(1000);
      }
      return { clientStarted: false };
    }),

    /** Remet cette session et rouvre Riot. */
    async putBack(content) {
      await closeRiot();
      await sleep(1500);
      write(content);
      await startRiot();
    }
  };
}

module.exports = { createRiotSession, SESSION_FILE };
