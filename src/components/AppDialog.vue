<template>
  <dialog ref="element" class="dialog" :aria-labelledby="titleId"
    @cancel.prevent="dismiss" @keydown.esc.prevent.stop="dismiss" @mousedown.self="dismiss" @close="onNativeClose">
    <div class="content">
      <header>
        <h2 :id="titleId">{{ title }}</h2>
        <button v-if="!locked" type="button" class="btn-icon" aria-label="Fermer" @click="dismiss"><AppIcon name="close" /></button>
      </header>
      <slot />
    </div>
  </dialog>
</template>

<script setup>
import { onMounted, ref, useId } from 'vue';
import AppIcon from './AppIcon.vue';

// Fenêtre modale : <dialog> natif, qui garde le focus à l'intérieur et le rend en se fermant.
// À monter avec v-if. locked : Échap et clic dehors sans effet.
const props = defineProps({ title: { type: String, required: true }, locked: Boolean });
const emit = defineEmits(['close']);

const titleId = useId();
const element = ref(null);
const dismiss = () => { if (!props.locked) emit('close'); };
// Chromium peut fermer la fenêtre malgré tout au deuxième Échap
const onNativeClose = () => (props.locked ? element.value?.showModal() : emit('close'));

onMounted(() => element.value.showModal());
</script>

<style scoped>
.dialog {
  width: 440px;
  max-width: calc(100vw - 48px);
  /* Ne passe jamais sous la barre du haut, qui déplace la fenêtre */
  max-height: calc(100vh - 2 * var(--topbar-height) - 24px);
  margin: auto;
  padding: 0;
  border: 0;
  border-radius: var(--radius-l);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-pop);
  overflow-y: auto;
}
.dialog::backdrop { background: var(--backdrop); }
.dialog[open] { animation: appear var(--speed) ease-out; }
@keyframes appear { from { opacity: 0; translate: 0 6px; } }
.content { padding: 22px; }
header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
h2 { font-size: 18px; overflow-wrap: anywhere; }
header .btn-icon { margin: -4px -6px 0 0; }
</style>
