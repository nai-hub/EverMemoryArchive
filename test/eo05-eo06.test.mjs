import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { openTown } from '../src/town.mjs';
import { previewCraftUpgrade, applyCraftUpgrade, previewEcologyUpgrade, applyEcologyUpgrade } from '../src/town-upgrade.mjs';
import {
  ENTITY_DEFAULTS, getDef, resolveDefId, isValidFixtureTemplate, fixtureTemplatesList,
} from '../src/item-catalog.mjs';
import {
  ensureSquareSystemFixtures, floorCount, checkEntityRemovable, SYSTEM_PROTECTED_ENTITY_IDS, evaluatePlantState,
} from '../src/object-rules.mjs';
import { evaluatePlaceEnvironment, sleepLightFactor } from '../src/environment-rules.mjs';
import { ecologyCatalogVersion } from '../src/tool-catalog.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with { type: 'json' };
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));

const tool = (name, args = {}, toolCallId = randomUUID()) =>
  sdk.toolCall({ name, arguments: JSON.stringify(args), toolCallId });
const parseSnap = i => JSON.parse(i.systemPrompt.split('\n').at(-1));
const parseOut = i => JSON.parse(i.messages.at(-1).payload.output);
const localTick = (year, month, day, hour, minute = 0) =>
  Math.floor(new Date(year, month - 1, day, hour, minute, 0, 0).getTime() / 1000);

