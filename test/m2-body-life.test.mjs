import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { cognition, personalIntentions } from '../src/cognition.mjs';
import { planning } from '../src/planning.mjs';
import { material, bodyRules, upgradeBodyRule } from '../src/material.mjs';
import { createWorld } from '../src/world.mjs';
import { previewM2M3Upgrade, applyM2M3Upgrade } from '../src/town-upgrade.mjs';
import {
  toolCatalogVersion, lifeCatalogVersion, sceneCatalogVersion,
  townTools, sceneTownTools, toolCatalogDigest, catalogSnapshot, validToolSet, configuredToolPolicy,
} from '../src/tool-catalog.mjs';
import { toolDefinition, lifeV2Definition, lifeV3Definition, validV3 } from '../src/life-tools.mjs';
import { setup, tool, data, result, world as seaside } from './ab-fixture.mjs';

const worldInstanceId = 'wi-m2-test';

function kernelFixture(t, { bodyRule = 2, tick = 1000, rootDeadline = 600_000, catalogVersion = sceneCatalogVersion, tools = sceneTownTools } = {}) {
  const store = openStore({ file: ':memory:', projectId: 'proj-m2', worldInstanceId, clock: () => state.host });
  t.after(() => store.close());
  const state = { host: 1000, tick, seq: 0 };
  const clock = () => state.tick;
  const people = runtime({ ...store, projectId: 'proj-m2', worldInstanceId, validReminder: () => true });
  const shared = { ...store, clock, person: people.person, scopeOf: people.scopeOf };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  const publish = event => { events.publish(event); return true; };
  const plans = planning({ ...shared, publish, rootAvailable: () => true });
  const body = material({ ...shared, publish, bodyRule });
  const world = createWorld({ ...shared, plans, body, memory, publish, authorize: c => !!people.person(c.personaId)?.enabled });

  const places = [
    { id: 'study', name: '书房', neighbors: ['terrace'], lit: true, temperature: 'mild' },
    { id: 'terrace', name: '海景露台', neighbors: ['study'], lit: true, temperature: 'cold' },
  ];
  const items = [
    { id: 'food-1', name: '面包', kind: 'food', portions: 20, placeId: 'study' },
    { id: 'water-1', name: '凉水', kind: 'water', portions: 20, placeId: 'study' },
    { id: 'book-1', name: '《潮池手记》', kind: 'book', pages: ['第一页', '第二页', '第三页', '第四页'], placeId: 'study' },
  ];
  const sights = [{ id: 'sea', name: '海面', placeId: 'terrace' }];
  people.register({ personaId: 'pa', profile: '角色甲', tools, catalogVersion });
  people.register({ personaId: 'pb', profile: '角色乙', tools, catalogVersion });
  world.seed({ places, actors: [{ personaId: 'pa', placeId: 'study' }, { personaId: 'pb', placeId: 'study' }], items, sights });

  function makeTurn(personaId, sessionId = null, customRootDeadline = rootDeadline) {
    const p = people.person(personaId);
    const wakeId = people.signal({
      personaId,
      sourceId: `src-${++state.seq}`,
      contentRef: sessionId ? 'letter:1' : 'initiative',
      deadline: state.host + customRootDeadline,
      route: sessionId ? {
        channelPluginId: 'web', accountRef: 'acc', ownerId: 'owner',
        externalConversationRef: sessionId, audienceRef: personaId,
        senderRef: 'user', scope: 'private', bindingVersion: 1,
      } : null,
    });
    const ack = people.consume(wakeId);
    people.confirm(ack);
    const c = people.claim(personaId, ack.turnId);
    assert.ok(c);
    return { ...c, attemptId: `att-${++state.seq}`, lifeV2: catalogVersion !== toolCatalogVersion, lifeV3: catalogVersion === sceneCatalogVersion };
  }

  function call(c, name, args = {}) {
    const out = world.dispatch(c, { callId: `c-${++state.seq}`, name, args });
    events.drain();
    return out;
  }

  function finishTurn(c) {
    people.finish(c, 'completed');
  }

  return { ...store, get tick() { return state.tick; }, set tick(v) { state.tick = v; }, get host() { return state.host; }, set host(v) { state.host = v; }, people, events, memory, plans, body, world, makeTurn, call, finishTurn };
}

