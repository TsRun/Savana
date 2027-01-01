import { ref } from 'vue';
import { useToasts } from './useToasts';

const { showToast } = useToasts();

/** Mise à jour de l'application : null, ou { status: 'downloading' | 'ready', version, percent } */
const update = ref(null);

window.electronAPI?.onUpdateStatus((next) => {
  if (next.status === 'error') {
    // Sans téléchargement en cours, c'est la recherche qui a échoué : rien n'est affiché, rien à dire
    if (update.value?.status !== 'downloading') return;
    update.value = null;
    showToast('Mise à jour non téléchargée, nouvel essai plus tard', 'error');
    return;
  }
  update.value = { ...update.value, ...next };
});

export const useUpdate = () => ({ update });
