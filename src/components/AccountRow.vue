<template>
  <li class="row" :class="{ selected }" draggable="true">
    <RankEmblem :tier="rank?.tier" />
    <div class="cell">
      <button type="button" class="name ellipsis" :aria-pressed="selected" :title="account.Pseudo" @click="emit('select')">{{ id.name }}</button>
      <div class="sub ellipsis">{{ id.tag }}{{ id.tag && ', ' }}niveau {{ account.Level || 'inconnu' }}</div>
    </div>
    <div class="cell">
      <template v-if="rank">
        <div class="strong ellipsis">{{ tierLabel(rank) }}</div>
        <div class="sub ellipsis">{{ rankDetail(rank) }}</div>
      </template>
      <template v-else>
        <div class="strong ellipsis">Non classé</div>
        <div class="sub ellipsis">Aucune partie classée</div>
      </template>
    </div>
    <div class="cell">
      <template v-if="wins">
        <div class="strong" :class="winTone(wins.winrate)">{{ wins.winrate }} %</div>
        <div class="sub">{{ plural(wins.games, 'partie') }}</div>
      </template>
    </div>
    <div class="cell">
      <ChampionIcons v-if="account.Stats?.best_champions?.length" :stats="account.Stats" />
      <div v-else-if="rank" class="sub">{{ account.StatsState === 'pending' ? 'Pas encore calculé' : 'Aucune partie récente' }}</div>
    </div>
    <div class="action">
      <span v-if="connected" class="connected"><span class="dot"></span>Connecté</span>
      <button v-else-if="session === 'ok'" type="button" class="btn btn-go" :disabled="locked" :aria-label="`Se connecter à ${id.name}`" @click="emit('connect')">Se connecter</button>
      <button v-else type="button" class="btn redo" :disabled="locked" :aria-label="`Refaire la session de ${id.name}`" @click="emit('redo')">Session à refaire</button>
      <div v-if="hint && !connected" class="sub ellipsis hint-line" :title="hintDetail">{{ hint }}</div>
    </div>
    <AppIcon v-if="syncing" name="sync" :size="13" class="syncing spin" />
    <span v-if="syncing" class="sr-only">Actualisation en cours</span>
  </li>
</template>

<script setup>
import { computed } from 'vue';
import AppIcon from './AppIcon.vue';
import ChampionIcons from './ChampionIcons.vue';
import RankEmblem from './RankEmblem.vue';
import { accountRank, rankDetail, record, shownRank, splitRiotId, tierLabel, winTone } from '../utils/riot';
import { plural } from '../utils/dates';
import { sessionHint, sessionState } from '../composables/useSessions';

const props = defineProps({
  account: { type: Object, required: true },
  queue: { type: String, required: true },
  selected: Boolean,
  connected: Boolean,  // compte connecté à LoL, vérifié par l'application
  syncing: Boolean,
  locked: Boolean      // sessions en train d'être refaites
});
const emit = defineEmits(['select', 'connect', 'redo']);

const id = computed(() => splitRiotId(props.account.Pseudo || props.account.UserName));
const rank = computed(() => shownRank(props.account, props.queue));
const wins = computed(() => record(accountRank(props.account, props.queue), props.account.Stats));
const session = computed(() => sessionState(props.account));
const hint = computed(() => sessionHint(props.account));
const hintDetail = computed(() => (session.value === 'refused'
  ? 'Riot a refusé cette session au dernier essai. Tu peux la réessayer depuis le panneau du compte.'
  : 'Elle marche peut-être encore : essaie de te connecter.'));
</script>

<style scoped>
.row { position: relative; height: 71px; border-radius: 9px; }
.row:hover { background: var(--row-hover); }
.row.selected { background: var(--row-selected); }
.selected .sub { color: var(--text-quiet); }
.cell { min-width: 0; }
.name { display: block; max-width: 100%; font-size: 15.5px; font-weight: 600; text-align: left; }
/* Toute la ligne sélectionne le compte, le bouton d'action reste au-dessus */
.name::after { content: ''; position: absolute; inset: 0; border-radius: 9px; }
.name:focus-visible { box-shadow: none; }
.name:focus-visible::after { box-shadow: inset 0 0 0 2px var(--green-text); }
.strong { font-weight: 500; }
.strong:is(.is-good, .is-bad) { font-weight: 600; }
.action { position: relative; z-index: 1; }
.action .btn { width: 100%; padding: 0; }
.hint-line { margin-top: 3px; text-align: center; }
.connected { display: flex; align-items: center; justify-content: center; gap: 8px; height: 36px; font-weight: 500; color: var(--green); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.redo { color: var(--amber); box-shadow: inset 0 0 0 1px var(--amber-line); }
.redo:hover:enabled { background: var(--surface-active); }
.redo:focus-visible { box-shadow: var(--focus-ring); }
.syncing { position: absolute; left: 6px; top: 6px; color: var(--green); }
</style>