test('UX05 · bodyRules v2 sub-unit rates, long vs short step equivalence, no dt truncation, and per-actor rule dispatch', t => {
  assert.equal(bodyRules[1].scale, 1);
  assert.equal(bodyRules[2].scale, 360);
  assert.equal(bodyRules[2].clampDt, null);

  // Two actors: pa under rule 2, pb under rule 2 with irregular short steps.
  const f = kernelFixture(t, { bodyRule: 2, tick: 0 });
  f.tx(() => {
    f.db.prepare('UPDATE mat_bodies SET hunger=0,thirst=0,fatigue=0,at=0').run();
  });

  // Advance pa in one single 18000s jump (5 hours), pb in irregular steps summing to 18000s.
  // First consume nothing on pa until 18000s; step pb repeatedly via snapshot/drink/rest or direct changeBody via eat/drink/focus.
  // We test pb with continuous focus + pauses/steps to persist sub-unit remainders in mat_body_rule_state!
  const steps = [7, 13, 61, 599, 10120, 7200]; // sums to 18000
  assert.equal(steps.reduce((a, b) => a + b, 0), 18000);

  let elapsed = 0;
  for (let i = 0; i < steps.length; i++) {
    const c = f.makeTurn('pb');
    const s = f.world.snapshot(c);
    const bookRef = s.items.find(x => x.name === '《潮池手记》').itemRef;
    const res = f.call(c, 'focus', { targetRef: bookRef, duration: steps[i] });
    assert.equal(res.visible.status, 'accepted');
    elapsed += steps[i];
    f.tick = elapsed;
    assert.equal(f.body.advance(elapsed), 1);
    f.finishTurn(c);
  }

  // Trigger a single body commit on pa at 18000s via focus of duration 1s from 17999 -> 18000?
  // Even simpler: compare snapshot at 18000 and commit on pa at 18000!
  const ca = f.makeTurn('pa');
  const snapA = f.body.snapshot(ca);
  assert.equal(snapA.body.hunger, 'high');   // 18000 * 48 / 360 = 2400 -> high
  assert.equal(snapA.body.thirst, 'high');   // 18000 * 80 / 360 = 4000 -> clamped 3600 -> high
  assert.equal(snapA.body.fatigue, 'low');   // 18000 * 16 / 360 = 800 -> low

  // Commit pa's body at 18000 via eat (recovers 1440) and compare against pb eating at 18000!
  const itemA = f.world.snapshot(ca).items.find(x => x.name === '面包').itemRef;
  assert.equal(f.call(ca, 'eat', { itemRef: itemA }).visible.status, 'committed');
  f.finishTurn(ca);

  const cb = f.makeTurn('pb');
  const itemB = f.world.snapshot(cb).items.find(x => x.name === '面包').itemRef;
  assert.equal(f.call(cb, 'eat', { itemRef: itemB }).visible.status, 'committed');
  f.finishTurn(cb);

  const rawA = f.db.prepare('SELECT hunger,thirst,fatigue,rule FROM mat_bodies WHERE personaId=?').get('pa');
  const rawB = f.db.prepare('SELECT hunger,thirst,fatigue,rule FROM mat_bodies WHERE personaId=?').get('pb');
  assert.deepEqual(rawA, rawB);
  assert.deepEqual({ ...rawA }, { hunger: 2400 - 1440, thirst: 3600, fatigue: 800, rule: 2 });

  // Verify sub-unit remainder persistence for fatigue (+16 sub/s): 1s -> 0 unit + 16 sub; 23s -> 1 unit + 8 sub.
  f.tick = 18001;
  const cSub = f.makeTurn('pb');
  const bRef = f.world.snapshot(cSub).items.find(x => x.name === '《潮池手记》').itemRef;
  f.call(cSub, 'focus', { targetRef: bRef, duration: 23 });
  f.tick = 18024;
  f.body.advance(18024);
  f.finishTurn(cSub);
  const sub = f.db.prepare('SELECT * FROM mat_body_rule_state WHERE personaId=?').get('pb');
  assert.equal(sub.fatigueSub, (24 * 16) % 360); // 384 % 360 = 24
  assert.equal(f.db.prepare('SELECT fatigue FROM mat_bodies WHERE personaId=?').get('pb').fatigue, 800 + Math.floor((24 * 16) / 360));

  // Verify thirst 0 -> 2400 takes 10800s (3h) and drink recovers 1600, fatigue 0 -> 2400 takes 54000s (15h),
  // and 8h (28800s) sleep recovers 3600!
  f.tx(() => {
    f.db.prepare("UPDATE mat_bodies SET hunger=0,thirst=0,fatigue=0,at=20000 WHERE personaId='pa'").run();
    f.db.prepare("UPDATE mat_body_rule_state SET hungerSub=0,thirstSub=0,fatigueSub=0 WHERE personaId='pa'").run();
  });
  f.tick = 30799; // +10799s -> thirst = 2399.77 -> moderate
  const cT = f.makeTurn('pa');
  assert.equal(f.body.snapshot(cT).body.thirst, 'moderate');
  f.tick = 30800; // +10800s -> thirst = 2400 -> high
  assert.equal(f.body.snapshot(cT).body.thirst, 'high');
  const waterRef = f.world.snapshot(cT).items.find(x => x.name === '凉水').itemRef;
  f.call(cT, 'drink', { itemRef: waterRef });
  assert.equal(f.db.prepare("SELECT thirst FROM mat_bodies WHERE personaId='pa'").get().thirst, 2400 - 1600);
  f.finishTurn(cT);

  // 15h fatigue = 54000s -> 2400
  f.tick = 20000 + 54000;
  const cF = f.makeTurn('pa');
  assert.equal(f.body.snapshot(cF).body.fatigue, 'high');
  // 8h sleep = 28800s recovers 3600 (after 30s preparing!)
  f.tx(() => {
    f.db.prepare("UPDATE mat_bodies SET fatigue=3600,at=? WHERE personaId='pa'").run(f.tick);
    f.db.prepare("UPDATE mat_body_rule_state SET fatigueSub=0 WHERE personaId='pa'").run();
  });
  assert.equal(f.call(cF, 'sleep', { duration: 28800 }).visible.status, 'accepted');
  f.finishTurn(cF);
  f.tick += 30;
  f.body.advance(f.tick); // onset -> asleep (zero recovery during preparing)
  assert.equal(f.db.prepare("SELECT fatigue FROM mat_bodies WHERE personaId='pa'").get().fatigue, 3600);
  f.tick += 28800;
  f.body.advance(f.tick);
  assert.equal(f.db.prepare("SELECT fatigue FROM mat_bodies WHERE personaId='pa'").get().fatigue, 0);

  // Per-actor rule dispatch: set pb back to rule 1 while pa stays on rule 2.
  f.tx(() => {
    f.db.prepare("UPDATE mat_bodies SET rule=1,hunger=0,thirst=0,fatigue=0,at=100000 WHERE personaId='pb'").run();
    f.db.prepare("DELETE FROM mat_body_rule_state WHERE personaId='pb'").run();
    f.db.prepare("UPDATE mat_bodies SET rule=2,hunger=0,thirst=0,fatigue=0,at=100000 WHERE personaId='pa'").run();
    f.db.prepare("UPDATE mat_body_rule_state SET hungerSub=0,thirstSub=0,fatigueSub=0 WHERE personaId='pa'").run();
  });
  f.tick = 107200; // +7200s (2h): rule 1 clamps dt to 3600 -> 3600 (high), rule 2 -> hunger=960 (low), thirst=1600 (moderate), fatigue=320 (low)
  const ca2 = f.makeTurn('pa'), cb2 = f.makeTurn('pb');
  assert.deepEqual(f.body.snapshot(ca2).body, { observedAt: 107200, hunger: 'low', thirst: 'moderate', fatigue: 'low', temperature: 'comfortable' });
  assert.deepEqual(f.body.snapshot(cb2).body, { observedAt: 107200, hunger: 'high', thirst: 'high', fatigue: 'high', temperature: 'comfortable' });
});

