import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { material } from '../src/material.mjs';
import { delivery } from '../src/delivery.mjs';
import { createWorld } from '../src/world.mjs';
import { bindWorldPack } from '../src/world-pack-context.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';
import { createCatalogRegistry, getDef, resolveDefId, ingredientCatalogList } from '../src/item-catalog.mjs';
import { createCraftEvaluator } from '../src/craft-recipes.mjs';
import {
  ensureSystemFixtures, ensureSquareSystemFixtures, isProtectedEntity, checkEntityRemovable, detachPublicEntity, publicFacilities, spawnWorldEntity,
} from '../src/object-rules.mjs';

// Bind a synthetic manifest directly: this exercises the kernel independent of the loader and SDK.
function freeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
}
const def = (defId, kind, name, tags, more = {}) => ({ defId, kind, name, tags, salienceTier: 2, affordances: [], ...more });
const pack = freeze({
  id: 'test.orbit', places: [
    { id: 'lab', name: '回路间', regionId: 'station', sheltered: true, neighbors: ['hall'] },
    { id: 'hall', name: '舱门', regionId: 'station', sheltered: true, neighbors: ['lab'] },
  ],
  regions: [{ id: 'station', name: '环站', allowedNeighbors: ['station'], availableSights: [] }], sights: [],
  environment: { enabled: false, cycleMode: 'perpetual_day', weatherKinds: [] }, ecology: { spawnPool: [] },
  catalog: {
    templates: ['workbench', 'lamp', 'bulletin'], tagGroups: { copper: ['conductor'] },
    defs: [
      def('fixture.bench', 'fixture', '焊接台', [], { template: 'workbench', affordances: ['assemble', 'refine'] }),
      def('fixture.notice', 'fixture', '公示屏', [], { template: 'bulletin' }),
      def('fixture.glow', 'fixture', '应急灯', [], { template: 'lamp', affordances: ['switch_off'] }),
      def('part.wire', 'material', '铜丝', ['copper'], { consumable: { kind: 'ingredient', portions: 4, total: 4 } }),
      def('part.base', 'item', '基板', ['base']), def('part.chip', 'item', '芯片', ['chip']),
      def('part.dust', 'material', '晶粉', ['dust'], { consumable: { kind: 'ingredient', portions: 1, total: 1 } }),
    ],
    systemFixtures: [
      { id: 'notices', defId: 'fixture.notice', name: '公示屏', placeId: 'lab', role: 'bulletin' },
      { id: 'glow', defId: 'fixture.glow', name: '应急灯', placeId: 'lab', role: 'eternal_lamp', lit: true },
    ], protectedEntityIds: ['locked'],
  },
  recipes: [
    { id: 'recipe.chip', name: '焊接', applianceTemplates: ['workbench'], affordance: 'assemble', durationSec: 30,
      minInputs: 2, maxInputs: 5, requiredTags: ['base', 'conductor'], outputDefId: 'part.chip', outputPortions: 1, flavorTags: [] },
    { id: 'recipe.dust', name: '磨粉', applianceTemplates: ['workbench'], affordance: 'refine', durationSec: 10,
      minInputs: 1, maxInputs: 1, requiredTags: ['chip'], outputDefId: 'part.dust', outputPortions: 2, flavorTags: [] },
  ],
});

