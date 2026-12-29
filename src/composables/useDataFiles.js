import { useApi } from './useApi';
import { useToasts } from './useToasts';
import { useConfirm } from './useConfirm';
import { useAccounts } from './useAccounts';
import { useFriends } from './useFriends';
import { plural } from '../utils/dates';

const { send, request } = useApi();
const { showToast } = useToasts();
const { showConfirm } = useConfirm();
const { fetchAccounts } = useAccounts();
const { fetchFriends } = useFriends();

/** Demande le mot de passe qui chiffre les identifiants dans le fichier. null si annulé. */
const askExportPassword = async () => {
  let error = '';
  while (true) {
    const { action, data } = await showConfirm({
      title: 'Exporter les données',
      message: 'Choisis un mot de passe pour protéger les identifiants de tes comptes dans le fichier. Il sera demandé à l\'import : sans lui, ils sont perdus.\nLes notes et les sessions ne sont pas dans le fichier.',
      error,
      confirmText: 'Exporter',
      inputs: [
        { key: 'filePassword', label: 'Mot de passe du fichier', type: 'password' },
        { key: 'again', label: 'Retape le mot de passe', type: 'password' }
      ]
    });
    if (action !== 'confirm') return null;
    if (!data.filePassword) error = 'Le mot de passe est obligatoire.';
    else if (data.filePassword !== data.again) error = 'Les deux mots de passe sont différents.';
    else return data.filePassword;
  }
};

async function exportData() {
  const password = await askExportPassword();
  if (!password) return;
  try {
    const res = await send('/data/export', { method: 'POST', body: { password } });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `erreur ${res.status}`);
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `savana-export-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Données exportées', 'success');
  } catch (err) {
    showToast(`Export impossible : ${err.message}`, 'error');
  }
}

/** @param {File} file fichier créé par l'export */
async function importData(file) {
  try {
    const data = await file.text().then(JSON.parse).catch(() => { throw new Error('ce fichier n\'est pas un export Savana'); });
    const isProtected = !!data.secrets;
    let error = '';
    while (true) {
      const { action, data: values } = await showConfirm({
        title: 'Importer les données',
        message: `Le fichier contient ${plural(data.smurfs?.length || 0, 'compte')} et ${plural(data.friends?.length || 0, 'ami')}. Pour ceux que tu as déjà, les données les plus récentes sont gardées, et aucun identifiant n\'est effacé.`,
        error,
        confirmText: 'Importer',
        inputs: isProtected ? [{ key: 'filePassword', label: 'Mot de passe choisi à l\'export', type: 'password' }] : []
      });
      if (action !== 'confirm') return;
      try {
        const result = await request('/data/import', { method: 'POST', body: { data, password: values.filePassword || '' } });
        showToast(`Import terminé : ${plural(result.smurfs, 'compte')}, ${plural(result.friends, 'ami')}`, 'success');
        break;
      } catch (err) {
        if (!['BAD_PASSWORD', 'PASSWORD_REQUIRED'].includes(err.data?.code)) throw err;
        error = `${err.message}, réessaie.`;
      }
    }
    await Promise.all([fetchAccounts(), fetchFriends({ silent: true })]);
  } catch (err) {
    showToast(`Import impossible : ${err.message}`, 'error');
  }
}

export const useDataFiles = () => ({ exportData, importData });
