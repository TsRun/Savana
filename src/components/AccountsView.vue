<template>
  <main class="accounts">
    <section class="list" aria-label="Comptes">
      <div v-if="accounts.length" class="head sub" aria-hidden="true">
        <span></span><span>Compte</span><span>Rang</span><span>Victoires</span><span>Champions</span><span></span>
      </div>
      <p v-if="loadError && accounts.length" class="is-bad banner" role="alert">{{ loadError }}</p>
      <ul v-if="shownAccounts.length" ref="list" @keydown="onKeydown">
        <AccountRow v-for="account in shownAccounts" :key="account.id" :account="account" :queue="queue"
          :data-id="account.id"
          :selected="account.id === selected?.id"
          :connected="!!account.SessionKey && lol.connected?.key === account.SessionKey"
          :syncing="activeAccounts.has(account.id) || account.is_syncing"
          :locked="redoingAll"
          :class="{ dragged: account.id === draggedId, target: account.id === targetId }"
          @select="selectedId = account.id"
          @connect="connect(account)"
          @redo="redoSession(account)"
          @dragstart="onDragStart($event, account.id)"
          @dragover.prevent="targetId = account.id"
          @drop.prevent="onDrop(account.id)"
          @dragend="endDrag" />
      </ul>

      <EmptyState v-else-if="loadError" title="Comptes indisponibles" :text="loadError">
        <button type="button" class="btn btn-main" @click="emit('retry')">Réessayer</button>
      </EmptyState>
      <EmptyState v-else-if="loading" title="Chargement des comptes" />
      <EmptyState v-else-if="accounts.length" title="Aucun compte trouvé" :text="`Aucun nom ni identifiant ne contient « ${search} ».`">
        <button type="button" class="btn btn-plain" @click="search = ''">Effacer la recherche</button>
      </EmptyState>
      <EmptyState v-else title="Ajoute ton premier compte" text="Savana garde ses identifiants et sa session, puis t'y connecte en un clic.">
        <button type="button" class="btn btn-main" @click="emit('add')">Ajouter un compte</button>
      </EmptyState>
    </section>

    <AccountPanel v-if="selected" :key="selected.id" :account="selected" :queue="queue" :lol="lol" />
  </main>
</template>

<script setup>
import { nextTick, ref } from 'vue';
import AccountPanel from './AccountPanel.vue';
import AccountRow from './AccountRow.vue';
import EmptyState from './EmptyState.vue';
import { useAccounts } from '../composables/useAccounts';
import { useRefresh } from '../composables/useRefresh';
import { useSessions } from '../composables/useSessions';

defineProps({ lol: { type: Object, required: true }, loading: Boolean });
const emit = defineEmits(['add', 'retry']);

const { accounts, loadError, queue, search, selected, selectedId, shownAccounts, moveAccount } = useAccounts();
const { activeAccounts } = useRefresh();
const { redoingAll, connect, redoSession } = useSessions();

// === ORDRE ===
// À la souris, ou Alt+flèches. Pas pendant une recherche : l'ordre affiché n'est pas le tien.

const list = ref(null);
const draggedId = ref(null);
const targetId = ref(null);

const onDragStart = (event, id) => {
  if (search.value.trim()) return event.preventDefault();
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', '');
  draggedId.value = id;
};
const endDrag = () => {
  draggedId.value = null;
  targetId.value = null;
};
const onDrop = (id) => {
  if (draggedId.value !== null) moveAccount(draggedId.value, id);
  endDrag();
};

const onKeydown = async (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const id = selected.value.id;
  const at = shownAccounts.value.findIndex(a => a.id === id);
  const next = shownAccounts.value[at + step];
  if (!next) return;
  if (event.altKey) {
    if (!search.value.trim()) moveAccount(id, next.id);
  } else {
    selectedId.value = next.id;
  }
  await nextTick();
  const name = list.value.querySelector(`[data-id="${selectedId.value ?? id}"] .name`);
  name.focus();
  name.scrollIntoView({ block: 'nearest' });
};
</script>

<style scoped>
.accounts { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; }
.list { display: flex; flex-direction: column; min-height: 0; padding: 14px 12px 0 20px; }
.head, ul :deep(.row) {
  display: grid;
  grid-template-columns: 44px minmax(0, 1.25fr) minmax(0, 1.1fr) 92px 122px 128px;
  column-gap: 12px;
  align-items: center;
  padding: 0 12px;
}
.head { flex: none; height: 30px; }
/* La barre de défilement ne décale pas les colonnes */
.head, ul { scrollbar-gutter: stable; overflow-y: auto; }
.head { overflow-y: hidden; }
ul { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 3px; padding-bottom: 20px; }
ul :deep(.row) { flex: none; }
.dragged { opacity: 0.45; }
.target:not(.dragged) { box-shadow: inset 0 0 0 1px var(--green); }
.banner { padding: 4px 12px 10px; }
</style>
