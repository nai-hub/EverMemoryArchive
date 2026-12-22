import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { createWorld } from '../src/world.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';

// Synthetic I05 fixture. Real local transactions, world dispatch, authority
// rows and outbox. No provider, SDK, life decisions or external service.
const worldInstanceId = 'wi-vw-1';
const pages = Array.from({ length: 120 }, (_, i) => `第${i + 1}段的原文`);
const items = [
  { id: 'book-1', name: '纸书', kind: 'book', pages, contentRevision: 7 },
  { id: 'food-1', name: '早餐', kind: 'food', portions: 2 },
  { id: 'water-1', name: '泉水', kind: 'water', portions: 1 },
  { id: 'plain-1', name: '摆件', kind: 'unknown' },
].map(i => ({ ...i, placeId: 'study' }));
const places = [{ id: 'study', name: '书房', neighbors: ['hall'], lit: true },
  { id: 'hall', name: '厅', neighbors: ['study'], lit: false }];
const turn = (personaId, n = 1) => ({ personaId, worldInstanceId, turnId: `${personaId}-${n}`, runtimeGeneration: 1,
  permissionVersion: 1, attemptId: 'try', leaseId: 'lease', rootEventId: `root-${personaId}-${n}`, expiresAt: 1000 });
const a = turn('pa'), b = turn('pb');
const call = (callId, name, args) => ({ callId, name, args });
const ctl = (activityRef, operation) => ({ activityRef, operation });
const unavailable = r => assert.deepEqual(r.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

function fixture(t, { file = false, count = 2, seed = true, tick = 0 } = {}) {
  let path = ':memory:';
  if (file) {
    const dir = mkdtempSync(join(tmpdir(), 'ema-material-'));
    path = join(dir, 'fixture.sqlite');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
  }
  const actors = Array.from({ length: count }, (_, i) => ({ personaId: ['pa','pb'][i] ?? `actor-${i}`, placeId: 'study' }));
  const f = { host: 100, tick, path, seed: { actors, places, items } };
  const open = () => {
    const store = openStore({ file: path, projectId: 'proj-vw-1', worldInstanceId, clock: () => f.host });
    const people = runtime(store);
    const clock = () => f.tick;
    const shared = { ...store, clock, person: people.person };
    const events = delivery(shared);
    function publish(event) {
      assert.ok(store.db.isTransaction);
      events.publish(event);
      return f.onPublish?.(event);
    }
    const body = material({ ...shared, publish });
    const world = createWorld({ ...shared, body, publish, authorize: c => !!people.person(c.personaId)?.enabled });
    Object.assign(f, { ...store, people, body, world, events });
  };
  open();
  t.after(() => f.close());
  for (const actor of actors) f.people.register({ ...actor, profile: 'synthetic', tools: ['read','eat','drink','rest','sleep','controlActivity'] });
  if (seed) f.world.seed(f.seed);
  f.reopen = () => { f.close(); open(); };
  f.one = (sql, ...args) => f.db.prepare(sql).get(...args);
  f.rawBody = (c = a) => f.one('SELECT * FROM mat_bodies WHERE personaId=?', c.personaId);
  f.effects = () => f.db.prepare('SELECT fact FROM mat_effects ORDER BY rowid').all().map(r => JSON.parse(r.fact));
  f.snap = (c = a) => f.body.snapshot(c);
  f.item = (c, name) => {
    const s = f.world.snapshot(c);
    return [...s.items, ...s.inventory].find(i => i.name === name);
  };
  let id = 0;
  f.act = (c, name, args, hook) => f.world.dispatch(c, call(`call-${++id}`, name, args), hook);
  f.use = (c, name, item, hook) => f.act(c, name, { itemRef: f.item(c, item).itemRef }, hook);
  f.control = (c, op) => f.act(c, 'controlActivity', ctl(f.snap(c).activity.activityRef, op));
  return f;
}

test('seed and writes fail closed, local snapshots and item uses disclose no unseen page or precise body values', t => {
  const f = fixture(t, { seed: false });
  assert.throws(() => f.body.seed(f.seed), /transaction/);
  assert.throws(() => f.body.apply(a, call('x','rest',{ duration: 5 }), 'r'), /transaction/);
  for (const invalid of [{ pages: [] }, { pages: [''] }, { pages: new Array(3) }, { pages: ['x'.repeat(1025)] },
    { contentRevision: 0 }, { kind: 'food', portions: 0 }, { kind: 'water', portions: 2.5 }]) {
    assert.throws(() => f.world.seed({ ...f.seed, items: [{ ...items[0], ...invalid }] }));
    assert.equal(f.one('SELECT count(*) n FROM mat_bodies').n, 0);
  }
  f.world.seed(f.seed);
  assert.deepEqual(f.body.describe(a,'book-1'), { uses: ['read'], pages: 120, progress: 0 });
  assert.deepEqual(f.body.describe(a,'plain-1'), {});
  assert.equal(f.body.available('plain-1'), true);
  assert.equal(f.body.available('missing'), false);
  assert.deepEqual(f.snap({ ...a, worldInstanceId: 'other' }), {});
  assert.deepEqual(f.snap({ ...a, permissionVersion: 2 }), {});
  const visible = f.world.snapshot(a);
  assert.deepEqual(f.item(a, '早餐').uses, ['eat']);
  assert.equal(f.snap().body.hunger, 'moderate');
  assert.doesNotMatch(JSON.stringify([visible,f.snap()]), /原文|pa-|book-1|1800|revision|lease/);
  for (const duration of [0, -1, 1.1, Number.MAX_SAFE_INTEGER, 86401, '1']) {
    assert.equal(f.body.check(a, { name: 'rest', args: { duration } }), false);
  }
  unavailable(f.use(a, 'drink', '早餐'));
  unavailable(f.use(a, 'read', '摆件'));
  unavailable(f.use(a, 'eat', '纸书'));
  assert.equal(f.effects().length, 0);
});

test('V-W06 single portion contention, lost response, stale refs and depletion through the world ledger', t => {
  const f = fixture(t, { file: true });
  const tryA = call('a-drink', 'drink', { itemRef: f.item(a,'泉水').itemRef });
  const tryB = call('b-drink', 'drink', { itemRef: f.item(b,'泉水').itemRef });
  const before = f.rawBody();
  let winner;
  unavailable(f.world.dispatch(a, tryA, () => { winner = f.world.dispatch(b, tryB); }));
  assert.equal(winner.outcome, 'committed');
  assert.equal(winner.visible.body.thirst, 'low');
  assert.equal(winner.visible.portions, 0);
  assert.equal(winner.evidenceIds.length, 1);
  assert.deepEqual(f.rawBody(), before);
  assert.equal(f.rawBody(b).revision, 2);
  assert.equal(f.item(a,'泉水'), undefined);
  assert.equal(f.body.available('water-1'), false);
  unavailable(f.act(a,'take',tryA.args));
  // Simulate a stale floor row with the exact pre-consumption revision.
  f.tx(() => f.db.exec("UPDATE world_entities SET placeId='study',revision=1 WHERE id='water-1'"));
  assert.equal(f.body.available('water-1'), false);
  unavailable(f.act(a,'take',tryA.args));
  f.reopen();
  for (let i = 0; i < 100; i++) assert.equal(f.world.dispatch(b, tryB).receiptId, winner.receiptId);
  assert.equal(f.effects().length, 1);
  assert.equal(f.events.drain(), 1);
  assert.deepEqual(f.events.memories('pa'), []);
  assert.equal(f.events.memories('pb')[0].source, 'item.consumed');
});

test('take, consume, put and consume share revision fencing and a contiguous I08 stream', t => {
  const f = fixture(t);
  const held = f.use(a, 'take', '早餐').visible.itemRef;
  const first = f.act(a,'eat',{ itemRef: held });
  assert.equal(first.visible.body.hunger, 'low');
  assert.equal(first.visible.portions, 1);
  unavailable(f.act(a,'eat',{ itemRef: held }));
  assert.equal(f.act(a,'put',{ itemRef: f.item(a,'早餐').itemRef,
    destinationRef: f.world.snapshot(a).place.destinationRef }).outcome, 'committed');
  assert.equal(f.use(b,'eat','早餐').visible.portions, 0);
  assert.equal(f.item(b,'早餐'), undefined);
  assert.equal(f.events.drain(), 4);
  assert.equal(f.one("SELECT count(*) n FROM outbox WHERE state='confirmed'").n, 4);
  assert.equal(f.one('SELECT count(DISTINCT streamId) n FROM facts').n, 1);
  assert.equal(f.one('SELECT sum(portions) n FROM entity_consumables WHERE kind=\'food\'').n, 0);
});

test('publication failure rolls back consumption, body revision, activity, call, evidence and outbox', t => {
  const f = fixture(t);
  const before = f.rawBody();
  for (const fail of [() => false, async () => true, () => { throw Error('injected'); }]) {
    f.onPublish = fail;
    assert.throws(() => f.use(a,'eat','早餐'));
    assert.throws(() => f.use(a,'drink','泉水'));
    assert.throws(() => f.use(a,'read','纸书'));
    assert.deepEqual(f.rawBody(), before);
    assert.equal(f.item(a,'早餐').portions, 2);
    assert.equal(f.item(a,'泉水').portions, 1);
    assert.equal(f.snap().activity, null);
    for (const table of ['mat_grants','mat_effects','world_calls','facts','outbox']) {
      assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n, 0);
    }
  }
});

