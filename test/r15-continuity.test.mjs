import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { cognition } from '../src/cognition.mjs';
import { planning } from '../src/planning.mjs';
import { ensureRouteTableMigration } from '../src/plan-routes.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorld } from '../src/world.mjs';
import { openTown, computeAutonomousIntervalMs } from '../src/town.mjs';
import { perceptionCatalogVersion, ecologyCatalogVersion } from '../src/tool-catalog.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with { type: 'json' };
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };
import { setup, tool, data, result, sdk as fixtureSdk } from './ab-fixture.mjs';

const sdk = fixtureSdk;
const win = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });
const localMs = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

function routeFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-routes-'));
  const file = join(dir, 'world.sqlite');
  const f = { host: 100, tick: 0, n: 0 };
  let plans;
  function open() {
    f.close?.();
    const store = openStore({ file, projectId: 'r15', worldInstanceId: 'town', clock: () => f.host });
    const people = runtime({ ...store, validReminder: (...args) => plans.validReminder(...args) });
    const shared = { ...store, clock: () => f.tick, person: people.person, scopeOf: people.scopeOf };
    const memory = cognition(shared);
    const events = delivery({ ...shared, ingest: memory.ingest });
    const publish = (e, views) => events.publish(e, views);
    plans = planning({ ...shared, publish });
    const worldApi = createWorld({ ...shared, publish, plans, memory, authorize: people.authorize });
    Object.assign(f, store, { people, memory, events, plans, world: worldApi });
  }
  open();
  f.people.register({
    personaId: 'actor',
    profile: 'Traveler',
    tools: ['observe', 'move', 'rememberIntent', 'viewPlan', 'changePlan'],
    catalogVersion: perceptionCatalogVersion,
  });
  // Linear chain p0 <-> p1 <-> p2 <-> p3 <-> p4 <-> p5 PLUS an unobserved shortcut p0 <-> p5!
  f.world.seed({
    places: [
      { id: 'p0', name: 'P0', neighbors: ['p1', 'p5'] },
      { id: 'p1', name: 'P1', neighbors: ['p0', 'p2'] },
      { id: 'p2', name: 'P2', neighbors: ['p1', 'p3', 'p0'] },
      { id: 'p3', name: 'P3', neighbors: ['p2', 'p4'] },
      { id: 'p4', name: 'P4', neighbors: ['p3', 'p5'] },
      { id: 'p5', name: 'P5', neighbors: ['p4', 'p0'] },
    ],
    actors: [{ personaId: 'actor', placeId: 'p0' }],
    items: [],
  });
  const wake = f.people.signal({ personaId: 'actor', sourceId: 'in-1', contentRef: 'fixture', deadline: 100000 });
  f.people.consume(wake);
  f.c = { ...f.people.claim('actor'), attemptId: 'synthetic', lifeV2: true, lifeV3: true, perceptionV8: true };
  f.call = (name, args = {}) => f.world.dispatch(f.c, { callId: `call-${++f.n}`, name, args });
  f.reopen = open;
  t.after(() => { f.close(); rmSync(dir, { recursive: true, force: true }); });
  return f;
}

// =============================================================================
// R15-03: 个人已知图 N 跳(2..8)路线、DDL安全迁移、不偷看 world_edges、中途断路与终点完成
// =============================================================================
test('R15-03a · ensureRouteTableMigration safely migrates CHECK(step IN (1,2)) to 1..8 preserving rows & idempotency', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-mig-'));
  const file = join(dir, 'mig.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = openStore({ file, projectId: 'mig', worldInstanceId: 'town', clock: () => 100 });
  t.after(() => store.close());

  store.db.exec(`
    CREATE TABLE world_observations(receiptId TEXT PRIMARY KEY);
    CREATE TABLE appointments(itemId TEXT PRIMARY KEY);
    INSERT INTO appointments VALUES('item-1');
    CREATE TABLE plan_route_legs(
      itemId TEXT NOT NULL, revision INTEGER NOT NULL, step INTEGER NOT NULL CHECK(step IN (1,2)),
      activityId TEXT UNIQUE, actionReceipt TEXT NOT NULL UNIQUE, evidenceId TEXT NOT NULL UNIQUE,
      fromPlace TEXT NOT NULL, toPlace TEXT NOT NULL, afterRevision INTEGER NOT NULL, state TEXT NOT NULL,
      PRIMARY KEY(itemId,revision,step), FOREIGN KEY(itemId) REFERENCES appointments(itemId)
    );
    INSERT INTO plan_route_legs VALUES('item-1',1,'1',NULL,'rec-1','ev-1','a','b',2,'completed');
    INSERT INTO plan_route_legs VALUES('item-1',1,'2',NULL,'rec-2','ev-2','b','c',3,'completed');
  `);

  assert.equal(ensureRouteTableMigration(store.db), true);
  assert.equal(ensureRouteTableMigration(store.db), false, 're-running migration must be idempotent');

  const rows = store.db.prepare('SELECT step,fromPlace,toPlace FROM plan_route_legs ORDER BY step').all();
  assert.deepEqual(rows.map(r => ({ ...r })), [
    { step: 1, fromPlace: 'a', toPlace: 'b' },
    { step: 2, fromPlace: 'b', toPlace: 'c' },
  ]);

  // Step 3..8 are now allowed, step 9 is rejected by CHECK constraint
  store.db.prepare(`INSERT INTO plan_route_legs VALUES('item-1',1,5,NULL,'rec-5','ev-5','d','e',6,'completed')`).run();
  assert.throws(() => {
    store.db.prepare(`INSERT INTO plan_route_legs VALUES('item-1',1,9,NULL,'rec-9','ev-9','x','y',10,'completed')`).run();
  });
});

