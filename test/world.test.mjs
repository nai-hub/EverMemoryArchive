import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorld } from '../src/world.mjs';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { cognition } from '../src/cognition.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { createSocial } from '../src/social.mjs';
import { sceneCatalogVersion } from '../src/tool-catalog.mjs';

const a = { worldInstanceId: 'world-1', personaId: 'actor-A', turnId: 'turn-1', rootEventId: 'root-1',
  runtimeGeneration: 1, permissionVersion: 2, leaseId: 'lease-1', attemptId: 'attempt-1', expiresAt: 500 };
const b = { ...a, personaId: 'actor-B' };
const seed = {
  places: [
    { id: 'place-a', name: '大厅', neighbors: ['place-b'] },
    { id: 'place-b', name: '小院', neighbors: ['place-a', 'place-c'] },
    { id: 'place-c', name: '小径', neighbors: [] },
  ],
  actors: [a, b].map(({ personaId }) => ({ personaId, placeId: 'place-a' })),
  items: [
    { id: 'item-1', name: '杯子', placeId: 'place-a' },
    { id: 'item-2', name: '地图', placeId: 'place-b' },
  ],
};
const call = (callId, name, args = {}) => ({ callId, name, args });
const take = (id, item) => call(id, 'take', { itemRef: item.itemRef });
const move = (id, destination) => call(id, 'move', { destinationRef: destination.destinationRef });
const put = (id, item, place) => call(id, 'put', { itemRef: item.itemRef, destinationRef: place.destinationRef });
const denied = (r, reasonCode = 'NOT_AVAILABLE') => assert.deepEqual(r.visible, { status: 'rejected', reasonCode });

function fixture(t, initial = seed) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE outbox(id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  const host = { time: 100, active: true, checks: 0, fail: false, loseReply: false };
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      if (host.loseReply) throw new Error('lost reply');
      return result;
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  }
  function authorize(c) {
    host.checks++;
    return host.active && c.worldInstanceId === a.worldInstanceId && [a.personaId, b.personaId].includes(c.personaId);
  }
  function publish(e) {
    assert.equal(db.isTransaction, true);
    assert.ok(db.prepare('SELECT 1 FROM world_calls WHERE receipt_id=?').get(e.receiptId));
    assert.ok(db.prepare('SELECT 1 FROM world_effects WHERE event_id=?').get(e.eventId));
    db.prepare('INSERT INTO outbox VALUES(?,?)').run(e.eventId, JSON.stringify(e));
    if (host.fail) throw new Error('outbox failed');
  }
  const open = (overrides = {}) => createWorld({ db, tx, authorize, publish, now: () => host.time, ...overrides });
  const events = () => db.prepare('SELECT payload FROM outbox ORDER BY rowid').all().map(row => JSON.parse(row.payload));
  const world = open();
  if (initial) world.seed(initial);
  return { ...world, db, host, events, open };
}

test('seed is atomic and cannot reset a live world on reopen', t => {
  const w = fixture(t, null);
  assert.throws(() => w.seed({ ...seed, items: [...seed.items, seed.items[0]] }));
  assert.throws(() => w.seed({ ...seed, places: seed.places.slice(0, 2) }));
  assert.equal(w.snapshot(a).status, 'rejected');
  w.seed(seed);
  w.dispatch(a, take('take', w.snapshot(a).items[0]));
  const reopened = w.open();
  assert.throws(() => reopened.seed(seed), /already seeded/);
  assert.equal(reopened.snapshot(a).inventory[0].name, '杯子');
  assert.equal(w.events().length, 1);
});

