/**
 * Raccourcis au format de LoL : « [q] », « [Shift][Button 4] », « [<Unbound>] » quand il n'y en a pas.
 * LoL nomme la touche physique (event.code) avec les noms d'un clavier américain : la touche « A »
 * d'un clavier AZERTY s'écrit [q]. Table et ordre des modificateurs repris du client LoL
 * (rcp-fe-lol-settings.js, client 16.24). L'affichage suit la disposition du clavier, pas l'écriture.
 */
const numbered = (from, to, entry) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => entry(from + i)));

const NAMES = {
  ...numbered(0, 25, i => [`Key${String.fromCharCode(65 + i)}`, String.fromCharCode(97 + i)]),
  ...numbered(0, 9, n => [`Digit${n}`, `${n}`]),
  ...numbered(0, 9, n => [`Numpad${n}`, `Num${n}`]),
  ...numbered(1, 12, n => [`F${n}`, `F${n}`]),
  Escape: 'Esc', Minus: '-', Equal: '=', Backspace: 'Back', Tab: 'Tab', BracketLeft: '[', BracketRight: ']',
  Enter: 'Return', Semicolon: 'Semicolon', Quote: "'", Backquote: '`', Backslash: 'Backslash', Comma: ',', Period: '.',
  Slash: '/', Space: 'Space', CapsLock: 'CapsLock', NumLock: 'NumLock', ScrollLock: 'ScrollLock',
  NumpadMultiply: '*', NumpadSubtract: 'Num-', NumpadAdd: 'Num+', NumpadDecimal: 'Num.', NumpadEnter: 'NumEnter',
  NumpadDivide: 'Num/', IntlYen: 'jYen', AudioVolumeMute: 'Mute', AudioVolumeDown: 'Vol-', AudioVolumeUp: 'Vol+',
  Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn', Delete: 'Del',
  ArrowUp: 'Up Arrow', ArrowDown: 'Down Arrow', ArrowLeft: 'Left Arrow', ArrowRight: 'Right Arrow'
};
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);
// event.button -> numéro du bouton pour LoL
const BUTTONS = ['Button 1', 'Button 3', 'Button 2', 'Button 4', 'Button 5'];

const withModifiers = (event, name) =>
  `${event.metaKey ? '[Win]' : ''}${event.shiftKey ? '[Shift]' : ''}${event.ctrlKey ? '[Ctrl]' : ''}${event.altKey ? '[Alt]' : ''}[${name}]`;

/** Raccourci d'un appui au clavier. null : modificateur seul, suite attendue. undefined : touche que LoL ne connaît pas. */
export function chordFromKey(event) {
  if (MODIFIERS.has(event.key)) return null;
  const name = NAMES[event.code];
  return name && withModifiers(event, name);
}

/** Raccourci d'un clic. Le clic gauche seul sert à l'interface : il ne compte qu'avec un modificateur. */
export function chordFromMouse(event) {
  const name = BUTTONS[event.button];
  const modified = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
  return name && (event.button !== 0 || modified) ? withModifiers(event, name) : undefined;
}

// === AFFICHAGE ===

const LABELS = {
  shift: 'Maj', ctrl: 'Ctrl', alt: 'Alt', win: 'Windows', esc: 'Échap', back: 'Retour arrière', tab: 'Tab', return: 'Entrée',
  space: 'Espace', capslock: 'Verr. maj', numlock: 'Verr. num', scrolllock: 'Arrêt défil', del: 'Suppr', home: 'Début', end: 'Fin',
  pgup: 'Page préc.', pgdn: 'Page suiv.', mute: 'Muet', 'vol-': 'Volume -', 'vol+': 'Volume +', numenter: 'Num Entrée',
  'up arrow': 'Haut', 'down arrow': 'Bas', 'left arrow': 'Gauche', 'right arrow': 'Droite',
  'button 1': 'Clic gauche', 'button 2': 'Clic droit', 'button 3': 'Clic molette', 'button 4': 'Bouton 4', 'button 5': 'Bouton 5',
  semicolon: ';', backslash: '\\', jyen: '¥', '<unbound>': 'aucune', '': 'aucune'
};
const CODES = new Map(Object.entries(NAMES).map(([code, name]) => [name.toLowerCase(), code]));
// Touches dont le caractère dépend du clavier. Les chiffres restent des chiffres, même en AZERTY.
const PRINTED = /^(Key|Bracket|Semicolon|Quote|Backquote|Backslash|Comma|Period|Slash|Minus|Equal)/;

/** Caractères imprimés sur le clavier : Map event.code -> caractère. Vide si le système ne les donne pas. */
export const readKeyboard = async () => {
  try { return new Map(await navigator.keyboard.getLayoutMap()); } catch { return new Map(); }
};

const partLabel = (part, keyboard) => {
  const name = part.toLowerCase();
  const code = CODES.get(name);
  const printed = PRINTED.test(code) && keyboard?.get(code);
  if (printed) return printed.length === 1 && printed !== 'ß' ? printed.toUpperCase() : printed;
  return LABELS[name] ?? (/^num.$/.test(name) ? `Num ${name[3]}` : part.length === 1 ? part.toUpperCase() : part);
};

/** « [Shift][q] » -> « Maj + A » sur un clavier AZERTY. */
export const chordLabel = (chord, keyboard) => {
  const parts = [...chord.matchAll(/\[(\]|[^\]]+)\]/g)].map(m => m[1]);
  return (parts.length ? parts : [chord]).map(p => partLabel(p, keyboard)).join(' + ');
};

/** Valeur d'un réglage de touche, ou texte déjà lisible : voir describeChanges dans settings.cjs. */
export const bindingLabel = (value, keyboard) => {
  if (!Array.isArray(value)) return value;
  const bound = value.filter(c => c && c.toLowerCase() !== '[<unbound>]');
  return bound.length ? bound.map(c => chordLabel(c, keyboard)).join(' ou ') : 'aucune';
};
