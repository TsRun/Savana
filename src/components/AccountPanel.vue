<template>
  <aside class="panel" :aria-label="`Compte ${id.name}`">
    <header>
      <RankEmblem :tier="rank?.tier" :size="56" />
      <div class="who">
        <h2>
          <span class="ellipsis" :title="account.Pseudo">{{ id.name }}</span>
          <button type="button" class="btn-icon" title="Copier le Riot ID" aria-label="Copier le Riot ID" @click="copy(account.Pseudo, 'Riot ID copié')"><AppIcon name="copy" /></button>
        </h2>
        <p class="hint">{{ [id.tag, account.Level && `niveau ${account.Level}`].filter(Boolean).join(', ') }}</p>
        <p v-if="freshness" class="hint" :class="freshness.tone">{{ freshness.label }}</p>
      </div>
    </header>

    <dl v-if="account.Stats" class="stats" title="Sur les 20 dernières parties">
      <div v-if="role">
        <dt class="sub">Rôle</dt>
        <dd><img :src="role.icon" alt="" width="16" height="16">{{ role.label }}, {{ Math.round(account.Stats.role_percentage || 0) }} %</dd>
      </div>
      <div>
        <dt class="sub">K/D/A</dt>
        <dd>{{ decimal(account.Stats.avg_kills) }} / {{ decimal(account.Stats.avg_deaths) }} / {{ decimal(account.Stats.avg_assists) }} <span class="sub">({{ decimal(account.Stats.kda) }})</span></dd>
      </div>
    </dl>

    <form class="fields" @submit.prevent="save">
      <div class="field">
        <label :for="`${uid}-username`">Identifiant</label>
        <div class="field-box">
          <input :id="`${uid}-username`" v-model="username" placeholder="Aucun" autocomplete="off" spellcheck="false">
          <button type="button" class="btn-icon" title="Copier l'identifiant" aria-label="Copier l'identifiant" @click="copy(username, 'Identifiant copié')"><AppIcon name="copy" /></button>
        </div>
      </div>
      <div class="field">
        <label :for="`${uid}-password`">Mot de passe</label>
        <div class="field-box">
          <input :id="`${uid}-password`" v-model="password" :type="shown ? 'text' : 'password'" :placeholder="account.HasPassword && loaded === null ? '••••••••••' : 'Aucun'"
            autocomplete="off" spellcheck="false">
          <button type="button" class="btn-icon" :aria-pressed="shown" :title="shown ? 'Masquer' : 'Afficher'" :aria-label="shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe'" @click="togglePassword">
            <AppIcon :name="shown ? 'eyeOff' : 'eye'" />
          </button>
          <button type="button" class="btn-icon" title="Copier le mot de passe" aria-label="Copier le mot de passe" @click="copyPassword"><AppIcon name="copy" /></button>
        </div>
      </div>
      <div v-if="notesAvailable" class="field">
        <label :for="`${uid}-note`">Notes</label>
        <div class="field-box"><textarea :id="`${uid}-note`" v-model="note" rows="2" placeholder="Aucune"></textarea></div>
      </div>
      <div v-if="changed" class="save">
        <button type="button" class="btn btn-plain" :disabled="saving" @click="reset">Annuler</button>
        <button type="submit" class="btn btn-main" :disabled="saving">{{ saving ? 'Enregistrement' : 'Enregistrer' }}</button>
      </div>
    </form>

    <LolSettingsSection v-if="lol.available" :lol="lol" :name="id.name" />

    <footer>
      <div v-if="desktop && refused">
        <button type="button" class="btn-text" :disabled="redoingAll" @click="connect(account)">Essayer la session actuelle</button>
      </div>
      <div v-if="desktop">
        <button type="button" class="btn-text" :disabled="redoingAll" @click="redoSession(account)">Refaire la session</button>
        <button v-if="account.hasSession" type="button" class="btn-text" :disabled="redoingAll" @click="forgetSession(account)">Effacer la session</button>
      </div>
      <div>
        <span class="sub">{{ desktop ? sessionLabel : '' }}</span>
        <button type="button" class="btn-text is-bad" :disabled="redoingAll" @click="deleteAccount(account)">Supprimer le compte</button>
      </div>
    </footer>
  </aside>
</template>

<script>
import { computed, reactive, ref, useId } from 'vue';

// Saisies non enregistrées, par compte : regarder un autre compte ne les perd pas
const drafts = reactive({});
</script>

<script setup>
import AppIcon from './AppIcon.vue';
import LolSettingsSection from './LolSettingsSection.vue';
import RankEmblem from './RankEmblem.vue';
import { useAccounts } from '../composables/useAccounts';
import { useClipboard } from '../composables/useClipboard';
import { sessionState, useSessions } from '../composables/useSessions';
import { useToasts } from '../composables/useToasts';
import { roleInfo, shownRank, splitRiotId } from '../utils/riot';
import { agoLabel, daysAgo } from '../utils/dates';

// À monter avec une clé par compte : le mot de passe affiché d'un compte ne reste pas au suivant
const props = defineProps({
  account: { type: Object, required: true },
  queue: { type: String, required: true },
  lol: { type: Object, required: true }
});

