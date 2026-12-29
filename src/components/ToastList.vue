<template>
  <TransitionGroup tag="ul" name="toast" class="toasts" role="status" aria-live="polite">
    <li v-for="toast in toasts" :key="toast.id" :class="toast.type">{{ toast.message }}</li>
  </TransitionGroup>
</template>

<script setup>
import { useToasts } from '../composables/useToasts';
const { toasts } = useToasts();
</script>

<style scoped>
.toasts { position: fixed; left: 20px; bottom: 20px; z-index: var(--z-toast); display: grid; justify-items: start; gap: 8px; max-width: min(460px, calc(100vw - 40px)); pointer-events: none; }
li {
  padding: 10px 14px;
  border-radius: var(--radius-m);
  background: var(--surface-active);
  color: var(--text);
  box-shadow: var(--shadow-pop);
  overflow-wrap: anywhere;
  white-space: pre-line;
}
.success { color: var(--green-text); }
.error { background: var(--red-bg); color: var(--text); }
.toast-enter-active, .toast-leave-active { transition: opacity var(--speed), translate var(--speed); }
.toast-enter-from, .toast-leave-to { opacity: 0; translate: 0 6px; }
</style>