function fixture(t, manifest = pack, file = ':memory:') {
  const store = openStore({ file, projectId: 'demo', worldInstanceId: 'station', clock: () => 1000 });
  t.after(store.close);
  const { db, tx } = store;
  bindWorldPack(db, manifest);
  db.exec(`CREATE TABLE IF NOT EXISTS world_clock(tick INTEGER NOT NULL);
    INSERT INTO world_clock SELECT 1200 WHERE NOT EXISTS(SELECT 1 FROM world_clock)`);
  const clock = () => db.prepare('SELECT tick FROM world_clock').get().tick;
  const at = clock();
  let seq = 0;
  const people = runtime(store);
  const deps = { ...store, person: people.person, clock };
  const { publish } = delivery(deps);
  const body = material({ ...deps, publish });
  const world = createWorld({ ...deps, body, publish, authorize: c => !!people.person(c.personaId)?.enabled });
  const fresh = !db.prepare('SELECT 1 FROM world_seed').get();
  if (fresh) {
    const actors = ['one', 'two'].map(personaId => ({ personaId, placeId: 'lab' }));
    for (const { personaId } of actors) people.register({ personaId, profile: 'test', tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion });
    world.seed({ places: pack.places, actors, items: [], facilities: [
      { id: 'bench', defId: 'fixture.bench', name: '焊接台', placeId: 'lab', template: 'workbench' },
    ] });
    tx(() => {
      assert.deepEqual(ensureSystemFixtures(db, manifest, at).ensured, ['notices', 'glow']);
      assert.deepEqual(ensureSquareSystemFixtures(db, at).ensured, []);
      for (const [id, defId] of [['wire', 'part.wire'], ['base', 'part.base'], ['locked', 'part.base']]) {
        spawnWorldEntity(db, { id, defId, name: id === 'locked' ? '保留基板' : undefined, placeId: 'lab', sourceEvent: `env:seed:${id}`, at });
      }
    });
  }
  const actor = personaId => ({ personaId, worldInstanceId: store.worldInstanceId, turnId: `turn-${personaId}-${fresh}`,
    rootEventId: 'root', permissionVersion: 1, runtimeGeneration: 1, leaseId: 'L', attemptId: 'A', expiresAt: 60000, perceptionV8: true });
  const act = (name, args, callId = `call-${++seq}`, who = 'one', beforeCommit) => world.dispatch(actor(who), { name, args, callId }, beforeCommit);
  const observe = (who = 'one') => act('observe', {}, undefined, who).visible;
  return { db, tx, observe, act, close: store.close, advance: seconds => tx(() => db.prepare('UPDATE world_clock SET tick=tick+?').run(seconds)) };
}

test('R16-03 · pack-specific immutable definitions, tag groups, bounded recipes and no seaside fallback', () => {
  const cat = createCatalogRegistry(pack);
  assert.equal(cat.getDef('ingredient.tomato'), null);
  assert.equal(cat.resolveDefId({ id: 'bread' }), 'item.custom');
  assert.equal(cat.resolveDefId({ template: 'workbench' }), 'fixture.bench');
  assert.equal(cat.visualCategoryOf('part.wire'), 'ingredients');
  assert.deepEqual(cat.expandCulinaryTags(['copper']), ['conductor']);
  assert.throws(() => cat.expandCulinaryTags(['fruit']), /INVALID_ARGUMENT/);
  assert.ok(Object.isFrozen(cat.getDef('fixture.bench').fixture.affordances));
  assert.equal(ingredientCatalogList().length, 90);
  const evaluate = createCraftEvaluator(pack);
  const wire = { id: 'w', defId: 'part.wire', availablePortions: 4 };
  const base = { id: 'b', defId: 'part.base', availablePortions: 1 };
  const cmd = { applianceTemplate: 'workbench', affordance: 'assemble', items: [base, wire, wire, wire, wire] };
  assert.equal(evaluate(cmd).output.defId, 'part.chip');
  assert.equal(evaluate({ ...cmd, applianceTemplate: 'cookware_pan' }).ok, false);
  assert.equal(evaluate({ ...cmd, items: [wire, base, base] }).reasonCode, 'INSUFFICIENT_QUANTITY');
  assert.equal(evaluate({ ...cmd, items: [...cmd.items, wire] }).reasonCode, 'INVALID_ARGUMENT');
  assert.equal(evaluate({ ...cmd, items: [wire] }).ok, false);
});

function instantPack() {
  const instant = structuredClone(pack);
  for (const recipe of instant.recipes) recipe.durationSec = 0;
  return freeze(instant);
}

function assemble(view) {
  const station = view.facilities.find(f => f.template === 'workbench');
  return { targetRef: station.facilityRef, affordanceRef: station.affordanceRef,
    inputRefs: ['基板', '铜丝'].map(name => view.items.find(i => i.name === name).itemRef) };
}

