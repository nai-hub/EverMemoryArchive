import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, tool, data, result, sdk, world as seaside } from './ab-fixture.mjs';
import { previewM2M3Upgrade } from '../src/town-upgrade.mjs';
import {
  lifeCatalogVersion, sceneCatalogVersion,
  townTools, sceneTownTools, currentPolicy,
} from '../src/tool-catalog.mjs';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';

const ask = async (f, room, text) => {
  await f.say(room, text);
  return f.pulse(false);
};
const lastReply = async (f, room) => (await f.state()).messages.filter(m => !m.sender && m.room === room).at(-1);

// ---------------------------------------------------------------------------
// 1. UX06: 4-group 24h controlled comparison + negative controls via openTown
// ---------------------------------------------------------------------------
test('UX06 · 24h controlled comparison: rule, environment, then independently retained intention', async t => {
  // Same tools, actor, clock, synthetic choices and inventory throughout. Only
  // change the body rule (A→B), scenery (B→C), or explicit opt-in (C→D).
  async function run(group) {
    const seed = structuredClone(seaside);
    if ('AB'.includes(group)) {
      delete seed.sights;
      delete seed.facilities;
      delete seed.objects.find(o => o.id === 'casement').transparent;
    }
    let tick = 43200;
    const rule = group === 'A' ? 1 : 2;
    const f = setup(t, { worldClock: () => tick, world: seed, bodyRule: rule, catalogVersion: sceneCatalogVersion });
    const room = (await f.add('actor')).people[0].session;
    f.reply.push(
      i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }),
      () => tool('rememberIntent', { operation: 'create', text: '傍晚去露台',
        ...(group === 'D' && { scope: 'personal', reconsiderAt: tick + 21600, expiresAt: tick + 25200 }) }),
      () => sdk.assistantText('收到。'),
    );
    assert.equal(await ask(f, room, '合成初始轮'), 'completed');
    assert.equal(f.one('SELECT place FROM world_actors').place, 'kitchen');
    assert.equal(f.one('SELECT count(*) n FROM intentions').n, 1);
    const highSeconds = [0, 0, 0], rates = rule === 1 ? [360,360,360] : [48,80,16];
    const stock = () => f.one(`SELECT sum(portions) FILTER(WHERE entityId IN ('rice','apple')) food,
      sum(portions) FILTER(WHERE entityId='water') water FROM entity_consumables`);
    const before = stock();
    const ledger = () => f.one('SELECT count(*) calls, sum(actual) cost FROM gate_attempt');
    const initial = ledger();
    let both = 0, ready = 0, failures = 0, sea = 0;
    for (let step = 1; step <= 48; step++) {
      // Derive threshold crossings independently from the last persisted body.
      // No sleep/rest or consumption inside these open 1800-second intervals.
      const b = f.one('SELECT * FROM mat_bodies LEFT JOIN mat_body_rule_state USING(personaId)');
      const high = ['hunger','thirst','fatigue'].map((key, k) => {
        const offset = (2400 - b[key]) * 360 - (b[key+'Sub'] ?? 0);
        const crossing = b.at + Math.ceil(offset / rates[k]);
        highSeconds[k] += Math.max(0, tick + 1800 - Math.max(tick, crossing));
        return crossing <= tick + 1800;
      });
      if (step === 13 || step === 25) await f.restart();
      f.wait(1800); tick += 1800;
      const n = f.requests.length;
      const meals = [];
      const decide = input => {
        if (f.requests.length === n + 1) {
          const { scene, life, plan } = data(input);
          if (scene.sights?.some(s => s.name === '海面' && s.focusable)) sea++;
          if (plan.intentions.some(i => i.text === '傍晚去露台' && i.readyForReconsider)) ready++;
          for (const [action,key] of [['eat','hunger'],['drink','thirst']]) {
            if (life.body[key] !== 'high') continue;
            const item = scene.items.find(i => i.uses?.includes(action) && i.portions > 0 && (action !== 'drink' || i.name === '饮水桶')) ?? scene.items.find(i => i.uses?.includes(action) && i.portions > 0);
            if (item) meals.push(tool(action, { itemRef: item.itemRef }));
          }
          if (meals.length === 2) both++;
        } else if (result(input).status !== 'committed') failures++;
        return meals.shift() ?? sdk.assistantText('');
      };
      f.reply.push(decide, decide, decide);
      assert.equal(await f.pulse(), 'silent');
      f.reply.length = 0;
      const { life } = data(f.requests[n]);
      assert.deepEqual(['hunger','thirst','fatigue'].map(k => life.body[k] === 'high'), high);
    }
    const after = stock(), food = before.food - after.food, water = before.water - after.water;
    const calls = ledger().calls - initial.calls, cost = ledger().cost - initial.cost;
    assert.equal(failures, 0);
    assert.equal(calls, 48 + food + water);
    assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n, food + water);
    assert.equal(f.one('SELECT place FROM world_actors').place, 'kitchen');
    assert.equal(f.one('SELECT count(*) n FROM appointments').n, 0);
    t.diagnostic(JSON.stringify({ group, highSeconds, both, sea, ready, food, water, failures, calls, cost }));
    return { highSeconds, both, sea, ready, food, water, calls, cost };
  }
  const a = await run('A'), b = await run('B'), c = await run('C'), d = await run('D');
  assert.ok(b.highSeconds.every((s,i) => s < a.highSeconds[i]));
  assert.ok(b.both < a.both && b.food < a.food && b.water < a.water && b.cost < a.cost);
  assert.equal(b.sea, 0);
  assert.deepEqual(c, { ...b, sea: 48 });
  assert.equal(c.ready, 0);
  assert.deepEqual(d, { ...c, ready: 2 });
});

