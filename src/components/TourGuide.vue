<template>
  <div class="tour" @keydown.esc="emit('finish')">
    <div class="spot" :style="spotStyle"></div>
    <section ref="card" class="card" role="dialog" aria-modal="true" :aria-labelledby="titleId" :aria-describedby="textId" tabindex="-1" :style="cardStyle" @keydown.tab.prevent="button.focus()">
      <h2 :id="titleId">Ne te déconnecte jamais dans Riot</h2>
      <p :id="textId" class="text">Ta session ne marcherait plus : passe par Options, puis « Se déconnecter de Riot ».</p>
      <div class="actions">
        <button ref="button" type="button" class="btn btn-main" @click="emit('finish')">Compris</button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref, useId } from 'vue';

const emit = defineEmits(['finish']);

const TARGET = '.options'; // le menu que la carte montre
const MARGIN = 6;
const GAP = 14;
const titleId = useId();
const textId = useId();
const card = ref(null);
const button = ref(null);
const spotStyle = ref({});
const cardStyle = ref({});

const place = () => {
  const box = document.querySelector(TARGET).getBoundingClientRect();
  const left = box.left - MARGIN;
  const bottom = box.bottom + MARGIN;
  spotStyle.value = { left: `${left}px`, top: `${box.top - MARGIN}px`, width: `${box.width + 2 * MARGIN}px`, height: `${box.height + 2 * MARGIN}px` };
  cardStyle.value = { left: `${Math.max(GAP, Math.min(left, innerWidth - card.value.offsetWidth - GAP))}px`, top: `${bottom + GAP}px` };
};

onMounted(() => {
  place();
  card.value.focus();
  window.addEventListener('resize', place);
});
onUnmounted(() => window.removeEventListener('resize', place));
</script>

<style scoped>
.tour { position: fixed; inset: 0; z-index: var(--z-tour); -webkit-app-region: no-drag; }
.spot { position: absolute; border-radius: var(--radius-l); box-shadow: 0 0 0 2px var(--green), 0 0 0 200vmax var(--backdrop); }
.card { position: absolute; width: 360px; padding: 20px; border-radius: var(--radius-l); background: var(--surface-active); box-shadow: var(--shadow-pop); }
.card:focus-visible { box-shadow: var(--shadow-pop); }
h2 { margin: 0 0 8px; font-size: 18px; }
.text { color: var(--text-soft); }
.actions { display: flex; justify-content: flex-end; margin-top: 18px; }
</style>