test('I03 is read-only; I06 reveals local items and exits, not the map or raw keys', t => {
  const w = fixture(t);
  w.db.exec('PRAGMA query_only=ON');
  const view = w.snapshot({ ...a, attemptId: null });
  w.db.exec('PRAGMA query_only=OFF');
  assert.equal(view.observedAt, 100);
  assert.equal(view.scope, 'local');
  assert.ok(view.version);
  assert.equal(view.place.name, '大厅');
  assert.deepEqual(view.items.map(i => i.name), ['杯子']);
  assert.deepEqual(view.destinations.map(d => d.name), ['小院']);
  assert.doesNotMatch(JSON.stringify(view), /地图|小径|actor-|place-|item-|lease-|world-1|root-1/);
  const observed = w.dispatch(a, call('look', 'observe', { areaRef: view.areaRef }));
  assert.ok(observed.receiptId);
  assert.deepEqual(observed.visible, view);
  const inspect = targetRef => call('inspect-' + targetRef, 'inspect', { targetRef });
  const close = w.dispatch(a, inspect(view.items[0].itemRef));
  assert.ok(close.visible.version);
  assert.deepEqual(close.visible, { status: 'inspected', source: 'world', scope: 'local', observedAt: 100,
    version: close.visible.version, kind: 'item', name: '杯子', held: false });
  const next = w.dispatch(a, inspect(view.destinations[0].destinationRef));
  assert.equal(next.visible.name, '小院');
  assert.doesNotMatch(JSON.stringify(next.visible), /地图|小径/);
  denied(w.dispatch(a, call('far', 'observe', { areaRef: view.destinations[0].destinationRef })));
  assert.deepEqual(w.events(), []);
});

test('take, move one edge, put here: location XOR holder, self-only evidence and ordered events', t => {
  const w = fixture(t);
  const start = w.dispatch(a, call('o', 'observe')).visible;
  const taken = w.dispatch(a, take('t', start.items[0]));
  assert.equal(taken.visible.status, 'committed');
  assert.equal(w.snapshot(a).inventory[0].itemRef, taken.visible.itemRef);
  assert.deepEqual(w.snapshot(b).items, []);
  assert.deepEqual(w.snapshot(b).inventory, []);
  denied(w.dispatch(a, put('remote', taken.visible, start.destinations[0])));
  denied(w.dispatch(a, move('floor', start.place)));
  const moved = w.dispatch(a, move('m', start.destinations[0]));
  assert.equal(moved.visible.status, 'committed');
  const there = w.snapshot(a);
  assert.equal(there.place.name, '小院');
  assert.equal(there.inventory[0].name, '杯子');
  denied(w.dispatch(a, put('stale', taken.visible, there.place)));
  const drop = put('p', there.inventory[0], there.place);
  const dropped = w.dispatch(a, drop);
  assert.equal(dropped.visible.status, 'committed');
  assert.equal(w.dispatch(a, { ...drop, args: { destinationRef: drop.args.destinationRef, itemRef: drop.args.itemRef } }).replayed, true);
  assert.deepEqual(w.snapshot(a).inventory, []);
  assert.deepEqual(w.snapshot(a).items.map(i => i.name), ['杯子', '地图']);
  assert.equal(w.snapshot(b).place.name, '大厅');
  assert.deepEqual(w.lookup(a, 'o').visible, start); // historical observation, not a fresh scan
  const events = w.events();
  assert.deepEqual(events.map(e => [e.type, e.seq]), [['item.transferred', 1], ['presence.moved', 1], ['item.transferred', 2]]);
  assert.equal(events[0].streamId, events[2].streamId);
  [taken, moved, dropped].forEach((r, i) => {
    const event = events[i];
    assert.equal(event.personaId, a.personaId);
    assert.equal(event.rootEventId, a.rootEventId);
    assert.equal(event.receiptId, r.receiptId);
    assert.deepEqual([event.eventId], r.eventIds);
    assert.deepEqual([event.evidenceId], r.evidenceIds);
    assert.equal(event.revision, r.beforeRevision + 1);
    assert.doesNotMatch(JSON.stringify(event.visible), /Ref|actor-|place-|item-|lease-|地图/);
  });
});

test('commit-time contention has one winner; hidden, stale and nonexistent are indistinguishable', t => {
  const w = fixture(t);
  const other = w.open();
  const shared = w.snapshot(a).items[0];
  const theirItem = other.snapshot(b).items[0];
  const loser = w.dispatch(a, take('race', shared), () => {
    assert.equal(w.db.isTransaction, false);
    assert.equal(other.dispatch(b, take('race', theirItem)).visible.status, 'committed');
  });
  denied(loser);
  assert.ok(loser.receiptId);
  for (const [id, itemRef] of ['item-1', 'missing', theirItem.itemRef, shared.itemRef].entries()) {
    denied(w.dispatch(a, call('miss' + id, 'take', { itemRef })));
  }
  assert.equal(w.lookup(a, 'race').receiptId, loser.receiptId);
  assert.deepEqual(w.snapshot(a).inventory, []);
  assert.equal(other.snapshot(b).inventory.length, 1);
  assert.equal(w.events().length, 1);
});

