import fs from 'fs';

// Fichier de la base et sa copie `.bak` : ne jamais prendre une base vide ou abîmée pour une base neuve.

export const backupPath = (dbPath) => dbPath + '.bak';

/** Écrit sur le disque, en forçant Windows à vraiment écrire avant de rendre la main. */
export function writeFlushed(file, content) {
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Ouvre un fichier de base. Lève une erreur s'il est vide, abîmé, ou n'est pas une base de Savana. */
function open(SQL, content) {
  if (content.length === 0) throw new Error('le fichier est vide');
  let db;
  try {
    db = new SQL.Database(content);
    if (db.exec('PRAGMA quick_check')[0].values[0][0] !== 'ok') throw new Error('contrôle refusé');
    return { db, accounts: db.exec('SELECT COUNT(*) FROM smurfs')[0].values[0][0] };
  } catch {
    db?.close();
    throw new Error('le fichier est abîmé');
  }
}

/** Copie de secours utilisable, ou null : { accounts, savedAt }. */
function describeBackup(SQL, dbPath) {
  try {
    const { db, accounts } = open(SQL, fs.readFileSync(backupPath(dbPath)));
    db.close();
    return { accounts, savedAt: fs.statSync(backupPath(dbPath)).mtime };
  } catch {
    return null;
  }
}

/** Garde le contenu de la base, avec sa date. Une base sans compte ne remplace jamais la copie. */
function keepBackup(dbPath, content, accounts) {
  if (accounts === 0) return;
  try {
    const { atime, mtime } = fs.statSync(dbPath);
    const tmp = backupPath(dbPath) + '.tmp';
    writeFlushed(tmp, content);
    fs.utimesSync(tmp, atime, mtime);
    fs.renameSync(tmp, backupPath(dbPath));
  } catch (err) {
    console.warn('[DB] Copie de secours impossible:', err.message);
  }
}

function unreadable(SQL, dbPath, reason) {
  const backup = describeBackup(SQL, dbPath);
  const lines = [`Savana ne peut pas lire tes comptes : ${reason}.`, 'Rien n\'a été modifié.'];
  if (backup) {
    const date = backup.savedAt.toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
    lines.push(`Une copie du ${date} est disponible (comptes : ${backup.accounts}). Ce que tu as changé depuis sera à refaire.`);
  } else {
    lines.push(`Aucune copie n'est disponible. Pour repartir sans comptes, déplace ce fichier ailleurs, puis relance Savana :\n${dbPath}`);
  }
  return Object.assign(new Error(lines.join('\n\n')), { code: 'DB_UNREADABLE', canRestore: !!backup });
}

/** Met le fichier illisible de côté, sans l'effacer, et remet la copie à sa place. */
function putBackupInPlace(dbPath) {
  const tmp = dbPath + '.tmp';
  writeFlushed(tmp, fs.readFileSync(backupPath(dbPath)));
  if (fs.existsSync(dbPath)) {
    fs.renameSync(dbPath, `${dbPath}.illisible-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  }
  fs.renameSync(tmp, dbPath);
}

/**
 * Ouvre la base, ou en crée une à la première utilisation, puis met la copie de secours à jour.
 * `restore` : l'utilisateur a accepté de reprendre la copie si la base est illisible.
 * @throws erreur `DB_UNREADABLE` (`canRestore`), sans avoir rien écrit
 */
export function openDatabase(SQL, dbPath, { restore = false } = {}) {
  const missing = !fs.existsSync(dbPath);
  if (missing && !fs.existsSync(backupPath(dbPath))) return new SQL.Database();

  // Fichier présent mais retenu par un autre programme : pas une base abîmée, l'erreur sort telle quelle
  const content = missing ? null : fs.readFileSync(dbPath);
  try {
    if (missing) throw new Error('le fichier a disparu');
    const { db, accounts } = open(SQL, content);
    keepBackup(dbPath, content, accounts);
    return db;
  } catch (err) {
    const error = unreadable(SQL, dbPath, err.message);
    if (!restore || !error.canRestore) throw error;
    putBackupInPlace(dbPath);
    console.warn('[DB] Copie de secours remise en place');
    return open(SQL, fs.readFileSync(dbPath)).db;
  }
}
