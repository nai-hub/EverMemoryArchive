import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { openStore } from '../src/store.mjs';
import { createGate, createPenguinPolicy } from '../src/gate.mjs';
import { runtime } from '../src/runtime.mjs';
import { cognition } from '../src/cognition.mjs';
import { delivery } from '../src/delivery.mjs';
import { planning } from '../src/planning.mjs';
import { material, syncEnvironmentLights } from '../src/material.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorld } from '../src/world.mjs';
import { createWorldAgent, ensureWorldSources } from '../src/world-agent.mjs';
import { townWorld } from '../src/town-world.mjs';
import { openCore } from '../src/core.mjs';
import { openTown } from '../src/town.mjs';
import {
  previewEntitiesUpgrade, applyEntitiesUpgrade,
  previewEcologyUpgrade, applyEcologyUpgrade,
  previewCraftUpgrade, applyCraftUpgrade,
} from '../src/town-upgrade.mjs';
import {
  ensureEnvironmentTables, enableEnvironment, seedPlaceEnvironment, applyWeatherSpan,
} from '../src/environment-rules.mjs';
import { ensureEntityTables, evaluatePlantState, seedCraftResources } from '../src/object-rules.mjs';
import { SEASIDE_COOKBOOK_PAGES, evaluateCraft } from '../src/craft-recipes.mjs';
import { defaultTagsFor, getDef } from '../src/item-catalog.mjs';
import {
  bionicCatalogVersion, bionicTownTools,
  ecologyCatalogVersion, ecologyTownTools,
} from '../src/tool-catalog.mjs';
import { sdk, world as seaside, card, tool, data, result } from './ab-fixture.mjs';

const repo = resolve(import.meta.dirname, '..');

function localTick(year, month, day, hour, minute = 0) {
  return Math.floor(new Date(year, month - 1, day, hour, minute, 0, 0).getTime() / 1000);
}

function enableCraftOnFixture(db, atTick) {
  ensureEnvironmentTables(db);
  seedPlaceEnvironment(db, seaside.places, { overwrite: true });
  enableEnvironment(db, atTick);
  ensureWorldSources(db, [
    {
      sourceId: 'seaside-weather-front',
      kind: 'weather_front',
      allowedKinds: ['clear', 'cloudy', 'rain'],
      scopePlaceId: null,
      validFrom: 0,
      validUntil: 4102444800,
      allowSpawn: false,
    },
    {
      sourceId: 'seaside-beach-tide',
      kind: 'tide',
      allowedKinds: ['tide_drop', 'spawn_item'],
      scopePlaceId: 'beach',
      validFrom: 0,
      validUntil: 4102444800,
      allowSpawn: true,
    },
  ]);
  seedCraftResources(db, {
    at: atTick,
    facilities: [
      { id: 'kitchen-stove', affordances: ['cook', 'discard'] },
      { id: 'tea-kettle', affordances: ['brew', 'discard'] },
      { id: 'study-shelf', affordances: ['leave_note'] },
      { id: 'square-board', affordances: ['post_note'] },
    ],
    items: [
      { id: 'cookbook', defId: 'book.seaside_cookbook', name: '《海边小厨实用食谱》', kind: 'book', placeId: 'kitchen', pages: SEASIDE_COOKBOOK_PAGES },
      { id: 'dried-fish', defId: 'ingredient.dried_fish', name: '鱼干', kind: 'ingredient', portions: 2, parentId: 'cupboard' },
      { id: 'seaweed', defId: 'ingredient.seaweed', name: '海藻', kind: 'ingredient', portions: 2, parentId: 'cupboard' },
    ],
  });
}

