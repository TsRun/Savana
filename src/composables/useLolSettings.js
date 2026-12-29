import { computed, ref, watch } from 'vue';

// Statut du moteur (electron/lolSettings/engine.cjs) -> texte de la barre latérale
const STATUS_TEXT = {
  idle: 'Aucun compte modèle',
  'lol-not-found': 'League of Legends introuvable',
  'lol-closed': 'En attente de LoL',
  'unknown-account': 'Compte absent de Savana, non modifié',
  'no-profile': 'Connecte le compte modèle à LoL',
  waiting: 'En attente du client LoL',
  applying: 'Application des réglages',
  synced: 'Réglages du modèle appliqués',
  excluded: 'Compte exclu, non modifié',
  'model-connected': 'Compte modèle connecté',
  'read-only': 'Fichier de réglages en lecture seule',
  error: 'Réglages non appliqués'
};

/**
 * Synchronisation des réglages LoL depuis un compte modèle.
 * @param {object} deps
 * @param {import('vue').Ref<Array>} deps.smurfs
 * @param {(options: object) => Promise<{action: string}>} deps.showConfirm
 * @param {(message: string, type?: string) => void} deps.showToast
 */
export function useLolSettings({ smurfs, showConfirm, showToast }) {
  const api = window.electronAPI?.lolSettings;
  const state = ref(null);

  const nameOf = (key) => smurfs.value.find(s => s.SessionKey === key)?.Pseudo || 'ce compte';

  const call = async (method, ...args) => {
    const res = await api[method](...args);
    if (res.success) state.value = res.state;
    else showToast(res.error, 'error');
    return res.success;
  };

  /** Bloc « Réglages LoL » de la barre latérale. null hors application de bureau. */
  const sidebarStatus = computed(() => {
    if (!state.value) return null;
    const { status, modelKey, readOnlyFile } = state.value;
    const problem = !!readOnlyFile || status === 'error' || status === 'lol-not-found';
    return {
      text: readOnlyFile ? STATUS_TEXT['read-only'] : STATUS_TEXT[status],
      hint: readOnlyFile
        ? `LoL ne peut rien enregistrer tant que ce fichier est en lecture seule : ${readOnlyFile}. Clic droit, Propriétés, décocher « Lecture seule ».`
        : modelKey
          ? `Compte modèle : ${nameOf(modelKey)}`
          : 'Clique sur une carte, puis « Prendre comme modèle » : ses réglages LoL seront appliqués à tes autres comptes.',
      tone: problem ? 'warning' : ['synced', 'model-connected'].includes(status) ? 'success' : 'neutral'
    };
  });

  /** Ce qu'une carte de compte doit afficher, ou null hors application de bureau. */
  const cardSettings = (smurf) => {
    const key = smurf?.SessionKey;
    if (!state.value || !key) return null;
    const account = state.value.accounts[key] || {};
    return {
      isModel: state.value.modelKey === key,
      hasModel: !!state.value.modelKey,
      profileReady: !!state.value.profileSavedAt,
      excluded: !!account.excluded,
      restorePending: !!account.restorePending,
      hasOriginal: !!account.hasOriginal,
      last: account.last || null
    };
  };

  const setModel = async (smurf) => {
    const { action } = await showConfirm({
      title: 'Compte modèle',
      message: `Les réglages LoL de ${smurf.Pseudo} (raccourcis, interface, caméra, souris, son) seront appliqués à tes autres comptes à chaque connexion.\n\nLeurs réglages actuels sont sauvegardés avant la première application. Pour protéger un compte, exclus-le depuis sa carte.`,
      confirmText: 'Prendre comme modèle',
      type: 'info'
    });
    if (action === 'confirm' && await call('setModel', smurf.SessionKey) && !state.value.profileSavedAt) {
      showToast('Connecte ce compte à LoL pour lire ses réglages', 'info');
    }
  };

  const restore = async (smurf) => {
    const { action } = await showConfirm({
      title: "Réglages d'origine",
      message: `${smurf.Pseudo} retrouvera ses réglages LoL d'avant la première synchronisation, puis sera exclu.\n\nSi ce compte n'est pas connecté à LoL, ce sera fait à sa prochaine connexion.`,
      confirmText: 'Restaurer',
      type: 'warning'
    });
    if (action === 'confirm') await call('restore', smurf.SessionKey);
  };

  const onAction = (action, smurf) => {
    if (action === 'set-model') return setModel(smurf);
    if (action === 'unset-model') return call('setModel', null);
    if (action === 'restore') return restore(smurf);
    return call('setExcluded', smurf.SessionKey, action === 'exclude');
  };

  const onNotice = ({ type, key, refused }) => {
    const name = nameOf(key);
    if (type === 'profile-saved') showToast(`Réglages LoL de ${name} enregistrés comme modèle`, 'success');
    if (type === 'synced' || type === 'restored') {
      const done = type === 'synced' ? `Réglages LoL appliqués à ${name}` : `Réglages d'origine rendus à ${name}`;
      showToast(refused ? `${done}, sauf ${refused} refusé(s) par LoL` : done, refused ? 'warning' : 'success');
    }
    if (type === 'backup-failed') showToast(`Sauvegarde impossible : réglages LoL de ${name} non modifiés`, 'error');
    if (type === 'failed') showToast(`Réglages LoL non appliqués à ${name}`, 'error');
  };

  if (api) {
    api.onState((next) => { state.value = next; });
    api.onNotice(onNotice);
    call('getState');
    // Le moteur ne touche qu'aux comptes de cette liste
    watch(
      () => JSON.stringify(smurfs.value.map(s => ({ key: s.SessionKey, puuid: s.PUUID, riotId: s.Pseudo }))),
      (accounts) => call('setAccounts', JSON.parse(accounts))
    );
  }

  const forget = (key) => (api && key ? call('forget', key) : undefined);

  return { sidebarStatus, cardSettings, onAction, forget };
}
