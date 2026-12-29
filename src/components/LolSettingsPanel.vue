<template>
  <section class="lol-panel">
    <p class="lol-line">
      <strong>Compte connecté à LoL :</strong> {{ lol.connected?.riotId || 'aucun' }}
    </p>
    <p v-if="lol.readOnlyFile" class="lol-line warning">
      Ce fichier est en lecture seule, LoL ne peut rien enregistrer : {{ lol.readOnlyFile }}.
      Clic droit, Propriétés, décocher « Lecture seule ».
    </p>

    <div class="lol-block">
      <button class="btn btn-primary" :disabled="!!lol.applyBlocked || !!lol.busy" @click="lol.apply()">
        {{ lol.busy === 'apply' ? 'Application en cours' : 'Appliquer mes réglages' }}
      </button>
      <p v-if="lol.applyBlocked" class="lol-hint">{{ lol.applyBlocked }}</p>
      <p v-if="lol.feedback" class="lol-line" :class="lol.feedback.tone" role="status">{{ lol.feedback.text }}</p>
    </div>

    <div class="lol-block">
      <h2>Mes réglages</h2>
      <p class="lol-line">
        {{ lol.mine ? `Pris sur ${lol.mine.riotId}, le ${formatDate(lol.mine.savedAt)}` : 'Rien d\'enregistré pour le moment.' }}
      </p>
      <button class="btn btn-secondary" :disabled="!!lol.saveBlocked || !!lol.busy" @click="lol.save()">
        {{ lol.busy === 'save' ? 'Enregistrement en cours' : 'Enregistrer les réglages de ce compte' }}
      </button>
      <p v-if="lol.saveBlocked" class="lol-hint">{{ lol.saveBlocked }}</p>
      <details v-if="lol.mine?.previous.length">
        <summary>Versions précédentes ({{ lol.mine.previous.length }})</summary>
        <ul class="lol-list">
          <li v-for="version in lol.mine.previous" :key="version.savedAt">
            <div>
              <strong>{{ formatDate(version.savedAt) }}</strong>, pris sur {{ version.riotId }}
              <LolSettingsChanges :changes="version.changes" suffix="avec la version actuelle" />
            </div>
            <button class="btn btn-secondary" :disabled="!!lol.busy" @click="lol.useVersion(version.savedAt)">Reprendre</button>
          </li>
        </ul>
      </details>
    </div>

    <div class="lol-block">
      <h2>Anciens réglages</h2>
      <select v-model="lol.historyKey" class="select-input" aria-label="Compte">
        <option v-for="account in lol.accounts" :key="account.key" :value="account.key">{{ account.riotId }}</option>
      </select>
      <p v-if="!lol.history.length" class="lol-hint">Savana n'a encore rien écrit sur ce compte.</p>
      <p v-else-if="lol.putBackBlocked" class="lol-hint">{{ lol.putBackBlocked }}</p>
      <ul class="lol-list">
        <li v-for="entry in lol.history" :key="entry.id">
          <div>
            <strong>{{ formatDate(entry.savedAt) }}</strong>, {{ entry.id === 'original' ? "réglages d'origine" : ACTIONS[entry.action] || 'avant une application' }}
            <LolSettingsChanges :changes="entry.changes" suffix="juste après" />
          </div>
          <button class="btn btn-secondary" :disabled="!!lol.putBackBlocked || !!lol.busy" @click="lol.putBack(entry.id)">Remettre</button>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup>
import LolSettingsChanges from './LolSettingsChanges.vue';

// Résultat de useLolSettings
defineProps({ lol: { type: Object, required: true } });

const ACTIONS = { apply: 'avant une application', 'put-back': 'avant une remise en place' };

const formatDate = (iso) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
</script>

<style scoped>
.lol-panel { padding: 24px 32px; overflow-y: auto; max-width: 820px; }
.lol-block { margin-top: 24px; }
.lol-block h2 { font-size: 1rem; margin-bottom: 8px; }
.lol-line { margin: 8px 0; }
.lol-hint { margin: 8px 0; color: var(--text-muted); }
.success { color: var(--success); }
.warning { color: var(--warning); }
.error { color: var(--error); }
.lol-list { list-style: none; padding: 0; margin: 8px 0 0; }
.lol-list li { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding: 12px 0; border-top: 1px solid var(--border-subtle); }
details { margin-top: 12px; }
summary { cursor: pointer; }
</style>
