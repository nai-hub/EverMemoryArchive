import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { digest } from '../src/runtime.mjs';
import { perceptionTownTools, toolCatalogDigest } from '../src/tool-catalog.mjs';
import { openTown } from '../src/town.mjs';
import descriptor from '../plugin/workbenches/ema-friends/lib/presets/seaside.pack.json' with {type:'json'};
import { SEASIDE_PACK, splitWorldPack, joinWorldPack, validateWorldPack } from '../src/world-pack.mjs';
import { create, result, sdk, setup, tool } from './ab-fixture.mjs';

// No legacy seed, catalog override, upgrade approvals or direct kernel binding.
function orbitPack() {
  const def = (defId, kind, name, extra) => ({ defId, kind, name, tags: [], salienceTier: 2, affordances: [], ...extra });
  return {
    schema: 'ema.world-pack/v1', id: 'test.orbit', version: '1.0.0',
    meta: { name: '轨道站', loreSummary: '环舱外可见星环。' },
    environment: { enabled: true, cycleMode: 'perpetual_day', weatherKinds: [
      { kind: 'stardust', label: '星尘', wetDeltaPerHour: 0 },
    ] },
    regions: [
      { id: 'inner', name: '内环', allowedNeighbors: ['inner', 'rim'], availableSights: [] },
      { id: 'rim', name: '外环', allowedNeighbors: ['inner', 'rim'], availableSights: ['rings'] },
    ],
    sights: [{ id: 'rings', name: '星环', allowedRegions: ['rim'], focusable: true }],
    places: [
      { id: 'hub', name: '主舱', regionId: 'inner', sheltered: true, connectIds: ['deck'] },
      { id: 'deck', name: '观测台', regionId: 'rim', sheltered: false, connectIds: ['hub'], sightIds: ['rings'] },
    ],
    catalog: {
      templates: ['workbench', 'bulletin', 'lamp'], tagGroups: {},
      defs: [
        def('fixture.bench', 'fixture', '装配台', { template: 'workbench', affordances: ['assemble'] }),
        def('fixture.screen', 'fixture', '通告屏', { template: 'bulletin' }),
        def('fixture.glow', 'fixture', '航标灯', { template: 'lamp' }),
        def('part.alloy', 'material', '合金', { tags: ['alloy'] }), def('part.chip', 'item', '芯片'),
      ],
      systemFixtures: [
        { id: 'screen', defId: 'fixture.screen', name: '通告屏', placeId: 'hub', role: 'bulletin' },
        { id: 'beacon', defId: 'fixture.glow', name: '航标灯', placeId: 'hub', role: 'eternal_lamp', lit: true },
      ],
    },
    entities: [{ id: 'bench', defId: 'fixture.bench', placeId: 'hub' }, { id: 'bar', defId: 'part.alloy', placeId: 'hub' }],
    recipes: [{ id: 'chip', name: '组装芯片', applianceTemplates: ['workbench'], affordance: 'assemble', durationSec: 30,
      minInputs: 1, maxInputs: 1, requiredTags: ['alloy'], outputDefId: 'part.chip', outputPortions: 1 }],
    ecology: { weatherWeights: { stardust: 1 }, spawnPool: [{ defId: 'part.alloy', weight: 1, placeIds: ['deck'], limit: 2 }] },
  };
}

const orbit = (t, worldPack = orbitPack()) => setup(t, { worldInstanceId: 'orbit-1', worldPack, world: undefined,
  card: { name: '航员', summary: '轨道站居民' } });
const arrive = (f, id = 'pilot') => f.send('create', { ...create(id), profile: '轨道站居民' });
const manifest = f => f.one('SELECT * FROM world_pack_manifests');
function noModel(f) {
  assert.equal(f.routes.length, 0);
  assert.equal(f.requests.length, 0);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
}

// Fault injection is confined to a separate, offline copy of a synthetic fixture.
async function snapshot(f, sql) {
  const file = join(f.dir, 'snapshot.sqlite');
  await backup(f.db, file);
  const db = new DatabaseSync(file);
  try { db.exec(sql); } finally { db.close(); }
  return { ...f.args, file, worldPack: undefined };
}

