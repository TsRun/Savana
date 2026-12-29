import { ref } from 'vue';
import { useToasts } from './useToasts';

const { showToast } = useToasts();

/** Mise à jour de l'application : null, ou { status: 'downloading' | 'ready', version, percent } */
const update = ref(null);

window.electronAPI?.onUpdateStatus((next) => {
  const before = update.value;
  if (next.status === 'error') {
    // Sans téléchargement en cours, c'est la recherche qui a échoué : rien n'est affiché, rien à dire
    if (before?.status !== 'downloading') return;
    update.value = null;
    showToast('Mise à jour non téléchargée. Savana réessaiera plus tard.', 'error');
    return;
  }
  update.value = { ...before, ...next };
  if (!before) showToast(`Mise à jour${next.version ? ` ${next.version}` : ''} en téléchargement`, 'info');
  if (next.status === 'ready' && before?.status !== 'ready') showToast('Mise à jour prête à installer', 'success');
});

export const useUpdate = () => ({ update });
