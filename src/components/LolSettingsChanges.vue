<template>
  <p v-if="!changes" class="changes">Changements non connus (ancienne version de Savana)</p>
  <div v-else class="changes">
    <p>{{ changes.count }} réglage{{ changes.count > 1 ? 's' : '' }} différent{{ changes.count > 1 ? 's' : '' }} {{ suffix }}</p>
    <p v-for="key in shown" :key="key">{{ key }}</p>
    <button v-if="changes.keys.length > LIMIT && !all" class="more" @click="all = true">
      Voir les {{ changes.keys.length - LIMIT }} autres touches
    </button>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';

const LIMIT = 4;
// changes : { count, keys: ['Sort 1 : A → Q'] }, ou null si inconnus
const props = defineProps({ changes: { type: Object, default: null }, suffix: { type: String, default: '' } });
const all = ref(false);
const shown = computed(() => (all.value ? props.changes.keys : props.changes.keys.slice(0, LIMIT)));
</script>

<style scoped>
.changes { color: var(--text-secondary); margin-top: 4px; }
.more { background: none; border: none; padding: 0; color: var(--text-primary); text-decoration: underline; cursor: pointer; }
</style>
