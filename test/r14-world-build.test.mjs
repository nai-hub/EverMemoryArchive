import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { openTown } from '../src/town.mjs';
import { previewCraftUpgrade, applyCraftUpgrade, previewEcologyUpgrade, applyEcologyUpgrade } from '../src/town-upgrade.mjs';
import { applyWeatherSpan } from '../src/environment-rules.mjs';
import { floorCount } from '../src/object-rules.mjs';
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

async function makeWorldHost(t, { startTick = localTick(2026, 6, 1, 12, 0), enableEcology = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-world-'));
  const file = join(dir, 'town.sqlite');
  const headers = { 'content-type': 'application/json' };
  let worldSec = startTick;
  let ms = startTick * 1000;
  const requests = [];
  const reply = [];
  const projectId = 'r14-world';
  const worldInstanceId = 'seaside-town-1';

  let api = openTown({
    file, projectId, worldInstanceId, world, card, sdk,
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
  const send = async (op, b, status = 200) => call(op, { requestId: randomUUID(), version: (await state()).version, ...b }, status);
  const add = async id => { const res = await send('create', { id, name: id, address: '朋友', profile: '海边小伙伴', training: '', avatar: '' }); ensureUpgraded(); return res; };
  const advanceSec = sec => { worldSec += sec; ms += sec * 1000; };
  return { api, db, requests, reply, call, state, send, add, advanceSec, getTick: () => worldSec, getMs: () => ms, file, projectId, worldInstanceId };
}

test('R14-04 · 1-50 page rich-text books with newlines, direct parentId placement, capacity/acceptTags guards & observe/read', async t => {
  const h = await makeWorldHost(t);
  await h.add('aa');
  const aaSession = (await h.state()).people[0].session;

  // Reject 51 pages, 1001-char page, or whitespace-only page
  await h.send('build', { kind: 'book', name: '太长', placeId: 'study', pages: Array(51).fill('一页') }, 400);
  await h.send('build', { kind: 'book', name: '单页太长', placeId: 'study', pages: ['字'.repeat(1001)] }, 400);
  await h.send('build', { kind: 'book', name: '空白页', placeId: 'study', pages: ['   \n  '] }, 400);

  // Reject non-portable template with parentId, panel parentId, wrong placeId parentId
  await h.send('build', { kind: 'item', name: '灯', placeId: 'study', template: 'lamp', parentId: 'study-shelf' }, 400);
  await h.send('build', { kind: 'book', name: '窗上书', placeId: 'kitchen', pages: ['第1页'], parentId: 'casement' }, 400);
  await h.send('build', { kind: 'book', name: '跨房书', placeId: 'kitchen', pages: ['第1页'], parentId: 'study-shelf' }, 404);
  // Reject non-book into shelf (acceptTags: ["book"])
  await h.send('build', { kind: 'food', name: '面包', placeId: 'study', portions: 1, parentId: 'study-shelf' }, 400);

  const studyFloorBefore = floorCount(h.db, 'study');
  const pages35 = Array.from({ length: 35 }, (_, idx) => `第${idx + 1}页首段\n第二段：${'字'.repeat(830)}`);
  const built = await h.send('build', {
    kind: 'book',
    name: '《海岛长篇手札》',
    placeId: 'study',
    parentId: 'study-shelf',
    pages: pages35,
  });
  const bookEntry = built.world.books.find(b => b.name === '《海岛长篇手札》');
  assert.ok(bookEntry);
  assert.equal(bookEntry.parentId, 'study-shelf');
  assert.equal(bookEntry.pagesCount, 35);
  assert.equal(bookEntry.contentRevision, 1);
  assert.equal(floorCount(h.db, 'study'), studyFloorBefore, 'parentId placement must not consume floor quota');
  const entRow = h.db.prepare('SELECT placeId, parentId FROM world_entities WHERE id=?').get(bookEntry.id);
  assert.deepEqual({ ...entRow }, { placeId: null, parentId: 'study-shelf' });

  // Owner read-only /town/book-pages returns full 35 pages with newlines preserved and does NOT bump town_revision
  const verBeforePages = built.version;
  const loaded = await h.call('book-pages', { entityId: bookEntry.id, version: verBeforePages });
  assert.equal(loaded.entityId, bookEntry.id);
  assert.equal(loaded.contentRevision, 1);
  assert.equal(loaded.pages.length, 35);
  assert.equal(loaded.pages[0], pages35[0]);
  assert.equal((await h.state()).version, verBeforePages, 'book-pages must not bump town_revision');
  await h.call('book-pages', { entityId: bookEntry.id, version: verBeforePages + 1 }, 409);

  // Guest/member cannot call book-pages
  const memberHost = openTown({
    file: h.file, projectId: h.projectId, worldInstanceId: h.worldInstanceId,
    world, card, sdk, automatic: false, catalogVersion: ecologyCatalogVersion,
    clock: () => h.getMs(), worldClock: () => h.getTick(), authorized: () => true, viewer: 'member',
  });
  try {
    await h.call('book-pages', { entityId: bookEntry.id, version: verBeforePages }, 403, memberHost);
  } finally {
    await memberHost.close();
  }

  // Portable vessel into cupboard succeeds without taking kitchen floor slot
  const kitchenFloorBefore = floorCount(h.db, 'kitchen');
  await h.send('build', { kind: 'item', name: '备用水壶', placeId: 'kitchen', template: 'vessel', capacity: 2, parentId: 'cupboard' });
  assert.equal(floorCount(h.db, 'kitchen'), kitchenFloorBefore);

  // Fill remaining shelf slots (initially 1 cookbook + 1 long book = 2/8) -> 6 more books -> 9th rejected with 409 CONTAINER_FULL
  for (let i = 0; i < 7; i++) {
    await h.send('build', { kind: 'book', name: `填满${i}`, placeId: 'study', pages: ['内容'], parentId: 'study-shelf' });
  }
  await h.send('build', { kind: 'book', name: '第九本溢出', placeId: 'study', pages: ['内容'], parentId: 'study-shelf' }, 409);

  // Character observes book in study-shelf and reads page 1 with preserved newlines
  await h.send('message', { room: aaSession, text: '去看看书架上的《海岛长篇手札》第一页', mention: null });
  let readOut;
  h.reply.push(
    i => {
      const snap = parseSnap(i);
      const bookItem = snap.scene.items.find(x => x.name === '《海岛长篇手札》');
      assert.ok(bookItem);
      assert.equal(bookItem.inside, '公共书架');
      return tool('read', { itemRef: bookItem.itemRef });
    },
    i => {
      readOut = parseOut(i);
      assert.equal((readOut.visible ?? readOut).status, 'accepted');
      return sdk.assistantText('我开始读啦。');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  h.advanceSec(60);
  await h.api.pulse(false);
  const pageRow = h.db.prepare('SELECT progress FROM mat_cursors WHERE personaId=? AND itemId=?').get('aa', bookEntry.id);
  assert.equal(pageRow.progress, 1);
  const effectRow = h.db.prepare("SELECT json_extract(fact,'$.visible.text') AS txt FROM mat_effects WHERE activityId=? ORDER BY rowid DESC LIMIT 1")
    .get(h.db.prepare("SELECT activityId FROM mat_activities WHERE personaId='aa' AND action='read'").get().activityId);
  assert.equal(effectRow.txt, pages35[0]);
});

test('R14-05 · reviseBook append/replace updates contentRevision, mat_cursors & mat_activities cleanly with idempotency', async t => {
  const h = await makeWorldHost(t);
  await h.add('aa');
  await h.add('bb');
  const aaSession = (await h.state()).people.find(p => p.id === 'aa').session;
  const bbSession = (await h.state()).people.find(p => p.id === 'bb').session;

  const built = await h.send('build', {
    kind: 'book',
    name: '《可修订日记》',
    placeId: 'study',
    parentId: 'study-shelf',
    pages: ['原第1页', '原第2页'],
  });
  const bookId = built.world.books.find(b => b.name === '《可修订日记》').id;

  // aa reads both pages to completion (progress = 2, contentRevision = 1)
  await h.send('message', { room: aaSession, text: '读一下《可修订日记》', mention: null });
  h.reply.push(
    i => tool('read', { itemRef: parseSnap(i).scene.items.find(x => x.name === '《可修订日记》').itemRef }),
    () => sdk.assistantText('开始读'),
  );
  await h.api.pulse(true);
  h.advanceSec(120);
  await h.api.pulse(false);
  assert.deepEqual(
    { ...h.db.prepare('SELECT contentRevision, progress FROM mat_cursors WHERE personaId=? AND itemId=?').get('aa', bookId) },
    { contentRevision: 1, progress: 2 }
  );

  // bb starts reading and stays active at progress = 1
  await h.send('message', { room: bbSession, text: '我也读《可修订日记》', mention: null });
  h.reply.push(
    i => tool('read', { itemRef: parseSnap(i).scene.items.find(x => x.name === '《可修订日记》').itemRef }),
    () => sdk.assistantText('我也开始读'),
  );
  await h.api.pulse(true);
  h.advanceSec(60);
  await h.api.pulse(false);
  assert.equal(h.db.prepare("SELECT status, progress FROM mat_activities WHERE personaId='bb' AND itemId=?").get(bookId).status, 'active');

  // Owner appends 2 pages -> contentRevision becomes 2, pageCount = 4
  const appendReqId = randomUUID();
  const stBeforeAppend = await h.state();
  const appendCmd = { requestId: appendReqId, version: stBeforeAppend.version, entityId: bookId, mode: 'append', pages: ['新第3页', '新第4页'] };
  const appendRes = await h.call('book', appendCmd);
  assert.equal(appendRes.contentRevision, 2);
  assert.equal(appendRes.pageCount, 4);

  // Idempotent replay with same requestId & payload -> returns same receiptId; different payload -> 409 CONFLICT
  const replayRes = await h.call('book', appendCmd);
  assert.equal(replayRes.receiptId, appendRes.receiptId);
  await h.call('book', { ...appendCmd, pages: ['改过的内容'] }, 409);

  // Reject append that would exceed 50 pages
  await h.send('book', { entityId: bookId, mode: 'append', pages: Array(47).fill('超页') }, 400);

  // aa's progress=2 is preserved with contentRevision=2; bb's active read is safely paused at contentRevision=2, total=4
  assert.deepEqual(
    { ...h.db.prepare('SELECT contentRevision, progress FROM mat_cursors WHERE personaId=? AND itemId=?').get('aa', bookId) },
    { contentRevision: 2, progress: 2 }
  );
  const bbActAfterAppend = h.db.prepare("SELECT status, contentRevision, total, progress FROM mat_activities WHERE personaId='bb' AND itemId=?").get(bookId);
  assert.equal(bbActAfterAppend.status, 'paused');
  assert.equal(bbActAfterAppend.contentRevision, 2);
  assert.equal(bbActAfterAppend.total, 4);
  assert.equal(bbActAfterAppend.progress, 1);

  // aa reads next page -> reads page 3 ('新第3页') cleanly with zero CURSOR_FENCE
  await h.send('message', { room: aaSession, text: '继续读新增的两页', mention: null });
  h.reply.push(
    i => tool('read', { itemRef: parseSnap(i).scene.items.find(x => x.name === '《可修订日记》').itemRef }),
    () => sdk.assistantText('读新页'),
  );
  await h.api.pulse(true);
  h.advanceSec(60);
  await h.api.pulse(false);
  assert.deepEqual(
    { ...h.db.prepare('SELECT contentRevision, progress FROM mat_cursors WHERE personaId=? AND itemId=?').get('aa', bookId) },
    { contentRevision: 2, progress: 3 }
  );

  // bb resumes paused reading -> reads page 2 -> page 3 -> zero CURSOR_FENCE / zero NEEDS_ATTENTION
  await h.send('message', { room: bbSession, text: '接着往下读', mention: null });
  h.reply.push(
    i => tool('controlActivity', { activityRef: parseSnap(i).life.activity.activityRef, operation: 'resume' }),
    i => {
      assert.equal(parseOut(i).visible.status, 'progressed');
      return sdk.assistantText('继续读');
    },
  );
  await h.api.pulse(true);
  h.advanceSec(180);
  await h.api.pulse(false);
  assert.equal(h.db.prepare("SELECT status, progress FROM mat_activities WHERE personaId='bb' AND itemId=?").get(bookId).progress, 4);
  assert.equal(h.db.prepare("SELECT count(*) n FROM mat_activities WHERE status='NEEDS_ATTENTION'").get().n, 0);

  // Owner replaces whole book -> contentRevision=3, cursors reset to progress=0
  const replaceRes = await h.send('book', { entityId: bookId, mode: 'replace', pages: ['全本修订第1页', '全本修订第2页'] });
  assert.equal(replaceRes.contentRevision, 3);
  assert.equal(replaceRes.pageCount, 2);
  assert.deepEqual(
    { ...h.db.prepare('SELECT contentRevision, progress FROM mat_cursors WHERE personaId=? AND itemId=?').get('aa', bookId) },
    { contentRevision: 3, progress: 0 }
  );
  await h.send('message', { room: aaSession, text: '从头读修订版', mention: null });
  h.reply.push(
    i => tool('read', { itemRef: parseSnap(i).scene.items.find(x => x.name === '《可修订日记》').itemRef }),
    () => sdk.assistantText('重读第一页'),
  );
  await h.api.pulse(true);
  h.advanceSec(60);
  await h.api.pulse(false);
  assert.deepEqual(
    { ...h.db.prepare('SELECT contentRevision, progress FROM mat_cursors WHERE personaId=? AND itemId=?').get('aa', bookId) },
    { contentRevision: 3, progress: 1 }
  );
  const latestPages = await h.call('book-pages', { entityId: bookId, version: (await h.state()).version });
  assert.deepEqual(latestPages.pages, ['全本修订第1页', '全本修订第2页']);
});

test('R14-06 · sheltered projection for places, rain wetness distinction, and all fixed=1 fixtures/objects', async t => {
  const h = await makeWorldHost(t);
  await h.add('aa');

  // Build outdoor place (sheltered: false) and indoor house (sheltered: true)
  const outdoor = await h.send('build', { kind: 'place', name: '海边栈道', placeId: 'beach', sheltered: false, region: '海岸' });
  const outdoorId = outdoor.world.places.find(p => p.name === '海边栈道').id;
  const indoor = await h.send('build', { kind: 'house', name: '避雨玻璃屋', placeId: 'square', sheltered: true, region: '广场' });
  const indoorId = indoor.world.places.find(p => p.name === '避雨玻璃屋').id;

  assert.equal(indoor.world.places.find(p => p.id === outdoorId).sheltered, false);
  assert.equal(indoor.world.places.find(p => p.id === indoorId).sheltered, true);

  // Build all 9 fixed=1 templates
  const fixedTemplates = [
    ['seat', '木长椅', outdoorId],
    ['seat', '室内沙发', indoorId],
    ['bed', '单人行军床', indoorId],
    ['lamp', '落地暖灯', indoorId],
    ['desk', '写字台', indoorId],
    ['shelf', '新书架', indoorId],
    ['noteboard', '茶室留言板', indoorId],
    ['storage', '茶水木柜', indoorId],
    ['panel', '玻璃百叶窗', indoorId],
    ['planter', '窗台绿植', indoorId],
  ];
  for (const [template, name, placeId] of fixedTemplates) {
    const res = await h.send('build', { kind: 'item', name, placeId, template });
    const created = h.db.prepare('SELECT fixed FROM world_entities WHERE name=? AND placeId=?').get(name, placeId);
    assert.equal(created.fixed, 1, `${template} must have fixed=1`);
    assert.ok(res.world.items.some(i => i.name === name && i.placeId === placeId));
  }

  // Trigger rain for 2 hours -> outdoor bench gets wet, indoor sofa stays dry
  const tRain = h.getTick();
  h.db.exec('BEGIN');
  applyWeatherSpan(h.db, { effectId: 'r14-rain-1', kind: 'rain', startAt: tRain, endAt: tRain + 7200, active: true, at: tRain });
  h.db.exec('COMMIT');
  h.advanceSec(6000);
  await h.api.pulse(false);
  const stRain = await h.state();
  assert.equal(stRain.world.environment.weather, 'rain');
  const outdoorBench = stRain.world.facilities.find(f => f.name === '木长椅');
  const indoorSofa = stRain.world.facilities.find(f => f.name === '室内沙发');
  assert.equal(outdoorBench.surfaceState, 'wet');
  assert.equal(indoorSofa.surfaceState, undefined);
});

test('R14-07 · custom culinary ingredients + food.custom tags flow cleanly through craft-recipes without eating raw', async t => {
  const h = await makeWorldHost(t);
  await h.add('aa');
  const aaSession = (await h.state()).people[0].session;

  // Reject invalid tags or tags on non-food/ingredient kinds
  await h.send('build', { kind: 'ingredient', name: '坏标签', placeId: 'kitchen', tags: [] }, 400);
  await h.send('build', { kind: 'ingredient', name: '未知标签', placeId: 'kitchen', tags: ['magic_potion'] }, 400);
  await h.send('build', { kind: 'water', name: '错加标签', placeId: 'kitchen', tags: ['sweet'] }, 400);
  await h.send('build', { kind: 'book', name: '书不能加', placeId: 'study', pages: ['页'], tags: ['fruit'] }, 400);

  // Build custom ingredients and custom food
  await h.send('build', { kind: 'ingredient', name: '草莓', placeId: 'kitchen', portions: 3, tags: ['fruit', 'sweet'], parentId: 'cupboard' });
  await h.send('build', { kind: 'ingredient', name: '迷迭香', placeId: 'kitchen', portions: 2, tags: ['herb'] });
  await h.send('build', { kind: 'ingredient', name: '海带', placeId: 'kitchen', portions: 2, tags: ['seafood', 'vegetable'] });
  await h.send('build', { kind: 'food', name: '自制松饼', placeId: 'kitchen', portions: 1 });

  // Verify entity_consumables tags & kind
  const strawberryRow = h.db.prepare(`SELECT e.id, e.defId, e.parentId, c.kind, c.tags FROM world_entities e
    JOIN entity_consumables c ON c.entityId=e.id WHERE e.name='草莓'`).get();
  assert.equal(strawberryRow.defId, 'ingredient.custom');
  assert.equal(strawberryRow.parentId, 'cupboard');
  assert.equal(strawberryRow.kind, 'ingredient');
  const sTags = JSON.parse(strawberryRow.tags);
  assert.ok(sTags.includes('edible') && sTags.includes('fruit') && sTags.includes('culinary_fruit') && sTags.includes('sweet'));

  // Turn 1: move aa to kitchen
  await h.send('message', { room: aaSession, text: '去小厨房吧', mention: null });
  h.reply.push(
    i => tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name.includes('小厨房')).destinationRef }),
    () => sdk.assistantText('到厨房了'),
  );
  assert.equal(await h.api.pulse(true), 'completed');

  // Turn 2: open cupboard
  await h.send('message', { room: aaSession, text: '打开木柜', mention: null });
  h.reply.push(
    i => tool('open', { targetRef: parseSnap(i).scene.items.find(x => x.name === '木柜').itemRef }),
    () => sdk.assistantText('木柜开了'),
  );
  assert.equal(await h.api.pulse(true), 'completed');

  // Helper to run one kitchen step with fresh scene snapshot
  async function kitchenStep(promptText, pick) {
    await h.send('message', { room: aaSession, text: promptText, mention: null });
    let out;
    let scene0;
    let allItems;
    let pageIdx = 0;
    let acted = false;
    const stepFn = i => {
      if (!scene0) {
        scene0 = parseSnap(i).scene;
        allItems = [...scene0.items];
      } else if (!acted) {
        const pageOut = parseOut(i);
        allItems.push(...(pageOut.items ?? []));
      } else {
        out = parseOut(i);
        return sdk.assistantText('好了');
      }
      if (scene0.pages && pageIdx < scene0.pages.length) {
        const ref = scene0.pages[pageIdx++].areaRef;
        h.reply.push(stepFn);
        return tool('observe', { areaRef: ref });
      }
      acted = true;
      h.reply.push(stepFn);
      return pick(scene0, allItems);
    };
    h.reply.push(stepFn);
    assert.equal(await h.api.pulse(true), 'completed');
    return out;
  }

  // Brew [water, 草莓] -> 温热果茶 (and verify raw ingredient has no eat action)
  const fruitTea = await kitchenStep('煮草莓果茶', (snap, items) => {
    const berry = items.find(x => x.name === '草莓');
    assert.ok(berry, 'strawberry inside opened cupboard should be observable');
    assert.ok(!berry.uses?.includes('eat'), 'raw ingredient must not expose eat use');
    const waterBucket = items.find(x => x.name === '饮水桶');
    const kettle = snap.facilities.find(f => f.name === '陶土茶壶');
    const brewOpt = kettle.affordanceOptions.find(o => o.affordance === 'brew');
    return tool('use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [waterBucket.itemRef, berry.itemRef] });
  });
  assert.equal((fruitTea.visible ?? fruitTea).output.name, '温热果茶');

  // Brew [water, 草莓, 迷迭香] -> 花果草本热茶
  const fruitHerbTea = await kitchenStep('煮花果草本茶', (snap, items) => {
    const berry = items.find(x => x.name === '草莓');
    const rosemary = items.find(x => x.name === '迷迭香');
    const waterBucket = items.find(x => x.name === '饮水桶');
    const kettle = snap.facilities.find(f => f.name === '陶土茶壶');
    const brewOpt = kettle.affordanceOptions.find(o => o.affordance === 'brew');
    return tool('use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [waterBucket.itemRef, berry.itemRef, rosemary.itemRef] });
  });
  assert.equal((fruitHerbTea.visible ?? fruitHerbTea).output.name, '花果草本热茶');

  // Brew [water, 迷迭香] -> 清香草本热饮
  const herbalInfusion = await kitchenStep('煮迷迭香热饮', (snap, items) => {
    const rosemary = items.find(x => x.name === '迷迭香');
    const waterBucket = items.find(x => x.name === '饮水桶');
    const kettle = snap.facilities.find(f => f.name === '陶土茶壶');
    const brewOpt = kettle.affordanceOptions.find(o => o.affordance === 'brew');
    return tool('use', { targetRef: kettle.facilityRef, affordanceRef: brewOpt.affordanceRef, inputRefs: [waterBucket.itemRef, rosemary.itemRef] });
  });
  assert.equal((herbalInfusion.visible ?? herbalInfusion).output.name, '清香草本热饮');

  // Cook [海带] -> 海味小炒
  const seafoodDish = await kitchenStep('炒海带', (snap, items) => {
    const kelp = items.find(x => x.name === '海带');
    const stove = snap.facilities.find(f => f.name === '海盐小灶台');
    const cookOpt = stove.affordanceOptions.find(o => o.affordance === 'cook');
    return tool('use', { targetRef: stove.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [kelp.itemRef] });
  });
  assert.equal((seafoodDish.visible ?? seafoodDish).output.name, '海味小炒');

  // Cook [自制松饼] (food.custom without explicit tags -> has edible -> succeeds, no INCOMPATIBLE)
  const customFoodCook = await kitchenStep('烤松饼', (snap, items) => {
    const pancake = items.find(x => x.name === '自制松饼');
    const stove = snap.facilities.find(f => f.name === '海盐小灶台');
    const cookOpt = stove.affordanceOptions.find(o => o.affordance === 'cook');
    return tool('use', { targetRef: stove.facilityRef, affordanceRef: cookOpt.affordanceRef, inputRefs: [pancake.itemRef] });
  });
  assert.equal((customFoodCook.visible ?? customFoodCook).status, 'committed');
  assert.equal((customFoodCook.visible ?? customFoodCook).output.name, '可疑的黑暗料理');

  // Discard remaining 海带
  const discarded = await kitchenStep('丢掉剩海带', (snap, items) => {
    const kelp = items.find(x => x.name === '海带');
    const stove = snap.facilities.find(f => f.name === '海盐小灶台');
    const discardOpt = stove.affordanceOptions.find(o => o.affordance === 'discard');
    return tool('use', { targetRef: stove.facilityRef, affordanceRef: discardOpt.affordanceRef, inputRefs: [kelp.itemRef] });
  });
  assert.equal((discarded.visible ?? discarded).status, 'committed');
  assert.equal((discarded.visible ?? discarded).affordance, 'discard');
});
