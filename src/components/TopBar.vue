<template>
  <header class="topbar">
    <img class="logo" src="/SavanaLogo.jpg" alt="Savana" draggable="false">
    <nav aria-label="Pages">
      <button v-for="tab in TABS" :key="tab.id" type="button" class="tab" :aria-current="view === tab.id ? 'page' : undefined" @click="view = tab.id">{{ tab.label }}</button>
    </nav>

    <label class="search">
      <AppIcon name="search" :size="15" />
      <input v-model="search" type="search" :placeholder="current.searchLabel" :aria-label="current.searchLabel" spellcheck="false">
    </label>

    <span class="space"></span>

    <button v-if="update?.status === 'ready'" type="button" class="bar-btn update" @click="emit('install')">Installer la mise à jour</button>
    <span v-else-if="update" class="update sub" role="status">Mise à jour {{ update.percent || 0 }} %</span>

    <label v-if="view !== 'settings'" class="bar-btn queue">
      <select :value="queue" aria-label="File classée" @change="emit('queue', $event.target.value)">
        <option v-for="(label, id) in QUEUES" :key="id" :value="id">{{ label }}</option>
      </select>
      <AppIcon name="chevron" :size="14" />
    </label>
    <button v-if="view !== 'settings'" type="button" class="bar-btn icon" :disabled="refreshing" aria-label="Actualiser" data-tip="Actualiser (Ctrl+R)" @click="emit('refresh')">
      <AppIcon name="sync" :class="{ spin: refreshing }" />
    </button>
    <OptionsMenu @tour="emit('tour')" />
    <button v-if="view !== 'settings'" type="button" class="bar-btn add" @click="emit('add')"><AppIcon name="plus" />Ajouter</button>

    <div v-if="windowButtons" class="window">
      <button type="button" aria-label="Réduire" @click="windowButtons.minimizeWindow()"><AppIcon name="minimize" :size="14" /></button>
      <button type="button" aria-label="Agrandir" @click="windowButtons.maximizeWindow()"><AppIcon name="maximize" :size="12" /></button>
      <button type="button" aria-label="Fermer" @click="windowButtons.closeWindow()"><AppIcon name="close" :size="14" /></button>
    </div>
  </header>
</template>

<script setup>
import { computed } from 'vue';
import AppIcon from './AppIcon.vue';
import OptionsMenu from './OptionsMenu.vue';
import { useAccounts } from '../composables/useAccounts';
import { QUEUES } from '../utils/riot';

// Sert aussi de barre de titre : la fenêtre se déplace en la tirant
defineProps({ refreshing: Boolean, update: { type: Object, default: null } });
const emit = defineEmits(['queue', 'refresh', 'add', 'tour', 'install']);
const view = defineModel('view', { type: String, required: true });

const { desktop, queue, search } = useAccounts();

const TABS = [
  { id: 'accounts', label: 'Comptes', searchLabel: 'Chercher un compte' },
  { id: 'friends', label: 'Amis', searchLabel: 'Chercher un ami' },
  ...(desktop?.lolSettings ? [{ id: 'settings', label: 'Réglages LoL', searchLabel: 'Chercher un réglage' }] : [])
];
const current = computed(() => TABS.find(t => t.id === view.value));
// Linux garde les boutons de son gestionnaire de fenêtres
const windowButtons = desktop && desktop.platform !== 'linux' ? desktop : null;
</script>

<style scoped>
.topbar {
  position: relative;
  z-index: var(--z-menu);
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  height: var(--topbar-height);
  padding: 0 20px;
  background: var(--surface);
  -webkit-app-region: drag;
}
.topbar :deep(:is(button, label, .menu)) { -webkit-app-region: no-drag; }
.logo { width: 26px; height: 26px; margin-right: 14px; border-radius: var(--radius-s); }
nav { display: flex; gap: 6px; }
.tab { padding: 7px 14px; border-radius: var(--radius); font-weight: 500; line-height: 20px; color: var(--text-quiet); }
.tab:hover { color: var(--text); }
.tab[aria-current] { background: var(--surface-active); color: var(--text-strong); }
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 1 250px;
  min-width: 150px;
  height: 34px;
  margin-left: 22px;
  padding: 0 11px;
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--text-muted);
}
.search:has(:focus-visible) { box-shadow: var(--focus-ring); }
.search input { flex: 1; min-width: 0; background: none; border: 0; color: var(--text); }
.search input:focus-visible { box-shadow: none; }
.search input::-webkit-search-cancel-button { filter: grayscale(1) brightness(2); }
.search svg { flex: none; }
.space { flex: 1; }
.topbar :deep(.bar-btn) {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  border-radius: var(--radius);
  color: var(--text-soft);
  white-space: nowrap;
}
.topbar :deep(.bar-btn:hover:not(:disabled)) { background: var(--surface-active); color: var(--text); }
.topbar :deep(.bar-btn[aria-expanded='true']) { background: var(--surface-active); }
.queue { position: relative; padding: 0 !important; cursor: pointer; }
.queue select { appearance: none; height: 34px; padding: 0 28px 0 12px; border: 0; border-radius: var(--radius); background: none; cursor: pointer; }
.queue select option { background: var(--surface-active); color: var(--text); }
.queue svg { position: absolute; right: 9px; pointer-events: none; }
.topbar :deep(.icon) { padding: 0 10px; }
.topbar .add { background: var(--surface-active); color: var(--text); font-weight: 500; }
.topbar .add:hover:not(:disabled) { background: var(--line); }
.topbar .update { color: var(--green); white-space: nowrap; }
.window { display: flex; align-items: center; gap: 2px; margin: 0 -9px 0 9px; }
.window button { display: grid; place-items: center; width: 32px; height: 32px; border-radius: var(--radius-s); opacity: 0.6; }
.window button:hover { opacity: 1; background: var(--surface-active); }
</style>
