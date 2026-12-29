<template>
  <AppDialog title="Ajouter un compte" @close="emit('close')">
    <section v-if="desktop" class="import">
      <p class="hint">Déjà connecté à ce compte dans Riot ? Savana l'ajoute avec sa session.</p>
      <button type="button" class="btn btn-plain btn-wide" :disabled="!!busy" @click="importConnected">
        {{ busy === 'import' ? 'Lecture du compte en cours' : 'Ajouter le compte connecté à Riot' }}
      </button>
    </section>

    <form @submit.prevent="submit">
      <p v-if="desktop" class="or">Ou saisis-le</p>
      <RiotIdInput v-model="riotId" />
      <div class="field">
        <label :for="`${id}-username`">Identifiant (facultatif)</label>
        <div class="field-box"><input :id="`${id}-username`" v-model="username" autocomplete="off" spellcheck="false"></div>
      </div>
      <div class="field">
        <label :for="`${id}-password`">Mot de passe (facultatif)</label>
        <div class="field-box">
          <input :id="`${id}-password`" v-model="password" :type="shown ? 'text' : 'password'" autocomplete="off" spellcheck="false">
          <button type="button" class="btn-icon" :aria-pressed="shown" :aria-label="shown ? 'Masquer' : 'Afficher'" @click="shown = !shown">
            <AppIcon :name="shown ? 'eyeOff' : 'eye'" />
          </button>
        </div>
      </div>
      <p v-if="error" class="is-bad" role="alert">{{ error }}</p>
      <button type="submit" class="btn btn-main btn-wide" :disabled="!!busy">{{ busy === 'add' ? 'Ajout en cours' : 'Ajouter ce compte' }}</button>
    </form>
  </AppDialog>
</template>

<script setup>
import { ref, useId } from 'vue';
import AppDialog from './AppDialog.vue';
import AppIcon from './AppIcon.vue';
import RiotIdInput from './RiotIdInput.vue';
import { useApi } from '../composables/useApi';
import { useAccounts } from '../composables/useAccounts';
import { notLoggedIn, useSessions } from '../composables/useSessions';

// added : { riotId, withSession }
const emit = defineEmits(['close', 'added']);
const { request } = useApi();
const { desktop } = useAccounts();
const { readRiotAccount } = useSessions();

const id = useId();
const riotId = ref('');
const username = ref('');
const password = ref('');
const shown = ref(false);
const error = ref('');
const busy = ref(''); // 'add' ou 'import'

const run = async (action, work) => {
  if (busy.value) return;
  busy.value = action;
  error.value = '';
  try {
    emit('added', await work());
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = '';
  }
};

const add = (fullRiotId) => request('/smurfs', {
  method: 'POST',
  body: { riotId: fullRiotId, username: username.value.trim(), password: password.value.trim() }
});

const submit = () => run('add', async () => {
  if (!riotId.value) throw new Error('Indique le nom et le tag.');
  await add(riotId.value);
  return { riotId: riotId.value, withSession: false };
});

const importConnected = () => run('import', async () => {
  const current = await readRiotAccount();
  if (!current.loggedIn) throw new Error(`${notLoggedIn(current)}. Connecte-toi dans Riot, puis réessaie.`);
  if (!current.riotId) throw new Error('Riot ne donne pas encore le nom de ce compte. Réessaie dans quelques secondes, ou saisis-le.');
  const fullRiotId = current.riotId;
  // Compte déjà enregistré (409) : on met seulement sa session à jour
  const { SessionKey } = await add(fullRiotId).catch(err => {
    if (err.status === 409 && err.data?.SessionKey) return err.data;
    throw err;
  });
  const saved = await desktop.saveSession(SessionKey);
  if (!saved.success) throw new Error(`Compte ajouté, mais sa session n'a pas pu être enregistrée : ${saved.error}`);
  return { riotId: fullRiotId, withSession: true };
});
</script>

<style scoped>
.import { display: grid; gap: 10px; margin-bottom: 18px; padding-bottom: 18px; border-bottom: 1px solid var(--line); }
form { display: grid; gap: 14px; }
.or { font-weight: 600; }
</style>