test('R16-11 · WorldPack v1 copies and freezes data; invalid protocols, scripts and broken references fail closed', () => {
  const input = orbitPack(), pack = validateWorldPack(input);
  input.places[0].name = '已修改';
  assert.equal(pack.places[0].name, '主舱');
  assert.throws(() => pack.catalog.defs[0].affordances.push('other'), TypeError);
  for (const change of [
    p => p.places[0].sightIds = null, p => p.entities = null, p => p.catalog.templates.push('missing'),
    p => p.catalog.defs[0].category = 'book', p => p.regions[0].availableSights.push('rings'),
    p => Object.defineProperty(p.meta, 'name', { get() { throw Error('getter executed'); } }),
    p => p.schema = 'ema.world-pack/v2', p => p.id = 'preset.seaside',
    p => p.meta.script = 'force_meet', p => p.meta.loreSummary = '<|tool_calls_begin|>',
    p => p.catalog.defs[0].name = '<|DSML|invoke>',
    ...['__proto__', 'constructor', 'prototype'].map(key => p => p.catalog.tagGroups = { [key]: ['alloy'] }),
    p => p.places.push({ ...p.places[0] }), p => p.places[1].connectIds = [],
    p => p.regions[0].allowedNeighbors = ['inner'], p => p.sights[0].allowedRegions = ['inner'],
    p => p.environment.cycleMode = 'custom_cycle', p => p.ecology.weatherWeights.rain = 1,
    p => p.ecology.spawnPool[0].placeIds = ['missing'], p => p.recipes[0].outputDefId = 'missing',
    p => p.catalog.systemFixtures[0].placeId = 'missing', p => p.entities[0].id = 'screen',
  ]) {
    const bad = orbitPack();
    change(bad);
    assert.throws(() => validateWorldPack(bad), /INVALID_WORLD_PACK/, String(change));
  }
});

test('R16-02 · openTown seeds the first place, v8 identity, custom facilities, geography and bounded I10 without models', async t => {
  const f = orbit(t);
  const m = manifest(f);
  assert.equal(f.one('SELECT count(*) n FROM world_pack_manifests').n, 1);
  assert.deepEqual([m.worldInstanceId, m.packId, m.packVersion, m.schemaVersion], ['orbit-1', 'test.orbit', '1.0.0', 'ema.world-pack/v1']);
  assert.deepEqual(JSON.parse(m.packJson), orbitPack());
  assert.equal(m.digest, digest(orbitPack()));
  const state = await arrive(f), w = state.world;
  assert.equal(state.fault, false);
  assert.deepEqual(w.actors, [{ id: 'pilot', placeId: 'hub' }]);
  assert.equal(f.one("SELECT placeId FROM town_arrivals WHERE personaId='pilot'").placeId, 'hub');
  const person = f.one("SELECT * FROM people WHERE personaId='pilot'");
  assert.equal(person.toolCatalogVersion, 'ema-tools/8');
  assert.equal(person.toolCatalogDigest, toolCatalogDigest('persona', 'ema-tools/8'));
  assert.deepEqual(JSON.parse(person.tools).sort(), [...perceptionTownTools].sort());
  assert.deepEqual(w.places.map(p => [p.id, p.regionId, p.regionName, p.neighbors, p.sights]), [
    ['deck', 'rim', '外环', ['hub'], ['星环']], ['hub', 'inner', '内环', ['deck'], []],
  ]);
  assert.deepEqual(Object.keys(w.regions).sort(), ['inner', 'rim']);
  assert.deepEqual(w.sightCatalog, orbitPack().sights);
  assert.deepEqual(w.ingredientCatalog.map(i => i.defId), ['part.alloy']);
  assert.deepEqual(w.templates.map(i => i.id).sort(), ['lamp', 'workbench']);
  assert.deepEqual(w.facilities.map(i => i.id).sort(), ['beacon', 'bench', 'screen']);
  assert.deepEqual(w.facilities.find(i => i.id === 'bench').affordances, ['assemble']);
  assert.equal(w.facilities.find(i => i.id === 'beacon').state.lit, true);
  assert.equal(w.environment.phase, 'day');
  assert.equal(w.environment.weather, null);
  assert.doesNotMatch(JSON.stringify(state), /海边小镇|coastal|town-bulletin|square-lamp|seaside|灯塔|cookware|潮池/);
  // Same four-hour bucket across pulses and a restart: opportunities, not a forced outcome.
  for (let i = 0; i < 3; i++) assert.notEqual(await f.pulse(), 'NEEDS_ATTENTION');
  delete f.args.worldPack;
  await f.restart();
  assert.notEqual(await f.pulse(), 'NEEDS_ATTENTION');
  const opportunities = f.db.prepare('SELECT allowedKinds, scopePlaceId FROM world_opportunities').all();
  assert.deepEqual(opportunities.flatMap(o => JSON.parse(o.allowedKinds)).sort(), ['spawn_item', 'stardust']);
  assert.equal(opportunities.find(o => JSON.parse(o.allowedKinds).includes('spawn_item')).scopePlaceId, 'deck');
  assert.deepEqual(manifest(f), m);
  noModel(f);
});

