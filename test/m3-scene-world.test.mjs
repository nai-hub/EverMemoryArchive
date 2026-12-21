import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { cognition } from '../src/cognition.mjs';
import { planning } from '../src/planning.mjs';
import { material } from '../src/material.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorld } from '../src/world.mjs';
import { createWorldAgent } from '../src/world-agent.mjs';
import { townWorld } from '../src/town-world.mjs';
import { sceneCatalogVersion, sceneTownTools } from '../src/tool-catalog.mjs';
import { setup, tool, data, result, world as seaside, sdk } from './ab-fixture.mjs';

const worldInstanceId = 'seaside-town-1';

function sceneFixture(t, { tick = 1000, bodyRule = 2 } = {}) {
  const store = openStore({ file: ':memory:', projectId: 'proj-m3', worldInstanceId, clock: () => state.host });
  t.after(() => store.close());
  const state = { host: 1000, tick, seq: 0 };
  const clock = () => state.tick;
  const people = runtime({ ...store, projectId: 'proj-m3', worldInstanceId, validReminder: () => true });
  const shared = { ...store, clock, person: people.person, scopeOf: people.scopeOf };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  const publish = (event, views) => { events.publish(event, views); return true; };
  const plans = planning({ ...shared, publish, rootAvailable: () => true });
  const body = material({ ...shared, publish, bodyRule });
  const social = createSocial({ ...shared, body, publish });
  const worldAgent = createWorldAgent({ ...shared, body, publish, enabled: false });
  const world = createWorld({ ...shared, plans, body, memory, social, publish, authorize: c => !!people.person(c.personaId)?.enabled });

  // Also create town_revision so townWorld.view() exposes full watermark & templates
  store.tx(() => {
    store.db.exec(`CREATE TABLE IF NOT EXISTS world_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tick INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO world_clock VALUES(1,1000);
      CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO town_revision VALUES(1,0);`);
  });

  const seedData = structuredClone(seaside);
  seedData.actors = [
    { personaId: 'pa', placeId: 'kitchen' },
    { personaId: 'pb', placeId: 'terrace' },
  ];
  people.register({ personaId: 'pa', profile: '角色甲', tools: sceneTownTools, catalogVersion: sceneCatalogVersion });
  people.register({ personaId: 'pb', profile: '角色乙', tools: sceneTownTools, catalogVersion: sceneCatalogVersion });
  world.seed(seedData);
  const town = townWorld(shared);

  function makeTurn(personaId) {
    const wakeId = people.signal({
      personaId, sourceId: `src-${++state.seq}`, contentRef: 'initiative', deadline: state.host + 600_000,
    });
    const ack = people.consume(wakeId);
    people.confirm(ack);
    const c = people.claim(personaId, ack.turnId);
    assert.ok(c);
    return { ...c, attemptId: `att-${++state.seq}`, lifeV2: true, lifeV3: true };
  }

  function call(c, name, args = {}) {
    const out = world.dispatch(c, { callId: `c-${++state.seq}`, name, args });
    events.drain();
    return out;
  }

  return { ...store, one: (q, ...a) => store.db.prepare(q).get(...a), get tick() { return state.tick; }, set tick(v) { state.tick = v; store.db.prepare('UPDATE world_clock SET tick=?').run(v); }, get host() { return state.host; }, set host(v) { state.host = v; }, people, events, memory, plans, body, social, world, town, makeTurn, call };
}

