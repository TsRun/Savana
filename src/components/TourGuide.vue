<template>
  <div class="tour" @keydown.esc="emit('finish')">
    <div v-if="target" class="spot" :style="spotStyle"></div>
    <div v-else class="shade"></div>
    <section ref="card" class="card" role="dialog" aria-modal="true" :aria-labelledby="id" tabindex="-1" :style="cardStyle" @keydown.tab="keepFocus">
      <p class="sub">{{ index + 1 }} sur {{ steps.length }}</p>
      <h2 :id="id">{{ step.title }}</h2>
      <p class="text">{{ step.text }}</p>
      <div class="actions">
        <button v-if="!last" type="button" class="btn-text" @click="emit('finish')">Passer la visite</button>
        <button v-if="index" type="button" class="btn btn-plain" @click="index--">Précédent</button>
        <button type="button" class="btn btn-main" @click="last ? emit('finish') : index++">{{ last ? 'Terminer' : 'Suivant' }}</button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue';

const emit = defineEmits(['finish']);

// target : ce que l'étape montre. Absent de l'écran (aucun compte, version web) : l'étape est passée.
const STEPS = [
  { title: 'Bienvenue dans Savana', text: 'Tous tes comptes League of Legends, avec leur rang et leurs identifiants. En quelques étapes, voici l\'essentiel.' },
  { target: '.topbar .add', title: 'Ajouter un compte', text: 'Connecte-toi au compte dans Riot en cochant « Rester connecté », puis ajoute-le ici : Savana enregistre sa session.' },
  { target: '.row .action', title: 'Se connecter en un clic', text: 'Savana ferme Riot, remet la session du compte et ouvre LoL. Une vieille session marche parfois encore : essaie. Si Riot la refuse, le bouton te dit de la refaire.' },
  { target: '.options', title: 'Ne te déconnecte jamais dans Riot ou dans LoL', text: 'La session enregistrée ne marcherait plus. Pour quitter un compte, passe par Options, puis « Se déconnecter de Riot ».' },
  { target: '.panel', title: 'Le compte sélectionné', text: 'Copie ou modifie ses identifiants, garde des notes, et retrouve ses statistiques. C\'est aussi ici que tu supprimes un compte.' },
  { target: '.settings', title: 'Tes réglages LoL partout', text: 'Enregistre les réglages d\'un compte, puis applique-les à un autre quand il est connecté à LoL. Les anciens réglages peuvent toujours être remis.' }
];
const steps = STEPS.filter(s => !s.target || document.querySelector(s.target));

const id = useId();
const card = ref(null);
const index = ref(0);
const step = computed(() => steps[index.value]);
const last = computed(() => index.value === steps.length - 1);

const MARGIN = 6;
const GAP = 14;
const target = ref(null); // cadre de l'élément montré, dans la fenêtre
const cardStyle = ref({});

const spotStyle = computed(() => ({
  left: `${target.value.left}px`, top: `${target.value.top}px`, width: `${target.value.width}px`, height: `${target.value.height}px`
}));

const place = async () => {
  const element = step.value.target && document.querySelector(step.value.target);
  if (!element) {
    target.value = null;
    cardStyle.value = { left: '50%', top: '50%', translate: '-50% -50%' };
  } else {
    element.scrollIntoView({ block: 'nearest' });
    const box = element.getBoundingClientRect();
    const left = Math.max(MARGIN, box.left - MARGIN);
    const top = Math.max(MARGIN, box.top - MARGIN);
    const right = Math.min(innerWidth - MARGIN, box.right + MARGIN);
    const bottom = Math.min(innerHeight - MARGIN, box.bottom + MARGIN);
    target.value = { left, top, width: right - left, height: bottom - top };
    await nextTick();
    const { offsetWidth: width, offsetHeight: height } = card.value;
    const fitsBelow = bottom + GAP + height < innerHeight - GAP;
    const x = fitsBelow ? Math.min(left, innerWidth - width - GAP) : left - width - GAP;
    const y = fitsBelow ? bottom + GAP : Math.min(Math.max(top, GAP), innerHeight - height - GAP);
    cardStyle.value = { left: `${Math.max(GAP, x)}px`, top: `${y}px` };
  }
  await nextTick();
  card.value?.focus();
};

const keepFocus = (event) => {
  const buttons = [...card.value.querySelectorAll('button')];
  const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
  if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === card.value)) return;
  event.preventDefault();
  (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
};

watch(index, place);
onMounted(() => {
  place();
  window.addEventListener('resize', place);
});
onUnmounted(() => window.removeEventListener('resize', place));
</script>

<style scoped>
.tour { position: fixed; inset: 0; z-index: var(--z-tour); -webkit-app-region: no-drag; }
.shade { position: absolute; inset: 0; background: var(--backdrop); }
.spot { position: absolute; border-radius: var(--radius-l); box-shadow: 0 0 0 2px var(--green), 0 0 0 200vmax var(--backdrop); }
.card { position: absolute; width: 360px; padding: 20px; border-radius: var(--radius-l); background: var(--surface-active); box-shadow: var(--shadow-pop); }
.card:focus-visible { box-shadow: var(--shadow-pop); }
.card .sub { color: var(--text-quiet); }
h2 { margin: 4px 0 8px; font-size: 18px; }
.text { color: var(--text-soft); }
.actions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 18px; }
.actions .btn-text { margin-right: auto; color: var(--text-soft); }
.actions .btn-plain { background: var(--line); }
</style>
