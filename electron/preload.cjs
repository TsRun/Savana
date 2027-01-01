const { contextBridge, ipcRenderer, clipboard } = require('electron');

// Expose les API Electron au renderer de manière sécurisée
contextBridge.exposeInMainWorld('electronAPI', {
  // === Utils ===
  writeToClipboard: (text) => ipcRenderer.invoke('write-clipboard', text),
  getApiConfig: () => ipcRenderer.invoke('get-api-config'),

  // === Events ===
  onLaunchStatus: (callback) => ipcRenderer.on('launch-status', (event, ...args) => callback(...args)),

  // === Raccourcis globaux de copie (Ctrl+U / Ctrl+P hors focus) ===
  setCopyShortcuts: (enabled) => ipcRenderer.invoke('set-copy-shortcuts', enabled),
  onCopyShortcut: (callback) => {
    const listener = (event, field) => callback(field);
    ipcRenderer.on('copy-shortcut', listener);
    return () => ipcRenderer.removeListener('copy-shortcut', listener);
  },

  // === Auto-update ===
  onUpdateStatus: (callback) => ipcRenderer.on('update-status', (event, data) => callback(data)),
  installUpdate: () => ipcRenderer.invoke('install-update'),

  // === Window Controls ===
  minimizeWindow: () => ipcRenderer.invoke('window-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window-maximize'),
  closeWindow: () => ipcRenderer.invoke('window-close'),

  // === Session Management ===
  // Sauvegarder la session actuelle pour le smurf
  saveSession: (filename) => {
    return ipcRenderer.invoke('save-session', { filename });
  },

  // Changer de compte : rend { success, opened, reason } quand LoL est ouvert, ou ne le sera pas
  loadSession: (filename) => {
    return ipcRenderer.invoke('load-session', { filename });
  },

  // Ouvrir LoL sur le compte déjà connecté à Riot, même réponse
  openLeague: () => ipcRenderer.invoke('open-league'),

  // Garder les jetons que Riot remplace une fois LoL ouvert : rend { renewed } après une minute au plus
  renewSession: (filename) => ipcRenderer.invoke('renew-session', { filename }),

  // Mettre à jour le statut de l'overlay depuis le renderer
  updateLaunchStatus: (data) => ipcRenderer.invoke('update-launch-status', data),

  // Lister les sessions sauvegardées : [{ name, savedAt, refused }]
  getSavedSessions: () => {
    return ipcRenderer.invoke('get-saved-sessions');
  },

  // Renommer les anciens dossiers de session (nommés d'après le pseudo) vers la clé du compte
  migrateSessions: (mappings) => {
    return ipcRenderer.invoke('migrate-sessions', mappings);
  },

  // Supprimer la session sauvegardée d'un compte
  deleteSession: (filename) => {
    return ipcRenderer.invoke('delete-session', { filename });
  },

  // Load session but only launch Riot Client (not League) — for save-all flow
  loadSessionRiotOnly: (filename, options = {}) => {
    return ipcRenderer.invoke('load-session-riot-only', { filename, ...options });
  },

  // Launch Riot Client with clean session (for manual login)
  launchRiotOnly: () => {
    return ipcRenderer.invoke('launch-riot-only');
  },

  // Check if Riot Client is logged in (via lockfile + local API)
  checkRiotLogin: () => {
    return ipcRenderer.invoke('check-riot-login');
  },

  // Compte connecté à Riot : { state, loggedIn, puuid, riotId }
  readRiotAccount: () => ipcRenderer.invoke('read-riot-account'),

  // Poll until Riot Client is logged in (or timeout)
  waitRiotLogin: (options = {}) => {
    return ipcRenderer.invoke('wait-riot-login', options);
  },

  // Abort all long-running Riot operations (loops exit immediately)
  abortRiotOperations: () => {
    return ipcRenderer.invoke('abort-riot-operations');
  },

  // Reset the abort flag (call before starting a new flow)
  resetAbortFlag: () => {
    return ipcRenderer.invoke('reset-abort-flag');
  },

  // Backup current Riot session YAML
  backupRiotSession: () => {
    return ipcRenderer.invoke('backup-riot-session');
  },

  // Restore backed up session and relaunch Riot Client
  restoreRiotSession: () => {
    return ipcRenderer.invoke('restore-riot-session');
  },

  // Réinitialiser Riot Client (Kill + Delete session)
  resetRiotClient: () => {
    return ipcRenderer.invoke('reset-riot-client');
  },

  // Réglages LoL enregistrés, modifiés, appliqués et remis (electron/lolSettings)
  lolSettings: {
    getState: () => ipcRenderer.invoke('lol-settings:get-state'),
    setAccounts: (accounts) => ipcRenderer.invoke('lol-settings:set-accounts', accounts),
    history: (key) => ipcRenderer.invoke('lol-settings:history', key),
    save: () => ipcRenderer.invoke('lol-settings:save'),
    useVersion: (savedAt) => ipcRenderer.invoke('lol-settings:use-version', savedAt),
    apply: () => ipcRenderer.invoke('lol-settings:apply'),
    page: () => ipcRenderer.invoke('lol-settings:page'),
    edit: (id, change) => ipcRenderer.invoke('lol-settings:edit', id, change),
    undo: (id) => ipcRenderer.invoke('lol-settings:undo', id),
    setAutomatic: (on) => ipcRenderer.invoke('lol-settings:set-automatic', on),
    setExcluded: (key, excluded) => ipcRenderer.invoke('lol-settings:set-excluded', key, excluded),
    putBack: (key, id) => ipcRenderer.invoke('lol-settings:put-back', key, id),
    onState: (callback) => ipcRenderer.on('lol-settings:state', (_event, state) => callback(state))
  },

  // Notes des comptes, par clé de compte (electron/notes.cjs)
  notes: {
    getAll: () => ipcRenderer.invoke('notes:get-all'),
    set: (key, text) => ipcRenderer.invoke('notes:set', key, text)
  },

  // Vérifier si on est dans Electron
  isElectron: true,

  // Obtenir l'OS
  platform: process.platform
});