test('V-W07 exact SYN-W1 cut, restart, private evidence and explicit new-generation resume', t => {
  const f = fixture(t, { file: true, tick: 10020 });
  const prior = f.item(b,'纸书').itemRef;
  const r = f.use(a, 'read', '纸书');
  assert.equal(r.outcome, 'accepted');
  assert.equal(r.visible.activity.progress, 0);
  assert.deepEqual(r.evidenceIds, []);
  assert.doesNotMatch(JSON.stringify(r), /原文/);
  f.tick = 10079;
  assert.equal(f.body.advance(), 0);
  f.tick = 10200;
  assert.equal(f.body.light('study', false, 'cut'), true);
  assert.equal(f.body.light('study', false, 'cut'), false);
  assert.equal(f.body.light('study', false), false);
  assert.equal(f.snap().activity.status, 'paused');
  assert.equal(f.snap().activity.progress, 3);
  assert.equal(f.snap().activity.reasonCode, 'TOO_DARK');
  assert.equal(f.snap().activity.text, undefined);
  assert.equal(f.snap().lit, false);
  assert.equal(f.body.advance(), 0);
  assert.equal(f.item(b,'纸书'),undefined);
  assert.deepEqual(f.body.describe(b,'book-1'),{});
  assert.equal(f.one("SELECT count(*) n FROM mat_cursors WHERE personaId='pb'").n,0);
  assert.equal(f.one("SELECT revision FROM world_entities WHERE id='book-1'").revision, 1);
  const evidence = f.effects().filter(e => e.evidenceId);
  assert.deepEqual(evidence.map(e => e.occurredAt), [10080,10140,10200]);
  assert.ok(evidence.every(e => e.sourceReceipt === r.receiptId));
  assert.equal(evidence.at(-1).environmentEventId, f.one("SELECT eventId FROM mat_environment WHERE sourceId='cut'").eventId);
  assert.deepEqual(evidence.map(e => e.visible.text), pages.slice(0,3));
  assert.ok(evidence.every(e => e.effect.contentRevision === 7 && e.rootEventId === a.rootEventId));
  f.reopen();
  const next = turn('pa',2);
  unavailable(f.control(next,'resume'));
  unavailable(f.act(b,'read',{itemRef:prior}));
  unavailable(f.act(b,'inspect',{targetRef:prior}));
  f.tick = 10500;
  assert.equal(f.body.light('study', true, 'back'), true);
  assert.equal(f.body.light('study', false, 'cut'), false);
  assert.throws(() => f.body.light('study', false, 'back'), /CONFLICT/);
  assert.equal(f.snap().lit, true);
  assert.equal(f.snap().activity.status, 'paused');
  assert.equal(f.snap().activity.text, pages[2]);
  assert.equal(f.body.advance(), 0);
  assert.equal(f.events.drain(), 4);
  assert.equal(f.events.memories('pb').length, 0);
  assert.doesNotMatch(JSON.stringify(f.events.memories('pa')), /第4段|activityRef|book-1/);
  const old = f.snap().activity.activityRef;
  unavailable(f.act(next,'controlActivity',ctl(old,'resume')));
  unavailable(f.act(b,'controlActivity',ctl(old,'cancel')));
  const resumed = f.control(next,'resume');
  assert.equal(resumed.generation, 2);
  assert.equal(resumed.activityId, r.activityId);
  assert.equal(resumed.visible.activity.progress, 3);
  f.tick += 59;
  assert.equal(f.body.advance(), 0);
  f.tick++;
  assert.equal(f.body.advance(), 1);
  assert.equal(f.snap().activity.text, pages[3]);
  unavailable(f.act(next,'controlActivity',ctl(resumed.visible.activityRef,'cancel')));
  assert.equal(f.control(next,'cancel').visible.activity.status,'cancelled');
  assert.equal(f.item(a,'纸书').progress, 4);
  f.tick += 86400;
  assert.equal(f.body.advance(), 0);
  const fresh = f.use(turn('pa',3),'read','纸书');
  assert.equal(fresh.visible.activity.progress, 4);
  assert.notEqual(fresh.activityId, r.activityId);
});

