<template>
  <section class="settings">
    <h3>Réglages LoL</h3>
    <button type="button" class="btn btn-main btn-wide" :disabled="!!lol.applyBlocked || !!lol.busy" :title="lol.applyBlocked || undefined" @click="lol.apply()">
      {{ lol.busy === 'apply' && lol.isSelected ? 'Application en cours' : 'Appliquer mes réglages' }}
    </button>
    <div v-if="lol.automatic" class="auto">
      <p :id="autoId">Automatique</p>
      <AppSwitch :on="lol.isSelectedIncluded" :aria-labelledby="autoId" @change="lol.setSelectedIncluded" />
    </div>
    <p v-if="lol.feedback" class="hint" :class="TONES[lol.feedback.tone]" role="status">{{ lol.feedback.text }}</p>

    <template v-if="lol.history.length">
      <button type="button" class="btn-text" :aria-expanded="open" @click="open = !open">Anciens réglages ({{ lol.history.length }})</button>
      <ul v-if="open">
        <li v-for="entry in lol.history" :key="entry.id">
          <div class="entry">
            <p class="when">{{ entry.id === 'original' ? `D'origine, ${dayLabel(entry.savedAt)}` : momentLabel(entry.savedAt) }}</p>
            <LolSettingsChanges :changes="entry.changes" :keyboard="lol.keyboard" />
          </div>
          <button type="button" class="btn-text is-good" :disabled="!!lol.putBackBlocked || !!lol.busy" :title="lol.putBackBlocked"
            :aria-label="`Remettre les réglages : ${momentLabel(entry.savedAt)}`" @click="lol.putBack(entry.id)">Remettre</button>
        </li>
      </ul>
    </template>
  </section>
</template>

<script setup>
import { ref, useId } from 'vue';
import AppSwitch from './AppSwitch.vue';
import LolSettingsChanges from './LolSettingsChanges.vue';
import { dayLabel, momentLabel } from '../utils/dates';

// lol : résultat de useLolSettings, déjà limité au compte affiché
defineProps({ lol: { type: Object, required: true } });

const TONES = { success: 'is-good', warning: 'is-warning', error: 'is-bad' };
const autoId = useId();
const open = ref(false);
</script>

<style scoped>
.settings { padding-top: 18px; border-top: 1px solid var(--line); }
h3 { font-size: 15.5px; }
.btn-wide { margin: 12px 0 8px; }
.hint { overflow-wrap: anywhere; }
.auto { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 40px; }
.settings > .btn-text { display: block; margin-top: 2px; text-align: left; }
li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0; }
.entry { min-width: 0; }
.when { font-size: 13.5px; font-weight: 500; }
li .btn-text { flex: none; }
</style>