test('UX07 · seaside sights through transparent casement: speech creates no focus, closed=muffled, open=clear, dark=invisible', async t => {
  // 1. Speech text "我在看海" in openTown creates zero focus activities
  let tick = 1000;
  const fTown = setup(t, { worldClock: () => tick });
  await fTown.add('aa');
  await fTown.say(fTown.one('SELECT session FROM town_people').session, '去露台看海吧');
  fTown.reply.push(() => sdk.assistantText('我正在看着海面，海风真舒服。'));
  assert.equal(await fTown.pulse(false), 'completed');
  assert.equal(fTown.one('SELECT count(*) n FROM mat_activities').n, 0);

  // 2. Kernel observe/inspect on kitchen (casement closed vs open) and terrace (direct sight + plant + bench)
  const f = sceneFixture(t, { tick: 1000 });
  const ca = f.makeTurn('pa'); // at kitchen
  const closedObs = f.call(ca, 'observe').visible;
  assert.equal(closedObs.sights.length, 1);
  assert.deepEqual({
    name: closedObs.sights[0].name,
    focusable: closedObs.sights[0].focusable,
    sound: closedObs.sights[0].sound,
    via: closedObs.sights[0].via,
  }, { name: '海面', focusable: true, sound: 'muffled', via: '朝海的窗' });
  const inspClosed = f.call(ca, 'inspect', { targetRef: closedObs.sights[0].sightRef }).visible;
  assert.equal(inspClosed.sound, 'muffled');
  assert.equal(inspClosed.via, '朝海的窗');
  assert.equal(inspClosed.weather, undefined);

  // Open casement -> sound becomes clear
  const winRef = closedObs.items.find(i => i.name === '朝海的窗').itemRef;
  assert.equal(f.call(ca, 'open', { targetRef: winRef }).visible.opened, true);
  const openObs = f.call(ca, 'observe').visible;
  assert.equal(openObs.sights[0].sound, 'clear');

  // Darkness in kitchen -> sights invisible, focus rejected
  f.body.light('kitchen', false);
  const darkObs = f.call(ca, 'observe').visible;
  assert.equal(darkObs.visibility, 'limited');
  assert.equal(darkObs.sights, undefined);
  assert.equal(f.call(ca, 'focus', { targetRef: openObs.sights[0].sightRef, duration: 60 }).visible.status, 'rejected');
  f.people.finish(ca, 'completed');

  // Terrace: direct sight (clear), terrace-bench facility (seat, capacity=1), plant (water affordance)
  const cb = f.makeTurn('pb'); // at terrace
  const terObs = f.call(cb, 'observe').visible;
  assert.equal(terObs.sights[0].name, '海面');
  assert.equal(terObs.sights[0].sound, 'clear');
  assert.equal(terObs.sights[0].via, undefined);
  const bench = terObs.facilities.find(x => x.name === '露台长椅');
  assert.equal(bench.template, 'seat');
  assert.equal(bench.capacity, 1);
  assert.equal(bench.occupied, 0);
  assert.deepEqual(bench.affordances, ['sit']);
  const plant = terObs.items.find(x => x.name === '薄荷盆栽');
  assert.equal(plant.affordance, 'water');
  assert.equal(plant.hydrated, false);
  f.people.finish(cb, 'completed');
});

