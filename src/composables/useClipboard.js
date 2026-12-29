import { useToasts } from './useToasts';

const { showToast } = useToasts();

const writeText = (text) => (window.electronAPI?.writeToClipboard
  ? window.electronAPI.writeToClipboard(text)
  : navigator.clipboard.writeText(text));

/** @param {string} label nom de ce qui est copié, accordé : « Identifiant copié » */
async function copy(text, label) {
  try {
    if (!text) return showToast('Rien à copier', 'error');
    await writeText(text);
    showToast(label, 'success');
  } catch {
    showToast('Copie impossible', 'error');
  }
}

export const useClipboard = () => ({ copy, writeText });
