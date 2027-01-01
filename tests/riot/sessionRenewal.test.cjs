const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSessionRenewal } = require('../../electron/sessionRenewal.cjs');

/** Fichier de Riot inventé : `sub` est le compte, `ssid` le jeton de connexion. */
const yaml = ({ ssid = 'jeton', sub = 'puuid-1' } = {}) => Buffer.from(`riot-login:
    persist:
        region: "EUW"
        session:
            cookies:
            -   domain: "auth.exemple.test"
                name: "ssid"
                value: "${ssid}"
            -   domain: "auth.exemple.test"
                name: "sub"
                value: "${sub}"
`);

/** Une heure qui n'avance que par sleep(). `events` : ce qui arrive, par seconde écoulée. */
function setup(events = {}) {
  const pc = { time: 0, riot: yaml(), saved: yaml(), connected: 'k1', operation: 1, writes: [], log: [] };
  const renew = createSessionRenewal({
    store: {
      read: () => pc.saved && { content: pc.saved },
      write: (key, content) => { pc.writes.push(key); pc.saved = content; }
    },
    readRiotSession: () => pc.riot,
    connectedKey: async () => pc.connected,
    currentOperation: () => pc.operation,
    log: (line) => pc.log.push(line),
    now: () => pc.time,
    sleep: async (ms) => {
      const from = pc.time;
      pc.time += ms;
      for (const [second, run] of Object.entries(events)) if (second * 1000 > from && second * 1000 <= pc.time) run(pc);
    }
  });
  return { pc, renew: () => renew('k1') };
}

test('jetons remplacés par Riot : la copie du compte connecté est mise à jour', async () => {
  const { pc, renew } = setup({ 10: (p) => { p.riot = yaml({ ssid: 'neuf' }); } });
  assert.equal(await renew(), true);
  assert.deepEqual(pc.writes, ['k1']);
  assert.ok(pc.saved.includes('neuf'));
});

test('remplacés deux fois : la dernière version est gardée', async () => {
  const { pc, renew } = setup({ 5: (p) => { p.riot = yaml({ ssid: 'neuf' }); }, 20: (p) => { p.riot = yaml({ ssid: 'dernier' }); } });
  assert.equal(await renew(), true);
  assert.ok(pc.saved.includes('dernier'));
});

test('rien de neuf : rien n\'est écrit, et l\'attente a une fin', async () => {
  const { pc, renew } = setup();
  assert.equal(await renew(), false);
  assert.deepEqual(pc.writes, []);
  assert.ok(pc.time <= 65000, `${pc.time} ms`);
});

const neverWritten = {
  'autre compte connecté à LoL': (p) => { p.connected = 'k2'; },
  'compte inconnu, ou LoL fermé': (p) => { p.connected = null; },
  'fichier d\'un autre compte': (p) => { p.riot = yaml({ ssid: 'neuf', sub: 'puuid-2' }); },
  'fichier sans jeton': (p) => { p.riot = yaml({ ssid: '' }); },
  'fichier sans aucun cookie': (p) => { p.riot = Buffer.from('riot-login:\n'); },
  'fichier absent': (p) => { p.riot = null; },
  'session effacée entre-temps': (p) => { p.saved = null; }
};
for (const [name, change] of Object.entries(neverWritten)) {
  test(`${name} : la copie ne change pas`, async () => {
    const { pc, renew } = setup();
    pc.riot = yaml({ ssid: 'neuf' });
    change(pc);
    assert.equal(await renew(), false);
    assert.deepEqual(pc.writes, []);
  });
}

test('compte, opération ou copie qui change pendant la vérification : rien n\'est écrit à tort', async () => {
  for (const change of [(p) => { p.connected = 'k2'; }, (p) => { p.operation++; }, (p) => { p.saved = null; }]) {
    const { pc, renew } = setup({ 1: change });
    pc.riot = yaml({ ssid: 'neuf' });
    assert.equal(await renew(), false);
    assert.deepEqual(pc.writes, []);
  }
});

test('une erreur de lecture ou d\'écriture garde la copie, sans rien révéler au journal', async () => {
  const { pc, renew } = setup();
  Object.defineProperty(pc, 'riot', { get() { throw new Error('C:\\secret'); } });
  assert.equal(await renew(), false);
  assert.deepEqual(pc.writes, []);
  assert.doesNotMatch(pc.log.join('\n'), /secret|k1|puuid|jeton"/);
});