test('UX07 · generic focus activity handles all 5 interruption classes, pause/resume, exact duration, seat release and replay', t => {
  // 1. Interruption 1: LEFT_PLACE via move (beforeMove), with seat occupied & released once
  {
    const f = sceneFixture(t, { tick: 1000 });
    const cb = f.makeTurn('pb'); // at terrace
    const ter = f.call(cb, 'observe').visible;
    const bench = ter.facilities.find(x => x.name === '露台长椅');
    // Focus directly on bench (occupies seat)
    const start = f.call(cb, 'focus', { targetRef: bench.facilityRef, duration: 120 });
    assert.equal(start.visible.status, 'accepted');
    assert.equal(f.one("SELECT count(*) n FROM entity_occupancy WHERE entityId='terrace-bench'").n, 1);
    f.tick = 1045;
    const studyExit = f.world.snapshot(cb).destinations.find(d => d.name.includes('书房')).destinationRef;
    assert.equal(f.call(cb, 'move', { destinationRef: studyExit }).visible.status, 'committed');
    const act = f.one("SELECT * FROM mat_activities WHERE personaId='pb' AND action='focus'");
    assert.equal(act.status, 'cancelled');
    assert.equal(act.reasonCode, 'LEFT_PLACE');
    assert.equal(act.progress, 45);
    assert.equal(f.one("SELECT count(*) n FROM entity_occupancy WHERE entityId='terrace-bench'").n, 0);
    // Returning to terrace does NOT auto-resume focus!
    const backExit = f.world.snapshot(cb).destinations.find(d => d.name === '海景露台').destinationRef;
    f.call(cb, 'move', { destinationRef: backExit });
    assert.equal(f.one("SELECT status FROM mat_activities WHERE activityId=?", act.activityId).status, 'cancelled');
    f.people.finish(cb, 'completed');
  }

  // 2. Interruption 2: TOO_DARK via blackout / environment, no auto-resume when light returns
  {
    const f = sceneFixture(t, { tick: 2000 });
    const cb = f.makeTurn('pb');
    const seaRef = f.call(cb, 'observe').visible.sights[0].sightRef;
    const bench = f.call(cb, 'observe').visible.facilities[0];
    // Sit on bench first, then focus on sea -> seat binds to focus activity
    assert.equal(f.call(cb, 'use', { targetRef: bench.facilityRef, affordanceRef: bench.affordanceRef, inputRefs: [] }).visible.status, 'committed');
    assert.equal(f.call(cb, 'focus', { targetRef: seaRef, duration: 100 }).visible.status, 'accepted');
    f.tick = 2030;
    f.tx(() => f.body.blackout('terrace', 'outage-1', true, 2030));
    const act = f.one("SELECT * FROM mat_activities WHERE personaId='pb' AND action='focus'");
    assert.equal(act.status, 'cancelled');
    assert.equal(act.reasonCode, 'TOO_DARK');
    assert.equal(act.progress, 30);
    assert.equal(f.one("SELECT count(*) n FROM entity_occupancy").n, 0);
    // Light restored -> no auto-resume
    f.tick = 2050;
    f.tx(() => f.body.blackout('terrace', 'outage-1', false, 2050));
    assert.equal(f.one("SELECT status FROM mat_activities WHERE activityId=?", act.activityId).status, 'cancelled');
    f.people.finish(cb, 'completed');
  }

  // 3. Interruption 3: OCCLUDED (closed opaque container / occluded actor) & TARGET_REMOVED (taken item)
  {
    const f = sceneFixture(t, { tick: 3000 });
    // Put pa and pb both in kitchen
    f.tx(() => f.db.prepare("UPDATE world_actors SET place='kitchen' WHERE id='pb'").run());
    const ca = f.makeTurn('pa');
    const cb = f.makeTurn('pb');
    // pa opens cupboard, pb focuses on cup-blue inside cupboard -> pa closes cupboard -> OCCLUDED!
    const cupBoardRef = f.world.snapshot(ca).items.find(i => i.name === '木柜').itemRef;
    assert.equal(f.call(ca, 'open', { targetRef: cupBoardRef }).visible.opened, true);
    const blueCupRef = f.world.snapshot(cb).items.find(i => i.name === '蓝杯').itemRef;
    assert.equal(f.call(cb, 'focus', { targetRef: blueCupRef, duration: 100 }).visible.status, 'accepted');
    f.tick = 3022;
    const cupBoardRef2 = f.world.snapshot(ca).items.find(i => i.name === '木柜').itemRef;
    assert.equal(f.call(ca, 'close', { targetRef: cupBoardRef2 }).visible.opened, false);
    const actOccl = f.one("SELECT * FROM mat_activities WHERE personaId='pb' AND action='focus'");
    assert.equal(actOccl.status, 'cancelled');
    assert.equal(actOccl.reasonCode, 'OCCLUDED');
    assert.equal(actOccl.progress, 22);
    f.people.finish(ca, 'completed');
    f.people.finish(cb, 'completed');

    // TARGET_REMOVED: pb focuses on white cup -> pa takes white cup -> TARGET_REMOVED!
    const ca2 = f.makeTurn('pa'), cb2 = f.makeTurn('pb');
    const whiteRefB = f.world.snapshot(cb2).items.find(i => i.name === '白杯').itemRef;
    assert.equal(f.call(cb2, 'focus', { targetRef: whiteRefB, duration: 100 }).visible.status, 'accepted');
    f.tick = 3040;
    const whiteRefA = f.world.snapshot(ca2).items.find(i => i.name === '白杯').itemRef;
    assert.equal(f.call(ca2, 'take', { itemRef: whiteRefA }).visible.status, 'committed');
    const actRem = f.one("SELECT * FROM mat_activities WHERE personaId='pb' ORDER BY rowid DESC LIMIT 1");
    assert.equal(actRem.status, 'cancelled');
    assert.equal(actRem.reasonCode, 'TARGET_REMOVED');
    assert.equal(actRem.progress, 18); // 3040 - 3022
    f.people.finish(ca2, 'completed');
    f.people.finish(cb2, 'completed');
  }

  // 4. Interruption 4: pause -> releases seat -> resume -> cancel -> releases seat
  {
    const f = sceneFixture(t, { tick: 4000 });
    const cb = f.makeTurn('pb');
    const bench = f.call(cb, 'observe').visible.facilities[0];
    const start = f.call(cb, 'focus', { targetRef: bench.facilityRef, duration: 100 });
    assert.equal(f.one('SELECT count(*) n FROM entity_occupancy').n, 1);
    f.tick = 4025;
    const paused = f.call(cb, 'controlActivity', { activityRef: start.visible.activityRef, operation: 'pause' });
    assert.equal(paused.visible.status, 'committed');
    assert.equal(paused.visible.activity.progress, 25);
    assert.equal(f.one('SELECT count(*) n FROM entity_occupancy').n, 0);
    f.people.finish(cb, 'completed');

    const cb2 = f.makeTurn('pb');
    f.tick = 4035;
    const resumed = f.call(cb2, 'controlActivity', { activityRef: f.body.snapshot(cb2).activity.activityRef, operation: 'resume' });
    assert.equal(resumed.visible.status, 'committed');
    assert.equal(f.one('SELECT count(*) n FROM entity_occupancy').n, 1);
    f.tick = 4055;
    const cancelled = f.call(cb2, 'controlActivity', { activityRef: resumed.visible.activityRef, operation: 'cancel' });
    assert.equal(cancelled.visible.status, 'committed');
    assert.equal(cancelled.visible.activity.status, 'cancelled');
    assert.equal(cancelled.visible.activity.progress, 45); // 25 + 20
    assert.equal(f.one('SELECT count(*) n FROM entity_occupancy').n, 0);
    f.people.finish(cb2, 'completed');
  }

  // 5. Interruption 5: permissionVersion / runtimeGeneration rotation stops advance(), releases seat, plus completion & idempotent replay
  {
    const f = sceneFixture(t, { tick: 5000 });
    const cb = f.makeTurn('pb');
    const bench = f.call(cb, 'observe').visible.facilities[0];
    const callPayload = { callId: 'focus-replay-1', name: 'focus', args: { targetRef: bench.facilityRef, duration: 60 } };
    const first = f.world.dispatch(cb, callPayload);
    assert.equal(first.visible.status, 'accepted');
    assert.equal(first.replayed, false);
    const replay = f.world.dispatch(cb, callPayload);
    assert.equal(replay.receiptId, first.receiptId);
    assert.equal(replay.replayed, true);
    f.events.drain();
    f.people.finish(cb, 'completed');

    // Rotate pb's permissionVersion -> advance() retires activity to NEEDS_ATTENTION and releases seat!
    f.people.rotate('pb', 1, { enabled: true, tools: sceneTownTools, catalogVersion: sceneCatalogVersion });
    f.tick = 5060;
    assert.equal(f.body.advance(5060), 0);
    const act = f.one("SELECT * FROM mat_activities WHERE personaId='pb' AND action='focus'");
    assert.equal(act.status, 'NEEDS_ATTENTION');
    assert.equal(act.progress, 0);
    assert.equal(f.one('SELECT count(*) n FROM entity_occupancy').n, 0);

    // Fresh normal completion on pa at terrace
    f.tx(() => f.db.prepare("UPDATE world_actors SET place='terrace' WHERE id='pa'").run());
    const ca = f.makeTurn('pa');
    const seaRef = f.call(ca, 'observe').visible.sights[0].sightRef;
    const doneCall = { callId: 'done-1', name: 'focus', args: { targetRef: seaRef, duration: 60 } };
    const accepted = f.world.dispatch(ca, doneCall);
    assert.equal(accepted.visible.status, 'accepted');
    f.events.drain();
    f.tick = 5120;
    assert.equal(f.body.advance(5120), 1);
    const completed = f.one("SELECT * FROM mat_activities WHERE personaId='pa' AND action='focus'");
    assert.equal(completed.status, 'completed');
    assert.equal(completed.progress, 60);
    // Replay after completion still returns the original accepted receipt without re-running!
    const postReplay = f.world.dispatch(ca, doneCall);
    assert.equal(postReplay.receiptId, accepted.receiptId);
    assert.equal(postReplay.replayed, true);
    assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE personaId='pa' AND action='focus'").n, 1);
  }
});

