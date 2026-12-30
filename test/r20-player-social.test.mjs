import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { openCore } from '../src/core.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { townWorld } from '../src/town-world.mjs';
import { setupHearing, playerListeners, playerSpeak } from '../src/player-social.mjs';

const actorId = 'resident-test';
const blocked = { message: 'BLOCKED' };
function fixture(t) {
  const options = { projectId: 'ema-resident-lab', worldInstanceId: 'test', file: ':memory:', clock: () => 1000 };
  const store = openStore(options);
  const { db, tx } = store;
  const core = openCore({ ...options, store, policy: fixturePolicy });
  t.after(() => core.close());
  townWorld(store);
  core.advance(100);
  const actors = [
    { personaId: 'aa', name: '小澄', placeId: 'square' },
    { personaId: 'bb', name: '小海', placeId: 'square', occluded: true },
    { personaId: 'cc', name: '小岚', placeId: 'garden' },
  ];
  for (const { personaId } of actors) core.register({ personaId, tools: ['observe', 'listen'], profile: '私人设定' });
  core.seed({ actors, items: [], places: [
    { id: 'square', name: '广场', neighbors: ['garden'] },
    { id: 'garden', name: '花园', neighbors: ['square'] },
  ] });
  tx(() => {
    setupHearing(db);
    db.prepare('INSERT INTO world_actors(id,place) VALUES(?,?)').run(actorId, 'square');
  });
  const list = () => tx(() => playerListeners(db, actorId));
  const request = { actorId, targetId: 'aa', revision: list()[0].revision, text: '早安，今天天气真好。',
    eventId: 'e1', receiptId: 'r1', tick: 100 };
  const speak = patch => tx(() => playerSpeak(db, { ...request, ...patch }));
  const move = (id, place) => tx(() => db.prepare('UPDATE world_actors SET place=?,revision=revision+1 WHERE id=?').run(place, id));
  const count = table => db.prepare(`SELECT count(*) n FROM ${table}`).get().n;
  const counts = () => ['social_speeches', 'social_hearing', 'player_hearing_pending'].map(count);
  return { db, tx, core, list, speak, move, count, counts, request };
}

test('R20-04 · daily speech freezes the target and an unseen bystander, not a reply or a personal delivery', t => {
  const { db, list, speak, count, counts, request } = fixture(t);
  assert.deepEqual(list(), [{ id: 'aa', name: '小澄', revision: request.revision }]);
  assert.deepEqual(speak(), { heard: true });
  assert.deepEqual(counts(), [1, 2, 2]);
  const speech = db.prepare('SELECT * FROM social_speeches').get();
  assert.deepEqual({ ...speech }, { eventId: 'e1', receiptId: 'r1', speakerId: actorId, targetId: 'aa', text: request.text,
    placeId: 'square', occurredAt: 100, isolatedZone: null, soundproofed: 0 });
  const rows = db.prepare(`SELECT eventId,listenerId,permissionVersion,listenerPlace,muffled,runtimeGeneration,listenerRevision
    FROM social_hearing JOIN player_hearing_pending USING(eventId,listenerId) ORDER BY listenerId`).all();
  assert.deepEqual(rows.map(row => ({ ...row })), ['aa', 'bb'].map(listenerId => ({ eventId: 'e1', listenerId,
    permissionVersion: 1, listenerPlace: 'square', muffled: 0, runtimeGeneration: 1, listenerRevision: 1 })));
  for (const table of ['turns', 'native_calls', 'world_calls', 'social_wakes', 'gate_attempt', 'experiences', 'cognition_history',
    'social_event_peers', 'town_public_sound', 'facts', 'outbox', 'inbox']) assert.equal(count(table), 0, table);
  assert.equal(count('people'), 3);
  assert.equal(count('social_actors'), 3);
});

test('R20-04 · late arrival cannot hear the earlier event, even after reinitialization', t => {
  const { db, tx, speak, move, list } = fixture(t);
  speak();
  move('cc', 'square');
  tx(() => setupHearing(db));
  assert.deepEqual(list().map(r => r.id), ['aa', 'cc']);
  speak({ eventId: 'e2', receiptId: 'r2' });
  assert.deepEqual(db.prepare("SELECT eventId FROM social_hearing WHERE listenerId='cc'").all().map(r => r.eventId), ['e2']);
});

test('R20-04 · soundproof, sleeping, isolated, private or invisible targets cannot be addressed', t => {
  const { core, list, speak, counts } = fixture(t);
  for (const field of ['soundproofed', 'asleep', 'isolatedZone', 'occluded']) {
    const zone = field === 'isolatedZone';
    core.setActorState('aa', { [field]: zone ? 'other' : true });
    assert.deepEqual(list(), []);
    assert.throws(() => speak(), blocked);
    core.setActorState('aa', { [field]: zone ? null : false });
  }
  for (const meta of [{ acoustic: 'silent' }, { acoustic: 'soundproof' }, { acoustic: 'open', isPrivate: true }]) {
    core.setPlaceMeta('square', meta);
    assert.deepEqual(list(), []);
    assert.throws(() => speak(), blocked);
  }
  assert.deepEqual(counts(), [0, 0, 0]);
  core.setPlaceMeta('square', { isPrivate: false, acoustic: 'muffled' });
  core.setActorState('bb', { soundproofed: true });
  speak({ revision: list()[0].revision });
  assert.deepEqual(counts(), [1, 1, 1]);
});

test('R20-04 · departure, return and permission changes fence stale targets without broadcasting', t => {
  const { db, tx, move, list, speak, counts } = fixture(t);
  move('aa', 'garden');
  assert.throws(() => speak(), blocked);
  move('aa', 'square');
  assert.throws(() => speak(), blocked);
  const { revision } = list()[0];
  tx(() => db.exec("UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='aa'"));
  assert.throws(() => speak({ revision }), blocked);
  assert.throws(() => speak({ targetId: 'missing' }), blocked);
  assert.deepEqual(counts(), [0, 0, 0]);
});

test('R20-04 · duplicate event/receipt and partial freeze failure leave no additional rows', t => {
  const { db, tx, speak, counts, request } = fixture(t);
  speak();
  for (const patch of [{}, { eventId: 'e2' }, { receiptId: 'r2', text: '另一句' }]) assert.throws(() => speak(patch), blocked);
  tx(() => {
    db.exec(`CREATE TEMP TRIGGER fail_second BEFORE INSERT ON player_hearing_pending
      WHEN NEW.listenerId='bb' BEGIN SELECT raise(ABORT,'stop'); END`);
    assert.throws(() => playerSpeak(db, { ...request, eventId: 'e2', receiptId: 'r2' }), blocked);
  });
  assert.deepEqual(counts(), [1, 2, 2]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
