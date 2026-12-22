import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { createWorld } from '../src/world.mjs';
import { openTown } from '../src/town.mjs';
import { ensureEntityTables, floorCount } from '../src/object-rules.mjs';
import { previewEntitiesUpgrade, applyEntitiesUpgrade } from '../src/town-upgrade.mjs';
import { protectTown, recoverTown } from '../src/town-archive.mjs';
import {
  ITEM_CATALOG_VERSION, resolveDefId, getDef, hasDef,
  isValidFixtureTemplate, defaultTagsFor, fixtureTemplatesList,
} from '../src/item-catalog.mjs';
import { bionicTownTools, bionicCatalogVersion } from '../src/tool-catalog.mjs';
import { setup, tool, data, result, sdk, world as seaside } from './ab-fixture.mjs';

const headers = { 'content-type': 'application/json' };

function createSceneFixture(t, { tick = 10000, actorIds = ['pa', 'pb'], customWorld = seaside } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r13-ent-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scope = { projectId: 'demo', worldInstanceId: 'seaside-town-1' };
  const store = openStore({ ...scope, file: join(dir, 'town.sqlite'), clock: () => tick * 1000 });
  t.after(() => store.close());

  const rt = runtime(store);
  let nowTick = tick;
  const deps = { ...store, person: rt.person, clock: () => nowTick };
  const events = delivery(deps);
  const body = material({ ...deps, bodyRule: 2, publish: events.publish });
  const world = createWorld({
    ...deps,
    body,
    publish: events.publish,
    authorize: c => {
      const p = rt.person(c.personaId);
      return !!p?.enabled && c.permissionVersion === p.permissionVersion && c.runtimeGeneration === p.runtimeGeneration;
    },
  });

  const actors = actorIds.map(personaId => ({ personaId, placeId: 'study' }));
  for (const a of actors) {
    rt.register({
      ...a,
      profile: 'test',
      tools: bionicTownTools,
      catalogVersion: bionicCatalogVersion,
    });
  }
  world.seed({ ...customWorld, actors });

  const turn = personaId => ({
    ...scope,
    personaId,
    turnId: randomUUID(),
    runtimeGeneration: 1,
    permissionVersion: 1,
    leaseId: 'lease-' + personaId,
    attemptId: 'att-' + personaId,
    rootEventId: 'root-' + personaId,
    expiresAt: tick * 1000 + 60000,
    bionicMemory: true,
    lifeV3: true,
    lifeV2: true,
  });
  const act = (c, name, args = {}) => world.dispatch(c, { callId: randomUUID(), name, args });
  const obs = c => act(c, 'observe').visible;
  const one = (q, ...a) => store.db.prepare(q).get(...a);

  return {
    dir, store, db: store.db, tx: store.tx, rt, body, world, events,
    get tick() { return nowTick; },
    set tick(v) { nowTick = v; },
    turn, act, obs, one,
  };
}