test('revision fences reject both item and position ABA, including during inspect', t => {
  const w = fixture(t);
  const first = w.snapshot(a);
  const inspect = call('inspect', 'inspect', { targetRef: first.items[0].itemRef });
  denied(w.dispatch(a, inspect, () => {
    const person = w.snapshot(b);
    const held = w.dispatch(b, take('borrow', person.items[0])).visible;
    assert.equal(w.dispatch(b, put('return', held, person.place)).visible.status, 'committed');
  }));
  denied(w.dispatch(a, take('old', first.items[0])));
  const second = w.snapshot(a);
  assert.notEqual(second.items[0].itemRef, first.items[0].itemRef);
  denied(w.dispatch(a, take('travel', second.items[0]), () => {
    w.dispatch(a, move('out', second.destinations[0]));
    w.dispatch(a, move('back', w.snapshot(a).destinations.find(p => p.name === '大厅')));
  }));
  assert.equal(w.snapshot(a).place.name, '大厅');
  denied(w.dispatch(a, move('stale', second.destinations[0])));
  assert.equal(w.events().length, 4);
});

test('authorization checked twice; expiry, revocation and missing origin fail closed', t => {
  const w = fixture(t);
  const item = w.snapshot(a).items[0];
  w.host.checks = 0;
  denied(w.dispatch(a, take('cancel', item), () => { w.host.active = false; }), 'FORBIDDEN');
  assert.equal(w.host.checks, 2);
  assert.equal(w.snapshot(a).status, 'rejected');
  w.host.active = true;
  assert.equal(w.lookup(a, 'cancel'), null);
  for (const key of Object.keys(a)) {
    denied(w.dispatch({ ...a, [key]: null }, take('missing', item)), 'FORBIDDEN');
  }
  denied(w.dispatch({ ...a, turnId: 1n }, take('bad', item)), 'FORBIDDEN');
  denied(w.dispatch(a, take('timeout', item), () => { w.host.time = a.expiresAt; }), 'FORBIDDEN');
  assert.deepEqual(w.events(), []);
  assert.equal(w.snapshot(a).status, 'rejected');
});

test('temporary references bind actor, turn, grant and purpose but survive a new attempt', t => {
  const w = fixture(t);
  const v = w.snapshot(a);
  for (const [i, delta] of [b, { turnId: 'new' }, { permissionVersion: 3 }, { runtimeGeneration: 2 },
    { leaseId: 'new' }, { rootEventId: 'new' }].entries()) {
    denied(w.dispatch({ ...a, ...delta }, take('bound' + i, v.items[0])));
  }
  denied(w.dispatch(a, call('type', 'take', { itemRef: v.destinations[0].destinationRef })));
  const next = { ...a, attemptId: 'next' };
  const receipt = w.dispatch(next, take('try', v.items[0]));
  assert.equal(receipt.visible.status, 'committed');
  assert.equal(w.lookup(b, 'try'), null);
  denied(w.lookup({ ...next, permissionVersion: 3 }, 'try'), 'FORBIDDEN');
  w.host.active = false;
  denied(w.lookup(next, 'try'), 'FORBIDDEN');
  denied(w.dispatch(next, take('try', v.items[0])), 'FORBIDDEN');
  w.host.active = true;
  w.host.time = a.expiresAt;
  denied(w.lookup(next, 'try'), 'FORBIDDEN');
});

test('same-key race, lost reply and 100 duplicate deliveries yield one effect and one receipt', t => {
  const w = fixture(t);
  const request = take('once', w.snapshot(a).items[0]);
  const racing = w.dispatch(a, request, () => {
    w.host.loseReply = true;
    assert.throws(() => w.dispatch(a, request), /lost reply/);
    w.host.loseReply = false;
  });
  assert.equal(racing.replayed, true);
  const reopened = w.open();
  assert.deepEqual(reopened.lookup(a, 'once'), racing);
  for (let i = 0; i < 100; i++) {
    assert.deepEqual(reopened.dispatch({ ...a, attemptId: `again-${i}` }, request, assert.fail), racing);
  }
  denied(reopened.dispatch(a, call('once', 'observe')), 'CONFLICT');
  denied(reopened.dispatch(a, call('once', 'take', { itemRef: 'different' })), 'CONFLICT');
  assert.equal(w.events().length, 1);
  assert.equal(w.db.prepare('SELECT count(*) n FROM world_calls').get().n, 1);
  assert.equal(reopened.snapshot(a).inventory.length, 1);
});

