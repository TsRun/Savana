<template>
  <AppDialog v-if="dialog" :key="dialog.title + dialog.error" :title="dialog.title" :locked="dialog.locked" @close="answer('cancel')">
    <form @submit.prevent="answer('confirm')">
      <p class="message">{{ dialog.message }}</p>
      <p v-if="dialog.error" class="is-bad" role="alert">{{ dialog.error }}</p>

      <div v-for="(input, i) in dialog.inputs" :key="input.key" class="field">
        <label :for="`${id}-${input.key}`">{{ input.label }}</label>
        <div class="field-box">
          <input :id="`${id}-${input.key}`" v-model="dialog.values[input.key]" :autofocus="i === 0" autocomplete="off" spellcheck="false"
            :type="input.type === 'password' && !shown.has(input.key) ? 'password' : 'text'" :placeholder="input.placeholder">
          <button v-if="input.type === 'password'" type="button" class="btn-icon" :aria-pressed="shown.has(input.key)"
            :aria-label="shown.has(input.key) ? 'Masquer' : 'Afficher'" @click="toggle(input.key)">
            <AppIcon :name="shown.has(input.key) ? 'eyeOff' : 'eye'" />
          </button>
          <button v-if="SHORTCUTS[input.key]" type="button" class="btn-icon" :title="`Copier (${SHORTCUTS[input.key]})`"
            :aria-label="`Copier : ${input.label}`" @click="copyValue(input.key)">
            <AppIcon :name="copied === input.key ? 'check' : 'copy'" :class="{ 'is-good': copied === input.key }" />
          </button>
        </div>
      </div>
      <p v-if="hasCredentials" class="sub">Ctrl+U copie l'identifiant et Ctrl+P le mot de passe, même depuis Riot.</p>
      <p class="sr-only" role="status">{{ copied ? 'Copié' : '' }}</p>

      <div class="actions">
        <button v-if="dialog.thirdText" type="button" class="btn-text third" @click="answer('third')">{{ dialog.thirdText }}</button>
        <button type="button" class="btn btn-plain" :autofocus="dialog.type === 'danger' && !dialog.inputs.length" @click="answer('cancel')">{{ dialog.cancelText }}</button>
        <button type="submit" class="btn" :class="dialog.type === 'danger' ? 'btn-danger' : 'btn-main'" :autofocus="dialog.type !== 'danger' && !dialog.inputs.length">
          {{ dialog.confirmText }}
        </button>
      </div>
    </form>
  </AppDialog>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, useId, watch } from 'vue';
import AppDialog from './AppDialog.vue';
import AppIcon from './AppIcon.vue';
import { useConfirm } from '../composables/useConfirm';
import { useClipboard } from '../composables/useClipboard';

const { dialog, answer } = useConfirm();
const { writeText } = useClipboard();
const id = useId();
const shown = reactive(new Set());

const SHORTCUTS = { username: 'Ctrl+U', password: 'Ctrl+P' };
const FIELD_OF_KEY = { u: 'username', p: 'password' };
// L'export et l'import ont un mot de passe sans identifiant : pas de raccourcis de copie
const hasCredentials = computed(() => !!dialog.value?.inputs.some(i => i.key === 'username'));

const toggle = (key) => (shown.has(key) ? shown.delete(key) : shown.add(key));

const copied = ref('');
let copiedTimer;
const copyValue = async (key) => {
  const value = dialog.value?.values[key];
  if (!value) return;
  await writeText(value);
  copied.value = key;
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => { copied.value = ''; }, 1200);
};

const onKeydown = (event) => {
  const key = (event.ctrlKey || event.metaKey) && FIELD_OF_KEY[event.key.toLowerCase()];
  if (!key || !hasCredentials.value) return;
  event.preventDefault();
  copyValue(key);
};

// Quand le focus est dans Riot, Electron capte les mêmes raccourcis tant que la fenêtre est ouverte
watch(hasCredentials, (active) => window.electronAPI?.setCopyShortcuts?.(active));
watch(dialog, () => shown.clear());

let stopGlobalShortcut;
onMounted(() => {
  window.addEventListener('keydown', onKeydown, true);
  stopGlobalShortcut = window.electronAPI?.onCopyShortcut?.((key) => { if (hasCredentials.value) copyValue(key); });
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown, true);
  stopGlobalShortcut?.();
});
</script>

<style scoped>
form { display: grid; gap: 14px; }
.message { color: var(--text-soft); white-space: pre-line; overflow-wrap: anywhere; }
.actions { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
.third { margin: 0 auto 0 -6px; }
</style>