test('UX06 · negative controls via openTown: exhausted stock, stay-in-place, and declining to eat preserve stock & body', async t => {
  let ms = Date.UTC(2026, 10, 7, 10, 0, 0);
  const f = setup(t, {
    clock: () => ms,
    worldClock: () => Math.floor(ms / 1000),
    bodyRule: 2,
    catalogVersion: sceneCatalogVersion,
  });
  const room = (await f.add('neg')).people[0].session;

  // Exhaust bread (4 portions) and glass water (6 portions) completely in study,
  // or consume down to 0 and verify next eat/drink rejects with zero stock/body drift.
  f.db.prepare("UPDATE entity_consumables SET portions=1 WHERE entityId IN ('bread','glass')").run();
  let emptyBreadRef, emptyGlassRef;
  f.reply.push(
    i => tool('eat', { itemRef: emptyBreadRef = data(i).scene.items.find(x => x.name === '奶油面包').itemRef }, 'eat-last'),
    i => tool('drink', { itemRef: emptyGlassRef = data(i).scene.items.find(x => x.name === '一壶凉水').itemRef }, 'drink-last'),
    () => sdk.assistantText('吃喝完最后一份了。'),
  );
  assert.equal(await ask(f, room, '吃面包喝水'), 'completed');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bread'").portions, 0);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 0);

  const bodyBeforeEmpty = f.one("SELECT hunger,thirst,fatigue,revision FROM mat_bodies WHERE personaId='neg'");
  f.reply.push(
    () => tool('eat', { itemRef: emptyBreadRef }, 'eat-empty'),
    () => tool('drink', { itemRef: emptyGlassRef }, 'drink-empty'),
    () => sdk.assistantText('已经没有食物和水了。'),
  );
  assert.equal(await ask(f, room, '再吃一次'), 'completed');
  // Rejected with zero stock/body drift
  assert.equal(JSON.parse(f.requests.at(-1).messages.filter(m => m.payload.type === 'tool_call_output')[0].payload.output).status, 'rejected');
  assert.equal(JSON.parse(f.requests.at(-1).messages.filter(m => m.payload.type === 'tool_call_output')[1].payload.output).status, 'rejected');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bread'").portions, 0);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 0);
  assert.deepEqual(f.one("SELECT hunger,thirst,fatigue,revision FROM mat_bodies WHERE personaId='neg'"), bodyBeforeEmpty);

  // Control 2: Stay-in-place (explicit declineReply or text-only without moving) is valid, zero position/stock change.
  const placeBefore = f.one("SELECT place,revision FROM world_actors WHERE id='neg'");
  f.reply.push(() => tool('declineReply'));
  assert.equal(await ask(f, room, '去露台吗？'), 'silent');
  assert.equal((await lastReply(f, room)).feedback.reply, 'declined');
  assert.deepEqual(f.one("SELECT place,revision FROM world_actors WHERE id='neg'"), placeBefore);

  // Control 3: Declining to eat when invited / not hungry (moving to kitchen where rice has 40 portions, choosing not to eat).
  f.reply.push(i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }));
  assert.equal(await ask(f, room, '去厨房'), 'completed');
  const riceBefore = f.one("SELECT portions FROM entity_consumables WHERE entityId='rice'").portions;
  f.reply.push(() => sdk.assistantText('我不饿，先不吃了。'));
  assert.equal(await ask(f, room, '要不要吃个饭团？'), 'completed');
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='rice'").portions, riceBefore);
});