test('UX08 · townWorld.view projects focus activity with target safety, watermark (seq+version), templates and generic item properties', t => {
  const f = sceneFixture(t, { tick: 1000 });
  const cb = f.makeTurn('pb'); // at terrace
  const seaRef = f.call(cb, 'observe').visible.sights[0].sightRef;
  f.call(cb, 'focus', { targetRef: seaRef, duration: 120 });

  const view = f.tx(() => f.town.view('pb', true));
  const actorB = view.actors.find(a => a.id === 'pb');
  assert.equal(actorB.activity, 'focus');
  assert.equal(actorB.activityLabel, '观察海面');
  assert.deepEqual(actorB.target, { kind: 'sight', name: '海面' });
  assert.ok(actorB.factRef && /^[a-f0-9]{64}$/.test(actorB.factRef));
  assert.equal(actorB.progress, 0);
  assert.equal(actorB.total, 120);
  assert.equal(actorB.stage, 'focusing');
  assert.equal(actorB.startedAt, 1000);
  assert.equal(actorB.expectedEndAt, 1120);

  // Watermark integrates facts.seq AND town_revision.version
  const maxSeq = f.one('SELECT coalesce(max(seq),0) n FROM facts').n;
  assert.equal(view.watermark.seq, maxSeq);
  assert.equal(view.watermark.version, 0);
  assert.equal(view.watermark.tick, 1000);
  assert.equal(view.watermark.complete, true);
  f.tx(() => f.db.exec('UPDATE town_revision SET version=7'));
  const view2 = f.tx(() => f.town.view('pb', true));
  assert.equal(view2.watermark.version, 7);
  assert.equal(view2.templates.length, 11);

  // Generic item attributes for facilities & plant
  const benchItem = view2.items.find(i => i.id === 'terrace-bench');
  assert.deepEqual({ kind: benchItem.kind, template: benchItem.template, capacity: benchItem.capacity, occupied: benchItem.occupied },
    { kind: 'facility', template: 'seat', capacity: 1, occupied: 0 });
  const plantItem = view2.items.find(i => i.id === 'plant');
  assert.equal(plantItem.template, 'planter');
  assert.equal(plantItem.hydrated, false);

  // Restricted target (held item by pa in kitchen) omits target and gives generic label '持续观察'
  const ca = f.makeTurn('pa');
  const cupWhiteRef = f.world.snapshot(ca).items.find(i => i.name === '白杯').itemRef;
  const taken = f.call(ca, 'take', { itemRef: cupWhiteRef });
  assert.equal(taken.visible.status, 'committed');
  f.call(ca, 'focus', { targetRef: taken.visible.itemRef, duration: 90 });
  const viewHeld = f.tx(() => f.town.view('pa', true));
  const actorA = viewHeld.actors.find(a => a.id === 'pa');
  assert.equal(actorA.activity, 'focus');
  assert.equal(actorA.activityLabel, '持续观察');
  assert.equal(actorA.target, undefined);

  // Light revision change hides focus projection
  f.tx(() => f.db.exec("UPDATE mat_lights SET revision=revision+1 WHERE place='terrace'"));
  const viewStaleLight = f.tx(() => f.town.view('pb', true));
  assert.equal(viewStaleLight.actors.find(a => a.id === 'pb').activity, undefined);
});