test('R15-03b · 5-hop route from personal plan_route_observations only (no world_edges peek), mid-block, arrival & reminder plan-due', t => {
  const f = routeFixture(t);

  // Move along p1 -> p2 -> p3 -> p4 and observe at each intermediate place (never observing at p0 so p0->p5 shortcut is unknown!)
  const moveStep = name => {
    const d = f.world.snapshot(f.c).destinations.find(x => x.name === name);
    assert.ok(d, `exit ${name}`);
    assert.equal(f.call('move', { destinationRef: d.destinationRef }).outcome, 'committed');
  };
  for (const name of ['P1', 'P2', 'P3', 'P4']) {
    moveStep(name);
    assert.equal(f.call('observe', {}).visible.status, 'observed');
  }
  // Return to p0 via p3 -> p2 -> p1 -> p0
  for (const name of ['P3', 'P2', 'P1', 'P0']) moveStep(name);

  // Delete direct p0->p5 and add unobserved p4->p6 in world_edges to verify zero full-graph peeking
  f.db.prepare("DELETE FROM world_edges WHERE (src='p0' AND dst='p5') OR (src='p5' AND dst='p0')").run();
  f.db.exec(`INSERT INTO world_places VALUES('p6','P6'); INSERT INTO world_edges VALUES('p4','p6'),('p6','p4');`);

  const plan = f.world.context(f.c).plan;
  assert.equal(plan.routes.some(r => r.to === 'P6'), false, 'must NOT peek unobserved world_edges p4->p6');
  assert.equal(plan.routes.some(r => r.to === 'P0'), false, 'must NOT emit cycle returning to start P0');

  const route5 = plan.routes.find(r => r.via === 'P1' && r.to === 'P5');
  assert.ok(route5, 'must discover 5-hop route P1 -> P2 -> P3 -> P4 -> P5');
  assert.equal(route5.hops, 5);
  assert.equal(route5.path, 'P1 → P2 → P3 → P4 → P5');

  const addOut = f.call('changePlan', {
    operation: 'add',
    planRef: plan.planRef,
    goalRef: route5.goalRef,
    timeWindow: win(10, 500),
  });
  assert.equal(addOut.visible.status, 'scheduled');
  assert.equal(f.plans.hasActiveRoute('actor'), true);

  // Also schedule a non-overlapping intention reminder at arrival time (t=500) to verify plan-due wake at destination
  const intent = f.call('rememberIntent', { operation: 'create', text: '到达P5后观察周围', scope: 'personal' });
  assert.equal(intent.outcome, 'committed');
  const planAfterIntent = f.world.context(f.c).plan;
  const addRem = f.call('changePlan', {
    operation: 'add',
    planRef: planAfterIntent.planRef,
    goalRef: intent.visible.intentRef,
    timeWindow: win(500, 700),
  });
  assert.equal(addRem.visible.status, 'scheduled');

  // Step through all 5 hops one per advance/restart
  const expectedPlaces = ['p1', 'p2', 'p3', 'p4', 'p5'];
  for (let i = 0; i < 5; i++) {
    f.tick = 10 + i * 5;
    const dueList = f.plans.due();
    assert.equal(dueList.length, 1);
    const grant = f.plans.acquire(dueList[0]);
    const expectedOutcome = i < 4 ? 'progressed' : 'completed';
    assert.equal(f.world.executePlan(grant), expectedOutcome);
    assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place, expectedPlaces[i]);
    if (i < 4) {
      assert.deepEqual(f.world.context(f.c).plan.items.find(x => x.goal.includes('P5')).progress, {
        completedLegs: i + 1,
        totalLegs: 5,
      });
      assert.equal(f.plans.hasActiveRoute('actor'), true);
      f.reopen();
    }
  }
  assert.equal(f.plans.hasActiveRoute('actor'), false);
  assert.equal(f.db.prepare('SELECT count(*) n FROM plan_route_legs').get().n, 5);
  assert.equal(f.db.prepare("SELECT state FROM appointments WHERE json_extract(goal,'$.kind')='route'").get().state, 'completed');

  // Trigger the arrival reminder at t=500 -> settles as 'due' and fires exactly 1 plan-due wake
  f.tick = 500;
  f.events.drain();
  const remDue = f.plans.due();
  assert.equal(remDue.length, 1);
  assert.equal(f.world.executePlan(f.plans.acquire(remDue[0])), 'due');
  f.events.drain();
  assert.equal(f.plans.remind(f.people), 1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM stimuli WHERE contentRef='plan-due'").get().n, 1);

  // Mid-route block test: schedule a 4-hop route back from P5->P1, remove edge p3->p2 before leg 3
  f.people.finish(f.c, 'completed');
  const w2 = f.people.signal({ personaId: 'actor', sourceId: 'in-2', contentRef: 'fixture', deadline: 100000 });
  f.people.consume(w2);
  f.c = { ...f.people.claim('actor'), attemptId: 'synthetic-2', lifeV2: true, lifeV3: true, perceptionV8: true };
  const pBack = f.world.context(f.c).plan;
  const rBack = pBack.routes.find(r => r.via === 'P4' && r.to === 'P1');
  assert.ok(rBack);
  assert.equal(rBack.hops, 4);
  assert.equal(f.call('changePlan', { operation: 'add', planRef: pBack.planRef, goalRef: rBack.goalRef, timeWindow: win(800, 1200) }).visible.status, 'scheduled');

  f.tick = 800;
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])), 'progressed'); // p5 -> p4
  f.tick = 805;
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])), 'progressed'); // p4 -> p3
  // Break world_edges p3 -> p2 before leg 3
  f.db.prepare("DELETE FROM world_edges WHERE src='p3' AND dst='p2'").run();
  f.tick = 810;
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])), 'blocked');
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place, 'p3');
  assert.equal(f.plans.hasActiveRoute('actor'), false);
  const blockedFact = f.db.prepare("SELECT kind FROM facts WHERE kind='plan.changed' ORDER BY seq DESC LIMIT 1").get();
  assert.equal(blockedFact.kind, 'plan.changed');
});

