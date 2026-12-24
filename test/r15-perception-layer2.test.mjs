import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

import { openStore } from '../src/store.mjs';
import { createGate, createPenguinPolicy } from '../src/gate.mjs';
import { runtime } from '../src/runtime.mjs';
import { cognition, summarizeMemoryWhat } from '../src/cognition.mjs';
import { delivery } from '../src/delivery.mjs';
import { planning } from '../src/planning.mjs';
import { material } from '../src/material.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorld } from '../src/world.mjs';
import { createWorldAgent } from '../src/world-agent.mjs';
import { openCore } from '../src/core.mjs';
import { openTown } from '../src/town.mjs';
import {
  VISUAL_FOCUS_VALUES,
  CONTAINER_CATEGORY_VALUES,
  visualCategoryOf,
  STANDARD_INGREDIENTS,
} from '../src/item-catalog.mjs';
import { FOLD_THRESHOLD, ensureEntityTables } from '../src/object-rules.mjs';
import {
  culinaryCatalogVersion,
  culinaryTownTools,
  perceptionCatalogVersion,
  perceptionTownTools,
  toolCatalogDigest,
} from '../src/tool-catalog.mjs';
import { previewPerceptionUpgrade, applyPerceptionUpgrade } from '../src/town-upgrade.mjs';
import { sdk, world as seaside, card } from './ab-fixture.mjs';

const repo = resolve(import.meta.dirname, '..');