// ---------------------------------------------------------------------------
// 2. UX09: openTown + ema-tools/3 over native core.run/SDK
// ---------------------------------------------------------------------------
test('UX09 · openTown + ema-tools/3 rememberIntent reconsiderAt, expiresAt, targetRef, session vs personal isolation, and rootDeadline', async t => {
  let ms = Date.UTC(2026, 10, 7, 12, 0, 0);
  const f = setup(t, {
    clock: () => ms,
    worldClock: () => Math.floor(ms / 1000),
    bodyRule: 2,
    catalogVersion: sceneCatalogVersion,
  });
  const room1 = (await f.add('ivy')).people[0].session;
  const nowSec = () => Math.floor(ms / 1000);
  const t0 = nowSec();

  // Verify openTown registered ivy with ema-tools/3 (28 world tools + conversation tools)
  const personRow = f.one("SELECT * FROM people WHERE personaId='ivy'");
  assert.equal(personRow.toolCatalogVersion, sceneCatalogVersion);
  assert.equal(currentPolicy(personRow).catalogVersion, sceneCatalogVersion);

  // Create personal-scoped and session-scoped intentions via native SDK tool calls in room1
  let personalIntentRef, sessionIntentRef;
  f.reply.push(
    i => {
      assert.ok(i.tools.some(t => t.name === 'focus'));
      const terRef = data(i).scene.destinations.find(d => d.name === '海景露台').destinationRef;
      return tool('rememberIntent', {
        operation: 'create',
        text: '傍晚去海景露台吹风',
        reconsiderAt: t0 + 300,
        expiresAt: t0 + 900,
        targetRef: terRef,
        scope: 'personal',
      }, 'create-personal');
    },
    i => {
      const r = result(i);
      assert.equal(r.status, 'committed');
      assert.equal(r.scope, 'personal');
      assert.equal(r.reconsiderAt, t0 + 300);
      assert.equal(r.expiresAt, t0 + 900);
      assert.deepEqual(r.target, { kind: 'place', id: 'terrace', label: '海景露台' });
      personalIntentRef = r.intentRef;
      return tool('rememberIntent', {
        operation: 'create',
        text: '仅在本封信中记得的悄悄话',
        reconsiderAt: t0 + 100,
        expiresAt: t0 + 800,
        scope: 'session',
      }, 'create-session');
    },
    i => {
      const r = result(i);
      assert.equal(r.status, 'committed');
      assert.equal(r.scope, 'session');
      sessionIntentRef = r.intentRef;
      return tool('viewPlan', { timeWindow: { startAt: t0, endAt: t0 + 1200, timeZone: 'UTC' } }, 'view-before');
    },
    i => {
      const vp = result(i);
      const pItem = vp.intentions.find(x => x.intentRef === personalIntentRef);
      assert.ok(pItem);
      assert.equal(pItem.readyForReconsider, false);
      // Attempting to schedule before reconsiderAt must be rejected!
      return tool('changePlan', {
        operation: 'add',
        planRef: vp.planRef,
        goalRef: personalIntentRef,
        timeWindow: { startAt: t0 + 60, endAt: t0 + 120, timeZone: 'UTC' },
      }, 'early-schedule');
    },
    i => {
      assert.equal(result(i).status, 'rejected');
      // Create a far-future intention beyond rootDeadline (600s) and verify ROOT_DEADLINE bound!
      return tool('rememberIntent', {
        operation: 'create',
        text: '远期愿望',
        reconsiderAt: t0 + 10,
        expiresAt: t0 + 5000,
        scope: 'personal',
      }, 'create-far');
    },
    i => {
      const farRef = result(i).intentRef;
      // Reuse planRef from earlier or inspect context: call rememberIntent? No, we hit 5 tool calls max!
      void farRef;
      return sdk.assistantText('我都记在心里啦。');
    },
  );
  assert.equal(await ask(f, room1, '记住今晚去露台'), 'completed');
  assert.ok(sessionIntentRef);

  // Verify rootDeadline bound on a fresh turn in room1
  f.reply.push(
    i => tool('viewPlan', { timeWindow: { startAt: t0, endAt: t0 + 5000, timeZone: 'UTC' } }, 'vp-far'),
    i => {
      const vp = result(i);
      const far = vp.intentions.find(x => x.text === '远期愿望');
      return tool('changePlan', {
        operation: 'add',
        planRef: vp.planRef,
        goalRef: far.intentRef,
        timeWindow: { startAt: t0 + 2000, endAt: t0 + 2060, timeZone: 'UTC' },
      }, 'add-beyond-root');
    },
    i => {
      const r = result(i);
      assert.equal(r.status, 'rejected');
      assert.equal(r.reasonCode, 'ROOT_DEADLINE');
      return sdk.assistantText('太远的事还排不上。');
    },
  );
  assert.equal(await ask(f, room1, '排一下远期愿望'), 'completed');

  // Advance to t0 + 350 (past reconsiderAt = t0 + 300, past boot grace, before expiresAt = t0 + 900).
  // Trigger an idle solo pulse(true) -> personal intention IS visible and readyForReconsider=true;
  // session-scoped intention MUST NOT leak into solo turn!
  ms += 1801 * 1000;
  // Wait: 1801s would exceed expiresAt (t0+900)! Let's advance to t0 + 350s and set nextAt or test via session reset + idle!
  // Let's rewind? Better: adjust ms by +350s first, test session reset to room2, AND adjust nextAt to test idle solo turn before expiresAt!
  ms = Date.UTC(2026, 10, 7, 12, 0, 0) + 350 * 1000;
  f.db.prepare("UPDATE town_people SET nextAt=? WHERE id='ivy'").run(ms);
  let soloIntents;
  f.reply.push(inp => {
    soloIntents = data(inp).plan.intentions;
    return sdk.assistantText('');
  });
  assert.equal(await f.pulse(true), 'silent');
  assert.ok(soloIntents.some(x => x.text === '傍晚去海景露台吹风' && x.readyForReconsider === true));
  assert.equal(soloIntents.some(x => x.text === '仅在本封信中记得的悄悄话'), false);

  // Reset private session to room2: neither room1 nor solo consent authorizes room2.
  const room2 = (await f.send('session', { id: 'ivy' })).people[0].session;
  assert.notEqual(room2, room1);
  let room2Intents;
  f.reply.push(inp => {
    room2Intents = data(inp).plan.intentions;
    return sdk.assistantText('新会话开始。');
  });
  assert.equal(await ask(f, room2, '还记得什么？'), 'completed');
  assert.equal(room2Intents.some(x => x.text === '傍晚去海景露台吹风'), false);
  assert.equal(room2Intents.some(x => x.text === '仅在本封信中记得的悄悄话'), false);

  // Advance past expiresAt (t0 + 950) -> personal evening intention is filtered out automatically!
  ms = Date.UTC(2026, 10, 7, 12, 0, 0) + 950 * 1000;
  let expiredIntents;
  f.reply.push(inp => {
    expiredIntents = data(inp).plan.intentions;
    return sdk.assistantText('时间过了。');
  });
  assert.equal(await ask(f, room2, '露台的愿望还在吗？'), 'completed');
  assert.equal(expiredIntents.some(x => x.text === '傍晚去海景露台吹风'), false);
});

