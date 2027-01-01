const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { settingsOf } = require('./fakeLcu.cjs');
const { buildPatch, filterPortable, describeChanges, patchKeys } = require('../../electron/lolSettings/settings.cjs');
const { candidateInstallDirs, readLockfile } = require('../../electron/lolSettings/leagueClient.cjs');

test('graphismes et réglages de la machine sont écartés', () => {
  const { game, input } = filterPortable({
    game: {
      General: { Width: 1, WindowMode: 1, SystemMouseSpeed: 1, GameMouseSpeed: 9 },
      Performance: { ShadowQuality: 1, FrameCapType: 2, EnableHUDAnimations: false },
      Mobile: { x: 1 },
      Voice: { InputDevice: 'micro', InputMode: 1 }
    },
    input: { HUDEvents: { evtOnUIMouse1: '[Button 1]', evtShowScoreBoard: '[Tab]' } }
  });
  assert.deepEqual(game, {
    General: { GameMouseSpeed: 9 }, Performance: { EnableHUDAnimations: false }, Voice: { InputMode: 1 }
  });
  assert.deepEqual(input, { HUDEvents: { evtShowScoreBoard: '[Tab]' } });
});

test('écritures équivalentes d\'une touche : aucune différence', () => {
  const a = settingsOf({ GameEvents: { evtX: '[<Unbound>]', evtY: '[Shift][q], [w]' } });
  const b = settingsOf({ GameEvents: { evtX: '', evtY: '[shift][Q],[w]' } });
  assert.deepEqual(buildPatch(a, b), { game: {}, input: {} });
});

test('un raccourci TFT ou replay ne prend pas la touche d\'un raccourci de jeu', () => {
  const wanted = settingsOf({ GameEvents: { evtTFTBuyXP: '[q]', evtTFTReroll: '[F9]' } });
  assert.deepEqual(buildPatch(wanted, settingsOf()).input, { GameEvents: { evtTFTReroll: '[F9]' } });
});

test('arrondis tolérés, vraies différences listées', () => {
  const patch = buildPatch(settingsOf({ HUD: { a: 0.3, b: 2 } }), settingsOf({ HUD: { a: 0.30000001, b: 1 } }));
  assert.deepEqual(patchKeys(patch), ['HUD.b']);
});

test('changements en clair', () => {
  const before = settingsOf({ GameEvents: { evtUseItem1: '[1]', evtToggleMinionHealthBars: '' } });
  const wanted = settingsOf({
    HUD: { MinimapScale: 3 },
    GameEvents: { evtCastSpell1: '[Shift][a],[Button 4]', evtUseItem1: '[<Unbound>]', evtToggleMinionHealthBars: '[Space]', evtCastAvatarSpell1: '[d]' }
  });
  assert.deepEqual(describeChanges(before, buildPatch(wanted, before)), {
    count: 5,
    keys: [
      { label: 'Sort 1', from: ['[q]'], to: ['[Shift][a]', '[Button 4]'] },
      { label: 'Objet 1', from: ['[1]'], to: 'aucune' },
      { label: 'PV des sbires ON/OFF', from: 'aucune', to: ['[Space]'] },
      { label: "Sort d'invocateur 1", from: 'par défaut', to: ['[d]'] }
    ]
  });
});

test('dossier de LoL trouvé via les fichiers de Riot, lockfile incomplet ignoré', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-riot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const lolDir = path.join(root, 'Jeux', 'League of Legends');
  const meta = path.join(root, 'Riot Games', 'Metadata', 'league_of_legends.live');
  fs.mkdirSync(meta, { recursive: true });
  fs.mkdirSync(lolDir, { recursive: true });
  fs.writeFileSync(path.join(meta, 'league_of_legends.live.product_settings.yaml'), `product_install_full_path: "${lolDir}"\n`);
  fs.writeFileSync(path.join(root, 'Riot Games', 'RiotClientInstalls.json'), JSON.stringify({
    associated_client: { [path.join(root, 'VALORANT')]: 'x', [path.join(root, 'League of Legends PBE')]: 'x' }
  }));
  const dirs = candidateInstallDirs(root);
  assert.equal(dirs[0], lolDir);
  assert.ok(!dirs.some(d => d.includes('VALORANT')));

  assert.equal(readLockfile(lolDir), null);
  fs.writeFileSync(path.join(lolDir, 'lockfile'), 'LeagueClient:1:');
  assert.equal(readLockfile(lolDir), null);
});
