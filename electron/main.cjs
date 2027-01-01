const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, globalShortcut, net } = require('electron');
const path = require('path');
const os = require('os');
const { exec, fork } = require('child_process');
const { promisify } = require('util');
const { killProcesses, listProcesses, getAllPossibleRiotPaths, startRiot } = require('./riotTokens.cjs');
const { createRiotSession } = require('./riotSession.cjs');
const { createSessionStore } = require('./sessionStore.cjs');
const { createSessionRenewal } = require('./sessionRenewal.cjs');
const { createRiotLauncher } = require('./riotLaunch.cjs');
const { readRiotLogin, readRiotAccount, requestLeagueLaunch, isLeagueUpdating } = require('./riotLogin.cjs');
const { createLaunchLog } = require('./launchLog.cjs');
const { setupLolSettings } = require('./lolSettings/index.cjs');
const { createNotes } = require('./notes.cjs');
const { resolveDbKey } = require('./dbKey.cjs');
const { createBackend } = require('./backend.cjs');
const { holdSingleInstance } = require('./singleInstance.cjs');
const { autoUpdater } = require('electron-updater');

const execAsync = promisify(exec);

let backendPort = null;
let mainWindow;
let lolSettings;

const alone = holdSingleInstance(app, () => mainWindow);

// =====================================================
// PERFORMANCE FLAGS (Windows)
// =====================================================
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('force-gpu-mem-available-mb', '1024');
app.commandLine.appendSwitch('enable-accelerated-2d-canvas');
app.commandLine.appendSwitch('enable-native-gpu-memory-buffers');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

// Chemin Riot Windows
const RIOT_PATH = {
  client: 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe',
  config: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Riot Games', 'Riot Client', 'Config'),
  data: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Riot Games', 'Riot Client', 'Data')
};

function createWindow() {
  // Supprime le menu par défaut : ses accélérateurs (Ctrl+R = reload)
  // masqueraient le raccourci Ctrl+R "actualiser les élos" de l'app.
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hiddenInset',
    transparent: false,
    hasShadow: true,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      backgroundThrottling: false,
      spellcheck: false,
    },
    icon: path.join(__dirname, '../public/SavanaLogo.jpg'),
    backgroundColor: '#1d1e21',
    title: 'Savana',
    show: false,
    paintWhenInitiallyHidden: true,
    autoHideMenuBar: true,
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // === Durcissement navigation ===
  // Bloquer toute popup/nouvelle fenêtre ; ouvrir les liens externes dans le
  // navigateur de l'utilisateur plutôt que dans une BrowserWindow Electron.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      try { require('electron').shell.openExternal(url); } catch (e) { }
    }
    return { action: 'deny' };
  });

  // Empêcher la navigation du renderer vers une origine non locale
  // (une XSS ne pourra pas rediriger l'app vers un site arbitraire).
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url);
    if (!isLocal) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) {
        try { require('electron').shell.openExternal(url); } catch (e) { }
      }
    }
  });

  // Démarrer le serveur backend
  if (!process.env.SKIP_BACKEND_SERVER) {
    if (!backend.isRunning()) backend.start();
  }

  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

  if (isDev) {
    setTimeout(() => {
      mainWindow.loadURL('http://localhost:5173');
    }, 1000);
  } else {
    // Config Production : Unified Server Architecture
    // On n'utilise plus loadFile, on attend que le backend serve le frontend
    if (backendPort) {
      console.log('[Main] Loading URL directly (port ready):', `http://localhost:${backendPort}`);
      mainWindow.loadURL(`http://localhost:${backendPort}`);
    } else {
      console.log('[Main] Waiting for backend port to load URL...');
      // On peut afficher un écran de chargement basique si on veut, 
      // ou laisser l'écran de fond (backgroundColor)
    }

    // DEBUG: Ouvrir les devtools uniquement en dev
    if (isDev) {
      mainWindow.webContents.openDevTools();
    }
  }

  // Un rechargement du renderer perd le dialogue : on libère ses raccourcis globaux
  mainWindow.webContents.on('did-start-loading', () => setCopyShortcuts(false));

  mainWindow.on('closed', () => {
    mainWindow = null;
    setCopyShortcuts(false);
    backend.stop();
  });
}