test('R16-02 · I11 uses pack regions, sights and protected fixtures; packless reload retains edits and receipts', async t => {
  const f = orbit(t);
  const before = await arrive(f);
  const arrival = f.one('SELECT * FROM town_arrivals');
  const place = { kind: 'place', name: '舷外平台', placeId: 'hub' };
  await f.send('build', { ...place, regionId: 'coastal' }, 400);
  await f.send('place-sight', { placeId: 'deck', sightId: 'sea' }, 400);
  await f.send('place-sight', { placeId: 'deck', regionId: 'inner' }, 400);
  await f.send('restock', {}, 404);
  for (const entityId of ['screen', 'beacon']) {
    assert.equal(before.world.facilities.find(i => i.id === entityId).removable, false);
    await f.send('remove-entity', { entityId }, 409);
  }
  assert.equal((await f.state()).version, before.version);
  const built = await f.send('build', { ...place, regionId: 'rim' });
  const id = built.world.places.find(p => p.name === place.name).id;
  assert.equal(f.one('SELECT objectId FROM town_builds WHERE receiptId=?', built.receiptId).objectId, id);
  const notice = await f.send('bulletin', { mode: 'add', title: '公告', body: '舷外平台已开放' });
  assert.equal(notice.entityId, 'screen');
  await f.send('remove-entity', { entityId: 'bar' });
  delete f.args.worldPack;
  await f.restart(5);
  const result = await f.send('place-sight', { placeId: id, sightId: 'rings' });
  assert.equal(result.regionId, 'rim');
  assert.deepEqual(result.world.places.find(p => p.id === id).sights, ['星环']);
  assert.equal(result.world.facilities.find(i => i.id === 'screen').bulletins[0].text, '舷外平台已开放');
  assert.equal(result.world.items.some(i => i.id === 'bar'), false);
  assert.deepEqual(f.one('SELECT * FROM town_arrivals'), arrival);
  assert.deepEqual((await arrive(f, 'engineer')).world.actors.map(a => a.placeId), ['hub', 'hub']);
  assert.equal(f.one("SELECT toolCatalogVersion FROM people WHERE personaId='engineer'").toolCatalogVersion, 'ema-tools/8');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  noModel(f);
});

test('R16-02/11 · reject invalid input before creating a file, mismatched scope/pack and a corrupted manifest', async t => {
  const f = orbit(t);
  const file = join(f.dir, 'invalid.sqlite');
  assert.throws(() => openTown({ ...f.args, file, worldPack: {} }), /INVALID_WORLD_PACK/);
  assert.throws(() => openTown({ ...f.args, file, worldInstanceId: 'seaside-town-1' }), /WORLD_PACK_CONFLICT/);
  assert.equal(existsSync(file), false);
  const original = await arrive(f), saved = manifest(f);
  const damaged = await snapshot(f, `UPDATE world_pack_manifests SET packJson=json_set(packJson,'$.meta.name','改名')`);
  assert.throws(() => openTown(damaged), /WORLD_PACK_CORRUPT/);
  f.args.worldInstanceId = 'orbit-2';
  await assert.rejects(f.restart(), /Database identity mismatch/);
  f.args.worldInstanceId = 'orbit-1';
  for (const edit of [{ id: 'test.other' }, { version: '1.1.0' }, { meta: { name: '新站', loreSummary: '同一版本' } }]) {
    f.args.worldPack = { ...orbitPack(), ...edit };
    await assert.rejects(f.restart(), /WORLD_PACK_CONFLICT/);
  }
  delete f.args.worldPack;
  await f.restart();
  assert.deepEqual(manifest(f), saved);
  assert.deepEqual((await f.state()).world, original.world);
  noModel(f);
});

