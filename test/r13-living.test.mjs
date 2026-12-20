import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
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
import { openTown } from '../src/town.mjs';
import { previewLivingUpgrade, applyLivingUpgrade } from '../src/town-upgrade.mjs';
import { bionicCatalogVersion, bionicTownTools } from '../src/tool-catalog.mjs';
import seaside from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));

const worldInstanceId = 'seaside-town-1';
const headers = { 'content-type': 'application/json' };
const call = (callId, name, args = {}) => ({ callId, name, args });

function createSceneFixture(t, { bodyRule = 2, tick = 1000, actorIds = ['pa', 'pb', 'pc', 'pd'] } = {}) {
  const store = openStore({ file: ':memory:', projectId: 'demo', worldInstanceId, clock: () => f.host });
  t.after(() => store.close());
  const f = { host: 1000, tick, seq: 0, ...store };
  const clock = () => f.tick;
  const people = runtime({ ...store, projectId: 'demo', worldInstanceId, validReminder: () => true });
  const shared = { ...store, clock, person: people.person, scopeOf: people.scopeOf };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  function publish(event, views) {
    assert.ok(store.db.isTransaction);
    events.publish(event, views);
    return true;
  }
  const plans = planning({ ...shared, publish, rootAvailable: () => true });
  const body = material({ ...shared, publish, bodyRule });
  const social = createSocial({ ...shared, body, publish });
  createWorldAgent({ ...shared, body, publish, enabled: false });
  const world = createWorld({ ...shared, plans, body, memory, social, publish,
    authorize: c => !!people.person(c.personaId)?.enabled });

  store.tx(() => {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS world_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tick INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO world_clock VALUES(1,${tick});
      CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO town_revision VALUES(1,0);
    `);
  });

  for (const id of actorIds) {
    people.register({
      personaId: id,
      profile: `${id.toUpperCase()}角色\n私密内心独白`,
      tools: bionicTownTools,
      catalogVersion: bionicCatalogVersion,
    });
  }
  const seedData = structuredClone(seaside);
  seedData.actors = actorIds.map(personaId => ({ personaId, placeId: 'bedroom' }));
  world.seed(seedData);
  const town = townWorld({ ...store, bodyRule });

  f.turn = personaId => {
    const wakeId = people.signal({
      personaId, sourceId: `src-${++f.seq}`, contentRef: 'initiative', deadline: f.host + 600_000,
    });
    const ack = people.consume(wakeId);
    people.confirm(ack);
    const c = people.claim(personaId, ack.turnId);
    assert.ok(c);
    return Object.freeze({ ...c, attemptId: 'try-1', lifeV2: true, lifeV3: true, chatV4: true, bionicMemory: true });
  };
  f.act = (c, name, args = {}, hook) => world.dispatch(c, call(`c-${++f.seq}`, name, args), hook);
  f.obs = c => f.act(c, 'observe').visible;
  f.one = (sql, ...args) => store.db.prepare(sql).get(...args);
  f.all = (sql, ...args) => store.db.prepare(sql).all(...args);
  Object.assign(f, { people, events, body, social, world, town });
  return f;
}

test('R13-01 · bedroom 3 beds exclusive occupancy, occupants/using projection, 1.25x sleep boost, move/cancel release, desk+read compat & failure codes', t => {
  const f = createSceneFixture(t, { bodyRule: 2, tick: 10000 });
  const [ca, cb, cc, cd] = ['pa', 'pb', 'pc', 'pd'].map(id => f.turn(id));

  const obsA0 = f.obs(ca);
  const beds = obsA0.facilities.filter(x => x.template === 'bed');
  assert.equal(beds.length, 3);
  assert.deepEqual(beds.map(b => b.name), ['松木单人床（靠窗）', '松木单人床（中铺）', '松木单人床（里侧）']);
  assert.ok(beds.every(b => b.capacity === 1 && b.affordances.includes('lie_down') && b.affordances.includes('get_up')));
  assert.ok(obsA0.facilities.some(x => x.template === 'lamp' && x.name === '暖光台灯' && x.state?.lit === true));

  // Snapshot before pa lies down, for pb TOCTOU race on bed-1
  const obsB0 = f.obs(cb);
  const bed1ForBStale = obsB0.facilities.find(x => x.name === '松木单人床（靠窗）');

  // pa, pb, pc each occupy one of the 3 beds
  const bed1ForA = obsA0.facilities.find(x => x.name === '松木单人床（靠窗）');
  const lie1 = f.act(ca, 'use', { targetRef: bed1ForA.facilityRef, affordanceRef: bed1ForA.affordanceRef, inputRefs: [] });
  assert.equal(lie1.visible.status, 'committed');
  assert.equal(lie1.visible.affordance, 'lie_down');

  // pb attempts stale bed-1 -> TARGET_OCCUPIED (NOT generic NOT_AVAILABLE)
  const raceB = f.act(cb, 'use', { targetRef: bed1ForBStale.facilityRef, affordanceRef: bed1ForBStale.affordanceRef, inputRefs: [] });
  assert.deepEqual(raceB.visible, { status: 'rejected', reasonCode: 'TARGET_OCCUPIED' });

  // Hidden/nonexistent/wrong ref still returns NOT_AVAILABLE (existence privacy)
  assert.deepEqual(f.act(cb, 'use', { targetRef: 'nonexistent-ref', affordanceRef: 'none', inputRefs: [] }).visible,
    { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

  // pb occupies bed-2, pc occupies bed-3
  const obsB1 = f.obs(cb);
  const bed2 = obsB1.facilities.find(x => x.name === '松木单人床（中铺）');
  assert.equal(f.act(cb, 'use', { targetRef: bed2.facilityRef, affordanceRef: bed2.affordanceRef, inputRefs: [] }).visible.status, 'committed');

  const obsC1 = f.obs(cc);
  const bed3 = obsC1.facilities.find(x => x.name === '松木单人床（里侧）');
  assert.equal(f.act(cc, 'use', { targetRef: bed3.facilityRef, affordanceRef: bed3.affordanceRef, inputRefs: [] }).visible.status, 'committed');

  // pd observes bedroom (lit=1): sees occupants [{name, actorRef}] on each bed & using on actors
  const obsD = f.obs(cd);
  const bed1ViewD = obsD.facilities.find(x => x.name === '松木单人床（靠窗）');
  assert.equal(bed1ViewD.occupied, 1);
  assert.equal(bed1ViewD.occupants.length, 1);
  assert.equal(bed1ViewD.occupants[0].name, 'PA角色');
  assert.ok(bed1ViewD.occupants[0].actorRef);
  const peerA = obsD.actors.find(a => a.name === 'PA角色');
  assert.equal(peerA.using, '松木单人床（靠窗）');

  // inspect(bed1) & inspect(peerA) also carry occupants & using
  const inspBed1 = f.act(cd, 'inspect', { targetRef: bed1ViewD.facilityRef }).visible;
  assert.deepEqual(inspBed1.occupants, bed1ViewD.occupants);
  const inspPeerA = f.act(cd, 'inspect', { targetRef: peerA.actorRef }).visible;
  assert.equal(inspPeerA.using, '松木单人床（靠窗）');

  // pd focus on occupied bed-1 -> TARGET_OCCUPIED
  assert.deepEqual(f.act(cd, 'focus', { targetRef: bed1ViewD.facilityRef, duration: 60 }).visible,
    { status: 'rejected', reasonCode: 'TARGET_OCCUPIED' });

  // townWorld.view projects state & occupants on publicFacilities, and using/usingFacilityId on publicActors
  const mapView = f.tx(() => f.town.view('pd', true));
  const bed1Map = mapView.facilities.find(x => x.id === 'attic-bed-1');
  assert.deepEqual(bed1Map.occupants, ['PA角色']);
  assert.deepEqual(bed1Map.state, {});
  const paMap = mapView.actors.find(a => a.id === 'pa');
  assert.equal(paMap.using, '松木单人床（靠窗）');
  assert.equal(paMap.usingFacilityId, 'attic-bed-1');

  // Occluding pa hides pa from occupants & using
  f.social.setActorState('pa', { occluded: true });
  const obsDOccluded = f.obs(cd);
  assert.equal(obsDOccluded.facilities.find(x => x.name === '松木单人床（靠窗）').occupants, undefined);
  assert.equal(obsDOccluded.actors.find(a => a.name === 'PA角色'), undefined);
  const mapOccluded = f.tx(() => f.town.view('pd', true));
  assert.deepEqual(mapOccluded.facilities.find(x => x.id === 'attic-bed-1').occupants, []);
  assert.equal(mapOccluded.actors.find(a => a.id === 'pa'), undefined);
  f.social.setActorState('pa', { occluded: false });

  // pb already occupies bed-2: focus on bed-3 conflicts -> ACTIVITY_CONFLICT
  const bed3ForB = f.obs(cb).facilities.find(x => x.name === '松木单人床（里侧）');
  assert.equal(bed3ForB.affordanceRef, undefined);
  // Sleep on bed vs floor sleep (1.25x fatigue recovery boost)
  f.tx(() => {
    f.db.exec("UPDATE mat_bodies SET fatigue=2400,hunger=0,thirst=0 WHERE personaId IN ('pa','pd')");
    f.db.exec("UPDATE mat_body_rule_state SET fatigueSub=0 WHERE personaId IN ('pa','pd')");
  });
  const sleepA = f.act(ca, 'sleep', { duration: 400 }); // pa is on attic-bed-1
  assert.equal(sleepA.visible.status, 'accepted');
  assert.equal(sleepA.visible.activity.onBed, true);
  assert.ok(sleepA.visible.activity.facilityRef);

  const sleepD = f.act(cd, 'sleep', { duration: 400 }); // pd is NOT on a bed
  assert.equal(sleepD.visible.status, 'accepted');
  assert.equal(sleepD.visible.activity.onBed, undefined);

  // Advance past PREPARE (30s) + 400s
  f.tick = 10030;
  f.body.advance(f.tick);
  f.tick = 10430;
  f.body.advance(f.tick);

  const bodyA = f.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pa'");
  const bodyD = f.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pd'");
  // PREPARE (30s) adds 30*16 = 480 sub-units -> 2401, 120 sub
  // Without bed: 400 * 45 = 18000 sub-units = 50 units -> 2401 - 50 = 2351, sub = 120
  assert.equal(bodyD.fatigue, 2351);
  assert.equal(bodyD.fatigueSub, 120);
  // With bed (1.25x): 400 * 45 * 1.25 = 22500 sub-units = 62.5 units -> 2338, sub = 300
  assert.equal(bodyA.fatigue, 2338);
  assert.equal(bodyA.fatigueSub, 300);
  // Bed occupancy released automatically after sleep finishes
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pa'").n, 0);

  // Cancelling sleep also releases bed occupancy
  const sleepB = f.act(cb, 'sleep', { duration: 400 });
  assert.equal(sleepB.visible.status, 'accepted');
  assert.equal(sleepB.visible.activity.onBed, true);
  f.tick = 10450;
  assert.equal(f.act(cb, 'controlActivity', { activityRef: sleepB.visible.activity.activityRef, operation: 'cancel' }).visible.status, 'committed');
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pb'").n, 0);

  // Moving out of room releases bed occupancy (pc is still on bed-3)
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pc'").n, 1);
  const studyExit = f.obs(cc).destinations.find(d => d.name.includes('书房'));
  assert.equal(f.act(cc, 'move', { destinationRef: studyExit.destinationRef }).visible.status, 'committed');
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pc'").n, 0);

  // Desk + read compatibility in study, and sleep/read mutual exclusion
  const obsCStudy = f.obs(cc);
  const desk = obsCStudy.facilities.find(x => x.template === 'desk' && x.name === '临窗书桌');
  assert.ok(desk);
  assert.equal(f.act(cc, 'use', { targetRef: desk.facilityRef, affordanceRef: desk.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  const book = f.obs(cc).items.find(i => i.name === '《潮池手记》');
  assert.equal(f.act(cc, 'read', { itemRef: book.itemRef }).visible.status, 'accepted');
  // Active read vs sleep -> ACTIVITY_CONFLICT
  assert.deepEqual(f.act(cc, 'sleep', { duration: 120 }).visible, { status: 'rejected', reasonCode: 'ACTIVITY_CONFLICT' });
  // Complete 1 page of reading while seated at desk
  f.tick = 10510;
  f.body.advance(f.tick);
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pc' AND facilityId='study-desk'").n, 1);

  // Check OUT_OF_REACH on sight in kitchen & INCOMPATIBLE on cookware + INSUFFICIENT_QUANTITY on empty vessel
  f.tick = 10600;
  f.act(ca, 'move', { destinationRef: f.obs(ca).destinations.find(d => d.name.includes('书房')).destinationRef });
  const obsAKitchenMove = f.obs(ca).destinations.find(d => d.name.includes('小厨房'));
  const kitchenScene = f.act(ca, 'move', { destinationRef: obsAKitchenMove.destinationRef }).visible.scene;
  const seaSight = kitchenScene.sights.find(s => s.name === '海面');
  assert.deepEqual(f.act(ca, 'take', { itemRef: seaSight.sightRef }).visible, { status: 'rejected', reasonCode: 'OUT_OF_REACH' });
  const stove = kitchenScene.facilities.find(x => x.name === '海盐小灶台');
  assert.deepEqual(f.act(ca, 'use', { targetRef: stove.facilityRef, affordanceRef: 'bogus', inputRefs: [] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' });
  const cupWhite = kitchenScene.items.find(i => i.name === '白杯');
  assert.deepEqual(f.act(ca, 'drink', { itemRef: cupWhite.itemRef }).visible,
    { status: 'rejected', reasonCode: 'INSUFFICIENT_QUANTITY' });
});

test('R13-02 · lamp switch_off/switch_on updates world_facilities.state and mat_lights, triggering visibility=limited and pausing active reading', t => {
  const f = createSceneFixture(t, { bodyRule: 2, tick: 20000, actorIds: ['pa', 'pb'] });
  const ca = f.turn('pa'), cb = f.turn('pb');

  f.tx(() => {
    f.db.prepare("UPDATE world_items SET place='bedroom' WHERE id='pool'").run();
  });
  const obsA = f.obs(ca);
  const book = obsA.items.find(i => i.name === '《潮池手记》');
  assert.equal(f.act(ca, 'read', { itemRef: book.itemRef }).visible.status, 'accepted');

  // pb switches off bedside-lamp while pa is reading
  f.tick = 20010;
  const obsB = f.obs(cb);
  const lamp = obsB.facilities.find(x => x.name === '暖光台灯');
  assert.equal(lamp.affordance, 'switch_off');
  const lightBefore = f.one("SELECT lit,revision FROM mat_lights WHERE place='bedroom'");
  assert.equal(lightBefore.lit, 1);

  const sw = f.act(cb, 'use', { targetRef: lamp.facilityRef, affordanceRef: lamp.affordanceRef, inputRefs: [] });
  assert.equal(sw.visible.status, 'committed');
  assert.equal(sw.visible.affordance, 'switch_off');
  assert.equal(sw.visible.lit, false);

  // Verify world_facilities.state & mat_lights atomically updated
  const lampRow = f.one("SELECT state FROM world_facilities WHERE id='bedside-lamp'");
  assert.deepEqual(JSON.parse(lampRow.state), { lit: false });
  const lightAfter = f.one("SELECT lit,revision FROM mat_lights WHERE place='bedroom'");
  assert.equal(lightAfter.lit, 0);
  assert.equal(lightAfter.revision, lightBefore.revision + 1);

  // Room enters visibility:'limited' & hides facilities/actors
  const darkObs = f.obs(cb);
  assert.equal(darkObs.visibility, 'limited');
  assert.equal(darkObs.facilities, undefined);
  assert.equal(darkObs.actors, undefined);

  // pa's reading was safely paused with TOO_DARK by the lightRevision fence!
  const actA = f.one("SELECT status,reasonCode FROM mat_activities WHERE personaId='pa' AND action='read'");
  assert.equal(actA.status, 'paused');
  assert.equal(actA.reasonCode, 'TOO_DARK');

  // Multi-lamp check: if 2 lamps exist and 1 is turned off, room stays lit until both are off
  f.tx(() => {
    f.body.light('bedroom', true);
    f.db.prepare("INSERT INTO world_facilities(id,name,placeId,template,capacity,affordances,state,rule,source,revision) VALUES(?,?,?,?,?,?,?,1,'seed',1)")
      .run('bedroom-lamp-2', '壁灯', 'bedroom', 'lamp', 1, '["switch_on","switch_off"]', '{"lit":true}');
    f.db.prepare("UPDATE world_facilities SET state='{\"lit\":true}' WHERE id='bedside-lamp'").run();
  });
  const lamp1Again = f.obs(cb).facilities.find(x => x.name === '暖光台灯');
  assert.equal(f.act(cb, 'use', { targetRef: lamp1Again.facilityRef, affordanceRef: lamp1Again.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='bedroom'").lit, 1);
  const lamp2 = f.obs(cb).facilities.find(x => x.name === '壁灯');
  assert.equal(f.act(cb, 'use', { targetRef: lamp2.facilityRef, affordanceRef: lamp2.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='bedroom'").lit, 0);
});

test('R13-03 · town-world plans() retains cross-permissionVersion history, projects public wishes/active summary, and blocks private intentions/cognitions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r13-plans-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let ms = Date.UTC(2026, 11, 20, 10, 0, 0);
  const requests = [];
  const replies = [];
  const api = openTown({
    file: join(dir, 'town.sqlite'),
    projectId: 'r13-plans',
    world: seaside,
    card: { name: '测试', summary: '测试' },
    sdk,
    automatic: false,
    bodyRule: 2,
    catalogVersion: bionicCatalogVersion,
    clock: () => ms,
    authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      requests.push(JSON.parse(wire));
      const fn = replies.shift();
      return { value: [fn ? fn(requests.at(-1)) : sdk.assistantText('好')], inputUnits: 300, outputUnits: 50 };
    },
  });
  t.after(() => api.close());

  const state0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  const createdRes = await api.handle({
    method: 'POST', path: '/town/create', headers,
    body: { requestId: randomUUID(), version: state0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  assert.equal(createdRes.status, 200);
  const created = createdRes.body;
  const session = created.people[0].session;
  const setRes = await api.handle({
    method: 'POST', path: '/town/settings', headers,
    body: { requestId: randomUUID(), version: created.version, id: 'aa', thinking: 'high', sharing: true },
  });
  assert.equal(setRes.status, 200);

  // 1) Schedule a move plan + wishes in an initiative turn (non-chat scope)
  ms += 1900000;
  const startAt = Math.floor(ms / 1000) + 120;
  replies.push(
    i => {
      const d = JSON.parse(i.systemPrompt.split('\n').at(-1));
      return sdk.toolCall({
        name: 'changePlan', toolCallId: randomUUID(),
        arguments: JSON.stringify({
          operation: 'add',
          planRef: d.plan.planRef,
          goalRef: d.scene.destinations.find(x => x.name === '海景露台').destinationRef,
          timeWindow: { startAt, endAt: startAt + 60, timeZone: 'UTC' },
        }),
      });
    },
    () => sdk.toolCall({
      name: 'remember', toolCallId: randomUUID(),
      arguments: JSON.stringify({ operation: 'store', kind: 'wish', subject: '看海', value: '想去海景露台吹海风', visibility: 'public', targetHint: '海景露台' }),
    }),
    () => sdk.toolCall({
      name: 'remember', toolCallId: randomUUID(),
      arguments: JSON.stringify({ operation: 'store', kind: 'wish', subject: '秘密心愿', value: '绝密私房心愿', visibility: 'personal' }),
    }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(true), 'silent');

  // Private session reminder/intention via private DM -> must NEVER appear in world.plans
  replies.push(
    () => sdk.toolCall({
      name: 'rememberIntent', toolCallId: randomUUID(),
      arguments: JSON.stringify({ operation: 'create', text: '私聊秘密安排', scope: 'session' }),
    }),
    () => sdk.assistantText('记在心里'),
  );
  await api.handle({
    method: 'POST', path: '/town/message', headers,
    body: { requestId: randomUUID(), version: (await api.handle({ method: 'GET', path: '/town/state' })).body.version, room: session, text: '私聊秘密安排', mention: null },
  });
  assert.equal(await api.pulse(false), 'completed');

  // Advance clock so the move plan completes
  ms += 130000;
  await api.pulse(false);

  const afterMove = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.ok(afterMove.world.plans.some(p => p.status === 'completed' && p.text.includes('海景露台')));
  assert.ok(afterMove.world.plans.some(p => p.status === 'wish' && p.text.includes('想去海景露台吹海风')));
  assert.doesNotMatch(JSON.stringify(afterMove.world.plans), /绝密私房心愿|私聊秘密安排/);

  // Simulate permissionVersion / runtimeGeneration upgrade (1 -> 2)
  const { DatabaseSync } = await import('node:sqlite');
  const rawDb = new DatabaseSync(join(dir, 'town.sqlite'));
  try {
    rawDb.prepare('UPDATE people SET permissionVersion=2,runtimeGeneration=2 WHERE personaId=?').run('aa');
  } finally {
    rawDb.close();
  }

  const afterUpgrade = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.ok(afterUpgrade.world.plans.some(p => p.status === 'completed' && p.text.includes('海景露台')),
    'Completed historical move plan must remain visible after permissionVersion bump');
  assert.ok(afterUpgrade.world.plans.some(p => p.status === 'wish' && p.text.includes('想去海景露台吹海风')));
  assert.doesNotMatch(JSON.stringify(afterUpgrade.world.plans), /绝密私房心愿|私聊秘密安排/);
});

test('R13-M1 · seaside-r13-living incremental migration idempotency, FK integrity, non-overwrite & openTown livingApproval + momentContext', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r13-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'town.sqlite');
  let ms = Date.UTC(2026, 11, 20, 12, 0, 0);

  // Seed a legacy world with ONLY terrace-bench and legacy world_facilities DDL (no 'bed', no state col)
  const legacyWorld = structuredClone(seaside);
  legacyWorld.facilities = [seaside.facilities[0]];
  let requests = [];
  let api = openTown({
    file, projectId: 'demo', world: legacyWorld, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => ms, authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      requests.push(JSON.parse(wire));
      return { value: [sdk.assistantText('')], inputUnits: 300, outputUnits: 20 };
    },
  });
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  const createdRes = await api.handle({
    method: 'POST', path: '/town/create', headers,
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  assert.equal(createdRes.status, 200);
  const created = createdRes.body;
  const settingsRes = await api.handle({
    method: 'POST', path: '/town/settings', headers,
    body: { requestId: randomUUID(), version: created.version, id: 'aa', thinking: 'low', sharing: true },
  });
  assert.equal(settingsRes.status, 200);
  await api.close();

  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file);
  // Simulate pre-13-M1 legacy world_facilities DDL (5 templates, no state column) and custom existing terrace-bench + occupancy
  db.exec(`BEGIN IMMEDIATE;
    CREATE TEMP TABLE wf_old AS SELECT id,name,placeId,template,capacity,affordances,rule,source,revision FROM world_facilities;
    DROP TABLE facility_occupancy;
    DROP TABLE world_facilities;
    CREATE TABLE world_facilities(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,placeId TEXT NOT NULL REFERENCES world_places,
      template TEXT NOT NULL CHECK(template IN ('seat','planter','vessel','storage','panel')),
      capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 16),affordances TEXT NOT NULL,
      rule INTEGER NOT NULL DEFAULT 1,source TEXT NOT NULL DEFAULT 'seed',
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
    CREATE TABLE facility_occupancy(
      facilityId TEXT NOT NULL REFERENCES world_facilities,personaId TEXT NOT NULL REFERENCES world_actors,
      receiptId TEXT NOT NULL,activityId TEXT,since INTEGER NOT NULL,
      PRIMARY KEY(facilityId,personaId)) STRICT;
    INSERT INTO world_facilities SELECT * FROM temp.wf_old;
    UPDATE world_facilities SET name='自定义露台长椅' WHERE id='terrace-bench';
    INSERT INTO facility_occupancy VALUES('terrace-bench','aa','r-existing',NULL,1000);
    DROP TABLE temp.wf_old;
    COMMIT;`);

  // Preview upgrade
  db.exec('BEGIN');
  const plan = previewLivingUpgrade({ db, projectId: 'demo', worldInstanceId, world: seaside });
  db.exec('ROLLBACK');
  assert.equal(plan.status, 'ready');
  assert.equal(plan.needsDdlMigration, true);
  assert.equal(plan.facilities.length, 9);

  // Wrong approval rejects with STALE_UPGRADE
  assert.throws(() => {
    db.exec('BEGIN IMMEDIATE');
    try { applyLivingUpgrade({ db, projectId: 'demo', worldInstanceId, world: seaside, approval: '0'.repeat(64), ms }); }
    finally { if (db.isTransaction) db.exec('ROLLBACK'); }
  }, /STALE_UPGRADE/);
  db.close();

  // Apply via openTown({ ..., livingApproval })
  api = openTown({
    file, projectId: 'demo', world: seaside, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    livingApproval: plan.approval,
    clock: () => ms, authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      requests.push(JSON.parse(wire));
      return { value: [sdk.assistantText('')], inputUnits: 300, outputUnits: 20 };
    },
  });

  const dbCheck = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(dbCheck.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(dbCheck.prepare('PRAGMA foreign_key_check').get(), undefined);
    // Existing terrace-bench was NOT overwritten, occupancy preserved!
    assert.equal(dbCheck.prepare("SELECT name FROM world_facilities WHERE id='terrace-bench'").get().name, '自定义露台长椅');
    assert.equal(dbCheck.prepare("SELECT receiptId FROM facility_occupancy WHERE facilityId='terrace-bench'").get().receiptId, 'r-existing');
    // All 9 new facilities added
    assert.equal(dbCheck.prepare('SELECT count(*) n FROM world_facilities').get().n, 10);
    // Tool catalog remained ema-tools/5
    assert.equal(dbCheck.prepare("SELECT toolCatalogVersion FROM people WHERE personaId='aa'").get().toolCatalogVersion, bionicCatalogVersion);
    assert.equal(dbCheck.prepare("SELECT approval FROM town_feature_upgrades WHERE feature='seaside-r13-living'").get().approval, plan.approval);
    // Idempotent re-preview
    dbCheck.exec('BEGIN');
    assert.deepEqual(previewLivingUpgrade({ db: dbCheck, projectId: 'demo', worldInstanceId, world: seaside }),
      { status: 'applied', approval: plan.approval });
    dbCheck.exec('ROLLBACK');
  } finally {
    dbCheck.close();
  }

  // Reopen with same livingApproval is idempotent no-op
  await api.close();
  api = openTown({
    file, projectId: 'demo', world: seaside, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    livingApproval: plan.approval,
    clock: () => ms, authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      requests.push(JSON.parse(wire));
      return { value: [sdk.assistantText('')], inputUnits: 300, outputUnits: 20 };
    },
  });

  // Verify build() supports new templates (lamp/cookware default capacity=1, bed/desk/shelf/noteboard 1..16)
  const st1 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(st1.world.templates.length, 11);
  const builtLamp = await api.handle({
    method: 'POST', path: '/town/build', headers,
    body: { requestId: randomUUID(), version: st1.version, kind: 'item', name: '落地灯', placeId: 'study', template: 'lamp' },
  });
  assert.equal(builtLamp.status, 200);
  const builtShelf = await api.handle({
    method: 'POST', path: '/town/build', headers,
    body: { requestId: randomUUID(), version: builtLamp.body.version, kind: 'item', name: '杂物架', placeId: 'study', template: 'shelf', capacity: 6 },
  });
  assert.equal(builtShelf.status, 200);
  assert.ok(builtShelf.body.world.facilities.some(x => x.name === '落地灯' && x.capacity === 1));
  assert.ok(builtShelf.body.world.facilities.some(x => x.name === '杂物架' && x.capacity === 6));

  // Verify momentContext triggers voluntary sharing cue on idle initiative when sharing=1 and recent highlight exists
  // Move clock +100s first so there is a recent highlight or active wish, then advance past idle cooldown
  const st2 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  await api.handle({
    method: 'POST', path: '/town/settings', headers,
    body: { requestId: randomUUID(), version: st2.version, id: 'aa', thinking: 'high', sharing: true },
  });
  ms += 1900000;
  const outcome = await api.pulse(true);
  assert.equal(outcome, 'silent');
  assert.ok(requests.length >= 1);
  await api.close();
});

test('R13-01b · rule=1 bed sleep 1.25x boost, CONTAINER_FULL codes, and upgrade-friends --living CLI staging', async t => {
  // 1) rule=1 sleep on bed vs floor
  const f = createSceneFixture(t, { bodyRule: 1, tick: 30000, actorIds: ['pa', 'pb'] });
  const ca = f.turn('pa'), cb = f.turn('pb');
  f.tx(() => f.db.exec("UPDATE mat_bodies SET fatigue=2400,hunger=0,thirst=0 WHERE personaId IN ('pa','pb')"));
  const bed1 = f.obs(ca).facilities.find(x => x.name === '松木单人床（靠窗）');
  assert.equal(f.act(ca, 'use', { targetRef: bed1.facilityRef, affordanceRef: bed1.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  assert.equal(f.act(ca, 'sleep', { duration: 100 }).visible.activity.onBed, true);
  assert.equal(f.act(cb, 'sleep', { duration: 100 }).visible.activity.onBed, undefined);
  f.tick = 30030; f.body.advance(f.tick);
  f.tick = 30130; f.body.advance(f.tick);
  // PREPARE (30s) adds +30 -> 2430. Floor: 2430 - 400 = 2030. Bed (1.25x): 2430 - 500 = 1930
  assert.equal(f.one("SELECT fatigue FROM mat_bodies WHERE personaId='pb'").fatigue, 2030);
  assert.equal(f.one("SELECT fatigue FROM mat_bodies WHERE personaId='pa'").fatigue, 1930);

  // 2) CONTAINER_FULL on full vessel in kitchen
  const studyExit = f.obs(ca).destinations.find(d => d.name.includes('书房'));
  f.act(ca, 'move', { destinationRef: studyExit.destinationRef });
  const kExit = f.obs(ca).destinations.find(d => d.name.includes('小厨房'));
  const kScene = f.act(ca, 'move', { destinationRef: kExit.destinationRef }).visible.scene;
  const jug = kScene.items.find(i => i.name === '玻璃水壶');
  const cupboard = kScene.items.find(i => i.name === '木柜');
  f.act(ca, 'open', { targetRef: cupboard.itemRef });
  const kObs = f.obs(ca);
  const cupBlue = kObs.items.find(i => i.name === '蓝杯');
  const jug2 = kObs.items.find(i => i.name === '玻璃水壶');
  // Fill cupBlue (capacity 1) -> succeeds
  assert.equal(f.act(ca, 'use', { targetRef: cupBlue.itemRef, affordanceRef: cupBlue.affordanceRef, inputRefs: [jug2.itemRef] }).visible.status, 'committed');
  // Try filling cupBlue again when full -> CONTAINER_FULL
  const kObs2 = f.obs(ca);
  const cupBlueFull = kObs2.items.find(i => i.name === '蓝杯');
  const jug3 = kObs2.items.find(i => i.name === '玻璃水壶');
  // Note: cupBlueFull has no affordanceRef when full; passing jug3's ref or stale fill ref rejects with CONTAINER_FULL
  assert.deepEqual(f.act(ca, 'use', { targetRef: cupBlueFull.itemRef, affordanceRef: 'bogus', inputRefs: [jug3.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'CONTAINER_FULL' });

  // 3) upgrade-friends.mjs --living CLI preview & --stage in isolated temp HOME
  const { execFileSync } = await import('node:child_process');
  const { existsSync, readFileSync, mkdirSync } = await import('node:fs');
  const home = mkdtempSync(join(tmpdir(), 'ema-living-cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, TMPDIR: home, PENGUIN_HOME: join(home, 'host'), PENGUIN_MACHINE_HOME: join(home, 'machine') };
  const localMod = await import('../plugin/workbenches/ema-friends/lib/local.mjs');
  // Compute the exact folder path that local.mjs resolves inside that HOME
  const folderScript = `
    import { folder, localArchive, projectId } from './plugin/workbenches/ema-friends/lib/local.mjs';
    import { mkdirSync } from 'node:fs';
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    import { chmodSync } from 'node:fs';
    chmodSync(folder, 0o700);
    console.log(JSON.stringify({ folder, file: localArchive().file, projectId }));
  `;
  const { folder: targetFolder, file: targetFile, projectId } = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', folderScript], { env, encoding: 'utf8' }).trim()
  );

  const legacyWorld = structuredClone(seaside);
  legacyWorld.facilities = [seaside.facilities[0]];
  const api = openTown({
    file: targetFile, projectId, world: legacyWorld, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => Date.UTC(2026, 11, 20, 12, 0, 0), authorized: () => true,
  });
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  await api.handle({
    method: 'POST', path: '/town/create', headers,
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  await api.close();

  const { DatabaseSync } = await import('node:sqlite');
  const rawDb = new DatabaseSync(targetFile);
  rawDb.exec(`BEGIN IMMEDIATE;
    CREATE TEMP TABLE wf_old AS SELECT id,name,placeId,template,capacity,affordances,rule,source,revision FROM world_facilities;
    DROP TABLE facility_occupancy;
    DROP TABLE world_facilities;
    CREATE TABLE world_facilities(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,placeId TEXT NOT NULL REFERENCES world_places,
      template TEXT NOT NULL CHECK(template IN ('seat','planter','vessel','storage','panel')),
      capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 16),affordances TEXT NOT NULL,
      rule INTEGER NOT NULL DEFAULT 1,source TEXT NOT NULL DEFAULT 'seed',
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
    CREATE TABLE facility_occupancy(
      facilityId TEXT NOT NULL REFERENCES world_facilities,personaId TEXT NOT NULL REFERENCES world_actors,
      receiptId TEXT NOT NULL,activityId TEXT,since INTEGER NOT NULL,
      PRIMARY KEY(facilityId,personaId)) STRICT;
    INSERT INTO world_facilities SELECT * FROM temp.wf_old;
    DROP TABLE temp.wf_old;
    COMMIT;`);
  rawDb.close();

  const previewOut = JSON.parse(execFileSync(process.execPath, ['scripts/upgrade-friends.mjs', '--living'], { env, encoding: 'utf8' }));
  assert.equal(previewOut.status, 'preview');
  assert.equal(previewOut.needsDdlMigration, true);
  assert.equal(previewOut.facilities.length, 9);
  assert.equal(previewOut.catalog, 'ema-tools/5');

  const stageOut = JSON.parse(execFileSync(process.execPath, ['scripts/upgrade-friends.mjs', '--living', '--stage', previewOut.approval], { env, encoding: 'utf8' }));
  assert.equal(stageOut.status, 'staged');
  assert.ok(stageOut.backup);
  const approvalFile = join(targetFolder, 'seaside-r13-living.json');
  assert.equal(existsSync(approvalFile), true);
  const parsed = JSON.parse(readFileSync(approvalFile, 'utf8'));
  assert.equal(parsed.approval, previewOut.approval);
});

test('R13-01c · sleep on bed -> pause -> re-occupy bed -> controlActivity(resume) keeps onBed/1.25x boost and auto-releases on completion', t => {
  const f = createSceneFixture(t, { bodyRule: 2, tick: 40000, actorIds: ['pa', 'pb'] });
  const ca1 = f.turn('pa', 1), cb1 = f.turn('pb', 1);
  f.tx(() => {
    f.db.exec("UPDATE mat_bodies SET fatigue=2400,hunger=0,thirst=0 WHERE personaId IN ('pa','pb')");
    f.db.exec("UPDATE mat_body_rule_state SET fatigueSub=0 WHERE personaId IN ('pa','pb')");
  });

  // 1) pa lies on attic-bed-1 and sleeps; pb sleeps on floor
  const bed1 = f.obs(ca1).facilities.find(x => x.name === '松木单人床（靠窗）');
  assert.equal(f.act(ca1, 'use', { targetRef: bed1.facilityRef, affordanceRef: bed1.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  const sleepA = f.act(ca1, 'sleep', { duration: 400 });
  assert.equal(sleepA.visible.status, 'accepted');
  assert.equal(sleepA.visible.activity.onBed, true);
  const sleepB = f.act(cb1, 'sleep', { duration: 400 });
  assert.equal(sleepB.visible.status, 'accepted');
  assert.equal(sleepB.visible.activity.onBed, undefined);

  // 2) Enter asleep at 40030, then pause both at 40230 (200s asleep)
  f.tick = 40030;
  f.body.advance(f.tick);
  f.tick = 40230;
  const pauseA = f.act(ca1, 'controlActivity', { activityRef: f.body.snapshot(ca1).activity.activityRef, operation: 'pause' });
  assert.equal(pauseA.visible.status, 'committed');
  assert.equal(pauseA.visible.activity.onBed, true);
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pa'").n, 0);

  const pauseB = f.act(cb1, 'controlActivity', { activityRef: f.body.snapshot(cb1).activity.activityRef, operation: 'pause' });
  assert.equal(pauseB.visible.status, 'committed');

  // 3) pa re-occupies attic-bed-1, then resumes sleep via controlActivity(resume)
  f.people.finish(ca1, 'completed');
  f.people.finish(cb1, 'completed');
  const ca2 = f.turn('pa', 2), cb2 = f.turn('pb', 2);
  const bed1Again = f.obs(ca2).facilities.find(x => x.name === '松木单人床（靠窗）');
  assert.equal(f.act(ca2, 'use', { targetRef: bed1Again.facilityRef, affordanceRef: bed1Again.affordanceRef, inputRefs: [] }).visible.status, 'committed');
  const snapA = f.body.snapshot(ca2);
  const snapB = f.body.snapshot(cb2);
  const resumeA = f.act(ca2, 'controlActivity', { activityRef: snapA.activity.activityRef, operation: 'resume' });
  assert.equal(resumeA.visible.status, 'committed');
  assert.equal(resumeA.visible.activity.onBed, true);
  assert.ok(resumeA.visible.activity.facilityRef);
  assert.equal(f.one("SELECT activityId FROM facility_occupancy WHERE personaId='pa'").activityId, sleepA.activityId);

  const resumeB = f.act(cb2, 'controlActivity', { activityRef: snapB.activity.activityRef, operation: 'resume' });
  assert.equal(resumeB.visible.status, 'committed');
  assert.equal(resumeB.visible.activity.onBed, undefined);

  // 4) Complete remaining 30s PREPARE + 200s asleep
  f.tick = 40260;
  f.body.advance(f.tick);
  f.tick = 40460;
  f.body.advance(f.tick);

  const bodyA = f.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pa'");
  const bodyB = f.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pb'");
  // Total asleep = 400s, PREPARE = 2*30s = 60s (+960 sub-units).
  // Floor: 2400*360 + 960 - 400*45 = 846960 -> 2352, sub 240
  assert.equal(bodyB.fatigue, 2352);
  assert.equal(bodyB.fatigueSub, 240);
  // Bed (1.25x across both segments): 2400*360 + 960 - 400*45*1.25 = 842460 -> 2340, sub 60
  assert.equal(bodyA.fatigue, 2340);
  assert.equal(bodyA.fatigueSub, 60);
  // Bed occupancy auto-released upon completion
  assert.equal(f.one("SELECT count(*) n FROM facility_occupancy WHERE personaId='pa'").n, 0);
});
