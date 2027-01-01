<template>
  <li ref="root" class="row">
    <div class="name">
      <span :id="nameId">{{ row.label }}</span>
      <p v-if="'before' in row" class="note is-warning">
        Avant : {{ show(row.before) }}
        <button type="button" class="btn-text is-good" :aria-label="`Annuler : ${row.label}`" @click="change('undo')">Annuler</button>
      </p>
      <p v-for="other in row.conflicts" :key="`${other.id}-${other.slot}`" class="note is-bad">
        Même touche que {{ other.label }}.
        <button type="button" class="btn-text is-good" @click="change('edit', other.id, { slot: other.slot, chord: '' })">Retirer de {{ other.label }}</button>
      </p>
    </div>

    <div v-if="row.control.type === 'key'" class="keys">
      <div v-for="(chord, slot) in slots" :key="slot" class="slot">
        <button type="button" class="key" :class="{ waiting: waitingSlot === slot, unbound: !chord, clash: row.conflicts && chord }" data-control
          :aria-label="waitingSlot === slot ? undefined : `${row.label}${slot ? `, touche ${slot + 1}` : ''} : ${show([chord])}`"
          @click="emit('wait', slot)">{{ waitingSlot === slot ? 'Appuie sur une touche' : chord ? show([chord]) : 'Aucune' }}</button>
        <button v-if="chord && waitingSlot !== slot" type="button" class="btn-icon" title="Retirer la touche" :aria-label="`Retirer la touche : ${row.label}, ${show([chord])}`"
          @click="change('edit', row.id, { slot, chord: '' })"><AppIcon name="close" :size="14" /></button>
      </div>
      <button v-if="slots.length < row.value.length" type="button" class="btn-icon" title="Ajouter une touche" :aria-label="`Ajouter une touche : ${row.label}`"
        @click="emit('wait', slots.length)"><AppIcon name="plus" :size="14" /></button>
    </div>
    <AppSwitch v-else-if="row.control.type === 'switch'" :on="row.value" :aria-labelledby="nameId" data-control @change="emit('edit', row.id, $event)" />
    <div v-else-if="row.control.type === 'choice'" class="choice">
      <select :value="row.value" :aria-labelledby="nameId" data-control @change="emit('edit', row.id, Number($event.target.value))">
        <option v-for="(label, index) in row.control.options" :key="label" :value="index">{{ label }}</option>
      </select>
      <AppIcon name="chevron" :size="14" />
    </div>
    <div v-else-if="row.control.type === 'range'" class="range">
      <input type="range" :min="row.control.min" :max="row.control.max" :step="row.control.step" :value="sliding ?? row.value" :aria-labelledby="nameId" data-control
        @input="sliding = $event.target.value" @change="emit('edit', row.id, Number($event.target.value))">
      <span>{{ sliding ?? row.value }}</span>
    </div>
    <span v-else class="value">{{ show(row.value) }}</span>
  </li>
</template>

<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import AppSwitch from './AppSwitch.vue';
import { bindingLabel } from '../utils/lolKeys';

// row : ligne de buildPage (electron/lolSettings/page.cjs). waitingSlot : touche en cours de saisie, null sinon.
const props = defineProps({
  row: { type: Object, required: true },
  waitingSlot: { type: Number, default: null },
  keyboard: { type: Map, required: true }
});
const emit = defineEmits(['edit', 'undo', 'wait']);

const nameId = useId();
const root = ref(null);
const sliding = ref(null); // valeur du curseur pendant qu'on le tire
watch(() => props.row, () => { sliding.value = null; });

/** Touches montrées : la première toujours, les suivantes quand elles servent. */
const slots = computed(() => {
  const last = Math.max(0, props.waitingSlot ?? 0, props.row.value.findLastIndex(Boolean));
  return props.row.value.slice(0, last + 1);
});

// « Ajouter une touche » laisse sa place à la touche en cours de saisie
watch(() => props.waitingSlot, async (slot) => {
  if (slot === null) return;
  await nextTick();
  root.value?.querySelectorAll('.key')[slot]?.focus();
});

const show = (value) => {
  const { type, options } = props.row.control;
  if (type === 'choice') return options[value];
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  return bindingLabel(value, props.keyboard) ?? '';
};

/** Le bouton cliqué va disparaître : le focus passe au contrôle de la ligne. */
const change = async (event, ...args) => {
  emit(event, ...(args.length ? args : [props.row.id]));
  await nextTick();
  root.value?.querySelector('[data-control]')?.focus();
};
</script>

<style scoped>
.row { display: flex; align-items: center; gap: 16px; min-height: 44px; padding: 5px 0; border-bottom: 1px solid var(--surface-active); }
.name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.note { font-size: 12.5px; }
.note .btn-text { margin: 0 0 0 2px; padding: 2px 6px; font-size: 12.5px; }
.keys { display: flex; align-items: center; gap: 8px; }
.slot { display: flex; align-items: center; gap: 2px; }
.key { min-width: 54px; height: 32px; padding: 0 10px; border-radius: var(--radius); background: var(--surface-active); font-weight: 500; white-space: nowrap; transition: background-color var(--speed); }
.key:hover { background: var(--line); }
.key.unbound { color: var(--text-quiet); font-weight: 400; }
.key.clash { background: var(--red-bg); }
.key.waiting { background: var(--green-bg); color: var(--green-text); }
.choice { position: relative; display: flex; align-items: center; flex: 0 1 auto; min-width: 0; }
.choice select { appearance: none; width: 100%; height: 32px; padding: 0 30px 0 11px; border: 0; border-radius: var(--radius); background: var(--surface-active); text-overflow: ellipsis; cursor: pointer; }
.choice svg { position: absolute; right: 9px; pointer-events: none; }
.range { display: flex; align-items: center; gap: 10px; }
.range input { width: 150px; accent-color: var(--green-text); border-radius: 3px; cursor: pointer; }
.range span { width: 28px; text-align: right; color: var(--text-soft); }
.value { max-width: 45%; color: var(--text-quiet); text-align: right; overflow-wrap: anywhere; }
.value::first-letter { text-transform: uppercase; }
</style>
