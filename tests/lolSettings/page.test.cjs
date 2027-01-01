const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { settingsOf } = require('./fakeLcu.cjs');
const { CATALOG } = require('../../electron/lolSettings/catalog.cjs');
const { isPortable, filterPortable, buildPatch } = require('../../electron/lolSettings/settings.cjs');
const { buildPage, editSettings, undoEdit, hasConflicts } = require('../../electron/lolSettings/page.cjs');

// Noms relevés sur un vrai LoL, sans valeur : « Input.ini|Section|clé1,clé2 »
const NAMES = fs.readFileSync(path.join(__dirname, 'fixtures', 'setting-names.txt'), 'utf-8').split('\n')
  .map(line => line.trim().split('|'))
  .filter(parts => parts.length === 3)
  .flatMap(([file, section, keys]) => keys.split(',').map(key => ({ kind: file === 'Input.ini' ? 'input' : 'game', section, key })));

/** Réglages fictifs avec toutes les clés connues. Les valeurs de jeu n'ont pas d'importance ici. */
function allSettings() {
  const settings = { game: {}, input: {} };
  for (const { kind, section, key } of NAMES) (settings[kind][section] ??= {})[key] = kind === 'input' ? '[<Unbound>]' : 0;
  return settings;
}
const rowsOf = (page) => page.categories.flatMap(c => c.groups.flatMap(g => g.rows.map(row => ({ ...row, category: c.id, group: g.label, folded: g.folded }))));
const rowOf = (settings, edits, id) => rowsOf(buildPage(settings, edits)).find(r => r.id === id);
const edit = ({ settings, edits }, id, change) => editSettings(settings, edits, id, change);
const start = (overrides) => ({ settings: settingsOf(overrides), edits: {} });
const SPELL1 = 'input|GameEvents|evtCastSpell1';
const SPELL2 = 'input|GameEvents|evtCastSpell2';

test('catalogue : chaque réglage copiable apparaît une fois, et aucun autre', () => {
  assert.ok(NAMES.length > 300, 'noms lus');
  const expected = NAMES.filter(n => isPortable(n.kind, n.section, n.key)).map(n => `${n.kind}|${n.section}|${n.key}`).sort();
  assert.deepEqual(rowsOf(buildPage(allSettings())).map(r => r.id).sort(), [...new Set(expected)]);
});

test('catalogue : chaque entrée existe dans LoL et se copie, avec un libellé unique dans son groupe', () => {
  const known = new Set(NAMES.filter(n => isPortable(n.kind, n.section, n.key)).map(n => `${n.kind}|${n.section}.${n.key}`));
  assert.deepEqual([...CATALOG.keys()].filter(id => !known.has(id)), []);
  const labels = [...CATALOG.values()].map(e => `${e.category}|${e.group}|${e.label}`);
  assert.deepEqual(labels.filter((l, i) => labels.indexOf(l) !== i), []);
});

test('réglage inconnu ou valeur imprévue : dans « Autres », lisible, jamais modifié', () => {
  const settings = settingsOf({ HUD: { NouveauTruc: 3, NumericCooldownFormat: 12 }, GameEvents: { evtNouvelleTouche: '[k]' } });
  for (const [id, value] of [['game|HUD|NouveauTruc', 3], ['game|HUD|NumericCooldownFormat', 12], ['input|GameEvents|evtNouvelleTouche', ['[k]']]]) {
    const row = rowOf(settings, {}, id);
    assert.equal(row.category, 'other');
    assert.equal(row.folded, true);
    assert.equal(row.control.type, 'text');
    assert.deepEqual(row.value, value);
    assert.throws(() => editSettings(settings, {}, id, 1), /seulement dans LoL/);
  }
  const { settings: after } = editSettings(settings, {}, SPELL1, { chord: '[a]' });
  assert.equal(after.game.HUD.NouveauTruc, 3);
  assert.equal(after.input.GameEvents.evtNouvelleTouche, '[k]');
});

test('réglages par champion : lisibles, non modifiables', () => {
  const settings = settingsOf({ champions: { 'Quickbinds.Ahri': { evtCastSpell1smart: '[x]' } } });
  const row = rowOf(settings, {}, 'input|Quickbinds.Ahri|evtCastSpell1smart');
  assert.equal(row.group, 'Par champion');
  assert.match(row.label, /^Ahri : Sort 1/);
  assert.throws(() => editSettings(settings, {}, row.id, true), /seulement dans LoL/);
});

test('chaque contrôle écrit une valeur du type de LoL, que la page relit à l\'identique', () => {
  const base = start({
    General: { EnableAudio: 1, GameMouseSpeed: 10, AutoAcquireTarget: 0, SnapCameraOnRespawn: true, ThemeMusic: 0 },
    HUD: { NumericCooldownFormat: 1, ChatScale: 100, MinimapScale: 1, FlipMiniMap: false }, Volume: { MasterVolume: 0.5 }
  });
  const check = (id, change, stored) => {
    const next = edit(base, `game|${id}`, change);
    const [section, key] = id.split('|');
    assert.equal(next.settings.game[section][key], stored, id);
    assert.equal(rowOf(next.settings, next.edits, `game|${id}`).value, change, id);
  };
  check('Volume|MasterVolume', 73, 0.73);
  check('HUD|ChatScale', 40, 40);
  check('HUD|NumericCooldownFormat', 2, 2);
  check('HUD|FlipMiniMap', true, true);
  check('General|AutoAcquireTarget', true, 1);
  check('General|EnableAudio', true, 0); // « Désactiver tous les sons »
  for (let shown = 0; shown <= 100; shown += 5) {
    const next = edit(base, 'game|General|GameMouseSpeed', shown);
    assert.equal(rowOf(next.settings, {}, 'game|General|GameMouseSpeed').value, shown, `souris ${shown}`);
  }
  for (const bad of [-1, 101, '50', null, NaN]) assert.throws(() => edit(base, 'game|Volume|MasterVolume', bad), /inattendue/);
  for (const bad of [4, -1, 1.5, '1']) assert.throws(() => edit(base, 'game|HUD|NumericCooldownFormat', bad), /inattendue/);
  assert.throws(() => edit(base, 'game|HUD|FlipMiniMap', 1), /inattendue/);
  assert.throws(() => edit(base, 'game|HUD|Absent', 1), /introuvable/);
  assert.throws(() => edit(base, 'game|__proto__|toString', 1));
});

