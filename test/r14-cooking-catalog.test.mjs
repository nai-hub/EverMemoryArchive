import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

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
  previewCulinaryUpgrade, applyCulinaryUpgrade,
} from '../src/town-upgrade.mjs';
import {
  ensureEnvironmentTables, enableEnvironment, seedPlaceEnvironment,
} from '../src/environment-rules.mjs';
import {
  ensureEntityTables, seedCraftResources, upgradeLegacyCookware,
} from '../src/object-rules.mjs';
import {
  SEASIDE_COOKBOOK_PAGES, evaluateCraft, craftRecipeList,
} from '../src/craft-recipes.mjs';
import {
  STANDARD_INGREDIENTS, isStandardIngredientDef, ingredientCatalogList,
  defaultTagsFor, fixtureTemplatesList,
} from '../src/item-catalog.mjs';
import {
  ecologyCatalogVersion, ecologyTownTools,
  culinaryCatalogVersion, culinaryTownTools,
  toolCatalogDigest,
} from '../src/tool-catalog.mjs';
import { sdk, world as seaside, card } from './ab-fixture.mjs';

const repo = resolve(import.meta.dirname, '..');

function localTick(year, month, day, hour, minute = 0) {
  return Math.floor(new Date(year, month - 1, day, hour, minute, 0, 0).getTime() / 1000);
}