async function makeHost(t, { startTick = localTick(2026, 6, 1, 12, 0), enableEcology = true, viewer = 'owner' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-eo05-eo06-'));
  const file = join(dir, 'town.sqlite');
  const headers = { 'content-type': 'application/json' };
  let worldSec = startTick;
  let ms = startTick * 1000;
  const requests = [];
  const reply = [];
  const projectId = 'eo05-eo06';
  const worldInstanceId = 'seaside-town-1';

  const makeApi = (v = viewer) => openTown({
    file, projectId, worldInstanceId, world, card, sdk, viewer: v,
    automatic: false, bodyRule: 2, catalogVersion: ecologyCatalogVersion,
    clock: () => ms, worldClock: () => worldSec, authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      requests.push(input);
      const fn = reply.shift();
      const value = fn ? await fn(input) : sdk.assistantText('');
      return { inputUnits: 400, outputUnits: 40, value: [value] };
    },
  });

  let api = makeApi(viewer);
  let upgraded = false;
  function ensureUpgraded() {
    if (upgraded || !enableEcology) return;
    upgraded = true;
    const raw = new DatabaseSync(file);
    try {
      raw.exec('BEGIN IMMEDIATE');
      const ecoPlan = previewEcologyUpgrade({ db: raw, projectId, worldInstanceId });
      if (ecoPlan.status === 'ready') applyEcologyUpgrade({ db: raw, projectId, worldInstanceId, approval: ecoPlan.approval, ms });
      const craftPlan = previewCraftUpgrade({ db: raw, projectId, worldInstanceId });
      if (craftPlan.status === 'ready') applyCraftUpgrade({ db: raw, projectId, worldInstanceId, approval: craftPlan.approval, ms });
      raw.exec('COMMIT');
    } finally {
      if (raw.isTransaction) raw.exec('ROLLBACK');
      raw.close();
    }
  }
  const db = new DatabaseSync(file);
  t.after(async () => {
    await api.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async (op, b, status = 200, host = api) => {
    const r = await host.handle({ method: b ? 'POST' : 'GET', path: '/town/' + op, headers, body: b });
    assert.equal(r.status, status, `${op}: ${r.body?.error}`);
    return r.body;
  };
  const state = () => call('state');
  const send = async (op, body, status = 200) => {
    const st = await state();
    return call(op, { requestId: randomUUID(), version: st.version, ...body }, status);
  };
  const addActor = async (id = 'aa', name = '莉莉') => {
    const created = await send('create', { id, name, address: '朋友', profile: '海边少女', training: '', avatar: '' });
    await call('settings', { requestId: randomUUID(), version: created.version, id, thinking: 'low', sharing: true });
    ensureUpgraded();
    return created.people.find(p => p.id === id);
  };
  const say = async (session, text) => {
    const st = await state();
    return call('message', { requestId: randomUUID(), version: st.version, room: session, text, mentions: [] });
  };
  const reopen = async (v = viewer) => {
    await api.close();
    api = makeApi(v);
  };
  const advanceTo = nextTick => {
    worldSec = nextTick;
    ms = Math.max(ms + 1000, nextTick * 1000);
  };

  return {
    file, db, reply, requests, call, state, send, addActor, say, reopen, advanceTo,
    get api() { return api; },
    makeApi,
    tick: () => worldSec,
  };
}

test('EO05-01 · catalog definitions, build rejection for bulletin/systemOnly, seaside seed & legacy idempotent backfill', async t => {
  // 1. Static catalog & template guardrails
  assert.equal(ENTITY_DEFAULTS['town-bulletin'], 'fixture.bulletin.town');
  assert.equal(ENTITY_DEFAULTS['square-lamp'], 'fixture.lamp.lighthouse');
  assert.equal(resolveDefId({ id: 'town-bulletin' }), 'fixture.bulletin.town');
  assert.equal(resolveDefId({ id: 'square-lamp' }), 'fixture.lamp.lighthouse');

  const bulletinDef = getDef('fixture.bulletin.town');
  assert.equal(bulletinDef.category, 'fixture');
  assert.equal(bulletinDef.defaultName, '小镇公告栏');
  assert.equal(bulletinDef.fixed, true);
  assert.equal(bulletinDef.salienceTier, 1);
  assert.deepEqual(bulletinDef.traits, ['fixture']);
  assert.deepEqual(bulletinDef.fixture, { template: 'bulletin', defaultCapacity: 12, affordances: [], systemOnly: true });

  const lampDef = getDef('fixture.lamp.lighthouse');
  assert.equal(lampDef.category, 'fixture');
  assert.equal(lampDef.defaultName, '灯塔长明灯');
  assert.equal(lampDef.fixed, true);
  assert.equal(lampDef.salienceTier, 1);
  assert.deepEqual(lampDef.traits, ['fixture']);
  assert.equal(lampDef.fixture.template, 'lamp');
  assert.equal(lampDef.fixture.systemOnly, true);
  assert.deepEqual(lampDef.fixture.affordances, []);

  assert.equal(isValidFixtureTemplate('bulletin'), false);
  assert.equal(fixtureTemplatesList().some(x => x.id === 'bulletin'), false);
  assert.equal(fixtureTemplatesList().length, 12);

  // 2. New DB seeds both town-bulletin and square-lamp cleanly
  const h = await makeHost(t);
  await h.addActor('aa', '莉莉');
  const st0 = await h.state();
  assert.equal(st0.world.templates.some(x => x.id === 'bulletin'), false);
  const tb = st0.world.facilities.find(f => f.id === 'town-bulletin');
  const sl = st0.world.facilities.find(f => f.id === 'square-lamp');
  const sb = st0.world.facilities.find(f => f.id === 'square-board');
  assert.ok(tb && sl && sb);
  assert.equal(tb.template, 'bulletin');
  assert.equal(tb.capacity, 12);
  assert.deepEqual(tb.affordances, []);
  assert.deepEqual(tb.bulletins, []);
  assert.equal(tb.readOnlyForActors, true);
  assert.equal(sl.template, 'lamp');
  assert.deepEqual(sl.affordances, []);
  assert.deepEqual(sl.state, { lit: true });

  // 3. POST /town/build rejects template='bulletin' and systemOnly defIds
  await h.send('build', { kind: 'item', name: '伪公告栏', placeId: 'square', template: 'bulletin' }, 400);
  await h.send('build', { kind: 'item', name: '伪公告栏2', placeId: 'square', defId: 'fixture.bulletin.town' }, 400);
  await h.send('build', { kind: 'item', name: '伪长明灯', placeId: 'square', defId: 'fixture.lamp.lighthouse' }, 400);

  // 4. Simulate pre-EO-05 legacy DB without town-bulletin & square-lamp -> reopen idempotently backfills with source='built_in' without touching square-board or town_builds
  const buildsBefore = h.db.prepare('SELECT count(*) n FROM town_builds').get().n;
  await h.api.close();
  const patchDb = new DatabaseSync(h.file);
  patchDb.exec('BEGIN IMMEDIATE');
  patchDb.prepare("DELETE FROM entity_fixtures WHERE entityId IN ('town-bulletin','square-lamp')").run();
  patchDb.prepare("DELETE FROM world_entities WHERE id IN ('town-bulletin','square-lamp')").run();
  patchDb.prepare("INSERT INTO world_notes(noteId,targetType,targetId,authorId,text,createdAt,receiptId) VALUES('n1','entity','square-board','aa','旧留言保留',100,'r-n1')").run();
  patchDb.exec('COMMIT');
  patchDb.close();

  await h.reopen();
  const st1 = await h.state();
  assert.equal(st1.fault, false);
  assert.equal(st1.attention, 0);
  assert.equal(h.db.prepare("SELECT source FROM entity_fixtures WHERE entityId='town-bulletin'").get().source, 'built_in');
  assert.equal(h.db.prepare("SELECT source FROM entity_fixtures WHERE entityId='square-lamp'").get().source, 'built_in');
  assert.equal(h.db.prepare('SELECT count(*) n FROM town_builds').get().n, buildsBefore);
  assert.equal(st1.world.facilities.find(f => f.id === 'square-board').notes[0].text, '旧留言保留');

  // Re-running ensureSquareSystemFixtures directly is strictly idempotent
  h.db.exec('BEGIN IMMEDIATE');
  assert.deepEqual(ensureSquareSystemFixtures(h.db, h.tick()), { ensured: [] });
  h.db.exec('COMMIT');
});

test('EO05-02 & EO05-03 · bulletin CRUD/bounds/idempotency, zero chat delivery, nighttime square illumination, un-switchable lamp, blackout & location isolation', async t => {
  const nightTick = localTick(2026, 6, 1, 21, 0); // 21:00 night
  const h = await makeHost(t, { startTick: nightTick, enableEcology: true });
  const aa = await h.addActor('aa', '莉莉');

  // 1. Verify nighttime lighting: terrace & beach dark (0), square & bedroom lit (1)
  assert.equal(evaluatePlaceEnvironment(h.db, 'terrace', nightTick).lit, false);
  assert.equal(evaluatePlaceEnvironment(h.db, 'beach', nightTick).lit, false);
  assert.equal(evaluatePlaceEnvironment(h.db, 'square', nightTick).lit, true);
  assert.equal(evaluatePlaceEnvironment(h.db, 'bedroom', nightTick).lit, true);
  assert.equal(h.db.prepare("SELECT lit FROM mat_lights WHERE place='square'").get().lit, 1);

  // Outdoor sleepLightFactor & plant lighting with lamp ON vs blackout
  const sleepWithLamp = sleepLightFactor(h.db, 'square', nightTick, nightTick + 3600);
  assert.equal(sleepWithLamp.litAtStart, true);
  assert.equal(sleepWithLamp.anyLampLitAtStart, true);
  assert.equal(sleepWithLamp.factor, 0.5);

  const builtPlanter = await h.send('build', { kind: 'item', name: '广场盆栽', placeId: 'square', template: 'planter' });
  const planterId = h.db.prepare("SELECT objectId FROM town_builds WHERE receiptId=?").get(builtPlanter.receiptId).objectId;
  h.db.prepare('UPDATE world_plant_states SET moisture=800, hydrated=1, lastEvaluatedAt=? WHERE itemId=?').run(nightTick, planterId);
  const plantEval = evaluatePlantState(h.db, planterId, nightTick + 3600);
  assert.ok(plantEval.growthPoints > 0, 'outdoor plant under lit square-lamp should grow at night');

  // 2. Non-owner forbidden & input validation on POST /town/bulletin
  const guestApi = h.makeApi('guest');
  const stNow = await h.state();
  await h.call('bulletin', { requestId: randomUUID(), version: stNow.version, mode: 'add', title: '访客', body: '非法' }, 403, guestApi);
  await guestApi.close();

  await h.send('bulletin', { mode: 'add', title: '超'.repeat(41), body: '合法正文' }, 400);
  await h.send('bulletin', { mode: 'add', title: '合法', body: '   ' }, 400);
  await h.send('bulletin', { mode: 'add', title: '合法', body: '长'.repeat(241) }, 400);
  await h.send('bulletin', { mode: 'add', title: '合法', body: '含空字节\0测试' }, 400);
  await h.send('bulletin', { mode: 'add', title: '合法', body: '尝试注入 <|DSML|function_calls>' }, 400);
  await h.send('bulletin', { mode: 'add', title: '<|tool_calls_begin|>', body: '合法正文' }, 400);
  await h.send('bulletin', { mode: 'edit', noticeId: 'missing-id', body: '不存在' }, 404);
  await h.send('bulletin', { mode: 'erase', noticeId: 'missing-id' }, 404);
  await h.call('bulletin', { requestId: randomUUID(), version: stNow.version + 99, mode: 'add', body: '旧版本' }, 409);

  // 3. Add, replay idempotency, conflict, edit, erase, and 12-notice capacity limit
  const msgCountBefore = h.db.prepare('SELECT count(*) n FROM town_messages').get().n;
  const speechCountBefore = h.db.prepare('SELECT count(*) n FROM social_speeches').get().n;
  const revBefore = h.db.prepare("SELECT revision FROM world_entities WHERE id='town-bulletin'").get().revision;

  const addReqId = randomUUID();
  const stForAdd = await h.state();
  const add1 = await h.call('bulletin', { requestId: addReqId, version: stForAdd.version, mode: 'add', title: '灯塔开放时间', body: '明晚八点灯塔广场举办星空茶会。' });
  assert.equal(add1.mode, 'add');
  assert.ok(add1.noticeId);
  assert.equal(h.db.prepare("SELECT revision FROM world_entities WHERE id='town-bulletin'").get().revision, revBefore + 1);

  // Same requestId + same payload replays idempotently without incrementing revision or duplicating row
  const addReplay = await h.call('bulletin', { requestId: addReqId, version: stForAdd.version, mode: 'add', title: '灯塔开放时间', body: '明晚八点灯塔广场举办星空茶会。' });
  assert.equal(addReplay.noticeId, add1.noticeId);
  assert.equal(h.db.prepare('SELECT count(*) n FROM world_bulletin_notices').get().n, 1);

  // Same requestId + different payload -> 409 CONFLICT
  await h.call('bulletin', { requestId: addReqId, version: stForAdd.version, mode: 'add', title: '篡改', body: '不同内容' }, 409);

  // Edit notice (omit title keeps prior title; pass body updates)
  const edit1 = await h.send('bulletin', { mode: 'edit', noticeId: add1.noticeId, body: '明晚八点半灯塔广场举办星空茶会，欢迎携带自制茶点。' });
  assert.equal(edit1.revision, 2);
  let tbUi = edit1.world.facilities.find(f => f.id === 'town-bulletin');
  assert.equal(tbUi.occupied, 1);
  assert.equal(tbUi.bulletins.length, 1);
  assert.deepEqual(Object.keys(tbUi.bulletins[0]).sort(), ['createdAt', 'noticeId', 'revision', 'text', 'title', 'updatedAt']);
  assert.equal(tbUi.bulletins[0].title, '灯塔开放时间');
  assert.equal(tbUi.bulletins[0].text, '明晚八点半灯塔广场举办星空茶会，欢迎携带自制茶点。');

  // Add 11 more notices -> 12 total -> 13th rejected with 409 CONTAINER_FULL
  const extraIds = [];
  for (let i = 2; i <= 12; i++) {
    const res = await h.send('bulletin', { mode: 'add', body: `第${i}条镇务通知` });
    extraIds.push(res.noticeId);
  }
  await h.send('bulletin', { mode: 'add', body: '第13条溢出通知' }, 409);

  // Erase the last one so we have 11, verify count drops, then erase remaining extras down to 1
  const erased = await h.send('bulletin', { mode: 'erase', noticeId: extraIds.pop() });
  assert.equal(erased.world.facilities.find(f => f.id === 'town-bulletin').occupied, 11);
  for (const nid of extraIds) await h.send('bulletin', { mode: 'erase', noticeId: nid });

  // Zero chat delivery from bulletin operations
  assert.equal(h.db.prepare('SELECT count(*) n FROM town_messages').get().n, msgCountBefore);
  assert.equal(h.db.prepare('SELECT count(*) n FROM social_speeches').get().n, speechCountBefore);

  // 4. Actor in study (not square) must NOT see any bulletins
  await h.say(aa.session, '看看书房周围');
  let studyObs = null;
  h.reply.push(
    () => tool('observe'),
    i => {
      studyObs = parseOut(i);
      return sdk.assistantText('书房里没有公告栏');
    },
  );
  assert.equal(await h.api.pulse(false), 'completed');
  assert.equal((studyObs.facilities ?? []).some(f => f.template === 'bulletin'), false);
  assert.equal(JSON.stringify(studyObs).includes('星空茶会'), false);
  assert.equal(JSON.stringify(h.requests.at(-2)).includes('星空茶会'), false);

  // 5. Move actor from study -> terrace -> beach -> square (3 hops, EO-02) at 21:00 night
  // Verify terrace & beach are dark (visibility='limited'), and square is lit!
  await h.say(aa.session, '走到灯塔广场看看');
  let squareObs = null;
  let squareInspectBulletin = null;
  let bulletinUseRejected = null;
  let lampUseRejected = null;
  h.reply.push(
    i => tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name.includes('露台')).destinationRef }),
    i => {
      const m = parseOut(i);
      assert.equal(m.scene.visibility, 'limited');
      return tool('move', { destinationRef: m.scene.destinations.find(d => d.name.includes('海岸')).destinationRef });
    },
    i => {
      const m = parseOut(i);
      assert.equal(m.scene.visibility, 'limited');
      return tool('move', { destinationRef: m.scene.destinations.find(d => d.name.includes('广场')).destinationRef });
    },
    i => {
      const m = parseOut(i);
      assert.equal(m.scene.visibility, undefined);
      return sdk.assistantText('到了灯塔广场');
    },
  );
  assert.equal(await h.api.pulse(false), 'completed');

  await h.say(aa.session, '仔细看看公告栏和长明灯');
  h.reply.push(
    () => tool('observe'),
    i => {
      squareObs = parseOut(i);
      const tb = squareObs.facilities.find(f => f.template === 'bulletin');
      assert.ok(tb);
      assert.deepEqual(tb.affordances, []);
      assert.equal(tb.uses, undefined);
      assert.equal(tb.bulletins.length, 1);
      assert.deepEqual(Object.keys(tb.bulletins[0]).sort(), ['text', 'title', 'updatedAt']);
      assert.equal(tb.bulletins[0].noticeId, undefined);
      assert.equal(tb.bulletins[0].title, '灯塔开放时间');
      assert.equal(tb.bulletins[0].text, '明晚八点半灯塔广场举办星空茶会，欢迎携带自制茶点。');
      return tool('inspect', { targetRef: tb.facilityRef });
    },
    i => {
      squareInspectBulletin = parseOut(i);
      assert.equal(squareInspectBulletin.status, 'inspected');
      assert.deepEqual(squareInspectBulletin.affordances, []);
      assert.equal(squareInspectBulletin.uses, undefined);
      assert.deepEqual(Object.keys(squareInspectBulletin.bulletins[0]).sort(), ['text', 'title', 'updatedAt']);
      // Attempt use on bulletin -> INCOMPATIBLE
      return tool('use', { targetRef: squareInspectBulletin.facilityRef || squareObs.facilities.find(f => f.template === 'bulletin').facilityRef, affordanceRef: 'forged', text: '想改写' });
    },
    i => {
      bulletinUseRejected = parseOut(i);
      assert.deepEqual(bulletinUseRejected, { status: 'rejected', reasonCode: 'INCOMPATIBLE' });
      // Verify square-lamp has affordances: [], no uses/affordanceRef, and use fails with INCOMPATIBLE
      const lamp = squareObs.facilities.find(f => f.template === 'lamp');
      assert.ok(lamp);
      assert.deepEqual(lamp.affordances, []);
      assert.equal(lamp.uses, undefined);
      assert.equal(lamp.affordanceRef, undefined);
      return tool('use', { targetRef: lamp.facilityRef, affordanceRef: 'forged' });
    },
    i => {
      lampUseRejected = parseOut(i);
      assert.deepEqual(lampUseRejected, { status: 'rejected', reasonCode: 'INCOMPATIBLE' });
      return sdk.assistantText('广场亮着灯，看到了公告');
    },
  );
  assert.equal(await h.api.pulse(false), 'completed');

  // 6. Blackout on square -> square goes dark, observe() does NOT expose bulletins!
  h.db.exec('BEGIN IMMEDIATE');
  h.db.prepare("INSERT INTO mat_blackouts(place, effectId, requestedLit) VALUES('square', 'eff-bo-square', 1)").run();
  h.db.prepare("UPDATE mat_lights SET lit=0, revision=revision+1 WHERE place='square'").run();
  h.db.exec('COMMIT');

  assert.equal(evaluatePlaceEnvironment(h.db, 'square', nightTick).lit, false);
  await h.say(aa.session, '停电后看一眼');
  let blackoutObs = null;
  h.reply.push(
    () => tool('observe'),
    i => {
      blackoutObs = parseOut(i);
      return sdk.assistantText('广场停电漆黑一片');
    },
  );
  assert.equal(await h.api.pulse(false), 'completed');
  assert.equal(blackoutObs.visibility, 'limited');
  assert.equal(blackoutObs.facilities, undefined);
  assert.equal(JSON.stringify(blackoutObs).includes('星空茶会'), false);
  assert.equal(JSON.stringify(h.requests.at(-2)).includes('星空茶会'), false);
});