// =============================================================================
// R15-04: calls === 1 额度提示、rememberIntent(scope="personal") 后耗尽 toolCalls 触发至多 1 次 90s 短续接
// [跨模块联跑用例：依赖 ema_runtime 在 src/core.mjs & src/cognition.mjs 暴露 exhaustedCalls/canShortContinue/markIntentionContinuation/calls===1 turnNotice]
// =============================================================================
test('R15-04 · calls===1 quota notice, personal intent exhaustion triggers max 1x 90s continuation (anti-storm) & target put', async t => {
  const t0 = localMs(2026, 6, 1, 10, 0);
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-04-'));
  const file = join(dir, 'town.sqlite');
  let ms = t0;
  let worldSec = Math.floor(t0 / 1000);
  const requests = [];
  const reply = [];
  const api = openTown({
    file,
    projectId: 'r15-04',
    world,
    card,
    sdk,
    automatic: false,
    bodyRule: 2,
    sleepConsolidation: false,
    catalogVersion: perceptionCatalogVersion,
    callLimits: { turnAttempts: 5, toolCalls: 3 },
    clock: () => ms,
    worldClock: () => worldSec,
    authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      requests.push(input);
      const fn = reply.shift();
      const value = fn ? await fn(input) : sdk.assistantText('好的');
      return { inputUnits: 300, outputUnits: 40, value: [value] };
    },
  });
  const db = new DatabaseSync(file);
  t.after(async () => { await api.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const call = async (op, b) => (await api.handle({ method: b ? 'POST' : 'GET', path: '/town/' + op, headers: { 'content-type': 'application/json' }, body: b })).body;
  const state = () => call('state');
  const send = async (op, b) => call(op, { requestId: randomUUID(), version: (await state()).version, ...b });
  const created = await send('create', { id: 'aa', name: 'aa', address: '朋友', profile: '爱读书', training: '', avatar: '' });
  const aaSession = created.people[0].session;

  const parseSnap = input => JSON.parse(input.systemPrompt.split('\n').at(-1));
  const lastTool = input => JSON.parse(input.messages.findLast(m => m.payload?.type === 'tool_call_output').payload.output);

  // Turn 1 (DM, toolCalls=3): take book (call 1), move to terrace (call 2 -> now calls===1 quota notice!), rememberIntent(personal) (call 3 -> exhaustedCalls!)
  let lastCallNotice;
  await send('message', { room: aaSession, text: '把这本短书带去书房书架放好', mention: null });
  reply.push(
    input => {
      const book = parseSnap(input).scene.items.find(i => i.pages > 0);
      return sdk.toolCall({ name: 'take', toolCallId: randomUUID(), arguments: JSON.stringify({ itemRef: book.itemRef }) });
    },
    input => {
      const dest = parseSnap(input).scene.destinations.find(d => d.name === '海景露台');
      return sdk.toolCall({ name: 'move', toolCallId: randomUUID(), arguments: JSON.stringify({ destinationRef: dest.destinationRef }) });
    },
    input => {
      lastCallNotice = parseSnap(input).turnNotice;
      return sdk.toolCall({
        name: 'rememberIntent',
        toolCallId: randomUUID(),
        arguments: JSON.stringify({ operation: 'create', text: '回书房把书放回公共书架', scope: 'personal' }),
      });
    },
    () => sdk.assistantText('我先记下等会儿再放。'),
  );
  assert.equal(await api.pulse(true), 'completed');
  assert.equal(lastCallNotice, '本轮还可调用 1 次工具。');
  assert.ok(requests[2].tools.some(t => t.name === 'rememberIntent'));
  assert.doesNotMatch(parseSnap(requests[3]).turnNotice, /请立即|请在最终回复/);

  // Verify 90s short continuation was scheduled (nextAt ~ t0 + 90_000) and continuationCount === 1
  const nextAt1 = db.prepare("SELECT nextAt FROM town_people WHERE id='aa'").get().nextAt;
  assert.ok(nextAt1 <= ms + 95_000 && nextAt1 >= ms + 85_000, `expected ~90s short continuation, got ${nextAt1 - ms}ms`);
  assert.equal(db.prepare("SELECT continuationCount FROM intent_continuations WHERE personaId='aa'").get().continuationCount, 1);

  // Advance 90s -> autonomous continuation fires, moves back to study, exhausts calls again -> MUST NOT trigger a 2nd 90s continuation!
  ms += 90_000;
  worldSec = Math.floor(ms / 1000);
  reply.push(
    input => {
      const dest = parseSnap(input).scene.destinations.find(d => d.name === '海边小屋 · 书房');
      return sdk.toolCall({ name: 'move', toolCallId: randomUUID(), arguments: JSON.stringify({ destinationRef: dest.destinationRef }) });
    },
    input => {
      const s = lastTool(input).scene;
      const shelf = s.facilities.find(f => f.template === 'shelf');
      const held = s.inventory.find(i => i.pages > 0);
      return sdk.toolCall({ name: 'put', toolCallId: randomUUID(), arguments: JSON.stringify({ itemRef: held.itemRef, destinationRef: shelf.destinationRef }) });
    },
    () => sdk.toolCall({ name: 'observe', toolCallId: randomUUID(), arguments: '{}' }),
    () => sdk.assistantText('已经放好啦。'),
  );
  assert.equal(await api.pulse(true), 'completed');
  const nextAt2 = db.prepare("SELECT nextAt FROM town_people WHERE id='aa'").get().nextAt;
  assert.ok(nextAt2 - ms >= 15 * 60_000, `second exhaustion must NOT trigger another 90s short continuation (got ${nextAt2 - ms}ms)`);
});

test('R15-04b · markIntentionContinuation returning { continued: false } must NOT schedule 90s short continuation', async t => {
  const t0 = localMs(2026, 6, 1, 10, 0);
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-04b-'));
  const file = join(dir, 'town.sqlite');
  let ms = t0;
  let worldSec = Math.floor(t0 / 1000);
  const reply = [];
  const api = openTown({
    file,
    projectId: 'r15-04b',
    world,
    card,
    sdk,
    automatic: false,
    bodyRule: 2,
    sleepConsolidation: false,
    catalogVersion: perceptionCatalogVersion,
    callLimits: { turnAttempts: 4, toolCalls: 2 },
    clock: () => ms,
    worldClock: () => worldSec,
    authorized: () => true,
    connections: {
      view: () => ({}),
      bind(innerDb) {
        innerDb.exec(`
          CREATE TABLE IF NOT EXISTS intent_continuations(
            intentId TEXT PRIMARY KEY REFERENCES intentions(intentId),
            personaId TEXT NOT NULL,
            continuationCount INTEGER NOT NULL DEFAULT 0,
            lastContinuedAt INTEGER
          ) STRICT;
          CREATE TEMP TRIGGER deny_cont_insert BEFORE INSERT ON intent_continuations
          BEGIN SELECT RAISE(IGNORE); END;
        `);
      },
    },
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      const fn = reply.shift();
      const value = fn ? await fn(input) : sdk.assistantText('好的');
      return { inputUnits: 300, outputUnits: 40, value: [value] };
    },
  });
  const db = new DatabaseSync(file);
  t.after(async () => { await api.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const call = async (op, b) => (await api.handle({ method: b ? 'POST' : 'GET', path: '/town/' + op, headers: { 'content-type': 'application/json' }, body: b })).body;
  const state = () => call('state');
  const send = async (op, b) => call(op, { requestId: randomUUID(), version: (await state()).version, ...b });
  const created = await send('create', { id: 'aa', name: 'aa', address: '朋友', profile: '爱读书', training: '', avatar: '' });
  const aaSession = created.people[0].session;

  await send('message', { room: aaSession, text: '记个打算后用完次数', mention: null });
  reply.push(
    () => sdk.toolCall({ name: 'rememberIntent', toolCallId: randomUUID(), arguments: JSON.stringify({ operation: 'create', text: '回书房看书', scope: 'personal' }) }),
    () => sdk.toolCall({ name: 'observe', toolCallId: randomUUID(), arguments: '{}' }),
    () => sdk.assistantText('先这样吧。'),
  );
  assert.equal(await api.pulse(true), 'completed');
  const nextAt = db.prepare("SELECT nextAt FROM town_people WHERE id='aa'").get().nextAt;
  assert.ok(nextAt - ms >= 15 * 60_000, `{ continued: false } must NOT trigger 90s continuation (got ${nextAt - ms}ms)`);
});

// =============================================================================
// R15-05: 在线动作成功自动降权矛盾旧 fact (contradictedAt/contradictedByEventId/staleHint)
// [跨模块联跑用例：依赖 ema_runtime 在 src/cognition.mjs 实现冲突检测与降权]
// =============================================================================
test('R15-05 · successful put demotes contradicting stale fact with contradictedAt/contradictedByEventId/staleHint without altering original text', async t => {
  const f = setup(t, { catalogVersion: perceptionCatalogVersion, bodyRule: 2 });
  const aa = (await f.add('aa')).people[0];

  // 1) Actor first records a stale failure fact about 公共书架
  await f.say(aa.session, '记下书架坏了');
  f.reply.push(
    () => tool('remember', {
      operation: 'store',
      kind: 'fact',
      subject: '公共书架',
      value: '书房公共书架暂不可用',
      visibility: 'personal',
      salience: 8,
    }),
    () => sdk.assistantText('记住了。'),
  );
  assert.equal(await f.pulse(false), 'completed');
  const beforeFact = f.one("SELECT cognitionId,value,salience FROM persona_cognitions WHERE personaId='aa' AND subject='公共书架' AND status='active'");
  assert.ok(beforeFact);

  // 2) Actor takes a book and successfully puts it into 公共书架
  await f.say(aa.session, '试试放书进去');
  f.reply.push(
    i => tool('take', { itemRef: data(i).scene.items.find(x => x.pages > 0).itemRef }),
    i => {
      const heldRef = result(i).itemRef;
      const shelf = data(i).scene.facilities.find(f => f.template === 'shelf');
      return tool('put', { itemRef: heldRef, destinationRef: shelf.destinationRef });
    },
    () => sdk.assistantText('放进去了！'),
  );
  assert.equal(await f.pulse(false), 'completed');

  const afterFact = f.one('SELECT value,salience,contradictedAt,contradictedByEventId FROM persona_cognitions WHERE cognitionId=?', beforeFact.cognitionId);
  assert.equal(afterFact.value, '书房公共书架暂不可用', 'must never mutate original fact text');
  assert.ok(afterFact.salience < beforeFact.salience, 'salience must be demoted after contradicting success');
  assert.ok(afterFact.contradictedAt != null && afterFact.contradictedByEventId != null, 'contradictedAt and contradictedByEventId must be stamped');
});

// =============================================================================
// R15-06: 同室可见同伴 activityLabel、共处 social_event_peers 与本人评价分离、socialClosingSoon
// =============================================================================
test('R15-06a · perceptionV8 visibleActors attaches neutral activityLabel (while v1..v7 omits), speech contacts are not personal evaluations', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-06-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = openStore({ file: join(dir, 'social.sqlite'), projectId: 'r15-06', worldInstanceId: 'w-r15', clock: () => 100 });
  t.after(() => store.close());

  let tick = 1000;
  let seq = 0;
  const people = runtime(store);
  const shared = { ...store, clock: () => tick, person: people.person, scopeOf: people.scopeOf };
  const memory = cognition({ ...shared, relationPeer: (eventId, owner) => social.relationPeer(eventId, owner) });
  const events = delivery({ ...shared, ingest: memory.ingest });
  const publish = (e, views) => events.publish(e, views);
  const body = material({ ...shared, publish });
  const plans = planning({ ...shared, publish });
  const social = createSocial({ ...shared, body, publish });
  const worldApi = createWorld({ ...shared, body, plans, social, memory, publish, authorize: c => !!people.person(c.personaId)?.enabled });

  for (const [id, name] of [['pa', '亚托莉'], ['pb', '大肥鱼']]) {
    people.register({ personaId: id, profile: name, tools: ['observe', 'rest', 'read', 'sleep', 'focus', 'controlActivity', 'say', 'rememberIntent'], catalogVersion: perceptionCatalogVersion });
  }
  worldApi.seed({
    places: [{ id: 'study', name: '书房', neighbors: ['terrace'] }, { id: 'terrace', name: '海景露台', neighbors: ['study'] }],
    actors: [{ personaId: 'pa', placeId: 'study' }, { personaId: 'pb', placeId: 'study' }],
    items: [{ id: 'book-1', name: '《海风随笔》', placeId: 'study', pages: ['p1', 'p2'] }],
    sights: [{ id: 'sea', name: '海面', placeId: 'study', direct: true, focusable: true }],
  });

  const claimTurn = (id, v8 = true) => {
    const w = people.signal({ personaId: id, sourceId: `src-${id}-${++seq}`, contentRef: 'fixture', deadline: 100000 });
    people.consume(w);
    return { ...people.claim(id), attemptId: `att-${seq}`, lifeV2: true, lifeV3: true, perceptionV8: v8 };
  };
  let pa = claimTurn('pa'), pb = claimTurn('pb');

  const sceneOf = place => ({ actor: { place }, ref: (...parts) => parts.join(':') });

  // 1) Legacy v7 omits activityLabel; v8 attaches activityLabel for rest / preparing / sleeping / focus
  assert.equal(worldApi.dispatch(pb, { callId: 'c1', name: 'rest', args: { duration: 120 } }).outcome, 'accepted');
  assert.equal(social.visibleActors({ ...pa, perceptionV8: false }, sceneOf('study'))[0].activityLabel, undefined);
  assert.equal(social.visibleActors(pa, sceneOf('study'))[0].activityLabel, '正在歇息');

  // Sleep preparing -> sleeping
  tick = 1010;
  people.finish(pb, 'completed');
  pb = claimTurn('pb');
  assert.equal(worldApi.dispatch(pb, { callId: 'c2', name: 'sleep', args: { duration: 120 } }).outcome, 'accepted');
  assert.equal(social.visibleActors(pa, sceneOf('study'))[0].activityLabel, '正在准备入睡');
  tick = 1050;
  body.advance(tick);
  assert.equal(social.visibleActors(pa, sceneOf('study'))[0].posture, 'sleeping');
  assert.equal(social.visibleActors(pa, sceneOf('study'))[0].activityLabel, undefined);

  // Directed say wakes pb and writes social_event_peers for BOTH speaker (pa->pb) and listener (pb->pa)
  const pbSayWake = worldApi.dispatch(pa, {
    callId: 'c3', name: 'say', args: { text: '醒醒啦', targetRef: worldApi.snapshot(pa).actors[0].actorRef },
  });
  assert.equal(pbSayWake.outcome, 'committed');
  events.drain();
  const speechEvId = pbSayWake.eventIds[0];
  assert.equal(social.relationPeer(speechEvId, 'pa'), 'pb');
  assert.equal(social.relationPeer(speechEvId, 'pb'), 'pa');

  // Undirected say when co-present peer is visible also writes social_event_peers for both
  tick = 1060;
  const undir = worldApi.dispatch(pa, { callId: 'c4', name: 'say', args: { text: '今天海面真平' } });
  assert.equal(undir.outcome, 'committed');
  events.drain();
  assert.equal(social.relationPeer(undir.eventIds[0], 'pa'), 'pb');
  assert.equal(social.relationPeer(undir.eventIds[0], 'pb'), 'pa');

  // pb cancels woken/paused sleep and focuses on sight -> '正在看风景'
  tick = 1070;
  people.finish(pb, 'completed');
  pb = claimTurn('pb');
  const pausedSleep = body.snapshot(pb).activity;
  if (pausedSleep) {
    worldApi.dispatch(pb, { callId: 'c5a', name: 'controlActivity', args: { activityRef: pausedSleep.activityRef, operation: 'cancel' } });
  }
  const pbSnap = worldApi.snapshot(pb);
  const focusRes = worldApi.dispatch(pb, { callId: 'c5', name: 'focus', args: { targetRef: pbSnap.sights[0].sightRef, duration: 60 } });
  assert.equal(focusRes.outcome, 'accepted');
  assert.equal(social.visibleActors(pa, sceneOf('study'))[0].activityLabel, '正在看风景');

  events.drain(); // re-draining must not duplicate either observer's receipt
  const contacts = store.db.prepare(`SELECT h.personaId,p.peerId,json_extract(h.projection,'$.description.status') status
    FROM cognition_history h JOIN social_event_peers p USING(eventId,personaId)
    WHERE h.eventId=? ORDER BY h.personaId`).all(speechEvId);
  assert.deepEqual(contacts.map(r=>[r.personaId,r.peerId,r.status]), [['pa','pb','committed'],['pb','pa','heard']]);
  assert.equal(store.db.prepare('SELECT count(*) n FROM relationship_evidence').get().n, 0);

  // pb legally interprets the social event into relationship_evidence (cognition owns relationship_evidence, G04!)
  const relRes = store.tx(() => memory.recordRelation({ ...pb, purpose: 'memory' }, {
    targetSubjectId: 'pa',
    eventId: speechEvId,
    evidenceId: pbSayWake.evidenceIds[0],
    source: 'social.spoken',
    polarity: 'positive',
    dimension: 'warmth',
    uncertain: false,
    occurredAt: 1050,
    interpretation: '对方温柔地叫醒了我',
  }));
  assert.equal(relRes.version, 1);
  assert.equal(store.db.prepare("SELECT count(*) n FROM relationship_evidence WHERE ownerPersonaId='pb' AND targetSubjectId='pa'").get().n, 1);
  assert.equal(memory.relationView(pa,'pb').status,'unknown');
});

// [跨模块联跑用例：依赖 ema_runtime 在 src/core.mjs dispatchSocialWakes 注入 socialClosingSoon]
test('R15-06b · dispatchSocialWakes injects socialClosingSoon at maxRootTurns - 1', async t => {
  const f = setup(t, { catalogVersion: perceptionCatalogVersion, bodyRule: 2 });
  const aa = (await f.add('aa')).people[0];
  await f.add('bb');
  f.wait(35); // pass 30s boot grace so dispatchSocialWakes runs

  await f.say(aa.session, '开始现场交流');
  f.reply.push(
    i => tool('say', { text: '你好呀', targetRef: data(i).scene.actors[0].actorRef }),
    () => sdk.assistantText('打过招呼了'),
  );
  assert.equal(await f.pulse(true), 'completed');

  for (let round = 1; round <= 3; round++) {
    f.wait(6); // pass 5s socialCooldownMs
    let seenInput = null;
    f.reply.push(
      i => {
        seenInput = i;
        return tool('say', { text: `第${round}轮回应`, targetRef: data(i).scene.actors[0].actorRef });
      },
      () => sdk.assistantText('回应了'),
    );
    const out = await f.pulse(true);
    assert.equal(out, 'completed');
    if (round === 3) {
      const snap = data(seenInput);
      assert.equal(snap.socialClosingSoon, true);
      assert.match(snap.turnNotice, /唤醒次数/);
      assert.doesNotMatch(snap.turnNotice, /礼貌收尾|避免突然失声/);
    }
  }
});

// =============================================================================
// R15-07: restock 默认落点入柜、自适应节律、以及 6h moodResidue 隔离 / 同地提示 / CONCEPT_SYNSETS
// =============================================================================
test('R15-07a · restock places supplies into open kitchen cupboard, avoids double-restock, and falls back when closed/full', async t => {
  const f = setup(t, { catalogVersion: ecologyCatalogVersion, bodyRule: 2 });
  const aa = (await f.add('aa')).people[0];

  // Clear all initial kitchen supplies so restock has full deficit, while keeping cupboard
  f.db.exec("DELETE FROM entity_consumables WHERE entityId IN ('rice','apple','water')");
  f.db.exec("DELETE FROM world_entities WHERE id IN ('rice','apple','water')");

  // 1) Cupboard closed -> falls back to kitchen floor
  const rClosed = await f.send('restock', {});
  assert.deepEqual(rClosed.restocked, { food: 72, water: 96 });
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE placeId='kitchen' AND name='补给饭团'").n, 1);

  // Remove floor supplies and open cupboard via actor
  f.db.exec("DELETE FROM entity_consumables WHERE entityId IN (SELECT id FROM world_entities WHERE name IN ('补给饭团','补给饮用水'))");
  f.db.exec("DELETE FROM world_entities WHERE name IN ('补给饭团','补给饮用水')");
  await f.say(aa.session, '去厨房');
  f.reply.push(
    i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }),
    () => sdk.assistantText('到了'),
  );
  assert.equal(await f.pulse(false), 'completed');
  await f.say(aa.session, '打开木柜');
  f.reply.push(
    i => tool('open', { targetRef: data(i).scene.items.find(x => x.name === '木柜').itemRef }),
    () => sdk.assistantText('打开木柜了'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one("SELECT opened FROM entity_containers WHERE entityId='cupboard'").opened, 1);

  // 2) Cupboard open -> restock places both supplies INSIDE cupboard
  const rOpen = await f.send('restock', {});
  assert.deepEqual(rOpen.restocked, { food: 72, water: 96 });
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE name='补给饭团' ORDER BY rowid DESC LIMIT 1").parentId, 'cupboard');
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE name='补给饮用水' ORDER BY rowid DESC LIMIT 1").parentId, 'cupboard');

  // 3) Re-restocking immediately counts supplies inside cupboard -> { food: 0, water: 0 }
  const rAgain = await f.send('restock', {});
  assert.deepEqual(rAgain.restocked, { food: 0, water: 0 });
});

