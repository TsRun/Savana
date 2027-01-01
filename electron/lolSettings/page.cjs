// La page « Réglages LoL » : « Mes réglages » rangés selon le catalogue, et l'effet d'une modification.
// Calculs seulement, sans fichier ni LoL. Une valeur du client que le contrôle prévu ne sait pas
// représenter (autre type, hors bornes) rend le réglage lisible mais non modifiable.

const { CATEGORIES, CATALOG, lookup } = require('./catalog.cjs');
const { UNBOUND, championOf, filterPortable, isModeShortcut, sameValue, slotsOf } = require('./settings.cjs');

// Un raccourci comme LoL l'écrit : [q], [Shift][Button 4], [Up Arrow], [,]
const CHORD = /^(\[(Win|Shift|Ctrl|Alt)\]){0,4}\[(.|[A-Za-z0-9+./ -]{2,14})\]$/;
// Sections où le client cherche les doublons
const BINDING_SECTIONS = new Set(['GameEvents', 'HUDEvents', 'ShopEvents']);

const rowId = (kind, section, key) => `${kind}|${section}|${key}`;
const parseId = (id) => {
  const [kind, section, key] = String(id).split('|');
  return { kind, section, key };
};
const isUnbound = (chord) => chord === '' || chord.toLowerCase() === UNBOUND;

// Conversion de la vitesse de la souris, reprise telle quelle du client
const mouseToShown = (stored) => Math.min(100, Math.max(0, Math.ceil(Math.floor((stored - 1) / 19 * 99 + 1) / 5) * 5));
const mouseToStored = (shown) => Math.floor((shown - 1) / 99 * 19 + 1);

/** Valeur montrée par le contrôle, undefined si elle ne lui correspond pas. */
function toShown(control, raw) {
  switch (control.type) {
    case 'key': {
      if (typeof raw !== 'string') return undefined;
      const slots = slotsOf(raw).map(c => (isUnbound(c) ? '' : c));
      return [...slots, ...Array(Math.max(0, control.slots - slots.length)).fill('')];
    }
    case 'switch': {
      if (raw !== 0 && raw !== 1 && typeof raw !== 'boolean') return undefined;
      return control.reversed ? !raw : !!raw;
    }
    case 'choice': return Number.isInteger(raw) && raw >= 0 && raw < control.options.length ? raw : undefined;
    case 'range': {
      if (typeof raw !== 'number') return undefined;
      if (control.mouse) return raw >= 0 && raw <= 20 ? mouseToShown(raw) : undefined;
      const shown = Math.round(raw * control.scale);
      return shown >= control.min && shown <= control.max ? shown : undefined;
    }
    default: return raw;
  }
}

/** Valeur à enregistrer, du même type que celle que LoL avait écrite. */
function toStored(control, raw, change) {
  const invalid = () => new Error('Valeur inattendue.');
  switch (control.type) {
    case 'key': {
      const { slot = 0, chord } = change || {};
      const slots = slotsOf(raw);
      while (slots.length < control.slots) slots.push('');
      if (!Number.isInteger(slot) || slot < 0 || slot >= slots.length) throw invalid();
      if (chord && !CHORD.test(chord)) throw invalid();
      slots[slot] = chord || '[<Unbound>]';
      return slots.every(isUnbound) ? '[<Unbound>]' : slots.join(',');
    }
    case 'switch': {
      if (typeof change !== 'boolean') throw invalid();
      const value = control.reversed ? !change : change;
      return typeof raw === 'number' ? Number(value) : value;
    }
    case 'choice':
      if (!Number.isInteger(change) || change < 0 || change >= control.options.length) throw invalid();
      return change;
    case 'range':
      if (typeof change !== 'number' || !(change >= control.min && change <= control.max)) throw invalid();
      return control.mouse ? mouseToStored(change) : change / control.scale;
    default: throw new Error('Ce réglage se change seulement dans LoL.');
  }
}

/** Place, libellé et contrôle d'un réglage tel qu'il est enregistré. */
function describeRow(kind, section, key, raw) {
  const champion = championOf(section);
  const entry = lookup(kind, champion ? section.split('.')[0] : section, key);
  const other = (group, label) => ({ ...entry, category: 'other', group, folded: true, label, control: { type: 'text' } });
  if (champion) return other('Par champion', `${champion} : ${entry.fullLabel}`);
  if (toShown(entry.control, raw) === undefined) return other(kind === 'input' ? 'Touches' : 'Réglages du jeu', entry.fullLabel);
  return entry;
}

const shownValue = (kind, section, control, raw) =>
  (kind === 'input' && control.type === 'text' && typeof raw === 'string' ? toShown({ type: 'key', slots: 1 }, raw) : toShown(control, raw));

