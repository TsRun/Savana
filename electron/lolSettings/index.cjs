// Branche la synchronisation des réglages LoL sur Electron (IPC + dossier de données).

const path = require('path');
const { createStore } = require('./store.cjs');
const { SettingsSync } = require('./engine.cjs');

/**
 * @param {object} deps
 * @param {Electron.IpcMain} deps.ipcMain
 * @param {string} deps.userDataDir
 * @param {(channel: string, payload: object) => void} deps.send  vers la fenêtre
 */
function setupLolSettings({ ipcMain, userDataDir, send }) {
  const sync = new SettingsSync({
    store: createStore(path.join(userDataDir, 'lol-settings')),
    log: message => console.log('[LolSettings]', message)
  });
  sync.on('change', state => send('lol-settings:state', state));
  sync.on('notice', notice => send('lol-settings:notice', notice));

  const handle = (name, action) => ipcMain.handle(`lol-settings:${name}`, (_event, ...args) => {
    try {
      action(...args);
      return { success: true, state: sync.getState() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });
  handle('get-state', () => {});
  handle('set-accounts', accounts => sync.setAccounts(accounts));
  handle('set-model', key => sync.setModel(key));
  handle('set-excluded', (key, excluded) => sync.setExcluded(key, excluded));
  handle('restore', key => sync.requestRestore(key));
  handle('forget', key => sync.forgetAccount(key));

  return sync;
}

module.exports = { setupLolSettings };