// ---------------------------------------------------------------------------
// 3. UX07 / UX08 / UX11: openTown + ema-tools/3 + bodyRule: 2 + m2m3Approval
// ---------------------------------------------------------------------------
test('UX07 / UX08 / UX11 · openTown sights through casement, focus, build seat contention, plant water conservation, watermark & m2m3Approval', async t => {
  let ms = Date.UTC(2026, 10, 7, 14, 0, 0);
  const f = setup(t, {
    clock: () => ms,
    worldClock: () => Math.floor(ms / 1000),
    bodyRule: 2,
    catalogVersion: sceneCatalogVersion,
  });
  const sA = (await f.add('aa')).people[0].session;
  const sB = (await f.add('bb')).people.find(p => p.id === 'bb').session;

  // Move aa to kitchen and observe sea through closed casement (muffled), then open casement (clear)
  f.reply.push(i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }));
  assert.equal(await ask(f, sA, '去厨房'), 'completed');

  let closedSight, openSight;
  f.reply.push(
    () => tool('observe', {}, 'obs-closed'),
    i => {
      closedSight = result(i).sights[0];
      const win = result(i).items.find(x => x.name === '朝海的窗');
      return tool('open', { targetRef: win.itemRef }, 'open-win');
    },
    () => tool('observe', {}, 'obs-open'),
    i => {
      openSight = result(i).sights[0];
      return sdk.assistantText('打开窗后海声清楚多了。');
    },
  );
  assert.equal(await ask(f, sA, '看看海并开窗'), 'completed');
  assert.deepEqual({ name: closedSight.name, sound: closedSight.sound, via: closedSight.via },
    { name: '海面', sound: 'muffled', via: '朝海的窗' });
  assert.deepEqual({ name: openSight.name, sound: openSight.sound, via: openSight.via },
    { name: '海面', sound: 'clear', via: '朝海的窗' });

  // Move bb to terrace, observe sea directly (clear), start focus on sea, check townRoom feedback & watermark!
  const wm1 = (await f.state()).world.watermark;
  assert.equal(wm1.complete, true);
  assert.ok(wm1.seq > 0 && wm1.version > 0);

  f.reply.push(
    i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '海景露台').destinationRef }, 'mv-ter'),
    () => tool('observe', {}, 'obs-ter'),
    i => {
      const sea = result(i).sights.find(s => s.name === '海面');
      assert.equal(sea.sound, 'clear');
      assert.equal(sea.via, undefined);
      return tool('focus', { targetRef: sea.sightRef, duration: 300 }, 'focus-sea');
    },
    () => sdk.assistantText('我就在露台看一会儿海。'),
  );
  assert.equal(await ask(f, sB, '去露台看海'), 'completed');

  const msgB = await lastReply(f, sB);
  assert.deepEqual(msgB.feedback.actions, [
    { status: 'committed', label: '已到达新地点' },
    { status: 'accepted', label: '专注观察已受理' },
  ]);

  const stFocus = await f.state();
  const bbView = stFocus.world.actors.find(a => a.id === 'bb');
  assert.equal(bbView.activity, 'focus');
  assert.equal(bbView.activityLabel, '观察海面');
  assert.deepEqual(bbView.target, { kind: 'sight', name: '海面' });
  assert.ok(stFocus.world.watermark.seq > wm1.seq);

  // Move interrupts focus with LEFT_PLACE
  ms += 60_000;
  f.reply.push(
    i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }),
    () => sdk.assistantText('我进厨房了。'),
  );
  assert.equal(await ask(f, sB, '进厨房吧'), 'completed');
  const interruptedFocus = f.one("SELECT status,reasonCode,progress FROM mat_activities WHERE personaId='bb' AND action='focus'");
  assert.deepEqual({ ...interruptedFocus }, { status: 'cancelled', reasonCode: 'LEFT_PLACE', progress: 60 });

  // Build templated seat (capacity=1) in kitchen via POST /town/build & contend with aa and bb
  const built = await f.send('build', {
    kind: 'item', name: '吧台高凳', placeId: 'kitchen', template: 'seat', capacity: 1,
  });
  assert.ok(built.receiptId);
  const wmAfterBuild = (await f.state()).world.watermark;
  assert.ok(wmAfterBuild.version > stFocus.world.watermark.version);
  assert.ok(wmAfterBuild.seq > stFocus.world.watermark.seq);

  // aa sits on 吧台高凳; bb tries to sit on the same full seat and gets rejected!
  f.reply.push(
    () => tool('observe'),
    i => {
      const stool = result(i).facilities.find(x => x.name === '吧台高凳');
      assert.equal(stool.template, 'seat');
      assert.equal(stool.capacity, 1);
      return tool('use', { targetRef: stool.facilityRef, affordanceRef: stool.affordanceRef, inputRefs: [] });
    },
    () => sdk.assistantText('先坐一会儿。'),
  );
  assert.equal(await ask(f, sA, '坐高凳'), 'completed');
  assert.equal(result(f.requests.at(-1)).status, 'committed');

  f.reply.push(
    () => tool('observe'),
    i => {
      const stool = result(i).facilities.find(x => x.name === '吧台高凳');
      assert.equal(stool.occupied, 1);
      return tool('use', { targetRef: stool.facilityRef, affordanceRef: stool.affordanceRef, inputRefs: [] });
    },
    () => sdk.assistantText('满座啦。'),
  );
  assert.equal(await ask(f, sB, '我也想坐'), 'completed');
  assert.equal(result(f.requests.at(-1)).status, 'rejected');

  // Water conservation: move aa to terrace, limit glass to 1 portion, aa waters plant -> 1 portion used, bb cannot water with empty glass!
  f.reply.push(i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '海景露台').destinationRef }));
  assert.equal(await ask(f, sA, '去露台'), 'completed');
  f.reply.push(i => tool('move', { destinationRef: data(i).scene.destinations.find(d => d.name === '海景露台').destinationRef }));
  assert.equal(await ask(f, sB, '也去露台'), 'completed');

  f.db.prepare("UPDATE world_entities SET placeId='terrace' WHERE id='glass'").run();
  f.db.prepare("UPDATE entity_consumables SET portions=1 WHERE entityId='glass'").run();

  let bbGlassRef;
  f.reply.push(
    () => tool('observe'),
    i => {
      bbGlassRef = result(i).items.find(x => x.name === '一壶凉水').itemRef;
      return sdk.assistantText('我看到凉水壶了。');
    },
  );
  assert.equal(await ask(f, sB, '看看水壶'), 'completed');

  f.reply.push(
    () => tool('observe'),
    i => {
      const plant = result(i).items.find(x => x.name === '薄荷盆栽');
      const glass = result(i).items.find(x => x.name === '一壶凉水');
      return tool('use', { targetRef: plant.itemRef, affordanceRef: plant.affordanceRef, inputRefs: [glass.itemRef] });
    },
    () => sdk.assistantText('给薄荷浇水啦。'),
  );
  assert.equal(await ask(f, sA, '浇水'), 'completed');
  assert.equal(result(f.requests.at(-1)).hydrated, true);
  assert.equal(result(f.requests.at(-1)).waterUnits, 1);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 0);

  f.reply.push(
    () => tool('observe'),
    i => {
      const items = result(i).items;
      assert.equal(items.some(x => x.name === '一壶凉水'), false);
      const plant = items.find(x => x.name === '薄荷盆栽');
      return tool('use', { targetRef: plant.itemRef, affordanceRef: plant.affordanceRef, inputRefs: [bbGlassRef] });
    },
    () => sdk.assistantText('水壶已经空了。'),
  );
  assert.equal(await ask(f, sB, '再浇一次'), 'completed');
  assert.equal(result(f.requests.at(-1)).status, 'rejected');
  assert.equal(f.one("SELECT waterUnits FROM world_plant_states WHERE itemId='plant'").waterUnits, 1);

  // Also test openTown startup with m2m3Approval on a legacy v2 / bodyRule=1 openTown!
  const fUp = setup(t);
  await fUp.add('up');
  assert.equal(fUp.one("SELECT rule FROM mat_bodies WHERE personaId='up'").rule, 1);
  assert.equal(fUp.one("SELECT toolCatalogVersion FROM people WHERE personaId='up'").toolCatalogVersion, lifeCatalogVersion);
  fUp.db.exec('BEGIN');
  const plan = previewM2M3Upgrade({ db: fUp.db, authorizeTools: true, projectId: 'demo', worldInstanceId: 'seaside-town-1', world: seaside });
  fUp.db.exec('ROLLBACK');
  fUp.args.m2m3Approval = plan.approval;
  fUp.args.bodyRule = 2;
  fUp.args.catalogVersion = sceneCatalogVersion;
  await fUp.restart();
  assert.equal(fUp.one("SELECT rule FROM mat_bodies WHERE personaId='up'").rule, 2);
  assert.equal(fUp.one("SELECT toolCatalogVersion FROM people WHERE personaId='up'").toolCatalogVersion, sceneCatalogVersion);
  assert.equal(fUp.one("SELECT count(*) n FROM tool_migrations WHERE catalogVersion=?", sceneCatalogVersion).n, 1);
});