function collect(view) {
  const station = view.facilities.find(f => f.template === 'workbench');
  const option = station.affordanceOptions.find(o => o.affordance === 'collect');
  assert.deepEqual([option.minInputs, option.maxInputs], [0, 0]);
  return { targetRef: station.facilityRef, affordanceRef: option.affordanceRef, inputRefs: [] };
}

test('R16-03 · tools/8 kernel uses only local references, debits once, supports plain and stack outputs', t => {
  const { db, act, observe } = fixture(t, instantPack());
  assert.equal(getDef('part.wire', db).name, '铜丝');
  assert.equal(getDef('part.wire'), null);
  assert.notEqual(resolveDefId({ id: 'bread' }, db), resolveDefId({ id: 'bread' }));
  assert.equal(isProtectedEntity(db, 'town-bulletin'), false);
  assert.equal(checkEntityRemovable(db, 'glow').reasonCode, 'PROTECTED_ENTITY');
  assert.equal(checkEntityRemovable(db, 'locked').reasonCode, 'PROTECTED_ENTITY');
  const view = observe();
  assert.doesNotMatch(JSON.stringify(view), /海边|广场|recipe.chip|part.chip|芯片|conductor/);
  assert.equal(view.facilities.find(f => f.template === 'lamp').affordanceRef, undefined);
  const station = view.facilities.find(f => f.template === 'workbench');
  const wire = view.items.find(i => i.name === '铜丝').itemRef;
  const base = view.items.find(i => i.name === '基板').itemRef;
  const args = { targetRef: station.facilityRef, affordanceRef: station.affordanceRef, inputRefs: [base, wire, wire, wire, wire] };
  assert.equal(act('use', { ...args, inputRefs: [view.items.find(i => i.name === '保留基板').itemRef, wire] }).visible.reasonCode, 'INCOMPATIBLE');
  assert.equal(act('use', { ...args, text: 'assemble' }).visible.reasonCode, 'INVALID_ARGUMENT');
  assert.equal(act('use', args, 'other', 'two').visible.reasonCode, 'NOT_AVAILABLE');
  assert.equal(act('use', { ...args, inputRefs: [base, base, wire] }).visible.reasonCode, 'INSUFFICIENT_QUANTITY');
  const done = act('use', args, 'assemble');
  assert.equal(done.visible.output.name, '芯片');
  assert.equal(done.visible.durationSec, 0);
  assert.equal(act('use', args, 'assemble').receiptId, done.receiptId);
  assert.equal(act('use', args).visible.status, 'rejected');
  assert.equal(db.prepare("SELECT portions FROM entity_consumables WHERE entityId='wire'").get().portions, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities e JOIN entity_consumables c ON e.id=c.entityId WHERE e.defId='part.chip'").get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM world_effects').get().n, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM outbox WHERE recipientRef='two'").get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM entity_craft_jobs').get().n, 0);
  const next = observe().facilities.find(f => f.template === 'workbench');
  const refined = act('use', { targetRef: next.facilityRef, affordanceRef: next.affordanceOptions[1].affordanceRef, inputRefs: [done.visible.output.itemRef] });
  assert.equal(refined.visible.output.name, '晶粉');
  assert.equal(refined.visible.output.portions, 2);
  assert.equal(observe().items.find(i => i.name === '晶粉').itemRef, refined.visible.output.itemRef);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('R16-03 · rechecks owner before commit; output failure rolls back inventory, station and receipt together', t => {
  const { db, tx, observe, act } = fixture(t, instantPack());
  const view = observe();
  const station = view.facilities.find(f => f.template === 'workbench');
  const args = { targetRef: station.facilityRef, affordanceRef: station.affordanceRef,
    inputRefs: ['基板', '铜丝'].map(name => view.items.find(i => i.name === name).itemRef) };
  const contested = act('use', args, 'contested', 'one', () => tx(() => {
    db.prepare("UPDATE world_entities SET owner='two' WHERE id='base'").run();
  }));
  assert.equal(contested.visible.reasonCode, 'NOT_AVAILABLE');
  tx(() => db.exec(`UPDATE world_entities SET owner=NULL WHERE id='base';
    CREATE TEMP TRIGGER fail_output AFTER INSERT ON entity_origins WHEN NEW.sourceEvent LIKE 'env:craft:%'
      BEGIN SELECT RAISE(ABORT,'OUTPUT_FAULT'); END;`));
  const before = db.prepare('SELECT count(*) n FROM world_calls').get().n;
  assert.throws(() => act('use', args), /OUTPUT_FAULT/);
  assert.equal(db.prepare('SELECT count(*) n FROM world_calls').get().n, before);
  assert.equal(db.prepare('SELECT count(*) n FROM entity_transient_occupancy').get().n, 0);
  assert.equal(db.prepare("SELECT portions FROM entity_consumables WHERE entityId='wire'").get().portions, 4);
  assert.deepEqual(observe(), view);
});

test('R16-03 · full floor and hands reject oversized plain batches without wasting inputs; released slots count once', t => {
  const batch = structuredClone(instantPack());
  batch.recipes[0].outputPortions = 2;
  const { db, tx, observe, act } = fixture(t, freeze(batch));
  const view = observe();
  const station = view.facilities.find(f => f.template === 'workbench');
  const wire = view.items.find(i => i.name === '铜丝').itemRef;
  const base = view.items.find(i => i.name === '基板').itemRef;
  const args = { targetRef: station.facilityRef, affordanceRef: station.affordanceRef, inputRefs: [base, wire] };
  tx(() => {
    const fill = db.prepare(`INSERT INTO world_entities(id,defId,name,placeId,holderId) VALUES(?,'part.base','备用',?,?)`);
    for (let i = 0; i < 64; i++) fill.run(`held-${i}`, null, 'one');
    for (let i = 6; i < 64; i++) fill.run(`floor-${i}`, 'lab', null);
  });
  assert.equal(act('use', args).visible.reasonCode, 'CONTAINER_FULL');
  assert.equal(db.prepare("SELECT portions FROM entity_consumables WHERE entityId='wire'").get().portions, 4);
  assert.equal(act('use', { ...args, inputRefs: [base, wire, wire, wire, wire] }).visible.status, 'committed');
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities WHERE defId='part.chip' AND placeId='lab'").get().n, 2);
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities WHERE placeId='lab'").get().n, 64);
});

test('R16-03 · elapsed world time only makes the job collectible, never delivers it across rooms or on restart', t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'r16-workshop-'));
  const file = join(dir.path, 'fixture.sqlite');
  const first = fixture(t, pack, file);
  const args = assemble(first.observe());
  const started = first.act('use', args, 'start');
  assert.equal(started.visible.output, undefined);
  assert.deepEqual([started.visible.status, started.visible.stage, started.visible.durationSec, started.visible.readyAt],
    ['committed', 'processing', 30, 1230]);
  assert.equal(first.act('use', args, 'start').receiptId, started.receiptId);
  assert.equal(first.act('use', args).visible.status, 'rejected');
  const station = view => view.facilities.find(f => f.template === 'workbench');
  assert.equal(station(first.observe()).state.craftStage, 'processing');
  assert.equal(station(first.observe()).affordanceRef, undefined);
  assert.equal(checkEntityRemovable(first.db, 'bench').reasonCode, 'TARGET_OCCUPIED');
  assert.throws(() => first.tx(() => detachPublicEntity(first.db, { entityId: 'bench', at: 1200, receiptId: 'remove' })), /CONFLICT/);
  first.advance(29);
  assert.equal(station(first.observe()).affordanceRef, undefined);
  assert.equal(first.act('move', { destinationRef: first.observe().destinations[0].destinationRef }).visible.status, 'committed');
  first.close();

  const { db, tx, observe, act, advance, close } = fixture(t, pack, file);
  advance(1);
  assert.equal(observe().inventory.length, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities WHERE defId='part.chip'").get().n, 0);
  assert.equal(checkEntityRemovable(db, 'bench').reasonCode, 'TARGET_OCCUPIED');
  const peer = station(observe('two'));
  assert.equal(peer.affordanceRef, undefined);
  assert.deepEqual(peer.state, { craftStage: 'ready' });
  assert.doesNotMatch(JSON.stringify(peer), /recipe.chip|part.chip|芯片|collect|personaId|receiptId/);
  tx(() => db.exec(`CREATE TEMP VIEW town_public_places AS SELECT id,name,1 lit FROM world_places;
    CREATE TEMP TABLE town_builds(objectId TEXT,texture INTEGER)`));
  assert.deepEqual(station({ facilities: publicFacilities(db) }).state, { craftStage: 'ready' });
  assert.equal(act('move', { destinationRef: observe().destinations[0].destinationRef }).visible.status, 'committed');
  const ready = collect(observe());
  assert.equal(act('use', ready, 'peer', 'two').visible.status, 'rejected');
  assert.equal(act('use', { ...ready, text: 'collect' }).visible.status, 'rejected');
  assert.equal(act('use', { ...ready, inputRefs: [ready.targetRef] }).visible.status, 'rejected');
  const got = act('use', ready, 'retrieve');
  assert.equal(got.visible.output.name, '芯片');
  assert.equal(observe().inventory[0].itemRef, got.visible.output.itemRef);
  assert.equal(act('use', ready, 'retrieve').receiptId, got.receiptId);
  assert.equal(act('use', ready).visible.status, 'rejected');
  assert.equal(db.prepare('SELECT count(*) n FROM entity_craft_jobs').get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities WHERE defId='part.chip'").get().n, 1);
  assert.equal(db.prepare("SELECT portions FROM entity_consumables WHERE entityId='wire'").get().portions, 3);
  assert.equal(checkEntityRemovable(db, 'bench').removable, true);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  close();
});

test('R16-03 · job and output writes roll back, permission changes fence collection, a full inventory is retryable', t => {
  const { db, tx, observe, act, advance } = fixture(t);
  const view = observe();
  const args = assemble(view);
  const jobs = () => db.prepare('SELECT count(*) n FROM entity_craft_jobs').get().n;
  const chips = () => db.prepare("SELECT count(*) n FROM world_entities WHERE defId='part.chip'").get().n;
  const effects = () => db.prepare('SELECT count(*) n FROM world_effects').get().n;
  tx(() => db.exec(`CREATE TEMP TRIGGER fail_start AFTER INSERT ON entity_craft_jobs
    BEGIN SELECT RAISE(ABORT,'START_FAULT'); END`));
  assert.throws(() => act('use', args, 'load'), /START_FAULT/);
  assert.deepEqual([jobs(), effects(), chips()], [0, 0, 0]);
  assert.deepEqual(observe(), view);
  tx(() => db.exec('DROP TRIGGER fail_start'));
  const start = act('use', args, 'load');
  assert.equal(start.visible.stage, 'processing');
  advance(30);
  const ready = collect(observe());
  assert.equal(act('use', ready, 'race', 'one', () => tx(() => {
    db.exec("UPDATE people SET permissionVersion=2 WHERE personaId='one'");
  })).visible.status, 'rejected');
  assert.deepEqual([jobs(), effects(), chips()], [1, 1, 0]);
  tx(() => {
    db.exec("UPDATE people SET permissionVersion=1 WHERE personaId='one'");
    const fill = db.prepare(`INSERT INTO world_entities(id,defId,name,holderId) VALUES(?,'part.base','备用','one')`);
    for (let i = 0; i < 64; i++) fill.run(`held-${i}`);
  });
  const full = act('use', ready, 'full');
  assert.equal(full.visible.reasonCode, 'CONTAINER_FULL');
  assert.deepEqual([jobs(), effects(), chips()], [1, 1, 0]);
  const held = observe().inventory[0];
  assert.equal(act('put', { itemRef: held.itemRef, destinationRef: observe().place.destinationRef }).visible.status, 'committed');
  assert.equal(act('use', ready, 'full').receiptId, full.receiptId);
  tx(() => db.exec(`CREATE TEMP TRIGGER fail_collect AFTER INSERT ON entity_origins WHEN NEW.sourceEvent LIKE 'env:craft:%'
    BEGIN SELECT RAISE(ABORT,'COLLECT_FAULT'); END`));
  assert.throws(() => act('use', ready, 'retry'), /COLLECT_FAULT/);
  assert.deepEqual([jobs(), effects(), chips()], [1, 2, 0]);
  tx(() => db.exec('DROP TRIGGER fail_collect'));
  const done = act('use', ready, 'retry');
  assert.equal(done.visible.stage, 'collected');
  assert.deepEqual([jobs(), effects(), chips()], [0, 3, 1]);
  const fact = JSON.parse(db.prepare('SELECT fact FROM world_effects WHERE receipt_id=?').get(done.receiptId).fact);
  assert.equal(fact.changes.craft.startReceiptId, start.receiptId);
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities WHERE holderId='one'").get().n, 64);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('R16-03 · two overlapping retrievals cannot duplicate a ready batch; multi-unit inventory stays unstacked', t => {
  const batch = structuredClone(pack);
  batch.recipes[0].outputDefId = 'part.dust';
  batch.recipes[0].outputPortions = 2;
  const { db, observe, act, advance } = fixture(t, freeze(batch));
  assert.equal(act('use', assemble(observe())).visible.stage, 'processing');
  advance(30);
  const args = collect(observe());
  const race = act('use', args, 'late', 'one', () => {
    const got = act('use', args, 'early');
    assert.equal(got.visible.output.portions, 2);
    assert.equal(got.visible.remaining, 0);
  });
  assert.equal(race.visible.status, 'rejected');
  const output = db.prepare(`SELECT e.holderId,c.portions FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id
    WHERE defId='part.dust'`).all();
  assert.deepEqual(output.map(o => [o.holderId, o.portions]), [['one', 1], ['one', 1]]);
  assert.equal(db.prepare('SELECT count(*) n FROM world_effects').get().n, 2);
});

test('R16-03 · oversized consumables stay at the station until every bounded batch is collected', t => {
  const batch = structuredClone(pack);
  batch.recipes[0].outputDefId = 'part.dust';
  batch.recipes[0].outputPortions = 65;
  const { db, observe, act, advance } = fixture(t, freeze(batch));
  act('use', assemble(observe()));
  advance(30);
  const args = collect(observe());
  const first = act('use', args, 'large');
  assert.deepEqual([first.visible.output.portions, first.visible.remaining], [64, 1]);
  assert.equal(act('use', args, 'large').receiptId, first.receiptId);
  assert.equal(checkEntityRemovable(db, 'bench').reasonCode, 'TARGET_OCCUPIED');
  const view = observe();
  const next = collect(view);
  assert.equal(act('use', next).visible.reasonCode, 'CONTAINER_FULL');
  assert.equal(act('put', { itemRef: view.inventory[0].itemRef, destinationRef: view.place.destinationRef }).visible.status, 'committed');
  assert.equal(act('use', next).visible.remaining, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM world_entities WHERE defId='part.dust'").get().n, 65);
  assert.equal(db.prepare('SELECT count(*) n FROM entity_craft_jobs').get().n, 0);
});

test('R16-01 · unbound low-level fixture wrapper derives the original square pair without a manifest', t => {
  const store = openStore({ file: ':memory:', projectId: 'demo', worldInstanceId: 'legacy' });
  t.after(store.close);
  const { db, tx } = store;
  const world = createWorld({ ...store, authorize: () => false, publish: () => true });
  world.seed({ places: [{ id: 'square', name: '广场' }], actors: [], items: [] });
  tx(() => {
    assert.deepEqual(ensureSquareSystemFixtures(db).ensured, ['town-bulletin', 'square-lamp']);
    assert.deepEqual(ensureSquareSystemFixtures(db).ensured, []);
  });
  assert.equal(db.prepare("SELECT state FROM world_entities WHERE id='square-lamp'").get().state, '{"lit":true}');
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='entity_craft_jobs'").get().n, 0);
});
