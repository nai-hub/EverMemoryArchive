import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { openCore } from '../src/core.mjs';
import { runtime } from '../src/runtime.mjs';
import { createWorld } from '../src/world.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { bindWorldPack } from '../src/world-pack-context.mjs';
import { packSources } from '../src/world-agent.mjs';
import { spawnWorldEntity } from '../src/object-rules.mjs';
import {
  enableEnvironment, seedPlaceEnvironment, solarCycle, sleepLightFactor,
  evaluatePlaceEnvironment, weatherAt, applyWeatherSpan, evaluateEntityWetness,
} from '../src/environment-rules.mjs';

const curve = [
  { startSec: 0, endSec: 200, phase: 'shadow', naturalLit: false, sleepFactor: 1 },
  { startSec: 200, endSec: 500, phase: 'glow', naturalLit: true, sleepFactor: 0.7 },
  { startSec: 500, endSec: 1000, phase: 'flare', naturalLit: true, sleepFactor: 0.4 },
];
const places = [
  { id: 'dock', name: '飞船坞', regionId: 'ring', sheltered: false, neighbors: ['hub'] },
  { id: 'hub', name: '中心舱', regionId: 'ring', sheltered: true, neighbors: ['dock'] },
];
const weatherKinds = [
  { kind: 'mist', label: '雾潮', wetDeltaPerHour: 300, dampensOutdoor: true },
  { kind: 'aurora', label: '极光', wetDeltaPerHour: -50 },
  { kind: 'steam', label: '水汽', wetDeltaPerHour: 100, shelteredOnly: true },
];
const defs = [
  { defId: 'supply.gel', name: '营养胶', kind: 'consumable', tags: ['gel'], consumable: { kind: 'food', total: 3, portions: 3 } },
  { defId: 'part.core', name: '能量核', kind: 'material', tags: ['core'] },
];
function manifest({ cycleMode = 'custom_cycle', weatherWeights = {}, spawnPool = [] } = {}) {
  return Object.freeze({
    id: 'test.orbit', places, recipes: [], sights: [],
    regions: [{ id: 'ring', name: '环带', allowedNeighbors: ['ring'], availableSights: [] }],
    catalog: { defs, templates: [], systemFixtures: [] },
    environment: { enabled: true, cycleMode, cycleSeconds: 1000, lightCurve: curve, weatherKinds },
    ecology: { weatherWeights, spawnPool },
  });
}
function fixture(t, options) {
  const pack = manifest(options);
  const scope = { projectId: 'test-env', worldInstanceId: 'orbit-1' };
  const store = openStore({ file: ':memory:', ...scope, clock: () => 1000 });
  const { db, tx } = store;
  bindWorldPack(db, pack);
  const core = openCore({ store, ...scope, policy: fixturePolicy });
  t.after(() => core.close());
  core.seed({ places, actors: [], items: [], sources: packSources(pack) });
  tx(() => {
    seedPlaceEnvironment(db, places);
    enableEnvironment(db);
    db.prepare('UPDATE world_agent_seed SET ref_key=?').run(Buffer.alloc(32, 7));
  });
  function opportunity(naturalKey, allowedKinds, startAt = 0, scopePlaceId = 'dock') {
    const window = { startAt, endAt: startAt + 3600, timeZone: 'UTC' };
    return core.worldAgent.createOpportunity({ naturalKey, reasonClass: 'ambient', scopePlaceId,
      allowedKinds, submitWindow: window, effectiveWindow: window }).opportunityId;
  }
  return { db, tx, pack, core, opportunity };
}

