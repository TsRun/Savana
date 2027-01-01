const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { holdSingleInstance } = require('../../electron/singleInstance.cjs');

const fakeApp = ({ isPackaged = true, free = true } = {}) => Object.assign(new EventEmitter(), {
  isPackaged, quits: 0, locks: 0,
  requestSingleInstanceLock() { this.locks++; return free; },
  quit() { this.quits++; }
});

test('Savana déjà ouverte : la seconde se ferme sans démarrer', () => {
  const app = fakeApp({ free: false });
  assert.equal(holdSingleInstance(app, () => null), false);
  assert.equal(app.quits, 1);
});

test('un second lancement ramène la fenêtre existante au premier plan', () => {
  const app = fakeApp();
  const calls = [];
  const win = { isMinimized: () => true, restore: () => calls.push('restore'), show: () => calls.push('show'), focus: () => calls.push('focus') };
  assert.equal(holdSingleInstance(app, () => win), true);
  app.emit('second-instance');
  assert.deepEqual(calls, ['restore', 'show', 'focus']);
});

test('un second lancement avant la création de la fenêtre ne casse rien', () => {
  const app = fakeApp();
  holdSingleInstance(app, () => undefined);
  app.emit('second-instance');
});

test('la version de développement tourne à côté de la version installée', () => {
  const app = fakeApp({ isPackaged: false, free: false });
  assert.equal(holdSingleInstance(app, () => null), true);
  assert.equal(app.locks, 0);
});
