<template>
  <main class="lol">
    <p v-if="lol.readOnlyFile" class="is-warning banner" role="alert">
      LoL ne peut rien enregistrer. Clic droit sur {{ lol.readOnlyFile }}, Propriétés, décoche « Lecture seule ».
    </p>

    <EmptyState v-if="!lol.mine" title="Aucun réglage enregistré" :text="lol.feedback?.text || lol.blocked.save || ''">
      <button type="button" class="btn btn-main" :disabled="!!lol.blocked.save || !!lol.busy" @click="lol.save()">Prendre ceux {{ ofConnected }}</button>
    </EmptyState>

    <template v-else>
      <header>
        <div class="title">
          <h1>Mes réglages</h1>
          <p class="sub" :class="{ 'is-warning': lol.mine.edited }">{{ lol.mine.edited ? `${plural(lol.mine.edited, 'changement')} à appliquer` : `Pris sur ${splitRiotId(lol.mine.riotId).name}` }}</p>
        </div>
        <button v-if="lol.mine.previous.length" type="button" class="btn btn-plain" :aria-expanded="versionsOpen" @click="versionsOpen = !versionsOpen">Anciennes versions</button>
        <button type="button" class="btn btn-plain" :disabled="!!lol.blocked.save || !!lol.busy" :aria-describedby="reason ? reasonId : undefined" @click="lol.save()">Prendre ceux {{ ofConnected }}</button>
        <button type="button" class="btn btn-main" :disabled="!!lol.blocked.apply || !!lol.busy" :aria-describedby="reason ? reasonId : undefined" @click="lol.apply()">
          {{ lol.busy === 'apply' ? 'Application en cours' : lol.connected ? `Appliquer sur ${connectedName}` : 'Appliquer' }}
        </button>
      </header>
      <!-- Toujours une ligne : rien ne bouge quand le résultat arrive -->
      <p :id="reasonId" class="status hint" :class="lol.feedback && TONES[lol.feedback.tone]" role="status">{{ lol.feedback?.text || reason }}</p>

      <section class="auto">
        <div class="line">
          <div class="what">
            <p :id="autoId">Appliquer automatiquement</p>
            <p class="sub">À chaque connexion et à chaque changement, hors partie</p>
            <p v-if="lol.automatic && lol.autoResult?.type === 'error'" class="sub is-bad">{{ splitRiotId(lol.autoResult.riotId).name }} : {{ lol.autoResult.error }}</p>
          </div>
          <button type="button" class="btn-text" :aria-expanded="membersOpen" @click="membersOpen = !membersOpen">{{ includedCount }} compte{{ includedCount > 1 ? 's' : '' }} sur {{ lol.members.length }}</button>
          <AppSwitch :on="lol.automatic" :aria-labelledby="autoId" @change="lol.setAutomatic" />
        </div>
        <ul v-if="membersOpen" class="members">
          <li v-for="member in lol.members" :key="member.key">
            <label><input type="checkbox" :checked="member.included" @change="lol.setIncluded(member.key, $event.target.checked)"><span class="ellipsis" :title="member.name">{{ member.name }}</span></label>
          </li>
        </ul>
      </section>

      <section v-if="versionsOpen" class="versions" aria-label="Anciennes versions">
        <ul>
          <li v-for="version in lol.mine.previous" :key="version.savedAt">
            <div class="entry">
              <p>{{ momentLabel(version.savedAt) }}</p>
              <p class="sub">{{ splitRiotId(version.riotId).name }}</p>
              <LolSettingsChanges :changes="version.changes" :keyboard="lol.keyboard" />
            </div>
            <button type="button" class="btn-text is-good" :disabled="!!lol.busy" :aria-label="`Reprendre la version : ${momentLabel(version.savedAt)}`" @click="takeBack(version.savedAt)">Reprendre</button>
          </li>
        </ul>
      </section>

      <div v-else-if="lol.page" class="body">
        <nav aria-label="Catégories">
          <button v-for="item in categories" :key="item.id" type="button" :aria-current="!query && item.id === category.id ? 'true' : undefined" @click="openCategory(item.id)">
            {{ item.label }}
            <span v-if="item.edited" class="is-warning">{{ item.edited }}<span class="sr-only"> à appliquer</span></span>
          </button>
        </nav>
        <div ref="list" class="list">
          <p v-if="!query && category.id === 'other'" class="hint">À changer dans LoL.</p>
          <section v-for="group in groups" :key="group.id">
            <h2 v-if="!group.folds">{{ group.label }}</h2>
            <h2 v-else>
              <button type="button" :aria-expanded="unfolded.has(group.id)" @click="toggle(group.id)">
                <AppIcon name="chevron" :size="14" />{{ group.label }} ({{ group.rows.length }})
              </button>
            </h2>
            <ul v-if="!group.folds || unfolded.has(group.id)">
              <LolSettingsRow v-for="row in group.rows" :key="row.id" :row="row" :keyboard="lol.keyboard"
                :waiting-slot="waiting?.id === row.id ? waiting.slot : null"
                @wait="wait(row.id, $event)" @edit="lol.edit" @undo="lol.undo" />
            </ul>
          </section>
          <EmptyState v-if="!groups.length" title="Aucun réglage trouvé" text="Les graphismes se règlent dans LoL.">
            <button type="button" class="btn btn-plain" @click="search = ''">Effacer la recherche</button>
          </EmptyState>
        </div>
      </div>
    </template>
  </main>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, useId, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import AppSwitch from './AppSwitch.vue';
