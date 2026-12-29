// Règles sur les réglages LoL : ce qui se copie d'un compte à l'autre, ce qui
// reste propre à la machine, et comment comparer deux valeurs.
// Logique adaptée de lol-config-sync (MIT), voir THIRD_PARTY_NOTICES.md.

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

function normalizeBinding(section, value) {
  const text = String(value ?? '').replace(/\s+/g, '').toLowerCase();
  // Section globale : vide = « non lié ». Section de champion : vide = « comme la touche globale ».
  return text === '' && !CHAMPION_SECTION.test(section) ? UNBOUND : text;
}

function sameValue(kind, section, a, b) {
  if (kind === 'input') return normalizeBinding(section, a) === normalizeBinding(section, b);
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-4;
  return a === b;
}

const chords = (section, value) => {
  const text = normalizeBinding(section, value);
  return text === '' || text === UNBOUND ? [] : text.split(/,(?=\[)/);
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

// ---------- Description lisible ----------

const KEY_LABELS = {
  evtShowScoreBoard: 'Tableau des scores',
  evtOpenShop: 'Boutique',
  evtPlayerAttackMove: 'Attaque en déplacement',
  evtPlayerAttackMoveClick: 'Attaque en déplacement (clic)',
  evtPlayerStopPosition: 'Arrêt',
  evtPlayerHoldPosition: 'Tenir la position',
  evtCameraSnap: 'Centrer la caméra',
  evtCameraLockToggle: 'Verrouiller la caméra',
  evtChampionOnly: 'Cibler seulement les champions',
  evtUseVisionItem: 'Balise'
};
const KEY_PATTERNS = [
  [/^evtCastSpell(\d)$/, 'Sort $1'],
  [/^evtCastSpell(\d)smart$/, 'Sort $1, lancer rapide'],
  [/^evtSmartCastSpell(\d)$/, 'Sort $1, lancer rapide'],
  [/^evtNormalCastSpell(\d)$/, 'Sort $1, lancer normal'],
  [/^evtSelfCastSpell(\d)$/, 'Sort $1 sur soi'],
  [/^evtLevelSpell(\d)$/, 'Améliorer le sort $1'],
  [/^evtCastAvatarSpell(\d)$/, "Sort d'invocateur $1"],
  [/^evtUseItem(\d)$/, 'Objet $1']
];
const KEY_NAMES = { shift: 'Maj', ctrl: 'Ctrl', alt: 'Alt', space: 'Espace', return: 'Entrée', tab: 'Tab', esc: 'Échap' };

function shortcutLabel(section, key) {
  const pattern = KEY_PATTERNS.find(([regex]) => regex.test(key));
  const label = KEY_LABELS[key]
    || (pattern && key.replace(...pattern))
    // Raccourci sans traduction : le nom de Riot, rendu lisible
    || key.replace(/^evn?t/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
  const champion = CHAMPION_SECTION.test(section) && section.split('.')[1];
  return champion ? `${label} (${champion})` : label;
}

function chordLabel(section, value) {
  if (value === undefined) return 'par défaut';
  const list = chords(section, value).filter(c => c !== UNBOUND);
  if (!list.length) return CHAMPION_SECTION.test(section) && normalizeBinding(section, value) === '' ? 'touche générale' : 'aucune';
  return list
    .map(c => [...c.matchAll(/\[(.+?)\](?=\[|$)/g)]
      .map(([, name]) => KEY_NAMES[name] || name.replace(/^button/, 'bouton ').replace(/^./, c => c.toUpperCase())).join('+'))
    .join(' ou ');
}

/** Ce qu'un patch change par rapport à `before` : nombre de réglages, et touches en clair (« Sort 1 : A → Q »). */
function describeChanges(before, patch) {
  const keys = Object.entries(patch.input).flatMap(([section, values]) => Object.entries(values).map(([key, value]) =>
    `${shortcutLabel(section, key)} : ${chordLabel(section, before.input[section]?.[key])} → ${chordLabel(section, value)}`));
  return { count: patchKeys(patch).length, keys };
}

module.exports = { filterPortable, isUsable, buildPatch, isEmptyPatch, patchKeys, describeChanges };