test('R16-04: four cycles share the light and sleep projection; short cycles fold without replaying periods', t => {
  const { db, core, pack } = fixture(t);
  const day = fixture(t, { cycleMode: 'perpetual_day' });
  const night = fixture(t, { cycleMode: 'perpetual_night' });
  assert.equal(sleepLightFactor(day.db, 'hub', 0, 86400).factor, 0.5);
  assert.equal(sleepLightFactor(night.db, 'hub', 0, 86400).factor, 1);
  assert.equal(evaluatePlaceEnvironment(day.db, 'hub', 0).lit, true);
  assert.equal(evaluatePlaceEnvironment(night.db, 'hub', 0).lit, false);
  for (const [at, phase, lit] of [[199, 'shadow', false], [200, 'glow', true], [500, 'flare', true], [1000, 'shadow', false]]) {
    core.advance(at);
    assert.equal(solarCycle(at, pack.environment).phase, phase);
    assert.equal(evaluatePlaceEnvironment(db, 'hub', at).lit, lit);
    assert.equal(db.prepare("SELECT lit FROM mat_lights WHERE place='hub'").get().lit, +lit);
  }
  assert.equal(sleepLightFactor(db, 'hub', 900, 1250).factor, (40 + 200 + 35) / 350);
  assert.equal(sleepLightFactor(db, 'hub', 17, 1_000_000_000_017).factor, 0.61);
  const dawn = new Date(2026, 5, 3, 5).getTime() / 1000;
  const solar = { cycleMode: 'solar_24h' };
  assert.deepEqual(solarCycle(dawn + 1800, solar), solarCycle(dawn + 1800));
  assert.equal(sleepLightFactor(db, 'hub', dawn, dawn + 10800, solar).factor, (30 + 120 * 0.8 + 15) / 180);
});

test('R16-04: kernel observe follows custom light boundaries, not the host day or an implicit lamp', t => {
  const store = openStore({ file: ':memory:', projectId: 'test-env', worldInstanceId: 'orbit-1', clock: () => 1000 });
  t.after(store.close);
  bindWorldPack(store.db, manifest());
  let tick = 0;
  const people = runtime(store);
  const deps = { ...store, person: people.person, clock: () => tick };
  const { publish } = delivery(deps);
  const body = material({ ...deps, publish });
  const world = createWorld({ ...deps, body, publish, authorize: c => !!people.person(c.personaId)?.enabled });
  people.register({ personaId: 'a', profile: 'test', tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion });
  world.seed({ places, actors: [{ personaId: 'a', placeId: 'dock' }], items: [] });
  const c = { personaId: 'a', worldInstanceId: store.worldInstanceId, turnId: 'turn', rootEventId: 'root',
    permissionVersion: 1, runtimeGeneration: 1, leaseId: 'L', attemptId: 'A', expiresAt: 60000, perceptionV8: true };
  const observe = at => {
    tick = at;
    body.syncEnvironmentLights(tick);
    return world.dispatch(c, { name: 'observe', args: {}, callId: `see-${at}` }).visible;
  };
  assert.equal(observe(100).visibility, 'limited');
  assert.equal(observe(200).lightLevel, 'dim');
  assert.equal(observe(500).visibility, undefined);
  assert.equal(observe(1000).visibility, 'limited');
});

test('R16-04: committed lamp transitions and blackouts split the curve, not its phase origin', t => {
  const { db, tx } = fixture(t);
  tx(() => db.exec(`INSERT INTO mat_environment VALUES
    ('lamp-1','one','hub','on',100,1), ('env:apply:f','two','hub','off',200,2),
    ('env:expire:f','three','hub','on',400,3), ('lamp-2','four','hub','off',500,4)`));
  assert.deepEqual(sleepLightFactor(db, 'hub', 0, 1000), {
    factor: (100 + 50 + 200 + 50 + 200) / 1000, litAtStart: false, anyLampLitAtStart: false,
  });
});

test('R16 ecology: pack spans, exposure, rates, shelter and no implicit seaside after-weather', t => {
  const { db, tx } = fixture(t);
  const span = (kind, startAt) => tx(() => applyWeatherSpan(db, { effectId: kind, kind, startAt,
    endAt: startAt + 3600, active: true, at: startAt }));
  assert.equal(span('rain', 0), false);
  assert.equal(span('mist', 0), true);
  assert.equal(span('aurora', 1800), false);
  assert.equal(span('aurora', 3600), true);
  assert.equal(span('steam', 7200), true);
  assert.equal(weatherAt(db, 1), 'mist');
  assert.equal(evaluatePlaceEnvironment(db, 'dock', 1).weatherLabel, '雾潮');
  assert.equal(weatherAt(db, 3600), 'aurora');
  assert.equal(evaluatePlaceEnvironment(db, 'dock', 7200).weather, null);
  assert.equal(evaluatePlaceEnvironment(db, 'hub', 7200).weather, 'steam');
  assert.equal(weatherAt(db, 10800), null);
  const wet = (placeId, at) => evaluateEntityWetness(db, { id: 'sample', placeId }, at).wetness;
  assert.equal(wet('dock', 3600), 300);
  assert.equal(wet('hub', 3600), 0);
  assert.equal(wet('dock', 10800), 250);
  assert.equal(wet('hub', 10800), 100);
  const item = tx(() => spawnWorldEntity(db, { defId: 'part.core', placeId: 'dock', sourceEvent: 'env:sample', at: 2700 }));
  assert.equal(evaluateEntityWetness(db, item, 3600).wetness, 75);
});