test('touches : une ou deux par action, délier, format exact de LoL', () => {
  const base = start({ GameEvents: { evtOpenShop: '[p],[Shift][F3]', evtCameraSnap: '[Space]' } });
  const SHOP = 'input|GameEvents|evtOpenShop';
  assert.deepEqual(rowOf(base.settings, {}, SHOP).value, ['[p]', '[Shift][F3]']);
  assert.deepEqual(rowOf(base.settings, {}, 'input|GameEvents|evtCameraSnap').value, ['[Space]', '']);

  let next = edit(base, SHOP, { slot: 1, chord: '[,]' });
  assert.equal(next.settings.input.GameEvents.evtOpenShop, '[p],[,]');
  assert.deepEqual(rowOf(next.settings, next.edits, SHOP).value, ['[p]', '[,]']);
  assert.deepEqual(rowOf(next.settings, next.edits, SHOP).before, ['[p]', '[Shift][F3]']);
  next = edit(next, SHOP, { slot: 0, chord: '' });
  assert.equal(next.settings.input.GameEvents.evtOpenShop, '[<Unbound>],[,]');
  next = edit(next, SHOP, { slot: 1, chord: '' });
  assert.equal(next.settings.input.GameEvents.evtOpenShop, '[<Unbound>]');
  for (const chord of ['[[]', '[]]', '[Up Arrow]', '[Ctrl][Button 4]', '[Num+]', '[Semicolon]']) {
    next = edit(next, SPELL1, { chord });
    assert.deepEqual(rowOf(next.settings, next.edits, SPELL1).value, [chord]);
  }
  for (const chord of ['q', '[q],[w]', '[q][w]', '[]']) assert.throws(() => edit(base, SPELL1, { chord }), /inattendue/);
  assert.throws(() => edit(base, SPELL1, { slot: 1, chord: '[a]' }), /inattendue/);
});

test('annuler, ou revenir soi-même à la valeur d\'avant : plus rien à appliquer', () => {
  const base = start();
  const next = edit(base, SPELL1, { chord: '[a]' });
  assert.deepEqual(next.edits, { [SPELL1]: '[q]' });
  assert.deepEqual(undoEdit(next.settings, next.edits, SPELL1), base);
  assert.deepEqual(edit(next, SPELL1, { chord: '[q]' }), base);
  assert.deepEqual(buildPatch(next.settings, base.settings).input, { GameEvents: { evtCastSpell1: '[a]' } });
});

test('doublon : signalé sur les deux lignes, jamais réglé en silence', () => {
  const base = start({ GameEvents: { evtOpenShop: '[p],[F3]' } });
  const next = edit(base, SPELL1, { chord: '[w]' });
  assert.equal(next.settings.input.GameEvents.evtCastSpell2, '[w]', 'l\'autre action garde sa touche');
  assert.deepEqual(rowOf(next.settings, next.edits, SPELL1).conflicts, [{ id: SPELL2, slot: 0, label: 'Sort 2' }]);
  assert.deepEqual(rowOf(next.settings, next.edits, SPELL2).conflicts, [{ id: SPELL1, slot: 0, label: 'Sort 1' }]);
  assert.equal(hasConflicts(next.settings, next.edits), true);
  const solved = edit(next, SPELL2, { chord: '' });
  assert.equal(hasConflicts(solved.settings, solved.edits), false);

  // Emplacement secondaire et modificateurs dans le désordre
  const other = edit(start({ GameEvents: { evtOpenShop: '[p],[Ctrl][Shift][F3]' } }), SPELL1, { chord: '[Shift][Ctrl][F3]' });
  assert.deepEqual(rowOf(other.settings, other.edits, SPELL1).conflicts, [{ id: 'input|GameEvents|evtOpenShop', slot: 1, label: 'Ouvrir boutique' }]);
});

test('doublon déjà présent dans LoL, ou avec un raccourci TFT : pas une erreur', () => {
  const base = start({ GameEvents: { evtCastSpell3: '[w]', evtTFTReroll: '[d]' } });
  let next = edit(base, 'game|HUD|ShowTimestamps', false);
  assert.equal(hasConflicts(next.settings, next.edits), false);
  next = edit(next, SPELL1, { chord: '[d]' });
  assert.equal(hasConflicts(next.settings, next.edits), false);
});

test('les graphismes et la machine ne sont pas dans la page', () => {
  const ids = rowsOf(buildPage(settingsOf())).map(r => r.id);
  assert.ok(!ids.some(id => /Width|WindowMode|ShadowQuality/.test(id)));
  assert.equal(ids.length, Object.values(filterPortable(settingsOf())).flatMap(Object.values).flatMap(Object.keys).length);
});