test('failed outbox rolls back effect, receipt and event; no transaction means no writes', t => {
  const w = fixture(t);
  const view = w.snapshot(a);
  w.host.fail = true;
  assert.throws(() => w.dispatch(a, take('fail', view.items[0])), /outbox failed/);
  assert.equal(w.lookup(a, 'fail'), null);
  assert.deepEqual(w.events(), []);
  assert.deepEqual(w.snapshot(a), view);
  assert.equal(w.db.prepare('SELECT count(*) n FROM world_effects').get().n, 0);
  assert.throws(() => w.open({ tx: fn => fn() }), /requires a transaction/);
});

test('no text parsing, authority injection, expanded arguments or unregistered capabilities', t => {
  const w = fixture(t);
  const view = w.snapshot(a);
  const req = take('no', view.items[0]);
  for (const raw of [null, JSON.stringify(req), { ...req, personaId: 'other' }, { ...req, callId: '' },
    { ...req, args: { ...req.args, count: 2 } }, call('no', 'observe', []), call('no', 'take', { itemRef: 1 }),
    call('no', 'put', req.args), call('no', 'inspect', req.args), call('no', 'move', { destinationRef: '' })]) {
    denied(w.dispatch(a, raw), 'INVALID_ARGUMENT');
  }
  denied(w.dispatch(a, call('no', 'read')), 'CAPABILITY_UNAVAILABLE');
  assert.equal(w.lookup(a, 'no'), null);
  assert.deepEqual(w.snapshot(a), view);
  assert.deepEqual(w.events(), []);
});

test('a full destination rejects put without losing the held object; exits are directed', t => {
  const full = Array.from({ length: 64 }, (_, i) => ({ id: `extra-${i}`, name: '石头', placeId: 'place-c' }));
  const w = fixture(t, { ...seed, items: [...seed.items, ...full] });
  const start = w.snapshot(a);
  w.dispatch(a, take('t', start.items[0]));
  w.dispatch(a, move('m', start.destinations[0]));
  w.dispatch(a, move('m2', w.snapshot(a).destinations.find(d => d.name === '小径')));
  const there = w.snapshot(a);
  assert.deepEqual(there.destinations, []);
  assert.equal(there.items.length, 64);
  assert.equal(new Set(there.items.map(i => i.itemRef)).size, 64);
  denied(w.dispatch(a, put('p', there.inventory[0], there.place)));
  assert.deepEqual(w.snapshot(a), there);
  assert.equal(w.events().length, 3);
});

