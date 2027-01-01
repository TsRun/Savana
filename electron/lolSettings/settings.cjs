// Règles sur les réglages LoL : ce qui se copie d'un compte à l'autre, ce qui
// reste propre à la machine, et comment comparer deux valeurs.
// Logique adaptée de lol-config-sync (MIT), voir THIRD_PARTY_NOTICES.md.

const { lookup } = require('./catalog.cjs');

// Un jeu de réglages est { game, input }, chacun de la forme { section: { clé: valeur } }.

const EXCLUDED_GAME_SECTIONS = new Set(['Mobile', 'Highlights']);

const EXCLUDED_KEYS = {
  game: {
    General: new Set([
      'WindowMode', 'Width', 'Height', 'WaitForVerticalSync', 'UserSetResolution', 'BorderlessWindow',
      'Antialiasing', 'CfgVersion', 'SystemMouseSpeed', 'OSXMouseAcceleration', 'EnableReplayApi'
    ]),
    Voice: new Set(['InputDevice', 'InputVolume', 'ActivationSensitivity']),
    ItemShop: new Set(['CurrentTab'])
  },
  input: {
    HUDEvents: new Set(['evtOnUIMouse1', 'evntHudMoveableSelect'])
  }
};

// Performance = graphismes, à cette exception près (animations de l'interface)
const PERFORMANCE_ALLOWED = new Set(['EnableHUDAnimations']);

const UNBOUND = '[<unbound>]';
const CHAMPION_SECTION = /^(Quickbinds|GameEvents|WASD|HUDEvents|ShopEvents)\..+/;

// Raccourcis TFT / replay / spectateur : LoL les range avec ceux du jeu, et en
// écrire un qui partage sa touche avec un raccourci de jeu délie ce dernier.
const MODE_SHORTCUTS = new Set([
  'evtJumpBack', 'evtJumpForward', 'evtEnableDirectedCamera', 'evtDisableDirectedCamera',
  'evtToggleFogOfWar', 'evtToggleScoreboardGoldDisplay', 'evtShowHideTeamfightUI'
]);
const GAMEPLAY_SECTION = /^(GameEvents|HUDEvents|Quickbinds|WASD)(\.|$)/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Champion d'une section qui lui est propre (« Quickbinds.Ahri »), sinon null. */
const championOf = (section) => (CHAMPION_SECTION.test(section) ? section.split('.')[1] : null);
const isScalar = (v) => ['string', 'number', 'boolean'].includes(typeof v);

function isPortable(kind, section, key) {
  if (kind === 'game') {
    if (EXCLUDED_GAME_SECTIONS.has(section)) return false;
    if (section === 'Performance') return PERFORMANCE_ALLOWED.has(key);
  }
  return !EXCLUDED_KEYS[kind][section]?.has(key);
}

/** Ne garde que les réglages copiables d'un compte à l'autre. */
function filterPortable(settings) {
  const result = { game: {}, input: {} };
  for (const kind of ['game', 'input']) {
    for (const [section, values] of Object.entries(settings[kind])) {
      if (!isObject(values)) continue;
      const kept = Object.entries(values).filter(([key, value]) => isScalar(value) && isPortable(kind, section, key));
      if (kept.length) result[kind][section] = Object.fromEntries(kept);
    }
  }
  return result;
}

/** Réponse complète du client ? Un objet vide ou tronqué ne doit devenir ni profil ni sauvegarde. */
function isUsable(settings) {
  return isObject(settings?.game) && isObject(settings?.input)
    && isObject(settings.game.General) && Object.keys(settings.game.General).length > 0
    && isObject(settings.input.GameEvents) && Object.keys(settings.input.GameEvents).length > 0;
}

