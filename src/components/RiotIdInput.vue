<template>
  <div class="field" role="group" :aria-labelledby="id">
    <span :id="id" class="label">Riot ID</span>
    <div class="field-box">
      <input ref="nameInput" v-model="name" aria-label="Nom" placeholder="Nom" maxlength="16" autofocus autocomplete="off" spellcheck="false"
        @paste="onPaste" @input="onNameInput">
      <span aria-hidden="true">#</span>
      <input ref="tagInput" v-model="tag" class="tag" aria-label="Tag" placeholder="EUW" maxlength="5" autocomplete="off" spellcheck="false"
        @paste="onPaste" @keydown.backspace="onTagBackspace">
    </div>
  </div>
</template>

<script setup>
import { ref, useId, watch } from 'vue';

// Riot ID en deux champs. Coller « Nom#TAG » ou taper « # » passe au tag.
// v-model : « Nom#TAG », ou une chaîne vide tant qu'il manque une partie.
const model = defineModel({ type: String, default: '' });
const id = useId();
const name = ref('');
const tag = ref('');
const nameInput = ref(null);
const tagInput = ref(null);

watch([name, tag], () => {
  model.value = name.value.trim() && tag.value.trim() ? `${name.value.trim()}#${tag.value.trim()}` : '';
});

const split = (text) => {
  const [first, ...rest] = text.split('#');
  name.value = first.trim();
  if (rest.length && rest[0]) tag.value = rest.join('#').trim();
  tagInput.value.focus();
};

const onPaste = (event) => {
  const text = event.clipboardData.getData('text').trim();
  if (!text.includes('#')) return;
  event.preventDefault();
  split(text);
};
const onNameInput = () => { if (name.value.includes('#')) split(name.value); };
const onTagBackspace = (event) => {
  if (tag.value) return;
  event.preventDefault();
  nameInput.value.focus();
};
</script>

<style scoped>
.field-box { color: var(--text-muted); }
.field-box input { color: var(--text); }
.field-box .tag { flex: 0 0 84px; padding-left: 4px; }
</style>