test('R13-05a · unified take/put across book/food/vessel into shelf & cupboard, floorCount release, privacy isolation, UI container contents, and MAX_DEPTH=8', async t => {
  const f = setup(t, { bodyRule: 2, catalogVersion: bionicCatalogVersion });
  const pa = (await f.add('pa')).people[0];
  await f.add('pb');

  const initialState = await f.state();
  const kitchenBefore = initialState.world.items.filter(i => i.placeId === 'kitchen');
  const cupboardUI = kitchenBefore.find(i => i.id === 'cupboard');
  assert.equal(cupboardUI.occupied, 1);
  assert.equal(cupboardUI.capacity, 4);
  assert.deepEqual(cupboardUI.contents, [{ id: 'cup-blue', defId: 'vessel.cup_blue', name: '蓝杯', removable: true }]);
  // Nested item must NEVER be flattened into top-level floor items
  assert.equal(kitchenBefore.some(i => i.id === 'cup-blue'), false);

  const shelfUI = initialState.world.facilities.find(x => x.id === 'study-shelf');
  assert.equal(shelfUI.occupied, 0);
  assert.equal(shelfUI.capacity, 8);
  assert.deepEqual(shelfUI.contents, []);

  // 1. pa in study: take《潮池手记》and put onto study-shelf -> frees floor slot, readable from shelf
  const studyFloorBefore = f.one("SELECT count(*) n FROM world_entities WHERE placeId='study'").n;
  await f.say(pa.session, '把书放到公共书架上，再试着把面包放上去');
  f.reply.push(
    i => tool('take', { itemRef: data(i).scene.items.find(x => x.name === '《潮池手记》').itemRef }),
    i => {
      const shelf = data(i).scene.facilities.find(x => x.name === '公共书架');
      return tool('put', { itemRef: result(i).itemRef, destinationRef: shelf.destinationRef });
    },
    i => tool('take', { itemRef: data(i).scene.items.find(x => x.name === '奶油面包').itemRef }),
    i => {
      assert.equal(result(i).status, 'committed');
      return tool('observe');
    },
    i => {
      const obsScene = result(i);
      const shelf = obsScene.facilities.find(x => x.name === '公共书架');
      const heldBread = obsScene.inventory.find(x => x.name === '奶油面包');
      return tool('put', { itemRef: heldBread.itemRef, destinationRef: shelf.destinationRef });
    },
    i => {
      assert.equal(result(i).status, 'rejected');
      assert.equal(result(i).reasonCode, 'INCOMPATIBLE');
      return sdk.assistantText('放好书啦');
    },
  );
  assert.equal(await f.pulse(false), 'completed');
  await f.say(pa.session, '直接读架上的书');
  f.reply.push(
    i => {
      const poolOnShelf = data(i).scene.items.find(x => x.name === '《潮池手记》');
      assert.equal(poolOnShelf.inside, '公共书架');
      return tool('read', { itemRef: poolOnShelf.itemRef });
    },
    () => sdk.assistantText('开始读啦'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE id='pool'").parentId, 'study-shelf');
  assert.equal(f.one("SELECT holderId FROM world_entities WHERE id='bread'").holderId, 'pa');
  // Both pool (on shelf) and bread (in hand) released floor slots -> floorCount dropped by 2!
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE placeId='study'").n, studyFloorBefore - 2);

  // World UI reflects pool inside study-shelf without flattening it into floor
  const afterShelfState = await f.state();
  const shelfAfter = afterShelfState.world.facilities.find(x => x.id === 'study-shelf');
  assert.equal(shelfAfter.occupied, 1);
  assert.deepEqual(shelfAfter.contents, [{ id: 'pool', defId: 'book.tide_notes', name: '《潮池手记》', removable: false, removeBlockedReason: '该物品/设施当前正在被角色使用，请稍后再试' }]);
  assert.equal(afterShelfState.world.items.some(i => i.id === 'pool'), false);

  // 2. Shelf full (capacity 8) -> 9th book rejected with CONTAINER_FULL
  for (let k = 1; k <= 7; k++) {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,'book.custom',?,1,0,NULL,'[]',NULL,NULL,'study-shelf','{}',1)`).run(`extra-book-${k}`, `额外书-${k}`);
  }
  const builtBook = await f.send('build', { kind: 'book', name: '第九本书', pages: ['第一页'], placeId: 'study' });
  assert.equal(builtBook.world.facilities.find(x => x.id === 'study-shelf').occupied, 8);
  await f.say(pa.session, '拿第9本书尝试放上满架的书架');
  f.reply.push(
    i => tool('take', { itemRef: data(i).scene.items.find(x => x.name === '第九本书').itemRef }),
    i => tool('put', {
      itemRef: result(i).itemRef,
      destinationRef: data(i).ref ? '' : sdk.assistantText(''),
    }),
  );
  f.reply.length = 0;
  // Use direct observe/take/put via scene
  f.reply.push(
    i => tool('take', { itemRef: data(i).scene.items.find(x => x.name === '第九本书').itemRef }),
    i => {
      assert.equal(result(i).status, 'committed');
      const f2Shelf = data(i).scene.facilities.find(x => x.name === '公共书架');
      assert.equal(f2Shelf.destinationRef, undefined);
      return tool('put', { itemRef: result(i).itemRef, destinationRef: f2Shelf.facilityRef });
    },
    i => {
      assert.equal(result(i).status, 'rejected');
      assert.equal(result(i).reasonCode, 'CONTAINER_FULL');
      return sdk.assistantText('书架满啦');
    },
  );
  assert.equal(await f.pulse(false), 'completed');

  // 3. Move to kitchen, open cupboard, put held bread inside cupboard, close cupboard -> hidden to pb observe!
  await f.say(pa.session, '去厨房');
  f.reply.push(
    i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }),
    () => sdk.assistantText('到厨房了'),
  );
  assert.equal(await f.pulse(false), 'completed');
  await f.say(pa.session, '打开木柜把面包放进去');
  f.reply.push(
    i => tool('open', { targetRef: data(i).scene.items.find(x => x.name === '木柜').itemRef }),
    () => tool('observe'),
    i => tool('put', {
      itemRef: result(i).inventory.find(x => x.name === '奶油面包').itemRef,
      destinationRef: result(i).items.find(x => x.name === '木柜').destinationRef,
    }),
    i => {
      assert.equal(result(i).status, 'committed');
      return sdk.assistantText('放进去啦');
    },
  );
  assert.equal(await f.pulse(false), 'completed');
  await f.say(pa.session, '把木柜关上');
  f.reply.push(
    i => tool('close', { targetRef: data(i).scene.items.find(x => x.name === '木柜').itemRef }),
    () => sdk.assistantText('收进木柜了'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE id='bread'").parentId, 'cupboard');

  // World UI shows unowned contents in cupboard, but pb in kitchen with closed cupboard does NOT see bread or cup-blue!
  const kitchenState = await f.state();
  const cupBoardKitchen = kitchenState.world.items.find(i => i.id === 'cupboard');
  assert.equal(cupBoardKitchen.occupied, 2);
  assert.deepEqual(cupBoardKitchen.contents.map(c => c.id), ['bread', 'cup-blue']);

  const pb = f.one("SELECT session FROM town_people WHERE id='pb'").session;
  await f.say(pb, '去厨房看看');
  f.reply.push(
    i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }),
    i => {
      const items = result(i).scene.items;
      assert.equal(items.some(x => x.name === '奶油面包' || x.name === '蓝杯'), false);
      return sdk.assistantText('柜子关着看不到里面');
    },
  );
  assert.equal(await f.pulse(false), 'completed');

  // 4. Private owned item inside public container must NOT leak in UI contents, and private container must NOT leak in UI
  f.db.prepare("UPDATE world_entities SET owner='pa' WHERE id='cup-blue'").run();
  const privCheckState = await f.state();
  const cupBoardPriv = privCheckState.world.items.find(i => i.id === 'cupboard');
  assert.deepEqual(cupBoardPriv.contents, [{ id: 'bread', defId: 'food.butter_bread', name: '奶油面包', removable: true }]);

  f.db.prepare("UPDATE world_entities SET owner='pa' WHERE id='cupboard'").run();
  const hiddenContainerState = await f.state();
  assert.equal(hiddenContainerState.world.items.some(i => i.id === 'cupboard'), false);

  // 5. Cycle containment & MAX_DEPTH = 8 rejection
  const f2 = createSceneFixture(t, { actorIds: ['pa'] });
  f2.tx(() => {
    for (let d = 1; d <= 9; d++) {
      f2.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'object.storage',?,1,0,NULL,'[]',?,NULL,NULL,'{}',1)`).run(`box-${d}`, `箱子-${d}`, 'study');
      f2.db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,4,1,0,NULL)').run(`box-${d}`);
      f2.db.prepare("INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,0,'d',0)")
        .run(`box-${d}`, `seed-box-${d}`);
    }
    // Fix origin sourceEvent digest to pass objectEvidence
  });
  // Actually use buildObject or digest(['seed', id, 1]) via runtime digest
  const { digest } = await import('../src/runtime.mjs');
  f2.tx(() => {
    for (let d = 1; d <= 9; d++) {
      f2.db.prepare('UPDATE entity_origins SET sourceEvent=? WHERE entityId=?').run(digest(['seed', `box-${d}`, 1]), `box-${d}`);
    }
    // Nest box-2 inside box-1 ... box-8 inside box-7 (depth = 8: box-8 -> ... -> box-1)
    for (let d = 2; d <= 8; d++) {
      f2.db.prepare('UPDATE world_entities SET placeId=NULL,parentId=? WHERE id=?').run(`box-${d - 1}`, `box-${d}`);
    }
  });
  const ca = f2.turn('pa');
  const take9 = f2.act(ca, 'take', { itemRef: f2.obs(ca).items.find(x => x.name === '箱子-9').itemRef });
  assert.equal(take9.visible.status, 'committed');
  // Putting box-9 inside box-8 would create depth 9 (> MAX_DEPTH=8) -> INCOMPATIBLE
  const box8Ref = f2.obs(ca).items.find(x => x.name === '箱子-8').destinationRef;
  const put9 = f2.act(ca, 'put', { itemRef: take9.visible.itemRef, destinationRef: box8Ref });
  assert.deepEqual(put9.visible, { status: 'rejected', reasonCode: 'INCOMPATIBLE' });
});