function launchBackend(extraEnv) {
  const isDev = !app.isPackaged;
  // En Dev: server/server.js ; En Prod: resources/backend/server.mjs (bundlé)
  const serverPath = isDev
    ? path.join(__dirname, '../server/server.js')
    : path.join(process.resourcesPath, 'backend', 'server.mjs');
  console.log('[Backend] Script:', serverPath);

  const env = { ...process.env, ...extraEnv, ELECTRON_MODE: 'true', USER_DATA_PATH: app.getPath('userData') };
  const dbKey = resolveDbKey({ dir: app.getPath('userData'), safeStorage });
  if (dbKey) env.SAVANA_DB_KEY = dbKey;

  const child = fork(serverPath, [], {
    env,
    cwd: isDev ? path.join(__dirname, '..') : path.join(process.resourcesPath, 'backend'),
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'] // IPC : port ou erreur de démarrage
  });
  child.stdout.on('data', (data) => console.log('[Backend]', data.toString()));
  child.stderr.on('data', (data) => console.error('[Backend ERROR]', data.toString()));
  return child;
}

const backend = createBackend({
  launch: launchBackend,
  onPort: (port) => {
    backendPort = port;
    // L'interface est servie par le backend : elle se charge dès que le port est connu
    if (mainWindow && app.isPackaged) mainWindow.loadURL(`http://localhost:${port}`);
  },
  ask: async ({ title, message, buttons }) => {
    const { response } = await dialog.showMessageBox({
      type: 'error', title: 'Savana', message: title, detail: message, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true
    });
    return buttons[response];
  },
  quit: () => app.quit()
});

// =====================================================
// WINDOW CONTROLS
// =====================================================

ipcMain.handle('get-platform', () => 'win32');

ipcMain.handle('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('window-maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.handle('window-close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('write-clipboard', (event, text) => {
  const { clipboard } = require('electron');
  clipboard.writeText(text);
  return { success: true };
});

// Ctrl+U / Ctrl+P globaux : copient l'username / le mot de passe du dialogue
// d'identifiants même quand le focus est sur le Riot Client. Actifs seulement
// tant que ce dialogue est ouvert, pour ne pas confisquer ces touches ailleurs.
const COPY_SHORTCUTS = { 'CommandOrControl+U': 'username', 'CommandOrControl+P': 'password' };

function setCopyShortcuts(enabled) {
  for (const [accelerator, field] of Object.entries(COPY_SHORTCUTS)) {
    if (!enabled) {
      if (globalShortcut.isRegistered(accelerator)) globalShortcut.unregister(accelerator);
      continue;
    }
    if (globalShortcut.isRegistered(accelerator)) continue;
    const ok = globalShortcut.register(accelerator, () => {
      if (mainWindow) mainWindow.webContents.send('copy-shortcut', field);
    });
    if (!ok) console.warn(`[Shortcuts] ${accelerator} déjà pris par une autre application`);
  }
}

ipcMain.handle('set-copy-shortcuts', (event, enabled) => {
  setCopyShortcuts(!!enabled);
});

// =====================================================
// RIOT CLIENT INTEGRATION
// =====================================================

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Global abort flag — checked by long-running handlers
let abortFlag = false;

ipcMain.handle('abort-riot-operations', () => {
  abortFlag = true;
  launcher.cancel();
  return { success: true };
});

ipcMain.handle('reset-abort-flag', () => {
  abortFlag = false;
  return { success: true };
});

// Étape en cours dans la barre d'état, null : rien en cours
function sendLaunchStatus(message) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('launch-status', message ? { status: 'loading', message } : { status: 'idle' });
}

const checkRiotLogin = () => readRiotLogin(RIOT_PATH.config);

const writeLaunchLog = createLaunchLog(path.join(app.getPath('userData'), 'launch.log'));

const launcher = createRiotLauncher({
  listProcesses,
  killProcesses,
  startRiot,
  requestLaunch: () => requestLeagueLaunch(RIOT_PATH.config),
  isUpdating: () => isLeagueUpdating(RIOT_PATH.config),
  checkLogin: async () => (await checkRiotLogin()).state,
  report: sendLaunchStatus,
  log: (line) => {
    console.log(`[Launch] ${line}`);
    writeLaunchLog(line);
  }
});

const riotSession = createRiotSession({
  dataDirs: () => getAllPossibleRiotPaths().map(p => p.data),
  closeRiot: () => launcher.closeRiot(),
  startRiot: () => startRiot(),
  isRiotOpen: async () => (await countRiotClientUi()) > 0,
  isAborted: () => abortFlag,
  report: sendLaunchStatus
});