test('read authorization checks the actual page, actor, light, item and content revision on every boundary', t => {
  const f = fixture(t);
  unavailable(f.use(a, 'read','纸书', () => f.body.light('study', false)));
  assert.equal(f.snap().activity, null);
  f.body.light('study', true);
  f.use(a,'read','纸书');
  f.tick = 119;
  f.body.light('study', false);
  assert.equal(f.snap().activity.reasonCode, 'TOO_DARK');
  assert.equal(f.snap().activity.progress, 1);
  f.body.light('study', true);
  const next = turn('pa',2);
  f.control(next, 'resume');
  f.tick += 1;
  assert.equal(f.body.advance(), 0);
  const held = f.use(b,'take','纸书').visible.itemRef;
  assert.equal(f.snap().activity.text, undefined);
  assert.deepEqual(f.body.describe(a,'book-1'), {});
  f.act(b,'put',{ itemRef: held, destinationRef: f.world.snapshot(b).place.destinationRef });
  f.tick += 60;
  f.body.advance();
  assert.equal(f.snap().activity.status,'paused');
  assert.equal(f.snap().activity.progress,1);
  f.db.exec("UPDATE entity_readables SET contentRevision=8 WHERE entityId='book-1'");
  unavailable(f.control(turn('pa',3), 'resume'));
  assert.equal(f.snap().activity.text, undefined);
  f.db.exec("UPDATE entity_readables SET contentRevision=7 WHERE entityId='book-1'");
  f.control(turn('pa',3), 'resume');
  f.db.exec("UPDATE mat_pages SET body='wrong version' WHERE page=2");
  f.tick += 60;
  assert.equal(f.body.advance(), 0);
  assert.equal(f.snap().activity.status, 'NEEDS_ATTENTION');
  assert.equal(f.item(a,'纸书').progress,1);
  assert.doesNotMatch(JSON.stringify(f.effects()), /wrong version|第2段/);
});

