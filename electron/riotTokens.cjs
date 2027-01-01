const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec, spawn } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

/**
 * Trouve le chemin Riot Client sur Windows
 */
function getAllPossibleRiotPaths() {
  const appData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const basePath = path.join(appData, 'Riot Games', 'Riot Client');

  return [{
    config: path.join(basePath, 'Config'),
    data: path.join(basePath, 'Data'),
    localState: path.join(basePath, 'Local State')
  }];
}

/**
 * Demande la fermeture de tous les processus Riot et LoL. Ne vérifie rien : voir riotLaunch.cjs.
 */
async function killProcesses() {
  const cmd = 'taskkill /F /IM RiotClientServices.exe /IM "Riot Client.exe" /IM LeagueClient.exe /IM "League of Legends.exe" /IM LeagueClientUx.exe /IM LeagueCrashHandler.exe /IM LeagueClientUxRender.exe /IM RiotClientUx.exe /IM RiotClientUxRender.exe /IM RiotClientCrashHandler.exe /T 2>nul';
  // En erreur dès qu'un seul de ces processus est absent, donc presque toujours
  await execPromise(cmd, { timeout: 10000, windowsHide: true }).catch(() => {});
}

/** Lignes de `tasklist /FO CSV /NH` : "nom","pid","session",... */
function parseTasklist(stdout) {
  return [...stdout.matchAll(/^"([^"]+)","(\d+)"/gm)].map(([, name, pid]) => ({ name, pid: Number(pid) }));
}

async function listProcesses() {
  const { stdout } = await execPromise('tasklist /FO CSV /NH', { timeout: 10000, windowsHide: true });
  const processes = parseTasklist(stdout);
  if (!processes.length) throw new Error('liste des processus vide');
  return processes;
}

/**
 * Trouve l'exécutable Riot Client
 */
function getRiotClientExecutable() {
  const possiblePaths = [];

  // Chemin réel déclaré par l'installeur Riot (gère les installs hors C:/D:)
  try {
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    const installs = JSON.parse(fs.readFileSync(path.join(programData, 'Riot Games', 'RiotClientInstalls.json'), 'utf8'));
    for (const p of [installs.rc_live, installs.rc_default]) {
      if (p) possiblePaths.push(path.normalize(p));
    }
  } catch (e) { /* fichier absent : on retombe sur les chemins par défaut */ }

  possiblePaths.push(
    'C:\\Riot Games\\Riot Client\\RiotClientServices.exe',
    'D:\\Riot Games\\Riot Client\\RiotClientServices.exe'
  );

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

/**
 * Lance le client Riot, ou transmet la commande à celui qui tourne déjà.
 * Détaché et sans sortie redirigée : Riot survit à Savana et n'attend jamais qu'on lise ce qu'il écrit.
 * @param {{ league?: boolean }} options league : lui demander d'ouvrir LoL
 */
function startRiot({ league = false } = {}) {
  const clientPath = getRiotClientExecutable();
  if (!clientPath) return Promise.reject(new Error('Riot Client introuvable'));
  const args = league ? ['--launch-product=league_of_legends', '--launch-patchline=live'] : [];
  console.log(`[Launch] ${clientPath} ${args.join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(clientPath, args, { detached: true, stdio: 'ignore' });
    child.once('error', (err) => reject(new Error(`Riot ne se lance pas (${err.code || err.message})`)));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

module.exports = { killProcesses, listProcesses, parseTasklist, getAllPossibleRiotPaths, startRiot };