import EmptyState from './EmptyState.vue';
import LolSettingsChanges from './LolSettingsChanges.vue';
import LolSettingsRow from './LolSettingsRow.vue';
import { useAccounts } from '../composables/useAccounts';
import { useKeyCapture } from '../composables/useKeyCapture';
import { momentLabel, plural } from '../utils/dates';
import { searchRows } from '../utils/lolPage';
import { splitRiotId } from '../utils/riot';

// lol : résultat de useLolSettings
const props = defineProps({ lol: { type: Object, required: true } });
const { search } = useAccounts();

const TONES = { success: 'is-good', warning: 'is-warning', error: 'is-bad' };
const autoId = useId();
const reasonId = useId();
const versionsOpen = ref(false);
const membersOpen = ref(false);

const connectedName = computed(() => splitRiotId(props.lol.connected?.riotId).name);
const ofConnected = computed(() => {
  if (!props.lol.connected) return 'du compte connecté';
  return /^[aeiouyhàâéèêëîïôœùûü]/i.test(connectedName.value) ? `d'${connectedName.value}` : `de ${connectedName.value}`;
});
const reason = computed(() => props.lol.blocked.apply || '');
const includedCount = computed(() => props.lol.members.filter(m => m.included).length);

// === RÉGLAGES MONTRÉS ===

const list = ref(null);
const categoryId = ref('keys');
const unfolded = reactive(new Set());
const query = computed(() => search.value.trim());

const categories = computed(() => props.lol.page.categories.map(c => ({
  ...c, edited: c.groups.reduce((n, g) => n + g.rows.filter(r => 'before' in r).length, 0)
})));
const category = computed(() => categories.value.find(c => c.id === categoryId.value) || categories.value[0]);
const groups = computed(() => (query.value
  ? searchRows(categories.value, query.value)
  : category.value.groups.map(g => ({ ...g, id: `${category.value.id}|${g.label}`, folds: g.folded }))));

const toggle = (id) => (unfolded.has(id) ? unfolded.delete(id) : unfolded.add(id));
const openCategory = (id) => {
  search.value = '';
  categoryId.value = id;
};
const takeBack = async (savedAt) => {
  await props.lol.useVersion(savedAt);
  if (props.lol.feedback?.tone === 'success') versionsOpen.value = false;
};
watch([categoryId, query], () => nextTick(() => list.value?.scrollTo(0, 0)));
watch(query, (next) => { if (next) versionsOpen.value = false; });

