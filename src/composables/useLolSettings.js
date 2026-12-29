import { computed, reactive, ref, watch } from 'vue';
import { splitRiotId } from '../utils/riot';
import { plural } from '../utils/dates';

/**
 * Réglages LoL à la demande : enregistrer, appliquer, remettre. Rien n'est écrit dans LoL
 * sans appel à apply() ou putBack(). Moteur : electron/lolSettings/engine.cjs.
 * @param {object} deps
 * @param {import('vue').Ref<Array>} deps.accounts comptes Savana
 * @param {import('vue').Ref<object|null>} deps.selected compte affiché : les actions ne portent que sur lui
 */
export function useLolSettings({ accounts, selected }) {
  const api = window.electronAPI?.lolSettings;
  const state = ref(null);
  const feedback = ref(null);       // { tone: 'success' | 'warning' | 'error', text }
  const history = ref([]);

  const known = computed(() => accounts.value
    .filter(a => a.SessionKey)
    .map(a => ({ key: a.SessionKey, puuid: a.PUUID, riotId: a.Pseudo })));
  const selectedKey = computed(() => selected.value?.SessionKey || null);

  const connected = computed(() => state.value?.connected || null);
  const busy = computed(() => state.value?.busy || null);
  const mine = computed(() => state.value?.mine || null);
  const readOnlyFile = computed(() => state.value?.readOnlyFile || null);
  const isSelected = computed(() => !!connected.value && connected.value.key === selectedKey.value);

  // Raison qui bloque chaque action sur le compte affiché, ou null
  const blocked = (action) => computed(() => {
    if (!state.value) return null;
    if (!isSelected.value) return `Connecte ${splitRiotId(selected.value?.Pseudo).name} à LoL pour changer ses réglages.`;
    return state.value.blocked[action];
  });
  const saveBlocked = blocked('save');
  const applyBlocked = blocked('apply');
  const putBackBlocked = blocked('putBack');

  const call = async (method, ...args) => {
    const res = await api[method](...args);
    state.value = res.state;
    if (!res.success) throw new Error(res.error);
    return res.result;
  };

  const loadHistory = async () => {
    const key = selectedKey.value;
    const entries = key ? await call('history', key).catch(() => []) : [];
    if (key === selectedKey.value) history.value = entries;
  };

  /** Lance une action et garde son résultat affiché jusqu'à la suivante. */
  const run = async (describe, failure, method, ...args) => {
    feedback.value = null;
    try {
      feedback.value = describe(await call(method, ...args) || {});
    } catch (err) {
      feedback.value = { tone: 'error', text: `${failure} : ${err.message}` };
    }
    await loadHistory();
  };

  const written = (done) => ({ type, riotId, count, refused }) => {
    if (type === 'identical') return { tone: 'success', text: `${riotId} a déjà ces réglages, rien à changer.` };
    const text = `${done} ${riotId} (${plural(count, 'réglage')}).`;
    return refused
      ? { tone: 'warning', text: `${text} LoL en a refusé ${refused}.` }
      : { tone: 'success', text };
  };

  const save = () => run(
    ({ type, riotId }) => ({
      tone: 'success',
      text: type === 'unchanged' ? 'Ces réglages sont déjà enregistrés.' : `Réglages de ${riotId} enregistrés.`
    }),
    'Réglages non enregistrés', 'save'
  );
  const apply = () => run(written('Réglages appliqués à'), 'Réglages non appliqués', 'apply');
  const putBack = (id) => run(written('Anciens réglages remis sur'), 'Réglages non remis', 'putBack', selectedKey.value, id);
  const useVersion = (savedAt) => run(
    () => ({ tone: 'success', text: 'Version reprise comme « Mes réglages ». Rien n\'a été écrit dans LoL.' }),
    'Version non reprise', 'useVersion', savedAt
  );

  if (api) {
    api.onState((next) => { state.value = next; });
    call('getState');
    watch(() => JSON.stringify(known.value), async (list) => {
      await call('setAccounts', JSON.parse(list)).catch(err => console.error('[LolSettings]', err.message));
      loadHistory();
    });
    // Le résultat affiché parlait du compte précédent
    watch([selectedKey, () => connected.value?.key], () => {
      feedback.value = null;
      loadHistory();
    });
  }

  return reactive({
    available: !!api,
    connected, isSelected, busy, mine, readOnlyFile, feedback,
    saveBlocked, applyBlocked, putBackBlocked, history,
    save, apply, putBack, useVersion
  });
}