test('R16-01 · legacy world-only bootstrap backfills preset.seaside without reseeding a populated synthetic store', async t => {
  const f = setup(t, { catalogVersion: 'ema-tools/8', bodyRule: 2 });
  const { session } = (await f.add('reader')).people[0];
  await f.send('build', { kind: 'item', placeId: 'study', name: '旧书签' });
  await f.say(session, '合成私聊');
  const before = await f.state();
  assert.equal(before.world.ingredientCatalog.length, 90);
  assert.equal(JSON.parse(manifest(f).packJson).recipes.length, 179);
  const args = await snapshot(f, 'ALTER TABLE world_pack_manifests RENAME TO prior_manifest');
  const host = openTown(args);
  try {
    const after = await f.call('state', undefined, 200, host);
    assert.deepEqual(after.people, before.people);
    assert.deepEqual(after.messages, before.messages);
    assert.deepEqual(after.world, before.world);
    const db = new DatabaseSync(args.file, { readOnly: true });
    try {
      const row = db.prepare('SELECT * FROM world_pack_manifests').get();
      assert.deepEqual([row.worldInstanceId, row.packId, row.digest], ['seaside-town-1', 'preset.seaside', manifest(f).digest]);
      assert.deepEqual(db.prepare('SELECT * FROM people').all(), f.db.prepare('SELECT * FROM people').all());
      assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally { db.close(); }
  } finally { await host.close(); }
  noModel(f);
});

test('R16-03 · openTown SDK observe → use assembles one non-food chip from visible references only', async t => {
  const pack = orbitPack();
  pack.recipes[0].durationSec = 0;
  const f = orbit(t, pack);
  const { session } = (await arrive(f)).people[0];
  await f.say(session, '工作台旁有什么？');
  noModel(f);
  f.reply.push(
    () => tool('observe', {}, 'look'),
    input => {
      // I05: only the preceding local observation supplies the three opaque references.
      const view = result(input);
      const bench = view.facilities.find(x => x.template === 'workbench');
      const action = bench.affordanceOptions.find(x => x.affordance === 'assemble');
      const alloy = view.items.find(x => x.name === '合金');
      return tool('use', { targetRef: bench.facilityRef, affordanceRef: action.affordanceRef, inputRefs: [alloy.itemRef] }, 'make');
    },
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'silent');
  assert.equal(f.one("SELECT toolCatalogVersion FROM people WHERE personaId='pilot'").toolCatalogVersion, 'ema-tools/8');
  assert.ok(f.requests[0].tools.some(x => x.name === 'observe'));
  assert.ok(f.requests[1].tools.some(x => x.name === 'use'));
  assert.match(f.requests[0].systemPrompt, /环舱外可见星环/);
  assert.doesNotMatch(JSON.stringify(f.requests), /海边小镇|灯塔广场|小镇公告栏|coastal|seaside|town-bulletin|square-lamp|cookware|part\.chip|part\.alloy/);
  assert.deepEqual(f.outputs.map(e => e.payload.tool_call_id), ['look', 'make']);
  const view = result(f.requests[1]), done = result(f.requests[2]);
  assert.deepEqual([view.status, view.scope, view.place.name], ['observed', 'local', '主舱']);
  assert.doesNotMatch(JSON.stringify(view), /芯片|recipeId|defId/);
  assert.deepEqual([done.status, done.action, done.affordance, done.durationSec], ['committed', 'use', 'assemble', 0]);
  assert.deepEqual(done.consumedPortions, [{ name: '合金', count: 1 }]);
  assert.deepEqual([done.output.name, done.output.kind, done.output.portions], ['芯片', 'item', 1]);
  assert.ok(done.output.itemRef);

  // I07: match both SDK returns to the kernel, then the single effect to the actual inventory.
  const calls = f.db.prepare(`SELECT n.callId,n.state,n.turnId,w.response,e.fact FROM native_calls n
    JOIN world_calls w ON w.receipt_id=n.receiptId LEFT JOIN world_effects e ON e.receipt_id=n.receiptId ORDER BY n.rowid`).all();
  assert.deepEqual(calls.map(c => [c.callId, c.state]), [['look', 'returned'], ['make', 'returned']]);
  assert.equal(calls[0].turnId, calls[1].turnId);
  for (const [i, call] of calls.entries()) {
    const visible = JSON.parse(call.response).visible;
    assert.deepEqual(JSON.parse(f.outputs[i].payload.output), visible);
    assert.deepEqual(result(f.requests[i + 1]), visible);
  }
  assert.equal(calls[0].fact, null);
  const fact = JSON.parse(calls[1].fact);
  assert.deepEqual([fact.subjectRef, fact.targetRef, fact.changes.craft.recipeId], ['pilot', 'bench', 'chip']);
  delete f.args.worldPack;
  await f.restart();
  assert.notEqual(await f.pulse(false), 'NEEDS_ATTENTION');
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n, 1);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE id='bar' AND placeId IS NULL AND holderId IS NULL").n, 1);
  const chips = f.db.prepare(`SELECT e.id,e.holderId,c.kind FROM world_entities e LEFT JOIN entity_consumables c ON c.entityId=e.id
    WHERE e.defId='part.chip'`).all();
  assert.deepEqual(chips.map(c => [c.id, c.holderId, c.kind]), [[fact.changes.craft.outputId, 'pilot', null]]);
  assert.equal(f.requests.length, 3); // one initial generation and exactly two tool continuations
  assert.equal(f.routes.length, 3);
  assert.deepEqual(f.db.prepare('SELECT kind,state FROM gate_attempt').all().map(a => [a.kind, a.state]),
    Array(3).fill(['text', 'settled']));
});