ipcMain.handle('check-riot-login', async () => {
  return await checkRiotLogin();
});

// Avec le Riot ID, pour savoir à qui appartient la session
ipcMain.handle('read-riot-account', () => readRiotAccount(RIOT_PATH.config));

ipcMain.handle('wait-riot-login', async (event, { timeout = 60000 } = {}) => {
  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    if (abortFlag) return { loggedIn: false };
    const result = await checkRiotLogin();
    if (result.loggedIn) return { loggedIn: true };
    await sleep(2000);
  }
  return { loggedIn: false };
});

// =====================================================
// SESSION MANAGEMENT
// =====================================================

const sessionStore = createSessionStore({ root: path.join(app.getPath('userData'), 'sessions'), vault: safeStorage });

const renewSession = createSessionRenewal({
  store: sessionStore,
  readRiotSession: () => riotSession.read(),
  connectedKey: () => lolSettings.connectedKey(),
  currentOperation: () => launcher.operation(),
  log: writeLaunchLog
});

ipcMain.handle('save-session', async (event, { filename }) => {
  try {
    if (!filename) throw new Error('Filename requis');
    console.log(`[Save] Saving session for: ${filename}`);

    // Sans compte connecté, le fichier de Riot ne contient pas de session utilisable
    const { state } = await checkRiotLogin();
    if (state !== 'in') throw new Error(state === 'out' ? 'Riot n\'est connecté à aucun compte' : 'Riot est fermé ou ne répond pas');

    const content = riotSession.read();
    if (!content) throw new Error('Fichier RiotGamesPrivateSettings.yaml non trouvé (Lancez Riot Client une fois)');

    sessionStore.write(filename, content);
    console.log(`[Save] Session saved: ${filename}`);
    return { success: true, message: 'Session sauvegardée' };
  } catch (error) {
    console.error('[Save] Error:', error.message);
    return { success: false, error: error.message };
  }
});

// Uniquement dans l'app installée : en dev, la base (et donc les clés) diffère
// alors que le dossier sessions est le même.
ipcMain.handle('migrate-sessions', (event, mappings) => {
  if (!app.isPackaged || !Array.isArray(mappings)) return { migrated: 0, skipped: 0 };
  return sessionStore.migrate(mappings);
});

ipcMain.handle('update-launch-status', (event, data) => {
  if (mainWindow) mainWindow.webContents.send('launch-status', data);
});

// Changement de compte : LoL est ouvert (`opened`), ou `reason` dit pourquoi il ne l'est pas
ipcMain.handle('load-session', async (event, { filename }) => {
  try {
    const session = sessionStore.read(filename);
    if (!session) throw new Error('Aucune session sauvegardée pour ce compte');
    const result = await launcher.switchAccount(() => {
      riotSession.write(session.content);
    });
    // Seul un refus de Riot marque la session, et pas sans Internet, où il ne peut pas la valider
    try {
      if (result.opened) sessionStore.clearRefusal(filename);
      else if (result.reason === 'session-refused' && net.isOnline()) sessionStore.markRefused(filename, session.savedAt);
    } catch (error) {
      console.error('[Load] Refus non noté:', error.message);
    }
    console.log(`[Load] ${result.opened ? 'LoL ouvert' : `LoL non ouvert : ${result.reason}`}`);
    return { success: true, ...result };
  } catch (error) {
    console.error('[Load] Error:', error.message);
    return { success: false, error: error.message };
  }
});

// Une fois LoL ouvert : garde les jetons que Riot vient de remplacer (sessionRenewal.cjs)
ipcMain.handle('renew-session', async (event, { filename }) => ({ renewed: await renewSession(filename) }));

// Ouvre LoL sur le compte déjà connecté à Riot (après une connexion à la main)
ipcMain.handle('open-league', async () => {
  try {
    const result = await launcher.openLeague();
    console.log(`[Open] ${result.opened ? 'LoL ouvert' : `LoL non ouvert : ${result.reason}`}`);
    return { success: true, ...result };
  } catch (error) {
    console.error('[Open] Error:', error.message);
    return { success: false, error: error.message };
  }
});