const chordKey = (chord) => {
  const parts = chord.toLowerCase().match(/\[(?:[^\]]+|\])\]/g) || [];
  return [...parts.slice(0, -1).sort(), parts.at(-1)].join('');
};

/**
 * Doublons créés par les modifications : { id: [{ id, slot, label }] }, sur chacune des lignes.
 * Ceux que LoL avait déjà enregistrés ne sont pas des erreurs de l'utilisateur.
 */
function findConflicts(settings, edits) {
  const users = new Map(); // touche -> [{ id, slot, label, added }]
  for (const [section, values] of Object.entries(settings.input)) {
    if (!BINDING_SECTIONS.has(section)) continue;
    for (const [key, raw] of Object.entries(values)) {
      if (typeof raw !== 'string' || isModeShortcut(key)) continue;
      const id = rowId('input', section, key);
      const old = id in edits ? slotsOf(edits[id]).map(chordKey) : null;
      slotsOf(raw).forEach((chord, slot) => {
        if (isUnbound(chord)) return;
        const name = chordKey(chord);
        const user = { id, slot, label: lookup('input', section, key).fullLabel, added: !!old && !old.includes(name) };
        users.set(name, [...(users.get(name) || []), user]);
      });
    }
  }
  const conflicts = {};
  for (const list of users.values()) {
    if (!list.some(u => u.added) || new Set(list.map(u => u.id)).size < 2) continue;
    for (const user of list) {
      (conflicts[user.id] ??= []).push(...list.filter(u => u.id !== user.id).map(({ id, slot, label }) => ({ id, slot, label })));
    }
  }
  return conflicts;
}

/**
 * @param {object} settings  « Mes réglages »
 * @param {object} edits     { id: valeur enregistrée avant modification }
 * @returns {{ categories: Array }} catégories > groupes > lignes, dans l'ordre du catalogue
 */
function buildPage(settings, edits = {}) {
  const portable = filterPortable(settings);
  const conflicts = findConflicts(portable, edits);
  const order = [...CATALOG.keys()];
  const rank = new Map(order.map((id, index) => [id, index]));

  const rows = ['input', 'game'].flatMap(kind => Object.entries(portable[kind]).flatMap(([section, values]) =>
    Object.entries(values).map(([key, raw]) => {
      const id = rowId(kind, section, key);
      const { category, group, folded, label, control } = describeRow(kind, section, key, raw);
      const row = { id, label, control, value: shownValue(kind, section, control, raw) };
      if (id in edits) row.before = shownValue(kind, section, control, edits[id]);
      if (conflicts[id]) row.conflicts = conflicts[id];
      return { category, group, folded, row, rank: rank.get(`${kind}|${section}.${key}`) ?? order.length };
    }))).sort((a, b) => a.rank - b.rank);

  return {
    categories: CATEGORIES.map(({ id, label }) => {
      const groups = new Map();
      for (const { category, group, folded, row } of rows) {
        if (category !== id) continue;
        if (!groups.has(group)) groups.set(group, { label: group, folded, rows: [] });
        groups.get(group).rows.push(row);
      }
      return { id, label, groups: [...groups.values()] };
    }).filter(c => c.groups.length)
  };
}

/** Applique une modification. Renvoie { settings, edits }, sans toucher aux objets reçus. */
function editSettings(settings, edits, id, change) {
  const { kind, section, key } = parseId(id);
  const values = ['game', 'input'].includes(kind) ? settings[kind][section] : undefined;
  if (!values || !Object.hasOwn(values, key)) throw new Error('Réglage introuvable.');
  const raw = values[key];
  return withValue(settings, edits, id, toStored(describeRow(kind, section, key, raw).control, raw, change));
}

/** Rend à un réglage sa valeur d'avant modification. */
const undoEdit = (settings, edits, id) => (Object.hasOwn(edits, id) ? withValue(settings, edits, id, edits[id]) : { settings, edits });

function withValue(settings, edits, id, value) {
  const { kind, section, key } = parseId(id);
  const before = Object.hasOwn(edits, id) ? edits[id] : settings[kind][section][key];
  const { [id]: _old, ...others } = edits;
  // Revenu au point de départ : ce n'est plus une modification
  const same = sameValue(kind, section, value, before);
  const next = { ...settings, [kind]: { ...settings[kind], [section]: { ...settings[kind][section], [key]: same ? before : value } } };
  return { settings: next, edits: same ? others : { ...others, [id]: before } };
}

const hasConflicts = (settings, edits = {}) => Object.keys(edits).length > 0 && Object.keys(findConflicts(settings, edits)).length > 0;

module.exports = { buildPage, editSettings, undoEdit, hasConflicts };
