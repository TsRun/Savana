<template>
  <span class="emblem" :style="{ width: `${size}px`, height: `${size}px` }">
    <img v-if="tier" :src="rankIcon(tier)" alt="">
    <span v-else class="unranked"></span>
  </span>
</template>

<script setup>
import { rankIcon } from '../utils/riot';
// tier vide : non classé. Le rang est toujours écrit à côté, l'image n'a pas de texte.
defineProps({ tier: { type: String, default: '' }, size: { type: Number, default: 46 } });
</script>

<style scoped>
.emblem { flex: none; display: grid; place-items: center; overflow: hidden; }
.emblem img { width: 122%; }
.unranked { box-sizing: content-box; width: 40%; height: 40%; border: 2px dashed var(--text); opacity: 0.3; rotate: 45deg; }
</style>