test('one real page completes a short book once, with no future read or resume credit', t => {
  const f = fixture(t, { seed: false });
  f.world.seed({ ...f.seed, items: [{ ...items[0], pages: ['short'] }] });
  const read = f.use(a, 'read', '纸书');
  f.tick = 60;
  assert.equal(f.body.advance(), 1);
  assert.equal(f.snap().activity.status, 'completed');
  assert.equal(f.snap().activity.text, 'short');
  assert.equal(f.snap().activity.activityRef, undefined);
  assert.equal(f.body.advance(), 0);
  unavailable(f.act(a,'controlActivity',ctl(read.visible.activityRef, 'resume')));
  unavailable(f.use(turn('pa', 2), 'read', '纸书'));
  assert.deepEqual(f.effects().map(e => e.type), ['activity.started','activity.ended']);
});

test('V-W08 sleep: preparing, actual asleep interval across reopen, one noise interruption and no automatic resumption', t => {
  const f = fixture(t, { file: true, tick: 5000 });
  const breakfast = f.item(a,'早餐');
  const destination = f.world.snapshot(a).destinations[0];
  const r = f.act(a,'sleep',{ duration: 1000 });
  assert.equal(r.visible.activity.stage, 'preparing');
  const baseline = f.rawBody();
  f.tick = 5029;
  assert.equal(f.body.advance(), 0);
  assert.deepEqual(f.rawBody(), baseline);
  unavailable(f.act(a,'eat',{itemRef:breakfast.itemRef}));
  f.tick = 5100;
  assert.equal(f.body.advance(), 1);
  assert.equal(f.snap().activity.stage,'asleep');
  assert.equal(f.effects().at(-1).occurredAt, 5030);
  assert.equal(f.world.snapshot(a).status,'rejected');
  unavailable(f.act(a,'take',{itemRef:breakfast.itemRef}));
  unavailable(f.act(a,'move',{destinationRef:destination.destinationRef}));
  unavailable(f.act(a,'observe',{}));
  assert.deepEqual(f.rawBody(), baseline);
  f.reopen();
  f.tick = 5210;
  assert.equal(f.body.noise('study','wake'), true);
  assert.equal(f.body.noise('study','wake'), false);
  assert.equal(f.snap().activity.status, 'paused');
  assert.equal(f.snap().activity.stage, 'awake');
  assert.equal(f.snap().activity.reasonCode, 'NOISE');
  assert.equal(f.effects().at(-1).environmentEventId, f.one("SELECT eventId FROM mat_environment WHERE sourceId='wake'").eventId);
  assert.equal(f.snap().activity.progress, 180);
  const after = f.rawBody();
  assert.equal(after.revision, baseline.revision + 1);
  assert.equal(after.fatigue, baseline.fatigue + 30 - 180 * 4);
  assert.equal(f.snap().body.fatigue, 'low');
  assert.deepEqual(f.effects().at(-1).effect,
    { beforeBodyRevision: 1, afterBodyRevision: 2, from: 5030, until: 5210, amount: 180, unit: 'second' });
  f.tick += 86400;
  assert.equal(f.body.advance(), 0);
  assert.deepEqual(f.rawBody(), after);
  assert.equal(f.snap().activity.stage, 'awake');
  assert.equal(f.snap().body.fatigue, 'high');
  assert.equal(f.events.drain(), 3);
  assert.equal(f.events.memories('pb').length, 0);
});