const { desktop, notesAvailable, notes, saveNote, fetchCredentials, saveCredentials, fetchAccounts, deleteAccount } = useAccounts();
const { redoingAll, connect, redoSession, forgetSession } = useSessions();
const { copy } = useClipboard();
const { showToast } = useToasts();

const uid = useId();
const id = computed(() => splitRiotId(props.account.Pseudo || props.account.UserName));
const rank = computed(() => shownRank(props.account, props.queue));
const role = computed(() => roleInfo(props.account.Stats?.main_role));
const decimal = (n) => (n ?? 0).toLocaleString('fr-FR', { maximumFractionDigits: 1 });

const freshness = computed(() => {
  const days = daysAgo(props.account.last_updated);
  if (days !== null && days < 7) return null;
  if (days === null) return { label: 'Jamais actualisé', tone: '' };
  return { label: `Actualisé ${agoLabel(days)}`, tone: days >= 14 ? 'is-bad' : 'is-warning' };
});
const refused = computed(() => sessionState(props.account) === 'refused');
const sessionLabel = computed(() => (refused.value ? 'Refusée par Riot' : props.account.hasSession
  ? `Session : ${agoLabel(daysAgo(props.account.sessionSavedAt) ?? 0)}`
  : 'Aucune session'));

// === IDENTIFIANTS ET NOTES ===
// Seules les valeurs modifiées sont gardées à part : le reste suit les données du compte.

const typed = computed({
  get: () => drafts[props.account.id] || {},
  set: (values) => { drafts[props.account.id] = values; }
});
const field = (key, saved) => computed({
  get: () => typed.value[key] ?? saved(),
  set: (value) => { typed.value = { ...typed.value, [key]: value }; }
});
const loaded = ref(null); // mot de passe enregistré, demandé au premier clic sur Afficher ou Copier
const shown = ref(false);
const saving = ref(false);

const savedNote = () => notes.value[props.account.SessionKey] || '';
const username = field('username', () => props.account.UserName || '');
const password = field('password', () => loaded.value || '');
const note = field('note', savedNote);

const usernameChanged = computed(() => username.value.trim() !== (props.account.UserName || ''));
const passwordChanged = computed(() => typed.value.password !== undefined && typed.value.password !== loaded.value
  && (loaded.value !== null || typed.value.password !== ''));
const noteChanged = computed(() => note.value.trim() !== savedNote());
const changed = computed(() => usernameChanged.value || passwordChanged.value || noteChanged.value);

/** Mot de passe saisi ou enregistré. Rend null si la lecture échoue. */
const readPassword = async () => {
  if (typed.value.password !== undefined && passwordChanged.value) return typed.value.password;
  try {
    loaded.value ??= (await fetchCredentials(props.account.id)).password || '';
    typed.value = { ...typed.value, password: undefined };
    return loaded.value;
  } catch (err) {
    showToast(`Mot de passe illisible : ${err.message}`, 'error');
    return null;
  }
};
const togglePassword = async () => {
  if (shown.value) shown.value = false;
  else shown.value = (await readPassword()) !== null;
};
const copyPassword = async () => {
  const value = await readPassword();
  if (value !== null) copy(value, 'Mot de passe copié');
};

const reset = () => {
  typed.value = {};
  shown.value = false;
};

const save = async () => {
  if (!changed.value || saving.value) return;
  saving.value = true;
  try {
    if (usernameChanged.value || passwordChanged.value) {
      await saveCredentials(props.account.id, {
        username: usernameChanged.value ? username.value.trim() : undefined,
        password: passwordChanged.value ? typed.value.password.trim() : undefined
      });
      if (passwordChanged.value) loaded.value = typed.value.password.trim();
      await fetchAccounts();
    }
    if (noteChanged.value) await saveNote(props.account, note.value);
    reset();
    showToast('Modifications enregistrées', 'success');
  } catch (err) {
    showToast(`Modifications non enregistrées : ${err.message}`, 'error');
  } finally {
    saving.value = false;
  }
};
</script>

<style scoped>
.panel { width: var(--panel-width); display: flex; flex-direction: column; gap: 18px; padding: 22px 12px 22px 22px; background: var(--surface); overflow: hidden auto; scrollbar-gutter: stable; }
.panel > * { flex: none; }
header { display: flex; align-items: center; gap: 14px; }
.who { min-width: 0; flex: 1; }
h2 { display: flex; align-items: center; gap: 4px; font-size: 21px; line-height: 1.15; }
.stats { display: grid; grid-template-columns: auto 1fr; gap: 16px; }
dd { display: flex; align-items: center; gap: 6px; font-weight: 500; white-space: nowrap; }
dd img { filter: brightness(0) invert(1); opacity: 0.6; }
.fields { display: grid; gap: 12px; }
.save { display: flex; justify-content: flex-end; gap: 8px; }
/* Reste visible quand le panneau défile */
footer { position: sticky; bottom: -22px; display: grid; gap: 8px; margin: auto 0 -22px; padding: 12px 0 18px; background: var(--surface); font-size: 13px; }
footer div { white-space: nowrap; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
</style>
