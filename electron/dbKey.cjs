// La clé qui chiffre les identifiants en base, scellée par le coffre Windows (safeStorage, DPAPI).
// Sans dépendance à Electron : main.cjs donne `safeStorage` et le dossier de données.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const isKey = (hex) => /^[0-9a-f]{64}$/i.test(hex || '');

const lockedMessage = (sealedPath) =>
  'Windows n\'arrive pas à ouvrir la clé qui protège tes identifiants. Rien n\'a été effacé ni changé.\n\n'
  + 'Réessaie, ou redémarre le PC.\n\n'
  + 'Si Windows a été réinstallé ou si ton profil a changé, cette clé ne s\'ouvrira plus : '
  + `déplace le fichier ${sealedPath} ailleurs, relance Savana, puis saisis à nouveau tes identifiants. Tes comptes et leurs rangs sont gardés.`;

/**
 * Rend la clé (hexadécimal), ou null si le coffre ne marche pas et n'a jamais servi :
 * le serveur garde alors sa clé dans `.savana_key`.
 * Une clé scellée qui ne s'ouvre pas est une erreur, jamais une raison d'en créer une autre.
 */
function resolveDbKey({ dir, safeStorage }) {
  const plainPath = path.join(dir, '.savana_key');
  const sealedPath = path.join(dir, '.savana_key.sealed');
  const plain = fs.existsSync(plainPath) ? fs.readFileSync(plainPath, 'utf8').trim() : null;

  if (fs.existsSync(sealedPath)) {
    let sealed;
    try {
      sealed = safeStorage.decryptString(fs.readFileSync(sealedPath)).trim();
    } catch (e) {
      console.error('[Key] Clé scellée impossible à ouvrir :', e.message);
    }
    if (!isKey(sealed)) throw new Error(lockedMessage(sealedPath));
    if (plain === sealed) fs.rmSync(plainPath, { force: true });
    else if (plain) console.warn('[Key] .savana_key différente de la clé scellée : conservée pour récupération manuelle');
    return sealed;
  }

  if (plain !== null && !isKey(plain)) {
    throw new Error(`Le fichier ${plainPath}, qui protège tes identifiants, est abîmé. Rien n'a été effacé ni changé.\n\nRemets une copie de ce fichier si tu en as une.`);
  }

  // Première installation, ou ancienne clé en clair à sceller
  const key = plain || crypto.randomBytes(32).toString('hex');
  const tmp = `${sealedPath}.tmp`;
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    fs.writeFileSync(tmp, safeStorage.encryptString(key));
    // Relue avant de prendre sa place : un fichier scellé présent est toujours bon
    if (safeStorage.decryptString(fs.readFileSync(tmp)).trim() !== key) throw new Error('relecture différente');
    fs.renameSync(tmp, sealedPath);
  } catch (e) {
    console.error('[Key] Clé non scellée, .savana_key en clair utilisé :', e.message);
    fs.rmSync(tmp, { force: true });
    return null;
  }
  if (plain) fs.rmSync(plainPath, { force: true });
  console.log('[Key] Clé de chiffrement scellée (DPAPI)');
  return key;
}

module.exports = { resolveDbKey };
