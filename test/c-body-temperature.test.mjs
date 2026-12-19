import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { createWorld } from '../src/world.mjs';
import { material } from '../src/material.mjs';
import { visibleDimensions } from '../src/body-dimensions.mjs';

const worldInstanceId = 'wi-c-g11';
const places = [
  { id: 'cold-room', name: '冷室', neighbors: ['hot-room'], temperature: 'cold' },
  { id: 'hot-room', name: '暖房', neighbors: ['cold-room', 'mild-room', 'legacy-room'], temperature: 'hot' },
  { id: 'mild-room', name: '温和房', neighbors: ['hot-room'], temperature: 'mild' },
  { id: 'legacy-room', name: '旧房间', neighbors: ['hot-room'] },
];
const actors = [
  { personaId: 'pa', placeId: 'cold-room' },
  { personaId: 'pb', placeId: 'cold-room' },
  { personaId: 'pc', placeId: 'legacy-room' },
];
const items = [{ id: 'water-1', name: '水', kind: 'water', portions: 2, placeId: 'cold-room' }];
const context = (personaId, turn = 1) => ({ personaId, worldInstanceId, turnId: `${personaId}-${turn}`,
  runtimeGeneration: 1, permissionVersion: 1, attemptId: 'attempt', leaseId: 'lease',
  rootEventId: `root-${personaId}-${turn}`, expiresAt: 999999 });

function fixture(t, { file = true, seed = true } = {}) {
  const dir = file ? mkdtempSync(join(tmpdir(), 'ema-c-body-')) : null;
  const f = { path: file ? join(dir, 'fixture.sqlite') : ':memory:', host: 100, tick: 0 };
  if (dir) t.after(() => rmSync(dir, { recursive: true, force: true }));
  f.open = () => {
    const store = openStore({ file: f.path, projectId: 'proj-c-g11', worldInstanceId, clock: () => f.host });
    const people = runtime(store);
    const clock = () => f.tick;
    const shared = { ...store, clock, person: people.person };
    const events = delivery(shared);
    const publish = event => { events.publish(event); return f.onPublish?.(event) ?? true; };
    const body = material({ ...shared, publish });
    const world = createWorld({ ...shared, body, publish, authorize: c => !!people.person(c.personaId)?.enabled });
    Object.assign(f, { ...store, people, events, body, world });
  };
  f.open();
  t.after(() => f.close());
  for (const actor of actors) f.people.register({ ...actor, profile: 'synthetic', tools: ['move', 'drink', 'rest'] });
  if (seed) f.world.seed({ places, actors, items });
  f.reopen = () => { f.close(); f.open(); };
  f.one = (sql, ...args) => f.db.prepare(sql).get(...args);
  f.rows = (sql, ...args) => f.db.prepare(sql).all(...args);
  f.rawBody = id => f.one('SELECT * FROM mat_bodies WHERE personaId=?', id);
  f.move = (id, destination) => f.tx(() => {
    assert.equal(f.body.beforeMove(id, f.tick), true);
    const actor = f.one('SELECT * FROM world_actors WHERE id=?', id);
    assert.equal(f.db.prepare('UPDATE world_actors SET place=?,revision=revision+1 WHERE id=? AND revision=?')
      .run(destination, id, actor.revision).changes, 1);
  });
  f.item = (c, name) => [...f.world.snapshot(c).items, ...f.world.snapshot(c).inventory].find(i => i.name === name);
  f.dispatchMove = (personaId, placeName, turn) => {
    const c = context(personaId, turn);
    const destination = f.world.snapshot(c).destinations.find(place => place.name === placeName);
    assert.ok(destination, `missing adjacent destination ${placeName}`);
    return f.world.dispatch(c, { callId: `move-${turn}`, name: 'move', args: { destinationRef: destination.destinationRef } });
  };
  return f;
}