test('sleep interrupted in preparation recovers nothing, resume prepares again and finishes a bounded interval', t => {
  const f = fixture(t);
  const before = f.rawBody();
  f.act(a, 'sleep', { duration: 60 });
  f.tick = 29;
  assert.equal(f.control(a, 'pause').visible.activity.progress, 0);
  assert.deepEqual(f.rawBody(), before);
  assert.equal(f.effects().filter(e => e.evidenceId).length, 0);
  f.tick = 100;
  assert.equal(f.control(turn('pa',2), 'resume').visible.activity.stage,'preparing');
  f.tick = 10000;
  assert.equal(f.body.advance(), 1);
  assert.equal(f.snap().activity.progress,60);
  assert.equal(f.snap().activity.status,'completed');
  assert.equal(f.snap().activity.stage,'awake');
  assert.equal(f.rawBody().at,190);
  assert.equal(f.rawBody().fatigue,before.fatigue + 130 - 60 * 4);
});

test('rest pause/resume/cancel persists only actual intervals, invalidates earlier refs and ignores unrelated changes', t => {
  const f = fixture(t);
  const r = f.act(a,'rest',{ duration: 500 });
  unavailable(f.act(a,'sleep',{ duration: 1 }));
  f.tick = 100;
  f.body.light('study',false);
  f.body.noise('study');
  assert.equal(f.snap().activity.stage,'resting');
  const pause = f.control(a,'pause');
  assert.equal(pause.visible.activity.progress,100);
  assert.equal(f.rawBody().fatigue,1600);
  unavailable(f.act(a,'controlActivity',ctl(r.visible.activityRef,'cancel')));
  const next = turn('pa',2);
  f.tick = 200;
  const resumed = f.control(next,'resume');
  assert.equal(resumed.generation,2);
  f.tick = 500;
  assert.equal(f.body.advance(),0);
  assert.equal(f.control(next,'cancel').visible.activity.progress,400);
  assert.equal(f.rawBody().fatigue,1100);
  f.tick = 600;
  assert.equal(f.body.advance(),0);
  assert.equal(f.snap().activity.status,'cancelled');
  assert.equal(f.effects().filter(e => e.evidenceId).length,2);
});

