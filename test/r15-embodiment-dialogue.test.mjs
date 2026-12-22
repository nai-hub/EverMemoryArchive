import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { openStore } from '../src/store.mjs';
import { createGate, createPenguinPolicy } from '../src/gate.mjs';
import { runtime } from '../src/runtime.mjs';
import { cognition, foldWorkingMemoryCandidates } from '../src/cognition.mjs';
import { delivery } from '../src/delivery.mjs';
import { planning } from '../src/planning.mjs';
import { material, YIELDABLE_ACTIVITIES } from '../src/material.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorld } from '../src/world.mjs';
import { createWorldAgent } from '../src/world-agent.mjs';
import { openCore } from '../src/core.mjs';
import { openTown } from '../src/town.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';
import { sdk, world as seaside, card } from './ab-fixture.mjs';

function createWorldFixture(t, { tick = 10_000 } = {}) {
  const worldInstanceId = 'seaside-town-1';
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-emb-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let ms = tick * 1000;
  let at = tick;
  const store = openStore({ file: join(dir, 'test.sqlite'), projectId: 'demo-r15-emb', worldInstanceId, clock: () => ms });
  t.after(() => store.close());
  const people = runtime(store);
  createGate(store);
  const scopeOf = () => ({ sessionId: null, bindingVersion: null });
  const shared = { ...store, clock: () => at, person: people.person, scopeOf };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  const publish = (e, views) => { events.publish(e, views); return true; };
  const body = material({ ...shared, publish, bodyRule: 2 });
  const plans = planning({ ...shared, publish, rootAvailable: () => true });
  const social = createSocial({ ...shared, body, publish });
  const worldAgent = createWorldAgent({ ...shared, body, publish, enabled: false });
  const world = createWorld({
    ...shared, body, plans, memory, social, worldAgent, pageSize: 16,
    authorize: c => c.subjectKind === 'world_agent' || !!people.person(c.personaId)?.enabled,
    publish,
  });

  store.tx(() => {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS world_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tick INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO world_clock VALUES(1, ${at});
    `);
  });

  world.seed({ ...seaside, actors: [] });
  people.register({ personaId: 'pa', profile: '小七', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  people.register({ personaId: 'pb', profile: '小鱼', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  store.tx(() => {
    store.db.prepare("INSERT INTO world_actors(id,place,revision) VALUES('pa','study',1),('pb','study',1)").run();
    body.seed({ actors: [{ personaId: 'pa' }, { personaId: 'pb' }] });
    social.seed({ actors: [{ personaId: 'pa' }, { personaId: 'pb' }] });
  });

  let seq = 0;
  const makeCtx = (personaId = 'pa', turnIdOverride = null) => {
    const p = people.person(personaId);
    const n = ++seq;
    return Object.freeze({
      worldInstanceId,
      subjectKind: 'persona',
      subjectId: personaId,
      personaId,
      turnId: turnIdOverride ?? `turn-${personaId}-${n}`,
      rootEventId: `root-${personaId}-${n}`,
      runtimeGeneration: p.runtimeGeneration,
      permissionVersion: p.permissionVersion,
      leaseId: `lease-${personaId}-${n}`,
      attemptId: `att-${n}`,
      expiresAt: ms + 60_000,
      lifeV2: true,
      lifeV3: true,
      chatV4: true,
      bionicMemory: true,
      ecologyV6: true,
      culinaryV7: true,
      perceptionV8: true,
    });
  };

  return {
    dir,
    store,
    db: store.db,
    tx: store.tx,
    people,
    body,
    world,
    social,
    events,
    makeCtx,
    get tick() { return at; },
    setTick(next) { at = next; ms = next * 1000; },
    act(c, name, args) {
      return world.dispatch(c, { callId: randomUUID(), name, args });
    },
  };
}

test('R15-01 · serial put with refreshed destinationRef, STALE_REF hint, P03 zero-hint boundary, ALREADY_IN_ACTIVITY/ALREADY_FINISHED hints, and failure folding', async t => {
  const f = createWorldFixture(t);
  f.tx(() => {
    for (let i = 1; i <= 3; i++) {
      const bid = `held-book-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'book.custom',?,1,0,NULL,'[]',NULL,'pa',NULL,'{}',1)`).run(bid, `新书-${i}`);
      f.db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,1,1,1)').run(bid);
      f.db.prepare("INSERT INTO mat_pages VALUES(?,1,1,'唯一一页','p1')").run(bid);
    }
    // Also place cupboard in study (opened=1) with an item inside, plus a private pb box (opened=0)
    f.db.prepare("UPDATE world_entities SET placeId='study' WHERE id='cupboard'").run();
    f.db.prepare('UPDATE entity_containers SET opened=1 WHERE entityId=?').run('cupboard');
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('pb-closed','object.storage','小鱼锁柜',1,1,'pb','[]','study',NULL,NULL,'{}',1)`).run();
    f.db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(\'pb-closed\',4,0,0,NULL)').run();
    f.db.prepare("INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES('pb-closed','env:pb-closed',1,1000,'d',0)").run();
  });

  // 1) Same-turn serial put using refreshed destinationRef + STALE_REF when reusing old destinationRef
  const c1 = f.makeCtx('pa', 'turn-serial-1');
  const s0 = f.act(c1, 'observe', {}).visible;
  const oldShelfDest = s0.facilities.find(x => x.name === '公共书架').destinationRef;
  const b1 = s0.inventory.find(x => x.name === '新书-1').itemRef;
  const b2 = s0.inventory.find(x => x.name === '新书-2').itemRef;
  const b3 = s0.inventory.find(x => x.name === '新书-3').itemRef;

  const p1 = f.act(c1, 'put', { itemRef: b1, destinationRef: oldShelfDest }).visible;
  assert.equal(p1.status, 'committed');
  assert.ok(p1.destinationRef);
  assert.notEqual(p1.destinationRef, oldShelfDest);

  // Reusing oldShelfDest returns NOT_AVAILABLE with STALE_REF reasonHint
  const stalePut = f.act(c1, 'put', { itemRef: b2, destinationRef: oldShelfDest }).visible;
  assert.equal(stalePut.status, 'rejected');
  assert.equal(stalePut.reasonCode, 'NOT_AVAILABLE');
  assert.match(stalePut.reasonHint, /^STALE_REF:/);

  // Using refreshed p1.destinationRef succeeds!
  const p2 = f.act(c1, 'put', { itemRef: b2, destinationRef: p1.destinationRef }).visible;
  assert.equal(p2.status, 'committed');
  const p3 = f.act(c1, 'put', { itemRef: b3, destinationRef: p2.destinationRef }).visible;
  assert.equal(p3.status, 'committed');
  assert.equal(p3.container.occupied, 3);

  // P03 boundary: even after prior mutation in same turn, closed/other-owned/nonexistent/dark targets NEVER emit reasonHint
  const closedRef = s0.items.find(x => x.name === '小鱼锁柜').itemRef;
  const rejClosed = f.act(c1, 'observe', { containerRef: closedRef }).visible;
  assert.deepEqual(rejClosed, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  const rejBogus = f.act(c1, 'take', { itemRef: 'nonexistent-ref-123' }).visible;
  assert.deepEqual(rejBogus, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

  // Close cupboard -> old blue cup inside closed cupboard must NOT emit STALE_REF
  const cupInside = s0.items.find(x => x.name === '蓝杯').itemRef;
  const cupboardRef = s0.items.find(x => x.name === '木柜').itemRef;
  assert.equal(f.act(c1, 'close', { targetRef: cupboardRef }).visible.status, 'committed');
  const rejInClosed = f.act(c1, 'take', { itemRef: cupInside }).visible;
  assert.deepEqual(rejInClosed, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

  // Darkness -> old book ref must NOT emit STALE_REF or ALREADY_FINISHED
  const poolBookRef = s0.items.find(x => x.name === '《潮池手记》').itemRef;
  f.body.light('study', false, 'dark-r15-01');
  const rejDark = f.act(c1, 'read', { itemRef: poolBookRef }).visible;
  assert.deepEqual(rejDark, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  f.body.light('study', true, 'lit-r15-01');

  // 2) ALREADY_IN_ACTIVITY & ALREADY_FINISHED reasonHint
  const c2 = f.makeCtx('pa');
  const s2 = f.act(c2, 'observe', {}).visible;
  const tideRef = s2.items.find(x => x.name === '《潮池手记》').itemRef;
  const readStart = f.act(c2, 'read', { itemRef: tideRef }).visible;
  assert.equal(readStart.status, 'accepted');

  // Active read blocks rest / focus / sleep with reasonHint
  const blockedRest = f.act(c2, 'rest', { duration: 60 }).visible;
  assert.equal(blockedRest.status, 'rejected');
  assert.equal(blockedRest.reasonCode, 'NOT_AVAILABLE');
  assert.equal(blockedRest.reasonHint, '当前正在进行「阅读」，请先暂停或结束该活动。');

  const blockedSleep = f.act(c2, 'sleep', { duration: 60 }).visible;
  assert.equal(blockedSleep.status, 'rejected');
  assert.equal(blockedSleep.reasonCode, 'ACTIVITY_CONFLICT');
  assert.equal(blockedSleep.reasonHint, '当前正在进行「阅读」，请先暂停或结束该活动。');

  // Finish reading all 5 pages of 《潮池手记》
  for (let page = 1; page <= 5; page++) {
    if (page === 4) {
      const cRes = f.makeCtx('pa'); f.act(cRes, 'controlActivity', { activityRef: f.body.snapshot(cRes).activity.activityRef, operation: 'resume' });
    }
    f.setTick(f.tick + 60);
    f.body.advance(f.tick);
  }
  const c3 = f.makeCtx('pa');
  const tideDoneRef = f.act(c3, 'observe', {}).visible.items.find(x => x.name === '《潮池手记》').itemRef;
  const rejFinished = f.act(c3, 'read', { itemRef: tideDoneRef }).visible;
  assert.equal(rejFinished.status, 'rejected');
  assert.equal(rejFinished.reasonCode, 'NOT_AVAILABLE');
  assert.equal(rejFinished.reasonHint, '本书共 5 页已全部读完，无需继续阅读。');

  // Dark room must NOT leak ALREADY_FINISHED
  f.body.light('study', false, 'dark-fin');
  assert.deepEqual(f.act(c3, 'read', { itemRef: tideDoneRef }).visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  f.body.light('study', true, 'lit-fin');

  // 3) openCore session folds >= 2 consecutive failures + foldWorkingMemoryCandidates
  const coreDir = mkdtempSync(join(tmpdir(), 'ema-r15-fold-'));
  t.after(() => rmSync(coreDir, { recursive: true, force: true }));
  let cms = 1_700_005_000_000;
  const cStore = openStore({ file: join(coreDir, 'fold.sqlite'), projectId: 'p-fold', worldInstanceId: 'seaside-town-1', clock: () => cms });
  t.after(() => cStore.close());
  const cCore = openCore({
    store: cStore,
    projectId: 'p-fold',
    worldInstanceId: 'seaside-town-1',
    clock: () => cms,
    policy: createPenguinPolicy({ toolCalls: 8, turnAttempts: 10, rootAttempts: 14, perRound: 1, rootTasks: 5, rootDepth: 3, rootFanout: 2, rootMs: 600_000, worldAgentToolCalls: 2, maxRetries: 0, publicOffers: 2 }),
    bodyRule: 2,
  });
  cCore.advance(Math.floor(cms / 1000));
  cCore.register({ personaId: 'pa', profile: '小七', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  cCore.seed({ ...seaside, actors: [{ personaId: 'pa', placeId: 'study' }] });
  cStore.tx(() => {
    for (let i = 1; i <= 4; i++) {
      const bid = `fold-b-${i}`;
      cStore.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'book.custom',?,1,0,NULL,'[]',NULL,'pa',NULL,'{}',1)`).run(bid, `书-${i}`);
      cStore.db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,1,1,1)').run(bid);
      cStore.db.prepare("INSERT INTO mat_pages VALUES(?,1,1,'内容','h')").run(bid);
    }
  });
  const wake = cCore.signal({ personaId: 'pa', sourceId: 'w-fold', contentRef: 'initiative', deadline: cms + 60_000 });
  cCore.confirm(cCore.consume(wake));
  let step = 0;
  let staleShelfDest = null;
  let heldBooks = [];
  let wireOn4th = null;
  await cCore.run('pa', {
    sdk,
    resolve: () => ({ text: '放书', background: true, thinking: 'low', isChatV4: true, bionicMemory: true }),
    async generate({ wire, permit }) {
      permit(Buffer.byteLength(wire));
      step++;
      const parsed = JSON.parse(wire);
      if (step === 1) {
        const snap = JSON.parse(parsed.systemPrompt.split('\n').at(-1));
        staleShelfDest = snap.scene.facilities.find(x => x.name === '公共书架').destinationRef;
        heldBooks = snap.scene.inventory.map(x => x.itemRef);
        // First put succeeds and increments shelf revision
        return { value: [sdk.toolCall({ name: 'put', toolCallId: 'p1', arguments: JSON.stringify({ itemRef: heldBooks[0], destinationRef: staleShelfDest }) })], inputUnits: 80, outputUnits: 20 };
      }
      if (step <= 4) {
        // Steps 2, 3, 4 repeatedly fail with staleShelfDest -> 3 consecutive identical STALE_REF failures
        return { value: [sdk.toolCall({ name: 'put', toolCallId: `p${step}`, arguments: JSON.stringify({ itemRef: heldBooks[step - 1], destinationRef: staleShelfDest }) })], inputUnits: 80, outputUnits: 20 };
      }
      wireOn4th = parsed;
      return { value: [sdk.assistantText('原来需要用新引用。')], inputUnits: 80, outputUnits: 20 };
    },
  });
  assert.ok(wireOn4th);
  const toolOutputs = wireOn4th.messages.filter(m => m.payload?.type === 'tool_call_output').map(m => JSON.parse(m.payload.output));
  assert.equal(toolOutputs[1].folded, true);
  assert.equal(toolOutputs[2].folded, true);
  assert.match(toolOutputs[2].summary, /先前已连续尝试 put 公共书架 被拒 2 次\(STALE_REF\)/);
  assert.match(toolOutputs[3].reasonHint, /^STALE_REF:/);
});

test('R15-02 · YIELDABLE_ACTIVITIES (focus/rest) yield smoothly to read/sleep, allow concurrent eat/drink during focus, and never preempt sleep or joint', t => {
  assert.equal(YIELDABLE_ACTIVITIES.has('focus'), true);
  assert.equal(YIELDABLE_ACTIVITIES.has('rest'), true);
  assert.equal(YIELDABLE_ACTIVITIES.has('sleep'), false);
  assert.equal(YIELDABLE_ACTIVITIES.has('joint'), false);

  const f = createWorldFixture(t);

  // 1) Active focus + concurrent eat & drink (both food item & vessel)
  const c1 = f.makeCtx('pa');
  const s1 = f.act(c1, 'observe', {}).visible;
  const desk = s1.facilities.find(x => x.name === '临窗书桌');
  const bread = s1.items.find(x => x.name === '奶油面包');
  const water = s1.items.find(x => x.name === '一壶凉水');
  const book = s1.items.find(x => x.name === '《潮池手记》');

  const f1 = f.act(c1, 'focus', { targetRef: desk.facilityRef, duration: 200 }).visible;
  assert.equal(f1.status, 'accepted');

  // Advance 50s, then eat & drink concurrently while focusing!
  f.setTick(f.tick + 50);
  const c1b = f.makeCtx('pa');
  const s1b = f.act(c1b, 'observe', {}).visible;
  const ate = f.act(c1b, 'eat', { itemRef: s1b.items.find(x => x.name === '奶油面包').itemRef }).visible;
  assert.equal(ate.status, 'committed');
  const drank = f.act(c1b, 'drink', { itemRef: s1b.items.find(x => x.name === '一壶凉水').itemRef }).visible;
  assert.equal(drank.status, 'committed');
  // Focus is STILL active
  assert.equal(f.body.snapshot(c1b).activity.action, 'focus');
  assert.equal(f.body.snapshot(c1b).activity.status, 'active');

  // Now yield active focus -> read in same transaction!
  f.setTick(f.tick + 30);
  const c2 = f.makeCtx('pa');
  const s2b = f.act(c2, 'observe', {}).visible;
  const readStart = f.act(c2, 'read', { itemRef: s2b.items.find(x => x.name === '《潮池手记》').itemRef }).visible;
  assert.equal(readStart.status, 'accepted');
  assert.equal(readStart.yieldedPrevious, 'focus');
  const pausedFocus = f.db.prepare("SELECT status, reasonCode, progress FROM mat_activities WHERE personaId='pa' AND action='focus'").get();
  assert.equal(pausedFocus.status, 'paused');
  assert.equal(pausedFocus.reasonCode, 'YIELDED');
  assert.equal(pausedFocus.progress, 80);

  // Cancel read so we can test rest -> sleep yield
  const readAct = f.body.snapshot(c2).activity;
  assert.equal(f.act(c2, 'controlActivity', { activityRef: readAct.activityRef, operation: 'cancel' }).visible.status, 'committed');

  // 2) Active rest -> sleep yield
  const c3 = f.makeCtx('pa');
  const r1 = f.act(c3, 'rest', { duration: 120 }).visible;
  assert.equal(r1.status, 'accepted');
  f.setTick(f.tick + 40);
  const c4 = f.makeCtx('pa');
  const sl1 = f.act(c4, 'sleep', { duration: 300 }).visible;
  assert.equal(sl1.status, 'accepted');
  assert.equal(sl1.yieldedPrevious, 'rest');
  const pausedRest = f.db.prepare("SELECT status, reasonCode, progress FROM mat_activities WHERE personaId='pa' AND action='rest'").get();
  assert.equal(pausedRest.status, 'paused');
  assert.equal(pausedRest.reasonCode, 'YIELDED');
  assert.equal(pausedRest.progress, 40);

  // 3) Active sleep MUST NOT be preempted by focus/rest/read
  const c5 = f.makeCtx('pa');
  const rejDuringSleep = f.act(c5, 'rest', { duration: 60 }).visible;
  assert.equal(rejDuringSleep.status, 'rejected');
  assert.equal(rejDuringSleep.reasonCode, 'NOT_AVAILABLE');
  assert.equal(rejDuringSleep.reasonHint, '当前正在进行「睡眠」，请先暂停或结束该活动。');
  assert.equal(f.body.snapshot(c5).activity.action, 'sleep');
  assert.equal(f.body.snapshot(c5).activity.status, 'active');

  // Cancel pa's sleep, then test joint activity is NEVER preempted
  assert.equal(f.act(c5, 'controlActivity', { activityRef: f.body.snapshot(c5).activity.activityRef, operation: 'cancel' }).visible.status, 'committed');
  const c6 = f.makeCtx('pa');
  const cB = f.makeCtx('pb');
  const s6 = f.act(c6, 'observe', {}).visible;
  const peerB = s6.actors.find(a => a.name === '小鱼');
  const desk6 = s6.facilities.find(x => x.name === '临窗书桌');
  const invStart = f.tick + 10;
  const inv = f.act(c6, 'invite', {
    targetRef: peerB.actorRef,
    goalRef: s6.place.destinationRef,
    timeWindow: { startAt: invStart, endAt: invStart + 300, timeZone: 'UTC' },
    text: '一起看书',
  }).visible;
  assert.equal(inv.status, 'committed');
  f.events.drain();
  const sB = f.act(cB, 'observe', {}).visible;
  assert.equal(f.act(cB, 'respond', { invitationRef: sB.invitations[0].invitationRef, decision: 'accept' }).visible.status, 'committed');
  f.events.drain();
  f.setTick(invStart);
  const c7 = f.makeCtx('pa');
  const invAcc = f.act(c7, 'observe', {}).visible.invitations[0].invitationRef;
  assert.equal(f.act(c7, 'startJoint', { invitationRef: invAcc }).visible.status, 'accepted');
  assert.equal(f.social.participating('pa'), true);
  // Trying to start read/sleep/rest/focus during joint activity is strictly rejected!
  assert.equal(f.act(c7, 'rest', { duration: 60 }).visible.status, 'rejected');
  assert.equal(f.act(c7, 'sleep', { duration: 60 }).visible.status, 'rejected');
  assert.equal(f.social.participating('pa'), true);
  assert.equal(f.act(c7, 'leaveJoint', { activityRef: f.act(c7, 'observe', {}).visible.jointActivities[0].activityRef }).visible.status, 'committed');

  // 4) Concurrent focus + eat + advance to completion works without INVALID_BODY_BOUNDARY
  const c8 = f.makeCtx('pa');
  const desk8 = f.act(c8, 'observe', {}).visible.facilities.find(x => x.name === '临窗书桌');
  assert.equal(f.act(c8, 'focus', { targetRef: desk8.facilityRef, duration: 100 }).visible.status, 'accepted');
  f.events.drain();
  f.setTick(f.tick + 40);
  const c8b = f.makeCtx('pa');
  const water8 = f.act(c8b, 'observe', {}).visible.items.find(x => x.name === '一壶凉水');
  assert.equal(f.act(c8b, 'drink', { itemRef: water8.itemRef }).visible.status, 'committed');
  f.setTick(f.tick + 60);
  assert.equal(f.body.advance(f.tick), 1);
  assert.equal(f.body.snapshot(f.makeCtx('pa')).activity.status, 'completed');
});

test('R15-02b · focus pendingEnd boundary: concurrent eat/drink/canDrink allowed before due, blocked when at >= due, and advance/YIELDED settle without INVALID_BODY_BOUNDARY or NEEDS_ATTENTION', t => {
  const f = createWorldFixture(t);
  f.tx(() => {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('drink-cup','drink.herbal','温热花茶',1,0,NULL,'[]','study',NULL,NULL,'{}',1)`).run();
    f.db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags)
      VALUES('drink-cup','water',1,6,6,'["water"]')`).run();
  });

  const needsAttentionCount = () => f.db.prepare("SELECT COUNT(*) AS n FROM mat_activities WHERE status='NEEDS_ATTENTION'").get().n;
  const bodyAt = () => f.db.prepare("SELECT at FROM mat_bodies WHERE personaId='pa'").get().at;

  // 1) Before due (at < due): concurrent eat / drink / canDrink succeed, then advance() completes cleanly
  const c1 = f.makeCtx('pa');
  const s1 = f.act(c1, 'observe', {}).visible;
  const desk1 = s1.facilities.find(x => x.name === '临窗书桌');
  const t1 = f.tick;
  assert.equal(f.act(c1, 'focus', { targetRef: desk1.facilityRef, duration: 100 }).visible.status, 'accepted');
  f.events.drain();

  f.setTick(t1 + 40); // at < due (t1 + 100)
  const c1b = f.makeCtx('pa');
  assert.equal(f.body.canDrink(c1b), true);
  const s1b = f.act(c1b, 'observe', {}).visible;
  assert.equal(f.act(c1b, 'eat', { itemRef: s1b.items.find(x => x.name === '奶油面包').itemRef }).visible.status, 'committed');
  assert.equal(f.act(c1b, 'drink', { itemRef: s1b.items.find(x => x.name === '一壶凉水').itemRef }).visible.status, 'committed');
  assert.equal(f.act(c1b, 'drink', { itemRef: s1b.items.find(x => x.name === '温热花茶').itemRef }).visible.status, 'committed');
  assert.equal(bodyAt(), t1 + 40);

  f.setTick(t1 + 100);
  assert.equal(f.body.advance(f.tick), 1);
  assert.equal(f.body.snapshot(f.makeCtx('pa')).activity.status, 'completed');
  assert.equal(bodyAt(), t1 + 100);
  assert.equal(needsAttentionCount(), 0);

  // 2) Before due (at < due): concurrent eat / drink succeed, then read yields focus (YIELDED) cleanly
  const c2 = f.makeCtx('pa');
  const s2 = f.act(c2, 'observe', {}).visible;
  const desk2 = s2.facilities.find(x => x.name === '临窗书桌');
  const t2 = f.tick;
  assert.equal(f.act(c2, 'focus', { targetRef: desk2.facilityRef, duration: 100 }).visible.status, 'accepted');
  f.events.drain();

  f.setTick(t2 + 30);
  const c2b = f.makeCtx('pa');
  assert.equal(f.body.canDrink(c2b), true);
  const s2b = f.act(c2b, 'observe', {}).visible;
  assert.equal(f.act(c2b, 'eat', { itemRef: s2b.items.find(x => x.name === '奶油面包').itemRef }).visible.status, 'committed');
  assert.equal(f.act(c2b, 'drink', { itemRef: s2b.items.find(x => x.name === '一壶凉水').itemRef }).visible.status, 'committed');

  f.setTick(t2 + 50);
  const c2y = f.makeCtx('pa');
  const s2y = f.act(c2y, 'observe', {}).visible;
  const readYield = f.act(c2y, 'read', { itemRef: s2y.items.find(x => x.name === '《潮池手记》').itemRef }).visible;
  assert.equal(readYield.status, 'accepted');
  assert.equal(readYield.yieldedPrevious, 'focus');
  const yieldedRow = f.db.prepare("SELECT status, reasonCode, progress FROM mat_activities WHERE personaId='pa' AND action='focus' ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(yieldedRow.status, 'paused');
  assert.equal(yieldedRow.reasonCode, 'YIELDED');
  assert.equal(yieldedRow.progress, 50);
  assert.equal(bodyAt(), t2 + 50);
  assert.equal(f.act(c2y, 'controlActivity', { activityRef: f.body.snapshot(c2y).activity.activityRef, operation: 'cancel' }).visible.status, 'committed');
  assert.equal(needsAttentionCount(), 0);

  // 3) Past due (at > due) before advance(): eat / drink / canDrink are rejected, and subsequent advance() settles without INVALID_BODY_BOUNDARY or NEEDS_ATTENTION
  const c3 = f.makeCtx('pa');
  const s3 = f.act(c3, 'observe', {}).visible;
  const desk3 = s3.facilities.find(x => x.name === '临窗书桌');
  const t3 = f.tick;
  assert.equal(f.act(c3, 'focus', { targetRef: desk3.facilityRef, duration: 100 }).visible.status, 'accepted');
  f.events.drain();

  f.setTick(t3 + 150); // at > due (t3 + 100), not yet settled
  const c3late = f.makeCtx('pa');
  assert.equal(f.body.canDrink(c3late), false);
  const s3late = f.act(c3late, 'observe', {}).visible;
  assert.equal(f.act(c3late, 'eat', { itemRef: s3late.items.find(x => x.name === '奶油面包').itemRef }).visible.status, 'rejected');
  assert.equal(f.act(c3late, 'drink', { itemRef: s3late.items.find(x => x.name === '一壶凉水').itemRef }).visible.status, 'rejected');
  assert.equal(f.act(c3late, 'drink', { itemRef: s3late.items.find(x => x.name === '温热花茶').itemRef }).visible.status, 'rejected');
  assert.equal(f.body.snapshot(c3late).activity.status, 'active');
  assert.equal(bodyAt(), t3);

  assert.doesNotThrow(() => {
    assert.equal(f.body.advance(f.tick), 1);
  });
  assert.equal(f.body.snapshot(f.makeCtx('pa')).activity.status, 'completed');
  assert.equal(bodyAt(), t3 + 100);
  assert.equal(needsAttentionCount(), 0);

  // 4) Exact due (at === due) and past due (at > due) before settle: eat / drink / canDrink blocked, and read yield (YIELDED) settles cleanly without INVALID_BODY_BOUNDARY or NEEDS_ATTENTION
  const c4 = f.makeCtx('pa');
  const s4 = f.act(c4, 'observe', {}).visible;
  const desk4 = s4.facilities.find(x => x.name === '临窗书桌');
  const t4 = f.tick;
  assert.equal(f.act(c4, 'focus', { targetRef: desk4.facilityRef, duration: 100 }).visible.status, 'accepted');
  f.events.drain();

  f.setTick(t4 + 100); // at === due
  const c4due = f.makeCtx('pa');
  assert.equal(f.body.canDrink(c4due), false);
  const s4due = f.act(c4due, 'observe', {}).visible;
  assert.equal(f.act(c4due, 'eat', { itemRef: s4due.items.find(x => x.name === '奶油面包').itemRef }).visible.status, 'rejected');
  assert.equal(f.act(c4due, 'drink', { itemRef: s4due.items.find(x => x.name === '一壶凉水').itemRef }).visible.status, 'rejected');
  assert.equal(f.act(c4due, 'drink', { itemRef: s4due.items.find(x => x.name === '温热花茶').itemRef }).visible.status, 'rejected');

  f.setTick(t4 + 130); // at > due
  const c4y = f.makeCtx('pa');
  const s4y = f.act(c4y, 'observe', {}).visible;
  let readLateYield;
  assert.doesNotThrow(() => {
    readLateYield = f.act(c4y, 'read', { itemRef: s4y.items.find(x => x.name === '《潮池手记》').itemRef }).visible;
  });
  assert.equal(readLateYield.status, 'accepted');
  assert.equal(readLateYield.yieldedPrevious, 'focus');
  const lateYieldedRow = f.db.prepare("SELECT status, reasonCode, progress FROM mat_activities WHERE personaId='pa' AND action='focus' ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(lateYieldedRow.status, 'paused');
  assert.equal(lateYieldedRow.reasonCode, 'YIELDED');
  assert.equal(lateYieldedRow.progress, 100);
  assert.equal(bodyAt(), t4 + 100);
  assert.equal(needsAttentionCount(), 0);
});

test('R15-09 · openTown E2E dialogue reply protection: lightweight activity preserves focusWindow, finalOnly sends via sendChat or fallback, draft recovery, and sleep/R11/decline negative cases', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-dlg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let ms = Date.UTC(2026, 5, 1, 12, 0, 0);
  const queue = [];

  const town = openTown({
    file: join(dir, 'town.sqlite'),
    projectId: 'p-r15-dlg',
    worldInstanceId: 'seaside-town-1',
    card,
    world: seaside,
    sdk,
    automatic: false,
    clock: () => ms,
    authorized: () => true,
    bodyRule: 2,
    catalogVersion: perceptionCatalogVersion,
    callLimits: { toolCalls: 3, turnAttempts: 5, rootAttempts: 10, perRound: 1, rootTasks: 5, rootDepth: 3, rootFanout: 2, rootMs: 600_000, worldAgentToolCalls: 2, maxRetries: 0, publicOffers: 2 },
    async generate({ wire, permit }) {
      permit(Buffer.byteLength(wire));
      const fn = queue.shift();
      assert.ok(fn, 'Unexpected generate call with empty queue');
      return fn(JSON.parse(wire));
    },
  });
  t.after(() => town.close());

  const st0 = await town.handle({ method: 'GET', path: '/town/state' });
  const created = await town.handle({
    method: 'POST', path: '/town/create', headers: { 'content-type': 'application/json' },
    body: { requestId: randomUUID(), version: st0.body.version, id: 'sea', name: '小海', address: '朋友', profile: '喜欢看海和吃点心', training: '', avatar: '' },
  });
  assert.equal(created.status, 200);
  const dmRoom = created.body.people[0].session;
  const sendUser = async (room, text, mention = null) => {
    const ver = (await town.handle({ method: 'GET', path: '/town/state' })).body.version;
    const res = await town.handle({
      method: 'POST', path: '/town/message', headers: { 'content-type': 'application/json' },
      body: { requestId: randomUUID(), version: ver, room, text, mention },
    });
    assert.equal(res.status, 200);
  };
  const dmMessages = async () => {
    const st = await town.handle({ method: 'GET', path: '/town/state' });
    return st.body.messages.filter(m => m.room === dmRoom);
  };

  // Case 1: Establish focus window via readChat + sendChat, then in next turn do focus + eat + prose reply -> NOT swallowed!
  await sendUser(dmRoom, '你好呀，在书房吗？');
  queue.push(
    () => ({ value: [sdk.toolCall({ name: 'readChat', toolCallId: 'rc1', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.toolCall({ name: 'sendChat', toolCallId: 'sc1', arguments: JSON.stringify({ room: dmRoom, text: '在书房呢，刚打开聊天窗口。' }) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.assistantText('')], inputUnits: 20, outputUnits: 5 }),
  );
  ms += 5_000;
  assert.equal(await town.pulse(false), 'completed');

  ms += 5_000;
  await sendUser(dmRoom, '那你一边休息吃点面包，一边跟我说说今天的书吧');
  queue.push(
    wire => {
      const snap = JSON.parse(wire.systemPrompt.split('\n').at(-1));
      const bread = snap.scene.items.find(x => x.name === '奶油面包');
      const desk = snap.scene.facilities.find(x => x.name === '临窗书桌');
      return {
        value: [sdk.toolCall({ name: 'focus', toolCallId: 'fc1', arguments: JSON.stringify({ targetRef: desk.facilityRef, duration: 120 }) })],
        inputUnits: 80, outputUnits: 20,
      };
    },
    wire => {
      const snap = JSON.parse(wire.systemPrompt.split('\n').at(-1));
      const bread = snap.scene.items.find(x => x.name === '奶油面包');
      return {
        value: [sdk.toolCall({ name: 'eat', toolCallId: 'et1', arguments: JSON.stringify({ itemRef: bread.itemRef }) })],
        inputUnits: 80, outputUnits: 20,
      };
    },
    () => ({ value: [sdk.assistantText('我刚在书桌旁坐下吃了一口奶油面包，这就接着跟你说《潮池手记》！')], inputUnits: 60, outputUnits: 25 }),
  );
  assert.equal(await town.pulse(false), 'completed');
  assert.equal((await dmMessages()).at(-1).text, '我刚在书桌旁坐下吃了一口奶油面包，这就接着跟你说《潮池手记》！');

  // Case 2: Clear focus window (advance > 120s), exhaust toolCalls=3 (readChat + observe + rest), enter finalOnly commOnly -> sendChat delivers reply!
  ms += 130_000;
  await sendUser(dmRoom, '如果把行动次数全用光了还能回复我吗？');
  queue.push(
    () => ({ value: [sdk.toolCall({ name: 'readChat', toolCallId: 'rc2', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.toolCall({ name: 'observe', toolCallId: 'ob2', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    // Draft prose right before 3rd tool_call -> tests draft clearing notice too!
    () => ({ value: [
      sdk.assistantText('未发出的草稿前缀'),
      sdk.toolCall({ name: 'rest', toolCallId: 'rs2', arguments: JSON.stringify({ duration: 60 }) }),
    ], inputUnits: 50, outputUnits: 20 }),
    wire => {
      // On 4th round (calls === 0), commOnly keeps [sendChat, declineReply] and turnNotice includes draft reminder
      const toolNames = wire.tools.map(t => t.name).sort();
      assert.deepEqual(toolNames, ['declineReply', 'sendChat']);
      assert.match(wire.systemPrompt, /回复草稿/);
      return {
        value: [sdk.toolCall({ name: 'sendChat', toolCallId: 'sc2', arguments: JSON.stringify({ room: dmRoom, text: '行动次数用光了我也保留了回复能力，收到你的话啦！' }) })],
        inputUnits: 50, outputUnits: 20,
      };
    },
    () => ({ value: [sdk.assistantText('')], inputUnits: 20, outputUnits: 5 }),
  );
  assert.equal(await town.pulse(false), 'completed');
  assert.equal((await dmMessages()).at(-1).text, '行动次数用光了我也保留了回复能力，收到你的话啦！');

  // Case 3: Negative case - declineReply during commOnly stays silent and sends nothing
  ms += 130_000;
  await sendUser(dmRoom, '这次不用回也可以');
  const countBeforeDecline = (await dmMessages()).length;
  queue.push(
    () => ({ value: [sdk.toolCall({ name: 'readChat', toolCallId: 'rc3', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.toolCall({ name: 'observe', toolCallId: 'ob3', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.toolCall({ name: 'observe', toolCallId: 'ob4', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.toolCall({ name: 'declineReply', toolCallId: 'dec3', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
  );
  assert.equal(await town.pulse(false), 'silent');
  assert.equal((await dmMessages()).length, countBeforeDecline);

  // Case 4: Negative case - unmentioned public chat message triggers ZERO model calls (R11)
  ms += 5_000;
  await sendUser('public', '大家晚上好（不艾特任何人）', null);
  assert.equal(await town.pulse(false), undefined);
  assert.equal(queue.length, 0);

  // Case 5: Negative case - active sleep blocks reply & suppresses focusWindow (isHardBusy)
  ms += 5_000;
  await sendUser(dmRoom, '我要去睡觉了');
  queue.push(
    () => ({ value: [sdk.toolCall({ name: 'readChat', toolCallId: 'rc4', arguments: JSON.stringify({}) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.toolCall({ name: 'sleep', toolCallId: 'sl4', arguments: JSON.stringify({ duration: 600 }) })], inputUnits: 50, outputUnits: 15 }),
    () => ({ value: [sdk.assistantText('我睡着了这句话不应在睡眠态被发出去')], inputUnits: 40, outputUnits: 15 }),
  );
  await town.pulse(false);
  assert.equal((await dmMessages()).length, countBeforeDecline + 1); // only user's message added, prose swallowed as silent

  // Private messages never leaked into public room
  const pubMsgs = (await town.handle({ method: 'GET', path: '/town/state' })).body.messages.filter(m => m.room === 'public');
  assert.equal(JSON.stringify(pubMsgs).includes('奶油面包'), false);
});