test('G11 certified place boundaries accumulate cold, hot and mild intervals without changing legacy body fields', t => {
  const f = fixture(t);
  const c = context('pa');
  const legacy = f.rawBody('pa');
  assert.equal(f.body.snapshot(c).body.temperature, 'comfortable');
  f.tick = 1200;
  assert.equal(f.body.snapshot(c).body.temperature, 'cold');
  f.move('pa', 'hot-room');
  assert.deepEqual(f.rawBody('pa'), legacy);
  f.tick = 2400;
  assert.equal(f.body.snapshot(c).body.temperature, 'comfortable');
  f.tick = 3600;
  assert.equal(f.body.snapshot(c).body.temperature, 'hot');
  f.reopen();
  assert.equal(f.body.snapshot(c).body.temperature, 'hot');
  f.move('pa', 'mild-room');
  f.tick = 4200;
  const snap = f.body.snapshot(c).body;
  assert.equal(snap.temperature, 'comfortable');
  assert.deepEqual({ hunger: snap.hunger, thirst: snap.thirst, fatigue: snap.fatigue },
    { hunger: 'high', thirst: 'high', fatigue: 'high' });
  assert.deepEqual(f.rows(`SELECT place,fromAt,untilAt,temperature,rule FROM mat_body_place_history
    WHERE personaId='pa' ORDER BY fromAt`).map(row => ({ ...row })), [
    { place: 'cold-room', fromAt: 0, untilAt: 1200, temperature: 'cold', rule: 1 },
    { place: 'hot-room', fromAt: 1200, untilAt: 3600, temperature: 'hot', rule: 1 },
  ]);
});

test('G11 closed form is identical after intermediate reads, a cross-day reopen and one-shot evaluation', t => {
  const f = fixture(t);
  const a = context('pa'), b = context('pb');
  f.tick = 600;
  assert.equal(f.body.snapshot(a).body.temperature, 'comfortable');
  f.tick = 1800;
  assert.equal(f.body.snapshot(a).body.temperature, 'cold');
  f.reopen();
  f.tick = 86400;
  assert.equal(f.body.snapshot(a).body.temperature, 'cold');
  assert.equal(f.body.snapshot(b).body.temperature, 'cold');
  f.reopen();
  assert.equal(f.body.snapshot(a).body.temperature, f.body.snapshot(b).body.temperature);
  assert.equal(f.one('SELECT count(*) n FROM mat_body_place_history').n, 0);
});

test('G11 rollback and reopen do not invent a boundary; retry records it once', t => {
  const f = fixture(t);
  f.tick = 1200;
  assert.throws(() => f.tx(() => {
    f.body.beforeMove('pa', f.tick);
    throw Error('injected');
  }), /injected/);
  assert.equal(f.one("SELECT count(*) n FROM mat_body_place_history WHERE personaId='pa'").n, 0);
  assert.equal(f.one("SELECT at FROM mat_body_dimensions WHERE personaId='pa'").at, 0);
  f.reopen();
  f.move('pa', 'hot-room');
  f.reopen();
  assert.equal(f.one("SELECT count(*) n FROM mat_body_place_history WHERE personaId='pa'").n, 1);
  f.tick = 2400;
  assert.equal(f.body.snapshot(context('pa')).body.temperature, 'comfortable');
});

test('G11 legacy places stay disabled, first certified entry starts neutral, and an unrecorded move fails closed across reopen', t => {
  const f = fixture(t);
  const c = context('pc');
  assert.equal(f.body.snapshot(c).body.temperature, undefined);
  f.tick = 100;
  f.move('pc', 'hot-room');
  f.tick = 1300;
  assert.equal(f.body.snapshot(c).body.temperature, 'hot');

  f.tx(() => f.db.prepare("UPDATE world_actors SET place='mild-room',revision=revision+1 WHERE id='pc'").run());
  assert.equal(f.body.snapshot(c).body.temperature, undefined);
  f.tick = 1400;
  assert.equal(f.tx(() => f.body.beforeMove('pc', f.tick)), false);
  assert.equal(f.one("SELECT status FROM mat_body_dimensions WHERE personaId='pc'").status, 'needs_attention');
  f.reopen();
  assert.equal(f.body.snapshot(c).body.temperature, undefined);
  assert.equal(f.rawBody('pc').revision, 1);
});