test('V-W09 seven days offline, 100 polls and three reopens settle only the finite, already granted prefix', t => {
  const f = fixture(t, { file: true });
  f.use(a,'read','纸书');
  f.tick = 7 * 86400;
  f.reopen();
  assert.equal(f.snap().activity.progress,0);
  assert.equal(f.body.advance(),1);
  for (let i = 0; i < 100; i++) {
    if (i < 3) f.reopen();
    assert.equal(f.body.advance(),0);
  }
  assert.equal(f.snap().activity.reasonCode,'GRANT_LIMIT');
  assert.equal(f.snap().activity.progress,3);
  assert.equal(f.snap(b).activity,null);
  assert.equal(f.effects().length,4);
  assert.equal(f.effects().at(-1).occurredAt,180);
  assert.equal(f.one('SELECT count(*) n FROM turns').n,0);
  assert.equal(f.one("SELECT count(*) n FROM outbox WHERE recipientRef='pb'").n,0);
});

test('V-W09 backlog has a bounded per-call batch and a durable cursor', t => {
  const f = fixture(t, { count: 105 });
  for (const { personaId } of f.seed.actors) {
    assert.equal(f.act(turn(personaId), 'rest', { duration: 10 }).outcome, 'accepted');
  }
  f.tick = 9;
  assert.equal(f.body.advance(),0);
  f.tick = 10;
  const counts = Array.from({ length: 8 }, () => f.body.advance());
  assert.deepEqual(counts,[16,16,16,16,16,16,9,0]);
  assert.equal(f.one('SELECT count(*) n FROM mat_bodies WHERE revision=2').n,105);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n,105);
});

test('V-W11 separate clocks, expired chat authority and durable lease expiry fence a late publication', t => {
  const f = fixture(t, { file: true });
  f.act(a,'rest',{ duration: 50 });
  const before = f.rawBody();
  f.host = 5000;
  assert.equal(f.body.advance(),0);
  f.tick = 50;
  f.onPublish = () => { f.host += 1000; };
  assert.throws(() => f.body.advance(),/EXPIRED_STAGE_LEASE/);
  assert.deepEqual(f.rawBody(),before);
  assert.equal(f.effects().length,1);
  f.onPublish = undefined;
  f.reopen();
  assert.equal(f.body.advance(),1);
  assert.equal(f.rawBody().revision,2);
  assert.equal(f.effects().at(-1).occurredAt,50);
  assert.equal(f.effects().at(-1).rootEventId,a.rootEventId);
  assert.equal(f.effects().at(-1).turnId,a.turnId);
  assert.equal(f.body.advance(),0);
});

test('retry bound survives reopen and world time cannot age a host lease', t => {
  const f = fixture(t, { file: true });
  f.use(a, 'read','纸书');
  f.tick = 120;
  f.onPublish = e => { if (e.visible.progress === 2) throw Error('outbox unavailable'); };
  for (let i = 1; i <= 3; i++) {
    assert.throws(() => f.body.advance(), /outbox unavailable/);
    assert.equal(f.one('SELECT attempts FROM mat_activities').attempts, i);
    assert.equal(f.effects().length,1);
    assert.equal(f.one('SELECT count(*) n FROM mat_cursors').n,0);
    f.tick += 86400;
    f.reopen();
    assert.equal(f.body.advance(),0);
    f.host += 1000;
  }
  assert.equal(f.body.advance(),0);
  assert.equal(f.snap(turn('pa',2)).activity.status, 'NEEDS_ATTENTION');
  assert.equal(f.one('SELECT count(*) n FROM facts').n,1);
});