test('EO-02 · move receipt embeds bounded local scene for multi-hop move without observe and preserves compact events', t => {
  const fourHopSeed = {
    places: [
      { id: 'place-a', name: '大厅', neighbors: ['place-b'] },
      { id: 'place-b', name: '小院', neighbors: ['place-a', 'place-c'] },
      { id: 'place-c', name: '小径', neighbors: ['place-b', 'place-d'] },
      { id: 'place-d', name: '图书馆', neighbors: ['place-c'] },
    ],
    actors: [a, b].map(({ personaId }) => ({ personaId, placeId: 'place-a' })),
    items: [
      { id: 'item-1', name: '杯子', placeId: 'place-a' },
      { id: 'item-2', name: '地图', placeId: 'place-b' },
      { id: 'item-3', name: '路牌', placeId: 'place-c' },
      { id: 'item-4', name: '潮汐表', placeId: 'place-d' },
    ],
  };
  const w = fixture(t, fourHopSeed);
  const start = w.snapshot(a);
  // 1st hop: 大厅 -> 小院 (only 1 move call, no observe call)
  const m1 = w.dispatch(a, move('m1', start.destinations.find(d => d.name === '小院')));
  assert.equal(m1.visible.status, 'committed');
  assert.equal(m1.visible.action, 'move');
  assert.equal(m1.visible.from, '大厅');
  assert.equal(m1.visible.to, '小院');
  assert.ok(Buffer.byteLength(JSON.stringify(m1.visible)) <= 16384);
  assert.equal(m1.visible.scene.status, 'observed');
  assert.equal(m1.visible.scene.place.name, '小院');
  assert.deepEqual(m1.visible.scene.destinations.map(d => d.name).sort(), ['大厅', '小径'].sort());
  assert.deepEqual(m1.visible.scene.items.map(i => i.name), ['地图']);

  // Cannot skip intermediate edge or reuse stale destinationRef
  denied(w.dispatch(a, move('skip', { destinationRef: start.destinations[0].destinationRef })));

  // 2nd hop: 小院 -> 小径 using ONLY m1.visible.scene.destinations (no observe!)
  const m2 = w.dispatch(a, move('m2', m1.visible.scene.destinations.find(d => d.name === '小径')));
  assert.equal(m2.visible.status, 'committed');
  assert.equal(m2.visible.scene.place.name, '小径');
  assert.deepEqual(m2.visible.scene.items.map(i => i.name), ['路牌']);

  // 3rd hop: 小径 -> 图书馆 using ONLY m2.visible.scene.destinations (no observe!)
  const m3 = w.dispatch(a, move('m3', m2.visible.scene.destinations.find(d => d.name === '图书馆')));
  assert.equal(m3.visible.status, 'committed');
  assert.equal(m3.visible.scene.place.name, '图书馆');
  assert.deepEqual(m3.visible.scene.items.map(i => i.name), ['潮汐表']);
  assert.equal(w.snapshot(a).place.name, '图书馆');

  // Replay preserves the exact move receipt with scene
  const replayed = w.dispatch(a, move('m1', start.destinations.find(d => d.name === '小院')));
  assert.equal(replayed.replayed, true);
  assert.deepEqual(replayed.visible, m1.visible);

  // world_observations must remain untouched by move
  assert.equal(w.db.prepare('SELECT count(*) n FROM world_observations').get().n, 0);

  // world_effects & published events keep compact { status, action, from, to } without scene
  const effectRows = w.db.prepare('SELECT fact FROM world_effects ORDER BY rowid').all().map(r => JSON.parse(r.fact));
  const published = w.events();
  assert.equal(effectRows.length, 3);
  assert.equal(published.length, 3);
  for (const [idx, expected] of [
    ['大厅', '小院'],
    ['小院', '小径'],
    ['小径', '图书馆'],
  ].entries()) {
    const compact = { status: 'committed', action: 'move', from: expected[0], to: expected[1] };
    assert.deepEqual(effectRows[idx].visible, compact);
    assert.deepEqual(published[idx].visible, compact);
    assert.equal(Object.hasOwn(effectRows[idx].visible, 'scene'), false);
  }
});