test('UX05 · sleep interruption under rule 2 and idempotent rule 1 -> rule 2 migration with activity segmentation', async t => {
  // 1. Sleep interruption in preparing vs asleep under rule 2
  const f = kernelFixture(t, { bodyRule: 2, tick: 1000 });
  f.tx(() => {
    f.db.prepare("UPDATE mat_bodies SET hunger=0,thirst=0,fatigue=1000,at=1000 WHERE personaId='pa'").run();
    f.db.prepare("UPDATE mat_body_rule_state SET hungerSub=0,thirstSub=0,fatigueSub=0 WHERE personaId='pa'").run();
  });
  const c1 = f.makeTurn('pa');
  f.call(c1, 'sleep', { duration: 7200 });
  f.finishTurn(c1);
  f.tick = 1020; // still preparing
  f.body.noise('study', 'n1', 1020);
  const afterPrep = f.db.prepare("SELECT * FROM mat_bodies WHERE personaId='pa'").get();
  assert.equal(afterPrep.fatigue, 1000); // preparing noise recovers nothing

  // Resume sleep, pass preparing (30s), sleep for 3600s (recovers 450 units), then interrupt by noise!
  const c2 = f.makeTurn('pa');
  const actRef = f.body.snapshot(c2).activity.activityRef;
  assert.equal(f.call(c2, 'controlActivity', { activityRef: actRef, operation: 'resume' }).visible.status, 'committed');
  f.finishTurn(c2);
  f.tick = 1050;
  f.body.advance(1050);
  f.tick = 4650; // +3600s asleep -> -450 fatigue
  f.body.noise('study', 'n2', 4650);
  const afterAsleep = f.db.prepare("SELECT * FROM mat_bodies WHERE personaId='pa'").get();
  // Baseline at 1050 was 1000 + 50*16/360 = 1002 + 80/360; asleep [1050, 4650] recovers 450 -> 552 + 80/360!
  assert.equal(afterAsleep.fatigue, 552);
  assert.equal(f.db.prepare("SELECT fatigueSub FROM mat_body_rule_state WHERE personaId='pa'").get().fatigueSub, 80);

  // 2. Legacy openTown rule 1 -> rule 2 migration via previewM2M3Upgrade / applyM2M3Upgrade + active rest/sleep segmentation
  let tick = 1000;
  const town = setup(t, { worldClock: () => tick });
  await town.add('reader');
  await town.add('sleeper');
  await town.add('prep');

  // Start paused read bookmark on reader
  await town.say(town.one("SELECT session FROM town_people WHERE id='reader'").session, '看书');
  town.reply.push(i => tool('read', { itemRef: data(i).scene.items.find(x => x.pages).itemRef }));
  assert.equal(await town.pulse(false), 'completed');
  tick += 180;
  await town.pulse(false);
  assert.equal(town.one("SELECT status FROM mat_activities WHERE personaId='reader'").status, 'paused');
  assert.equal(town.one("SELECT progress FROM mat_cursors WHERE personaId='reader'").progress, 3);

  // Start active rest (1000s) on reader at tick=1180 (due=2180)
  await town.say(town.one("SELECT session FROM town_people WHERE id='reader'").session, '休息');
  town.reply.push(() => tool('rest', { duration: 1000 }));
  assert.equal(await town.pulse(false), 'completed');

  // Start active sleep (2000s) on sleeper at tick=1180 -> advance 30s to 1210 (asleep stage, due=3210)
  await town.say(town.one("SELECT session FROM town_people WHERE id='sleeper'").session, '睡觉');
  town.reply.push(() => tool('sleep', { duration: 2000 }));
  assert.equal(await town.pulse(false), 'completed');
  tick = 1210;
  await town.pulse(false);
  assert.equal(town.one("SELECT stage FROM mat_activities WHERE personaId='sleeper'").stage, 'asleep');

  // Start preparing sleep on prep at tick=1210 (due=1240, stage=preparing)
  await town.say(town.one("SELECT session FROM town_people WHERE id='prep'").session, '准备睡');
  town.reply.push(() => tool('sleep', { duration: 1000 }));
  assert.equal(await town.pulse(false), 'completed');

  // Cutoff at tick = 1220
  tick = 1220;
  town.db.exec('UPDATE world_clock SET tick=1220');
  const { world_instance_id: wid } = town.one('SELECT world_instance_id FROM ema_store');

  const preview = () => {
    town.db.exec('BEGIN');
    try { return previewM2M3Upgrade({ db: town.db, projectId: 'demo', worldInstanceId: wid, world: seaside }); }
    finally { town.db.exec('ROLLBACK'); }
  };
  const plan = preview();
  assert.equal(plan.status, 'ready');
  assert.equal(plan.bodies.length, 3);
  assert.equal(plan.bookmarks.length, 1);

  // Stale approval fails atomically
  town.db.exec('BEGIN');
  assert.throws(() => applyM2M3Upgrade({ db: town.db, projectId: 'demo', worldInstanceId: wid, world: seaside, approval: '0'.repeat(64) }), /STALE_UPGRADE/);
  town.db.exec('ROLLBACK');
  assert.equal(town.one('SELECT count(*) n FROM mat_body_rule_state').n, 0);

  // Apply upgrade
  town.db.exec('BEGIN');
  const applied = applyM2M3Upgrade({ db: town.db, projectId: 'demo', worldInstanceId: wid, world: seaside, approval: plan.approval, ms: 5000 });
  town.db.exec('COMMIT');
  assert.equal(applied.status, 'applied');
  assert.equal(town.one("SELECT count(*) n FROM mat_bodies WHERE rule=2").n, 3);
  assert.equal(town.one('SELECT count(*) n FROM mat_body_rule_state WHERE rule=2').n, 3);

  // Check segmentation at 1220:
  // reader rested [1180, 1220] = 40s under rule 1 -> progress=40, since=1220, due=2180, rule=2
  const readerAct = town.one("SELECT * FROM mat_activities WHERE personaId='reader' AND action='rest'");
  assert.equal(readerAct.rule, 2);
  assert.equal(readerAct.since, 1220);
  assert.equal(readerAct.progress, 40);
  assert.equal(readerAct.due, 2180);
  // sleeper slept [1210, 1220] = 10s under rule 1 -> progress=10, since=1220, due=3210, rule=2
  const sleeperAct = town.one("SELECT * FROM mat_activities WHERE personaId='sleeper'");
  assert.equal(sleeperAct.rule, 2);
  assert.equal(sleeperAct.since, 1220);
  assert.equal(sleeperAct.progress, 10);
  assert.equal(sleeperAct.due, 3210);
  // prep is still in preparing [1210, 1240] -> since=1210, due=1240, progress=0, rule=2!
  const prepAct = town.one("SELECT * FROM mat_activities WHERE personaId='prep'");
  assert.equal(prepAct.rule, 2);
  assert.equal(prepAct.since, 1210);
  assert.equal(prepAct.due, 1240);
  assert.equal(prepAct.progress, 0);

  // Idempotent re-run of upgradeBodyRule and applyM2M3Upgrade: zero changes!
  const beforeBodies = town.db.prepare('SELECT * FROM mat_bodies ORDER BY personaId').all();
  const beforeStates = town.db.prepare('SELECT * FROM mat_body_rule_state ORDER BY personaId').all();
  town.db.exec('BEGIN');
  assert.equal(upgradeBodyRule(town.db, 1220, { toRule: 2 }).upgraded, 0);
  const reRun = applyM2M3Upgrade({ db: town.db, projectId: 'demo', worldInstanceId: wid, world: seaside, approval: plan.approval, ms: 5000 });
  town.db.exec('COMMIT');
  assert.equal(reRun.status, 'applied');
  assert.deepEqual(town.db.prepare('SELECT * FROM mat_bodies ORDER BY personaId').all(), beforeBodies);
  assert.deepEqual(town.db.prepare('SELECT * FROM mat_body_rule_state ORDER BY personaId').all(), beforeStates);

  // Advance rest to completion (2180): [1220, 2180] = 960s settles under rule 2!
  const readerFatigueAt1220 = town.one("SELECT fatigue FROM mat_bodies WHERE personaId='reader'").fatigue;
  tick = 2180;
  await town.pulse(false);
  const readerDone = town.one("SELECT * FROM mat_activities WHERE personaId='reader' AND action='rest'");
  assert.equal(readerDone.status, 'completed');
  assert.equal(readerDone.progress, 1000);
  const expectedFatigueAfter = readerFatigueAt1220 - Math.floor((960 * 30) / 360); // 960 * 30 / 360 = 80
  assert.equal(town.one("SELECT fatigue FROM mat_bodies WHERE personaId='reader'").fatigue, expectedFatigueAfter);

  // Paused read bookmark preserved losslessly!
  assert.equal(town.one("SELECT progress FROM mat_cursors WHERE personaId='reader'").progress, 3);
  assert.equal(town.one("SELECT status FROM mat_activities WHERE personaId='reader' AND action='read'").status, 'paused');

  // Newly added actor after upgrade gets rule=2 automatically!
  await town.add('newcomer');
  assert.equal(town.one("SELECT rule FROM mat_bodies WHERE personaId='newcomer'").rule, 2);
  assert.equal(town.one("SELECT rule FROM mat_body_rule_state WHERE personaId='newcomer'").rule, 2);
});