test('R16-01/02 · pinned descriptor and all seven v1 sections normalize to self-contained immutable snapshots', async t => {
  for (const input of [descriptor, orbitPack()]) {
    const sections = splitWorldPack(input);
    assert.deepEqual(Object.keys(sections), ['world.json', 'regions.json', 'sights.json', 'places.json', 'catalog.json', 'recipes.json', 'ecology.json']);
    assert.deepEqual(joinWorldPack(structuredClone(sections)), validateWorldPack(input));
    assert.throws(() => joinWorldPack({ ...sections, 'other.json': {} }), /INVALID_WORLD_PACK/);
    assert.throws(() => joinWorldPack({ ...sections, 'world.json': { ...sections['world.json'], places: [] } }), /INVALID_WORLD_PACK/);
  }
  const pack = validateWorldPack(descriptor);
  assert.equal(pack, SEASIDE_PACK);
  assert.throws(() => validateWorldPack({ ...descriptor, version: '2.0.0' }), /INVALID_WORLD_PACK/);
  assert.deepEqual(pack.places.map(({ id, name, temperature, connectIds: neighbors }) => ({ id, name, temperature, neighbors })), pack.seed.places);
  const f = setup(t, { world: undefined, worldPack: descriptor, worldInstanceId: 'fresh-seaside' });
  await f.add('visitor');
  assert.equal(manifest(f).digest, digest(pack));
  assert.equal(f.one('SELECT enabled FROM town_environment_config').enabled, 1);
  assert.equal(f.one('SELECT count(*) n FROM world_sources').n, 2);
  assert.equal(f.one("SELECT total FROM entity_readables WHERE entityId='cookbook'").total, pack.catalog.cookbook.pages.length);
  // The two original appliances keep their stable identities and generic
  // cookware template; cookware_pan/pot are the I11 constructible variants.
  const appliances = f.db.prepare(`SELECT e.defId, f.affordances FROM entity_fixtures f JOIN world_entities e ON e.id=f.entityId
    WHERE f.template='cookware' ORDER BY e.id`).all();
  assert.deepEqual(appliances.map(a => [a.defId, JSON.parse(a.affordances)]), [
    ['fixture.cookware.stove', ['cook', 'discard']], ['fixture.cookware.kettle', ['brew', 'discard']],
  ]);
  delete f.args.worldPack;
  await f.restart();
  await f.add('visitor2');
  assert.equal(f.one("SELECT count(*) n FROM people WHERE toolCatalogVersion='ema-tools/8'").n, 2);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  noModel(f);
});


test('R16-02 · pack storage, vessel and panel seed native objects rather than inert fixtures', async t => {
  const pack = orbitPack();
  for (const template of ['storage','vessel','panel']) {
    const defId = `orbit.${template}`;
    pack.catalog.templates.push(template);
    pack.catalog.defs.push({ defId, template, kind:'fixture', name:template, tags:[], salienceTier:2, affordances:[] });
    pack.entities.push({ id:template, defId, placeId:'hub' });
  }
  const f = orbit(t,pack);
  await arrive(f);
  assert.equal(f.one("SELECT capacity FROM entity_containers WHERE entityId='storage'").capacity,4);
  assert.equal(f.one("SELECT transparent FROM entity_containers WHERE entityId='panel'").transparent,1);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='vessel'").portions,0);
  noModel(f);
});