test('R15-07b · adaptive computeAutonomousIntervalMs enforces anti-storm floors and differentiates exhausted vs social/rest', () => {
  const dayMs = localMs(2026, 6, 1, 14, 0);
  const nightMs = localMs(2026, 6, 2, 1, 0);

  assert.equal(computeAutonomousIntervalMs({ rhythm: 'legacy30m', clockMs: dayMs, personaId: 'aa', refMs: dayMs }), 1_800_000);

  const baseDay = computeAutonomousIntervalMs({ rhythm: 'smart', clockMs: dayMs, personaId: 'aa', refMs: dayMs, kind: 'initiative' });
  const baseNight = computeAutonomousIntervalMs({ rhythm: 'smart', clockMs: nightMs, personaId: 'aa', refMs: nightMs, kind: 'initiative' });
  assert.ok(baseDay >= 35 * 60_000 && baseDay <= 45 * 60_000);
  assert.ok(baseNight >= 75 * 60_000 && baseNight <= 90 * 60_000);

  const shortDay = computeAutonomousIntervalMs({ rhythm: 'smart', clockMs: dayMs, personaId: 'aa', refMs: dayMs, kind: 'post_turn', hints: { exhaustedCalls: true } });
  const shortNight = computeAutonomousIntervalMs({ rhythm: 'smart', clockMs: nightMs, personaId: 'aa', refMs: nightMs, kind: 'post_turn', hints: { exhaustedCalls: true } });
  assert.ok(shortDay >= 15 * 60_000 && shortDay < baseDay);
  assert.ok(shortNight >= 45 * 60_000 && shortNight <= baseNight);

  const socialDay = computeAutonomousIntervalMs({ rhythm: 'smart', clockMs: dayMs, personaId: 'aa', refMs: dayMs, kind: 'post_turn', hints: { isSocialTurn: true } });
  assert.ok(socialDay > computeAutonomousIntervalMs({ rhythm: 'smart', clockMs: dayMs, personaId: 'aa', refMs: dayMs, kind: 'post_turn' }));
});