test('UX11 · templated build, two-actor seat/water contention, plant watering conservation, and joint leave preserving intervals', async t => {
  // 1. worldManagement.build templated construction & idempotency + capacity limit
  const fTown = setup(t);
  await fTown.add('aa');
  await fTown.add('bb');
  const buildSeat = {
    requestId: randomUUID(), version: (await fTown.state()).version,
    kind: 'item', name: '松木长椅', placeId: 'terrace', template: 'seat', capacity: 2,
  };
  const built = await fTown.call('build', buildSeat);
  assert.ok(built.receiptId);
  // Idempotent replay
  assert.deepEqual(await fTown.call('build', buildSeat), built);
  // Conflict on altered payload with same requestId
  await fTown.call('build', { ...buildSeat, capacity: 3 }, 409);
  const bRow = fTown.one('SELECT * FROM town_builds WHERE requestId=?', buildSeat.requestId);
  assert.equal(bRow.source, 'I11');
  assert.equal(bRow.template, 'seat');
  assert.equal(bRow.capacity, 2);
  assert.equal(bRow.ruleVersion, 1);

  // Also test planter, vessel, storage, panel templates via build
  for (const [template, cap] of [['planter', 1], ['vessel', 3], ['storage', 4], ['panel', undefined]]) {
    const res = await fTown.send('build', {
      kind: 'item', name: `测试-${template}`, placeId: 'terrace', template,
      ...(cap !== undefined && { capacity: cap }),
    });
    assert.ok(res.receiptId);
  }
  const worldView = (await fTown.state()).world;
  assert.ok(worldView.items.some(i => i.name === '松木长椅' && i.template === 'seat' && i.capacity === 2));
  assert.ok(worldView.items.some(i => i.name === '测试-planter' && i.template === 'planter' && i.hydrated === false));

  // 2. Two-actor contention on last seat (capacity=1) & last 1 portion of water (mat_items + world_objects) & plant watering conservation
  const f = sceneFixture(t, { tick: 1000 });
  // Move pa to terrace too, set mat_items glass water to 1 portion, and vessel cup-white to 1 portion
  f.tx(() => {
    f.db.prepare("UPDATE world_actors SET place='terrace' WHERE id='pa'").run();
    f.db.prepare("UPDATE world_entities SET placeId='terrace' WHERE id='glass'").run();
    f.db.prepare("UPDATE entity_consumables SET portions=1 WHERE entityId='glass'").run();
  });

  // Two actors contend for terrace-bench (capacity=1)
  const ca = f.makeTurn('pa'), cb = f.makeTurn('pb');
  const benchA = f.call(ca, 'observe').visible.facilities.find(x => x.name === '露台长椅');
  const benchB = f.call(cb, 'observe').visible.facilities.find(x => x.name === '露台长椅');
  assert.equal(f.call(ca, 'use', { targetRef: benchA.facilityRef, affordanceRef: benchA.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  // Second actor fails to sit on full bench
  assert.equal(f.call(cb, 'use', { targetRef: benchB.facilityRef, affordanceRef: benchB.affordanceRef, inputRefs: [] }).visible.status, 'rejected');
  assert.equal(f.call(cb, 'focus', { targetRef: benchB.facilityRef, duration: 60 }).visible.status, 'rejected');
  assert.equal(f.one("SELECT count(*) n FROM entity_occupancy WHERE entityId='terrace-bench'").n, 1);

  // Two actors contend for last 1 portion of water in glass (mat_items) to water plant
  const obsA = f.call(ca, 'observe').visible;
  const obsB = f.call(cb, 'observe').visible;
  const plantA = obsA.items.find(i => i.name === '薄荷盆栽');
  const plantB = obsB.items.find(i => i.name === '薄荷盆栽');
  const glassA = obsA.items.find(i => i.name === '一壶凉水');
  const glassB = obsB.items.find(i => i.name === '一壶凉水');

  const water1 = f.call(ca, 'use', { targetRef: plantA.itemRef, affordanceRef: plantA.affordanceRef, inputRefs: [glassA.itemRef] });
  assert.equal(water1.visible.status, 'committed');
  assert.equal(water1.visible.hydrated, true);
  assert.equal(water1.visible.waterUnits, 1);
  // Second actor contending for depleted glass is rejected
  const water2 = f.call(cb, 'use', { targetRef: plantB.itemRef, affordanceRef: plantB.affordanceRef, inputRefs: [glassB.itemRef] });
  assert.equal(water2.visible.status, 'rejected');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 0);
  assert.equal(f.one("SELECT waterUnits FROM world_plant_states WHERE itemId='plant'").waterUnits, 1);

  // Also test watering plant from world_objects vessel (jug with 2 portions) -> conservation verified
  f.tx(() => f.db.prepare("UPDATE world_entities SET placeId='terrace' WHERE id='jug'").run());
  const obsB2 = f.call(cb, 'observe').visible;
  const plantB2 = obsB2.items.find(i => i.name === '薄荷盆栽');
  const jugB2 = obsB2.items.find(i => i.name === '玻璃水壶');
  const water3 = f.call(cb, 'use', { targetRef: plantB2.itemRef, affordanceRef: plantB2.affordanceRef, inputRefs: [jugB2.itemRef] });
  assert.equal(water3.visible.status, 'committed');
  assert.equal(water3.visible.waterUnits, 2);
  assert.equal(f.one("SELECT count(*) n FROM entity_portions WHERE vesselId='jug'").n, 1);
  assert.equal(f.one("SELECT count(*) n FROM entity_portions WHERE consumedBy=?", water3.receiptId).n, 1);

  // pa stands up -> pb can now sit on terrace-bench
  const benchA2 = f.call(ca, 'observe').visible.facilities.find(x => x.name === '露台长椅');
  assert.equal(benchA2.affordance, 'stand');
  assert.equal(f.call(ca, 'use', { targetRef: benchA2.facilityRef, affordanceRef: benchA2.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  const benchB2 = f.call(cb, 'observe').visible.facilities.find(x => x.name === '露台长椅');
  assert.equal(benchB2.affordance, 'sit');
  assert.equal(f.call(cb, 'use', { targetRef: benchB2.facilityRef, affordanceRef: benchB2.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  f.people.finish(ca, 'completed');
  f.people.finish(cb, 'completed');

  // Stand pb up before joint activity
  const cbStand = f.makeTurn('pb');
  const benchStand = f.call(cbStand, 'observe').visible.facilities.find(x => x.name === '露台长椅');
  f.call(cbStand, 'use', { targetRef: benchStand.facilityRef, affordanceRef: benchStand.affordanceRef, inputRefs: [] });
  f.people.finish(cbStand, 'completed');

  // 3. Joint activity on terrace (plant) with one actor leaving early
  const caJ = f.makeTurn('pa'), cbJ = f.makeTurn('pb');
  const obsAJ = f.call(caJ, 'observe').visible;
  const inv = f.call(caJ, 'invite', {
    targetRef: obsAJ.actors[0].actorRef,
    goalRef: obsAJ.items.find(i => i.name === '薄荷盆栽').itemRef,
    timeWindow: { startAt: 1050, endAt: 1200, timeZone: 'UTC' },
  });
  assert.equal(inv.visible.status, 'committed');
  const obsBJ = f.call(cbJ, 'observe').visible;
  assert.equal(f.call(cbJ, 'respond', { invitationRef: obsBJ.invitations[0].invitationRef, decision: 'accept' }).visible.status, 'committed');
  f.tick = 1060;
  const obsAJ2 = f.call(caJ, 'observe').visible;
  assert.equal(f.call(caJ, 'startJoint', { invitationRef: obsAJ2.invitations[0].invitationRef }).visible.status, 'accepted');
  assert.equal(f.tx(() => f.town.view('pa', true)).actors.filter(a => a.activity === 'joint_activity').length, 2);

  // pb leaves at 1100 -> pb keeps [1060, 1100], pa stays active until 1200 -> [1060, 1200]!
  f.tick = 1100;
  const obsBJ2 = f.call(cbJ, 'observe').visible;
  assert.equal(f.call(cbJ, 'leaveJoint', { activityRef: obsBJ2.jointActivities[0].activityRef }).visible.status, 'committed');
  f.people.finish(caJ, 'completed');
  f.people.finish(cbJ, 'completed');

  const actorsMid = f.tx(() => f.town.view('pa', true)).actors;
  assert.equal(actorsMid.find(a => a.id === 'pa').activity, 'joint_activity');
  assert.equal(actorsMid.find(a => a.id === 'pb').activity, undefined);

  f.tick = 1200;
  assert.equal(f.social.advance(1200), 1);
  f.events.drain();
  const paPart = f.one("SELECT * FROM joint_participants WHERE personaId='pa'");
  const pbPart = f.one("SELECT * FROM joint_participants WHERE personaId='pb'");
  assert.deepEqual([paPart.state, paPart.joinedAt, paPart.leftAt], ['completed', 1060, null]);
  assert.deepEqual([pbPart.state, pbPart.joinedAt, pbPart.leftAt], ['left', 1060, 1100]);
});

for (const mode of ['leave-return','deplete','stand','disable','occlusion']) test(`UX07/11 · immediate loss of focus prerequisites: ${mode}`,t=>{
  const f=sceneFixture(t),a=f.makeTurn('pa'),b=f.makeTurn('pb');
  const scene=c=>f.world.snapshot(c);
  const move=(c,name)=>assert.equal(f.call(c,'move',{destinationRef:scene(c).destinations.find(x=>x.name===name).destinationRef}).visible.status,'committed');
  const use=c=>{
    const seat=scene(c).facilities[0];
    assert.equal(f.call(c,'use',{targetRef:seat.facilityRef,affordanceRef:seat.affordanceRef,inputRefs:[]}).visible.status,'committed');
  };
  const focus=(c,targetRef)=>f.call(c,'focus',{targetRef,duration:100}).visible.status;
  if(mode==='occlusion') {
    const ref=scene(a).sights[0].sightRef;
    f.db.exec("UPDATE social_actor_state SET occluded=1 WHERE personaId='pa'");
    assert.equal(scene(a).sights,undefined);
    assert.equal(focus(a,ref),'rejected');return;
  }
  if(mode==='disable') {
    use(b); f.people.finish(b,'completed');
    assert.ok(f.people.rotate('pb',1,{enabled:false,catalogVersion:sceneCatalogVersion,tools:sceneTownTools}));
    assert.equal(f.one('SELECT count(*) n FROM entity_occupancy').n,0);return;
  }
  if(mode==='deplete') {
    move(b,'小厨房');f.db.exec("UPDATE entity_consumables SET portions=1 WHERE entityId='rice'");
    const rice=c=>scene(c).items.find(i=>i.name==='蟹肉饭团').itemRef;
    assert.equal(focus(a,rice(a)),'accepted');f.tick=1010;
    assert.equal(f.call(b,'eat',{itemRef:rice(b)}).visible.status,'committed');
  } else {
    move(a,'海景露台');
    assert.equal(focus(b,mode==='stand'?scene(b).facilities[0].facilityRef:scene(b).actors[0].actorRef),'accepted');
    f.tick=1010;
    if(mode==='stand') {use(b);use(a);} else {move(a,'小厨房');f.tick=1070;move(a,'海景露台');}
  }
  f.tick=1100;f.body.advance(f.tick);
  assert.deepEqual({...f.one('SELECT status,progress FROM mat_activities')},{status:'cancelled',progress:10});
});
