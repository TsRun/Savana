import { ref } from 'vue';

// Une seule fenêtre de confirmation à la fois, affichée par ConfirmDialog.vue
const dialog = ref(null);
let resolveDialog = null;

/**
 * Ouvre la fenêtre et attend la réponse.
 * @param {object} options title, message, confirmText, cancelText, thirdText, error, type ('info' | 'danger'),
 *   inputs [{ key, label, type, placeholder, value }], locked (Échap et clic dehors sans effet)
 * @returns {Promise<{ action: 'confirm'|'cancel'|'third', data: object }>}
 */
function showConfirm(options) {
  answer('cancel');
  return new Promise(resolve => {
    resolveDialog = resolve;
    const inputs = options.inputs || [];
    dialog.value = {
      confirmText: 'Confirmer', cancelText: 'Annuler', thirdText: '', message: '', error: '', type: 'info', locked: false,
      ...options,
      inputs,
      values: Object.fromEntries(inputs.map(i => [i.key, i.value || '']))
    };
  });
}

/** Ferme la fenêtre avec une réponse et les champs saisis. Sans effet si rien n'est ouvert. */
function answer(action) {
  if (!dialog.value) return;
  const data = { ...dialog.value.values };
  const resolve = resolveDialog;
  resolveDialog = null;
  dialog.value = null;
  resolve({ action, data });
}

const confirmed = async (options) => (await showConfirm(options)).action === 'confirm';

export const useConfirm = () => ({ dialog, showConfirm, confirmed, answer });