test('R13-05b · unified water & consumable conservation, concurrency contention, and depletion archival', t => {
  const f = createSceneFixture(t, { actorIds: ['pa', 'pb'] });
  const ca = f.turn('pa'), cb = f.turn('pb');
  // Move both to terrace, also move jug, rice, glass to terrace with 1 portion each
  f.tx(() => {
    f.db.prepare("UPDATE world_actors SET place='terrace' WHERE id IN ('pa','pb')").run();
    f.db.prepare("UPDATE world_entities SET placeId='terrace' WHERE id IN ('jug','glass','rice')").run();
    f.db.prepare("UPDATE entity_consumables SET portions=1 WHERE entityId IN ('glass','rice')").run();
    f.db.prepare("UPDATE mat_bodies SET hunger=3000,thirst=3000 WHERE personaId IN ('pa','pb')").run();
  });

  // Two actors contend for last 1 portion of rice
  const rA = f.obs(ca).items.find(i => i.name === '蟹肉饭团');
  const rB = f.obs(cb).items.find(i => i.name === '蟹肉饭团');
  assert.equal(f.act(ca, 'eat', { itemRef: rA.itemRef }).visible.status, 'committed');
  assert.equal(f.act(cb, 'eat', { itemRef: rB.itemRef }).visible.status, 'rejected');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='rice'").portions, 0);
  // Depleted rice is archived with placeId=NULL, holderId=NULL, parentId=NULL
  const riceRow = f.one("SELECT placeId,holderId,parentId FROM world_entities WHERE id='rice'");
  assert.deepEqual({ ...riceRow }, { placeId: null, holderId: null, parentId: null });
  assert.equal(f.one('PRAGMA foreign_key_check'), undefined);

  // Build a custom planter and verify it shares the exact same plant watering logic as 薄荷盆栽
  const builtPlanter = f.tx(() => {
    f.db.prepare("INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision) VALUES('p2','fixture.planter','新花盆',1,1,NULL,'[]','terrace',NULL,NULL,'{}',1)").run();
    f.db.prepare("INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source) VALUES('p2','planter',1,'[\"water\"]','I11')").run();
    f.db.prepare("INSERT INTO world_plant_states(itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision) VALUES('p2',0,0,NULL,NULL,1)").run();
    return true;
  });
  assert.equal(builtPlanter, true);

  const ca2 = f.turn('pa'), cb2 = f.turn('pb');
  const obsA = f.obs(ca2), obsB = f.obs(cb2);
  const p2 = obsA.facilities.find(x => x.name === '新花盆');
  const glassA = obsA.items.find(x => x.name === '一壶凉水');
  const plantB = obsB.items.find(x => x.name === '薄荷盆栽');
  const jugB = obsB.items.find(x => x.name === '玻璃水壶');

  // Water built planter from consumable water source (glass)
  const w1 = f.act(ca2, 'use', { targetRef: p2.facilityRef, affordanceRef: p2.affordanceRef, inputRefs: [glassA.itemRef] });
  assert.equal(w1.visible.status, 'committed');
  assert.equal(w1.visible.waterUnits, 1);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 0);

  // Water 薄荷盆栽 from vessel (jug) -> entity_portions and entity_consumables both decrement in lockstep
  const w2 = f.act(cb2, 'use', { targetRef: plantB.itemRef, affordanceRef: plantB.affordanceRef, inputRefs: [jugB.itemRef] });
  assert.equal(w2.visible.status, 'committed');
  assert.equal(w2.visible.waterUnits, 1);
  assert.equal(f.one("SELECT count(*) n FROM entity_portions WHERE vesselId='jug'").n, 1);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions, 1);
});

