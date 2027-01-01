import { computed, ref } from 'vue';
import { useApi } from './useApi';
import { useToasts } from './useToasts';
import { useConfirm } from './useConfirm';
import { accountRank, rankScore, splitRiotId } from '../utils/riot';

const { request } = useApi();
const { showToast } = useToasts();
const { confirmed } = useConfirm();

const desktop = window.electronAPI?.isElectron ? window.electronAPI : null;

// Au-delà, l'âge de la session est affiché : elle marche encore parfois, elle reste donc utilisable
export const SESSION_OLD_DAYS = 7;

const accounts = ref([]);
const loadError = ref('');
const queue = ref('soloq');        // file affichée partout : rangs, bilans, statistiques
const search = ref('');
const selectedId = ref(null);

export const accountName = (account) => splitRiotId(account?.Pseudo || account?.UserName).name;

// === LISTE ===

// Anciens dossiers de session, nommés d'après le pseudo : renommés une fois par lancement
let sessionsMigrated = false;
const migrateSessions = async (list) => {
  if (sessionsMigrated) return;
  sessionsMigrated = true;
  await desktop.migrateSessions(list
    .filter(a => a.Pseudo && a.SessionKey)
    .map(a => ({ key: a.SessionKey, legacy: a.Pseudo.replace(/[^a-zA-Z0-9]/g, '_') })));
};

const withSessions = async (list) => {
  if (!desktop) return list;
  try {
    await migrateSessions(list);
    const saved = new Map((await desktop.getSavedSessions()).map(s => [s.name, s]));
    return list.map(a => {
      const session = saved.get(a.SessionKey);
      return { ...a, hasSession: !!session, sessionSavedAt: session?.savedAt || null, sessionRefused: !!session?.refused };
    });
  } catch (err) {
    console.error('Lecture des sessions impossible :', err);
    return list;
  }
};

async function fetchAccounts() {
  try {
    accounts.value = await withSessions(await request('/smurfs'));
    loadError.value = '';
  } catch (err) {
    loadError.value = `Impossible de charger les comptes (${err.message}).`;
  }
}

const bySavedOrder = (a, b) => (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity) || 0;
const byRank = (a, b) => rankScore(accountRank(b, queue.value)) - rankScore(accountRank(a, queue.value))
  || (b.Level || 0) - (a.Level || 0);

/** Comptes affichés : ordre choisi à la main s'il existe, sinon par rang. Une recherche trie par rang. */
const shownAccounts = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (query) {
    return accounts.value
      .filter(a => a.Pseudo?.toLowerCase().includes(query) || a.UserName?.toLowerCase().includes(query))
      .sort(byRank);
  }
  const manual = accounts.value.some(a => a.sort_order != null);
  return [...accounts.value].sort(manual ? bySavedOrder : byRank);
});

const selected = computed(() => shownAccounts.value.find(a => a.id === selectedId.value) || shownAccounts.value[0] || null);

/** Déplace un compte à la place d'un autre et enregistre l'ordre. */
async function moveAccount(id, targetId) {
  const list = [...shownAccounts.value];
  const from = list.findIndex(a => a.id === id);
  const to = list.findIndex(a => a.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  list.splice(to, 0, ...list.splice(from, 1));
  list.forEach((account, i) => { account.sort_order = i; });
  try {
    await request('/smurfs/reorder', { method: 'PUT', body: { order: list.map(a => ({ id: a.id, sort_order: a.sort_order })) } });
  } catch (err) {
    showToast(`Ordre non enregistré : ${err.message}`, 'error');
  }
}

// === IDENTIFIANTS ET NOTES ===

/** Chargés à la demande, jamais envoyés avec la liste. */
const fetchCredentials = (id) => request(`/smurfs/${id}/credentials`);

/** Un champ absent : le backend garde celui qu'il a. */
const saveCredentials = (id, { username, password }) =>
  request(`/smurfs/${id}/credentials`, { method: 'PUT', body: { username, password } });

// Notes : un fichier local de l'application, par clé de compte (electron/notes.cjs)
const notesAvailable = !!desktop;
const notes = ref({});
async function loadNotes() {
  if (notesAvailable) notes.value = await desktop.notes.getAll();
}
async function saveNote(account, text) {
  notes.value = await desktop.notes.set(account.SessionKey, text);
}

// === SUPPRESSION ===

async function deleteAccount(account) {
  const ok = await confirmed({
    title: `Supprimer ${accountName(account)} ?`,
    message: 'Ses identifiants, ses notes et sa session enregistrée seront effacés de Savana. Impossible de revenir en arrière.',
    confirmText: 'Supprimer le compte',
    type: 'danger'
  });
  if (!ok) return;
  try {
    await request(`/smurfs/${account.id}`, { method: 'DELETE' });
  } catch (err) {
    showToast(`Compte non supprimé : ${err.message}`, 'error');
    return fetchAccounts();
  }
  // Le compte n'existe plus : ce qui reste sur le disque est dit à part
  const left = [];
  if (desktop && account.SessionKey) {
    const session = await desktop.deleteSession(account.SessionKey).catch(err => ({ success: false, error: err.message }));
    if (!session.success) left.push(`sa session (${session.error || 'erreur inconnue'})`);
    await saveNote(account, '').catch(err => left.push(`sa note (${err.message})`));
  }
  if (left.length) showToast(`Compte supprimé, mais pas ${left.join(' ni ')}`, 'error');
  else showToast('Compte supprimé', 'success');
  await fetchAccounts();
}

export const useAccounts = () => ({
  desktop, accounts, loadError, queue, search, selectedId, selected, shownAccounts,
  fetchAccounts, moveAccount, fetchCredentials, saveCredentials,
  notesAvailable, notes, loadNotes, saveNote, deleteAccount
});