// ---------------------------------------------------------------------------
// 4. UX12 / G20: POST /town/receipt, replay/conflict/stale version, revocation, and runtime v3 guards
// ---------------------------------------------------------------------------
test('UX12 / G20 · POST /town/receipt lookup, idempotent replay, conflict, stale version, viewer & revocation fences', async t => {
  const f = setup(t, { bodyRule: 2, catalogVersion: sceneCatalogVersion });

  // Unknown requestId -> { found: false, requestId, ...state() }
  const unknownId = randomUUID();
  const missing = await f.call('receipt', { requestId: unknownId });
  assert.equal(missing.found, false);
  assert.equal(missing.requestId, unknownId);
  assert.equal(typeof missing.version, 'number');
  assert.ok(Array.isArray(missing.people));

  // Invalid requestId / extra fields -> 400 INVALID_ARGUMENT
  await f.call('receipt', { requestId: 'bad' }, 400);
  await f.call('receipt', { requestId: unknownId, extra: 1 }, 400);

  // Committed commands: create, message, build, settings -> exact receiptId, digest, kind
  const createReq = {
    requestId: randomUUID(),
    version: (await f.state()).version,
    id: 'alice', name: 'alice', address: '朋友', profile: '喜欢看海', training: '', avatar: '',
  };
  const createRes = await f.call('create', createReq);
  const createRec = await f.call('receipt', { requestId: createReq.requestId });
  assert.equal(createRec.found, true);
  assert.equal(createRec.requestId, createReq.requestId);
  assert.equal(createRec.kind, 'create');
  assert.equal(createRec.receiptId, createRes.receiptId);
  assert.equal(createRec.version, createRes.version);
  assert.match(createRec.digest, /^[0-9a-f]{64}$/);

  const session = createRes.people[0].session;
  const msgReq = { requestId: randomUUID(), version: createRes.version, room: session, text: '你好', mention: null };
  const msgRes = await f.call('message', msgReq);
  const msgRec = await f.call('receipt', { requestId: msgReq.requestId });
  assert.equal(msgRec.found, true);
  assert.equal(msgRec.kind, 'message');
  assert.equal(msgRec.receiptId, msgRes.receiptId);

  const buildReq = {
    requestId: randomUUID(), version: msgRes.version,
    kind: 'item', name: '海边躺椅', placeId: 'terrace', template: 'seat', capacity: 1,
  };
  const buildRes = await f.call('build', buildReq);
  const buildRec = await f.call('receipt', { requestId: buildReq.requestId });
  assert.equal(buildRec.found, true);
  assert.equal(buildRec.kind, 'build');
  assert.equal(buildRec.receiptId, buildRes.receiptId);

  // Replay with same requestId + identical payload returns same receiptId with zero duplicate side effect
  const buildReplay = await f.call('build', buildReq);
  assert.equal(buildReplay.receiptId, buildRes.receiptId);
  assert.equal(f.one("SELECT count(*) n FROM town_builds WHERE name='海边躺椅'").n, 1);

  // Same requestId + changed payload -> 409 CONFLICT
  await f.call('build', { ...buildReq, capacity: 2 }, 409);

  // Stale version (e.g. concurrent second client) -> 409 STALE_VERSION
  await f.call('build', { ...buildReq, requestId: randomUUID(), version: buildRes.version - 1 }, 409);

  const setReq = {
    requestId: randomUUID(), version: buildRes.version,
    id: 'alice', thinking: 'low', sharing: true,
  };
  const setRes = await f.call('settings', setReq);
  const setRec = await f.call('receipt', { requestId: setReq.requestId });
  assert.equal(setRec.found, true);
  assert.equal(setRec.kind, 'settings');
  assert.equal(setRec.receiptId, setRes.receiptId);
  const older = await f.call('receipt', { requestId: buildReq.requestId });
  assert.equal(older.committedVersion, buildRes.version);
  assert.equal(older.version, setRes.version);

  // Non-owner viewer -> 403 FORBIDDEN
  for (const viewer of ['member', 'guest', 'ops']) {
    const { openTown } = await import('../src/town.mjs');
    const nonOwner = openTown({ ...f.args, viewer, automatic: false });
    try {
      const r = await nonOwner.handle({
        method: 'POST', path: '/town/receipt',
        headers: { 'content-type': 'application/json' },
        body: { requestId: buildReq.requestId },
      });
      assert.equal(r.status, 403);
      assert.equal(r.body.error, 'FORBIDDEN');
    } finally {
      await nonOwner.close();
    }
  }

  // Revoked authorized() -> 403 FORBIDDEN (both on entry and if revoked during call)
  f.authorize(false);
  await f.call('receipt', { requestId: buildReq.requestId }, 403);
  f.authorize(true);
  await f.call('receipt', { requestId: buildReq.requestId }, 200);

  // Runtime rotate guard for ema-tools/3: cannot rotate into ema-tools/3 or add focus without authorizeToolMigration
  const store = openStore({ file: ':memory:', projectId: 'p-v3', worldInstanceId: 'w-v3', clock: () => 1000 });
  t.after(() => store.close());
  const rt = runtime({ ...store, projectId: 'p-v3', worldInstanceId: 'w-v3', validReminder: () => true });
  rt.register({ personaId: 'v2actor', profile: 'p', tools: townTools, catalogVersion: lifeCatalogVersion });
  assert.throws(() => rt.rotate('v2actor', 1, { enabled: true, tools: sceneTownTools, catalogVersion: sceneCatalogVersion }), /INVALID_POLICY/);
  assert.throws(() => rt.rotate('v2actor', 1, { enabled: true, tools: sceneTownTools, catalogVersion: lifeCatalogVersion }), /INVALID_POLICY/);
  assert.throws(() => rt.rotate('v2actor', 1, { enabled: true, tools: sceneTownTools }), /INVALID_POLICY/);
  const pv = rt.previewToolMigration('v2actor', 1, { enabled: true, tools: sceneTownTools, catalogVersion: sceneCatalogVersion });
  assert.deepEqual(pv.added, ['focus']);
  assert.equal(rt.authorizeToolMigration('v2actor', 1, { enabled: true, tools: sceneTownTools, catalogVersion: sceneCatalogVersion, previewDigest: pv.previewDigest }), true);
  assert.equal(rt.person('v2actor').toolCatalogVersion, sceneCatalogVersion);
  // Once at v3, rotating within v3 works, downgrading to v2 throws
  assert.equal(rt.rotate('v2actor', 2, { enabled: false, tools: sceneTownTools, catalogVersion: sceneCatalogVersion }), true);
  assert.throws(() => rt.rotate('v2actor', 3, { enabled: true, tools: townTools, catalogVersion: lifeCatalogVersion }), /INVALID_POLICY/);
});

