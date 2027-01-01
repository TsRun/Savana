<template>
  <button type="button" role="switch" class="switch" :aria-checked="on" @click="emit('change', !on)"></button>
</template>

<script setup>
// Interrupteur : son nom vient de l'appelant (aria-label ou aria-labelledby)
defineProps({ on: { type: Boolean, required: true } });
const emit = defineEmits(['change']);
</script>

<style scoped>
.switch { flex: none; position: relative; width: 40px; height: 24px; border-radius: 12px; background: var(--line); transition: background-color var(--speed); }
.switch::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--text-soft);
  transition: translate var(--speed), background-color var(--speed);
}
.switch[aria-checked='true'] { background: var(--green-bg-hover); }
.switch[aria-checked='true']::after { translate: 16px; background: var(--green-text); }
.switch:disabled { opacity: 0.45; }
</style>