test('UX09 · ema-tools/3 preserves v1/v2 digests and adds rememberIntent reconsiderAt, expiresAt, targetRef and scope isolation', t => {
  // v1 & v2 digests unchanged
  assert.equal(toolCatalogDigest('persona', toolCatalogVersion), '942969b99886ade3ea5e64164e8f5959465cb244dcf2267b18d7d42fa870c846');
  assert.ok(toolCatalogDigest('persona', lifeCatalogVersion));
  const v3Digest = toolCatalogDigest('persona', sceneCatalogVersion);
  assert.ok(v3Digest);
  assert.notEqual(v3Digest, toolCatalogDigest('persona', lifeCatalogVersion));
  assert.deepEqual(sceneTownTools, [...townTools, 'focus']);

  const v3Snap = catalogSnapshot(sceneTownTools.map(n => lifeV3Definition(n)), 'persona', sceneCatalogVersion);
  assert.equal(v3Snap.catalogVersion, sceneCatalogVersion);
  assert.ok(v3Snap.names.includes('focus'));
  assert.throws(() => catalogSnapshot([lifeV3Definition('focus')], 'persona', lifeCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => configuredToolPolicy(sceneTownTools), /CATALOG_VERSION_REQUIRED/);

  // validV3 boundary checks
  assert.equal(validV3('rememberIntent', { operation: 'create', text: '傍晚去露台', reconsiderAt: 2000, expiresAt: 2000 }), false);
  assert.equal(validV3('rememberIntent', { operation: 'create', text: '傍晚去露台', reconsiderAt: 2000, expiresAt: 1999 }), false);
  assert.equal(validV3('rememberIntent', { operation: 'create', text: '傍晚去露台', reconsiderAt: 2000, expiresAt: 3000, scope: 'personal', targetRef: 'abc' }), true);
  assert.equal(validV3('rememberIntent', { operation: 'create', text: 'x', scope: 'public' }), false);
  assert.equal(validV3('focus', { targetRef: 'abc', duration: 60 }), true);
  assert.equal(validV3('focus', { targetRef: 'abc', duration: 0 }), false);

  const f = kernelFixture(t, { bodyRule: 2, tick: 1000, rootDeadline: 600_000 });
  assert.equal(validToolSet(f.people.person('pa'), v3Snap), true);

  // Create session-scoped vs personal-scoped evening terrace intention in private session s1
  const cChat = f.makeTurn('pa', 's1');
  const terraceExit = f.world.snapshot(cChat).destinations.find(d => d.name === '海景露台').destinationRef;

  const personalRes = f.call(cChat, 'rememberIntent', {
    operation: 'create',
    text: '傍晚想再去露台',
    reconsiderAt: 1500,
    expiresAt: 2500,
    targetRef: terraceExit,
    scope: 'personal',
  });
  assert.equal(personalRes.visible.status, 'committed');
  assert.equal(personalRes.visible.scope, 'personal');
  assert.equal(personalRes.visible.reconsiderAt, 1500);
  assert.equal(personalRes.visible.expiresAt, 2500);
  assert.deepEqual(personalRes.visible.target, { kind: 'place', id: 'terrace', label: '海景露台' });

  const sessionRes = f.call(cChat, 'rememberIntent', {
    operation: 'create',
    text: '仅在本会话记住的秘密愿望',
    reconsiderAt: 1200,
    expiresAt: 2000,
  });
  assert.equal(sessionRes.visible.status, 'committed');
  assert.equal(sessionRes.visible.scope, 'session');

  // Verify DB never stored the temporary targetRef
  const storedRows = f.db.prepare('SELECT * FROM intentions').all();
  assert.ok(!JSON.stringify(storedRows).includes(terraceExit));

  // Before reconsiderAt (tick=1000 < 1500): readyForReconsider=false, scheduling before reconsiderAt rejected!
  const planViewChat = f.call(cChat, 'viewPlan', { timeWindow: { startAt: 1000, endAt: 3000, timeZone: 'UTC' } }).visible;
  const pItem = planViewChat.intentions.find(i => i.text === '傍晚想再去露台');
  assert.equal(pItem.readyForReconsider, false);
  assert.equal(pItem.reconsiderAt, 1500);
  assert.equal(pItem.expiresAt, 2500);

  const earlyPlan = f.call(cChat, 'changePlan', {
    operation: 'add', planRef: planViewChat.planRef, goalRef: pItem.intentRef,
    timeWindow: { startAt: 1100, endAt: 1160, timeZone: 'UTC' },
  });
  assert.equal(earlyPlan.visible.status, 'rejected');

  // Even scheduling at reconsiderAt (1500) is +500s < rootDeadline (600s) works, whereas +700s (1700) is rejected by ROOT_DEADLINE!
  // Let's also verify an intention with reconsiderAt = 3000, expiresAt = 4000 CANNOT extend rootDeadline!
  const longRes = f.call(cChat, 'rememberIntent', {
    operation: 'create', text: '明天的愿望', reconsiderAt: 3000, expiresAt: 4000, scope: 'personal',
  });
  assert.equal(longRes.visible.status, 'committed');
  const longAdd = f.call(cChat, 'changePlan', {
    operation: 'add', planRef: planViewChat.planRef, goalRef: longRes.visible.intentRef,
    timeWindow: { startAt: 3100, endAt: 3160, timeZone: 'UTC' },
  });
  assert.equal(longAdd.visible.status, 'rejected');
  assert.equal(longAdd.visible.reasonCode, 'ROOT_DEADLINE');
  f.finishTurn(cChat);

  // In a solo/idle turn (!sessionId) at tick=1500:
  // - scope='personal' IS visible and readyForReconsider=true
  // - scope='session' is NOT visible!
  // - another persona pb sees NEITHER!
  f.tick = 1500;
  f.host = 1500;
  const cSolo = f.makeTurn('pa', null);
  const soloPlan = f.world.context(cSolo).plan;
  assert.equal(soloPlan.intentions.some(i => i.text === '仅在本会话记住的秘密愿望'), false);
  const soloEvening = soloPlan.intentions.find(i => i.text === '傍晚想再去露台');
  assert.ok(soloEvening);
  assert.equal(soloEvening.readyForReconsider, true);
  assert.deepEqual(soloEvening.target, { kind: 'place', id: 'terrace', label: '海景露台' });

  // Another session s2 with same permissionVersion also cannot see scope='session' from s1!
  f.finishTurn(cSolo);
  const cOtherSess = f.makeTurn('pa', 's2');
  const s2Plan = f.world.context(cOtherSess).plan;
  assert.equal(s2Plan.intentions.some(i => i.text === '仅在本会话记住的秘密愿望'), false);
  assert.equal(s2Plan.intentions.some(i => i.text === '傍晚想再去露台'), false);
  f.finishTurn(cOtherSess);

  // Another persona pb sees nothing
  const cb = f.makeTurn('pb', null);
  assert.equal(f.world.context(cb).plan.intentions.length, 0);
  f.finishTurn(cb);

  // Suspend -> resume -> revise in solo turn for personal intention
  const cEdit = f.makeTurn('pa', null);
  const ref1 = f.world.context(cEdit).plan.intentions.find(i => i.text === '傍晚想再去露台').intentRef;
  const susp = f.call(cEdit, 'rememberIntent', { operation: 'suspend', intentRef: ref1 });
  assert.equal(susp.visible.status, 'committed');
  assert.equal(susp.visible.state, 'suspended');
  const resm = f.call(cEdit, 'rememberIntent', { operation: 'resume', intentRef: susp.visible.intentRef });
  assert.equal(resm.visible.status, 'committed');
  assert.equal(resm.visible.state, 'active');
  const rev = f.call(cEdit, 'rememberIntent', {
    operation: 'revise', intentRef: resm.visible.intentRef, text: '傍晚去露台看海', reconsiderAt: 1600, expiresAt: 2200,
  });
  assert.equal(rev.visible.status, 'committed');
  assert.equal(rev.visible.reconsiderAt, 1600);
  assert.equal(rev.visible.expiresAt, 2200);
  f.finishTurn(cEdit);

  // Withdraw session intention inside s1
  const cWithdraw = f.makeTurn('pa', 's1');
  const sRef = f.world.context(cWithdraw).plan.intentions.find(i => i.text === '仅在本会话记住的秘密愿望').intentRef;
  assert.equal(f.call(cWithdraw, 'rememberIntent', { operation: 'withdraw', intentRef: sRef }).visible.status, 'committed');
  assert.equal(f.world.context(cWithdraw).plan.intentions.some(i => i.text === '仅在本会话记住的秘密愿望'), false);
  f.finishTurn(cWithdraw);

  // At tick=2200 (expiresAt reached): intention is filtered out automatically!
  f.tick = 2200;
  f.host = 2200;
  const cExp = f.makeTurn('pa', null);
  assert.equal(f.world.context(cExp).plan.intentions.some(i => i.text === '傍晚去露台看海'), false);
  // Cannot revise expired intention
  assert.equal(f.call(cExp, 'rememberIntent', { operation: 'revise', intentRef: rev.visible.intentRef, text: '过期后修改' }).visible.status, 'rejected');
  f.finishTurn(cExp);

  // Rotating permissionVersion isolates old personal intentions too
  f.people.rotate('pa', 1, { enabled: true, tools: sceneTownTools, catalogVersion: sceneCatalogVersion });
  const cRot = f.makeTurn('pa', null);
  assert.equal(f.world.context(cRot).plan.intentions.length, 0);
  f.finishTurn(cRot);
});

test('0.6.5 · moving while holding an open book pauses active read (preserving cursor progress) so rest and sleep succeed immediately', t => {
  const f = kernelFixture(t, { bodyRule: 2, tick: 1000 });
  const c1 = f.makeTurn('pa');
  const bookRef = f.world.snapshot(c1).items.find(x => x.name === '《潮池手记》').itemRef;
  assert.equal(f.call(c1, 'take', { itemRef: bookRef }).visible.status, 'committed');

  const heldBookRef = f.world.snapshot(c1).inventory.find(x => x.name === '《潮池手记》').itemRef;
  const readRes = f.call(c1, 'read', { itemRef: heldBookRef });
  assert.equal(readRes.visible.status, 'accepted');

  // Advance 1 page (60s) so progress=1 is persisted in mat_cursors
  f.tick = 1060;
  assert.equal(f.body.advance(1060), 1);
  f.events.drain();
  assert.equal(f.db.prepare("SELECT progress FROM mat_cursors WHERE personaId='pa' AND itemId='book-1'").get().progress, 1);

  f.finishTurn(c1);

  // In next turn, move to terrace while holding the open book -> read pauses immediately, and rest in the SAME turn succeeds
  const c2 = f.makeTurn('pa');
  const exitRef = f.world.snapshot(c2).destinations.find(d => d.name === '海景露台').destinationRef;
  assert.equal(f.call(c2, 'move', { destinationRef: exitRef }).visible.status, 'committed');

  const pausedRow = f.db.prepare("SELECT status,stage,reasonCode,progress FROM mat_activities WHERE personaId='pa' AND action='read'").get();
  assert.deepEqual({ ...pausedRow }, { status: 'paused', stage: 'paused', reasonCode: 'LEFT_PLACE', progress: 1 });
  assert.equal(f.db.prepare("SELECT progress FROM mat_cursors WHERE personaId='pa' AND itemId='book-1'").get().progress, 1);

  const restRes = f.call(c2, 'rest', { duration: 30 });
  assert.equal(restRes.visible.status, 'accepted');
  f.tick = 1090;
  assert.equal(f.body.advance(1090), 1);
  f.events.drain();
  f.finishTurn(c2);

  // Resume book, then in another turn move back and immediately sleep in the SAME turn
  const c3 = f.makeTurn('pa');
  const pausedRead = f.body.snapshot(c3).activity;
  assert.equal(pausedRead.action, 'read');
  assert.equal(pausedRead.status, 'paused');
  assert.equal(pausedRead.progress, 1);
  assert.equal(f.call(c3, 'controlActivity', { activityRef: pausedRead.activityRef, operation: 'resume' }).visible.status, 'committed');
  f.finishTurn(c3);

  const c4 = f.makeTurn('pa');
  const backRef = f.world.snapshot(c4).destinations.find(d => d.name === '书房').destinationRef;
  assert.equal(f.call(c4, 'move', { destinationRef: backRef }).visible.status, 'committed');
  const sleepRes = f.call(c4, 'sleep', { duration: 60 });
  assert.equal(sleepRes.visible.status, 'accepted');
  f.finishTurn(c4);
});
