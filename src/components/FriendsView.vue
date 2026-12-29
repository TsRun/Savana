<template>
  <main class="friends">
    <template v-if="friends.length">
      <div class="top">
        <p class="hint">{{ plural(friends.length, 'ami') }}, du mieux classé au moins bien classé</p>
        <label class="mine"><input v-model="withMine" type="checkbox">Inclure mes comptes</label>
      </div>
      <p v-if="loadError" class="is-bad banner" role="alert">{{ loadError }}</p>
      <div v-if="players.length" class="head sub" aria-hidden="true">
        <span></span><span>Joueur</span><span>Rang</span><span>Victoires</span><span>Rôle</span><span>Champions</span><span></span>
      </div>
      <ul v-if="players.length" class="list">
        <li v-for="player in players" :key="player.key" class="row">
          <RankEmblem :tier="player.rank?.tier" />
          <div class="cell">
            <div class="name"><span class="ellipsis" :title="player.riotId">{{ player.name }}</span><span v-if="player.mine" class="you">Toi</span></div>
            <div class="sub ellipsis">{{ player.tag }}{{ player.tag && ', ' }}{{ player.updated }}</div>
          </div>
          <div class="cell">
            <div class="strong ellipsis">{{ player.rank ? tierLabel(player.rank) : 'Non classé' }}</div>
            <div class="sub ellipsis">{{ player.rank ? rankDetail(player.rank) : 'Aucune partie classée' }}</div>
          </div>
          <div class="cell">
            <template v-if="player.wins">
              <div class="strong" :class="winTone(player.wins.winrate)">{{ player.wins.winrate }} %</div>
              <div class="sub">{{ plural(player.wins.games, 'partie') }}</div>
            </template>
          </div>
          <div class="cell role">
            <template v-if="player.role">
              <img :src="player.role.icon" alt="" width="18" height="18">
              <div>{{ player.role.label }}<div class="sub">{{ Math.round(player.stats.role_percentage || 0) }} %</div></div>
            </template>
          </div>
          <div class="cell">
            <ChampionIcons v-if="player.stats?.best_champions?.length" :stats="player.stats" show-winrate />
            <div v-else class="sub">{{ player.pending ? 'Pas encore calculé' : 'Aucune partie récente' }}</div>
          </div>
          <div class="actions">
            <template v-if="!player.mine">
              <button type="button" class="btn-icon" :disabled="player.syncing" title="Actualiser" :aria-label="`Actualiser ${player.name}`" @click="refreshFriends([player.id])">
                <AppIcon name="sync" :class="{ spin: player.syncing }" />
              </button>
              <button type="button" class="btn-icon" title="Retirer" :aria-label="`Retirer ${player.name}`" @click="deleteFriend(player.friend)"><AppIcon name="trash" /></button>
            </template>
          </div>
        </li>
      </ul>
      <EmptyState v-else title="Aucun ami trouvé" :text="`Aucun nom ne contient « ${search} ».`">
        <button type="button" class="btn btn-plain" @click="search = ''">Effacer la recherche</button>
      </EmptyState>
    </template>

    <EmptyState v-else-if="loadError" title="Amis indisponibles" :text="loadError">
      <button type="button" class="btn btn-main" @click="fetchFriends()">Réessayer</button>
    </EmptyState>
    <EmptyState v-else-if="loading" title="Chargement des amis" />
    <EmptyState v-else title="Ajoute ton premier ami" text="Suis son rang, son rôle et ses champions, et compare-les aux tiens.">
      <button type="button" class="btn btn-main" @click="emit('add')">Ajouter un ami</button>
    </EmptyState>
  </main>
</template>

<script setup>
import { computed, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import ChampionIcons from './ChampionIcons.vue';
import EmptyState from './EmptyState.vue';
import RankEmblem from './RankEmblem.vue';
import { useAccounts } from '../composables/useAccounts';
import { useFriends } from '../composables/useFriends';
import { useRefresh } from '../composables/useRefresh';
import { accountRank, rankDetail, rankScore, record, roleInfo, splitRiotId, tierLabel, winTone } from '../utils/riot';
import { agoLabel, daysAgo, plural } from '../utils/dates';

const emit = defineEmits(['add']);
const { accounts, queue, search } = useAccounts();
const { friends, loading, loadError, fetchFriends, deleteFriend } = useFriends();
const { activeFriends, refreshFriends } = useRefresh();

const withMine = ref(false);

/** Même forme pour un ami et pour un de mes comptes. */
const player = ({ riotId, rank, stats, updatedAt, ...rest }) => {
  const days = daysAgo(updatedAt);
  return {
    riotId, stats, ...splitRiotId(riotId),
    rank: rank?.tier ? rank : null,
    wins: record(rank, stats),
    role: roleInfo(stats?.main_role),
    updated: days === null ? 'jamais actualisé' : days === 0 ? 'à jour aujourd\'hui' : `actualisé ${agoLabel(days)}`,
    ...rest
  };
};

const players = computed(() => {
  const query = search.value.trim().toLowerCase();
  const list = friends.value.map(f => player({
    key: `friend-${f.id}`, id: f.id, friend: f, riotId: f.pseudo, updatedAt: f.last_updated,
    rank: f.stats_json?.[queue.value],
    stats: f.stats_json?.stats_by_queue?.[queue.value] || null,
    pending: !(queue.value in (f.stats_json?.stats_by_queue || {})),
    syncing: activeFriends.value.has(f.id)
  }));
  if (withMine.value) {
    list.push(...accounts.value.map(a => player({
      key: `mine-${a.id}`, mine: true, riotId: a.Pseudo, updatedAt: a.last_updated,
      rank: accountRank(a, queue.value), stats: a.Stats, pending: a.StatsState === 'pending'
    })));
  }
  return list
    .filter(p => !query || p.riotId?.toLowerCase().includes(query))
    .sort((a, b) => rankScore(b.rank) - rankScore(a.rank));
});
</script>

<style scoped>
.friends { flex: 1; min-height: 0; display: flex; flex-direction: column; width: 100%; max-width: 1240px; margin: 0 auto; padding: 14px 20px 0; }
.top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 4px 12px 8px; }
.mine { display: flex; align-items: center; gap: 8px; color: var(--text-soft); cursor: pointer; }
.mine input { width: 16px; height: 16px; accent-color: var(--green); border-radius: 3px; }
.head, .row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1.2fr) minmax(0, 1fr) 92px 92px 282px 60px;
  column-gap: 12px;
  align-items: center;
  padding: 0 12px;
}
.head { flex: none; height: 30px; overflow: hidden; }
.head, .list { scrollbar-gutter: stable; }
.list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 3px; padding-bottom: 20px; }
.row { flex: none; height: 71px; border-radius: 9px; }
.row:hover { background: var(--row-hover); }
.cell { min-width: 0; }
.name { display: flex; align-items: center; gap: 8px; font-size: 15.5px; font-weight: 600; }
.you { flex: none; padding: 1px 7px; border-radius: var(--radius-s); background: var(--green-bg); color: var(--green-text); font-size: 12px; font-weight: 500; }
.strong { font-weight: 500; }
.strong:is(.is-good, .is-bad) { font-weight: 600; }
.role { display: flex; align-items: center; gap: 8px; }
.role img { filter: brightness(0) invert(1); opacity: 0.6; }
.actions { display: flex; justify-content: flex-end; gap: 2px; }
.banner { padding: 0 12px 8px; }
</style>
