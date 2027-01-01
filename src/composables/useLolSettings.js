import { computed, reactive, ref, watch } from 'vue';
import { useToasts } from './useToasts';
import { splitRiotId } from '../utils/riot';
import { plural } from '../utils/dates';
import { readKeyboard } from '../utils/lolKeys';

/**
 * Réglages LoL : « Mes réglages » à modifier, à appliquer à la main ou automatiquement, et les
 * anciens réglages de chaque compte. Moteur : electron/lolSettings/engine.cjs.
 * @param {object} deps
 * @param {import('vue').Ref<Array>} deps.accounts comptes Savana
 * @param {import('vue').Ref<object|null>} deps.selected compte affiché dans le panneau
 */
export function useLolSettings({ accounts, selected }) {
  const api = window.electronAPI?.lolSettings;
  const { showToast } = useToasts();
  const state = ref(null);
  const feedback = ref(null);       // { tone: 'success' | 'warning' | 'error', text }
  const history = ref([]);          // anciens réglages du compte affiché
  const page = ref(null);           // « Mes réglages » par catégorie, null si rien n'est enregistré
  const keyboard = ref(new Map());

  const known = computed(() => accounts.value
    .filter(a => a.SessionKey)
    .map(a => ({ key: a.SessionKey, puuid: a.PUUID, riotId: a.Pseudo })));
  const selectedKey = computed(() => selected.value?.SessionKey || null);

  const connected = computed(() => state.value?.connected || null);
  const busy = computed(() => state.value?.busy || null);
  const mine = computed(() => state.value?.mine || null);
  const automatic = computed(() => !!state.value?.automatic);
  const autoResult = computed(() => state.value?.autoResult || null);
  const readOnlyFile = computed(() => state.value?.readOnlyFile || null);
  const isSelected = computed(() => !!connected.value && connected.value.key === selectedKey.value);
  const members = computed(() => known.value.map(({ key, riotId }) =>
    ({ key, name: splitRiotId(riotId).name, included: !state.value?.excluded.includes(key) })));
  const isSelectedIncluded = computed(() => !!members.value.find(m => m.key === selectedKey.value)?.included);

  // Raison qui bloque chaque action, ou null
  const blocked = computed(() => state.value?.blocked || { save: null, apply: null, putBack: null });
  const onSelected = (action) => computed(() => {
    if (!state.value) return null;
    return isSelected.value ? blocked.value[action] : `Connecte d'abord ${splitRiotId(selected.value?.Pseudo).name} à LoL.`;
  });
  const applyBlocked = onSelected('apply');
  const putBackBlocked = onSelected('putBack');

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

  const written = (done) => ({ type, riotId, count, refused, excluded }) => {
    const { name } = splitRiotId(riotId);
    const paused = excluded ? ' Automatique désactivé pour ce compte.' : '';
    if (type === 'identical') return { tone: 'success', text: `${name} a déjà ces réglages.${paused}` };
    const text = `${done} ${name} (${plural(count, 'réglage')}).${paused}`;
    return refused
      ? { tone: 'warning', text: `${text} LoL en a refusé ${refused}.` }
      : { tone: 'success', text };
  };

  const save = () => run(
    ({ type, riotId }) => ({
      tone: 'success',
      text: type === 'unchanged' ? 'Ces réglages sont déjà les tiens.' : `Réglages de ${splitRiotId(riotId).name} pris.`
    }),
    'Réglages non pris', 'save'
  );
  const apply = () => run(written('Réglages appliqués sur'), 'Réglages non appliqués', 'apply');
  const putBack = (id) => run(written('Anciens réglages remis sur'), 'Réglages non remis', 'putBack', selectedKey.value, id);
  const useVersion = (savedAt) => run(() => ({ tone: 'success', text: 'Ancienne version reprise.' }), 'Version non reprise', 'useVersion', savedAt);

  // === PAGE ===

  let lastRequest = 0;
  let pending = 0;
  /** Deux modifications rapprochées : seule la réponse à la dernière est affichée. */
  const showPage = async (method, ...args) => {
    const request = ++lastRequest;
    pending++;
    try {
      const next = await call(method, ...args);
      if (request === lastRequest) page.value = next;
    } finally {
      pending--;
    }
  };
  const loadPage = () => showPage('page').catch(err => {
    feedback.value = { tone: 'error', text: `Réglages illisibles : ${err.message}` };
  });
  const change = async (method, ...args) => {
    feedback.value = null;
    try {
      await showPage(method, ...args);
    } catch (err) {
      await loadPage(); // le contrôle reprend la valeur enregistrée
      feedback.value = { tone: 'error', text: `Modification non enregistrée : ${err.message}` };
    }
  };
  const edit = (id, value) => change('edit', id, value);
  const undo = (id) => change('undo', id);

  const choose = async (method, ...args) => {
    feedback.value = null;
    try {
      await call(method, ...args);
    } catch (err) {
      feedback.value = { tone: 'error', text: `Choix non enregistré : ${err.message}` };
    }
  };
  const setAutomatic = (on) => choose('setAutomatic', on);
  const setIncluded = (key, included) => choose('setExcluded', key, !included);
  const setSelectedIncluded = (included) => setIncluded(selectedKey.value, included);

  if (api) {
    api.onState((next) => { state.value = next; });
    call('getState').catch(err => console.error('[LolSettings]', err.message));
    readKeyboard().then(map => { keyboard.value = map; });
    watch(() => JSON.stringify(known.value), async (list) => {
      await call('setAccounts', JSON.parse(list)).catch(err => console.error('[LolSettings]', err.message));
      loadHistory();
    });
    // Le résultat affiché parlait du compte précédent
    watch([selectedKey, () => connected.value?.key], () => {
      feedback.value = null;
      loadHistory();
    });
    // « Mes réglages » ont changé : pris, repris, ou leurs modifications viennent d'être appliquées
    // (une réponse déjà attendue sera au moins aussi récente)
    watch(() => JSON.stringify(mine.value), () => { if (!pending) loadPage(); });
    watch(() => autoResult.value?.at, () => {
      const result = autoResult.value;
      if (!result) return;
      const { name } = splitRiotId(result.riotId);
      if (result.type === 'error') showToast(`Réglages non appliqués sur ${name} : ${result.error}`, 'error');
      else {
        const { tone, text } = written('Réglages appliqués sur')(result);
        showToast(text, tone === 'success' ? 'success' : 'info');
      }
      loadHistory();
    });
  }

  return reactive({
    available: !!api,
    connected, isSelected, busy, mine, automatic, autoResult, members, isSelectedIncluded, readOnlyFile, feedback, keyboard,
    blocked, applyBlocked, putBackBlocked, history, page,
    save, apply, putBack, useVersion, loadPage, edit, undo, setAutomatic, setIncluded, setSelectedIncluded
  });
}
