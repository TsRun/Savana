<template>
  <AppDialog title="Ajouter un ami" @close="emit('close')">
    <form @submit.prevent="submit">
      <p class="hint">Son rang et ses statistiques s'affichent dans l'onglet Amis. Il n'en est pas prévenu.</p>
      <RiotIdInput v-model="riotId" />
      <p v-if="error" class="is-bad" role="alert">{{ error }}</p>
      <button type="submit" class="btn btn-main btn-wide" :disabled="busy">{{ busy ? 'Ajout en cours' : 'Ajouter cet ami' }}</button>
    </form>
  </AppDialog>
</template>

<script setup>
import { ref } from 'vue';
import AppDialog from './AppDialog.vue';
import RiotIdInput from './RiotIdInput.vue';
import { useApi } from '../composables/useApi';

const emit = defineEmits(['close', 'added']);
const { request } = useApi();
const riotId = ref('');
const error = ref('');
const busy = ref(false);

const submit = async () => {
  if (busy.value) return;
  if (!riotId.value) {
    error.value = 'Indique le nom et le tag.';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    await request('/friends', { method: 'POST', body: { riotId: riotId.value } });
    emit('added', riotId.value);
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
};
</script>

<style scoped>
form { display: grid; gap: 14px; }
</style>