// === SAISIE D'UNE TOUCHE ===

const waiting = ref(null); // { id, slot }
const capture = useKeyCapture({
  onChord: async (chord) => {
    const current = waiting.value;
    await props.lol.edit(current.id, { slot: current.slot, chord });
    // Une fois la touche affichée seulement : sinon une touche ajoutée disparaît un instant, avec le focus
    if (waiting.value === current) waiting.value = null;
  },
  onCancel: () => { waiting.value = null; },
  onUnknown: () => { props.lol.feedback = { tone: 'warning', text: "LoL n'accepte pas cette touche, choisis-en une autre." }; }
});
const wait = (id, slot) => {
  props.lol.feedback = null;
  waiting.value = { id, slot };
  capture.start();
};
watch([categoryId, query, versionsOpen], () => capture.cancel());

onMounted(() => { if (props.lol.mine) props.lol.loadPage(); });
</script>

<style scoped>
.lol { flex: 1; min-height: 0; display: flex; flex-direction: column; width: 100%; max-width: 1240px; margin: 0 auto; padding: 18px 20px 0; }
.banner { padding-bottom: 12px; overflow-wrap: anywhere; }
header { display: flex; align-items: center; gap: 8px; }
.title { flex: 1; min-width: 0; }
h1 { font-size: 20px; }
header .btn[aria-expanded='true'] { background: var(--line); }
header .btn { max-width: 300px; overflow: hidden; text-overflow: ellipsis; }
.title .is-warning { color: var(--amber); }
.status { min-height: 30px; padding: 5px 0; text-align: right; overflow-wrap: anywhere; }
.auto { padding: 10px 14px; border-radius: var(--radius-m); background: var(--surface); }
.line { display: flex; align-items: center; gap: 16px; }
.what { flex: 1; min-width: 0; }
.what p:first-child { font-weight: 500; }
.sub.is-bad { color: var(--red); }
.members { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 2px 16px; max-height: 130px; margin-top: 8px; padding: 2px; overflow-y: auto; }
.members label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
.members input { flex: none; width: 16px; height: 16px; accent-color: var(--green); border-radius: 3px; }
.body { flex: 1; min-height: 0; display: grid; grid-template-columns: 190px minmax(0, 1fr); margin-top: 14px; border-top: 1px solid var(--line); }
nav { display: flex; flex-direction: column; gap: 2px; padding: 12px 10px 12px 2px; border-right: 1px solid var(--line); overflow-y: auto; }
nav button { display: flex; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: var(--radius); text-align: left; color: var(--text-soft); }
nav button:hover { background: var(--row-hover); }
nav button[aria-current] { background: var(--surface-active); color: var(--text-strong); font-weight: 500; }
.list { display: flex; flex-direction: column; overflow-y: auto; padding: 0 12px 24px 22px; }
.list > .hint { padding-top: 14px; }
h2 { padding: 18px 0 4px; font-size: 13px; font-weight: 500; color: var(--text-quiet); }
h2 button { display: flex; align-items: center; gap: 6px; min-height: 28px; margin: -6px 0 -6px -4px; padding: 0 6px 0 0; border-radius: var(--radius-s); font-weight: 500; }
h2 button:hover { color: var(--text); }
h2 svg { transition: rotate var(--speed); }
h2 button[aria-expanded='false'] svg { rotate: -90deg; }
.versions { flex: 1; min-height: 0; margin-top: 14px; border-top: 1px solid var(--line); overflow-y: auto; }
.versions li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 2px; border-bottom: 1px solid var(--surface-active); }
.versions li .btn-text { flex: none; margin-right: 6px; }
.entry { min-width: 0; }
.entry > p:first-child { font-weight: 500; }
</style>