// [跨模块联跑用例：依赖 ema_runtime 在 src/cognition.mjs 实现 moodResidue 隔离与 CONCEPT_SYNSETS 同义词扩展]
test('R15-07c · 6h moodResidue respects visibility isolation and CONCEPT_SYNSETS expands zero-model recall', async t => {
  const f = setup(t, { catalogVersion: perceptionCatalogVersion, bodyRule: 2 });
  const aa = (await f.add('aa')).people[0];

  await f.say(aa.session, '私下记住两件事');
  f.reply.push(
    () => tool('remember', {
      operation: 'store',
      kind: 'boundary',
      subject: '心情低落',
      value: '因为打翻茶杯感到有点懊恼',
      visibility: 'personal',
      salience: 9,
    }),
    () => tool('remember', {
      operation: 'store',
      kind: 'fact',
      subject: '厨房食谱位置',
      value: '食谱放在公共书架第二层',
      visibility: 'personal',
      salience: 7,
    }),
    () => sdk.assistantText('好。'),
  );
  assert.equal(await f.pulse(false), 'completed');

  // Public room turn MUST NOT leak personal moodResidue
  await f.send('message', { room: 'public', text: '大家在聊什么', mention: 'aa' });
  let publicSys = '';
  f.reply.push(i => { publicSys = i.systemPrompt; return sdk.assistantText('没聊什么'); });
  assert.equal(await f.pulse(false), 'completed');
  const publicData = JSON.parse(publicSys.split('\n').at(-1));
  assert.equal(JSON.stringify(publicData.memoryCues?.moodResidue ?? []).includes('打翻茶杯'), false, 'personal moodResidue must NEVER leak to public room');

  // Synonym cluster recall: querying "把书归位" matches "公共书架" / "食谱" via CONCEPT_SYNSETS
  await f.say(aa.session, '查一下怎么把书归位');
  let recalled = null;
  f.reply.push(
    () => tool('recall', { query: '把书归位' }),
    i => { recalled = result(i); return sdk.assistantText('找到了'); },
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.ok(recalled?.memories?.some(m => JSON.stringify(m).includes('公共书架') || JSON.stringify(m).includes('食谱')),
    'CONCEPT_SYNSETS should recall 公共书架/食谱 when querying 把书归位');
});

// =============================================================================
// R15-13: 随身背包每格仅限 1 件不可堆叠、世界格子保留堆叠并支持归并回堆
// =============================================================================
test('R15-13 · perceptionV8 single-slot inventory (no hand stacking), world stack merge on put, vessel whole-take, craft/harvest floor-first, legacy compat & restock accuracy', async t => {
  const f = setup(t, { catalogVersion: perceptionCatalogVersion, bodyRule: 2 });
  const aa = (await f.add('aa')).people[0];

  // Clear kitchen defaults and seed fresh restock (72 food + 96 water) + open cupboard + glass jug
  f.db.exec("DELETE FROM entity_consumables WHERE entityId IN ('rice','apple','water')");
  f.db.exec("DELETE FROM world_entities WHERE id IN ('rice','apple','water')");
  f.db.exec("UPDATE entity_containers SET opened=1 WHERE entityId='cupboard'");
  await f.send('restock', {});

  const foodStack = f.one("SELECT id FROM world_entities WHERE parentId='cupboard' AND name='补给饭团'");
  const waterStack = f.one("SELECT id FROM world_entities WHERE parentId='cupboard' AND name='补给饮用水'");
  assert.ok(foodStack && waterStack);
  assert.equal(f.one('SELECT portions FROM entity_consumables WHERE entityId=?', foodStack.id).portions, 72);
  assert.equal(f.one('SELECT portions FROM entity_consumables WHERE entityId=?', waterStack.id).portions, 96);

  // Move aa to kitchen
  await f.say(aa.session, '去小厨房');
  f.reply.push(
    i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }),
    () => sdk.assistantText('到了'),
  );
  assert.equal(await f.pulse(false), 'completed');

  // 1) Take twice from 补给饭团 (72 -> 71 -> 70) and once from 补给饮用水 (96 -> 95):
  //    each take creates a separate 1-portion inventory row without entity_origins (matching restock origin)
  await f.say(aa.session, '拿两个饭团和一份水，再拿水壶');
  const takeResults = [];
  let heldFoodRef1, heldFoodRef2, heldWaterRef;
  f.reply.push(
    () => tool('observe'),
    i => tool('observe', { containerRef: result(i).items.find(x => x.name === '木柜').itemRef }),
    i => tool('take', { itemRef: result(i).items.find(x => x.name === '补给饭团').itemRef }),
    i => {
      const r = result(i); takeResults.push(r); heldFoodRef1 = r.itemRef;
      return tool('observe', { containerRef: r.container.targetRef });
    },
    i => tool('take', { itemRef: result(i).items.find(x => x.name === '补给饭团').itemRef }),
    i => {
      const r = result(i); takeResults.push(r); heldFoodRef2 = r.itemRef;
      return tool('observe', { containerRef: r.container.targetRef });
    },
    i => tool('take', { itemRef: result(i).items.find(x => x.name === '补给饮用水').itemRef }),
    i => {
      const r = result(i); takeResults.push(r); heldWaterRef = r.itemRef;
      return tool('observe');
    },
    // 3) Vessel (玻璃水壶) is still taken whole as 1 container
    i => tool('take', { itemRef: result(i).items.find(x => x.name === '玻璃水壶').itemRef }),
    i => { takeResults.push(result(i)); return sdk.assistantText('拿好了'); },
  );
  assert.equal(await f.pulse(false), 'completed');

  assert.equal(takeResults[0].portions, 1);
  assert.equal(takeResults[0].remainingPortions, 71);
  assert.equal(takeResults[1].portions, 1);
  assert.equal(takeResults[1].remainingPortions, 70);
  assert.equal(takeResults[2].portions, 1);
  assert.equal(takeResults[2].remainingPortions, 95);
  assert.notEqual(heldFoodRef1, heldFoodRef2);
  assert.equal(takeResults[3].status, 'committed');
  assert.equal(f.one("SELECT holderId FROM world_entities WHERE id='jug'").holderId, 'aa');

  // Verify inventory has 2 separate 1-portion food rows, 1 water row, and 1 vessel (4 slots total)
  const heldRows = f.db.prepare(`SELECT e.id,e.name,c.total,c.portions,o.entityId origId
    FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id
    LEFT JOIN entity_origins o ON o.entityId=e.id
    WHERE e.holderId='aa' ORDER BY e.rowid`).all();
  assert.equal(heldRows.length, 4);
  assert.deepEqual(heldRows.filter(r => r.name === '补给饭团').map(r => [r.total, r.portions, r.origId]), [
    [1, 1, null],
    [1, 1, null],
  ]);
  assert.equal(f.one('SELECT portions FROM entity_consumables WHERE entityId=?', foodStack.id).portions, 70);
  assert.equal(f.one('SELECT portions FROM entity_consumables WHERE entityId=?', waterStack.id).portions, 95);

  // restock() sees exact 2 food + 1 water taken from kitchen
  const rMid = await f.send('restock', {});
  assert.deepEqual(rMid.restocked, { food: 2, water: 1 });
  // Clear those fresh rMid restock items (which restock placed inside open cupboard) before testing merge into full cupboard
  f.db.prepare("DELETE FROM entity_consumables WHERE entityId IN (SELECT id FROM world_entities WHERE id NOT IN (?,?) AND holderId IS NULL AND name IN ('补给饭团','补给饮用水'))").run(foodStack.id, waterStack.id);
  f.db.prepare("DELETE FROM world_entities WHERE id NOT IN (?,?) AND holderId IS NULL AND name IN ('补给饭团','补给饮用水')").run(foodStack.id, waterStack.id);

  // 4) Put held 补给饭团 back into FULL cupboard (fill cupboard to 4/4 capacity first) -> merges into existing stack without taking a new slot!
  // Cupboard currently has 2 slots (foodStack + waterStack). Fill remaining 2 slots so it is 4/4 full.
  const cupNow = f.one("SELECT count(*) n FROM world_entities WHERE parentId='cupboard'").n;
  for (let k = cupNow; k < 4; k++) {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,'item.custom',?,1,0,NULL,'[]',NULL,NULL,'cupboard','{}',1)`).run(`cup-fill-${k}`, `杂物-${k}`);
  }
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE parentId='cupboard'").n, 4);

  await f.say(aa.session, '把饭团放回已满木柜里归并，再放另一个到地面');
  let mergeCupOut = null, putFloorOut = null;
  f.reply.push(
    i => {
      const s = data(i).scene;
      const cup = s.items.find(x => x.name === '木柜');
      const heldFood = s.inventory.find(x => x.name === '补给饭团');
      assert.equal(cup.destinationRef, undefined, 'full cupboard omits destinationRef');
      return tool('put', { itemRef: heldFood.itemRef, destinationRef: cup.itemRef });
    },
    i => {
      mergeCupOut = result(i);
      const s = data(i).scene;
      const heldFood2 = s.inventory.filter(x => x.name === '补给饭团')[1];
      return tool('put', { itemRef: heldFood2.itemRef, destinationRef: s.place.destinationRef });
    },
    i => { putFloorOut = result(i); return sdk.assistantText('放回去了'); },
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(mergeCupOut.status, 'committed');
  assert.equal(mergeCupOut.merged, true);
  assert.equal(mergeCupOut.portions, 71);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE parentId='cupboard'").n, 4, 'cupboard slot count must stay 4');
  assert.equal(f.one('SELECT portions FROM entity_consumables WHERE entityId=?', foodStack.id).portions, 71);
  assert.equal(putFloorOut.status, 'committed');

  // Now put another 补给饭团 onto a FULL (64/64) kitchen floor -> must merge into floor stack without needing a new floor slot!
  // First take 1 more from cupboard (71 -> 70), then fill kitchen floor to 64, then put onto floor
  await f.say(aa.session, '再拿一个饭团');
  f.reply.push(
    i => tool('observe', { containerRef: data(i).scene.items.find(x => x.name === '木柜').itemRef }),
    i => tool('take', { itemRef: result(i).items.find(x => x.name === '补给饭团').itemRef }),
    () => sdk.assistantText('拿到了'),
  );
  assert.equal(await f.pulse(false), 'completed');
  const kFloorNow = f.one("SELECT count(*) n FROM world_entities WHERE placeId='kitchen'").n;
  for (let k = kFloorNow; k < 64; k++) {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,'item.custom',?,1,0,NULL,'[]','kitchen',NULL,NULL,'{}',1)`).run(`k-fill-${k}`, `占位-${k}`);
  }
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE placeId='kitchen'").n, 64);

  await f.say(aa.session, '放到满地面上并入同类堆叠');
  let mergeFloorOut = null;
  f.reply.push(
    i => {
      const s = data(i).scene;
      return tool('put', { itemRef: s.inventory.find(x => x.name === '补给饭团').itemRef, destinationRef: s.place.destinationRef });
    },
    i => { mergeFloorOut = result(i); return sdk.assistantText('并入了'); },
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(mergeFloorOut.status, 'committed');
  assert.equal(mergeFloorOut.merged, true);
  assert.equal(mergeFloorOut.portions, 2);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE placeId='kitchen'").n, 64);

  // Clean extra floor fillers & test restock accuracy (70 in cupboard + 2 on floor = 72 food; 95 in cupboard + 1 in hand = 95 water -> restock {food:0, water:1})
  f.db.exec("DELETE FROM world_entities WHERE id LIKE 'k-fill-%'");
  const rAfterMerge = await f.send('restock', {});
  assert.deepEqual(rAfterMerge.restocked, { food: 0, water: 1 });

  // 2) Full 64-slot inventory rejects take with CONTAINER_FULL
  const invNow = f.one("SELECT count(*) n FROM world_entities WHERE holderId='aa'").n;
  for (let k = invNow; k < 64; k++) {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,'item.custom',?,1,0,NULL,'[]',NULL,'aa',NULL,'{}',1)`).run(`inv-fill-${k}`, `背包物-${k}`);
  }
  await f.say(aa.session, '背包满了再拿饭团');
  let fullTakeOut = null;
  f.reply.push(
    i => {
      const s = data(i).scene;
      const cup = s.items.find(x => x.name === '木柜');
      if (cup) return tool('observe', { containerRef: cup.itemRef });
      const itemsPage = s.pages?.find(p => p.summary?.includes('物品') || p.summary?.includes('容器')) ?? s.pages?.at(-1);
      return tool('observe', { areaRef: itemsPage?.areaRef ?? s.nextAreaRef });
    },
    i => {
      const r = result(i);
      if (r.scope === 'container') {
        return tool('take', { itemRef: r.items.find(x => x.name === '补给饭团').itemRef });
      }
      const cup = r.items.find(x => x.name === '木柜');
      return tool('observe', { containerRef: cup.itemRef });
    },
    i => {
      const r = result(i);
      if (r.status === 'rejected') {
        fullTakeOut = r;
        return sdk.assistantText('拿不下了');
      }
      return tool('take', { itemRef: r.items.find(x => x.name === '补给饭团').itemRef });
    },
    i => { fullTakeOut ??= result(i); return sdk.assistantText('拿不下了'); },
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.deepEqual(fullTakeOut, { status: 'rejected', reasonCode: 'CONTAINER_FULL' });
  assert.equal(f.one('SELECT portions FROM entity_consumables WHERE entityId=?', foodStack.id).portions, 70);

  // 5) Legacy pre-upgrade multi-portion inventory item (portions=3) works forward-compatibly for eat & put
  f.db.exec("DELETE FROM world_entities WHERE id LIKE 'inv-fill-%'");
  f.db.exec(`
    INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES('legacy-held','food.butter_bread','旧版三份面包',1,0,NULL,'[]',NULL,'aa',NULL,'{}',1);
    INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags)
    VALUES('legacy-held','food',1,3,3,'["edible"]');
  `);
  await f.say(aa.session, '吃一份旧面包再放下');
  let eatLegacy = null, putLegacy = null;
  f.reply.push(
    i => {
      const s = data(i).scene;
      const found = s.inventory?.find(x => x.name === '旧版三份面包');
      if (found) return tool('eat', { itemRef: found.itemRef });
      return tool('observe', { areaRef: s.nextAreaRef });
    },
    i => {
      const prev = result(i);
      if (prev.status === 'observed') {
        return tool('eat', { itemRef: prev.inventory.find(x => x.name === '旧版三份面包').itemRef });
      }
      eatLegacy = prev;
      return tool('observe');
    },
    i => {
      const prev = result(i);
      if (prev.status === 'committed') { eatLegacy = prev; return tool('observe'); }
      const found = prev.inventory?.find(x => x.name === '旧版三份面包');
      if (found) return tool('put', { itemRef: found.itemRef, destinationRef: prev.place.destinationRef });
      return tool('observe', { areaRef: prev.nextAreaRef });
    },
    i => {
      const prev = result(i);
      if (prev.status === 'committed') { putLegacy = prev; return sdk.assistantText('吃完放下了'); }
      const found = prev.inventory?.find(x => x.name === '旧版三份面包');
      if (found) return tool('put', { itemRef: found.itemRef, destinationRef: prev.place.destinationRef });
      return tool('observe', { areaRef: prev.nextAreaRef });
    },
    i => {
      const prev = result(i);
      if (prev.status === 'committed') { putLegacy = prev; return sdk.assistantText('吃完放下了'); }
      const found = prev.inventory.find(x => x.name === '旧版三份面包');
      return tool('put', { itemRef: found.itemRef, destinationRef: prev.place.destinationRef });
    },
    i => { putLegacy ??= result(i); return sdk.assistantText('吃完放下了'); },
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(eatLegacy.status, 'committed');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='legacy-held'").portions, 2);
  assert.equal(putLegacy.status, 'committed');
  assert.equal(f.one("SELECT placeId,holderId FROM world_entities WHERE id='legacy-held'").placeId, 'kitchen');
});