test('R16 ecology: empty pools authorize nothing, not even when another source permits a legacy kind', async t => {
  const { db, core, pack, opportunity } = fixture(t);
  assert.deepEqual(packSources(pack), []);
  core.worldAgent.registerSource({ sourceId: 'other', kind: 'other', allowedKinds: ['rain', 'tide_drop', 'spawn_item'],
    validFrom: 0, validUntil: 3600, allowSpawn: true });
  const result = await core.runWorldAgent(opportunity('empty', ['rain', 'tide_drop', 'spawn_item']));
  assert.equal(result.outcome, 'no_proposal');
  assert.equal(db.prepare('SELECT count(*) n FROM world_proposals').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
});

test('R16 ecology: seeded weighted draws replay across fresh receipt UUIDs, limited to pack sources, places and stock', async t => {
  const config = { weatherWeights: { mist: 3, aurora: 2 }, spawnPool: [
    { defId: 'supply.gel', weight: 5, placeIds: ['hub'], limit: 1 },
    { defId: 'part.core', weight: 1, placeIds: ['hub'], limit: 1 },
  ] };
  const run = async () => {
    const { core, db, opportunity } = fixture(t, config);
    const weather = [];
    for (let i = 0; i < 16; i++) {
      const at = i * 86400;
      core.advance(at);
      const id = opportunity(`weather:${i}`, ['mist', 'aurora', 'steam'], at);
      const chosen = await core.runWorldAgent(id);
      core.advance(at);
      if (chosen.proposed) {
        assert.equal(weatherAt(db, at), chosen.kind);
        weather.push(chosen.kind);
      }
      const blocked = await core.runWorldAgent(opportunity(`blocked:${i}`, ['spawn_item'], at));
      assert.equal(blocked.outcome, 'no_proposal');
      await core.runWorldAgent(opportunity(`supply:${i}`, ['spawn_item'], at, 'hub'));
      core.advance(at);
    }
    const items = db.prepare(`SELECT e.name, e.defId, e.placeId, c.portions FROM world_entities e
      JOIN entity_origins o ON o.entityId=e.id JOIN facts f ON f.eventId=o.sourceEvent
      LEFT JOIN entity_consumables c ON c.entityId=e.id WHERE f.kind='environment.applied' ORDER BY e.rowid`).all();
    assert.equal(items.length, 2);
    assert.ok(items.every(item => item.placeId === 'hub'));
    assert.equal(items.find(item => item.defId === 'supply.gel').portions, 3);
    assert.equal(items.find(item => item.defId === 'part.core').name, '能量核');
    assert.equal(db.prepare("SELECT count(*) n FROM facts WHERE kind='object.changed'").get().n, 2);
    assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
    // Fixed-seed vectors distinguish the configured weights from uniform draws.
    assert.deepEqual(weather, ['mist', 'aurora', 'aurora', 'mist', 'mist', 'mist']);
    assert.deepEqual(items.map(item => item.defId), ['supply.gel', 'part.core']);
    return { items, weather };
  };
  assert.deepEqual(await run(), await run());
});

test('R16 ecology: capacity rechecked on activation, cancellation survives a jump across both effect edges', async t => {
  const { core, db, tx, opportunity } = fixture(t, { spawnPool: [{ defId: 'part.core', weight: 1, limit: 1 }] });
  const result = await core.runWorldAgent(opportunity('supply:7', ['spawn_item'], 0, 'hub'));
  assert.equal(result.proposed, true);
  tx(() => spawnWorldEntity(db, { defId: 'part.core', placeId: 'hub', sourceEvent: 'env:existing', at: 0 }));
  core.advance(7200);
  core.advance(7200);
  assert.equal(core.worldAgent.effectOf(result.effectId).state, 'cancelled');
  assert.equal(db.prepare('SELECT count(*) n FROM world_entities').get().n, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM facts WHERE kind='object.changed'").get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
});
