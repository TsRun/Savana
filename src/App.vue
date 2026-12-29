<template>
  <TopBar v-model:view="view" :refreshing="isRefreshing" :update="update"
    @queue="changeQueue" @refresh="refresh" @add="adding = true" @tour="touring = true" @install="desktop.installUpdate()" />

  <AccountsView v-if="view === 'accounts'" :lol="lol" :loading="starting" @add="adding = true" @retry="start" />
  <FriendsView v-else @add="adding = true" />

  <AddAccountDialog v-if="adding && view === 'accounts'" @close="adding = false" @added="onAccountAdded" />
  <AddFriendDialog v-if="adding && view === 'friends'" @close="adding = false" @added="onFriendAdded" />
  <ConfirmDialog />
  <StatusBar />
  <ToastList />
  <TourGuide v-if="touring" @finish="finishTour" />
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import AccountsView from './components/AccountsView.vue';
import AddAccountDialog from './components/AddAccountDialog.vue';
import AddFriendDialog from './components/AddFriendDialog.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import FriendsView from './components/FriendsView.vue';
import StatusBar from './components/StatusBar.vue';
import ToastList from './components/ToastList.vue';
import TopBar from './components/TopBar.vue';
import TourGuide from './components/TourGuide.vue';
import { useAccounts } from './composables/useAccounts';
import { useApi } from './composables/useApi';
import { useConfirm } from './composables/useConfirm';
import { useFriends } from './composables/useFriends';
import { useLolSettings } from './composables/useLolSettings';
import { useRefresh } from './composables/useRefresh';
import { useRiotKey } from './composables/useRiotKey';
import { useToasts } from './composables/useToasts';
import { splitRiotId } from './utils/riot';

const AUTO_REFRESH_MS = 5 * 60 * 1000;
const TOUR_DELAY_MS = 1500;

const { initApi, request } = useApi();
const { showToast } = useToasts();
const { dialog } = useConfirm();
const { desktop, accounts, selected, selectedId, queue, search, loadError, fetchAccounts, loadNotes } = useAccounts();
const { friends, fetchFriends } = useFriends();
const { refreshing, activeFriends, refreshAccounts, refreshMissingAccounts, refreshFriends, refreshMissingFriends } = useRefresh();
const { checkRiotKey } = useRiotKey();
const lol = useLolSettings({ accounts, selected });

const view = ref('accounts');     // 'accounts' ou 'friends'
const adding = ref(false);
const touring = ref(false);
const starting = ref(true);
const isRefreshing = computed(() => (view.value === 'friends' ? activeFriends.value.size > 0 : refreshing.value));

// === DÉMARRAGE ===

let tourSeen = true;
let hasKey = false; // sans clé API Riot, rien à actualiser
let autoRefresh;

async function start() {
  starting.value = true;
  try {
    await initApi();
    const { preferences } = await request('/auth/me');
    queue.value = preferences?.stats_queue === 'flex' ? 'flex' : 'soloq';
    tourSeen = !!preferences?.tour_completed;
  } catch (err) {
    loadError.value = `Savana n'a pas démarré correctement (${err.message}).`;
    starting.value = false;
    return;
  }
  loadNotes().catch(err => showToast(`Notes illisibles : ${err.message}`, 'error'));
  await Promise.all([fetchAccounts(), fetchFriends()]);
  starting.value = false;

  hasKey = await checkRiotKey();
  if (!tourSeen) setTimeout(() => { touring.value = true; }, TOUR_DELAY_MS);
  clearInterval(autoRefresh);
  autoRefresh = setInterval(() => {
    if (!hasKey || isRefreshing.value) return;
    if (view.value === 'friends') refreshFriends(undefined, { quiet: true, auto: true });
    else refreshAccounts();
  }, AUTO_REFRESH_MS);
  if (hasKey) refreshAccounts();
}

const savePreferences = (preferences) => request('/preferences', { method: 'PUT', body: preferences })
  .catch(err => showToast(`Préférence non enregistrée : ${err.message}`, 'error'));

async function finishTour() {
  touring.value = false;
  if (tourSeen) return;
  tourSeen = true;
  await savePreferences({ tour_completed: true });
}

// === BARRE DU HAUT : agit sur l'onglet affiché ===

watch(view, async (next) => {
  search.value = '';
  if (next !== 'friends') return;
  await fetchFriends({ silent: friends.value.length > 0 });
  refreshMissingFriends();
});

async function changeQueue(next) {
  queue.value = next;
  await savePreferences({ stats_queue: next });
  await fetchAccounts();
  refreshMissingAccounts();
  if (view.value === 'friends') refreshMissingFriends();
}

const refresh = async () => {
  if (isRefreshing.value) return;
  hasKey = await checkRiotKey();
  if (!hasKey) return;
  if (view.value === 'friends') refreshFriends();
  else refreshAccounts(true);
};

const onKeydown = (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'r') return;
  event.preventDefault();
  if (!dialog.value && !adding.value && !touring.value) refresh();
};

// === AJOUTS ===

async function onAccountAdded({ riotId, withSession }) {
  adding.value = false;
  const { name } = splitRiotId(riotId);
  showToast(withSession ? `${name} ajouté avec sa session` : `${name} ajouté`, 'success');
  await fetchAccounts();
  const added = accounts.value.find(a => a.Pseudo?.toLowerCase() === riotId.toLowerCase());
  if (added) selectedId.value = added.id;
  refreshAccounts();
}

async function onFriendAdded(riotId) {
  adding.value = false;
  showToast(`${splitRiotId(riotId).name} ajouté à tes amis`, 'success');
  await fetchFriends({ silent: true });
  refreshMissingFriends();
}

// === MISE À JOUR DE L'APPLICATION ===

const update = ref(null); // { status: 'downloading' | 'ready', version, percent }
desktop?.onUpdateStatus((next) => {
  const before = update.value;
  update.value = { ...before, ...next };
  if (!before) showToast(`Mise à jour${next.version ? ` ${next.version}` : ''} en téléchargement`, 'info');
  if (next.status === 'ready' && before?.status !== 'ready') showToast('Mise à jour prête à installer', 'success');
});

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  start();
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  clearInterval(autoRefresh);
});
</script>

<style>
#app { display: flex; flex-direction: column; }
</style>