test('revocation, stale activity refs, movement ABA and incompatible rules cannot issue effects', t => {
  const f = fixture(t);
  f.act(a,'rest',{ duration: 20 });
  f.use(b,'read','纸书');
  const old = f.snap().activity.activityRef;
  f.people.rotate('pa',1,{ enabled:true, tools:['rest','controlActivity'] });
  const rotated = { ...turn('pa',2),permissionVersion:2,runtimeGeneration:2 };
  assert.deepEqual(f.snap(),{});
  assert.equal(f.snap(rotated).activity,null);
  unavailable(f.act(rotated,'controlActivity',ctl(old,'pause')));
  const move = () => f.act(b,'move',{ destinationRef:f.world.snapshot(b).destinations[0].destinationRef });
  move(); move();
  assert.equal(f.snap(b).activity.status,'paused');
  assert.equal(f.snap(b).activity.reasonCode,'LEFT_PLACE');
  f.tick = 60;
  assert.equal(f.body.advance(),0);
  assert.equal(f.rawBody().revision,1);
  assert.equal(f.snap(b).activity.status,'paused');
  assert.equal(f.snap(b).activity.progress,0);
  assert.equal(f.control(turn('pb',2),'resume').generation,2);
  f.db.exec('UPDATE mat_activities SET rule=2');
  f.tick += 60;
  assert.equal(f.body.advance(),0);
  assert.equal(f.snap(b).activity.status,'NEEDS_ATTENTION');
  assert.ok(f.effects().every(e => e.evidenceId === null));
});

test('late control cannot claim a result, and a revoked paused generation cannot occupy the next grant', t => {
  const f = fixture(t);
  f.act(a,'rest',{ duration: 20 });
  f.act(b,'sleep',{ duration: 5 });
  f.tick = 35;
  unavailable(f.control(a,'pause'));
  unavailable(f.control(b,'cancel'));
  assert.equal(f.effects().length,2);
  assert.equal(f.rawBody().revision,1);
  assert.equal(f.body.advance(),2);
  assert.equal(f.snap().activity.status,'completed');
  assert.equal(f.snap(b).activity.status,'completed');
  const next = turn('pa',2);
  f.use(next,'read','纸书');
  f.tick += 61;
  f.control(next,'pause');
  f.people.rotate('pa',1,{ enabled:true, tools:['read','controlActivity'] });
  const rotated = { ...turn('pa',3), permissionVersion:2, runtimeGeneration:2 };
  assert.equal(f.snap(rotated).activity,null);
  assert.equal(f.use(rotated,'read','纸书').outcome,'accepted');
  assert.equal(f.snap(rotated).activity.text,undefined);
  assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE status='active'").n,1);
});

test('power failure transaction cannot leave a partial page, pause or light change', t => {
  const f = fixture(t);
  f.use(a,'read','纸书');
  f.tick = 61;
  f.onPublish = e => { if (e.type === 'activity.paused') throw Error('injected'); };
  assert.throws(() => f.body.light('study',false,'cut'), /injected/);
  assert.equal(f.snap().lit,true);
  assert.equal(f.snap().activity.progress,0);
  assert.equal(f.effects().length,1);
  assert.equal(f.one('SELECT count(*) n FROM mat_environment').n,0);
  f.onPublish = undefined;
  assert.equal(f.body.light('study',false,'cut'), true);
  assert.equal(f.snap().activity.progress,1);
  assert.equal(f.effects().length,3);
});

test('two independent Node processes share the WAL, stage lease and natural key', async t => {
  const f = fixture(t, { file: true });
  f.act(a,'sleep',{ duration: 100 });
  const script = `
    import { openStore } from './src/store.mjs';
    import { runtime } from './src/runtime.mjs';
    import { delivery } from './src/delivery.mjs';
    import { material } from './src/material.mjs';
    const store = openStore({file:process.argv[1], projectId:'proj-vw-1', worldInstanceId:'wi-vw-1', clock:()=>101});
    try {
      const deps = {...store, person:runtime(store).person, clock:()=>130};
      const body = material({...deps, publish:delivery(deps).publish});
      process.stdout.write(String(body.advance()));
    } finally { store.close(); }`;
  const start = () => promisify(execFile)(process.execPath,['--input-type=module','-e',script,f.path],{ env:{}, timeout:10000 });
  const results = await Promise.all([start(),start()]);
  assert.deepEqual(results.map(r => +r.stdout).sort(), [0,1]);
  f.tick = 130;
  assert.equal(f.body.advance(),0);
  assert.equal(f.snap().activity.status,'completed');
  assert.equal(f.rawBody().revision,2);
  assert.deepEqual(f.effects().map(e => e.occurredAt),[0,30,130]);
  assert.equal(f.one('PRAGMA integrity_check').integrity_check, 'ok');
  assert.equal(f.one('PRAGMA foreign_key_check'), undefined);
});

