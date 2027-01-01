/**
 * Une seule Savana installée à la fois : chacune garde la base entière en mémoire,
 * et la dernière qui écrit effacerait les changements de l'autre.
 * La version de développement a sa propre base : elle peut tourner à côté.
 * @returns {boolean} false si Savana est déjà ouverte (celle-ci se ferme)
 */
function holdSingleInstance(app, getWindow) {
  if (!app.isPackaged) return true;
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on('second-instance', () => {
    const win = getWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  return true;
}

module.exports = { holdSingleInstance };
