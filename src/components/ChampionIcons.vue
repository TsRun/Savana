<template>
  <ul class="champions">
    <li v-for="champion in champions" :key="champion.name" :title="`${champion.name}, ${Math.round(champion.winrate)} % de victoires`">
      <img v-if="!broken.has(champion.name)" :src="championIcon(champion.name)" :alt="champion.name" draggable="false" @error="broken.add(champion.name)">
      <span v-else class="initial">{{ champion.name[0] }}</span>
      <span v-if="showWinrate" :class="winTone(champion.winrate)">{{ Math.round(champion.winrate) }} %</span>
      <span v-else class="sr-only">{{ Math.round(champion.winrate) }} % de victoires</span>
    </li>
  </ul>
</template>

<script setup>
import { computed, reactive } from 'vue';
import { championIcon, topChampions, winTone } from '../utils/riot';

const props = defineProps({ stats: { type: Object, default: null }, showWinrate: Boolean });
const champions = computed(() => topChampions(props.stats));
const broken = reactive(new Set()); // image absente (champion plus récent que l'application)
</script>

<style scoped>
.champions { display: flex; gap: 5px; }
li { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-soft); white-space: nowrap; }
li:has(> :not(.sr-only):nth-child(2)) + li { margin-left: 8px; }
img, .initial { width: 34px; height: 34px; border-radius: var(--radius-s); }
.initial { display: grid; place-items: center; background: var(--surface-active); }
.is-good { color: var(--green); }
.is-bad { color: var(--red); }
</style>
