<template>
  <section class="settings">
    <h3>Réglages LoL</h3>
    <p :id="hintId" class="hint">{{ lol.isSelected ? `${name} est connecté à LoL.` : lol.applyBlocked }}</p>
    <p v-if="lol.readOnlyFile" class="hint is-warning">
      LoL ne peut rien enregistrer, ce fichier est en lecture seule : {{ lol.readOnlyFile }}. Clic droit, Propriétés, décoche « Lecture seule ».
    </p>

    <button type="button" class="btn btn-main btn-wide" :disabled="!!lol.applyBlocked || !!lol.busy" :aria-describedby="hintId" @click="lol.apply()">
      {{ lol.busy === 'apply' ? 'Application en cours' : 'Appliquer mes réglages' }}
    </button>
    <p v-if="lol.isSelected && lol.applyBlocked" class="hint">{{ lol.applyBlocked }}</p>
    <p v-if="lol.feedback" class="hint" :class="TONES[lol.feedback.tone]" role="status">{{ lol.feedback.text }}</p>

    <h4>Mes réglages</h4>
    <p class="hint">{{ lol.mine ? `Pris sur ${splitRiotId(lol.mine.riotId).name}. ${momentLabel(lol.mine.savedAt)}.` : 'Rien d\'enregistré pour le moment.' }}</p>
    <button type="button" class="btn-text is-good" :disabled="!!lol.saveBlocked || !!lol.busy" :aria-describedby="hintId" @click="lol.save()">
      {{ lol.busy === 'save' ? 'Enregistrement en cours' : 'Enregistrer les réglages de ce compte' }}
    </button>
    <p v-if="lol.isSelected && lol.saveBlocked && lol.saveBlocked !== lol.applyBlocked" class="hint">{{ lol.saveBlocked }}</p>
    <template v-if="lol.mine?.previous.length">
      <button type="button" class="btn-text" :aria-expanded="versionsOpen" @click="versionsOpen = !versionsOpen">
        {{ versionsOpen ? 'Masquer' : 'Voir' }} les versions précédentes ({{ lol.mine.previous.length }})
      </button>
      <ul v-if="versionsOpen">
        <li v-for="version in lol.mine.previous" :key="version.savedAt">
          <div class="entry">
            <p class="when">{{ momentLabel(version.savedAt) }}</p>
            <p class="sub">Pris sur {{ splitRiotId(version.riotId).name }}</p>
            <LolSettingsChanges :changes="version.changes" />
          </div>
          <button type="button" class="btn-text is-good" :disabled="!!lol.busy" @click="lol.useVersion(version.savedAt)">Reprendre</button>
        </li>
      </ul>
    </template>

    <h4>Anciens réglages</h4>
    <p v-if="!lol.history.length" class="hint">Savana n'a encore rien changé sur ce compte.</p>
    <p v-else-if="lol.isSelected && lol.putBackBlocked && lol.putBackBlocked !== lol.applyBlocked" class="hint">{{ lol.putBackBlocked }}</p>
    <ul v-if="lol.history.length">
      <li v-for="entry in entries" :key="entry.id">
        <div class="entry">
          <p class="when">{{ entry.id === 'original' ? `D'origine, ${dayLabel(entry.savedAt)}` : momentLabel(entry.savedAt) }}</p>
          <LolSettingsChanges :changes="entry.changes" />
        </div>
        <button type="button" class="btn-text is-good" :disabled="!!lol.putBackBlocked || !!lol.busy" :title="lol.putBackBlocked"
          :aria-describedby="hintId" @click="lol.putBack(entry.id)">Remettre</button>
      </li>
    </ul>
    <button v-if="lol.history.length > SHORT + 1" type="button" class="btn-text" :aria-expanded="allShown" @click="allShown = !allShown">
      {{ allShown ? 'En voir moins' : `Voir les ${lol.history.length - SHORT - 1} autres` }}
    </button>
  </section>
</template>

<script setup>
import { computed, ref, useId } from 'vue';
import LolSettingsChanges from './LolSettingsChanges.vue';
import { splitRiotId } from '../utils/riot';
import { dayLabel, momentLabel } from '../utils/dates';

// lol : résultat de useLolSettings, déjà limité au compte affiché
const props = defineProps({ lol: { type: Object, required: true }, name: { type: String, required: true } });

const TONES = { success: 'is-good', warning: 'is-warning', error: 'is-bad' };
const SHORT = 2; // les plus récents, plus les réglages d'origine
const hintId = useId();
const versionsOpen = ref(false);
const allShown = ref(false);
const entries = computed(() => {
  const all = props.lol.history;
  return allShown.value || all.length <= SHORT + 1 ? all : [...all.slice(0, SHORT), all.at(-1)];
});
</script>

<style scoped>
.settings { padding-top: 18px; border-top: 1px solid var(--line); }
h3 { font-size: 15.5px; }
h3 + .hint { margin-top: 2px; }
.btn-wide { margin: 12px 0 8px; }
h4 { margin: 18px 0 6px; font-size: 13px; font-weight: 500; color: var(--text-quiet); }
.hint { overflow-wrap: anywhere; }
.hint.is-good { color: var(--green); }
.hint.is-warning { color: var(--amber); }
.hint.is-bad { color: var(--red); }
.settings > .btn-text { display: block; margin-top: 2px; text-align: left; }
li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0; }
.entry { min-width: 0; }
.when { font-size: 13.5px; font-weight: 500; }
li .btn-text { flex: none; }
</style>