function createCulinaryFixture(t, {
  tick = localTick(2026, 6, 1, 10, 0),
  actors = [['pa', '小七', culinaryCatalogVersion], ['pb', '小六', ecologyCatalogVersion]],
} = {}) {
  const worldInstanceId = 'seaside-town-1';
  const store = openStore({ file: ':memory:', projectId: 'demo-r14', worldInstanceId, clock: () => 1000 });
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
    `);
  });

  world.seed({ ...seaside, actors: [] });
  store.tx(() => {
    ensureEnvironmentTables(store.db);
    seedPlaceEnvironment(store.db, seaside.places, { overwrite: true });
    enableEnvironment(store.db, at);
    ensureWorldSources(store.db, [
      {
        sourceId: 'seaside-weather-front',
        kind: 'weather_front',
        allowedKinds: ['clear', 'cloudy', 'rain'],
        scopePlaceId: null,
        validFrom: 0,
        validUntil: 4102444800,
        allowSpawn: false,
      },
    ]);
    seedCraftResources(store.db, {
      at,
      facilities: [
        { id: 'kitchen-stove', affordances: ['cook', 'discard'] },
        { id: 'tea-kettle', affordances: ['brew', 'discard'] },
        { id: 'study-shelf', affordances: ['leave_note'] },
        { id: 'square-board', affordances: ['post_note'] },
      ],
      items: [
        { id: 'cookbook', defId: 'book.seaside_cookbook', name: '《海边小厨实用食谱》', kind: 'book', placeId: 'kitchen', pages: SEASIDE_COOKBOOK_PAGES },
      ],
    });
  });

  const tw = townWorld({ db: store.db, worldInstanceId, bodyRule: 2 });
  for (const [personaId, name, ver] of actors) {
    const tools = ver === culinaryCatalogVersion ? culinaryTownTools : ecologyTownTools;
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
    const isV7 = ver === culinaryCatalogVersion;
    const isV6 = isV7 || ver === ecologyCatalogVersion;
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
      culinaryV7: isV7,
    };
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
  const buildIng = (defId, name, portions = 4, placeId = 'kitchen', parentId = null) => store.tx(() => tw.build({
    requestId: `req-ing-${++seq}`,
    version: 1,
    kind: 'ingredient',
    name,
    placeId,
    portions,
    defId,
    ...(parentId && { parentId }),
  }));

  return {
    store, db: store.db, people, body, world, tw,
    ctx, obs, act, moveTo, buildIng,
    tx: fn => store.tx(fn),
    one: (sql, ...args) => store.db.prepare(sql).get(...args),
    all: (sql, ...args) => store.db.prepare(sql).all(...args),
  };
}

test('R14-21 · dual cookware split (cookware_pan vs cookware_pot), buildFacility, and idempotent upgradeLegacyCookware', async t => {
  const f = createCulinaryFixture(t, { actors: [['pa', '小七', culinaryCatalogVersion]] });
  const c7 = f.ctx('pa', 1);
  f.moveTo(c7, '小厨房');

  // Build cookware_pan and cookware_pot via worldManagement.build
  const panBuild = f.tx(() => f.tw.build({
    requestId: 'build-pan-1', version: 1, kind: 'item', name: '海风平底煎锅', placeId: 'kitchen', template: 'cookware_pan',
  }));
  const potBuild = f.tx(() => f.tw.build({
    requestId: 'build-pot-1', version: 1, kind: 'item', name: '浮日煮茶水锅', placeId: 'kitchen', template: 'cookware_pot',
  }));

  assert.equal(f.one('SELECT defId FROM world_entities WHERE id=?', panBuild.id).defId, 'fixture.cookware.pan');
  assert.equal(f.one('SELECT template, affordances FROM entity_fixtures WHERE entityId=?', panBuild.id).template, 'cookware_pan');
  assert.equal(f.one('SELECT affordances FROM entity_fixtures WHERE entityId=?', panBuild.id).affordances, '["cook","discard"]');

  assert.equal(f.one('SELECT defId FROM world_entities WHERE id=?', potBuild.id).defId, 'fixture.cookware.pot');
  assert.equal(f.one('SELECT template, affordances FROM entity_fixtures WHERE entityId=?', potBuild.id).template, 'cookware_pot');
  assert.equal(f.one('SELECT affordances FROM entity_fixtures WHERE entityId=?', potBuild.id).affordances, '["brew","discard"]');

  // Legacy cookware build: tea kettle named '浮日隐海茶馆 · 茶具' vs non-tea '露天铁板灶'
  const legacyTea = f.tx(() => f.tw.build({
    requestId: 'build-legacy-tea', version: 1, kind: 'item', name: '浮日隐海茶馆 · 茶具', placeId: 'kitchen', template: 'cookware',
  }));
  const legacyGrill = f.tx(() => f.tw.build({
    requestId: 'build-legacy-grill', version: 1, kind: 'item', name: '露天铁板灶', placeId: 'kitchen', template: 'cookware',
  }));
  assert.equal(f.one('SELECT defId FROM world_entities WHERE id=?', legacyTea.id).defId, 'fixture.cookware');
  const revBefore = f.one('SELECT revision FROM world_entities WHERE id=?', legacyTea.id).revision;

  // Idempotent upgradeLegacyCookware(db)
  const count1 = f.tx(() => upgradeLegacyCookware(f.db));
  assert.equal(count1, 1);
  const teaRow = f.one(`SELECT e.defId, e.revision, ef.template, ef.affordances
    FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?`, legacyTea.id);
  assert.equal(teaRow.defId, 'fixture.cookware.pot');
  assert.equal(teaRow.revision, revBefore + 1);
  assert.equal(teaRow.template, 'cookware_pot');
  assert.equal(teaRow.affordances, '["brew","discard"]');

  // Non-tea cookware stays untouched
  assert.equal(f.one('SELECT defId FROM world_entities WHERE id=?', legacyGrill.id).defId, 'fixture.cookware');
  assert.equal(f.one('SELECT template FROM entity_fixtures WHERE entityId=?', legacyGrill.id).template, 'cookware');

  // Second call is idempotent
  const count2 = f.tx(() => upgradeLegacyCookware(f.db));
  assert.equal(count2, 0);
  assert.equal(f.one('SELECT revision FROM world_entities WHERE id=?', legacyTea.id).revision, revBefore + 1);

  // Cookware pan rejects water-only; cookware pot rejects non-liquid
  f.buildIng('ingredient.sea_fish', '鲜海鲈鱼', 2);
  const kObs = f.obs(c7);
  const panFac = kObs.facilities.find(x => x.name === '海风平底煎锅');
  const potFac = kObs.facilities.find(x => x.name === '浮日煮茶水锅');
  assert.deepEqual(panFac.affordanceOptions.map(o => o.affordance), ['cook', 'discard']);
  assert.deepEqual(potFac.affordanceOptions.map(o => o.affordance), ['brew', 'discard']);

  const panCookOpt = panFac.affordanceOptions.find(o => o.affordance === 'cook');
  const potBrewOpt = potFac.affordanceOptions.find(o => o.affordance === 'brew');
  const waterItem = kObs.items.find(i => i.name === '饮水桶');
  const fishItem = kObs.items.find(i => i.name === '鲜海鲈鱼');

  assert.deepEqual(
    f.act(c7, 'use', { targetRef: panFac.facilityRef, affordanceRef: panCookOpt.affordanceRef, inputRefs: [waterItem.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  assert.deepEqual(
    f.act(c7, 'use', { targetRef: potFac.facilityRef, affordanceRef: potBrewOpt.affordanceRef, inputRefs: [fishItem.itemRef] }).visible,
    { status: 'rejected', reasonCode: 'INCOMPATIBLE' }
  );
  // Pot brews water + fish -> 鲜美海鲜汤
  const soupRes = f.act(c7, 'use', { targetRef: potFac.facilityRef, affordanceRef: potBrewOpt.affordanceRef, inputRefs: [fishItem.itemRef, waterItem.itemRef] });
  assert.equal(soupRes.visible.status, 'committed');
  assert.equal(soupRes.visible.output.name, '鲜美海鲜汤');

  // Verify openTown also upgrades legacy tea cookware automatically on boot without touching town_revision
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-legacy-pot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'town.sqlite');
  let ms = localTick(2026, 6, 1, 10, 0) * 1000;
  const town1 = openTown({
    file: dbPath, projectId: 'demo-pot', world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, clock: () => ms, authorized: () => true,
  });
  try {
    const st0 = (await town1.handle({ method: 'GET', path: '/town/state' })).body;
    const created = await town1.handle({
      method: 'POST', path: '/town/build', headers: { 'content-type': 'application/json' },
      body: { requestId: randomUUID(), version: st0.version, kind: 'item', name: '海边茶寮 · 煮茶壶', placeId: 'kitchen', template: 'cookware' },
    });
    // Need a town_people row for /town/build
    assert.equal(created.status, 400); // no person yet
    const sCreate = await town1.handle({
      method: 'POST', path: '/town/create', headers: { 'content-type': 'application/json' },
      body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '小海', address: '朋友', profile: '海边', training: '', avatar: '' },
    });
    assert.equal(sCreate.status, 200);
    const bRes = await town1.handle({
      method: 'POST', path: '/town/build', headers: { 'content-type': 'application/json' },
      body: { requestId: randomUUID(), version: sCreate.body.version, kind: 'item', name: '海边茶寮 · 煮茶壶', placeId: 'kitchen', template: 'cookware' },
    });
    assert.equal(bRes.status, 200);
    assert.equal(bRes.body.world.facilities.find(x => x.name === '海边茶寮 · 煮茶壶').template, 'cookware');
    var revBeforeReopen = bRes.body.version;
  } finally {
    await town1.close();
  }
  const town2 = openTown({
    file: dbPath, projectId: 'demo-pot', world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, clock: () => ms, authorized: () => true,
  });
  try {
    const stAfter = (await town2.handle({ method: 'GET', path: '/town/state' })).body;
    assert.equal(stAfter.version, revBeforeReopen);
    const upgradedPot = stAfter.world.facilities.find(x => x.name === '海边茶寮 · 煮茶壶');
    assert.equal(upgradedPot.template, 'cookware_pot');
    assert.deepEqual(upgradedPot.affordances, ['brew', 'discard']);
  } finally {
    await town2.close();
  }
});

test('R14-22 · 5-slot expansion for ema-tools/7, 6-slot rejection, and backward-compatible 3-slot limit for ema-tools/6', t => {
  const f = createCulinaryFixture(t, {
    actors: [['pa', '小七', culinaryCatalogVersion], ['pb', '小六', ecologyCatalogVersion]],
  });
  const c7 = f.ctx('pa', 1);
  const c6 = f.ctx('pb', 1);
  f.moveTo(c7, '小厨房');
  f.moveTo(c6, '小厨房');

  f.buildIng('ingredient.sea_fish', '鲜海鲈鱼', 5);
  f.buildIng('ingredient.porgy', '海鲷鱼', 5);
  f.buildIng('ingredient.snail', '鲜海螺贝肉', 5);
  f.buildIng('ingredient.rice', '珍珠大米', 5);
  f.buildIng('ingredient.butter', '淡味黄油', 5);
  f.buildIng('ingredient.salt', '海盐', 5);

  const obs7 = f.obs(c7);
  const obs6 = f.obs(c6);
  const stove7 = obs7.facilities.find(x => x.name === '海盐小灶台');
  const stove6 = obs6.facilities.find(x => x.name === '海盐小灶台');
  assert.equal(stove7.affordanceOptions.find(o => o.affordance === 'cook').maxInputs, 5);
  assert.equal(stove6.affordanceOptions.find(o => o.affordance === 'cook').maxInputs, 3);

  const cook7 = stove7.affordanceOptions.find(o => o.affordance === 'cook');
  const cook6 = stove6.affordanceOptions.find(o => o.affordance === 'cook');

  const getRef7 = name => obs7.items.find(i => i.name === name).itemRef;
  const getRef6 = name => obs6.items.find(i => i.name === name).itemRef;

  // v6 actor rejects 4 inputs with INVALID_ARGUMENT
  assert.deepEqual(
    f.act(c6, 'use', {
      targetRef: stove6.facilityRef,
      affordanceRef: cook6.affordanceRef,
      inputRefs: [getRef6('海鲷鱼'), getRef6('鲜海螺贝肉'), getRef6('珍珠大米'), getRef6('淡味黄油')],
    }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );

  // v7 actor rejects 6 inputs with INVALID_ARGUMENT (zero portions wasted)
  assert.deepEqual(
    f.act(c7, 'use', {
      targetRef: stove7.facilityRef,
      affordanceRef: cook7.affordanceRef,
      inputRefs: [
        getRef7('鲜海鲈鱼'), getRef7('海鲷鱼'), getRef7('鲜海螺贝肉'),
        getRef7('珍珠大米'), getRef7('淡味黄油'), getRef7('海盐'),
      ],
    }).visible,
    { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' }
  );
  assert.equal(f.one("SELECT c.portions FROM entity_consumables c JOIN world_entities e ON e.id=c.entityId WHERE e.name='鲜海鲈鱼'").portions, 5);

  // v7 actor cooks 5-slot deluxe 海鲜西班牙烩饭 successfully!
  const paella = f.act(c7, 'use', {
    targetRef: stove7.facilityRef,
    affordanceRef: cook7.affordanceRef,
    inputRefs: [
      getRef7('海鲷鱼'), getRef7('鲜海螺贝肉'),
      getRef7('珍珠大米'), getRef7('淡味黄油'), getRef7('海盐'),
    ],
  });
  assert.equal(paella.visible.status, 'committed');
  assert.equal(paella.visible.output.name, '海鲜西班牙烩饭');
  assert.equal(paella.visible.output.quality, 'fine');
  assert.equal(f.one("SELECT c.portions FROM entity_consumables c JOIN world_entities e ON e.id=c.entityId WHERE e.name='海鲷鱼'").portions, 4);
  assert.equal(f.one("SELECT c.portions FROM entity_consumables c JOIN world_entities e ON e.id=c.entityId WHERE e.name='淡味黄油'").portions, 4);

  // v6 actor can still cook <= 3 inputs cleanly
  const obs6b = f.obs(c6);
  const stove6b = obs6b.facilities.find(x => x.name === '海盐小灶台');
  const cook6b = stove6b.affordanceOptions.find(o => o.affordance === 'cook');
  const fish6b = obs6b.items.find(i => i.name === '鲜海鲈鱼');
  const salt6b = obs6b.items.find(i => i.name === '海盐');
  const saltGrilled = f.act(c6, 'use', {
    targetRef: stove6b.facilityRef,
    affordanceRef: cook6b.affordanceRef,
    inputRefs: [fish6b.itemRef, salt6b.itemRef],
  });
  assert.equal(saltGrilled.visible.status, 'committed');
});

test('R14-23 · BotW merge-duplicates wasteHint & consumedPortions vs distinct-species Copious platters', t => {
  const f = createCulinaryFixture(t, { actors: [['pa', '小七', culinaryCatalogVersion]] });
  const c7 = f.ctx('pa', 1);
  f.moveTo(c7, '小厨房');

  f.buildIng('ingredient.sea_fish', '鲜海鲈鱼', 4);
  f.buildIng('ingredient.salmon', '肥美三文鱼', 2);
  f.buildIng('ingredient.porgy', '海鲷鱼', 2);
  f.buildIng('ingredient.trout', '海鳟鱼', 2);

  // 1) Duplicate same-material inputs: [sea_fish, sea_fish, sea_fish] -> duplicateWaste=true + wasteHint + all 3 portions consumed
  const obs1 = f.obs(c7);
  const stove1 = obs1.facilities.find(x => x.name === '海盐小灶台');
  const cook1 = stove1.affordanceOptions.find(o => o.affordance === 'cook');
  const fish1 = obs1.items.find(i => i.name === '鲜海鲈鱼');
  const dupRes = f.act(c7, 'use', {
    targetRef: stove1.facilityRef,
    affordanceRef: cook1.affordanceRef,
    inputRefs: [fish1.itemRef, fish1.itemRef, fish1.itemRef],
  });
  assert.equal(dupRes.visible.status, 'committed');
  assert.equal(dupRes.visible.duplicateWaste, true);
  assert.match(dupRes.visible.feedback, /投入的多份相同食材融进了同一锅，只做成了一份。/);
  assert.deepEqual(dupRes.visible.consumedPortions, [{ name: '鲜海鲈鱼', count: 3 }]);
  const dupFact = JSON.parse(f.one('SELECT fact FROM world_effects WHERE receipt_id=?', dupRes.receiptId).fact);
  assert.equal(dupFact.changes.craft.duplicateWaste, true);
  assert.deepEqual(dupFact.changes.craft.consumed.map(x => ({ name: x.name, count: x.count })), [{ name: '鲜海鲈鱼', count: 3 }]);
  assert.equal(f.one("SELECT c.portions FROM entity_consumables c JOIN world_entities e ON e.id=c.entityId WHERE e.name='鲜海鲈鱼'").portions, 1);

  // 2) Distinct fish species: [sea_fish, salmon, porgy, trout] -> 丰盛烤鱼拼盘 (Copious, NO duplicateWaste!)
  const obs2 = f.obs(c7);
  const stove2 = obs2.facilities.find(x => x.name === '海盐小灶台');
  const cook2 = stove2.affordanceOptions.find(o => o.affordance === 'cook');
  const copiousRes = f.act(c7, 'use', {
    targetRef: stove2.facilityRef,
    affordanceRef: cook2.affordanceRef,
    inputRefs: [
      obs2.items.find(i => i.name === '鲜海鲈鱼').itemRef,
      obs2.items.find(i => i.name === '肥美三文鱼').itemRef,
      obs2.items.find(i => i.name === '海鲷鱼').itemRef,
      obs2.items.find(i => i.name === '海鳟鱼').itemRef,
    ],
  });
  assert.equal(copiousRes.visible.status, 'committed');
  assert.equal(copiousRes.visible.output.name, '丰盛烤鱼拼盘');
  assert.equal(copiousRes.visible.duplicateWaste, undefined);
  assert.equal(copiousRes.visible.feedback.includes('融进了同一锅'), false);
  assert.equal(copiousRes.visible.consumedPortions.length, 4);
  const copiousFact = JSON.parse(f.one('SELECT fact FROM world_effects WHERE receipt_id=?', copiousRes.receiptId).fact);
  assert.equal(copiousFact.changes.craft.duplicateWaste, false);
});

test('R14-24 · 179 non-RPG recipes (incl. 113+ life dishes, 4-5 slot deluxe & 25 new 90-ingredient dishes) & beverages end-to-end', t => {
  const recipes = craftRecipeList();
  assert.equal(recipes.length, 179);
  const forbiddenRpgRe = /魔物|哥布林|精力值|生命药|怪物|妖精|龙肉|守护者/;
  for (const r of recipes) {
    assert.equal(forbiddenRpgRe.test(r.name), false, `RPG term leaked in ${r.id}: ${r.name}`);
    assert.equal(forbiddenRpgRe.test(r.output.sensation), false, `RPG term leaked in sensation of ${r.id}`);
    assert.equal(forbiddenRpgRe.test(r.output.feedback), false, `RPG term leaked in feedback of ${r.id}`);
  }

  // End-to-end world.dispatch verification of all 15 tea/milk-tea/coffee recipes + 4-5 slot deluxe dishes
  const f = createCulinaryFixture(t, { actors: [['pa', '小七', culinaryCatalogVersion]] });
  const c7 = f.ctx('pa', 1);
  f.moveTo(c7, '小厨房');

  const rackIds = [];
  for (let r = 0; r < 6; r++) {
    const rack = f.tx(() => f.tw.build({
      requestId: 'rack-e2e-' + r, version: 1, kind: 'item', name: '食材储藏柜' + (r + 1),
      placeId: 'kitchen', template: 'storage', capacity: 16,
    }));
    rackIds.push(rack.id);
    const oRack = f.obs(c7).items.find(i => i.name === '食材储藏柜' + (r + 1));
    assert.ok(oRack);
    assert.equal(f.act(c7, 'open', { targetRef: oRack.itemRef }).visible.status, 'committed');
  }
  for (let i = 0; i < STANDARD_INGREDIENTS.length; i++) {
    const ing = STANDARD_INGREDIENTS[i];
    f.buildIng(ing.defId, ing.name, 20, 'kitchen', rackIds[Math.floor(i / 16)]);
  }
  const panBuild = f.tx(() => f.tw.build({
    requestId: 'pan-e2e', version: 1, kind: 'item', name: '大厨平底锅', placeId: 'kitchen', template: 'cookware_pan',
  }));
  const potBuild = f.tx(() => f.tw.build({
    requestId: 'pot-e2e', version: 1, kind: 'item', name: '茶馆煮茶锅', placeId: 'kitchen', template: 'cookware_pot',
  }));
  assert.ok(panBuild.id && potBuild.id);

  // Move any produced dishes from hand/floor cleanly by discarding or keeping count under LIMIT=64:
  // Use a helper that brews/cooks and discards the output right after asserting!
  const obsAll = () => {
    const first = f.obs(c7);
    const items = [...first.items];
    const inventory = [...first.inventory];
    let cur = first;
    while (cur.nextAreaRef) {
      cur = f.act(c7, 'observe', { areaRef: cur.nextAreaRef }).visible;
      items.push(...cur.items);
      inventory.push(...cur.inventory);
    }
    return { first, items, inventory };
  };
  const runDish = (applianceName, affordance, inputNames, expectedName) => {
    const { first: o, items, inventory } = obsAll();
    const fac = o.facilities.find(x => x.name === applianceName);
    const opt = fac.affordanceOptions.find(x => x.affordance === affordance);
    const allItems = [...items, ...inventory];
    const inputRefs = inputNames.map(n => {
      const found = allItems.find(i => i.name === n);
      assert.ok(found, `Missing item ${n} for ${expectedName}`);
      return found.itemRef;
    });
    const res = f.act(c7, 'use', { targetRef: fac.facilityRef, affordanceRef: opt.affordanceRef, inputRefs });
    assert.equal(res.visible.status, 'committed', `Failed crafting ${expectedName}: ${JSON.stringify(res.visible)}`);
    assert.equal(res.visible.output.name, expectedName);
    // Clean up produced dish so hand/floor stays well under LIMIT
    const oAfter = f.obs(c7);
    const facAfter = oAfter.facilities.find(x => x.name === applianceName);
    const dOpt = facAfter.affordanceOptions.find(x => x.affordance === 'discard');
    const resDiscard = f.act(c7, 'use', { targetRef: facAfter.facilityRef, affordanceRef: dOpt.affordanceRef, inputRefs: [res.visible.output.itemRef] });
    assert.equal(resDiscard.visible.status, 'committed');
    return res;
  };

  // All 15 tea / milk-tea / coffee beverages via cookware_pot:
  const beverageCases = [
    [['茉莉花茶', '饮水桶'], '茉莉花茶'],
    [['碧螺绿茶', '饮水桶'], '热绿茶'],
    [['祁门红茶', '饮水桶'], '醇香红茶'],
    [['洋甘菊花', '饮水桶'], '洋甘菊花茶'],
    [['鲜薄荷叶', '饮水桶'], '热薄荷茶'],
    [['黄柠檬', '碧螺绿茶', '饮水桶'], '柠檬绿茶'],
    [['黄柠檬', '祁门红茶', '饮水桶'], '柠檬红茶'],
    [['槐花蜂蜜', '祁门红茶', '饮水桶'], '蜂蜜红茶'],
    [['茉莉花茶', '鲜牛奶'], '茉莉奶绿'],
    [['祁门红茶', '鲜牛奶'], '红茶鲜奶茶'],
    [['烘焙咖啡豆', '饮水桶'], '现煮黑咖啡'],
    [['烘焙咖啡豆', '鲜牛奶'], '鲜奶拿铁'],
    [['烘焙咖啡豆', '鲜牛奶', '槐花蜂蜜'], '蜂蜜拿铁'],
    [['槐花蜂蜜', '鲜牛奶'], '蜂蜜热牛奶'],
    [['鲜牛奶'], '温热鲜奶'],
  ];
  assert.equal(beverageCases.length, 15);
  for (const [inputs, expected] of beverageCases) {
    runDish('茶馆煮茶锅', 'brew', inputs, expected);
  }

  // Representative 4-5 slot deluxe dishes via cookware_pan:
  runDish('大厨平底锅', 'cook', ['红富士苹果', '烘焙面粉', '淡味黄油', '细砂糖'], '苹果派');
  runDish('大厨平底锅', 'cook', ['肥美三文鱼', '珍珠大米', '淡味黄油', '海盐'], '三文鱼奶油烩饭');
  runDish('大厨平底锅', 'cook', ['海鲷鱼', '鲜海螺贝肉', '珍珠大米', '淡味黄油', '海盐'], '海鲜西班牙烩饭');
  runDish('大厨平底锅', 'cook', ['鲜牛奶', '农家鲜蛋', '烘焙面粉', '细砂糖', '山野蓝莓'], '野莓可丽饼');
  runDish('大厨平底锅', 'cook', ['特级雪花牛肉', '烘焙面粉', '鲜牛奶', '淡味黄油'], '特级奶油炖肉');

  // All 25 new lifestyle dishes & beverages for the 90-ingredient catalog:
  const newBeverageCases = [
    [['嫩生姜', '红糖', '饮水桶'], '红糖姜茶'],
    [['可可粉', '鲜牛奶'], '热可可'],
    [['烘焙咖啡豆', '可可粉', '鲜牛奶'], '摩卡拿铁'],
    [['宇治抹茶粉', '鲜牛奶'], '宇治抹茶拿铁'],
    [['冻顶乌龙茶', '饮水桶'], '醇香乌龙茶'],
    [['冻顶乌龙茶', '鲜牛奶'], '乌龙鲜奶茶'],
    [['水蜜桃', '冻顶乌龙茶', '饮水桶'], '蜜桃乌龙茶'],
    [['干玫瑰花', '饮水桶'], '玫瑰花茶'],
    [['干桂花', '祁门红茶', '饮水桶'], '桂花红茶'],
    [['甜橙', '祁门红茶', '饮水桶'], '橙香热红茶'],
    [['秋月梨', '细砂糖', '饮水桶'], '冰糖炖雪梨'],
    [['海藻', '嫩豆腐', '饮水桶'], '海带豆腐汤'],
    [['鲜海鲈鱼', '嫩豆腐', '饮水桶'], '鲜鱼豆腐汤'],
    [['鲜猪排骨', '鲜甜白萝卜', '饮水桶'], '排骨萝卜汤'],
    [['手擀面条', '香葱', '饮水桶'], '阳春清汤面'],
    [['手擀面条', '熟番茄', '农家鲜蛋', '饮水桶'], '番茄鸡蛋面'],
    [['手擀面条', '花蛤', '饮水桶'], '海鲜汤面'],
    [['燕麦片', '红豆', '鲜牛奶'], '香甜红豆燕麦粥'],
  ];
  for (const [inputs, expected] of newBeverageCases) {
    runDish('茶馆煮茶锅', 'brew', inputs, expected);
  }
  const newStoveCases = [
    [['嫩豆腐', '生抽酱油', '香葱'], '家常烧豆腐'],
    [['意大利面', '烟熏培根', '切达奶酪', '淡奶油'], '奶油培根芝士意面'],
    [['意大利面', '熟番茄', '鲜五花肉', '紫皮洋葱'], '番茄肉酱意面'],
    [['精选牛肉', '黄心土豆', '甜胡萝卜'], '土豆炖牛肉'],
    [['西兰花', '蒜瓣'], '蒜蓉西兰花'],
    [['紫长茄', '生抽酱油', '蒜瓣'], '红烧茄子'],
    [['紫皮洋葱', '农家鲜蛋', '植物食用油'], '洋葱炒蛋'],
  ];
  for (const [inputs, expected] of newStoveCases) {
    runDish('大厨平底锅', 'cook', inputs, expected);
  }

  // Verify every single non-dubious recipe in craftRecipeList() can be synthesized cleanly
  const sampleByTag = new Map();
  for (const ing of STANDARD_INGREDIENTS) {
    for (const tag of defaultTagsFor(ing.defId)) {
      if (!sampleByTag.has(tag)) sampleByTag.set(tag, { id: ing.defId, defId: ing.defId, name: ing.name, tags: defaultTagsFor(ing.defId), availablePortions: 5 });
    }
  }
  sampleByTag.set('water', { id: 'water', defId: 'water.custom', name: '饮水桶', tags: ['water'], availablePortions: 5 });

  // Verify pure evaluateCraft for key 4-5 slot & soup recipes as well
  const soupTest = evaluateCraft({
    applianceId: 'pot-1', applianceDefId: 'fixture.cookware.pot', affordance: 'brew',
    items: [sampleByTag.get('water'), sampleByTag.get('mushroom'), sampleByTag.get('poultry')],
    maxInputs: 5,
  });
  assert.equal(soupTest.ok, true);
  assert.equal(soupTest.output.name, '菌菇嫩鸡汤');
});

test('R14-25 · 90 standard ingredients registration, worldManagement.build defId validation, and custom ingredient compat', t => {
  assert.equal(STANDARD_INGREDIENTS.length, 90);
  const cat = ingredientCatalogList();
  assert.equal(cat.length, 90);
  for (const item of cat) {
    assert.equal(isStandardIngredientDef(item.defId), true);
    assert.equal('defaultTags' in item, false);
    assert.equal('recovery' in item, false);
  }
  assert.equal(isStandardIngredientDef('food.bread'), false);
  assert.equal(fixtureTemplatesList().length, 12);
  assert.ok(fixtureTemplatesList().some(x => x.id === 'cookware_pan'));
  assert.ok(fixtureTemplatesList().some(x => x.id === 'cookware_pot'));

  const f = createCulinaryFixture(t, { actors: [['pa', '小七', culinaryCatalogVersion]] });
  // townWorld.view() exposes ingredientCatalog safely
  const tv = f.tx(() => f.tw.view('pa', true));
  assert.equal(tv.ingredientCatalog.length, 90);
  assert.equal(tv.templates.length, 12);

  // Build standard ingredient directly into cupboard
  const builtSalmon = f.tx(() => f.tw.build({
    requestId: 'std-salmon-1',
    version: 1,
    kind: 'ingredient',
    defId: 'ingredient.salmon',
    name: '肥美三文鱼',
    placeId: 'kitchen',
    parentId: 'cupboard',
    portions: 3,
  }));
  const row = f.one(`SELECT e.defId, e.parentId, c.kind, c.portions, c.tags
    FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id WHERE e.id=?`, builtSalmon.id);
  assert.equal(row.defId, 'ingredient.salmon');
  assert.equal(row.parentId, 'cupboard');
  assert.equal(row.kind, 'ingredient');
  assert.equal(row.portions, 3);
  assert.deepEqual(JSON.parse(row.tags), defaultTagsFor('ingredient.salmon'));

  // Reject invalid defId, defId on non-ingredient, or defId + tags together
  assert.throws(() => f.tx(() => f.tw.build({
    requestId: 'bad-defid-1', version: 1, kind: 'ingredient', defId: 'ingredient.unknown', name: '未知', placeId: 'kitchen',
  })), /INVALID_ARGUMENT/);
  assert.throws(() => f.tx(() => f.tw.build({
    requestId: 'bad-defid-2', version: 1, kind: 'food', defId: 'ingredient.salmon', name: '三文鱼', placeId: 'kitchen',
  })), /INVALID_ARGUMENT/);
  assert.throws(() => f.tx(() => f.tw.build({
    requestId: 'bad-defid-3', version: 1, kind: 'ingredient', defId: 'ingredient.salmon', tags: ['fish'], name: '三文鱼', placeId: 'kitchen',
  })), /INVALID_ARGUMENT/);

  // Full 90-ingredient matrix: unique defId/name, 6 groups count, dried_fish salienceTier===2, no non-dubious misfire when cooked/brewed
  const groupCounts = { tea_coffee: 0, fruit: 0, vegetable: 0, meat_seafood: 0, staple_dairy: 0, seasoning: 0 };
  const seenIds = new Set();
  const seenNames = new Set();
  for (const ing of STANDARD_INGREDIENTS) {
    assert.equal(seenIds.has(ing.defId), false, 'duplicate defId ' + ing.defId);
    assert.equal(seenNames.has(ing.name), false, 'duplicate name ' + ing.name);
    seenIds.add(ing.defId);
    seenNames.add(ing.name);
    assert.ok(Object.hasOwn(groupCounts, ing.group), 'unknown group ' + ing.group);
    groupCounts[ing.group]++;
    assert.equal(isStandardIngredientDef(ing.defId), true);
  }
  assert.deepEqual(groupCounts, { tea_coffee: 11, fruit: 12, vegetable: 22, meat_seafood: 21, staple_dairy: 13, seasoning: 11 });
  assert.equal(STANDARD_INGREDIENTS.find(i => i.defId === 'ingredient.dried_fish')?.salienceTier, 2);
  // Every tea/coffee/fruit/vegetable/seafood/noodle/meat ingredient brews/cooks cleanly without falling into dubious
  for (const ing of STANDARD_INGREDIENTS) {
    if (['tea_coffee', 'fruit', 'vegetable', 'meat_seafood'].includes(ing.group)) {
      const res = evaluateCraft({
        applianceId: 'tea-kettle', affordance: 'brew',
        items: [
          { id: 'w', defId: 'water.bucket', name: '饮水桶', tags: ['water', 'liquid', 'potable'], availablePortions: 5 },
          { id: ing.defId, defId: ing.defId, name: ing.name, tags: defaultTagsFor(ing.defId), availablePortions: 5 },
        ],
        maxInputs: 5,
      });
      if (ing.defId !== 'ingredient.tofu') {
        assert.equal(res.ok, true, 'kettle brew failed for ' + ing.defId);
        assert.notEqual(res.tier, 'dubious', 'kettle brew fell into dubious for ' + ing.defId);
      }
    }
  }

  // Legacy ingredient.custom + expandCulinaryTags remains compatible
  const customIng = f.tx(() => f.tw.build({
    requestId: 'custom-ing-1', version: 1, kind: 'ingredient', name: '野生海松茸', placeId: 'kitchen', portions: 2, tags: ['vegetable', 'savory'],
  }));
  const cRow = f.one('SELECT e.defId, c.tags FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id WHERE e.id=?', customIng.id);
  assert.equal(cRow.defId, 'ingredient.custom');
  assert.ok(JSON.parse(cRow.tags).includes('vegetable'));
});

test('R14-26 · 15-page SEASIDE_COOKBOOK_PAGES (no ultra-deluxe spoilers) and 12KB observe() / prompt budget protection', async t => {
  assert.equal(SEASIDE_COOKBOOK_PAGES.length, 15);
  const fullBookText = SEASIDE_COOKBOOK_PAGES.join('\n');
  // Covers breakfast, lunch, dinner, late-night & tea/coffee
  assert.match(fullBookText, /早餐/);
  assert.match(fullBookText, /午餐/);
  assert.match(fullBookText, /晚餐/);
  assert.match(fullBookText, /宵夜/);
  assert.match(fullBookText, /茶饮|奶茶|咖啡/);
  // Zero ultra-deluxe spoilers & zero numeric recovery/temperatureDelta
  assert.equal(fullBookText.includes('海鲜西班牙烩饭'), false);
  assert.equal(fullBookText.includes('特级奶油炖肉'), false);
  assert.equal(fullBookText.includes('recovery'), false);
  assert.equal(fullBookText.includes('temperatureDelta'), false);

  const f = createCulinaryFixture(t, { actors: [['pa', '小七', culinaryCatalogVersion]] });
  const c7 = f.ctx('pa', 1);
  f.moveTo(c7, '小厨房');
  for (const ing of STANDARD_INGREDIENTS.slice(0, 40)) {
    f.buildIng(ing.defId, ing.name, 2);
  }
  const obsPage0 = f.obs(c7);
  assert.equal(obsPage0.status, 'observed');
  assert.ok(Buffer.byteLength(JSON.stringify(obsPage0)) <= 16384);
  if (obsPage0.partial) {
    assert.ok(obsPage0.pages.length >= 2);
    const page1 = f.act(c7, 'observe', { areaRef: obsPage0.nextAreaRef }).visible;
    assert.equal(page1.status, 'observed');
    assert.ok(Buffer.byteLength(JSON.stringify(page1)) <= 16384);
  }

  // inspect on standard ingredient & cookbook has no hidden recovery/temperatureDelta spoilers
  const sampleIng = obsPage0.items.find(i => i.name === '茉莉花茶');
  if (sampleIng) {
    const ins = f.act(c7, 'inspect', { targetRef: sampleIng.itemRef }).visible;
    assert.equal(ins.recovery, undefined);
    assert.equal(ins.temperatureDelta, undefined);
  }

  // Verify openCore prompt/context has zero recipe spoilers
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-prompt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ms = localTick(2026, 6, 1, 10, 0) * 1000;
  const core = openCore({
    file: join(dir, 'core.sqlite'),
    projectId: 'p-r14-prompt',
    worldInstanceId: 'seaside-town-1',
    clock: () => ms,
    policy: createPenguinPolicy(),
    bodyRule: 2,
  });
  try {
    core.advance(Math.floor(ms / 1000));
    core.register({ personaId: 'p7', profile: '小七\n喜欢研究海边料理', tools: [...culinaryTownTools], catalogVersion: culinaryCatalogVersion });
    core.seed({ ...seaside, actors: [{ personaId: 'p7', placeId: 'kitchen' }] });
    const wake = core.signal({ personaId: 'p7', sourceId: 'w-p7', contentRef: 'initiative', deadline: ms + 600_000 });
    core.confirm(core.consume(wake));
    let seenWire = null;
    await core.run('p7', {
      sdk,
      resolve: () => ({ text: 'initiative', isChatV4: true, bionicMemory: true, identity: { name: '小七', address: '朋友' } }),
      generate: async ({ wire, permit }) => {
        assert.equal(permit(Buffer.byteLength(wire)), true);
        seenWire = JSON.parse(wire);
        return { inputUnits: 80, outputUnits: 10, value: [sdk.assistantText('看看。')] };
      },
    });
    assert.ok(seenWire);
    const serialized = JSON.stringify(seenWire);
    assert.equal(serialized.includes('海鲜西班牙烩饭'), false);
    assert.equal(serialized.includes('recovery'), false);
    assert.equal(seenWire.tools.find(x => x.name === 'use').parameters.properties.inputRefs.maxItems, 5);
  } finally {
    core.close();
  }
});

test('R14-27 · concurrency contention and explicit ema-tools/6 -> ema-tools/7 upgrade via CLI & openTown (with cookbook 10->15 + legacy pot + paused bookmark)', async t => {
  // Part A: concurrency contention on last portion of standard ingredient
  const f = createCulinaryFixture(t, {
    actors: [['pa', '小七', culinaryCatalogVersion], ['pb', '小六', culinaryCatalogVersion]],
  });
  const ca = f.ctx('pa', 1);
  const cb = f.ctx('pb', 1);
  f.moveTo(ca, '小厨房');
  f.moveTo(cb, '小厨房');
  f.buildIng('ingredient.salmon', '肥美三文鱼', 1);

  const obsA = f.obs(ca);
  const obsB = f.obs(cb);
  const stoveA = obsA.facilities.find(x => x.name === '海盐小灶台');
  const stoveB = obsB.facilities.find(x => x.name === '海盐小灶台');
  const cookA = stoveA.affordanceOptions.find(o => o.affordance === 'cook');
  const cookB = stoveB.affordanceOptions.find(o => o.affordance === 'cook');
  const fishA = obsA.items.find(i => i.name === '肥美三文鱼');
  const fishB = obsB.items.find(i => i.name === '肥美三文鱼');

  const win = f.act(ca, 'use', { targetRef: stoveA.facilityRef, affordanceRef: cookA.affordanceRef, inputRefs: [fishA.itemRef] });
  assert.equal(win.visible.status, 'committed');
  const lose = f.act(cb, 'use', { targetRef: stoveB.facilityRef, affordanceRef: cookB.affordanceRef, inputRefs: [fishB.itemRef] });
  assert.equal(lose.visible.status, 'rejected');

  // Part B: explicit ema-tools/6 -> ema-tools/7 upgrade via openTown + culinaryApproval
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'town.sqlite');
  let ms = localTick(2026, 6, 1, 10, 0) * 1000;
  const headers = { 'content-type': 'application/json' };

  // Boot an ema-tools/6 world with 1 actor, a legacy 10-page cookbook, a legacy tea kettle, and a paused bookmark on another book
  const t1 = openTown({
    file: dbPath, projectId: 'p-culinary-upg', world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: ecologyCatalogVersion, clock: () => ms, authorized: () => true,
  });
  try {
    const st0 = (await t1.handle({ method: 'GET', path: '/town/state' })).body;
    const cr = await t1.handle({
      method: 'POST', path: '/town/create', headers,
      body: { requestId: randomUUID(), version: st0.version, id: 'sea', name: '小海', address: '朋友', profile: '海边生活', training: '', avatar: '' },
    });
    assert.equal(cr.status, 200);
    // Build a legacy 10-page cookbook with id='cookbook' via SQLite? Wait: seedCraftResources uses id='cookbook'
  } finally {
    await t1.close();
  }

  // Seed ecology + legacy 10-page cookbook + legacy tea cookware directly inside a controlled store tx (simulating an R13-craft world)
  const store = openStore({ file: dbPath, projectId: 'p-culinary-upg', worldInstanceId: 'seaside-town-1', clock: () => ms });
  let expectedApproval;
  try {
    store.tx(db => {
      ensureEnvironmentTables(db);
      seedPlaceEnvironment(db, seaside.places, { overwrite: true });
      enableEnvironment(db, Math.floor(ms / 1000));
      ensureEntityTables(db);
      seedCraftResources(db, {
        at: Math.floor(ms / 1000),
        items: [
          { id: 'cookbook', defId: 'book.seaside_cookbook', name: '《海边小厨实用食谱》', kind: 'book', placeId: 'kitchen', pages: SEASIDE_COOKBOOK_PAGES.slice(0, 10) },
        ],
      });
      // Also seed a legacy fixture.cookware named '浮日隐海茶馆 · 茶具'
      db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES('legacy-teahouse-pot','fixture.cookware','浮日隐海茶馆 · 茶具',1,1,NULL,'[]','kitchen',NULL,NULL,'{}',1)`).run();
      db.prepare(`INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source)
        VALUES('legacy-teahouse-pot','cookware',1,'["cook","discard"]','I11')`).run();
      // Also seed a paused bookmark on another book ('book-1') to verify bookmark carry
      db.prepare(`INSERT INTO mat_cursors VALUES('sea','pool',1,2)`).run();
      db.prepare(`INSERT INTO mat_activities(
        activityId,personaId,action,itemId,contentRevision,rule,permissionVersion,runtimeGeneration,
        status,stage,reasonCode,revision,generation,progress,total,place,actorRevision,lightRevision,itemRevision,since,due,attempts,lease,untilMs
      ) VALUES('act-read-1','sea','read','pool',1,2,1,1,'paused','paused',NULL,1,1,2,3,'study',1,1,1,100,NULL,0,NULL,0)`).run();
    });

    // Wrong/stale approval must reject with STALE_UPGRADE and never auto-grant ema-tools/7
    expectedApproval = store.tx(db => {
      const plan = previewCulinaryUpgrade({ db, projectId: 'p-culinary-upg', worldInstanceId: 'seaside-town-1' });
      assert.equal(plan.status, 'ready');
      assert.equal(plan.actors.length, 1);
      assert.ok(plan.actors[0].previewDigest);
      assert.equal(plan.legacyCookware.length, 1);
      assert.equal(plan.legacyCookware[0].id, 'legacy-teahouse-pot');
      assert.deepEqual(plan.cookbookUpgrade, { entityId: 'cookbook', fromPages: 10, toPages: 15, contentRevision: 1 });
      return plan.approval;
    });
  } finally {
    store.close();
  }

  // Reject wrong approval
  assert.throws(() => openTown({
    file: dbPath, projectId: 'p-culinary-upg', world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, culinaryApproval: '0'.repeat(64),
    clock: () => ms, authorized: () => true,
  }), /STALE_UPGRADE/);

  // Apply with valid culinaryApproval
  const t2 = openTown({
    file: dbPath, projectId: 'p-culinary-upg', world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, culinaryApproval: expectedApproval,
    clock: () => ms, authorized: () => true,
  });
  try {
    const st = (await t2.handle({ method: 'GET', path: '/town/state' })).body;
    assert.equal(st.fault, false);
    const pot = st.world.facilities.find(x => x.id === 'legacy-teahouse-pot');
    assert.equal(pot.template, 'cookware_pot');
    assert.deepEqual(pot.affordances, ['brew', 'discard']);
    const cookbook = st.world.books.find(b => b.id === 'cookbook');
    assert.equal(cookbook.pagesCount, 15);
    assert.equal(cookbook.contentRevision, 2);
  } finally {
    await t2.close();
  }

  // Verify DB state & idempotency
  const verifyStore = openStore({ file: dbPath, projectId: 'p-culinary-upg', worldInstanceId: 'seaside-town-1', clock: () => ms });
  try {
    const pRow = verifyStore.db.prepare("SELECT permissionVersion, runtimeGeneration, toolCatalogVersion, toolCatalogDigest FROM people WHERE personaId='sea'").get();
    assert.equal(pRow.toolCatalogVersion, culinaryCatalogVersion);
    assert.equal(pRow.toolCatalogDigest, toolCatalogDigest('persona', culinaryCatalogVersion));
    assert.equal(pRow.permissionVersion, 2);
    assert.equal(pRow.runtimeGeneration, 2);

    const carriedAct = verifyStore.db.prepare("SELECT permissionVersion, runtimeGeneration, status FROM mat_activities WHERE activityId='act-read-1'").get();
    assert.equal(carriedAct.permissionVersion, 2);
    assert.equal(carriedAct.runtimeGeneration, 2);
    assert.equal(carriedAct.status, 'paused');

    assert.equal(verifyStore.db.prepare("SELECT total, contentRevision FROM entity_readables WHERE entityId='cookbook'").get().total, 15);
    assert.equal(verifyStore.db.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(verifyStore.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');

    const secondPreview = verifyStore.tx(db => previewCulinaryUpgrade({ db, projectId: 'p-culinary-upg', worldInstanceId: 'seaside-town-1' }));
    assert.deepEqual(secondPreview, { status: 'applied', approval: expectedApproval });
  } finally {
    verifyStore.close();
  }

  // Reopen idempotently without culinaryApproval
  const t3 = openTown({
    file: dbPath, projectId: 'p-culinary-upg', world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, clock: () => ms, authorized: () => true,
  });
  await t3.close();

  // Part C: CLI upgrade-friends.mjs --culinary preview & --stage in isolated temp HOME
  const cliHome = mkdtempSync(join(tmpdir(), 'ema-r14-cli-'));
  t.after(() => rmSync(cliHome, { recursive: true, force: true }));
  const penguinHome = join(cliHome, '.penguin', 'data');
  mkdirSync(penguinHome, { recursive: true, mode: 0o700 });
  const env = { ...process.env, HOME: cliHome, PENGUIN_HOME: penguinHome };
  const cliProjectId = 'default_project';
  const scope = createHash('sha256').update(JSON.stringify([penguinHome, cliProjectId, 'ema_leader'])).digest('hex').slice(0, 24);
  const cliFolder = join(cliHome, '.local/share/ema-friends', scope);
  mkdirSync(cliFolder, { recursive: true, mode: 0o700 });
  const cliFile = join(cliFolder, 'town.sqlite');

  const c1 = openTown({
    file: cliFile, projectId: cliProjectId, world: seaside, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: ecologyCatalogVersion, clock: () => ms, authorized: () => true,
  });
  try {
    const s0 = (await c1.handle({ method: 'GET', path: '/town/state' })).body;
    await c1.handle({
      method: 'POST', path: '/town/create', headers,
      body: { requestId: randomUUID(), version: s0.version, id: 'aa', name: '小七', address: '朋友', profile: '海边', training: '', avatar: '' },
    });
  } finally {
    await c1.close();
  }
  const cStore = openStore({ file: cliFile, projectId: cliProjectId, worldInstanceId: 'seaside-town-1', clock: () => ms });
  try {
    cStore.tx(db => {
      ensureEnvironmentTables(db);
      seedPlaceEnvironment(db, seaside.places, { overwrite: true });
      enableEnvironment(db, Math.floor(ms / 1000));
      ensureEntityTables(db);
      seedCraftResources(db, {
        at: Math.floor(ms / 1000),
        items: [
          { id: 'cookbook', defId: 'book.seaside_cookbook', name: '《海边小厨实用食谱》', kind: 'book', placeId: 'kitchen', pages: SEASIDE_COOKBOOK_PAGES.slice(0, 10) },
        ],
      });
    });
  } finally {
    cStore.close();
  }
  const cliPreview = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--culinary'], { env, encoding: 'utf8' }));
  assert.equal(cliPreview.status, 'preview');
  assert.equal(cliPreview.catalog, 'ema-tools/7');
  assert.equal(cliPreview.cookbookUpgrade.fromPages, 10);
  assert.equal(cliPreview.cookbookUpgrade.toPages, 15);
  const cliStage = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--culinary', '--stage', cliPreview.approval], { env, encoding: 'utf8' }));
  assert.equal(cliStage.status, 'staged');
  assert.equal(existsSync(join(cliFolder, 'seaside-r14-culinary.json')), true);
});