test('EO-02 · move scene respects facilities, container/ownership isolation, dark visibility=limited, facts compactness and actorScopes', t => {
  const worldInstanceId = 'eo02-world';
  let at = 100;
  const store = openStore({ file: ':memory:', worldInstanceId, projectId: 'eo02', clock: () => at });
  t.after(store.close);
  const people = runtime(store);
  const shared = { ...store, clock: () => at, person: people.person };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  const services = { ...shared, publish: events.publish };
  const body = material(services);
  const social = createSocial({ ...services, body });
  const world = createWorld({ ...services, body, social, memory, authorize: c => people.person(c.personaId)?.enabled === 1 });
  for (const [id, name] of [['aa', '观察者'], ['bb', '同行者']]) {
    people.register({ personaId: id, profile: name, tools: ['observe', 'move', 'sleep', 'take', 'put', 'open', 'close', 'use'], catalogVersion: sceneCatalogVersion });
  }
  world.seed({
    places: [
      { id: 'lit-hall', name: '灯厅', neighbors: ['peer-room'] },
      { id: 'peer-room', name: '会客厅', neighbors: ['lit-hall', 'dark-cellar'] },
      { id: 'dark-cellar', name: '暗室', neighbors: ['peer-room'] },
    ],
    actors: [
      { personaId: 'aa', name: '观察者', placeId: 'lit-hall' },
      { personaId: 'bb', name: '同行者', placeId: 'peer-room' },
    ],
    items: [
      { id: 'room-map', name: '大厅指南', placeId: 'peer-room' },
      { id: 'secret-item', name: '暗室秘密', placeId: 'dark-cellar' },
    ],
    facilities: [
      { id: 'peer-bench', name: '会客厅长椅', placeId: 'peer-room', template: 'seat', capacity: 1 },
      { id: 'dark-bench', name: '暗室长椅', placeId: 'dark-cellar', template: 'seat', capacity: 1 },
    ],
    objects: [
      { id: 'box-peer', name: '上锁木箱', rule: 1, shape: 'storage', placeId: 'peer-room', capacity: 2, opened: false },
      { id: 'secret-note', name: '箱内密信', rule: 1, shape: 'solid', inside: 'box-peer' },
      { id: 'b-held', name: '乙随身私物', rule: 1, shape: 'solid', holder: 'bb' },
    ],
  });
  body.light('dark-cellar', false);
  const ctxA = { worldInstanceId, personaId: 'aa', turnId: 'turn-a', rootEventId: 'root-a',
    runtimeGeneration: 1, permissionVersion: 1, leaseId: 'lease-a', attemptId: 'att-a', expiresAt: 5000 };
  const ctxB = { ...ctxA, personaId: 'bb', turnId: 'turn-b', rootEventId: 'root-b' };

  // Make bb enter preparing sleep so wakefulness is populated for actorScopes audit
  assert.equal(world.dispatch(ctxB, call('b-sleep', 'sleep', { duration: 60 })).visible.status, 'accepted');

  const hallView = world.snapshot(ctxA);
  const mPeer = world.dispatch(ctxA, move('m-peer', hallView.destinations.find(d => d.name === '会客厅')));
  assert.equal(mPeer.visible.status, 'committed');
  assert.equal(mPeer.visible.scene.place.name, '会客厅');
  assert.deepEqual(mPeer.visible.scene.items.map(i => i.name), ['大厅指南', '上锁木箱']);
  assert.deepEqual(mPeer.visible.scene.facilities.map(f => f.name), ['会客厅长椅']);
  assert.doesNotMatch(JSON.stringify(mPeer.visible.scene), /箱内密信|乙随身私物/);
  assert.equal(mPeer.visible.scene.actors.length, 1);
  assert.equal(mPeer.visible.scene.actors[0].name, '同行者');
  const peerOrigin = JSON.parse(store.db.prepare('SELECT origin FROM world_calls WHERE receipt_id=?').get(mPeer.receiptId).origin);
  assert.equal(peerOrigin.actorScopes.length, 1);
  assert.match(peerOrigin.actorScopes[0], /^[a-f0-9]{64}$/);

  // Move into unlit dark-cellar using move receipt scene destinationRef directly
  const mDark = world.dispatch(ctxA, move('m-dark', mPeer.visible.scene.destinations.find(d => d.name === '暗室')));
  assert.equal(mDark.visible.status, 'committed');
  assert.equal(mDark.visible.scene.visibility, 'limited');
  assert.equal(mDark.visible.scene.place.name, '暗室');
  assert.deepEqual(mDark.visible.scene.items, []);
  assert.equal(mDark.visible.scene.facilities, undefined);
  assert.equal(mDark.visible.scene.actors, undefined);
  assert.deepEqual(mDark.visible.scene.destinations.map(d => d.name), ['会客厅']);
  assert.doesNotMatch(JSON.stringify(mDark.visible.scene), /暗室秘密|暗室长椅/);
  const darkOrigin = JSON.parse(store.db.prepare('SELECT origin FROM world_calls WHERE receipt_id=?').get(mDark.receiptId).origin);
  assert.equal(darkOrigin.actorScopes, undefined);

  // Confirm world_observations has 0 entries from moves
  assert.equal(store.db.prepare('SELECT count(*) n FROM world_observations').get().n, 0);

  // Confirm facts / outbox / experiences only carry compact { status, action, from, to }
  events.drain();
  const moveFacts = store.db.prepare("SELECT payload FROM outbox o JOIN facts f USING(eventId) WHERE f.kind='presence.moved' ORDER BY f.seq").all()
    .map(r => JSON.parse(r.payload));
  assert.deepEqual(moveFacts, [
    { status: 'committed', action: 'move', from: '灯厅', to: '会客厅' },
    { status: 'committed', action: 'move', from: '会客厅', to: '暗室' },
  ]);
  const expDescriptions = store.db.prepare("SELECT description FROM experiences WHERE source='presence.moved' ORDER BY rowid").all()
    .map(r => JSON.parse(r.description));
  assert.deepEqual(expDescriptions, moveFacts);
});