test('G11 formal world.dispatch preserves multi-place intervals across a day and reopens without touching legacy body rows', t => {
  const f = fixture(t);
  const c = context('pa');
  const legacy = { ...f.rawBody('pa') };
  f.tick = 1200;
  assert.equal(f.dispatchMove('pa', '暖房', 11).outcome, 'committed');
  let position = f.one(`SELECT a.revision actorRevision,d.actorRevision dimensionRevision,d.pending
    FROM world_actors a JOIN mat_body_dimensions d ON d.personaId=a.id WHERE a.id='pa'`);
  assert.equal(position.actorRevision, position.dimensionRevision + 1);
  assert.equal(position.pending, 1);
  assert.equal(f.body.snapshot(c).body.temperature, 'cold');

  f.reopen();
  f.tick = 2400;
  assert.equal(f.dispatchMove('pa', '温和房', 12).outcome, 'committed');
  f.reopen();
  f.tick = 88800;
  assert.equal(f.dispatchMove('pa', '暖房', 13).outcome, 'committed');
  f.tick = 90000;
  assert.equal(f.body.snapshot(c).body.temperature, 'hot');
  assert.deepEqual({ ...f.rawBody('pa') }, legacy);
  assert.equal(f.one("SELECT expectedHistory FROM mat_body_dimension_registry WHERE personaId='pa'").expectedHistory, 3);
  assert.deepEqual(f.rows(`SELECT place,fromAt,untilAt,temperature FROM mat_body_place_history
    WHERE personaId='pa' ORDER BY fromAt`).map(row => ({ ...row })), [
    { place: 'cold-room', fromAt: 0, untilAt: 1200, temperature: 'cold' },
    { place: 'hot-room', fromAt: 1200, untilAt: 2400, temperature: 'hot' },
    { place: 'mild-room', fromAt: 2400, untilAt: 88800, temperature: 'mild' },
  ]);
  f.reopen();
  assert.equal(f.body.snapshot(c).body.temperature, 'hot');
  assert.deepEqual({ ...f.rawBody('pa') }, legacy);
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n, 3);
});

test('G11 a lost enrolled value or history is never rebuilt, skipped or amplified by reopen and repeated reads', t => {
  const lostValue = fixture(t);
  const c = context('pa');
  const legacy = { ...lostValue.rawBody('pa') };
  lostValue.tx(() => lostValue.db.prepare("DELETE FROM mat_body_dimensions WHERE personaId='pa'").run());
  assert.equal(lostValue.body.snapshot(c).body.temperature, undefined);
  lostValue.tick = 100;
  assert.equal(lostValue.dispatchMove('pa', '暖房', 21).outcome, 'committed');
  assert.equal(lostValue.one("SELECT count(*) n FROM mat_body_dimensions WHERE personaId='pa'").n, 0);
  assert.equal(lostValue.one("SELECT status FROM mat_body_dimension_registry WHERE personaId='pa'").status, 'needs_attention');
  lostValue.reopen();
  for (let i = 0; i < 100; i++) assert.equal(lostValue.body.snapshot(c).body.temperature, undefined);
  assert.equal(lostValue.one("SELECT count(*) n FROM mat_body_dimensions WHERE personaId='pa'").n, 0);
  assert.equal(lostValue.one("SELECT count(*) n FROM mat_body_place_history WHERE personaId='pa'").n, 0);
  assert.deepEqual({ ...lostValue.rawBody('pa') }, legacy);

  const lostHistory = fixture(t);
  lostHistory.tick = 1200;
  assert.equal(lostHistory.dispatchMove('pa', '暖房', 22).outcome, 'committed');
  assert.equal(lostHistory.one("SELECT expectedHistory FROM mat_body_dimension_registry WHERE personaId='pa'").expectedHistory, 1);
  lostHistory.tx(() => lostHistory.db.prepare("DELETE FROM mat_body_place_history WHERE personaId='pa'").run());
  assert.equal(lostHistory.body.snapshot(c).body.temperature, undefined);
  lostHistory.tick = 2400;
  assert.equal(lostHistory.dispatchMove('pa', '温和房', 23).outcome, 'committed');
  assert.equal(lostHistory.one("SELECT status FROM mat_body_dimension_registry WHERE personaId='pa'").status, 'needs_attention');
  assert.equal(lostHistory.one("SELECT expectedHistory FROM mat_body_dimension_registry WHERE personaId='pa'").expectedHistory, 1);
  assert.equal(lostHistory.one("SELECT count(*) n FROM mat_body_place_history WHERE personaId='pa'").n, 0);
  lostHistory.reopen();
  assert.equal(lostHistory.body.snapshot(c).body.temperature, undefined);
});

