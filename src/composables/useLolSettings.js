import { computed, reactive, ref, watch } from 'vue';

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * Réglages LoL à la demande : enregistrer, appliquer, remettre. Rien n'est écrit dans LoL
 * sans appel à apply() ou putBack(). Moteur : electron/lolSettings/engine.cjs.
 * @param {object} deps
 * @param {import('vue').Ref<Array>} deps.smurfs
 */
export function useLolSettings({ smurfs }) {
  const api = window.electronAPI?.lolSettings;
  const state = ref(null);
  const feedback = ref(null);       // { tone: 'success' | 'warning' | 'error', text }
  const historyKey = ref('');       // compte dont on regarde les anciens réglages
  const history = ref([]);

  const accounts = computed(() => smurfs.value
    .filter(s => s.SessionKey)
    .map(s => ({ key: s.SessionKey, puuid: s.PUUID, riotId: s.Pseudo })));
  const nameOf = (key) => accounts.value.find(a => a.key === key)?.riotId || '';

  const connected = computed(() => state.value?.connected || null);
  const busy = computed(() => state.value?.busy || null);
  const mine = computed(() => state.value?.mine || null);
  const readOnlyFile = computed(() => state.value?.readOnlyFile || null);
  const saveBlocked = computed(() => state.value?.blocked.save ?? null);
  const applyBlocked = computed(() => state.value?.blocked.apply ?? null);
  /** Pourquoi on ne peut rien remettre sur le compte affiché, ou null. */
  const putBackBlocked = computed(() => {
    if (connected.value?.key !== historyKey.value) return `Connecte ${nameOf(historyKey.value)} à LoL pour remettre ses réglages.`;
    return state.value?.blocked.putBack ?? null;
  });

  const call = async (method, ...args) => {
    const res = await api[method](...args);
    state.value = res.state;
    if (!res.success) throw new Error(res.error);
    return res.result;
  };

  const loadHistory = async () => {
    const key = historyKey.value;
    const entries = key ? await call('history', key).catch(() => []) : [];
    if (key === historyKey.value) history.value = entries;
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
  const putBack = (id) => run(written('Anciens réglages remis sur'), 'Réglages non remis', 'putBack', historyKey.value, id);
  const useVersion = (savedAt) => run(
    () => ({ tone: 'success', text: 'Version reprise comme « Mes réglages ». Rien n\'a été écrit dans LoL.' }),
    'Version non reprise', 'useVersion', savedAt
  );

  if (api) {
    api.onState((next) => { state.value = next; });
    call('getState');
    watch(() => JSON.stringify(accounts.value), async (list) => {
      await call('setAccounts', JSON.parse(list)).catch(err => console.error('[LolSettings]', err.message));
      if (!nameOf(historyKey.value)) historyKey.value = connected.value?.key || accounts.value[0]?.key || '';
      loadHistory();
    });
    // L'historique affiché suit le compte qui vient de se connecter
    watch(() => connected.value?.key, (key) => {
      if (key) feedback.value = null; // le résultat affiché parlait du compte précédent
      if (key && key !== historyKey.value) historyKey.value = key;
      else if (key) loadHistory();
    });
    watch(historyKey, loadHistory);
  }

  return reactive({
    available: !!api,
    accounts, connected, busy, mine, readOnlyFile, feedback,
    saveBlocked, applyBlocked, putBackBlocked,
    historyKey, history,
    save, apply, putBack, useVersion
  });
}
