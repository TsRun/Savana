const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const { startSavana } = require('./helpers.cjs');

let savana, db, user;
before(async () => { savana = await startSavana(); db = savana.db; });
beforeEach(() => { savana.reset(); user = savana.user.id; });
after(() => savana.stop());

const OLD = '2026-01-01 10:00:00';
const NEW = '2099-01-01 10:00:00';
const row = (over = {}) => ({
  puuid: 'p1', pseudo: 'Zephyr#EUW', soloq_tier: 'SILVER', soloq_rank: 'IV', soloq_lp: 5, soloq_wins: 1, soloq_losses: 2,
  flex_tier: null, flex_rank: null, flex_lp: 0, flex_wins: 0, flex_losses: 0, level: 30, stats_json: { soloq: { games: 1 } }, sort_order: 0, last_updated: OLD, ...over
});
const file = (smurfs, more = {}) => ({ app: 'savana', version: 1, smurfs, friends: [], ...more });
const accounts = () => db.getUserSmurfs(user);

/** Compte déjà en base, actualisé maintenant. */
const known = () => {
  db.addSmurf(user, 'p1', 'Zephyr#EUW', 'login', 'mdp');
  const [account] = accounts();
  db.updateSmurfData(account.id, { soloq_tier: 'GOLD', soloq_rank: 'I', soloq_lp: 50, level: 99, stats_json: { soloq: { games: 20 } } });
  return account;
};

test('un export sans identifiants n\'efface pas ceux déjà enregistrés', () => {
  known();
  db.importUserData(user, file([row({ username: '', password: '' })]));
  assert.deepEqual([accounts()[0].username, accounts()[0].password], ['login', 'mdp']);
});

test('un export plus ancien ne remplace ni le rang, ni les stats, ni l\'ordre', () => {
  known();
  db.importUserData(user, file([row({ sort_order: 7 })]));
  const [a] = accounts();
  assert.deepEqual([a.soloq_tier, a.level, a.stats_json.soloq.games, a.sort_order], ['GOLD', 99, 20, null]);
  assert.notEqual(a.last_updated, OLD);
});

test('un export plus récent met à jour le rang, sans effacer ce qu\'il ne connaît pas', () => {
  known();
  db.importUserData(user, file([row({ last_updated: NEW, soloq_tier: 'PLATINUM', stats_json: null })]));
  assert.deepEqual([accounts()[0].soloq_tier, accounts()[0].stats_json.soloq.games], ['PLATINUM', 20]);
  db.importUserData(user, file([row({ last_updated: '2099-02-01 10:00:00', soloq_tier: null })]));
  assert.equal(accounts()[0].soloq_tier, 'PLATINUM');
});

test('export fait avec une autre clé API : reconnu par le Riot ID, ni doublon ni session perdue', () => {
  const account = known();
  db.addFriend(user, 'f1', 'Ami#EUW');
  db.importUserData(user, file([row({ puuid: 'autre', pseudo: 'zephyr#euw', username: 'login2' })], { friends: [{ puuid: 'autre2', pseudo: 'Ami#EUW' }] }));
  assert.equal(accounts().length, 1);
  assert.deepEqual([accounts()[0].session_key, accounts()[0].puuid, accounts()[0].username], [account.session_key, 'p1', 'login2']);
  assert.equal(db.getUserFriends(user).length, 1);
});

test('deux comptes ont échangé leur pseudo : le PUUID passe avant', () => {
  db.addSmurf(user, 'p1', 'A#1', 'a', 'a');
  db.addSmurf(user, 'p2', 'B#1', 'b', 'b');
  db.importUserData(user, file([row({ puuid: 'p2', pseudo: 'A#1', username: 'nouveau-b' }), row({ puuid: 'p1', pseudo: 'B#1' })]));
  assert.equal(accounts().length, 2);
  assert.equal(accounts().find(a => a.puuid === 'p2').username, 'nouveau-b');
  assert.equal(accounts().find(a => a.puuid === 'p1').username, 'a');
});

test('import qui échoue au milieu : rien n\'est changé', () => {
  known();
  assert.throws(() => db.importUserData(user, file([row({ username: 'changé' }), row({ puuid: 'p2', pseudo: 'B#1', level: {} })])));
  assert.equal(accounts().length, 1);
  assert.equal(accounts()[0].username, 'login');
  db.addSmurf(user, 'p3', 'C#1', '', ''); // la base reste utilisable
  assert.equal(accounts().length, 2);
});

test('sur une base vide, un ancien export en clair et un export protégé redonnent tout, dans l\'ordre', () => {
  db.importUserData(user, file([row({ puuid: 'p2', pseudo: 'B#1', sort_order: 1 }), row({ username: 'login', password: 'mdp' })], { preferences: { stats_queue: 'flex' } }));
  const check = () => {
    assert.deepEqual(accounts().map(a => [a.pseudo, a.username, a.password, a.soloq_tier, a.last_updated]),
      [['Zephyr#EUW', 'login', 'mdp', 'SILVER', OLD], ['B#1', '', '', 'SILVER', OLD]]);
    assert.ok(accounts().every(a => a.session_key));
    assert.equal(db.getUserPreferences(user).stats_queue, 'flex');
  };
  check();
  const exported = JSON.parse(JSON.stringify(db.exportUserData(user, 'secret')));
  savana.reset();
  user = savana.user.id;
  assert.throws(() => db.importUserData(user, exported, 'faux'), { code: 'BAD_PASSWORD' });
  db.importUserData(user, exported, 'secret');
  check();
});