function craftFixture(t, { tick = localTick(2026, 6, 1, 10, 0), actors = [['pa', '小甲', ecologyCatalogVersion], ['pb', '小乙', ecologyCatalogVersion]] } = {}) {
  const worldInstanceId = 'seaside-town-1';
  const store = openStore({ file: ':memory:', projectId: 'demo', worldInstanceId, clock: () => 1000 });
  t.after(store.close);
  let at = tick;
  const clock = () => at;
  const people = runtime(store);
  createGate(store);
  const scopeOf = () => ({ sessionId: null, bindingVersion: null });
  const shared = { ...store, clock, person: people.person, scopeOf };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  const publish = (e, views) => { events.publish(e, views); return true; };
  const body = material({ ...shared, publish, bodyRule: 2 });
  const plans = planning({ ...shared, publish, rootAvailable: () => true });
  const social = createSocial({ ...shared, body, publish });
  const worldAgent = createWorldAgent({ ...shared, body, publish, enabled: true });
  const world = createWorld({
    ...shared, body, plans, memory, social, worldAgent, pageSize: 16,
    authorize: c => c.subjectKind === 'world_agent' || !!people.person(c.personaId)?.enabled,
    publish,
  });

  store.tx(() => {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS world_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tick INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO world_clock VALUES(1, ${at});
      CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO town_revision VALUES(1, 1);
      CREATE TABLE IF NOT EXISTS town_people(id TEXT PRIMARY KEY,session TEXT UNIQUE NOT NULL,name TEXT NOT NULL,profile TEXT NOT NULL,avatar TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS town_sessions(id TEXT PRIMARY KEY,persona TEXT NOT NULL REFERENCES town_people(id)) STRICT;
      CREATE TABLE IF NOT EXISTS town_messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,room TEXT NOT NULL,sender TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS town_moments(seq INTEGER PRIMARY KEY AUTOINCREMENT,personaId TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS town_builds(
        requestId TEXT PRIMARY KEY, payloadDigest TEXT NOT NULL, version INTEGER NOT NULL,
        receiptId TEXT NOT NULL UNIQUE, eventId TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
        source TEXT NOT NULL CHECK(source='I11'), objectId TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL, name TEXT NOT NULL, placeId TEXT NOT NULL REFERENCES world_places,
        region TEXT, texture INTEGER NOT NULL CHECK(texture IN (0,1)), portions INTEGER,
        template TEXT, capacity INTEGER, ruleVersion INTEGER NOT NULL DEFAULT 1) STRICT;
    `);
  });

  world.seed({ ...seaside, actors: [] });
  store.tx(() => enableCraftOnFixture(store.db, at));
  const tw = townWorld({ db: store.db, worldInstanceId, bodyRule: 2 });

  for (const [personaId, name, ver] of actors) {
    const tools = ver === ecologyCatalogVersion ? ecologyTownTools : bionicTownTools;
    people.register({ personaId, profile: name, tools, catalogVersion: ver });
    store.tx(() => {
      store.db.prepare('INSERT INTO town_people VALUES(?,?,?,?,?,?,?)').run(personaId, `sess-${personaId}`, name, name, '', at, at);
      store.db.prepare('INSERT INTO town_sessions VALUES(?,?)').run(`sess-${personaId}`, personaId);
      tw.join(personaId);
    });
  }
  store.tx(() => syncEnvironmentLights(store.db, at));

  let seq = 0;
  const ctx = (personaId, n = 1) => {
    const ver = people.person(personaId).toolCatalogVersion;
    const isV6 = ver === ecologyCatalogVersion;
    return {
      worldInstanceId,
      subjectKind: 'persona',
      subjectId: personaId,
      personaId,
      turnId: `turn-${personaId}-${n}`,
      rootEventId: `root-${personaId}-${n}`,
      runtimeGeneration: 1,
      permissionVersion: 1,
      leaseId: `lease-${personaId}-${n}`,
      attemptId: `att-${++seq}`,
      expiresAt: 1_000_000,
      lifeV2: true,
      lifeV3: true,
      bionicMemory: true,
      ecologyV6: isV6,
    };
  };

  const setTick = nextTick => {
    at = nextTick;
    worldAgent.withAdvance(nextTick, () => store.tx(() => {
      store.db.prepare('UPDATE world_clock SET tick=?').run(nextTick);
      syncEnvironmentLights(store.db, nextTick);
    }));
  };

  const obs = c => world.dispatch(c, { callId: `obs-${++seq}`, name: 'observe', args: {} }).visible;
  const act = (c, name, args) => world.dispatch(c, { callId: `act-${++seq}`, name, args });
  const moveTo = (c, placeName) => {
    const dst = obs(c).destinations.find(d => d.name.includes(placeName));
    assert.ok(dst, `missing exit to ${placeName}`);
    const res = act(c, 'move', { destinationRef: dst.destinationRef });
    assert.equal(res.visible.status, 'committed');
    return res.visible.scene;
  };

  return {
    store, db: store.db, people, memory, body, world, tw,
    ctx, obs, act, moveTo, setTick,
    tx: fn => store.tx(fn),
    one: (sql, ...args) => store.db.prepare(sql).get(...args),
    all: (sql, ...args) => store.db.prepare(sql).all(...args),
  };
}

test('R13-11 · mint plant lifecycle: water & outdoor rain drive seedling -> growing -> lush -> harvestable, harvest creates herb.fresh_mint_leaf with entity_origins & prevents duplicate harvest', t => {
  const startTick = localTick(2026, 6, 1, 6, 0);
  const f = craftFixture(t, { tick: startTick, actors: [['pa', '小甲', ecologyCatalogVersion]] });

  // Move pa from study -> terrace
  let c = f.ctx('pa', 1);
  f.moveTo(c, '露台');
  const plant0 = f.obs(c).items.find(i => i.name === '薄荷盆栽');
  assert.equal(plant0.stage, 'seedling');
  assert.equal(plant0.hydrated, false);
  assert.deepEqual(plant0.affordances, ['water']);

  // Watering from 一壶凉水 (fetch it from study first)
  f.moveTo(c, '书房');
  const glass = f.obs(c).items.find(i => i.name === '一壶凉水');
  assert.equal(f.act(c, 'take', { itemRef: glass.itemRef }).visible.status, 'committed');
  f.moveTo(c, '露台');
  const obsT = f.obs(c);
  const plantT = obsT.items.find(i => i.name === '薄荷盆栽');
  const heldGlass = obsT.inventory.find(i => i.name === '一壶凉水');
  const wRes = f.act(c, 'use', { targetRef: plantT.itemRef, affordanceRef: plantT.affordanceRef, inputRefs: [heldGlass.itemRef] });
  assert.equal(wRes.visible.status, 'committed');
  assert.equal(wRes.visible.hydrated, true);
  assert.equal(f.one("SELECT moisture, stage FROM world_plant_states WHERE itemId='plant'").moisture, 600);

  // Add outdoor rain span [07:00, 09:00) -> +500 - 50 moisture -> capped at 1000
  f.tx(() => applyWeatherSpan(f.db, {
    effectId: 'rain-mint-1',
    kind: 'rain',
    startAt: localTick(2026, 6, 1, 7, 0),
    endAt: localTick(2026, 6, 1, 9, 0),
    active: true,
    at: startTick,
  }));

  // +2h (08:00): 2h * 180 = 360 -> growing
  f.setTick(localTick(2026, 6, 1, 8, 0));
  assert.equal(evaluatePlantState(f.db, 'plant', localTick(2026, 6, 1, 8, 0)).stage, 'growing');

  // +6h (12:00): 6h * 180 = 1080 -> lush
  f.setTick(localTick(2026, 6, 1, 12, 0));
  assert.equal(evaluatePlantState(f.db, 'plant', localTick(2026, 6, 1, 12, 0)).stage, 'lush');

  // +11h (17:00): 11h * 180 = 1980 >= 1800 -> harvestable!
  f.setTick(localTick(2026, 6, 1, 17, 0));
  c = f.ctx('pa', 2);
  const obsHarvestable = f.obs(c);
  const plantReady = obsHarvestable.items.find(i => i.name === '薄荷盆栽');
  assert.equal(plantReady.stage, 'harvestable');
  assert.deepEqual(plantReady.affordances, ['water', 'harvest']);
  const harvestOpt = plantReady.affordanceOptions.find(o => o.affordance === 'harvest');
  assert.ok(harvestOpt);

  // Harvest!
  const hRes = f.act(c, 'use', { targetRef: plantReady.itemRef, affordanceRef: harvestOpt.affordanceRef, inputRefs: [] });
  assert.equal(hRes.visible.status, 'committed');
  assert.equal(hRes.visible.affordance, 'harvest');
  assert.equal(hRes.visible.harvested.name, '新鲜薄荷叶');
  assert.equal(hRes.visible.harvested.portions, 2);
  assert.equal(hRes.visible.stage, 'growing');

  // Verify world_entities + entity_consumables + entity_origins + world_plant_states
  const leafRow = f.one("SELECT e.id, e.defId, e.holderId, cm.kind, cm.portions, o.sourceEvent FROM world_entities e JOIN entity_consumables cm ON cm.entityId=e.id JOIN entity_origins o ON o.entityId=e.id WHERE e.defId='herb.fresh_mint_leaf'");
  assert.equal(leafRow.holderId, 'pa');
  assert.equal(leafRow.kind, 'ingredient');
  assert.equal(leafRow.portions, 2);
  assert.equal(leafRow.sourceEvent, `env:harvest:${leafRow.id}`);
  assert.equal(f.one("SELECT harvestedCount, stage FROM world_plant_states WHERE itemId='plant'").harvestedCount, 1);
  assert.equal(f.one("SELECT harvestedCount, stage FROM world_plant_states WHERE itemId='plant'").stage, 'growing');

  // Prevent duplicate harvest immediately (both stale ref and newly observed ref)
  assert.equal(f.act(c, 'use', { targetRef: plantReady.itemRef, affordanceRef: harvestOpt.affordanceRef, inputRefs: [] }).visible.status, 'rejected');
  const plantAfter = f.obs(c).items.find(i => i.name === '薄荷盆栽');
  assert.equal(plantAfter.stage, 'growing');
  assert.deepEqual(plantAfter.affordances, ['water']);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE defId='herb.fresh_mint_leaf'").n, 1);
});

test('R13-12a · deterministic tag synthesis: physical reject (0 waste), duplicate-ref quantity check, category & dubious recipes, concurrency contention, discard cleanup', t => {
  // Verify catalog tags align with emaSeaside
  assert.equal(defaultTagsFor('food.crab_onigiri').includes('seafood'), false);
  assert.ok(defaultTagsFor('food.crab_onigiri').includes('rice'));
  assert.ok(defaultTagsFor('vessel.glass_jug').includes('water'));
  assert.equal(defaultTagsFor('vessel.glass_jug').includes('non_cookable'), false);
  assert.ok(defaultTagsFor('book.seaside_cookbook').includes('non_cookable'));

  const startTick = localTick(2026, 6, 1, 10, 0);
  const f = craftFixture(t, { tick: startTick });
  const ca = f.ctx('pa', 1);
  const cb = f.ctx('pb', 1);

  // Move both pa and pb to kitchen, plus pick up shell from beach for pa
  f.moveTo(ca, '露台');
  f.moveTo(ca, '潮池海岸');
  const shellBeach = f.obs(ca).items.find(i => i.name === '浅粉色扇贝壳');
  assert.equal(f.act(ca, 'take', { itemRef: shellBeach.itemRef }).visible.status, 'committed');
  f.moveTo(ca, '露台');
  f.moveTo(ca, '小厨房');
  f.moveTo(cb, '小厨房');

  // Open cupboard in kitchen
  const cupboardRef = f.obs(ca).items.find(i => i.name === '木柜').itemRef;
  assert.equal(f.act(ca, 'open', { targetRef: cupboardRef }).visible.status, 'committed');

  const kObs = f.obs(ca);
  const stove = kObs.facilities.find(x => x.name === '海盐小灶台');
  const kettle = kObs.facilities.find(x => x.name === '陶土茶壶');
  const cookOpt = stove.affordanceOptions.find(o => o.affordance === 'cook');
  const discardOpt = stove.affordanceOptions.find(o => o.affordance === 'discard');
  const brewOpt = kettle.affordanceOptions.find(o => o.affordance === 'brew');

  const cookbook = kObs.items.find(i => i.name === '《海边小厨实用食谱》');
  const waterBucket = kObs.items.find(i => i.name === '饮水桶');
  const jug = kObs.items.find(i => i.name === '玻璃水壶');
  const apple = kObs.items.find(i => i.name === '一筐苹果');
  const rice = kObs.items.find(i => i.name === '蟹肉饭团');
  const driedFish = kObs.items.find(i => i.name === '鱼干');
  const heldShell = kObs.inventory.find(i => i.name === '浅粉色扇贝壳');

  // 1) Physical rejections (zero waste)
  // Book into kettle -> INCOMPATIBLE
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [cookbook.itemRef, waterBucket.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  // Non-water [apple] in kettle -> INCOMPATIBLE (zero waste)
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [apple.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  // Water-only on kitchen-stove -> INCOMPATIBLE (never falls into dubious_mishmash)
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: stove.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [waterBucket.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: stove.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [waterBucket.itemRef, jug.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  // Empty inputs -> INVALID_ARGUMENT
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: stove.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [] }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );
  // Duplicate single-piece item [shell, shell] -> INSUFFICIENT_QUANTITY (zero waste)
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: stove.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [heldShell.itemRef, heldShell.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INSUFFICIENT_QUANTITY' }
  );
  // Verify portions untouched
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='water'").portions, 96);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions, 2);
  assert.ok(f.one("SELECT holderId FROM world_entities WHERE id='shell'").holderId === 'pa');

  // 2) Category recipe: apple + jug (vessel water!) in tea-kettle -> 温热果茶 (vessel keeps container, deducts 1 portion)
  const teaRes = f.act(ca, 'use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [apple.itemRef, jug.itemRef] });
  assert.equal(teaRes.visible.status, 'committed');
  assert.equal(teaRes.visible.output.name, '温热果茶');
  assert.equal(teaRes.visible.output.portions, 2);
  assert.equal(teaRes.visible.output.quality, 'normal');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions, 1);
  assert.equal(f.one("SELECT count(*) n FROM entity_portions WHERE vesselId='jug'").n, 1);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='apple'").portions, 31);

  // 3) Kettle broth + dubious kettle clash:
  //    3a) driedFish + water in tea-kettle -> 鲜美海鲜汤 (portions: 2, normal)
  //    3b) apple + driedFish + water in tea-kettle -> 奇怪的浑浊热汤 (portions: 1, dubious)
  f.tx(() => f.db.prepare("UPDATE entity_consumables SET total=3, portions=3 WHERE entityId='dried-fish'").run());
  const kObs2 = f.obs(ca);
  const kettle2 = kObs2.facilities.find(x => x.name === '陶土茶壶');
  const brewOpt2 = kettle2.affordanceOptions.find(o => o.affordance === 'brew');
  const fish2 = kObs2.items.find(i => i.name === '鱼干');
  const water2 = kObs2.items.find(i => i.name === '饮水桶');
  const brothRes = f.act(ca, 'use', { targetRef: kettle2.facilityRef, affordanceRef: brewOpt2.affordanceRef, inputRefs: [fish2.itemRef, water2.itemRef] });
  assert.equal(brothRes.visible.status, 'committed');
  assert.equal(brothRes.visible.output.name, '鲜美海鲜汤');
  assert.equal(brothRes.visible.output.portions, 2);
  assert.equal(brothRes.visible.output.quality, 'fine');

  const kObs2b = f.obs(ca);
  const kettle2b = kObs2b.facilities.find(x => x.name === '陶土茶壶');
  const brewOpt2b = kettle2b.affordanceOptions.find(o => o.affordance === 'brew');
  const apple2b = kObs2b.items.find(i => i.name === '一筐苹果');
  const fish2b = kObs2b.items.find(i => i.name === '鱼干');
  const water2b = kObs2b.items.find(i => i.name === '饮水桶');
  const clashRes = f.act(ca, 'use', { targetRef: kettle2b.facilityRef, affordanceRef: brewOpt2b.affordanceRef, inputRefs: [apple2b.itemRef, fish2b.itemRef, water2b.itemRef] });
  assert.equal(clashRes.visible.status, 'committed');
  assert.equal(clashRes.visible.output.name, '奇怪的浑浊热汤');
  assert.equal(clashRes.visible.output.portions, 1);
  assert.equal(clashRes.visible.output.quality, 'dubious');

  // 4) Dubious mishmash: rice + apple on kitchen-stove -> 可疑的黑暗料理
  const kObs3 = f.obs(ca);
  const stove3 = kObs3.facilities.find(x => x.name === '海盐小灶台');
  const cookOpt3 = stove3.affordanceOptions.find(o => o.affordance === 'cook');
  const rice3 = kObs3.items.find(i => i.name === '蟹肉饭团');
  const apple3 = kObs3.items.find(i => i.name === '一筐苹果');
  const mishRes = f.act(ca, 'use', { targetRef: stove3.facilityRef, affordanceRef: cookOpt3.affordanceRef, inputRefs: [rice3.itemRef, apple3.itemRef] });
  assert.equal(mishRes.visible.output.name, '可疑的黑暗料理');
  assert.equal(mishRes.visible.output.portions, 1);
  assert.equal(mishRes.visible.output.quality, 'dubious');

  // 5) Dubious rock hard: shell + rice on kitchen-stove -> 硬邦邦的奇怪锅物 (consumes shell)
  const kObs4 = f.obs(ca);
  const stove4 = kObs4.facilities.find(x => x.name === '海盐小灶台');
  const cookOpt4 = stove4.affordanceOptions.find(o => o.affordance === 'cook');
  const shell4 = kObs4.inventory.find(i => i.name === '浅粉色扇贝壳');
  const rice4 = kObs4.items.find(i => i.name === '蟹肉饭团');
  const rockRes = f.act(ca, 'use', { targetRef: stove4.facilityRef, affordanceRef: cookOpt4.affordanceRef, inputRefs: [shell4.itemRef, rice4.itemRef] });
  assert.equal(rockRes.visible.output.name, '硬邦邦的奇怪锅物');
  assert.equal(rockRes.visible.output.portions, 1);
  assert.equal(f.one("SELECT placeId, holderId, parentId FROM world_entities WHERE id='shell'").holderId, null);

  // 6) Discard cleanup: discard dubious dish cleanly & reject discarding book
  const kObs5 = f.obs(ca);
  const stove5 = kObs5.facilities.find(x => x.name === '海盐小灶台');
  const discardOpt5 = stove5.affordanceOptions.find(o => o.affordance === 'discard');
  const rockHeld = kObs5.inventory.find(i => i.name === '硬邦邦的奇怪锅物');
  const bookHere = kObs5.items.find(i => i.name === '《海边小厨实用食谱》');
  assert.deepEqual(
    f.act(ca, 'use', { targetRef: stove5.facilityRef, affordanceRef: discardOpt5.affordanceRef, inputRefs: [bookHere.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  const discRes = f.act(ca, 'use', { targetRef: stove5.facilityRef, affordanceRef: discardOpt5.affordanceRef, inputRefs: [rockHeld.itemRef] });
  assert.equal(discRes.visible.status, 'committed');
  assert.equal(discRes.visible.affordance, 'discard');
  assert.equal(f.obs(ca).inventory.some(i => i.name === '硬邦邦的奇怪锅物'), false);

  // 7) Concurrency contention: last 1 portion of driedFish -> pa wins, pb gets rejected!
  const kObsPa = f.obs(ca);
  const kObsPb = f.obs(cb);
  const stoveA = kObsPa.facilities.find(x => x.name === '海盐小灶台');
  const stoveB = kObsPb.facilities.find(x => x.name === '海盐小灶台');
  const cookA = stoveA.affordanceOptions.find(o => o.affordance === 'cook');
  const cookB = stoveB.affordanceOptions.find(o => o.affordance === 'cook');
  const fishA = kObsPa.items.find(i => i.name === '鱼干');
  const fishB = kObsPb.items.find(i => i.name === '鱼干');
  const riceA = kObsPa.items.find(i => i.name === '蟹肉饭团');
  const riceB = kObsPb.items.find(i => i.name === '蟹肉饭团');

  const winRes = f.act(ca, 'use', { targetRef: stoveA.facilityRef, affordanceRef: cookA.affordanceRef, inputRefs: [riceA.itemRef, fishA.itemRef] });
  assert.equal(winRes.visible.status, 'committed');
  assert.equal(winRes.visible.output.name, '海鲜烤饭团');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='dried-fish'").portions, 0);

  const loseRes = f.act(cb, 'use', { targetRef: stoveB.facilityRef, affordanceRef: cookB.affordanceRef, inputRefs: [riceB.itemRef, fishB.itemRef] });
  assert.equal(loseRes.visible.status, 'rejected');
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE defId='dish.seafood_grilled_riceball'").n, 1);
});

test('R13-12b · P03/P08 zero prompt/inspect spoilers, multi-actor cookbook knowledge isolation, anti-utilitarian eat/drink (hidden recovery, monotony, cold warmth, remember & sleep preference)', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-craft-iso-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'core.sqlite');
  let ms = localTick(2026, 6, 1, 10, 0) * 1000;

  const core = openCore({
    file,
    projectId: 'p-craft-iso',
    worldInstanceId: 'seaside-town-1',
    clock: () => ms,
    policy: createPenguinPolicy(),
    bodyRule: 2,
  });
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); core.close(); });

  core.advance(Math.floor(ms / 1000));
  core.register({ personaId: 'actorA', profile: '小甲\n喜欢尝试做菜', tools: [...ecologyTownTools], catalogVersion: ecologyCatalogVersion });
  core.register({ personaId: 'actorB', profile: '小乙\n喜欢海边散步', tools: [...ecologyTownTools], catalogVersion: ecologyCatalogVersion });
  core.seed({
    ...seaside,
    actors: [
      { personaId: 'actorA', placeId: 'kitchen' },
      { personaId: 'actorB', placeId: 'kitchen' },
    ],
  });
  db.exec('BEGIN IMMEDIATE');
  enableCraftOnFixture(db, Math.floor(ms / 1000));
  // Make plant harvestable and give actorA fresh mint leaves directly in hand for brewing
  db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES('mint-a','herb.fresh_mint_leaf','新鲜薄荷叶',1,0,NULL,'[]',NULL,'actorA',NULL,'{}',1)`).run();
  db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES('mint-a','ingredient',1,2,2,?)`)
    .run(JSON.stringify(defaultTagsFor('herb.fresh_mint_leaf')));
  db.prepare(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES('mint-a','env:harvest:mint-a',1,?,'d',2)`)
    .run(Math.floor(ms / 1000));
  db.exec('COMMIT');

  const requests = [];
  const makeHost = calls => {
    let idx = 0;
    return {
      sdk,
      resolve: () => ({ text: 'initiative', isChatV4: true, bionicMemory: true, identity: { name: '测试', address: '朋友' } }),
      generate: async ({ wire, permit }) => {
        assert.equal(permit(Buffer.byteLength(wire)), true);
        const req = JSON.parse(wire);
        requests.push(req);
        if (idx < calls.length) {
          const fn = calls[idx++];
          const [name, args] = typeof fn === 'function' ? fn(req) : fn;
          return {
            inputUnits: 100,
            outputUnits: 30,
            value: [sdk.toolCall({ name, arguments: JSON.stringify(args), toolCallId: randomUUID() })],
          };
        }
        return { inputUnits: 80, outputUnits: 10, value: [sdk.assistantText('好了。')] };
      },
    };
  };

  // Actor A inspects kitchen-stove & tea-kettle and reads《海边小厨实用食谱》
  const wakeA1 = core.signal({ personaId: 'actorA', sourceId: 'w-a1', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeA1));
  const resA1 = await core.run('actorA', makeHost([
    () => ['observe', {}],
    req => {
      const obsResult = result(req);
      const stove = obsResult.facilities.find(x => x.name === '海盐小灶台');
      return ['inspect', { targetRef: stove.facilityRef }];
    },
    req => {
      const obsResult = data(req).scene;
      const book = obsResult.items.find(x => x.name === '《海边小厨实用食谱》');
      return ['read', { itemRef: book.itemRef }];
    },
  ]));
  assert.equal(resA1.outcome, 'completed');

  // Verify systemPrompt & inspect(stove) have ZERO recipe spoilers!
  const reqA0 = requests[0];
  const promptText = String(reqA0.systemPrompt ?? '');
  assert.doesNotMatch(promptText, /热薄荷茶|海鲜烤饭团|香甜烤苹果|exact_tags|subset_tags/);
  const inspectMsg = JSON.stringify(result(requests[2]));
  assert.doesNotMatch(inspectMsg, /热薄荷茶|海鲜烤饭团|香甜烤苹果|薄荷/);

  // Advance clock so actorA finishes reading cookbook pages (4 * 60s = 240s)
  ms += 300_000;
  core.advance(Math.floor(ms / 1000));
  core.drain();

  // Actor B wakes up in the exact same kitchen: ZERO cookbook recipe leakage in Actor B's prompt/memories/cues!
  const beforeB = requests.length;
  const wakeB1 = core.signal({ personaId: 'actorB', sourceId: 'w-b1', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeB1));
  await core.run('actorB', makeHost([['observe', {}]]));
  const reqB = requests[beforeB];
  assert.doesNotMatch(JSON.stringify(reqB), /热薄荷茶|海鲜烤饭团|香甜烤苹果/);

  // Actor A brews 热薄荷茶 (signature) & eats/drinks on cold/rainy terrace + checks hidden recovery, monotony, warmth, remember & sleep preference
  db.exec('BEGIN IMMEDIATE');
  db.prepare("UPDATE mat_bodies SET hunger=3000, thirst=3000, at=? WHERE personaId='actorA'").run(Math.floor(ms / 1000));
  applyWeatherSpan(db, { effectId: 'rain-warm', kind: 'rain', startAt: Math.floor(ms / 1000), endAt: Math.floor(ms / 1000) + 7200, active: true, at: Math.floor(ms / 1000) });
  db.exec('COMMIT');

  let teaItemRef = null;
  let drinkReceipts = [];
  const wakeA2 = core.signal({ personaId: 'actorA', sourceId: 'w-a2', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeA2));
  const resA2 = await core.run('actorA', makeHost([
    () => ['observe', {}],
    req => {
      const obsResult = result(req);
      const kettle = obsResult.facilities.find(x => x.name === '陶土茶壶');
      const brewOpt = kettle.affordanceOptions.find(o => o.affordance === 'brew');
      const mint = obsResult.inventory.find(x => x.name === '新鲜薄荷叶');
      const water = obsResult.items.find(x => x.name === '饮水桶');
      return ['use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [mint.itemRef, water.itemRef] }];
    },
    req => {
      const craftOut = result(req);
      assert.equal(craftOut.output.name, '热薄荷茶');
      assert.equal(JSON.stringify(craftOut).includes('1500'), false);
      teaItemRef = craftOut.output.itemRef;
      const terraceExit = data(req).scene.destinations.find(d => d.name.includes('露台'));
      return ['move', { destinationRef: terraceExit.destinationRef }];
    },
    req => {
      const moveOut = result(req);
      const tea = moveOut.scene.inventory.find(x => x.name === '热薄荷茶');
      teaItemRef = tea.itemRef;
      return ['drink', { itemRef: teaItemRef }];
    },
    req => {
      const drink1 = result(req);
      drinkReceipts.push(drink1);
      assert.equal(drink1.status, 'committed');
      assert.equal(drink1.warmth, 'warming');
      assert.ok(Array.isArray(drink1.flavor) && drink1.flavor.includes('cool_mint'));
      assert.equal(JSON.stringify(drink1).includes('1500'), false);
      return ['remember', { operation: 'store', kind: 'preference', subject: 'self', value: '雨夜里喝热薄荷茶清凉又暖身，很喜欢', salience: 8 }];
    },
  ]));
  assert.equal(resA2.outcome, 'completed');

  // Verify mat_body_dimensions warmed by temperatureDelta (240) & thirst dropped by 1500 (3000 -> 1500)
  const bodyA = db.prepare("SELECT thirst FROM mat_bodies WHERE personaId='actorA'").get();
  assert.equal(bodyA.thirst, 1500);
  const dimA = db.prepare("SELECT value FROM mat_body_dimensions WHERE personaId='actorA' AND kind='temperature'").get();
  assert.ok(dimA.value > 0, `expected warmed temperature > 0, got ${dimA.value}`);
  // Verify mat_effects never exposes recovery number
  const effectsJson = JSON.stringify(db.prepare("SELECT fact FROM mat_effects WHERE json_extract(fact,'$.type')='item.consumed'").all());
  assert.equal(effectsJson.includes('1500'), false);

  // Consecutive 3rd consumption triggers monotonous: true, and switching dish gives fresh tasteNote
  ms += 10_000;
  core.advance(Math.floor(ms / 1000));
  db.exec('BEGIN IMMEDIATE');
  db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES('tea-extra','dish.hot_mint_tea','热薄荷茶',1,0,NULL,'[]',NULL,'actorA',NULL,'{}',1),
          ('apple-dish','dish.baked_apple','香甜烤苹果',1,0,NULL,'[]',NULL,'actorA',NULL,'{}',1)`).run();
  db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags,recovery,quality,flavor,sensation,temperatureDelta)
    VALUES('tea-extra','water',1,2,2,'["dish"]',1500,'fine','["cool_mint","herbal"]','温热清冽',240),
          ('apple-dish','food',1,2,2,'["dish"]',1450,'fine','["sweet","caramelized"]','温热绵软',150)`).run();
  db.prepare(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions)
    VALUES('tea-extra','env:craft:tea-extra',1,?,'d1',2),('apple-dish','env:craft:apple-dish',1,?,'d2',2)`)
    .run(Math.floor(ms / 1000), Math.floor(ms / 1000));
  db.exec('COMMIT');

  const wakeA3 = core.signal({ personaId: 'actorA', sourceId: 'w-a3', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeA3));
  const monoReceipts = [];
  const resA3 = await core.run('actorA', makeHost([
    () => ['observe', {}],
    req => {
      const obs = result(req);
      return ['drink', { itemRef: obs.inventory.find(i => i.name === '热薄荷茶').itemRef }];
    },
    req => {
      monoReceipts.push(result(req));
      return ['observe', {}];
    },
    req => {
      const obs = result(req);
      return ['drink', { itemRef: obs.inventory.find(i => i.name === '热薄荷茶').itemRef }];
    },
    req => {
      monoReceipts.push(result(req));
      return ['observe', {}];
    },
    req => {
      const obs = result(req);
      return ['eat', { itemRef: obs.inventory.find(i => i.name === '香甜烤苹果').itemRef }];
    },
    req => {
      monoReceipts.push(result(req));
      return ['sleep', { duration: 120 }];
    },
  ]));
  assert.equal(resA3.outcome, 'completed');
  assert.equal(monoReceipts[0].monotonous, undefined);
  assert.equal(monoReceipts[1].monotonous, true);
  assert.match(monoReceipts[1].tasteNote, /相似的味道|发腻/);
  assert.equal(monoReceipts[2].monotonous, undefined);
  assert.match(monoReceipts[2].tasteNote, /不同风味|新鲜/);

  // Sleep consolidation crystallizes food preference into persona_cognitions
  ms += 40_000;
  core.advance(Math.floor(ms / 1000));
  const sleepCons = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      return {
        inputUnits: 120,
        outputUnits: 40,
        value: [sdk.assistantText(JSON.stringify({
          summary: '今天喝了热薄荷茶又吃了香甜烤苹果',
          tags: ['热薄荷茶', '香甜烤苹果', '饮食偏好'],
          cognitions: [
            { kind: 'preference', subject: 'self', value: '喜欢香甜烤苹果的焦糖果香，连喝热薄荷茶后换换口味很舒服', salience: 7, visibility: 'personal' },
          ],
        }))],
      };
    },
  });
  assert.equal(sleepCons.status, 'completed');
  const prefs = db.prepare("SELECT value FROM persona_cognitions WHERE personaId='actorA' AND kind='preference' AND status='active'").all();
  assert.ok(prefs.length >= 2);
});

test('R13-13 · ema-tools/6 strictly rejects text on non-note targets (cookware, bed, lamp, seat, planter, vessel) with INVALID_ARGUMENT, while ema-tools/5 stays compatible', t => {
  const f = craftFixture(t, {
    tick: localTick(2026, 6, 1, 10, 0),
    actors: [['pa', '小甲', ecologyCatalogVersion], ['p5', '小五', bionicCatalogVersion]],
  });
  const c6 = f.ctx('pa', 1);
  const c5 = f.ctx('p5', 1);

  // v6 in kitchen: cookware & vessel reject text with INVALID_ARGUMENT
  f.moveTo(c6, '小厨房');
  const kObs6 = f.obs(c6);
  const stove6 = kObs6.facilities.find(x => x.name === '海盐小灶台');
  const cookOpt = stove6.affordanceOptions.find(o => o.affordance === 'cook');
  const apple6 = kObs6.items.find(i => i.name === '一筐苹果');
  const cupWhite6 = kObs6.items.find(i => i.name === '白杯');
  const jug6 = kObs6.items.find(i => i.name === '玻璃水壶');

  assert.deepEqual(
    f.act(c6, 'use', { targetRef: stove6.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [apple6.itemRef], text: '不能传text' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );
  assert.deepEqual(
    f.act(c6, 'use', { targetRef: cupWhite6.itemRef, affordanceRef: cupWhite6.affordanceRef, inputRefs: [jug6.itemRef], text: '不能传text' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );

  // v6 in terrace: seat & planter reject text with INVALID_ARGUMENT
  f.moveTo(c6, '露台');
  const tObs6 = f.obs(c6);
  const bench6 = tObs6.facilities.find(x => x.name === '露台长椅');
  const plant6 = tObs6.items.find(i => i.name === '薄荷盆栽');
  assert.deepEqual(
    f.act(c6, 'use', { targetRef: bench6.facilityRef, affordanceRef: bench6.affordanceRef, inputRefs: [], text: '禁止文本' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );
  assert.deepEqual(
    f.act(c6, 'use', { targetRef: plant6.itemRef, affordanceRef: plant6.affordanceRef, inputRefs: [], text: '禁止文本' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );

  // v6 in bedroom: bed & lamp reject text with INVALID_ARGUMENT
  f.moveTo(c6, '书房');
  f.moveTo(c6, '阁楼卧室');
  const bObs6 = f.obs(c6);
  const bed6 = bObs6.facilities.find(x => x.template === 'bed');
  const lamp6 = bObs6.facilities.find(x => x.template === 'lamp');
  assert.deepEqual(
    f.act(c6, 'use', { targetRef: bed6.facilityRef, affordanceRef: bed6.affordanceRef, inputRefs: [], text: '禁止文本' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );
  assert.deepEqual(
    f.act(c6, 'use', { targetRef: lamp6.facilityRef, affordanceRef: lamp6.affordanceRef, inputRefs: [], text: '禁止文本' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );

  // v5 actor: cannot see cookware/shelf/noteboard v6 uses, rejects text/2-inputRefs, keeps normal v5 water/fill/lamp/remember working
  f.moveTo(c5, '小厨房');
  const kObs5 = f.obs(c5);
  const stove5 = kObs5.facilities.find(x => x.name === '海盐小灶台');
  assert.equal(stove5.uses, undefined);
  assert.equal(stove5.affordanceOptions, undefined);
  const cupWhite5 = kObs5.items.find(i => i.name === '白杯');
  const jug5 = kObs5.items.find(i => i.name === '玻璃水壶');
  assert.equal(f.act(c5, 'use', { targetRef: cupWhite5.itemRef, affordanceRef: cupWhite5.affordanceRef, inputRefs: [jug5.itemRef] }).visible.status, 'committed');
  assert.deepEqual(
    f.act(c5, 'use', { targetRef: cupWhite5.itemRef, affordanceRef: cupWhite5.affordanceRef, inputRefs: [jug5.itemRef], text: 'v5不允许' }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );
  assert.equal(f.act(c5, 'remember', { operation: 'store', kind: 'preference', subject: 'self', value: '喜欢凉白开' }).visible.status, 'remembered');
});

test('R13-14 · native shelf put/take (acceptTags=["book"], capacity=8, frees floor), leave_note & post_note asynchronous arrival-only discovery, and townWorld.view() projections', t => {
  const day1 = localTick(2026, 6, 1, 14, 0);
  const f = craftFixture(t, { tick: day1 });
  const ca = f.ctx('pa', 1);
  const cb = f.ctx('pb', 1);

  // pb goes to kitchen (away from study and square)
  f.moveTo(cb, '小厨房');

  // pa in study: take《潮池手记》and put onto 公共书架 (frees floor slot!)
  const sObs1 = f.obs(ca);
  const shelf = sObs1.facilities.find(x => x.name === '公共书架');
  const pool = sObs1.items.find(i => i.name === '《潮池手记》');
  const bread = sObs1.items.find(i => i.name === '奶油面包');
  assert.equal(f.act(ca, 'take', { itemRef: pool.itemRef }).visible.status, 'committed');
  assert.equal(f.act(ca, 'take', { itemRef: bread.itemRef }).visible.status, 'committed');

  const sObs2 = f.obs(ca);
  const shelf2 = sObs2.facilities.find(x => x.name === '公共书架');
  const heldPool = sObs2.inventory.find(i => i.name === '《潮池手记》');
  const heldBread = sObs2.inventory.find(i => i.name === '奶油面包');

  // Non-book (bread) rejected with INCOMPATIBLE
  assert.deepEqual(
    f.act(ca, 'put', { itemRef: heldBread.itemRef, destinationRef: shelf2.destinationRef }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  // Book put onto shelf succeeds!
  assert.equal(f.act(ca, 'put', { itemRef: heldPool.itemRef, destinationRef: shelf2.destinationRef }).visible.status, 'committed');
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE id='pool'").parentId, 'study-shelf');

  // pa leaves note on《潮池手记》via study-shelf
  const sObs3 = f.obs(ca);
  const shelf3 = sObs3.facilities.find(x => x.name === '公共书架');
  const poolOnShelf = sObs3.items.find(i => i.name === '《潮池手记》');
  const leaveOpt = shelf3.affordanceOptions.find(o => o.affordance === 'leave_note');
  const lnRes = f.act(ca, 'use', { targetRef: shelf3.facilityRef, affordanceRef: leaveOpt.affordanceRef, inputRefs: [poolOnShelf.itemRef], text: '寄居蟹那页很可爱' });
  assert.equal(lnRes.visible.status, 'committed');

  // pa moves to square and posts note on 公告留言板
  f.moveTo(ca, '露台');
  f.moveTo(ca, '潮池海岸');
  f.moveTo(ca, '灯塔广场');
  const sqObs = f.obs(ca);
  const board = sqObs.facilities.find(x => x.name === '灯塔公告留言板');
  const postOpt = board.affordanceOptions.find(o => o.affordance === 'post_note');
  const pnRes = f.act(ca, 'use', { targetRef: board.facilityRef, affordanceRef: postOpt.affordanceRef, inputRefs: [], text: '书架放了《潮池手记》' });
  assert.equal(pnRes.visible.status, 'committed');

  // Verify pb received ZERO private messages / notifications while in kitchen
  assert.equal(f.one("SELECT count(*) n FROM town_messages WHERE room='sess-pb'").n, 0);
  const pbKitchen = f.obs(cb);
  assert.equal(pbKitchen.facilities.some(x => x.notes?.length), false);

  // Verify townWorld.view() exposes shelf contents, cupboard contents, board notes, plant stage
  const mapView = f.tx(() => f.tw.view('pa', true));
  const shelfView = mapView.facilities.find(x => x.id === 'study-shelf');
  assert.equal(shelfView.occupied, 1);
  assert.equal(shelfView.capacity, 8);
  assert.deepEqual(shelfView.contents.map(c => c.name), ['《潮池手记》']);
  const boardView = mapView.facilities.find(x => x.id === 'square-board');
  assert.equal(boardView.occupied, 1);
  assert.equal(boardView.capacity, 16);
  assert.equal(boardView.notes.length, 1);
  assert.equal(boardView.notes[0].authorName, '同伴-' + createHash('sha256').update(JSON.stringify(['seaside-town-1', 'alias', 'pb'].slice(0, 2).concat(['pa']))).digest('hex').slice(0, 6));
  assert.equal(boardView.notes[0].text, '书架放了《潮池手记》');
  const plantView = mapView.items.find(x => x.id === 'plant');
  assert.ok(plantView.stage);

  // Next day: pb arrives at study and square -> observes notes locally!
  f.setTick(localTick(2026, 6, 2, 9, 0));
  const cb2 = f.ctx('pb', 2);
  f.moveTo(cb2, '书房');
  const pbStudy = f.obs(cb2);
  const pbPool = pbStudy.items.find(i => i.name === '《潮池手记》');
  assert.equal(pbPool.inside, '公共书架');
  assert.equal(pbPool.notes.length, 1);
  assert.equal(pbPool.notes[0].text, '寄居蟹那页很可爱');
  const pbShelf = pbStudy.facilities.find(x => x.name === '公共书架');
  assert.equal(pbShelf.notes.length, 1);

  f.moveTo(cb2, '露台');
  f.moveTo(cb2, '潮池海岸');
  f.moveTo(cb2, '灯塔广场');
  const pbSquare = f.obs(cb2);
  const pbBoard = pbSquare.facilities.find(x => x.name === '灯塔公告留言板');
  assert.equal(pbBoard.notes.length, 1);
  assert.equal(pbBoard.notes[0].text, '书架放了《潮池手记》');

  // Verify shelf full (8 books) rejects 9th with CONTAINER_FULL, and take frees slot
  f.tx(() => {
    for (let k = 1; k <= 7; k++) {
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?, 'book.custom', ?, 1, 0, NULL, '[]', NULL, NULL, 'study-shelf', '{}', 1)`).run(`b-fill-${k}`, `藏书-${k}`);
    }
  });
  const ca2 = f.ctx('pa', 2);
  f.moveTo(ca2, '潮池海岸');
  f.moveTo(ca2, '露台');
  f.moveTo(ca2, '书房');
  const windBook = f.obs(ca2).items.find(i => i.name === '《潮池手记》');
  assert.equal(f.act(ca2, 'take', { itemRef: windBook.itemRef }).visible.status, 'committed');
  // Put back into now-7/8 shelf -> succeeds (8/8)
  const s8 = f.obs(ca2);
  assert.equal(f.act(ca2, 'put', { itemRef: s8.inventory.find(i => i.name === '《潮池手记》').itemRef, destinationRef: s8.facilities.find(x => x.name === '公共书架').destinationRef }).visible.status, 'committed');
  // Build/give 9th book in hand -> CONTAINER_FULL
  f.tx(() => {
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('b-9','book.custom','第九本书',1,0,NULL,'[]',NULL,'pa',NULL,'{}',1)`).run();
  });
  const s9 = f.obs(ca2);
  assert.deepEqual(
    f.act(ca2, 'put', { itemRef: s9.inventory.find(i => i.name === '第九本书').itemRef, destinationRef: s9.facilities.find(x => x.name === '公共书架').facilityRef }).visible,
    { status: 'rejected', reasonCode: 'CONTAINER_FULL' }
  );
});

test('R13-15 · full seaside day E2E via openTown + synthetic SDK: rainy morning -> afternoon mint harvest & hot tea -> dry evening bench focus -> night shelf leave_note', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-seaside-day-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'town.sqlite');

  let worldSec = localTick(2026, 6, 1, 6, 0);
  let hostMs = worldSec * 1000;
  const headers = { 'content-type': 'application/json' };
  const replyQueue = [];

  const api = openTown({
    file,
    projectId: 'seaside-day',
    world: seaside,
    card,
    sdk,
    automatic: false,
    bodyRule: 2,
    catalogVersion: ecologyCatalogVersion,
    clock: () => hostMs,
    worldClock: () => worldSec,
    authorized: () => true,
    generate: async ({ wire, permit }) => {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const req = JSON.parse(wire);
      const step = replyQueue.shift();
      assert.ok(step, 'unexpected generate call');
      const value = step(req);
      return { inputUnits: 120, outputUnits: 30, value: Array.isArray(value) ? value : [value] };
    },
  });
  t.after(() => api.close());

  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  const created = (await api.handle({
    method: 'POST', path: '/town/create', headers,
    body: { requestId: randomUUID(), version: st0.version, id: 'atori', name: '亚托莉', address: '主人', profile: '喜欢泡薄荷茶和在露台看海', training: '', avatar: '' },
  })).body;
  const session = created.people[0].session;

  // Enable ecology + craft on this fresh town via staged upgrade previews
  const raw = new DatabaseSync(file);
  try {
    raw.exec('BEGIN IMMEDIATE');
    const ecoPlan = previewEcologyUpgrade({ db: raw, projectId: 'seaside-day', worldInstanceId: 'seaside-town-1' });
    applyEcologyUpgrade({ db: raw, projectId: 'seaside-day', worldInstanceId: 'seaside-town-1', approval: ecoPlan.approval, ms: hostMs });
    const craftPlan = previewCraftUpgrade({ db: raw, projectId: 'seaside-day', worldInstanceId: 'seaside-town-1' });
    applyCraftUpgrade({ db: raw, projectId: 'seaside-day', worldInstanceId: 'seaside-town-1', approval: craftPlan.approval, ms: hostMs });
    // Morning rain [05:30, 07:00) -> wets bench & feeds mint plant moisture (+375)
    applyWeatherSpan(raw, { effectId: 'morning-rain', kind: 'rain', startAt: localTick(2026, 6, 1, 6, 0), endAt: localTick(2026, 6, 1, 8, 0), active: true, at: worldSec });
    raw.exec('COMMIT');
  } finally {
    raw.close();
  }

  const sendMsg = async text => {
    const st = (await api.handle({ method: 'GET', path: '/town/state' })).body;
    await api.handle({ method: 'POST', path: '/town/message', headers, body: { requestId: randomUUID(), version: st.version, room: session, text, mention: null } });
  };

  // 1) 07:30 morning after rain: check wet terrace bench & hydrated mint, then return to study
  worldSec = localTick(2026, 6, 1, 8, 15);
  hostMs += 1000;
  await sendMsg('早上去露台看看雨后的椅子和薄荷');
  replyQueue.push(
    req => tool('move', { destinationRef: data(req).scene.destinations.find(d => d.name.includes('露台')).destinationRef }),
    req => {
      const sc = result(req).scene;
      assert.equal(sc.facilities.find(x => x.name === '露台长椅').surface, 'wet');
      assert.equal(sc.items.find(x => x.name === '薄荷盆栽').hydrated, true);
      return tool('move', { destinationRef: sc.destinations.find(d => d.name.includes('书房')).destinationRef });
    },
    () => sdk.assistantText('露台长椅还湿着，薄荷已经喝饱水啦。'),
  );
  assert.equal(await api.pulse(false), 'completed');

  // 2) 16:30 afternoon: harvest mint -> kitchen -> brew 热薄荷茶 -> drink 1 portion (leaves 1 portion)
  worldSec = localTick(2026, 6, 1, 17, 0);
  hostMs += 1000;
  await sendMsg('去露台摘点薄荷回厨房煮热薄荷茶吧');
  replyQueue.push(
    req => tool('move', { destinationRef: data(req).scene.destinations.find(d => d.name.includes('露台')).destinationRef }),
    req => {
      const plant = result(req).scene.items.find(x => x.name === '薄荷盆栽');
      assert.equal(plant.stage, 'harvestable');
      return tool('use', { targetRef: plant.itemRef, affordanceRef: plant.affordanceOptions.find(o => o.affordance === 'harvest').affordanceRef, inputRefs: [] });
    },
    () => tool('observe', {}),
    req => tool('move', { destinationRef: result(req).destinations.find(d => d.name.includes('小厨房')).destinationRef }),
    req => {
      const sc = result(req).scene;
      const kettle = sc.facilities.find(x => x.name === '陶土茶壶');
      const mint = sc.inventory.find(x => x.name === '新鲜薄荷叶');
      const water = sc.items.find(x => x.name === '饮水桶');
      return tool('use', {
        targetRef: kettle.facilityRef,
        affordanceRef: kettle.affordanceOptions.find(o => o.affordance === 'brew').affordanceRef,
        inputRefs: [mint.itemRef, water.itemRef],
      });
    },
    req => {
      const res = result(req);
      assert.equal(res.output.name, '热薄荷茶');
      return tool('drink', { itemRef: res.output.itemRef });
    },
    () => sdk.assistantText('热薄荷茶煮好喝完一半啦，剩下一半留着。'),
  );
  assert.equal(await api.pulse(false), 'completed');

  // 3) 18:30 evening: terrace bench has dried! Sit on bench & focus on sea
  worldSec = localTick(2026, 6, 1, 18, 45);
  hostMs += 1000;
  await sendMsg('现在露台应该干了，去坐着看会儿海');
  replyQueue.push(
    req => tool('move', { destinationRef: data(req).scene.destinations.find(d => d.name.includes('露台')).destinationRef }),
    req => {
      const sc = result(req).scene;
      const bench = sc.facilities.find(x => x.name === '露台长椅');
      assert.equal(bench.surface, undefined);
      return tool('use', { targetRef: bench.facilityRef, affordanceRef: bench.affordanceRef, inputRefs: [] });
    },
    () => tool('observe', {}),
    req => {
      const sea = result(req).sights.find(x => x.name === '海面');
      return tool('focus', { targetRef: sea.sightRef, duration: 120 });
    },
    () => sdk.assistantText('傍晚坐在干爽的长椅上看海真舒服。'),
  );
  assert.equal(await api.pulse(false), 'completed');

  // Finish focus by advancing 120s
  worldSec += 130;
  hostMs += 1000;
  await api.pulse(false);

  // 4) 20:00 night: return to study, put book on shelf & leave note
  worldSec = localTick(2026, 6, 1, 19, 20);
  hostMs += 1000;
  await sendMsg('回书房把《潮池手记》放上书架并夹张纸条');
  replyQueue.push(
    req => tool('move', { destinationRef: data(req).scene.destinations.find(d => d.name.includes('书房')).destinationRef }),
    req => tool('take', { itemRef: result(req).scene.items.find(x => x.name === '《潮池手记》').itemRef }),
    () => tool('observe', {}),
    req => {
      const obs = result(req);
      const shelf = obs.facilities.find(x => x.name === '公共书架');
      const book = obs.inventory.find(x => x.name === '《潮池手记》');
      return tool('put', { itemRef: book.itemRef, destinationRef: shelf.destinationRef });
    },
    () => tool('observe', {}),
    req => {
      const obs = result(req);
      const shelf = obs.facilities.find(x => x.name === '公共书架');
      const book = obs.items.find(x => x.name === '《潮池手记》');
      return tool('use', {
        targetRef: shelf.facilityRef,
        affordanceRef: shelf.affordanceOptions.find(o => o.affordance === 'leave_note').affordanceRef,
        inputRefs: [book.itemRef],
        text: '今晚海面很平静',
      });
    },
    () => sdk.assistantText('书上架并留好纸条了。'),
  );
  assert.equal(await api.pulse(false), 'completed');

  const finalState = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(finalState.fault, false);
  const shelfFinal = finalState.world.facilities.find(x => x.id === 'study-shelf');
  assert.equal(shelfFinal.occupied, 1);
  assert.deepEqual(shelfFinal.contents.map(c => c.name), ['《潮池手记》']);
});

test('R13-16 · --entities -> --ecology -> --craft serial upgrade via CLI & openTown, idempotency, FK integrity, and 7-day offline fast-forward with 0 extra gate_attempt', async t => {
  const home = mkdtempSync(join(tmpdir(), 'ema-r13-craft-cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const penguinHome = join(home, '.penguin/data');
  const projectId = 'default_project';
  const agentId = 'ema_leader';
  const worldInstanceId = 'seaside-town-1';
  const scopeHash = createHash('sha256').update(JSON.stringify([penguinHome, projectId, agentId])).digest('hex').slice(0, 24);
  const folder = join(home, '.local/share/ema-friends', scopeHash);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'town.sqlite');
  const env = { ...process.env, HOME: home, PENGUIN_HOME: penguinHome };

  let worldSec = localTick(2026, 6, 1, 10, 0);
  let hostMs = worldSec * 1000;
  const headers = { 'content-type': 'application/json' };

  // Start a fresh 0.5.18 town with ema-tools/5 role
  let api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
  });
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  await api.handle({
    method: 'POST', path: '/town/create', headers,
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  await api.close();

  // Verify --craft refuses before --ecology
  assert.throws(() => execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--craft'], { env, encoding: 'utf8', stdio: 'pipe' }));

  // 1) --entities CLI + apply
  const entPreview = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--entities'], { env, encoding: 'utf8' }));
  assert.equal(entPreview.status, 'preview');
  const entStage = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--entities', '--stage', entPreview.approval], { env, encoding: 'utf8' }));
  assert.equal(entStage.status, 'staged');
  assert.equal(existsSync(join(folder, 'seaside-r13-entities.json')), true);

  // 2) Apply --entities via openTown, then --ecology CLI + apply
  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    entitiesApproval: entPreview.approval,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
  });
  await api.close();

  const ecoPreview = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--ecology'], { env, encoding: 'utf8' }));
  assert.equal(ecoPreview.status, 'preview');
  const ecoStage = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--ecology', '--stage', ecoPreview.approval], { env, encoding: 'utf8' }));
  assert.equal(ecoStage.status, 'staged');

  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    ecologyApproval: ecoPreview.approval,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
  });
  await api.close();

  // 3) --craft CLI preview & --stage
  const craftPreview = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--craft'], { env, encoding: 'utf8' }));
  assert.equal(craftPreview.status, 'preview');
  assert.equal(craftPreview.catalog, 'ema-tools/6');
  assert.ok(craftPreview.items.includes('cookbook'));
  const craftStage = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--craft', '--stage', craftPreview.approval], { env, encoding: 'utf8' }));
  assert.equal(craftStage.status, 'staged');
  assert.equal(existsSync(join(folder, 'seaside-r13-craft.json')), true);

  // 4) Apply --craft via openTown
  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: ecologyCatalogVersion,
    craftApproval: craftPreview.approval,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
  });
  const stAfter = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(stAfter.fault, false);
  await api.close();

  // CLI re-check sees applied
  const craftApplied = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--craft'], { env, encoding: 'utf8' }));
  assert.deepEqual(craftApplied, { status: 'applied', approval: craftPreview.approval });

  // Verify DB state & FK integrity
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(raw.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(raw.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(raw.prepare("SELECT toolCatalogVersion FROM people WHERE personaId='aa'").get().toolCatalogVersion, ecologyCatalogVersion);
    assert.equal(raw.prepare("SELECT defId FROM world_entities WHERE id='cookbook'").get().defId, 'book.seaside_cookbook');
    assert.equal(raw.prepare("SELECT parentId FROM world_entities WHERE id='dried-fish'").get().parentId, 'cupboard');
    assert.equal(raw.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='kitchen-stove'").get().affordances, '["cook","discard"]');
    assert.equal(raw.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='tea-kettle'").get().affordances, '["brew","discard"]');
  } finally {
    raw.close();
  }

  // 5) 7-day unmanned fast-forward + reopen: zero extra gate_attempt!
  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: ecologyCatalogVersion,
    craftApproval: craftPreview.approval,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
  });
  worldSec += 7 * 86400;
  hostMs += 60000;
  await api.pulse(true);
  const stDay8 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(stDay8.fault, false);
  assert.equal(stDay8.shared.attempts, 0);
  await api.close();

  const raw2 = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(raw2.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
    assert.equal(raw2.prepare('PRAGMA foreign_key_check').get(), undefined);
  } finally {
    raw2.close();
  }
});

test('R13-17 · chained CLI --entities -> --ecology -> --craft staging from 0.5.18 (with seaside-r13-living) and single-boot atomic openTown landing', async t => {
  const home = mkdtempSync(join(tmpdir(), 'ema-r13-craft-chained-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const penguinHome = join(home, '.penguin/data');
  const projectId = 'default_project';
  const agentId = 'ema_leader';
  const worldInstanceId = 'seaside-town-1';
  const scopeHash = createHash('sha256').update(JSON.stringify([penguinHome, projectId, agentId])).digest('hex').slice(0, 24);
  const folder = join(home, '.local/share/ema-friends', scopeHash);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'town.sqlite');
  const env = { ...process.env, HOME: home, PENGUIN_HOME: penguinHome };

  let worldSec = localTick(2026, 6, 1, 10, 0);
  let hostMs = worldSec * 1000;
  const headers = { 'content-type': 'application/json' };

  // Boot a real town to seed core/social/cognition/room tables, then convert to 0.5.18 legacy schema with seaside-r13-living applied
  let api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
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
      DROP TABLE IF EXISTS world_notes;
      DROP TABLE IF EXISTS world_surface_states;
      DROP TABLE IF EXISTS world_weather_spans;
      DROP TABLE IF EXISTS world_place_environment;
      DROP TABLE IF EXISTS town_environment_config;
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

      CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
        at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT;
    `);

    for (const e of ents) {
      const f = facs.get(e.id);
      const o = origs.get(e.id);
      const c = conts.get(e.id);
      if (f) {
        const legacyAffordances = ['study-shelf', 'kitchen-stove', 'tea-kettle', 'square-board'].includes(e.id) ? '[]' : f.affordances;
        raw.prepare('INSERT INTO world_facilities VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(e.id, e.name, e.placeId, f.template, f.capacity, legacyAffordances, e.state, e.rule, f.source, e.revision);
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
    raw.prepare('INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)')
      .run('seaside-r13-living', 'a'.repeat(64), worldSec, hostMs, 1, 0);
    raw.exec('COMMIT');
  } catch (e) {
    if (raw.isTransaction) raw.exec('ROLLBACK');
    throw e;
  } finally {
    raw.close();
  }

  const runCli = (...cliArgs) => execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), ...cliArgs], { env, encoding: 'utf8', stdio: 'pipe' });

  // Without staged entities approval, both --ecology and --craft must fail
  assert.throws(() => runCli('--ecology'));
  assert.throws(() => runCli('--craft'), /ENTITIES_UPGRADE_REQUIRED/);

  const entRequest = join(folder, 'seaside-r13-entities.json');
  writeFileSync(entRequest, JSON.stringify({ approval: 'c'.repeat(64), expires: Date.now() - 1000 }), { flag: 'wx', mode: 0o600 });
  assert.throws(() => runCli('--ecology'));
  assert.throws(() => runCli('--craft'), /ENTITIES_UPGRADE_REQUIRED/);
  rmSync(entRequest);

  // 1) Stage --entities
  const entPreview = JSON.parse(runCli('--entities'));
  assert.equal(entPreview.status, 'preview');
  assert.equal(entPreview.needsMigration, true);
  const entStage = JSON.parse(runCli('--entities', '--stage', entPreview.approval));
  assert.equal(entStage.status, 'staged');

  // Without staged ecology approval (or with expired ecology approval), --craft must fail with ECOLOGY_UPGRADE_REQUIRED
  assert.throws(() => runCli('--craft'), /ECOLOGY_UPGRADE_REQUIRED/);
  const ecoRequest = join(folder, 'seaside-r13-ecology.json');
  writeFileSync(ecoRequest, JSON.stringify({ approval: 'b'.repeat(64), expires: Date.now() - 1000 }), { flag: 'wx', mode: 0o600 });
  assert.throws(() => runCli('--craft'), /ECOLOGY_UPGRADE_REQUIRED/);
  rmSync(ecoRequest);

  // 2) Stage --ecology (chained read-only preview over staged entities approval)
  const ecoPreview = JSON.parse(runCli('--ecology'));
  assert.equal(ecoPreview.status, 'preview');
  assert.equal(ecoPreview.catalog, 'ema-tools/5');
  const ecoStage = JSON.parse(runCli('--ecology', '--stage', ecoPreview.approval));
  assert.equal(ecoStage.status, 'staged');

  // 3) Stage --craft (chained read-only preview over staged entities + ecology approvals)
  const craftPreview = JSON.parse(runCli('--craft'));
  assert.equal(craftPreview.status, 'preview');
  assert.equal(craftPreview.catalog, 'ema-tools/6');
  assert.ok(craftPreview.items.includes('cookbook'));
  const craftStage = JSON.parse(runCli('--craft', '--stage', craftPreview.approval));
  assert.equal(craftStage.status, 'staged');

  // Live DB must remain untouched before openTown
  const preCheck = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(preCheck.prepare("SELECT 1 FROM sqlite_schema WHERE name='world_entities'").get(), undefined);
    assert.equal(preCheck.prepare("SELECT 1 FROM sqlite_schema WHERE name='town_environment_config'").get(), undefined);
  } finally {
    preCheck.close();
  }

  // 4) Single atomic openTown landing of all 3 staged approvals
  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: ecologyCatalogVersion,
    entitiesApproval: entPreview.approval,
    ecologyApproval: ecoPreview.approval,
    craftApproval: craftPreview.approval,
    clock: () => hostMs, worldClock: () => worldSec, authorized: () => true,
  });
  const stAfter = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(stAfter.fault, false);
  assert.equal(stAfter.world.environment?.enabled, true);
  assert.equal(stAfter.shared.attempts, 0);
  await api.close();

  // Verify DB state, integrity, FK & CLI applied checks
  const postCheck = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(postCheck.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(postCheck.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(postCheck.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
    assert.equal(postCheck.prepare("SELECT toolCatalogVersion FROM people WHERE personaId='aa'").get().toolCatalogVersion, ecologyCatalogVersion);
    assert.equal(postCheck.prepare("SELECT defId FROM world_entities WHERE id='cookbook'").get().defId, 'book.seaside_cookbook');
    assert.equal(postCheck.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='kitchen-stove'").get().affordances, '["cook","discard"]');
    assert.equal(postCheck.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='tea-kettle'").get().affordances, '["brew","discard"]');
    assert.equal(postCheck.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='study-shelf'").get().affordances, '["leave_note"]');
    assert.equal(postCheck.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='square-board'").get().affordances, '["post_note"]');
  } finally {
    postCheck.close();
  }

  assert.deepEqual(JSON.parse(runCli('--entities')), { status: 'applied', approval: entPreview.approval });
  assert.deepEqual(JSON.parse(runCli('--ecology')), { status: 'applied', approval: ecoPreview.approval });
  assert.deepEqual(JSON.parse(runCli('--craft')), { status: 'applied', approval: craftPreview.approval });
});

test('EO-03 · tea-kettle pure water brew -> 温热白开水 (1-input & multi-input, cold warmth, refilled vessel brew)', t => {
  const startTick = localTick(2026, 6, 1, 10, 0);
  const f = craftFixture(t, { tick: startTick });
  const ca = f.ctx('pa', 1);

  f.moveTo(ca, '露台');
  f.moveTo(ca, '小厨房');
  // Apply rain so drinking 温热白开水 outdoors on terrace triggers cold/rain warmth recovery
  f.tx(() => applyWeatherSpan(f.db, {
    effectId: 'rain-eo03',
    sourceId: 'seaside-weather-front',
    kind: 'rain',
    startAt: startTick - 600,
    endAt: startTick + 3600,
    active: true,
    at: startTick,
  }));

  // Seed a 1-portion 补给饮用水 via restock()
  assert.equal(f.act(ca, 'drink', { itemRef: f.obs(ca).items.find(i => i.name === '饮水桶').itemRef }).visible.portions, 95);
  f.tx(() => assert.deepEqual(f.tw.restock({ requestId: 'r-eo03', version: 1 }), { food: 0, water: 1 }));

  // 1) Single-input 补给饮用水 in 陶土茶壶 -> 温热白开水
  const o1 = f.obs(ca);
  const kettle1 = o1.facilities.find(x => x.name === '陶土茶壶');
  const brewOpt1 = kettle1.affordanceOptions.find(o => o.affordance === 'brew');
  assert.equal(brewOpt1.minInputs, 1);
  const supply1 = o1.items.find(i => i.name === '补给饮用水');
  const warmRes1 = f.act(ca, 'use', { targetRef: kettle1.facilityRef, affordanceRef: brewOpt1.affordanceRef, inputRefs: [supply1.itemRef] });
  assert.equal(warmRes1.visible.status, 'committed');
  assert.equal(warmRes1.visible.output.name, '温热白开水');
  assert.equal(warmRes1.visible.output.kind, 'water');
  assert.equal(warmRes1.visible.output.quality, 'normal');
  assert.equal(warmRes1.visible.output.portions, 1);
  const warmEntity = f.one("SELECT id, defId FROM world_entities WHERE defId='dish.warm_water'");
  assert.equal(warmEntity.defId, 'dish.warm_water');

  // Drinking 温热白开水 on rainy terrace gives warming effect & raises temperature dimension
  f.moveTo(ca, '露台');
  const tempBefore = f.one("SELECT value FROM mat_body_dimensions WHERE personaId='pa' AND kind='temperature'").value;
  f.setTick(startTick + 30);
  const drinkWarm = f.act(ca, 'drink', { itemRef: f.obs(ca).inventory.find(i => i.name === '温热白开水').itemRef });
  assert.equal(drinkWarm.visible.status, 'committed');
  assert.equal(drinkWarm.visible.warmth, 'warming');
  const tempAfter = f.one("SELECT value FROM mat_body_dimensions WHERE personaId='pa' AND kind='temperature'").value;
  assert.ok(tempAfter > tempBefore);
  f.moveTo(ca, '小厨房');

  // 2) Multi-input pure water [waterBucket, jug] in 陶土茶壶 -> 温热白开水
  const o2 = f.obs(ca);
  const kettle2 = o2.facilities.find(x => x.name === '陶土茶壶');
  const brewOpt2 = kettle2.affordanceOptions.find(o => o.affordance === 'brew');
  const water2 = o2.items.find(i => i.name === '饮水桶');
  const jug2 = o2.items.find(i => i.name === '玻璃水壶');
  const warmRes2 = f.act(ca, 'use', { targetRef: kettle2.facilityRef, affordanceRef: brewOpt2.affordanceRef, inputRefs: [water2.itemRef, jug2.itemRef] });
  assert.equal(warmRes2.visible.status, 'committed');
  assert.equal(warmRes2.visible.output.name, '温热白开水');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions, 1);

  // 3) Drain 玻璃水壶 to 0, refill from 饮水桶, then brew 温热白开水 from refilled 玻璃水壶
  const o3 = f.obs(ca);
  const kettle3 = o3.facilities.find(x => x.name === '陶土茶壶');
  const brewOpt3 = kettle3.affordanceOptions.find(o => o.affordance === 'brew');
  const jug3 = o3.items.find(i => i.name === '玻璃水壶');
  assert.equal(f.act(ca, 'use', { targetRef: kettle3.facilityRef, affordanceRef: brewOpt3.affordanceRef, inputRefs: [jug3.itemRef] }).visible.output.name, '温热白开水');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions, 0);

  const o4 = f.obs(ca);
  const jug4 = o4.items.find(i => i.name === '玻璃水壶');
  const water4 = o4.items.find(i => i.name === '饮水桶');
  assert.equal(f.act(ca, 'use', { targetRef: jug4.itemRef, affordanceRef: jug4.affordanceRef, inputRefs: [water4.itemRef] }).visible.portions, 1);

  const o5 = f.obs(ca);
  const kettle5 = o5.facilities.find(x => x.name === '陶土茶壶');
  const brewOpt5 = kettle5.affordanceOptions.find(o => o.affordance === 'brew');
  const jug5 = o5.items.find(i => i.name === '玻璃水壶');
  const warmRes5 = f.act(ca, 'use', { targetRef: kettle5.facilityRef, affordanceRef: brewOpt5.affordanceRef, inputRefs: [jug5.itemRef] });
  assert.equal(warmRes5.visible.status, 'committed');
  assert.equal(warmRes5.visible.output.name, '温热白开水');

  // 4) Direct evaluateCraft unit checks for pure water vs stove vs no-water kettle
  assert.equal(evaluateCraft({
    applianceId: 'tea-kettle', affordance: 'brew',
    items: [{ id: 'w1', defId: 'water.bucket', name: '饮水桶', availablePortions: 1 }],
  }).recipeId, 'warm_boiled_water');
  assert.deepEqual(evaluateCraft({
    applianceId: 'tea-kettle', affordance: 'brew',
    items: [{ id: 'a1', defId: 'food.apple_basket', name: '一筐苹果', availablePortions: 1 }],
  }), { ok: false, reasonCode: 'INCOMPATIBLE' });
  assert.deepEqual(evaluateCraft({
    applianceId: 'kitchen-stove', affordance: 'cook',
    items: [{ id: 'w1', defId: 'water.bucket', name: '饮水桶', availablePortions: 1 }],
  }), { ok: false, reasonCode: 'INCOMPATIBLE' });
});
