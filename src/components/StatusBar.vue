<template>
  <div v-if="message" class="status" role="status">
    <AppIcon name="sync" class="spin" />
    <span class="text ellipsis">{{ text }}</span>
    <progress v-if="step" :value="step.done" :max="step.total" :aria-label="`Compte ${step.done} sur ${step.total}`"></progress>
    <button v-if="redoingAll" type="button" class="btn-text" @click="stopRedoAll">Tout arrêter</button>
    <button v-else-if="opening" type="button" class="btn-text" @click="stopOpening">Arrêter</button>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { useSessions } from '../composables/useSessions';

// Ce que fait Riot en ce moment : fermeture, ouverture, attente (messages d'electron/main.cjs)
const { redoingAll, stopRedoAll, opening, stopOpening } = useSessions();
const message = ref('');

window.electronAPI?.onLaunchStatus?.(({ status, message: next }) => {
  message.value = status === 'loading' ? next || 'Chargement...' : '';
});

// « [2/9] Zephyr : Ouverture de Riot... » pendant la reconnexion de tous les comptes
const step = computed(() => {
  const found = message.value.match(/^\[(\d+)\/(\d+)\]/);
  return found && { done: Number(found[1]), total: Number(found[2]) };
});
const text = computed(() => message.value.replace(/^\[(\d+)\/(\d+)\]/, '$1 sur $2,'));
</script>

<style scoped>
.status {
  position: fixed;
  left: 50%;
  bottom: 20px;
  translate: -50% 0;
  z-index: var(--z-status);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: calc(100vw - 40px);
  padding: 12px 16px;
  border-radius: var(--radius-l);
  background: var(--surface-active);
  box-shadow: var(--shadow-pop);
}
.status > svg { flex: none; color: var(--green); }
progress { appearance: none; width: 110px; height: 4px; border: 0; border-radius: 2px; overflow: hidden; background: var(--line); }
progress::-webkit-progress-bar { background: var(--line); }
progress::-webkit-progress-value { background: var(--green); }
.btn-text { color: var(--text-soft); }
</style>