test('R13-05c · item-catalog pure functions, no template CHECK constraint, breaking MAX=48 global cap while preserving per-place LIMIT=64', t => {
  // 1. Catalog coverage for all seaside.json entities & generic fallbacks
  for (const id of ['casement', 'cupboard', 'jug', 'cup-blue', 'cup-white', 'terrace-bench',
    'attic-bed-1', 'attic-bed-2', 'attic-bed-3', 'bedside-lamp', 'study-desk', 'study-shelf',
    'kitchen-stove', 'tea-kettle', 'square-board', 'town-bulletin', 'square-lamp', 'pool', 'glass', 'bread', 'rice', 'apple',
    'water', 'plant', 'shell', 'wind']) {
    const defId = resolveDefId({ id });
    assert.ok(hasDef(defId), id);
    assert.ok(getDef(defId), defId);
    assert.ok(defaultTagsFor(defId).length > 0, defId);
  }
  for (const defId of ['book.custom', 'food.custom', 'water.custom', 'item.custom',
    'object.panel', 'object.storage', 'object.vessel', 'object.solid',
    'fixture.seat', 'fixture.planter', 'fixture.bed', 'fixture.lamp', 'fixture.desk',
    'fixture.cookware', 'fixture.cookware.pan', 'fixture.cookware.pot', 'fixture.shelf', 'fixture.noteboard']) {
    assert.equal(hasDef(defId), true, defId);
  }
  assert.equal(isValidFixtureTemplate('bed'), true);
  assert.equal(isValidFixtureTemplate('cookware_pan'), true);
  assert.equal(isValidFixtureTemplate('cookware_pot'), true);
  assert.equal(isValidFixtureTemplate('unknown'), false);
  assert.equal(fixtureTemplatesList().length, 12);
  assert.equal(ITEM_CATALOG_VERSION, 1);

  // 2. entity_fixtures DDL must NOT have CHECK(template IN (...))
  const f = createSceneFixture(t, { actorIds: ['pa'] });
  const ddl = f.one("SELECT sql FROM sqlite_schema WHERE type='table' AND name='entity_fixtures'").sql;
  assert.equal(ddl.includes('CHECK(template'), false);

  // 3. Global entity count > 48 works without OBJECT_LIMIT, while per-place floorCount caps at 64,
  //    and container contents do not consume floor quota.
  f.tx(() => {
    for (const placeId of ['bedroom', 'square', 'beach']) {
      for (let k = 0; k < 25; k++) {
        f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
          VALUES(?,'item.custom',?,1,0,NULL,'[]',?,NULL,NULL,'{}',1)`).run(`bulk-${placeId}-${k}`, `物品-${k}`, placeId);
      }
    }
  });
  assert.ok(f.one('SELECT count(*) n FROM world_entities').n > 90);
  const ca = f.turn('pa');
  const studyObs = f.obs(ca);
  assert.ok(studyObs.items.length > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(studyObs)) <= 12288);

  // Fill study floor to 64 and verify putting a held item on floor rejects with CONTAINER_FULL,
  // while putting it onto study-shelf (parentId='study-shelf') still succeeds!
  const beforeStudy = floorCount(f.db, 'study');
  f.tx(() => {
    for (let k = beforeStudy; k < 64; k++) {
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'item.custom',?,1,0,NULL,'[]','study',NULL,NULL,'{}',1)`).run(`fill-study-${k}`, `占格-${k}`);
    }
  });
  assert.equal(floorCount(f.db, 'study'), 64);

  // Take《潮池手记》(pool) -> floorCount becomes 63; fill back to 64, then put pool onto study-shelf!
  const ca2 = f.turn('pa');
  const poolRef = f.obs(ca2).items.find(x => x.name === '《潮池手记》').itemRef;
  const takenPool = f.act(ca2, 'take', { itemRef: poolRef });
  assert.equal(takenPool.visible.status, 'committed');
  f.tx(() => {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('fill-64','item.custom','满地格',1,0,NULL,'[]','study',NULL,NULL,'{}',1)`).run();
  });
  assert.equal(floorCount(f.db, 'study'), 64);
  const ca3 = f.turn('pa');
  const obs3 = f.obs(ca3);
  const heldPoolRef = obs3.inventory.find(x => x.name === '《潮池手记》').itemRef;
  assert.deepEqual(f.act(ca3, 'put', { itemRef: heldPoolRef, destinationRef: obs3.place.destinationRef }).visible,
    { status: 'rejected', reasonCode: 'CONTAINER_FULL' });
  const shelfDestRef = obs3.facilities.find(x => x.name === '公共书架').destinationRef;
  const putOnShelf = f.act(ca3, 'put', { itemRef: heldPoolRef, destinationRef: shelfDestRef });
  assert.equal(putOnShelf.visible.status, 'committed');
  assert.equal(floorCount(f.db, 'study'), 64);
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE id='pool'").parentId, 'study-shelf');
});

test('R13-05d · 0.5.18 legacy DB (21 live + 14 depleted mat_items + 132 mat_activities + objects + facilities) lossless migration, CLI --entities, service boot, archive & rollback guard', async t => {
  const home = mkdtempSync(join(tmpdir(), 'ema-r13-ent-mig-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, TMPDIR: home, PENGUIN_HOME: join(home, 'host'), PENGUIN_MACHINE_HOME: join(home, 'machine') };
  const localInfo = JSON.parse(execFileSync(process.execPath, [
    '--input-type=module', '-e',
    "import { folder, localArchive, projectId } from './plugin/workbenches/ema-friends/lib/local.mjs'; import { mkdirSync } from 'node:fs'; mkdirSync(folder, { recursive: true, mode: 0o700 }); console.log(JSON.stringify({ folder, file: localArchive().file, projectId }));",
  ], { env, encoding: 'utf8' }).trim());
  const { folder, file, projectId } = localInfo;
  const worldInstanceId = 'seaside-town-1';

  // Boot a real town to get full valid core/social/cognition/room tables, then convert its item/object/facility tables
  // into an authentic 0.5.18 legacy schema (including 21 live world_items, 14 depleted mat_items, 132 mat_activities, 5 world_objects, 10 world_facilities).
  let ms = Date.UTC(2026, 11, 20, 12, 0, 0);
  let api = openTown({
    file, projectId, world: seaside, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => ms, authorized: () => true,
  });
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  await api.handle({
    method: 'POST', path: '/town/create', headers,
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  await api.close();

  const raw = new DatabaseSync(file);
  raw.exec('BEGIN IMMEDIATE');
  try {
    // Snapshot current entities from unified tables to reconstruct authentic 0.5.18 legacy tables
    const ents = raw.prepare("SELECT * FROM world_entities WHERE id NOT IN ('town-bulletin','square-lamp') ORDER BY rowid").all();
    const conts = new Map(raw.prepare('SELECT * FROM entity_containers').all().map(r => [r.entityId, r]));
    const facs = new Map(raw.prepare('SELECT * FROM entity_fixtures').all().map(r => [r.entityId, r]));
    const cons = new Map(raw.prepare('SELECT * FROM entity_consumables').all().map(r => [r.entityId, r]));
    const reads = new Map(raw.prepare('SELECT * FROM entity_readables').all().map(r => [r.entityId, r]));
    const origs = new Map(raw.prepare('SELECT * FROM entity_origins').all().map(r => [r.entityId, r]));
    const ports = raw.prepare('SELECT * FROM entity_portions ORDER BY rowid').all();
    const pages = raw.prepare('SELECT * FROM mat_pages ORDER BY rowid').all();
    const plants = raw.prepare('SELECT * FROM world_plant_states ORDER BY rowid').all();
    const vias = raw.prepare('SELECT * FROM world_sight_vias ORDER BY rowid').all();

    raw.exec(`
      DROP TRIGGER IF EXISTS entity_revoke;
      DROP TABLE world_sight_vias;
      DROP TABLE world_plant_states;
      DROP TABLE mat_activities;
      DROP TABLE mat_cursors;
      DROP TABLE mat_pages;
      DROP TABLE entity_portions;
      DROP TABLE entity_origins;
      DROP TABLE entity_readables;
      DROP TABLE entity_consumables;
      DROP TABLE entity_transient_occupancy;
      DROP TABLE entity_occupancy;
      DROP TABLE entity_fixtures;
      DROP TABLE entity_containers;
      DROP TABLE world_entities;

      CREATE TABLE world_items (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, place TEXT REFERENCES world_places,
        holder TEXT REFERENCES world_actors, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
        CHECK((place IS NULL) <> (holder IS NULL))
      ) STRICT;
      CREATE INDEX world_floor ON world_items(place,id);
      CREATE INDEX world_inventory ON world_items(holder,id);

      CREATE TABLE world_objects(
        id TEXT PRIMARY KEY,name TEXT NOT NULL,rule INTEGER NOT NULL,shape TEXT NOT NULL CHECK(shape IN ('panel','storage','vessel','solid')),
        place TEXT REFERENCES world_places,holder TEXT REFERENCES world_actors,inside TEXT REFERENCES world_objects DEFERRABLE INITIALLY DEFERRED,
        fixed INTEGER NOT NULL,owner TEXT REFERENCES world_actors,users TEXT NOT NULL,capacity INTEGER NOT NULL CHECK(capacity BETWEEN 0 AND 16),
        opened INTEGER NOT NULL CHECK(opened IN (0,1)),revision INTEGER NOT NULL CHECK(revision>0),
        transparent INTEGER NOT NULL DEFAULT 0 CHECK(transparent IN (0,1)),
        CHECK((place IS NOT NULL)+(holder IS NOT NULL)+(inside IS NOT NULL)=1),CHECK(inside IS NOT id)) STRICT;
      CREATE INDEX objects_inside ON world_objects(inside);
      CREATE TABLE object_origins(id TEXT PRIMARY KEY REFERENCES world_objects,sourceEvent TEXT UNIQUE NOT NULL,
        rule INTEGER NOT NULL,at INTEGER NOT NULL,definitionDigest TEXT NOT NULL,initialWater INTEGER NOT NULL CHECK(initialWater BETWEEN 0 AND 16)) STRICT;
      CREATE TABLE object_portions(batch TEXT REFERENCES object_origins,ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 16),
        vessel TEXT REFERENCES world_objects,consumedBy TEXT UNIQUE,revision INTEGER NOT NULL CHECK(revision>0),
        CHECK((vessel IS NULL)<>(consumedBy IS NULL)),PRIMARY KEY(batch,ordinal)) STRICT;
      CREATE INDEX portions_in ON object_portions(vessel,batch,ordinal);
      CREATE TABLE object_occupancy(id TEXT PRIMARY KEY REFERENCES world_objects,personaId TEXT NOT NULL,
        receiptId TEXT NOT NULL,untilMs INTEGER NOT NULL) STRICT;

      CREATE TABLE world_facilities(
        id TEXT PRIMARY KEY,name TEXT NOT NULL,placeId TEXT NOT NULL REFERENCES world_places,
        template TEXT NOT NULL CHECK(template IN ('seat','planter','vessel','storage','panel','bed','lamp','desk','cookware','shelf','noteboard')),
        capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 16),affordances TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT '{}',
        rule INTEGER NOT NULL DEFAULT 1,source TEXT NOT NULL DEFAULT 'seed',
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
      CREATE TABLE facility_occupancy(
        facilityId TEXT NOT NULL REFERENCES world_facilities,personaId TEXT NOT NULL REFERENCES world_actors,
        receiptId TEXT NOT NULL,activityId TEXT,since INTEGER NOT NULL,
        PRIMARY KEY(facilityId,personaId)) STRICT;
      CREATE TRIGGER facility_revoke AFTER UPDATE OF enabled,permissionVersion,runtimeGeneration ON people
      WHEN NEW.enabled=0 OR NEW.permissionVersion<>OLD.permissionVersion OR NEW.runtimeGeneration<>OLD.runtimeGeneration
      BEGIN DELETE FROM facility_occupancy WHERE personaId=OLD.personaId; END;

      CREATE TABLE world_plant_states(
        itemId TEXT PRIMARY KEY,hydrated INTEGER NOT NULL DEFAULT 0 CHECK(hydrated IN (0,1)),
        waterUnits INTEGER NOT NULL DEFAULT 0 CHECK(waterUnits>=0),lastWateredAt INTEGER,lastSourceId TEXT,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
      CREATE TABLE world_sight_vias (
        sightId TEXT NOT NULL REFERENCES world_sights, placeId TEXT NOT NULL REFERENCES world_places,
        objectId TEXT NOT NULL REFERENCES world_objects, PRIMARY KEY(sightId, placeId, objectId)
      ) STRICT;

      CREATE TABLE mat_items(itemId TEXT PRIMARY KEY, kind TEXT NOT NULL,
        rule INTEGER NOT NULL, total INTEGER NOT NULL, portions INTEGER NOT NULL CHECK(portions BETWEEN 0 AND total),
        contentRevision INTEGER,
        liveItemId TEXT AS (CASE WHEN kind='book' OR portions>0 THEN itemId END) REFERENCES world_items(id)) STRICT;
      CREATE INDEX mat_live ON mat_items(liveItemId);
      CREATE TABLE mat_pages(itemId TEXT REFERENCES mat_items, contentRevision INTEGER,
        page INTEGER, body TEXT NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(itemId,contentRevision,page)) STRICT;
      CREATE TABLE mat_cursors(personaId TEXT REFERENCES world_actors, itemId TEXT REFERENCES mat_items,
        contentRevision INTEGER NOT NULL, progress INTEGER NOT NULL, PRIMARY KEY(personaId,itemId)) STRICT;
      CREATE TABLE mat_activities(activityId TEXT PRIMARY KEY, personaId TEXT NOT NULL REFERENCES world_actors,
        action TEXT NOT NULL, itemId TEXT REFERENCES mat_items, contentRevision INTEGER, rule INTEGER NOT NULL,
        permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL,
        status TEXT NOT NULL, stage TEXT NOT NULL, reasonCode TEXT, revision INTEGER NOT NULL,
        generation INTEGER NOT NULL, progress INTEGER NOT NULL, total INTEGER NOT NULL,
        place TEXT NOT NULL, actorRevision INTEGER NOT NULL, lightRevision INTEGER NOT NULL, itemRevision INTEGER,
        since INTEGER NOT NULL, due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, untilMs INTEGER NOT NULL DEFAULT 0) STRICT;
      CREATE INDEX mat_due ON mat_activities(due,activityId) WHERE status='active';
      CREATE INDEX mat_here ON mat_activities(place,action,status);
      CREATE INDEX mat_person ON mat_activities(personaId);
      CREATE UNIQUE INDEX mat_reading ON mat_activities(personaId) WHERE action='read' AND status IN ('active','paused');
      CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE status='active' OR (status='paused' AND action!='read');
    `);

    for (const e of ents) {
      const f = facs.get(e.id);
      const o = origs.get(e.id);
      const c = conts.get(e.id);
      if (f) {
        raw.prepare('INSERT INTO world_facilities VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(e.id, e.name, e.placeId, f.template, f.capacity, f.affordances, e.state, e.rule, f.source, e.revision);
      } else if (o) {
        const shape = c ? (c.capacity === 0 && c.acceptTags === '[]' ? 'panel' : 'storage') : 'vessel';
        raw.prepare('INSERT INTO world_objects VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(e.id, e.name, e.rule, shape, e.placeId, e.holderId, e.parentId, e.fixed, e.owner, e.users,
            c ? c.capacity : (cons.get(e.id)?.total ?? 0), c ? c.opened : 0, e.revision, c ? c.transparent : 0);
        raw.prepare('INSERT INTO object_origins VALUES(?,?,?,?,?,?)')
          .run(o.entityId, o.sourceEvent, o.rule, o.at, o.definitionDigest, o.initialPortions);
      } else {
        raw.prepare('INSERT INTO world_items VALUES(?,?,?,?,?)').run(e.id, e.name, e.placeId, e.holderId, e.revision);
        const r = reads.get(e.id);
        const cm = cons.get(e.id);
        if (r) raw.prepare('INSERT INTO mat_items(itemId,kind,rule,total,portions,contentRevision) VALUES(?,?,?,?,0,?)').run(e.id, 'book', r.rule, r.total, r.contentRevision);
        else if (cm) raw.prepare('INSERT INTO mat_items(itemId,kind,rule,total,portions,contentRevision) VALUES(?,?,?,?,?,NULL)').run(e.id, cm.kind, cm.rule, cm.total, cm.portions);
      }
    }
    for (const p of ports) raw.prepare('INSERT INTO object_portions VALUES(?,?,?,?,?)').run(p.batch, p.ordinal, p.vesselId, p.consumedBy, p.revision);
    for (const p of pages) raw.prepare('INSERT INTO mat_pages VALUES(?,?,?,?,?)').run(p.itemId, p.contentRevision, p.page, p.body, p.checksum);
    for (const p of plants) raw.prepare('INSERT INTO world_plant_states VALUES(?,?,?,?,?,?)').run(p.itemId, p.hydrated, p.waterUnits, p.lastWateredAt, p.lastSourceId, p.revision);
    for (const v of vias) raw.prepare('INSERT INTO world_sight_vias VALUES(?,?,?)').run(v.sightId, v.placeId, v.objectId);

    // Add 12 more live items (total 21 world_items) + 14 depleted historical mat_items (liveItemId IS NULL) = 37 mat_items total!
    for (let k = 1; k <= 12; k++) {
      const id = `legacy-live-${k}`;
      raw.prepare("INSERT INTO world_items VALUES(?,?,'study',NULL,1)").run(id, `旧存量食物-${k}`);
      raw.prepare("INSERT INTO mat_items(itemId,kind,rule,total,portions,contentRevision) VALUES(?,'food',1,4,2,NULL)").run(id);
    }
    for (let k = 1; k <= 14; k++) {
      const id = `legacy-depleted-${k}`;
      raw.prepare("INSERT INTO mat_items(itemId,kind,rule,total,portions,contentRevision) VALUES(?,?,1,4,0,NULL)").run(id, k % 2 === 0 ? 'water' : 'food');
    }
    // Add 132 historical mat_activities (including references to pool and depleted mat_items!)
    raw.prepare("INSERT INTO mat_cursors VALUES('aa','pool',1,2)").run();
    for (let k = 1; k <= 132; k++) {
      const refItem = k <= 20 ? 'pool' : k <= 60 ? `legacy-depleted-${((k - 1) % 14) + 1}` : null;
      raw.prepare(`INSERT INTO mat_activities(activityId,personaId,action,itemId,contentRevision,rule,permissionVersion,runtimeGeneration,
        status,stage,reasonCode,revision,generation,progress,total,place,actorRevision,lightRevision,itemRevision,since,due,attempts,lease,untilMs)
        VALUES(?,'aa',?,?,?,2,1,1,'completed','completed',NULL,2,1,1,1,'study',1,1,1,100,NULL,0,NULL,0)`)
        .run(`hist-act-${k}`, refItem === 'pool' ? 'read' : (refItem ? 'eat' : 'rest'), refItem, refItem === 'pool' ? 1 : null);
    }
    raw.prepare("INSERT INTO facility_occupancy VALUES('terrace-bench','aa','r-occ',NULL,500)").run();

    assert.equal(raw.prepare('SELECT count(*) n FROM world_items').get().n, 21);
    assert.equal(raw.prepare('SELECT count(*) n FROM world_objects').get().n, 5);
    assert.equal(raw.prepare('SELECT count(*) n FROM world_facilities').get().n, 10);
    assert.equal(raw.prepare('SELECT count(*) n FROM mat_items').get().n, 33);
    assert.equal(raw.prepare('SELECT count(*) n FROM mat_items WHERE liveItemId IS NULL').get().n, 14);
    assert.equal(raw.prepare('SELECT count(*) n FROM mat_activities').get().n, 132);
    raw.exec('COMMIT');
  } catch (e) {
    if (raw.isTransaction) raw.exec('ROLLBACK');
    throw e;
  }

  // 1. Preview BEFORE ensureEntityTables
  raw.exec('BEGIN');
  const prePlan = previewEntitiesUpgrade({ db: raw, projectId, worldInstanceId });
  raw.exec('ROLLBACK');
  assert.equal(prePlan.status, 'ready');
  assert.equal(prePlan.needsMigration, true);
  assert.equal(prePlan.depletedCount, 14);
  assert.equal(prePlan.entities.length, 21 + 14 + 5 + 10); // 50

  // 2. CLI --entities preview & --stage in isolated temp HOME
  const cliPreview = JSON.parse(execFileSync(process.execPath, ['scripts/upgrade-friends.mjs', '--entities'], { env, encoding: 'utf8' }));
  assert.equal(cliPreview.status, 'preview');
  assert.equal(cliPreview.approval, prePlan.approval);
  assert.equal(cliPreview.needsMigration, true);
  assert.equal(cliPreview.depleted, 14);
  assert.equal(cliPreview.catalog, 'ema-tools/5');

  const cliStage = JSON.parse(execFileSync(process.execPath, ['scripts/upgrade-friends.mjs', '--entities', '--stage', prePlan.approval], { env, encoding: 'utf8' }));
  assert.equal(cliStage.status, 'staged');
  assert.ok(existsSync(join(folder, 'seaside-r13-entities.json')));
  const stagedJson = JSON.parse(readFileSync(join(folder, 'seaside-r13-entities.json'), 'utf8'));
  assert.equal(stagedJson.approval, prePlan.approval);

  // Also test that ensureEntityTables followed by previewEntitiesUpgrade produces the EXACT SAME approval!
  const tempCopyPath = join(home, 'ensure-check.sqlite');
  raw.close();
  const { copyFileSync } = await import('node:fs');
  copyFileSync(file, tempCopyPath);
  const copyDb = new DatabaseSync(tempCopyPath);
  copyDb.exec('BEGIN IMMEDIATE');
  ensureEntityTables(copyDb);
  const postEnsurePlan = previewEntitiesUpgrade({ db: copyDb, projectId, worldInstanceId });
  copyDb.exec('COMMIT');
  copyDb.close();
  assert.equal(postEnsurePlan.status, 'ready');
  assert.equal(postEnsurePlan.approval, prePlan.approval);
  assert.equal(postEnsurePlan.needsMigration, false);

  // 3. Wrong approval rejects with STALE_UPGRADE
  assert.throws(() => {
    const d = new DatabaseSync(tempCopyPath);
    try {
      d.exec('BEGIN IMMEDIATE');
      applyEntitiesUpgrade({ db: d, projectId, worldInstanceId, approval: '0'.repeat(64), ms });
    } finally {
      if (d.isTransaction) d.exec('ROLLBACK');
      d.close();
    }
  }, /STALE_UPGRADE/);

  // 4. Boot openTown with entitiesApproval -> migrates legacy tables, preserves all 50 entities + 132 activities + 1 occupancy + FK=0!
  api = openTown({
    file, projectId, world: seaside, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    entitiesApproval: prePlan.approval,
    clock: () => ms, authorized: () => true,
  });
  const stAfter = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(stAfter.fault, false);
  assert.equal(stAfter.attention, 0);

  const checkDb = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(checkDb.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(checkDb.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(checkDb.prepare('SELECT count(*) n FROM world_entities').get().n, 52);
    assert.equal(checkDb.prepare("SELECT source FROM entity_fixtures WHERE entityId='town-bulletin'").get().source, 'built_in');
    assert.equal(checkDb.prepare("SELECT source FROM entity_fixtures WHERE entityId='square-lamp'").get().source, 'built_in');
    assert.equal(checkDb.prepare('SELECT count(*) n FROM entity_consumables c LEFT JOIN entity_origins o ON o.entityId=c.entityId WHERE o.entityId IS NULL AND c.portions=0').get().n, 14);
    assert.equal(checkDb.prepare('SELECT count(*) n FROM world_entities WHERE placeId IS NULL AND holderId IS NULL AND parentId IS NULL').get().n, 14);
    assert.equal(checkDb.prepare('SELECT count(*) n FROM mat_activities').get().n, 132);
    assert.equal(checkDb.prepare("SELECT progress FROM mat_cursors WHERE personaId='aa' AND itemId='pool'").get().progress, 2);
    assert.equal(checkDb.prepare("SELECT receiptId FROM entity_occupancy WHERE entityId='terrace-bench'").get().receiptId, 'r-occ');
    assert.equal(checkDb.prepare("SELECT acceptTags FROM entity_containers WHERE entityId='study-shelf'").get().acceptTags, '["book"]');
    assert.equal(checkDb.prepare("SELECT approval FROM town_feature_upgrades WHERE feature='seaside-r13-entities'").get().approval, prePlan.approval);
    assert.equal(checkDb.prepare("SELECT toolCatalogVersion FROM people WHERE personaId='aa'").get().toolCatalogVersion, bionicCatalogVersion);

    checkDb.exec('BEGIN');
    assert.deepEqual(previewEntitiesUpgrade({ db: checkDb, projectId, worldInstanceId }), { status: 'applied', approval: prePlan.approval });
    checkDb.exec('ROLLBACK');
  } finally {
    checkDb.close();
  }

  // 5. Idempotent reopen with same approval + protectTown / recoverTown archive verification
  await api.close();
  api = openTown({
    file, projectId, world: seaside, card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    entitiesApproval: prePlan.approval,
    clock: () => ms, authorized: () => true,
  });
  const backup = await protectTown({ folder, projectId, worldInstanceId });
  assert.equal(backup.counts.world_entities, 52);
  const verified = recoverTown({ folder, projectId, worldInstanceId, name: backup.name });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.counts.world_entities, 52);
  await api.close();
});