test('G11 pending accepts exactly one revision, while an adjacent move without its pre-boundary fails closed', t => {
  const f = fixture(t);
  f.tick = 1200;
  assert.equal(f.dispatchMove('pa', '暖房', 31).outcome, 'committed');
  assert.equal(f.body.snapshot(context('pa')).body.temperature, 'cold');
  f.tx(() => f.db.prepare("UPDATE world_actors SET place='mild-room',revision=revision+2 WHERE id='pa'").run());
  assert.equal(f.body.snapshot(context('pa')).body.temperature, undefined);
  assert.equal(f.tx(() => f.body.beforeMove('pa', f.tick)), false);
  assert.equal(f.one("SELECT status FROM mat_body_dimensions WHERE personaId='pa'").status, 'needs_attention');

  // cold-room -> hot-room is an edge, but no beforeMove marker exists for pb.
  f.tx(() => f.db.prepare("UPDATE world_actors SET place='hot-room',revision=revision+1 WHERE id='pb'").run());
  assert.equal(f.body.snapshot(context('pb')).body.temperature, undefined);
  assert.equal(f.tx(() => f.body.beforeMove('pb', f.tick)), false);
  f.reopen();
  assert.equal(f.body.snapshot(context('pb')).body.temperature, undefined);
});

test('G11 missing current environment definition stops at the last proof and is not recreated', t => {
  const f = fixture(t);
  const c = context('pa');
  f.tick = 1200;
  assert.equal(f.dispatchMove('pa', '暖房', 41).outcome, 'committed');
  f.tx(() => f.db.prepare("DELETE FROM mat_place_temperatures WHERE place='hot-room'").run());
  assert.equal(f.body.snapshot(c).body.temperature, undefined);
  f.tick = 2400;
  assert.equal(f.dispatchMove('pa', '温和房', 42).outcome, 'committed');
  assert.equal(f.one("SELECT status FROM mat_body_dimension_registry WHERE personaId='pa'").status, 'needs_attention');
  assert.equal(f.one("SELECT count(*) n FROM mat_place_temperatures WHERE place='hot-room'").n, 0);
  const unknown = f.one(`SELECT temperature,rule FROM mat_body_place_history
    WHERE personaId='pa' ORDER BY fromAt DESC LIMIT 1`);
  assert.equal(unknown.temperature, null);
  assert.equal(unknown.rule, null);
  f.reopen();
  assert.equal(f.body.snapshot(c).body.temperature, undefined);
});

test('G11 failed formal movement rolls back the temperature boundary and remains retryable after reopen', t => {
  const f = fixture(t);
  const c = context('pa');
  f.tick = 1200;
  f.onPublish = () => false;
  assert.throws(() => f.dispatchMove('pa', '暖房', 51), /synchronous publication/);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='pa'").place, 'cold-room');
  assert.equal(f.one("SELECT expectedHistory FROM mat_body_dimension_registry WHERE personaId='pa'").expectedHistory, 0);
  assert.equal(f.one("SELECT count(*) n FROM mat_body_place_history WHERE personaId='pa'").n, 0);
  assert.equal(f.body.snapshot(c).body.temperature, 'cold');
  f.onPublish = undefined;
  f.reopen();
  assert.equal(f.dispatchMove('pa', '暖房', 51).outcome, 'committed');
  assert.equal(f.one("SELECT count(*) n FROM mat_body_place_history WHERE personaId='pa'").n, 1);
});

test('G11 old empty records remain absent until movement and private exact state never enters visible snapshots', t => {
  const f = fixture(t);
  const c = context('pc');
  f.reopen();
  assert.equal(f.one("SELECT count(*) n FROM mat_body_dimension_registry WHERE personaId='pc'").n, 0);
  assert.equal(f.one("SELECT count(*) n FROM mat_body_dimensions WHERE personaId='pc'").n, 0);
  assert.deepEqual(f.body.snapshot({ ...c, permissionVersion: 2 }), {});
  const visible = f.body.snapshot(c).body;
  assert.equal(visible.temperature, undefined);
  assert.deepEqual(Object.keys(visible).toSorted(), ['fatigue', 'hunger', 'observedAt', 'thirst']);
  assert.doesNotMatch(JSON.stringify(visible), /value|rule|revision|place|pending|attention/);
});

