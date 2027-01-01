// Branche les réglages LoL sur Electron (IPC + dossier de données).

const path = require('path');
const { createStore } = require('./store.cjs');
const { LolSettings } = require('./engine.cjs');

/**
 * @param {object} deps
 * @param {Electron.IpcMain} deps.ipcMain
 * @param {string} deps.userDataDir
 * @param {(channel: string, payload: object) => void} deps.send  vers la fenêtre
 */
function setupLolSettings({ ipcMain, userDataDir, send }) {
  const engine = new LolSettings({
    store: createStore(path.join(userDataDir, 'lol-settings')),
    log: message => console.log('[LolSettings]', message)
  });
  engine.on('change', state => send('lol-settings:state', state));

  const handle = (name, action) => ipcMain.handle(`lol-settings:${name}`, async (_event, ...args) => {
    try {
      const result = await action(...args);
      return { success: true, result, state: engine.getState() };
    } catch (err) {
      return { success: false, error: err.message, state: engine.getState() };
    }
  });
  handle('get-state', () => {});
  handle('set-accounts', accounts => engine.setAccounts(accounts));
  handle('history', key => engine.history(key));
  handle('save', () => engine.save());
  handle('use-version', savedAt => engine.useVersion(savedAt));
  handle('apply', () => engine.apply());
  handle('page', () => engine.page());
  handle('edit', (id, change) => engine.edit(id, change));
  handle('undo', id => engine.undo(id));
  handle('set-automatic', on => engine.setAutomatic(on));
  handle('set-excluded', (key, excluded) => engine.setExcluded(key, excluded));
  handle('put-back', (key, id) => engine.putBack(key, id));

  return engine;
}

module.exports = { setupLolSettings };
