import { useApi } from './useApi';
import { useToasts } from './useToasts';
import { useConfirm } from './useConfirm';
import { useRefresh } from './useRefresh';

const { request } = useApi();
const { showToast } = useToasts();
const { showConfirm } = useConfirm();
const { refreshAccounts } = useRefresh();

/** @param {string} [current] clé actuelle, masquée. Rend true si une clé est enregistrée. */
const askRiotKey = async (current) => {
  let error = '';
  let typed = '';
  while (true) {
    const { action, data } = await showConfirm({
      title: 'Clé API Riot',
      message: current
        ? `Clé actuelle : ${current}\nColle une nouvelle clé pour la remplacer.`
        : 'Savana en a besoin pour lire les rangs et les statistiques. Crée la tienne sur developer.riotgames.com, puis colle-la ici.',
      error,
      confirmText: 'Enregistrer',
      cancelText: current ? 'Annuler' : 'Plus tard',
      inputs: [{ key: 'riotKey', label: 'Clé API', placeholder: 'RGAPI-xxxxxxxx-xxxx', value: typed }]
    });
    if (action !== 'confirm') {
      if (!current) showToast('Sans clé API, les rangs et les statistiques ne sont pas actualisés', 'info');
      return false;
    }
    typed = data.riotKey.trim();
    if (!typed) {
      error = 'Colle une clé pour l\'enregistrer.';
      continue;
    }
    try {
      await request('/settings/riot-key', { method: 'PUT', body: { key: typed } });
      showToast('Clé API enregistrée', 'success');
      return true;
    } catch (err) {
      error = err.status ? err.message : `Savana ne répond pas : ${err.message}`;
    }
  }
};

/** Demande une clé s'il n'y en a pas. Rend false s'il n'y en a toujours pas. */
async function checkRiotKey() {
  try {
    const { configured } = await request('/settings/riot-key');
    return configured || await askRiotKey();
  } catch (err) {
    console.error('Lecture de la clé API impossible :', err);
    return true; // clé inconnue : l'actualisation dira ce qui ne va pas
  }
}

async function editRiotKey() {
  const info = await request('/settings/riot-key').catch(() => null);
  if (await askRiotKey(info?.masked)) refreshAccounts(true);
}

export const useRiotKey = () => ({ checkRiotKey, editRiotKey });