test('UX11 · template construction cannot overflow either bounded world index or block a remote turn', async t=>{
  const f=setup(t,{bodyRule:2,catalogVersion:sceneCatalogVersion});
  const room=(await f.add('actor')).people[0].session;
  for(const [template,placeId] of [['panel','square'],['seat','beach']]) {
    const floor=()=>f.one('SELECT count(*) n FROM world_entities WHERE placeId=?',placeId).n;
    const build=i=>({kind:'item',name:`${template}-${i}`,placeId,template});
    let version=(await f.state()).version;
    for (let i=floor();i<64;i++) {
      const state=await f.call('build',{version,requestId:randomUUID(),...build(i)});
      version=state.version;
    }
    await f.send('build',build(64),404);
    assert.equal(floor(),64);
    assert.equal((await f.state()).version,version);
  }
  assert.ok(f.one('SELECT count(*) n FROM world_entities').n > 128);
  f.reply.push(()=>tool('observe'));
  assert.equal(await ask(f,room,'合成观测'),'completed');
  assert.equal(result(f.requests.at(-1)).status,'observed');
});

test('UX09 · expired rows do not displace a retained intent; an edit cannot bypass the time window', async t=>{
  let tick=2000;
  const f=setup(t,{worldClock:()=>tick,bodyRule:2,catalogVersion:sceneCatalogVersion});
  const room=(await f.add('actor')).people[0].session;
  const window=startAt=>({startAt,endAt:startAt+30,timeZone:'UTC'});
  f.reply.push(()=>tool('rememberIntent',{operation:'create',text:'保留',reconsiderAt:2200,expiresAt:2300}),
    i=>tool('changePlan',{operation:'add',planRef:data(i).plan.planRef,goalRef:result(i).intentRef,timeWindow:window(2220)}),
    i=>tool('changePlan',{operation:'reschedule',planRef:result(i).planRef,itemRef:result(i).itemRef,timeWindow:window(2100)}));
  assert.equal(await ask(f,room,'修改提醒'),'completed');
  assert.equal(result(f.requests.at(-1)).status,'rejected');
  assert.equal(f.one('SELECT startAt FROM appointments').startAt,2220);
  for(let k=0;k<16;k++) {
    f.reply.push(...Array.from({length:4},(_,j)=>()=>tool('rememberIntent',{operation:'create',text:`临时-${k}-${j}`,expiresAt:tick+1})));
    assert.equal(await ask(f,room,'短期意愿'),'completed');
    f.wait(2);tick+=2;
  }
  assert.equal(f.one('SELECT count(*) n FROM intentions').n,65);
  assert.equal(await ask(f,room,'还记得吗'),'completed');
  assert.deepEqual(data(f.requests.at(-1)).plan.intentions.map(i=>i.text),['保留']);
});
