import { ref } from 'vue';

const toasts = ref([]);
let nextId = 1;

/** @param {'info'|'success'|'error'} type */
function showToast(message, type = 'info') {
  const id = nextId++;
  toasts.value.push({ id, message, type });
  setTimeout(() => { toasts.value = toasts.value.filter(t => t.id !== id); }, type === 'error' ? 6000 : 3000);
}

export const useToasts = () => ({ toasts, showToast });