test('R16-03 · timed SDK craft survives restart; only the operator can collect once at the deadline', async t => {
  const f = orbit(t);
  const { session } = (await arrive(f)).people[0];
  const peer = (await arrive(f, 'peer')).people.find(p => p.id === 'peer').session;
  const station = view => view.facilities.find(x => x.template === 'workbench');
  const order = () => f.one("SELECT * FROM entity_craft_jobs WHERE entityId='bench'");
  const use = (view, action) => {
    const bench = station(view);
    const option = bench.affordanceOptions.find(o => o.affordance === action);
    return { targetRef: bench.facilityRef, affordanceRef: option.affordanceRef };
  };
  async function turn(room, label, ...actions) {
    await f.say(room, '装配台现在怎么样？');
    const offset = f.outputs.length;
    f.reply.push(() => tool('observe', {}, label), ...actions, () => sdk.assistantText(''));
    assert.equal(await f.pulse(false), 'silent');
    const events = f.outputs.slice(offset);
    assert.equal(events.length, 1 + actions.length);
    return events.map(e => JSON.parse(e.payload.output));
  }
  noModel(f);
  const [initial, started] = await turn(session, 'before', input => {
    const view = result(input);
    const alloy = view.items.find(i => i.name === '合金');
    return tool('use', { ...use(view, 'assemble'), inputRefs: [alloy.itemRef] }, 'start');
  });
  const job = order();
  assert.deepEqual([started.status, started.stage, started.durationSec, started.readyAt, started.output],
    ['committed', 'processing', 30, initial.observedAt + 30, undefined]);
  assert.deepEqual([job.personaId, job.placeId, job.startedAt, job.readyAt, job.remaining],
    ['pilot', 'hub', initial.observedAt, started.readyAt, 1]);
  assert.equal(job.startReceiptId, f.one("SELECT receiptId FROM native_calls WHERE callId='start' AND state='returned'").receiptId);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE id='bar' AND placeId IS NULL AND holderId IS NULL").n, 1);

  // Both public map representations and a bystander's I05 result may show stage, never the private order.
  function checkPublic(bench, stage) {
    assert.deepEqual(bench.state, { craftStage: stage });
    const projection = JSON.stringify(bench);
    assert.doesNotMatch(projection, /personaId|pilot|startReceiptId|recipeId|startedAt|readyAt|remaining|collect|芯片|"chip"/);
    assert.ok(!projection.includes(job.startReceiptId));
  }
  async function pending(elapsed, stage) {
    const { world } = await f.state();
    assert.equal(world.tick, job.startedAt + elapsed);
    for (const list of [world.facilities, world.items]) checkPublic(list.find(x => x.id === 'bench'), stage);
    assert.deepEqual(order(), job);
    assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE defId='part.chip'").n, 0);
    assert.equal(f.one('SELECT count(*) n FROM world_effects').n, 1);
  }
  await pending(0, 'processing');
  delete f.args.worldPack;
  await f.restart(29);
  await f.pulse(false);
  await pending(29, 'processing');
  const [early] = await turn(session, 'early');
  assert.equal(station(early).affordanceRef, undefined);
  checkPublic(station(early), 'processing');
  f.wait(1);
  await f.pulse(false);
  await pending(30, 'ready');
  const [other] = await turn(peer, 'bystander');
  checkPublic(station(other), 'ready');
  assert.equal(station(other).affordanceRef, undefined);
  await pending(30, 'ready');

  let pickup;
  const [ready, collected, duplicate] = await turn(session, 'ready', input => {
    pickup = use(result(input), 'collect');
    return tool('use', pickup, 'pickup');
  }, () => tool('use', pickup, 'retry'));
  assert.equal(ready.observedAt, job.readyAt);
  assert.deepEqual([collected.status, collected.stage, collected.remaining, collected.output.name], ['committed', 'collected', 0, '芯片']);
  assert.deepEqual([duplicate.status, duplicate.reasonCode], ['rejected', 'NOT_AVAILABLE']);
  await f.restart(30);
  assert.notEqual(await f.pulse(false), 'NEEDS_ATTENTION');
  assert.equal(order(), undefined);
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n, 2);
  const { craft } = JSON.parse(f.one(`SELECT e.fact FROM world_effects e JOIN native_calls n ON n.receiptId=e.receipt_id
    WHERE n.callId='pickup' AND n.state='returned'`).fact).changes;
  assert.equal(craft.startReceiptId, job.startReceiptId);
  const chips = f.db.prepare("SELECT id,holderId FROM world_entities WHERE defId='part.chip'").all();
  assert.deepEqual(chips.map(c => [c.id, c.holderId]), [[craft.outputId, 'pilot']]);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(f.requests.length, 3 + 2 + 2 + 4); // four explicit turns, seven I05 continuations, no recovery calls
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, f.requests.length);
});