test('body drinkPortion validates identity, authoritative time and foreground, and returns the original drink body evidence', t => {
  const f = fixture(t);
  const c = context('pa');
  assert.equal(f.body.canDrink(c), true);
  assert.equal(f.body.canDrink({ ...c, personaId: 'pb', subjectId: 'pa' }), false);
  assert.throws(() => f.body.drinkPortion(c, 0), /transaction/);
  const before = f.rawBody('pa');
  const result = f.tx(() => f.body.drinkPortion(c, 0));
  assert.deepEqual(result.effect, { beforeBodyRevision: before.revision, afterBodyRevision: before.revision + 1, from: 0, until: 0 });
  assert.deepEqual(result.body, { observedAt: 0, hunger: 'moderate', thirst: 'low', fatigue: 'moderate', temperature: 'comfortable' });
  assert.equal(f.rawBody('pa').thirst, 300);
  assert.throws(() => f.tx(() => f.body.drinkPortion(c, 1)), /NOT_AVAILABLE/);

  const rest = { callId: 'rest', name: 'rest', args: { duration: 60 } };
  assert.equal(f.world.dispatch({ ...c, turnId: 'pa-rest', rootEventId: 'root-rest' }, rest).outcome, 'accepted');
  assert.equal(f.body.canDrink(c), false);
  assert.throws(() => f.tx(() => f.body.drinkPortion(c, 0)), /NOT_AVAILABLE/);

  // Existing item-backed drink still owns its resource/effect event path.
  const b = context('pb');
  const water = f.item(b, '水');
  const original = f.world.dispatch(b, { callId: 'old-drink', name: 'drink', args: { itemRef: water.itemRef } });
  assert.equal(original.outcome, 'committed');
  assert.equal(original.visible.body.thirst, 'low');
  assert.equal(original.evidenceIds.length, 1);
});

test('visibleDimensions exposes only an own enumerable categorized temperature signal', () => {
  assert.deepEqual(visibleDimensions({ temperature: 'cold', preciseTemperature: -1400, unknown: 'x' }), { temperature: 'cold' });
  assert.deepEqual(visibleDimensions({ temperature: -1400 }), {});
  assert.deepEqual(visibleDimensions(Object.create({ temperature: 'hot' })), {});
  let read = false;
  const accessor = {};
  Object.defineProperty(accessor, 'temperature', { enumerable: true, get() { read = true; return 'hot'; } });
  assert.deepEqual(visibleDimensions(accessor), {});
  assert.equal(read, false);
  assert.deepEqual(visibleDimensions(null), {});
});

test('temperature declarations are opt-in and invalid content rolls the seed transaction back', t => {
  const f = fixture(t, { file: false, seed: false });
  assert.throws(() => f.world.seed({ places: [{ id: 'bad', name: '坏定义', temperature: 'unknown' }], actors: [], items: [] }),
    /invalid environment/);
  assert.equal(f.one('SELECT count(*) n FROM world_places').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM mat_place_temperatures').n, 0);
});

test('G11 loss of an interior interval or future rule cannot be hidden by the last intact boundary',t=>{
  for(const fault of ['delete','change','rule']) {
    const f=fixture(t),c=context('pa');f.tick=1200;
    f.dispatchMove('pa','暖房',61);f.tick=2400;f.dispatchMove('pa','温和房',62);
    if(fault==='rule') f.db.exec(`PRAGMA ignore_check_constraints=ON;
      UPDATE mat_place_temperatures SET rule=99 WHERE place='mild-room';PRAGMA ignore_check_constraints=OFF`);
    else f.db.exec(`${fault==='delete'?'DELETE FROM mat_body_place_history':"UPDATE mat_body_place_history SET temperature='hot'"}
      WHERE personaId='pa' AND ordinal=1`);
    f.reopen();assert.equal(f.body.snapshot(c).body.temperature,undefined);
    f.tick=2401;assert.equal(f.dispatchMove('pa','暖房',63).outcome,'committed');
    assert.equal(f.one("SELECT status FROM mat_body_dimension_registry WHERE personaId='pa'").status,'needs_attention');
    assert.equal(f.rawBody('pa').revision,1);
  }
});
