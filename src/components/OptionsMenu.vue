<template>
  <div ref="root" class="options" @keydown="onKeydown" @focusout="onFocusout">
    <button ref="trigger" type="button" class="bar-btn icon" aria-haspopup="menu" aria-label="Options" data-tip="Options" :aria-expanded="open" @click="toggle">
      <AppIcon name="options" />
    </button>
    <ul v-if="open" class="menu" role="menu" aria-label="Options">
      <template v-for="(item, i) in items" :key="item.label">
        <li v-if="item.separated" role="separator"></li>
        <li role="none">
          <button :ref="el => { buttons[i] = el }" type="button" role="menuitem" tabindex="-1" :disabled="item.disabled" @click="choose(item)">{{ item.label }}</button>
        </li>
      </template>
    </ul>
    <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onFile">
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { useAccounts } from '../composables/useAccounts';
import { useDataFiles } from '../composables/useDataFiles';
import { useRiotKey } from '../composables/useRiotKey';
import { useSessions } from '../composables/useSessions';

const emit = defineEmits(['tour']);
const { desktop } = useAccounts();
const { exportData, importData } = useDataFiles();
const { editRiotKey } = useRiotKey();
const { redoingAll, redoAllSessions, signOut } = useSessions();

const root = ref(null);
const trigger = ref(null);
const fileInput = ref(null);
const buttons = [];
const open = ref(false);

const items = computed(() => [
  { label: 'Exporter les données', run: exportData },
  { label: 'Importer les données', run: () => fileInput.value.click() },
  { label: 'Clé API Riot', run: editRiotKey },
  { label: 'Revoir la visite guidée', run: () => emit('tour') },
  ...(desktop ? [
    { label: 'Refaire toutes les sessions', run: redoAllSessions, disabled: redoingAll.value, separated: true },
    { label: 'Se déconnecter de Riot', run: signOut, disabled: redoingAll.value }
  ] : [])
]);

const toggle = async () => {
  open.value = !open.value;
  if (!open.value) return;
  await nextTick();
  buttons[0]?.focus();
};
const close = () => {
  open.value = false;
  trigger.value.focus();
};
const choose = (item) => {
  close();
  item.run();
};

const onKeydown = (event) => {
  if (!open.value) return;
  if (event.key === 'Escape') return close();
  const active = buttons.filter(b => b && !b.disabled);
  const at = active.indexOf(document.activeElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  active.at(next % active.length).focus();
};
const onFocusout = (event) => { if (event.relatedTarget && !root.value.contains(event.relatedTarget)) open.value = false; };
const onOutside = (event) => { if (!root.value.contains(event.target)) open.value = false; };
onMounted(() => window.addEventListener('mousedown', onOutside));
onUnmounted(() => window.removeEventListener('mousedown', onOutside));

const onFile = (event) => {
  const [file] = event.target.files;
  event.target.value = ''; // permet de rechoisir le même fichier
  if (file) importData(file);
};
</script>

<style scoped>
.options { position: relative; }
.menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: var(--z-menu);
  min-width: 232px;
  padding: 6px;
  border-radius: var(--radius-l);
  background: var(--surface-active);
  box-shadow: var(--shadow-pop);
}
.menu button { width: 100%; padding: 8px 10px; border-radius: var(--radius-s); text-align: left; white-space: nowrap; }
.menu button:hover:enabled { background: var(--line); }
.menu button:disabled { color: var(--text-muted); }
[role='separator'] { height: 1px; margin: 6px 10px; background: var(--line); }
</style>
