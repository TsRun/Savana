<template>
  <p v-if="!changes" class="sub">Changements non connus</p>
  <p v-else-if="!changes.keys.length" class="sub">{{ plural(changes.count, 'réglage') }} différent{{ changes.count > 1 ? 's' : '' }}</p>
  <template v-else>
    <button v-if="changes.count > 1" type="button" class="sub" :aria-expanded="open" @click="open = !open">
      {{ keys[0] }}, et {{ plural(changes.count - 1, 'autre') }}
    </button>
    <p v-else class="sub">{{ keys[0] }}</p>
    <ul v-if="open" class="sub">
      <li v-for="key in keys.slice(1)" :key="key">{{ key }}</li>
      <li v-if="changes.count > keys.length">{{ plural(changes.count - keys.length, 'réglage') }} hors touches</li>
    </ul>
  </template>
</template>

<script setup>
import { computed, ref } from 'vue';
import { plural } from '../utils/dates';

// changes : { count, keys: ['Sort 1 : A → Q'] } entre ces réglages et ceux qui les ont remplacés, null si inconnus
const props = defineProps({ changes: { type: Object, default: null } });
const open = ref(false);
const keys = computed(() => props.changes.keys.map(key => key.replace(' → ', ' au lieu de ')));
</script>

<style scoped>
.sub { font-size: 12px; overflow-wrap: anywhere; }
button { text-align: left; border-radius: 3px; }
button:hover { color: var(--text-soft); text-decoration: underline; text-underline-offset: 3px; }
</style>
