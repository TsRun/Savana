<template>
  <div class="empty">
    <h2>{{ title }}</h2>
    <p v-if="text" class="hint">{{ text }}</p>
    <slot />
  </div>
</template>

<script setup>
defineProps({ title: { type: String, required: true }, text: { type: String, default: '' } });
</script>

<style scoped>
.empty { margin: auto; display: grid; justify-items: center; gap: 8px; max-width: 380px; padding: 24px; text-align: center; }
h2 { font-size: 18px; }
p { overflow-wrap: anywhere; }
.empty :deep(.btn) { margin-top: 10px; }
</style>