/** Les touches d'un raccourci, une par emplacement : "[q],[F3]" -> ["[q]", "[F3]"]. Vide = emplacement libre. */
const slotsOf = (value) => String(value ?? '').split(/,(?=\[|$)/);

function normalizeBinding(section, value) {
  const slots = slotsOf(String(value ?? '').replace(/\s+/g, '').toLowerCase());
  const bound = slots.filter(c => c !== '' && c !== UNBOUND);
  if (bound.length) return bound.join(',');
  // Section globale : vide = « non lié ». Section de champion : vide = « comme la touche globale ».
  return championOf(section) && !slots.includes(UNBOUND) ? '' : UNBOUND;
}

function sameValue(kind, section, a, b) {
  if (kind === 'input') return normalizeBinding(section, a) === normalizeBinding(section, b);
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-4;
  return a === b;
}

const chords = (section, value) => {
  const text = normalizeBinding(section, value);
  return text === '' || text === UNBOUND ? [] : slotsOf(text);
};

const isModeShortcut = (key) => key.startsWith('evtTFT') || key.includes('Replay') || MODE_SHORTCUTS.has(key);

function gameplayChords(input) {
  const used = new Set();
  for (const [section, values] of Object.entries(input)) {
    if (!GAMEPLAY_SECTION.test(section)) continue;
    for (const [key, value] of Object.entries(values)) {
      if (!isModeShortcut(key)) chords(section, value).forEach(c => used.add(c));
    }
  }
  return used;
}

/**
 * Ce qu'il faut écrire pour amener `current` à `wanted`, limité aux réglages copiables.
 * Ne renvoie que les différences : rien à changer = objets vides.
 */
function buildPatch(wantedRaw, currentRaw) {
  const wanted = filterPortable(wantedRaw);
  const current = filterPortable(currentRaw);
  const patch = { game: {}, input: {} };

  // Une touche propre à un champion que la source n'a pas doit revenir à la touche globale
  for (const [section, values] of Object.entries(current.input)) {
    if (!CHAMPION_SECTION.test(section)) continue;
    wanted.input[section] = { ...Object.fromEntries(Object.keys(values).map(k => [k, ''])), ...wanted.input[section] };
  }

  const taken = new Set([...gameplayChords(wanted.input), ...gameplayChords(current.input)]);

  for (const kind of ['game', 'input']) {
    for (const [section, values] of Object.entries(wanted[kind])) {
      for (const [key, value] of Object.entries(values)) {
        if (sameValue(kind, section, value, current[kind][section]?.[key])) continue;
        if (kind === 'input' && isModeShortcut(key) && chords(section, value).some(c => taken.has(c))) continue;
        (patch[kind][section] ??= {})[key] = value;
      }
    }
  }
  return patch;
}

const isEmptyPatch = (patch) => !Object.keys(patch.game).length && !Object.keys(patch.input).length;

/** Réglages d'un patch, sous la forme "Section.clé". */
const patchKeys = (patch) => [patch.game, patch.input]
  .flatMap(part => Object.entries(part).flatMap(([section, values]) => Object.keys(values).map(key => `${section}.${key}`)));

/**
 * Un raccourci pour l'interface, qui nomme les touches selon le clavier (src/utils/lolKeys.js) :
 * la liste des touches, ou un texte quand il n'y en a pas.
 */
function bindingValue(section, value) {
  if (value === undefined) return 'par défaut';
  if (typeof value !== 'string') return value ? 'oui' : 'non';
  const list = slotsOf(value).filter(c => c !== '' && c.toLowerCase() !== UNBOUND);
  if (list.length) return list;
  return normalizeBinding(section, value) === '' ? 'touche générale' : 'aucune';
}

/** Ce qu'un patch change par rapport à `before` : nombre de réglages, et détail des touches. */
function describeChanges(before, patch) {
  const keys = Object.entries(patch.input).flatMap(([section, values]) => Object.entries(values).map(([key, value]) => {
    const champion = championOf(section);
    const { fullLabel } = lookup('input', section.split('.')[0], key);
    return {
      label: champion ? `${fullLabel} (${champion})` : fullLabel,
      from: bindingValue(section, before.input[section]?.[key]),
      to: bindingValue(section, value)
    };
  }));
  return { count: patchKeys(patch).length, keys };
}

module.exports = {
  UNBOUND, championOf, slotsOf, sameValue, isPortable, isModeShortcut,
  filterPortable, isUsable, buildPatch, isEmptyPatch, patchKeys, describeChanges
};
