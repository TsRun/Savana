const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadModules } = require('./helpers.cjs');

const ready = loadModules('utils/lolKeys.js', 'utils/lolPage.js', 'composables/useKeyCapture.js');
const press = (code, key, modifiers) => ({ code, key, ...modifiers });
// Ce que Chromium rend pour un clavier français
const AZERTY = new Map([['KeyQ', 'a'], ['KeyA', 'q'], ['KeyW', 'z'], ['KeyZ', 'w'], ['Semicolon', 'm'], ['KeyM', ','], ['Digit1', '&'], ['Backquote', '²']]);

test('clavier AZERTY : LoL reçoit la touche physique, l\'écran montre le caractère', async () => {
  const { chordFromKey, chordLabel } = await ready;
  for (const [code, key, chord, label] of [
    ['KeyQ', 'a', '[q]', 'A'], ['KeyW', 'z', '[w]', 'Z'], ['KeyA', 'q', '[a]', 'Q'],
    ['Semicolon', 'm', '[Semicolon]', 'M'], ['KeyM', ',', '[m]', ','], ['Digit1', '&', '[1]', '1'], ['Backquote', '²', '[`]', '²']
  ]) {
    assert.equal(chordFromKey(press(code, key)), chord);
    assert.equal(chordLabel(chord, AZERTY), label);
  }
  assert.equal(chordLabel('[q]', new Map()), 'Q'); // disposition inconnue
});

test('touches spéciales, modificateurs dans l\'ordre de LoL, touches refusées', async () => {
  const { chordFromKey } = await ready;
  for (const [code, chord] of [['Space', '[Space]'], ['Enter', '[Return]'], ['Backspace', '[Back]'], ['Numpad4', '[Num4]'],
    ['F5', '[F5]'], ['ArrowUp', '[Up Arrow]'], ['BracketRight', '[]]'], ['Comma', '[,]']]) {
    assert.equal(chordFromKey(press(code, 'x')), chord);
  }
  assert.equal(chordFromKey(press('KeyQ', 'a', { altKey: true, ctrlKey: true, shiftKey: true })), '[Shift][Ctrl][Alt][q]');
  assert.equal(chordFromKey(press('ShiftLeft', 'Shift', { shiftKey: true })), null);
  assert.equal(chordFromKey(press('Insert', 'Insert')), undefined);
  assert.equal(chordFromKey(press('IntlBackslash', '<')), undefined);
});

test('boutons de souris : numéros de LoL, clic gauche seulement avec un modificateur', async () => {
  const { chordFromMouse } = await ready;
  assert.deepEqual([1, 2, 3, 4].map(button => chordFromMouse({ button })), ['[Button 3]', '[Button 2]', '[Button 4]', '[Button 5]']);
  assert.equal(chordFromMouse({ button: 0 }), undefined);
  assert.equal(chordFromMouse({ button: 0, shiftKey: true }), '[Shift][Button 1]');
});

test('libellés : combinaison, crochet, plusieurs touches, aucune', async () => {
  const { chordLabel, bindingLabel } = await ready;
  assert.equal(chordLabel('[Shift][Button 4]', AZERTY), 'Maj + Bouton 4');
  assert.equal(chordLabel('[Ctrl][]]', new Map()), 'Ctrl + ]');
  assert.equal(bindingLabel(['[q]', '[Space]'], AZERTY), 'A ou Espace');
  assert.equal(bindingLabel(['', '[<Unbound>]'], AZERTY), 'aucune');
});

/** Fenêtre simulée : `fire` rend vrai si l'événement n'atteint pas l'application. */
async function capture() {
  const listeners = {};
  const window = global.window = {
    addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener() {}
  };
  const calls = [];
  const note = name => (...args) => { calls.push([name, ...args]); };
  const warn = console.warn;
  console.warn = () => {}; // onUnmounted hors d'un composant
  const control = (await ready).useKeyCapture({ onChord: note('chord'), onCancel: note('cancel'), onUnknown: note('unknown') });
  console.warn = warn;
  const fire = (type, event = {}) => {
    let stopped = false;
    listeners[type]({ type, target: window, preventDefault() {}, stopImmediatePropagation() { stopped = true; }, ...event });
    return stopped;
  };
  return { ...control, calls, fire };
}

test('saisie : la touche est prise, son relâchement et sa répétition n\'atteignent pas l\'application', async () => {
  const c = await capture();
  assert.equal(c.fire('keydown', press('KeyQ', 'a')), false); // rien n'est attendu
  c.start();
  assert.equal(c.fire('keydown', press('Enter', 'Enter', { repeat: true })), true); // l'appui qui a ouvert la saisie
  assert.equal(c.fire('keydown', press('ShiftLeft', 'Shift', { shiftKey: true })), true);
  assert.equal(c.fire('keydown', press('Insert', 'Insert')), true);
  assert.equal(c.fire('keydown', press('Space', ' ')), true);
  assert.deepEqual(c.calls, [['unknown'], ['chord', '[Space]']]);
  assert.equal(c.fire('keydown', press('Space', ' ', { repeat: true })), true);
  assert.equal(c.fire('keyup', press('Space', ' ')), true);
});

test('saisie : Échap, clic gauche ou changement de fenêtre annule sans rien écrire', async () => {
  const c = await capture();
  for (const [type, event] of [['keydown', press('Escape', 'Escape')], ['mousedown', { button: 0 }], ['blur', {}]]) {
    c.start();
    c.fire(type, event);
  }
  assert.deepEqual(c.calls, [['cancel'], ['cancel'], ['cancel']]);
  c.start();
  c.fire('blur', { target: {} }); // un bouton perd le focus, pas la fenêtre
  assert.equal(c.calls.length, 3);
  assert.equal(c.fire('mousedown', { button: 3 }), true);
  assert.equal(c.fire('mouseup', { button: 3 }), true); // pas de « page précédente »
  assert.deepEqual(c.calls[3], ['chord', '[Button 4]']);
});

test('recherche : tous les mots, sans accents, dans le libellé, le groupe ou la catégorie', async () => {
  const { searchRows } = await ready;
  const pages = [
    { id: 'keys', label: 'Touches', groups: [{ label: 'Sorts', rows: [{ label: 'Sort 1' }, { label: 'Sort 2' }] }] },
    { id: 'camera', label: 'Caméra et souris', groups: [{ label: 'Souris', rows: [{ label: 'Vitesse' }] }] }
  ];
  const found = query => searchRows(pages, query).map(g => [g.label, g.rows.map(r => r.label)]);
  assert.deepEqual(found('sort 2'), [['Touches, sorts', ['Sort 2']]]);
  assert.deepEqual(found('CAMERA vitesse'), [['Caméra et souris, souris', ['Vitesse']]]);
  assert.deepEqual(found('zzz'), []);
});