test('using up a portion releases the last floor slot without reviving a stale object', t => {
  const f = fixture(t, { seed:false });
  const full = Array.from({ length:63 }, (_, i) => ({ id:`filler-${i}`,name:`Object ${i}`,placeId:'study' }));
  f.world.seed({ ...f.seed, items:[...full, items[2], { ...items[3], placeId:'hall' }] });
  const move = () => f.act(a,'move',{ destinationRef:f.world.snapshot(a).destinations[0].destinationRef });
  move();
  f.body.light('hall',true);
  f.use(a,'take','摆件');
  move();
  const stale = f.item(a,'泉水').itemRef;
  f.use(a,'drink','泉水');
  assert.equal(f.act(a,'put',{ itemRef:f.item(a,'摆件').itemRef,
    destinationRef:f.world.snapshot(a).place.destinationRef }).outcome,'committed');
  assert.equal(f.world.snapshot(a).items.length,64);
  assert.equal(f.body.available('water-1'),false);
  unavailable(f.act(a,'take',{ itemRef: stale }));
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='water-1'").portions,0);
  assert.equal(f.one('PRAGMA foreign_key_check'), undefined);
});

test('V-W07: replacing content without changing the object still invalidates a visible reference', t=>{
  const f=fixture(t);
  const {itemRef}=f.item(a,'纸书');
  f.db.exec("UPDATE entity_readables SET contentRevision=8 WHERE entityId='book-1'; UPDATE mat_pages SET contentRevision=8 WHERE itemId='book-1'");
  assert.notEqual(f.item(a,'纸书').itemRef,itemRef);
  unavailable(f.act(a,'read',{itemRef}));
});

test('G02 a noisy sleep can be cancelled without losing an independent paused reading',t=>{
  const f=fixture(t,{file:true});
  assert.equal(f.use(a,'read','纸书').outcome,'accepted');
  f.tick=180;f.body.advance();
  const sleeper=turn('pa',2);
  assert.equal(f.act(sleeper,'sleep',{duration:600}).outcome,'accepted');
  f.tick=211;f.body.advance();
  unavailable(f.act(sleeper,'read',{itemRef:'hidden'}));
  f.tick=250;f.body.noise('study','noise-1');
  assert.equal(f.snap().activity.progress,40);
  f.reopen();f.tick=500;assert.equal(f.body.advance(),0);
  const next=turn('pa',3);
  assert.equal(f.snap(next).activity.action,'sleep');
  assert.equal(f.control(next,'cancel').visible.activity.status,'cancelled');
  assert.deepEqual([f.snap(next).activity.action,f.snap(next).activity.progress],['read',3]);
  assert.equal(f.control(next,'resume').visible.status,'committed');
  f.tick=560;f.body.advance();assert.equal(f.snap(next).activity.progress,4);
  assert.equal(f.one("SELECT progress FROM mat_activities WHERE action='sleep'").progress,40);
});

test('G03 loss of light at commit and light ABA fence an inspected object even if the book is moved',t=>{
  const f=fixture(t);
  const targetRef=f.item(a,'纸书').itemRef;
  unavailable(f.act(a,'inspect',{targetRef},()=>f.body.light('study',false)));
  const before=f.act(a,'inspect',{targetRef}).visible;
  f.db.exec("UPDATE world_entities SET placeId='hall',revision=revision+1 WHERE id='book-1'");
  assert.deepEqual(f.act(a,'inspect',{targetRef}).visible,before);
  assert.deepEqual(f.body.describe(a,'book-1'),{});
  assert.equal(f.one('SELECT count(*) n FROM mat_cursors').n,0);
  const f2=fixture(t);
  const prior=f2.item(a,'纸书').itemRef;
  f2.body.light('study',false);f2.body.light('study',true);
  unavailable(f2.act(a,'inspect',{targetRef:prior}));
  assert.equal(f2.act(a,'inspect',{targetRef:f2.item(a,'纸书').itemRef}).visible.pages,120);
  for (const name of ['openContainer','closeContainer']) {
    assert.equal(f2.act(a,name,{}).visible.reasonCode,'CAPABILITY_UNAVAILABLE');
  }
});