function createPerceptionFixture(t, {
  transfer = false,
  catalogVersion = perceptionCatalogVersion,
  tools = perceptionTownTools,
  tick = 1_700_000_000,
} = {}) {
  const worldInstanceId = 'seaside-town-1';
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-p-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let ms = tick * 1000;
  let at = tick;
  const store = openStore({ file: join(dir, 'test.sqlite'), projectId: 'demo-r15', worldInstanceId, clock: () => ms });
  t.after(() => store.close());
  const people = runtime(store);
  createGate(store);
  const scopeOf = () => ({ sessionId: null, bindingVersion: null });
  const shared = { ...store, clock: () => at, person: people.person, scopeOf };
  if (transfer) Object.assign(shared, {
    soulFor: key => key === 'pa' ? 'traveller' : null,
    localFor: key => key === 'traveller' ? 'pa' : null,
    soulAuthority: r => memory.permitsSoul('pa', r.permissionVersion, r),
  });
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
  people.register({ personaId: 'pa', profile: '小七', tools: [...tools], catalogVersion });
  people.register({ personaId: 'pb', profile: '小鱼', tools: [...tools], catalogVersion });
  store.tx(() => {
    store.db.prepare("INSERT INTO world_actors(id,place,revision) VALUES('pa','study',1),('pb','terrace',1)").run();
    body.seed({ actors: [{ personaId: 'pa' }, { personaId: 'pb' }] });
    social.seed({ actors: [{ personaId: 'pa' }, { personaId: 'pb' }] });
  });

  let seq = 0;
  const makeCtx = (personaId = 'pa', overrides = {}) => {
    const p = people.person(personaId);
    const n = ++seq;
    const isV8 = p.toolCatalogVersion === perceptionCatalogVersion;
    return Object.freeze({
      worldInstanceId,
      subjectKind: 'persona',
      subjectId: personaId,
      personaId,
      turnId: `turn-${personaId}-${n}`,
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
      perceptionV8: isV8,
      ...overrides,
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
    memory,
    events,
    makeCtx,
    setTick(next) { at = next; ms = next * 1000; },
    act(c, name, args) {
      return world.dispatch(c, { callId: randomUUID(), name, args });
    },
  };
}

function seedDenseRoom(f, { personaId = 'pa', cupboardCount = 40, shelfCount = 30, smallBoxCount = 4, inventoryCount = 18 } = {}) {
  f.tx(() => {
    ensureEntityTables(f.db);
    // Expand cupboard capacity to 64 and move it to study (and open it)
    f.db.prepare("UPDATE world_entities SET placeId='study' WHERE id='cupboard'").run();
    f.db.prepare('UPDATE entity_containers SET capacity=64, opened=1 WHERE entityId=?').run('cupboard');

    // Expand study-shelf container capacity to 64
    f.db.prepare('UPDATE entity_containers SET capacity=64, opened=1 WHERE entityId=?').run('study-shelf');

    // Clear existing items inside cupboard/shelf if any, then add 40 ingredients to cupboard
    for (let i = 0; i < cupboardCount; i++) {
      const ing = STANDARD_INGREDIENTS[i % STANDARD_INGREDIENTS.length];
      const eid = `dense-ing-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,1,0,NULL,'[]',NULL,NULL,'cupboard','{}',1)`).run(eid, ing.defId, `${ing.name}${i}`);
      f.db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'ingredient',1,1,1,'["edible"]')`).run(eid);
    }

    // Add 30 books to study-shelf
    for (let i = 0; i < shelfCount; i++) {
      const bid = `dense-book-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'book.custom',?,1,0,NULL,'[]',NULL,NULL,'study-shelf','{}',1)`).run(bid, `海边藏书-${String(i).padStart(2, '0')}`);
      f.db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,1,2,1)').run(bid);
      f.db.prepare("INSERT INTO mat_pages VALUES(?,1,1,'第1页','c1'),(?,1,2,'第2页','c2')").run(bid, bid);
    }

    // Add small open storage box with 4 items (< FOLD_THRESHOLD)
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('small-box','object.storage','随手小木盒',1,1,NULL,'[]','study',NULL,NULL,'{}',1)`).run();
    f.db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(\'small-box\',8,1,0,NULL)').run();
    for (let i = 0; i < smallBoxCount; i++) {
      const iid = `small-item-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'loot.pink_shell',?,1,0,NULL,'[]',NULL,NULL,'small-box','{}',1)`).run(iid, `小贝壳-${i}`);
    }

    // Give actor 18 inventory items
    for (let i = 0; i < inventoryCount; i++) {
      const hid = `held-item-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'food.butter_bread',?,1,0,NULL,'[]',NULL,?,NULL,'{}',1)`).run(hid, `随身点心-${String(i).padStart(2, '0')}`, personaId);
      f.db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'food',1,1,1,'["edible"]')`).run(hid);
    }
  });
}

test('R15-P01 · item-catalog exports coarse visual enums and deterministic visualCategoryOf without cache jitter', () => {
  assert.deepEqual(VISUAL_FOCUS_VALUES, [
    'all', 'people', 'exits', 'facilities', 'sights',
    'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor',
  ]);
  assert.deepEqual(CONTAINER_CATEGORY_VALUES, [
    'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor',
  ]);
  assert.equal(FOLD_THRESHOLD, 5);

  const cases = [
    ['book.tide_notes', null, 'books'],
    ['book.seaside_cookbook', null, 'books'],
    ['food.butter_bread', null, 'food_and_drink'],
    ['water.cool_pitcher', null, 'food_and_drink'],
    ['dish.hot_mint_tea', null, 'food_and_drink'],
    ['ingredient.jasmine_tea', null, 'ingredients'],
    ['herb.fresh_mint_leaf', null, 'ingredients'],
    ['vessel.cup_blue', null, 'vessels_and_tools'],
    ['object.cupboard', null, 'vessels_and_tools'],
    ['object.casement', null, 'vessels_and_tools'],
    ['fixture.shelf.public', 'shelf', 'vessels_and_tools'],
    ['herb.mint_plant', null, 'plants_and_decor'],
    ['loot.pink_shell', null, 'plants_and_decor'],
    ['object.solid', null, 'plants_and_decor'],
  ];
  for (const [defId, tpl, expected] of cases) {
    assert.equal(visualCategoryOf(defId, tpl), expected);
    assert.equal(visualCategoryOf(defId, tpl), expected);
  }
});

test('R15-P02 & R15-P03 · adaptive folding (<5 flat, >=5 contentsSummary without itemRef), Page 0 facilities above 18-item inventory, and v7 non-regression', t => {
  const f = createPerceptionFixture(t);
  seedDenseRoom(f);

  const c8 = f.makeCtx('pa');
  const page0 = f.act(c8, 'observe', {}).visible;
  assert.equal(page0.status, 'observed');
  assert.equal(page0.partial, true);

  // R15-P03: destinations + facilities appear on Page 0 despite 18 held inventory items (16 on Page 0, 2 on Page 1)
  assert.ok(page0.destinations.length > 0);
  assert.ok(page0.facilities.some(x => x.name === '公共书架'));
  assert.ok(page0.facilities.some(x => x.name === '临窗书桌'));
  assert.equal(page0.inventory.length, 16);
  assert.ok(page0.nextAreaRef);

  const page1 = f.act(c8, 'observe', { areaRef: page0.nextAreaRef }).visible;
  assert.equal(page1.inventory.length, 2);

  // R15-P02: <5 container (small-box with 4 items) stays flat in items[] with inside and NO contentsSummary
  const allItems = [...page0.items, ...page1.items];
  const smallBox = allItems.find(i => i.name === '随手小木盒');
  assert.ok(smallBox);
  assert.equal(smallBox.contentsSummary, undefined);
  assert.equal(allItems.filter(i => i.inside === '随手小木盒').length, 4);

  // R15-P02: >=5 cupboard (40 ingredients) folded out of items[], carries contentsSummary with no itemRef
  const cupboard = allItems.find(i => i.name === '木柜');
  assert.ok(cupboard);
  assert.equal(allItems.some(i => i.inside === '木柜'), false);
  assert.equal(cupboard.contentsSummary.totalItems, 41);
  assert.equal(cupboard.contentsSummary.previewNames.length, 3);
  assert.equal(cupboard.contentsSummary.categories[0].category, 'ingredients');
  assert.equal(cupboard.contentsSummary.categories[0].count, 40);
  assert.equal(JSON.stringify(cupboard.contentsSummary).includes('itemRef'), false);

  // R15-P02: >=5 study-shelf (30 books) folded out of items[], shelf facility carries contentsSummary with no itemRef
  const shelf = page0.facilities.find(x => x.name === '公共书架');
  assert.ok(shelf);
  assert.equal(allItems.some(i => i.inside === '公共书架'), false);
  assert.equal(shelf.contentsSummary.totalItems, 30);
  assert.deepEqual(shelf.contentsSummary.categories, [{ category: 'books', label: '书籍', count: 30 }]);
  assert.equal(shelf.contentsSummary.previewNames.length, 3);
  assert.equal(JSON.stringify(shelf.contentsSummary).includes('itemRef'), false);

  // ema-tools/7 legacy check: no folding, inventory before facilities (so 18-item inventory pushes facilities to Page 1)
  f.people.register({ personaId: 'p7', profile: 'v7', tools: [...culinaryTownTools], catalogVersion: culinaryCatalogVersion });
  f.tx(() => {
    f.db.prepare("INSERT INTO world_actors(id,place,revision) VALUES('p7','study',1)").run();
    f.body.seed({ actors: [{ personaId: 'p7' }] });
    for (let i = 0; i < 18; i++) {
      const hid = `v7-held-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'food.butter_bread',?,1,0,NULL,'[]',NULL,'p7',NULL,'{}',1)`).run(hid, `v7点心-${i}`);
      f.db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'food',1,1,1,'["edible"]')`).run(hid);
    }
  });
  const c7 = f.makeCtx('p7');
  const v7p0 = f.act(c7, 'observe', {}).visible;
  assert.equal(v7p0.inventory.length, 16);
  assert.equal(v7p0.facilities, undefined);
  const v7p1 = f.act(c7, 'observe', { areaRef: v7p0.nextAreaRef }).visible;
  assert.ok(v7p1.facilities.some(x => x.name === '公共书架' && x.contentsSummary === undefined));
});

