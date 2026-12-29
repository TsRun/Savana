// Comptes : reconnaissance du compte connecté à Riot, ajout.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startSavana } = require('./helpers.cjs');

let savana, db, riot;
before(async () => {
  savana = await startSavana();
  ({ db, riot } = savana);
});
after(() => savana.stop());
beforeEach(() => savana.reset());

const add = (puuid, riotId) => db.addSmurf(savana.user.id, puuid, riotId, 'u', 'p');
const identify = async (riotId, puuid = 'puuid-local') => (await savana.post('/smurfs/identify', { puuid, riotId })).body.id;
/** Riot : `names` associe un Riot ID au PUUID que l'API donne avec la clé de Savana. */
const riotKnows = (names) => {
  riot.answer = (url) => {
    const [, name, tag] = url.match(/by-riot-id\/([^/]+)\/([^/?]+)/) || [];
    const puuid = names[`${decodeURIComponent(name)}#${tag}`];
    return puuid ? [200, { puuid }] : [404, {}];
  };
};

test('le compte connecté est reconnu même si son PUUID local diffère de celui en base', async () => {
  const id = add('p-api', 'Zephyr#EUW');
  riotKnows({ 'Zephyr#EUW': 'p-api' });
  assert.equal(await identify('Zephyr#EUW'), id);
});

test('après un changement de pseudo : reconnu, et le pseudo est mis à jour', async () => {
  const id = add('p-api', 'Zephyr#EUW');
  riotKnows({ 'Nouveau#1234': 'p-api' });
  assert.equal(await identify('Nouveau#1234'), id);
  assert.equal(db.getSmurfById(id).pseudo, 'Nouveau#1234');
  assert.equal(db.getSmurfById(id).last_updated, null, 'ne compte pas comme une actualisation');
});

test('deux comptes ont échangé leur pseudo : le PUUID tranche', async () => {
  const a = add('pa', 'Un#EUW');
  const b = add('pb', 'Deux#EUW');
  riotKnows({ 'Un#EUW': 'pb', 'Deux#EUW': 'pa' });
  assert.equal(await identify('Un#EUW'), b);
  assert.equal(await identify('Deux#EUW'), a);
});

test('Riot en panne : le pseudo suffit', async () => {
  const id = add('p-api', 'Zephyr#EUW');
  riot.answer = () => [500, {}];
  assert.equal(await identify('zephyr#euw'), id);
});

test('compte inconnu : aucun compte rendu', async () => {
  add('p-api', 'Zephyr#EUW');
  riotKnows({ 'Autre#1': 'px' });
  assert.equal(await identify('Autre#1'), null);
  assert.equal(await identify(null), null);
});

for (const url of ['/smurfs', '/friends']) {
  test(`ajout (${url}) : une clé refusée n'est pas confondue avec un compte introuvable`, async () => {
    const riotId = `Inconnu${url.slice(1)}#EUW`;
    riot.answer = () => [403, {}];
    const refused = await savana.post(url, { riotId });
    assert.equal(refused.status, 502);
    assert.match(refused.body.error, /clé API/);

    riot.answer = () => [500, {}];
    assert.match((await savana.post(url, { riotId })).body.error, /ne répond pas/);

    riot.answer = () => [404, {}];
    assert.equal((await savana.post(url, { riotId })).status, 404);
  });
}

test('un ami déjà dans la liste n\'est pas ajouté deux fois, même sous un nouveau pseudo', async () => {
  riotKnows({ 'Ami#EUW': 'p-ami', 'NouveauNom#EUW': 'p-ami' });
  assert.equal((await savana.post('/friends', { riotId: 'Ami#EUW' })).status, 201);
  const again = await savana.post('/friends', { riotId: 'NouveauNom#EUW' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /déjà dans ta liste/);
  assert.equal(db.getUserFriends(savana.user.id).length, 1);
});
