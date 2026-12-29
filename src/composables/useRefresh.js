import { ref } from 'vue';
import { useApi } from './useApi';
import { useToasts } from './useToasts';
import { useAccounts } from './useAccounts';
import { useFriends } from './useFriends';
import { QUEUES } from '../utils/riot';
import { plural } from '../utils/dates';

const { TIMEOUT_MS, request } = useApi();
const { showToast } = useToasts();
const { accounts, queue, fetchAccounts } = useAccounts();
const { friends, fetchFriends } = useFriends();

// === SUIVI ===
// Interroge l'état réel côté backend (comptes en file ou en cours, amis en vol)
// au lieu de deviner une durée, et recharge les listes dès que cet état change.
const POLL_MS = 2500;
const MAX_MS = 15 * 60 * 1000;
const MAX_SILENT = 12; // lectures de suite sans réponse avant de considérer le backend arrêté
const activeAccounts = ref(new Set());
const activeFriends = ref(new Set());
const waiters = new Set();
let polling = false;
let silent = 0;

const sameIds = (a, b) => a.size === b.size && [...a].every(id => b.has(id));

// null = erreur réseau (on garde l'état connu) ; réponse en erreur (401...) = plus rien à suivre
const readActive = async (path, pick) => {
  try {
    return new Set(pick(await request(path)).map(Number));
  } catch (err) {
    return err.status ? new Set() : null;
  }
};

// Une actualisation qu'on ne suit plus ne doit pas laisser l'indicateur allumé
const forgetActive = () => {
  activeAccounts.value = new Set();
  activeFriends.value = new Set();
};

const pollOnce = async () => {
  const startedAt = Date.now();
  const [accountIds, friendIds] = await Promise.all([
    readActive('/smurfs/refresh-status', d => [...(d.queued || []), ...(d.current != null ? [d.current] : [])]),
    readActive('/friends/refresh-status', d => d.refreshing || [])
  ]);
  silent = accountIds || friendIds ? 0 : silent + 1;
  if (silent >= MAX_SILENT) forgetActive();
  if (accountIds && !sameIds(accountIds, activeAccounts.value)) {
    activeAccounts.value = accountIds;
    await fetchAccounts();
  }
  if (friendIds && !sameIds(friendIds, activeFriends.value)) {
    activeFriends.value = friendIds;
    await fetchFriends({ silent: true });
  }
  for (const waiter of [...waiters]) {
    // État lu avant la demande de ce suivi : pas encore représentatif
    if (waiter.addedAt > startedAt) continue;
    const timedOut = Date.now() > waiter.deadline;
    if (timedOut || !waiter.isBusy()) {
      waiters.delete(waiter);
      waiter.resolve({ timedOut });
    }
  }
};

const runPoll = async () => {
  if (polling) return;
  polling = true;
  const startedAt = Date.now();
  try {
    while (true) {
      await pollOnce();
      const idle = activeAccounts.value.size === 0 && activeFriends.value.size === 0;
      // Chaque attente a sa propre échéance : la boucle finit toujours
      if (waiters.size === 0 && (idle || Date.now() - startedAt > MAX_MS)) break;
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
  } finally {
    forgetActive();
    polling = false;
  }
};

const REFUSED = 'clé API expirée ou Riot indisponible'; // Riot a tout refusé : aucune date n'a bougé

/** Résout { timedOut } quand `isBusy` devient faux. */
const waitUntilDone = (isBusy) => new Promise(resolve => {
  const now = Date.now();
  waiters.add({ isBusy, addedAt: now, deadline: now + MAX_MS, resolve });
  runPoll();
});

const anyActive = (active, ids) => () => ids.some(id => active.value.has(Number(id)));

// === COMPTES ===

const refreshing = ref(false);

/** @param {boolean} force actualise aussi les comptes mis à jour il y a peu */
async function refreshAccounts(force = false) {
  // Une actualisation déjà suivie couvre aussi cette demande (le backend dédoublonne)
  const alreadyTracking = refreshing.value;
  refreshing.value = true;
  const dates = new Map(accounts.value.map(a => [a.id, a.last_updated]));
  try {
    await request('/refresh', { method: 'POST', timeout: TIMEOUT_MS, body: { queue: queue.value, force } });
    if (alreadyTracking) return;
    const { timedOut } = await waitUntilDone(() => activeAccounts.value.size > 0);
    await fetchAccounts();
    if (timedOut) showToast('L\'actualisation est toujours en cours', 'info');
    else if (force && accounts.value.length) {
      const updated = accounts.value.some(a => a.last_updated !== dates.get(a.id));
      if (updated) showToast('Comptes à jour', 'success');
      else showToast(`Aucun compte actualisé : ${REFUSED}`, 'error');
    }
  } catch (err) {
    showToast(`Actualisation impossible : ${err.message}`, 'error');
  } finally {
    if (!alreadyTracking) refreshing.value = false;
  }
}

/** Calcule les statistiques manquantes des comptes pour la file affichée. */
async function refreshMissingAccounts() {
  const wanted = queue.value;
  const missing = accounts.value.filter(a => a.StatsState === 'pending').map(a => a.id);
  if (!missing.length) return;
  showToast(`Calcul des statistiques ${QUEUES[wanted]} de ${plural(missing.length, 'compte')}`, 'info');
  await Promise.all(missing.map(id => request(`/smurfs/${id}/refresh`, { method: 'POST', timeout: TIMEOUT_MS, body: { queue: wanted } }).catch(() => {})));
  const { timedOut } = await waitUntilDone(anyActive(activeAccounts, missing));
  await fetchAccounts();
  if (!timedOut && queue.value === wanted && !accounts.value.some(a => a.StatsState === 'pending')) {
    showToast('Statistiques à jour', 'success');
  }
}

// === AMIS ===

/** Actualise des amis (tous par défaut) pour la file affichée. quiet : succès non annoncé. auto : saute les amis actualisés il y a peu. */
async function refreshFriends(ids = friends.value.map(f => f.id), { quiet = false, auto = false } = {}) {
  if (!ids.length) return;
  const dates = () => friends.value.filter(f => ids.includes(f.id)).map(f => f.last_updated).join();
  const before = dates();
  const results = await Promise.allSettled(ids.map(id =>
    request(`/friends/${id}/refresh`, { method: 'POST', timeout: TIMEOUT_MS, body: { queue: queue.value, auto } })));
  const failed = results.filter(r => r.status === 'rejected');
  const { timedOut } = await waitUntilDone(anyActive(activeFriends, ids));
  await fetchFriends({ silent: true });
  if (failed.length) showToast(`${plural(failed.length, 'ami')} non actualisé${failed.length > 1 ? 's' : ''} : ${failed[0].reason.message}`, 'error');
  else if (timedOut || quiet) return;
  else if (dates() === before) showToast(`Aucun ami actualisé : ${REFUSED}`, 'error');
  else showToast(ids.length > 1 ? 'Amis à jour' : 'Ami à jour', 'success');
}

/** Actualise les amis dont les statistiques n'ont jamais été calculées pour la file affichée. */
const refreshMissingFriends = () => refreshFriends(friends.value
  .filter(f => !(queue.value in (f.stats_json?.stats_by_queue || {})))
  .map(f => f.id), { quiet: true });

export const useRefresh = () => ({
  refreshing, activeAccounts, activeFriends,
  refreshAccounts, refreshMissingAccounts, refreshFriends, refreshMissingFriends
});