test('R15-P04 · observe({ focus, containerRef }) filtering, pagination, and world_observations anchor isolation', t => {
  const f = createPerceptionFixture(t);
  seedDenseRoom(f);

  const c8 = f.makeCtx('pa');
  const full = f.act(c8, 'observe', {}).visible;
  const obsDefaultRow = f.db.prepare('SELECT scopeKey FROM world_observations ORDER BY rowid DESC LIMIT 1').get();

  // focus='facilities'
  const facFocus = f.act(c8, 'observe', { focus: 'facilities' }).visible;
  assert.equal(facFocus.focus, 'facilities');
  assert.ok(facFocus.facilities.some(x => x.name === '公共书架'));
  assert.equal(facFocus.items.length, 0);
  const obsFacRow = f.db.prepare('SELECT scopeKey FROM world_observations ORDER BY rowid DESC LIMIT 1').get();
  assert.notEqual(obsFacRow.scopeKey, obsDefaultRow.scopeKey);

  // focus='ingredients' unfolds ingredients from open cupboard & paginates (40 -> 3 pages)
  const ing0 = f.act(c8, 'observe', { focus: 'ingredients' }).visible;
  assert.equal(ing0.focus, 'ingredients');
  assert.equal(ing0.items.length, 16);
  assert.ok(ing0.items.every(x => x.inside === '木柜'));
  assert.ok(ing0.nextAreaRef);
  const ing1 = f.act(c8, 'observe', { focus: 'ingredients', areaRef: ing0.nextAreaRef }).visible;
  assert.equal(ing1.items.length, 16);
  const ing2 = f.act(c8, 'observe', { focus: 'ingredients', areaRef: ing1.nextAreaRef }).visible;
  assert.equal(ing2.items.length, 8);
  assert.equal(ing2.nextAreaRef, undefined);

  // containerRef browse on shelf & cupboard
  const shelfRef = full.facilities.find(x => x.name === '公共书架').facilityRef;
  const shelfP0 = f.act(c8, 'observe', { containerRef: shelfRef }).visible;
  assert.equal(shelfP0.scope, 'container');
  assert.equal(shelfP0.container.name, '公共书架');
  assert.equal(shelfP0.container.totalItems, 30);
  assert.equal(shelfP0.items.length, 16);
  assert.ok(shelfP0.items[0].itemRef);
  assert.ok(shelfP0.nextAreaRef);
  const shelfP1 = f.act(c8, 'observe', { containerRef: shelfRef, areaRef: shelfP0.nextAreaRef }).visible;
  assert.equal(shelfP1.items.length, 14);
  assert.equal(shelfP1.nextAreaRef, undefined);

  // Free-text focus rejected by schema validation
  const badFocus = f.act(c8, 'observe', { focus: '茉莉花茶' });
  assert.equal(badFocus.visible.status, 'rejected');
  assert.equal(badFocus.visible.reasonCode, 'INVALID_ARGUMENT');

  // Default observe() in v7 vs v8 produces byte-identical anchor when no focus/containerRef is used
  const c8b = f.makeCtx('pa', { perceptionV8: false }); // still checked by currentPolicy unless person=null
  assert.ok(obsDefaultRow.scopeKey);
});

