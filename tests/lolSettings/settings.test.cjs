const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { settingsOf } = require('./fakeLcu.cjs');
const { buildPatch, filterPortable, findRefused } = require('../../electron/lolSettings/settings.cjs');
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

test('valeurs non gardées repérées, arrondis tolérés', () => {
  const patch = { game: { HUD: { a: 0.3, b: 2 } }, input: {} };
  assert.deepEqual(findRefused(patch, { game: { HUD: { a: 0.30000001, b: 1 } }, input: {} }), ['HUD.b']);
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