async function countRiotClientUi() {
  try {
    const { stdout } = await execAsync('tasklist /FI "IMAGENAME eq Riot Client.exe" /NH');
    const count = (stdout.match(/Riot Client/gi) || []).length;
    if (count > 0) return count;
    // Fallback: check old process name
    const { stdout: stdout2 } = await execAsync('tasklist /FI "IMAGENAME eq RiotClientUxRender.exe" /NH');
    return (stdout2.match(/RiotClientUxRender/gi) || []).length;
  } catch {
    return 0;
  }
}

// Riot sans LoL, avec la session d'un compte : seulement pour « Refaire toutes les sessions »
ipcMain.handle('load-session-riot-only', async (event, { filename, timeout = 30000, label = '' }) => {
  try {
    let content = null;
    try {
      content = sessionStore.read(filename)?.content;
    } catch (e) {
      console.error('[RiotOnly] Session illisible:', e.message);
    }
    if (!content) return { success: false, error: 'no-session' };
    const opened = await riotSession.openWith(content, { timeout, label });
    return opened ? { success: true, ...opened } : { success: false, error: 'aborted' };
  } catch (error) {
    console.error('[RiotOnly] Error:', error.message);
    return { success: false, error: error.message };
  }
});

// Riot sans compte, pour s'y connecter à la main (l'étape n'est pas affichée : une fenêtre suit)
ipcMain.handle('launch-riot-only', async () => {
  try {
    await riotSession.signOut();
    return { success: true };
  } catch (error) {
    console.error('[LaunchClean] Error:', error.message);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('delete-session', async (event, { filename }) => {
  try {
    if (!filename) throw new Error('Filename requis');
    sessionStore.remove(filename);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-saved-sessions', () => {
  try {
    return sessionStore.list();
  } catch {
    return [];
  }
});

ipcMain.handle('reset-riot-client', async () => {
  try {
    await riotSession.signOut();
    return { success: true };
  } catch (error) {
    console.error('[SignOut] Error:', error.message);
    return { success: false, error: error.message };
  }
});

// Session de départ de « Refaire toutes les sessions » : mise de côté, puis remise à la fin
ipcMain.handle('backup-riot-session', () => {
  try {
    const content = riotSession.read();
    if (!content) throw new Error('fichier de session de Riot introuvable');
    sessionStore.write('_backup', content);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('restore-riot-session', async () => {
  try {
    const backup = sessionStore.read('_backup');
    if (!backup) throw new Error('copie introuvable');
    await riotSession.putBack(backup.content);
    sessionStore.remove('_backup');
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

app.whenReady().then(() => {
  if (!alone) return;
  sessionStore.sealLegacy();
  lolSettings = setupLolSettings({
    ipcMain,
    userDataDir: app.getPath('userData'),
    send: (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
    }
  });
  const notes = createNotes(path.join(app.getPath('userData'), 'notes.json'));
  ipcMain.handle('notes:get-all', () => notes.getAll());
  ipcMain.handle('notes:set', (event, key, text) => notes.set(key, text));
  createWindow();
  lolSettings.start();

  if (app.isPackaged) {
    autoUpdater.on('update-available', (info) => {
      if (mainWindow) mainWindow.webContents.send('update-status', { status: 'downloading', version: info?.version });
    });
    autoUpdater.on('download-progress', (p) => {
      if (mainWindow) mainWindow.webContents.send('update-status', { status: 'downloading', percent: Math.round(p?.percent || 0) });
    });
    autoUpdater.on('update-downloaded', (info) => {
      if (mainWindow) mainWindow.webContents.send('update-status', { status: 'ready', version: info?.version });
    });
    autoUpdater.on('error', (err) => {
      console.log('[AutoUpdater] Error:', err.message);
      if (mainWindow) mainWindow.webContents.send('update-status', { status: 'error' });
    });
    autoUpdater.checkForUpdatesAndNotify().catch(err => {
      console.log('[AutoUpdater] Pas de mise à jour disponible:', err.message);
    });
    // Re-check toutes les 4h tant que l'app tourne
    setInterval(() => {
      autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    }, 4 * 60 * 60 * 1000);
  }
});

// Installe la mise à jour téléchargée (quitte et relance l'app)
ipcMain.handle('install-update', () => {
  autoUpdater.quitAndInstall();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('before-quit', () => {
  lolSettings?.stop();
  backend.stop();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

ipcMain.handle('get-api-config', () => {
  if (!backendPort) return null;
  return { port: backendPort, baseUrl: `http://localhost:${backendPort}/api` };
});