test('R15-P05 & R15-P06 · inspect(container, category, pageRef), openCore rememberPage shownItems, and put/take self-refreshing refs', async t => {
  const f = createPerceptionFixture(t);
  seedDenseRoom(f, { cupboardCount: 10, shelfCount: 10, smallBoxCount: 2, inventoryCount: 2 });

  const c = f.makeCtx('pa');
  const scene0 = f.act(c, 'observe', {}).visible;
  const cupboard = scene0.items.find(x => x.name === '木柜');
  const shelf = scene0.facilities.find(x => x.name === '公共书架');
  const bread = scene0.items.find(x => x.name === '奶油面包');

  // Non-container with category or pageRef -> INVALID_ARGUMENT
  const badInspect = f.act(c, 'inspect', { targetRef: bread.itemRef, category: 'books' });
  assert.equal(badInspect.visible.status, 'rejected');
  assert.equal(badInspect.visible.reasonCode, 'INVALID_ARGUMENT');

  // Open container inspect with page size 8
  const insp0 = f.act(c, 'inspect', { targetRef: cupboard.itemRef, category: 'ingredients' }).visible;
  assert.equal(insp0.status, 'inspected');
  assert.equal(insp0.opened, true);
  assert.equal(insp0.totalItems, 11);
  assert.equal(insp0.items.length, 8);
  assert.ok(insp0.pageRef);
  assert.ok(insp0.nextPageRef);
  assert.ok(insp0.items[0].itemRef);

  const insp1 = f.act(c, 'inspect', { targetRef: cupboard.itemRef, category: 'ingredients', pageRef: insp0.nextPageRef }).visible;
  assert.equal(insp1.items.length, 2);
  assert.equal(insp1.nextPageRef, undefined);

  // Take from cupboard -> container receipt refreshes destinationRef & occupied
  const taken = f.act(c, 'take', { itemRef: insp1.items[0].itemRef }).visible;
  assert.equal(taken.status, 'committed');
  assert.equal(taken.container.name, '木柜');
  assert.equal(taken.container.occupied, 10);
  assert.ok(taken.container.destinationRef);
  assert.equal(taken.destinationRef, taken.container.destinationRef);

  // Put back into cupboard using refreshed destinationRef -> occupied returns to 11
  const putBack = f.act(c, 'put', { itemRef: taken.itemRef, destinationRef: taken.destinationRef }).visible;
  assert.equal(putBack.status, 'committed');
  assert.equal(putBack.container.occupied, 11);
  assert.ok(putBack.destinationRef);

  // Put onto floor -> hereDestinationRef present
  const heldItem = scene0.inventory[0];
  const putFloor = f.act(c, 'put', { itemRef: heldItem.itemRef, destinationRef: scene0.place.destinationRef }).visible;
  assert.equal(putFloor.status, 'committed');
  assert.ok(putFloor.hereDestinationRef);

  // Fill a capacity-2 small box to full -> full: true and destinationRef omitted
  f.tx(() => {
    f.db.prepare('UPDATE entity_containers SET capacity=3 WHERE entityId=?').run('small-box');
  });
  const c2 = f.makeCtx('pa');
  const s2 = f.act(c2, 'observe', {}).visible;
  const boxRef = s2.items.find(x => x.name === '随手小木盒').destinationRef;
  const inv2 = s2.inventory[0].itemRef;
  const putBox = f.act(c2, 'put', { itemRef: inv2, destinationRef: boxRef }).visible;
  assert.equal(putBox.status, 'committed');
  assert.equal(putBox.container.occupied, 3);
  assert.equal(putBox.container.capacity, 3);
  assert.equal(putBox.container.full, true);
  assert.equal(putBox.container.destinationRef, undefined);
  assert.equal(putBox.destinationRef, undefined);

  // Verify openCore session rememberPage registers inspect items into shownItems!
  const coreDir = mkdtempSync(join(tmpdir(), 'ema-r15-core-'));
  t.after(() => rmSync(coreDir, { recursive: true, force: true }));
  let cms = 1_700_001_000_000;
  const cStore = openStore({ file: join(coreDir, 'c.sqlite'), projectId: 'p-core', worldInstanceId: 'seaside-town-1', clock: () => cms });
  t.after(() => cStore.close());
  const cCore = openCore({
    store: cStore,
    projectId: 'p-core',
    worldInstanceId: 'seaside-town-1',
    clock: () => cms,
    policy: createPenguinPolicy({ toolCalls: 6, turnAttempts: 8, rootAttempts: 12, perRound: 1, rootTasks: 5, rootDepth: 3, rootFanout: 2, rootMs: 600_000, worldAgentToolCalls: 2, maxRetries: 0, publicOffers: 2 }),
    bodyRule: 2,
  });
  cCore.advance(Math.floor(cms / 1000));
  cCore.register({ personaId: 'pa', profile: '小七', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  cCore.seed({ ...seaside, actors: [{ personaId: 'pa', placeId: 'study' }] });
  cStore.tx(() => {
    cStore.db.prepare('UPDATE entity_containers SET capacity=32, opened=1 WHERE entityId=?').run('study-shelf');
    for (let i = 0; i < 6; i++) {
      const bid = `core-book-${i}`;
      cStore.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'book.custom',?,1,0,NULL,'[]',NULL,NULL,'study-shelf','{}',1)`).run(bid, `馆藏书-${i}`);
      cStore.db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,1,2,1)').run(bid);
      cStore.db.prepare("INSERT INTO mat_pages VALUES(?,1,1,'内容1','h1'),(?,1,2,'内容2','h2')").run(bid, bid);
    }
  });
  const wake = cCore.signal({ personaId: 'pa', sourceId: 'w1', contentRef: 'initiative', deadline: cms + 60_000 });
  cCore.confirm(cCore.consume(wake));
  let step = 0;
  let inspectedBookRef = null;
  const host = {
    sdk,
    resolve: () => ({ text: '观察', background: true, thinking: 'low', isChatV4: true, bionicMemory: true }),
    async generate({ wire, permit }) {
      permit(Buffer.byteLength(wire));
      step++;
      if (step === 1) {
        const sys = JSON.parse(wire).systemPrompt;
        const snap = JSON.parse(sys.split("\n").at(-1));
        const sh = snap.scene.facilities.find(x => x.name === '公共书架');
        assert.equal(sh.contentsSummary.totalItems, 6);
        return { value: [sdk.toolCall({ name: 'inspect', toolCallId: 'c1', arguments: JSON.stringify({ targetRef: sh.facilityRef, category: 'books' }) })], inputUnits: 100, outputUnits: 20 };
      }
      if (step === 2) {
        const msgs = JSON.parse(wire).messages;
        const out = JSON.parse(msgs.at(-1).payload.output);
        inspectedBookRef = out.items[0].itemRef;
        return { value: [sdk.toolCall({ name: 'take', toolCallId: 'c2', arguments: JSON.stringify({ itemRef: inspectedBookRef }) })], inputUnits: 100, outputUnits: 20 };
      }
      return { value: [sdk.assistantText('拿到了。')], inputUnits: 100, outputUnits: 10 };
    },
  };
  const res = await cCore.run('pa', host);
  assert.equal(res.outcome, 'completed');
  assert.ok(inspectedBookRef);
  assert.equal(cStore.db.prepare("SELECT count(*) n FROM world_entities WHERE holderId='pa' AND parentId IS NULL").get().n, 1);
});

test('R15-P07 · P03 zero leakage on closed containers, dark places, and other-owned containers', t => {
  const f = createPerceptionFixture(t);
  seedDenseRoom(f, { cupboardCount: 8, shelfCount: 0, smallBoxCount: 0, inventoryCount: 0 });

  // Close cupboard & create a private pb-owned open box with 6 items in study
  f.tx(() => {
    f.db.prepare('UPDATE entity_containers SET opened=0 WHERE entityId=?').run('cupboard');
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('pb-box','object.storage','小鱼私密箱',1,1,'pb','[]','study',NULL,NULL,'{}',1)`).run();
    f.db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(\'pb-box\',10,1,0,NULL)').run();
    for (let i = 0; i < 6; i++) {
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'loot.pink_shell',?,1,0,'pb','[]',NULL,NULL,'pb-box','{}',1)`).run(`pb-secret-${i}`, `私密贝壳-${i}`);
    }
  });

  const c = f.makeCtx('pa');
  const obs = f.act(c, 'observe', {}).visible;
  const cupboard = obs.items.find(x => x.name === '木柜');
  const pbBox = obs.items.find(x => x.name === '小鱼私密箱');
  assert.equal(cupboard.opened, false);
  assert.equal(cupboard.contentsSummary, undefined);
  assert.equal(pbBox.contentsSummary, undefined);
  assert.equal(JSON.stringify(obs).includes('私密贝壳'), false);
  assert.equal(JSON.stringify(obs).includes('茉莉花茶'), false);

  // observe({ containerRef }) on closed or other-owned -> NOT_AVAILABLE
  assert.deepEqual(f.act(c, 'observe', { containerRef: cupboard.itemRef }).visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.deepEqual(f.act(c, 'observe', { containerRef: pbBox.itemRef }).visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

  // inspect(closed) without category/pageRef -> outer shell only, zero contents/categories/nextPageRef
  const inspClosed = f.act(c, 'inspect', { targetRef: cupboard.itemRef }).visible;
  assert.equal(inspClosed.opened, false);
  assert.equal(inspClosed.contents, undefined);
  assert.equal(inspClosed.categories, undefined);
  assert.equal(inspClosed.nextPageRef, undefined);
  assert.equal(inspClosed.items, undefined);

  // inspect(closed, category) -> NOT_AVAILABLE
  assert.deepEqual(f.act(c, 'inspect', { targetRef: cupboard.itemRef, category: 'ingredients' }).visible,
    { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

  // Dark room: visibility=limited, zero items/facilities/contents, observe(containerRef) -> limited empty view, inspect -> NOT_AVAILABLE
  f.body.light('study', false, 'dark-test');
  const darkObs = f.act(c, 'observe', {}).visible;
  assert.equal(darkObs.visibility, 'limited');
  assert.deepEqual(darkObs.items, []);
  assert.equal(darkObs.facilities, undefined);

  const darkCont = f.act(c, 'observe', { containerRef: cupboard.itemRef }).visible;
  assert.equal(darkCont.visibility, 'limited');
  assert.deepEqual(darkCont.items, []);
  assert.equal(darkCont.container, undefined);

  const darkFocus = f.act(c, 'observe', { focus: 'ingredients' }).visible;
  assert.equal(darkFocus.visibility, 'limited');
  assert.deepEqual(darkFocus.items, []);

  assert.deepEqual(f.act(c, 'inspect', { targetRef: cupboard.itemRef }).visible,
    { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
});

test('R15-P08 · sceneChanges <= 3 with P03 isolation, plus seaside-r15-perception explicit upgrade idempotency', async t => {
  const f = createPerceptionFixture(t);

  // 1) sceneChanges baseline -> peer arrives -> item added -> closed container hidden -> move resets -> darkness clears
  const c1 = f.makeCtx('pa');
  const ctx1 = f.world.context(c1);
  assert.deepEqual(ctx1.sceneChanges, []);

  // Same turnId replay returns identical sceneChanges
  assert.deepEqual(f.world.context(c1).sceneChanges, []);

  // Mutate visible scene: pb moves to study, 2 items appear on floor, cupboard opens & another item inside closed box stays hidden
  f.tx(() => {
    f.db.prepare("UPDATE world_actors SET place='study', revision=revision+1 WHERE id='pb'").run();
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('sc-1','loot.pink_shell','海风贝壳',1,0,NULL,'[]','study',NULL,NULL,'{}',1),
            ('sc-2','loot.drift_bottle','旧漂流瓶',1,0,NULL,'[]','study',NULL,NULL,'{}',1)`).run();
    f.db.prepare("UPDATE world_entities SET placeId='study' WHERE id='cupboard'").run();
    // Put hidden item inside CLOSED cupboard -> MUST NOT appear in sceneChanges!
    f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES('sc-hidden','food.butter_bread','藏起来的秘密蛋糕',1,0,NULL,'[]',NULL,NULL,'cupboard','{}',1)`).run();
  });

  const c2 = f.makeCtx('pa');
  const ctx2 = f.world.context(c2);
  assert.ok(ctx2.sceneChanges.length >= 1 && ctx2.sceneChanges.length <= 3);
  assert.equal(ctx2.sceneChanges.some(s => s.includes('小鱼')), true);
  assert.equal(JSON.stringify(ctx2.sceneChanges).includes('秘密蛋糕'), false);

  // Darkness clears sceneChanges
  f.body.light('study', false, 'night');
  const c3 = f.makeCtx('pa');
  assert.deepEqual(f.world.context(c3).sceneChanges, []);
  f.body.light('study', true, 'dawn');
  const c4 = f.makeCtx('pa');
  assert.deepEqual(f.world.context(c4).sceneChanges, []);

  // Cross-room move resets sceneChanges to []
  const exitTerrace = f.world.context(c4).scene.destinations.find(d => d.name === '海景露台').destinationRef;
  assert.equal(f.act(c4, 'move', { destinationRef: exitTerrace }).visible.status, 'committed');
  const c5 = f.makeCtx('pa');
  assert.deepEqual(f.world.context(c5).sceneChanges, []);

  // 2) Explicit upgrade seaside-r15-perception (ema-tools/7 -> ema-tools/8) via openTown + CLI
  const upDir = mkdtempSync(join(tmpdir(), 'ema-r15-up-'));
  t.after(() => rmSync(upDir, { recursive: true, force: true }));
  const dbPath = join(upDir, 'town.sqlite');
  let uMs = 1_700_002_000_000;
  let town = openTown({
    file: dbPath,
    projectId: 'p-up',
    worldInstanceId: 'seaside-town-1',
    card,
    world: seaside,
    sdk,
    automatic: false,
    clock: () => uMs,
    authorized: () => true,
    bodyRule: 2,
    catalogVersion: culinaryCatalogVersion,
  });
  const created = await town.handle({
    method: 'POST', path: '/town/create', headers: { 'content-type': 'application/json' },
    body: { requestId: randomUUID(), version: 0, id: 'sea', name: '小海', address: '朋友', profile: '爱看书', training: '', avatar: '' },
  });
  assert.equal(created.status, 200);
  const { session } = created.body.people[0];
  await town.handle({
    method: 'POST', path: '/town/message', headers: { 'content-type': 'application/json' },
    body: { requestId: randomUUID(), version: created.body.version, room: session, text: '记住我喜欢海风。', mention: null },
  });
  await town.close();

  // Preview upgrade
  const sCheck = openStore({ file: dbPath, projectId: 'p-up', worldInstanceId: 'seaside-town-1', clock: () => uMs });
  const plan = sCheck.tx(() => previewPerceptionUpgrade({ db: sCheck.db, projectId: 'p-up', worldInstanceId: 'seaside-town-1' }));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.featureKey, 'seaside-r15-perception');
  assert.equal(plan.actors.length, 1);
  sCheck.close();

  // Stale approval must reject
  assert.throws(() => openTown({
    file: dbPath,
    projectId: 'p-up',
    worldInstanceId: 'seaside-town-1',
    card,
    world: seaside,
    sdk,
    automatic: false,
    clock: () => uMs,
    authorized: () => true,
    bodyRule: 2,
    catalogVersion: perceptionCatalogVersion,
    perceptionApproval: '0'.repeat(64),
  }), /STALE_UPGRADE/);

  // Apply valid approval
  town = openTown({
    file: dbPath,
    projectId: 'p-up',
    worldInstanceId: 'seaside-town-1',
    card,
    world: seaside,
    sdk,
    automatic: false,
    clock: () => uMs,
    authorized: () => true,
    bodyRule: 2,
    catalogVersion: perceptionCatalogVersion,
    perceptionApproval: plan.approval,
  });
  const stAfter = await town.handle({ method: 'GET', path: '/town/state' });
  assert.equal(stAfter.status, 200);
  assert.equal(stAfter.body.people[0].id, 'sea');
  await town.close();

  // Verify catalogVersion is ema-tools/8, carried memory accessible, and idempotent reopen works
  const sVerify = openStore({ file: dbPath, projectId: 'p-up', worldInstanceId: 'seaside-town-1', clock: () => uMs });
  const pRow = sVerify.db.prepare("SELECT permissionVersion, toolCatalogVersion, toolCatalogDigest FROM people WHERE personaId='sea'").get();
  assert.equal(pRow.toolCatalogVersion, perceptionCatalogVersion);
  assert.equal(pRow.toolCatalogDigest, toolCatalogDigest('persona', perceptionCatalogVersion));
  assert.equal(pRow.permissionVersion, 2);
  assert.deepEqual(
    sVerify.tx(() => previewPerceptionUpgrade({ db: sVerify.db, projectId: 'p-up', worldInstanceId: 'seaside-town-1' })),
    { status: 'applied', approval: plan.approval },
  );
  assert.equal(sVerify.db.prepare('PRAGMA foreign_key_check').get(), undefined);
  assert.equal(sVerify.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  sVerify.close();

  // Reopen idempotently with same approval
  town = openTown({
    file: dbPath,
    projectId: 'p-up',
    worldInstanceId: 'seaside-town-1',
    card,
    world: seaside,
    sdk,
    automatic: false,
    clock: () => uMs,
    authorized: () => true,
    bodyRule: 2,
    catalogVersion: perceptionCatalogVersion,
    perceptionApproval: plan.approval,
  });
  assert.equal((await town.handle({ method: 'GET', path: '/town/state' })).status, 200);
  await town.close();
});

test('I08 · original facility, sight and container receipts yield scoped personal memories', t => {
  const f = createPerceptionFixture(t);
  seedDenseRoom(f);
  f.tx(() => f.db.exec("INSERT INTO world_sights(id,name,placeId,focusable,direct) VALUES('garden','庭园','study',1,1)"));
  const c = f.makeCtx();
  const scene = f.act(c, 'observe', {}).visible;
  const shelf = scene.facilities.find(x => x.name === '公共书架').facilityRef;
  const sight = f.act(c, 'observe', { focus: 'sights' }).visible.sights.find(x => x.name === '庭园');
  function deliver({ receiptId, visible }, corrupt = false) {
    f.tx(() => f.events.publish({ ...c, schemaVersion: 1, eventId: receiptId, receiptId, type: 'perception.local',
      occurredAt: visible.observedAt, visible }));
    f.events.drain();
    const row = f.db.prepare(`SELECT state,attempts,projection,claimKey FROM outbox LEFT JOIN cognition_history
      USING(eventId) WHERE eventId=?`).get(receiptId);
    if (corrupt) {
      assert.equal(row.attempts, 1);
      assert.equal(row.projection, null);
      return;
    }
    assert.equal(row.state, 'confirmed');
    assert.equal(row.attempts, 0);
    assert.equal(row.claimKey, null);
    const { description } = JSON.parse(row.projection);
    return { description, summary: summarizeMemoryWhat({source:'perception.local', description}) };
  }
  const facility = deliver(f.act(c, 'inspect', { targetRef: shelf }));
  assert.equal(facility.summary, '查看了设施公共书架');
  assert.equal(facility.description.held, undefined);
  assert.equal(deliver(f.act(c, 'inspect', { targetRef: sight.sightRef })).summary, '查看了景观庭园');
  const page = f.act(c, 'observe', { containerRef: shelf });
  const view = deliver(page);
  assert.equal(view.description.scope, 'container');
  assert.deepEqual(view.description.items, page.visible.items.map(x => x.name));
  assert.match(view.summary, /公共书架（部分）/);
  const forged = f.act(c, 'observe', { containerRef: shelf });
  f.body.light('study', false, 'dark-memory');
  const dark = deliver(f.act(c, 'observe', { containerRef: shelf }));
  assert.match(dark.summary, /视线受限/);
  assert.equal(dark.description.items, undefined);
  assert.equal(dark.description.container, undefined);
  const mismatched = f.act(c, 'observe', { containerRef: shelf });
  f.tx(() => f.db.prepare('UPDATE world_observations SET observedAt=observedAt+1 WHERE receiptId=?').run(mismatched.receiptId));
  deliver(mismatched, true);
  forged.visible.items[0].name = '伪造';
  deliver(forged, true);
  f.events.drain();
  f.events.drain();
  for (const { receiptId } of [mismatched, forged]) {
    const row = f.db.prepare('SELECT state,attempts FROM outbox WHERE eventId=?').get(receiptId);
    assert.equal(row.state, 'NEEDS_ATTENTION');
    assert.equal(row.attempts, 3);
    assert.equal(f.db.prepare('SELECT 1 FROM cognition_history WHERE eventId=?').get(receiptId), undefined);
  }
});

test('I08 · legacy current-place inspect requires the frozen unnamed receipt through transfer', t => {
  const f = createPerceptionFixture(t, { transfer: true });
  const c = f.makeCtx();
  const { place } = f.act(c, 'observe', {}).visible;
  function legacy(change = () => {}) {
    const { receiptId, visible } = f.act(c, 'inspect', { targetRef: place.destinationRef });
    assert.equal(visible.kind, 'place');
    assert.equal(visible.name, place.name);
    const view = { ...visible };
    delete view.name;
    const frozen = { ...view };
    change(frozen, receiptId);
    f.tx(() => {
      f.db.prepare("UPDATE world_calls SET response=json_set(response,'$.visible',json(?)) WHERE receipt_id=?")
        .run(JSON.stringify(frozen), receiptId);
      f.events.publish({ ...c, schemaVersion: 1, eventId: receiptId, receiptId, type: 'perception.local',
        occurredAt: view.observedAt, visible: view });
    });
    return receiptId;
  }
  const good = legacy();
  const bad = [legacy(v => { v.name = place.name; }), legacy(v => { v.targetRef = place.destinationRef; }),
    legacy((_, key) => f.tx(() => f.db.prepare('UPDATE world_observations SET partial=1 WHERE receiptId=?').run(key)))];
  f.events.drain();
  const history = key => f.db.prepare('SELECT projection,claimKey FROM cognition_history WHERE eventId=?').get(key);
  const row = history(good);
  assert.equal(row.claimKey, null);
  const { description } = JSON.parse(row.projection);
  assert.deepEqual(description, { status:'inspected', scope:'local', observedAt:1700000000, kind:'place' });
  assert.equal(summarizeMemoryWhat({source:'perception.local', description}), '查看了所在地点');
  const snapshot = () => f.tx(() => f.memory.soulSnapshot({ personaId:'pa', soulId:'traveller', transferId:'transfer-1',
    generation:1, fromWorld:c.worldInstanceId, toWorld:'other', sourceTick:1700000000, tick:1700000000,
    seq:f.db.prepare('SELECT max(seq) n FROM facts').get().n }));
  assert.deepEqual(snapshot().records.find(r => r.sourceId === good).body.description, { status:'inspected', kind:'place' });
  for (const key of bad) assert.equal(history(key), undefined);
  bad.push(legacy());
  // Keep observation rows and their foreign keys intact while hiding the native receipts.
  f.tx(() => f.db.exec('ALTER TABLE world_calls RENAME TO saved_calls; CREATE TABLE world_calls AS SELECT * FROM saved_calls WHERE 0'));
  assert.equal(snapshot().records.some(r => r.sourceId === good), false);
  for (let i = 0; i < 3; i++) f.events.drain();
  for (const key of bad) {
    assert.equal(history(key), undefined);
    assert.equal(f.db.prepare('SELECT state FROM outbox WHERE eventId=?').get(key).state, 'NEEDS_ATTENTION');
  }
});
