import { ref } from 'vue';
import { useApi } from './useApi';
import { useToasts } from './useToasts';
import { useConfirm } from './useConfirm';
import { splitRiotId } from '../utils/riot';

const { request } = useApi();
const { showToast } = useToasts();
const { confirmed } = useConfirm();

const friends = ref([]);
const loading = ref(false);
const loadError = ref('');

/** silent : rechargement en arrière-plan, sans indicateur. */
async function fetchFriends({ silent = false } = {}) {
  loading.value = !silent;
  try {
    friends.value = await request('/friends');
    loadError.value = '';
  } catch (err) {
    loadError.value = `Impossible de charger les amis (${err.message}).`;
  } finally {
    loading.value = false;
  }
}

async function deleteFriend(friend) {
  const ok = await confirmed({
    title: `Retirer ${splitRiotId(friend.pseudo).name} ?`,
    message: 'Ce joueur disparaît de ta liste d\'amis dans Savana. Rien ne change dans LoL.',
    confirmText: 'Retirer cet ami',
    type: 'danger'
  });
  if (!ok) return;
  try {
    await request(`/friends/${friend.id}`, { method: 'DELETE' });
    showToast('Ami retiré', 'success');
  } catch (err) {
    showToast(`Ami non retiré : ${err.message}`, 'error');
  }
  await fetchFriends({ silent: true });
}

export const useFriends = () => ({ friends, loading, loadError, fetchFriends, deleteFriend });
