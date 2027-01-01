<template>
  <TopBar v-model:view="view" :refreshing="isRefreshing" :update="update"
    @queue="changeQueue" @refresh="refresh" @add="adding = true" @tour="startTour" @install="desktop.installUpdate()" />

  <AccountsView v-if="view === 'accounts'" :lol="lol" :loading="starting" @add="adding = true" @retry="start" />
  <FriendsView v-else-if="view === 'friends'" @add="adding = true" />
  <LolSettingsView v-else :lol="lol" />

  <AddAccountDialog v-if="adding && view === 'accounts'" @close="adding = false" @added="onAccountAdded" />
  <AddFriendDialog v-if="adding && view === 'friends'" @close="adding = false" @added="onFriendAdded" />
  <ConfirmDialog />
  <StatusBar />
  <ToastList />
  <TourGuide v-if="touring" @finish="finishTour" />
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import AccountsView from './components/AccountsView.vue';
import AddAccountDialog from './components/AddAccountDialog.vue';
import AddFriendDialog from './components/AddFriendDialog.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import FriendsView from './components/FriendsView.vue';
import LolSettingsView from './components/LolSettingsView.vue';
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
import { useUpdate } from './composables/useUpdate';
import { splitRiotId } from './utils/riot';

const AUTO_REFRESH_MS = 5 * 60 * 1000;
const TOUR_DELAY_MS = 1500;

const { initApi, request } = useApi();
const { showToast } = useToasts();
const { dialog } = useConfirm();
const { desktop, accounts, selected, selectedId, queue, search, loadError, fetchAccounts, loadNotes } = useAccounts();
const { friends, fetchFriends } = useFriends();
const { refreshing, activeFriends, refreshAccounts, refreshMissingAccounts, refreshFriends, refreshMissingFriends } = useRefresh();
const { hasKey, checkRiotKey } = useRiotKey();
const lol = useLolSettings({ accounts, selected });

const view = ref('accounts');     // 'accounts', 'friends' ou 'settings'
const adding = ref(false);
const touring = ref(false);
const starting = ref(true);
const isRefreshing = computed(() => (view.value === 'friends' ? activeFriends.value.size > 0 : refreshing.value));

// === DÉMARRAGE ===

let tourSeen = true;
let autoRefresh;

async function start() {
  starting.value = true;
  try {
    await initApi();
    const { preferences } = await request('/auth/me');
    queue.value = preferences?.stats_queue === 'flex' ? 'flex' : 'soloq';
    tourSeen = !!preferences?.tour_completed;
  } catch (err) {
    loadError.value = `Redémarre Savana (${err.message}).`;
    starting.value = false;
    return;
  }
  loadNotes().catch(err => showToast(`Notes illisibles : ${err.message}`, 'error'));
  await Promise.all([fetchAccounts(), fetchFriends()]);
  starting.value = false;

  await checkRiotKey();
  if (!tourSeen) setTimeout(startTour, TOUR_DELAY_MS);
  clearInterval(autoRefresh);
  autoRefresh = setInterval(() => {
    if (!hasKey.value || isRefreshing.value) return;
    if (view.value === 'friends') refreshFriends(undefined, { quiet: true, auto: true });
    else refreshAccounts();
  }, AUTO_REFRESH_MS);
  if (hasKey.value) refreshAccounts();
}

const savePreferences = (preferences) => request('/preferences', { method: 'PUT', body: preferences })
  .catch(err => showToast(`Préférence non enregistrée : ${err.message}`, 'error'));

/** La visite montre surtout l'onglet des comptes. */
async function startTour() {
  view.value = 'accounts';
  await nextTick();
  touring.value = true;
}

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
  if (view.value === 'settings' || isRefreshing.value) return;
  if (!await checkRiotKey()) return;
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
  showToast(`${splitRiotId(riotId).name} ajouté`, 'success');
  await fetchFriends({ silent: true });
  refreshMissingFriends();
}

// === MISE À JOUR DE L'APPLICATION ===

const { update } = useUpdate();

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