test('EO06-01, EO06-02, EO06-03 & EO06-05 · non-destructive entity removal, protection guardrails, container/sight/restock, FK=0 & replay idempotency', async t => {
  const h = await makeHost(t, { startTick: localTick(2026, 6, 1, 10, 0), enableEcology: true });
  const aa = await h.addActor('aa', '莉莉');

  // 1. Protected system entities must be marked removable=false and rejected by POST /town/remove-entity
  const st0 = await h.state();
  for (const protId of SYSTEM_PROTECTED_ENTITY_IDS) {
    const entry = st0.world.items.find(i => i.id === protId) ?? st0.world.facilities.find(f => f.id === protId);
    assert.ok(entry, `expected protected entity ${protId} in world view`);
    assert.equal(entry.removable, false, `${protId} must have removable=false`);
    assert.ok(entry.removeBlockedReason);
    await h.send('remove-entity', { entityId: protId }, 409);
  }
  const benchEntry = st0.world.facilities.find(f => f.id === 'terrace-bench');
  assert.equal(benchEntry.removable, false);
  await h.send('remove-entity', { entityId: 'terrace-bench' }, 409);

  // 2. Build test entities: item, book, food, water, ingredient, vessel, storage, panel (with sightId), seat facility, noteboard
  const bItem = await h.send('build', { kind: 'item', name: '错放石雕', placeId: 'study' });
  const itemId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bItem.receiptId).objectId;

  const bBook = await h.send('build', { kind: 'book', name: '错印手札', placeId: 'study', pages: ['第一页旧文', '第二页旧文'] });
  const bookId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bBook.receiptId).objectId;

  const bStorage = await h.send('build', { kind: 'item', name: '多余木箱', placeId: 'study', template: 'storage', capacity: 4 });
  const storageId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bStorage.receiptId).objectId;

  const bInside = await h.send('build', { kind: 'food', name: '箱内点心', placeId: 'study', parentId: storageId, portions: 2 });
  const insideId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bInside.receiptId).objectId;

  const bSeat = await h.send('build', { kind: 'item', name: '多余圆凳', placeId: 'study', template: 'seat' });
  const seatId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bSeat.receiptId).objectId;

  const bPanel = await h.send('build', { kind: 'item', name: '临时观海窗', placeId: 'study', template: 'panel', sightId: 'sea' });
  const panelId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bPanel.receiptId).objectId;
  assert.equal(h.db.prepare('SELECT count(*) n FROM world_sight_vias WHERE objectId=?').get(panelId).n, 1);

  const bVessel = await h.send('build', { kind: 'item', name: '错买陶壶', placeId: 'study', template: 'vessel', capacity: 3 });
  const vesselId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bVessel.receiptId).objectId;

  const bCup = await h.send('build', { kind: 'item', name: '备用玻璃杯', placeId: 'study', template: 'vessel', capacity: 2 });
  const cupId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bCup.receiptId).objectId;

  const bWater = await h.send('build', { kind: 'water', name: '多余净水', placeId: 'study', portions: 3 });
  const waterId = h.db.prepare('SELECT objectId FROM town_builds WHERE receiptId=?').get(bWater.receiptId).objectId;

  // 3. Non-empty container cannot be removed; contents inside it ARE removable
  const stWithBox = await h.state();
  const boxView = stWithBox.world.items.find(i => i.id === storageId);
  assert.equal(boxView.removable, false);
  assert.match(boxView.removeBlockedReason, /容器/);
  assert.equal(boxView.contents.find(c => c.id === insideId).removable, true);
  await h.send('remove-entity', { entityId: storageId }, 409);

  // 4. Actor takes itemId (held -> blocked), sits on seatId (occupied -> blocked), starts reading bookId (active -> blocked), fills vesselId & pours into cupId
  await h.say(aa.session, '拿石雕、坐圆凳、读错印手札、用陶壶接水并倒给玻璃杯');
  h.reply.push(
    i => tool('take', { itemRef: parseSnap(i).scene.items.find(x => x.name === '错放石雕').itemRef }),
    i => {
      const seat = parseSnap(i).scene.facilities.find(x => x.name === '多余圆凳');
      return tool('use', { targetRef: seat.facilityRef, affordanceRef: seat.affordanceRef });
    },
    i => {
      const s = parseSnap(i).scene;
      const vessel = s.items.find(x => x.name === '错买陶壶');
      const wat = s.items.find(x => x.name === '多余净水');
      return tool('use', { targetRef: vessel.itemRef, affordanceRef: vessel.affordanceRef, inputRefs: [wat.itemRef] });
    },
    i => tool('observe'),
    i => {
      const obs = parseOut(i);
      const vessel = obs.items.find(x => x.name === '错买陶壶');
      const cup = obs.items.find(x => x.name === '备用玻璃杯');
      return tool('use', { targetRef: cup.itemRef, affordanceRef: cup.affordanceRef, inputRefs: [vessel.itemRef] });
    },
    i => tool('read', { itemRef: parseSnap(i).scene.items.find(x => x.name === '错印手札').itemRef }),
    () => sdk.assistantText('好啦'),
  );
  assert.equal(await h.api.pulse(false), 'completed');

  // Verify held, occupied, and active-reading entities are all blocked (both in view() and POST /town/remove-entity)
  assert.equal(checkEntityRemovable(h.db, itemId).removable, false);
  assert.equal(checkEntityRemovable(h.db, itemId).reasonCode, 'HELD_BY_ACTOR');
  await h.send('remove-entity', { entityId: itemId }, 409);

  const stBusy = await h.state();
  const seatBusy = stBusy.world.facilities.find(f => f.id === seatId);
  assert.equal(seatBusy.removable, false);
  await h.send('remove-entity', { entityId: seatId }, 409);

  const bookBusy = stBusy.world.items.find(i => i.id === bookId);
  assert.equal(bookBusy.removable, false);
  await h.send('remove-entity', { entityId: bookId }, 409);

  // Unexpired transient occupancy also blocks
  const hostMsNow = h.db.prepare('SELECT host_ms FROM ema_store WHERE singleton=1').get().host_ms;
  h.db.prepare("INSERT INTO entity_transient_occupancy VALUES(?,'aa','tmp-lock',?)").run(waterId, hostMsNow + 60000);
  assert.equal(checkEntityRemovable(h.db, waterId).removable, false);
  await h.send('remove-entity', { entityId: waterId }, 409);
  h.db.prepare("DELETE FROM entity_transient_occupancy WHERE receiptId='tmp-lock'").run();

  // 5. Revise book while idle after finishing/cancelling read, stand up, put stone down -> all become removable!
  // Advance 120s so reading completes (2 pages * 60s = 120s), then stand up and put stone down
  h.advanceTo(h.tick() + 130);
  await h.api.pulse(false); // settles completed read -> creates historical mat_activities + mat_cursors!
  assert.equal(h.db.prepare("SELECT status FROM mat_activities WHERE itemId=?").get(bookId).status, 'completed');
  assert.equal(h.db.prepare("SELECT progress FROM mat_cursors WHERE itemId=?").get(bookId).progress, 2);

  // Also revise the book to create town_book_revisions FK reference
  await h.send('book', { entityId: bookId, mode: 'append', pages: ['第三页追加'] });

  await h.say(aa.session, '站起来并放下石雕');
  h.reply.push(
    i => {
      const seat = parseSnap(i).scene.facilities.find(x => x.name === '多余圆凳');
      return tool('use', { targetRef: seat.facilityRef, affordanceRef: seat.affordanceRef });
    },
    i => {
      const s = parseSnap(i).scene;
      return tool('put', { itemRef: s.inventory.find(x => x.name === '错放石雕').itemRef, destinationRef: s.place.destinationRef });
    },
    () => sdk.assistantText('放下了'),
  );
  assert.equal(await h.api.pulse(false), 'completed');

  // 6. Remove insideId -> storage parent revision bumps & storage becomes empty and removable -> remove storageId, bookId, seatId, itemId, panelId, vesselId!
  const boxRevBefore = h.db.prepare('SELECT revision FROM world_entities WHERE id=?').get(storageId).revision;
  const floorBefore = floorCount(h.db, 'study');

  const remInside = await h.send('remove-entity', { entityId: insideId });
  assert.equal(remInside.entityId, insideId);
  assert.equal(remInside.parentId, storageId);
  assert.equal(h.db.prepare('SELECT revision FROM world_entities WHERE id=?').get(storageId).revision, boxRevBefore + 1);
  assert.equal(floorCount(h.db, 'study'), floorBefore); // inside container did not occupy floor
  assert.equal(remInside.world.items.find(i => i.id === storageId).removable, true);

  // Remove empty storage, book (with mat_activities/mat_cursors/town_book_revisions!), seat, item, panel, and vessel (whose batch poured into cupId!)
  // Fill vesselId again so it also has its own remaining portions to verify entity_portions write-off
  const reqIdBook = randomUUID();
  const stPreBook = await h.state();
  const remBook = await h.call('remove-entity', { requestId: reqIdBook, version: stPreBook.version, entityId: bookId });
  assert.equal(remBook.entityId, bookId);
  assert.equal(remBook.world.books.some(b => b.id === bookId), false);
  assert.equal(remBook.world.items.some(i => i.id === bookId), false);

  // Replay same requestId -> idempotent return, same receiptId, no double removal
  const remBookReplay = await h.call('remove-entity', { requestId: reqIdBook, version: stPreBook.version, entityId: bookId });
  assert.equal(remBookReplay.receiptId, remBook.receiptId);
  // Conflicting payload on same requestId -> 409 CONFLICT
  await h.call('remove-entity', { requestId: reqIdBook, version: stPreBook.version, entityId: itemId }, 409);
  // Already removed entity with fresh requestId -> 404 NOT_AVAILABLE
  await h.send('remove-entity', { entityId: bookId }, 404);

  for (const eid of [storageId, seatId, itemId, panelId, vesselId, waterId]) {
    await h.send('remove-entity', { entityId: eid });
  }

  // Verify panel sight unbinding & floorCount drop
  assert.equal(h.db.prepare('SELECT count(*) n FROM world_sight_vias WHERE objectId=?').get(panelId).n, 0);
  assert.equal(h.db.prepare('SELECT count(*) n FROM town_place_sight_configs WHERE objectId=?').get(panelId).n, 0);
  assert.ok(floorCount(h.db, 'study') <= floorBefore - 6);

  // Verify actor observe() no longer sees removed entities or sight via removed panel, while cupId (which received water from vesselId) still works!
  await h.say(aa.session, '环顾书房并喝玻璃杯里的水');
  let finalObs = null;
  let drinkCup = null;
  h.reply.push(
    () => tool('observe'),
    i => {
      finalObs = parseOut(i);
      const cup = finalObs.items.find(x => x.name === '备用玻璃杯');
      return tool('drink', { itemRef: cup.itemRef });
    },
    i => {
      drinkCup = parseOut(i);
      return sdk.assistantText('喝到水啦');
    },
  );
  assert.equal(await h.api.pulse(false), 'completed');
  for (const goneName of ['错放石雕', '错印手札', '多余木箱', '多余圆凳', '临时观海窗', '错买陶壶', '多余净水']) {
    assert.equal(finalObs.items.some(i => i.name === goneName), false);
    assert.equal((finalObs.facilities ?? []).some(f => f.name === goneName), false);
  }
  assert.equal((finalObs.sights ?? []).some(s => s.via === '临时观海窗'), false);
  assert.equal(drinkCup.status, 'committed');

  // 7. Restock after removing a supply item replaces shortfall with fresh ID (never revives old ID)
  h.db.prepare("UPDATE entity_consumables SET portions=35 WHERE entityId='rice'").run(); // create 5-portion shortfall (35 + 32 = 67 < 72)
  const restock1 = await h.send('restock', {});
  assert.equal(restock1.restocked.food, 5);
  const restockedFoodId = h.db.prepare("SELECT e.id FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id WHERE e.placeId='kitchen' AND e.name='补给饭团' ORDER BY e.rowid DESC LIMIT 1").get().id;
  await h.send('remove-entity', { entityId: restockedFoodId });
  assert.equal(h.db.prepare('SELECT placeId FROM world_entities WHERE id=?').get(restockedFoodId).placeId, null);
  assert.equal(h.db.prepare('SELECT portions FROM entity_consumables WHERE entityId=?').get(restockedFoodId).portions, 0);
  const restock2 = await h.send('restock', {});
  assert.equal(restock2.restocked.food, 5);
  const freshFoodId = h.db.prepare("SELECT e.id FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id WHERE e.placeId='kitchen' AND e.name='补给饭团' ORDER BY e.rowid DESC LIMIT 1").get().id;
  assert.notEqual(freshFoodId, restockedFoodId);

  // 8. Check events() projection, rule=1 invariant, foreign_key_check=0, integrity_check=ok, attention=0, and restart persistence
  const stEnd = await h.state();
  assert.equal(stEnd.attention, 0);
  assert.ok(stEnd.world.events.some(e => e.text.includes('小镇整理') && e.text.includes('移除 错印手札')));

  await h.reopen();
  const stReopen = await h.state();
  assert.equal(stReopen.fault, false);
  assert.equal(stReopen.attention, 0);
  assert.equal(stReopen.world.books.some(b => b.id === bookId), false);

  const checkDb = new DatabaseSync(h.file, { readOnly: true });
  try {
    assert.equal(checkDb.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(checkDb.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(checkDb.prepare('SELECT rule FROM world_entities WHERE id=?').get(bookId).rule, 1);
    assert.equal(checkDb.prepare('SELECT count(*) n FROM town_entity_removals').get().n, 9);
  } finally {
    checkDb.close();
  }
});
