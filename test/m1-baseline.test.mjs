import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { legacyCallLimits, m11CallLimits, penguinCallLimits } from '../src/gate.mjs';
import { setup, tool, data, result, sdk, world } from './ab-fixture.mjs';

// M1 group A, rule 1. Only the initial body is set directly. The default
// seaside seed, movement, opportunities and all consumption use openTown.
const start = 85_000;
async function fixture(t, initial, { kitchen = true, seed = world, callLimits } = {}) {
  let tick = start;
  const f = setup(t, { worldClock: () => tick, world: seed, ...(callLimits && { callLimits }) });
  const { session } = (await f.add('guest')).people[0];
  const chat = async fn => {
    await f.say(session, '合成输入');
    f.reply.push(fn);
    assert.equal(await f.pulse(false), 'completed');
    return result(f.requests.at(-1));
  };
  if (kitchen) {
    const moved = await chat(i => tool('move', {
      destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef,
    }));
    assert.equal(moved.status, 'committed');
  }
  assert.equal(f.db.prepare(`UPDATE mat_bodies SET hunger=?,thirst=?,fatigue=?,revision=revision+1
    WHERE personaId='guest' AND rule=1 AND at=?`).run(initial, initial, initial, start).changes, 1);
  const body = () => ({ ...f.one('SELECT at,hunger,thirst,fatigue FROM mat_bodies') });
  const next = () => f.one('SELECT nextAt FROM town_people').nextAt;
  const stock = () => ({ ...f.one(`SELECT sum(portions) FILTER(WHERE entityId IN ('rice','apple')) food,
    sum(portions) FILTER(WHERE entityId='water') water FROM entity_consumables`) });
  function advance(seconds) { tick += seconds; f.wait(seconds); }
  return { ...f, session, body, next, stock, advance, chat, tick: () => tick, callLimits: callLimits ?? penguinCallLimits };
}

const levels = ({ hunger, thirst, fatigue }) => [hunger, thirst, fatigue];
const grade = value => value < 1200 ? 'low' : value < 2400 ? 'moderate' : 'high';

test('UX05 · rule 1 threshold edges, separate clocks, day boundary and reopening without consumption', async t => {
  const f = await fixture(t, 0, { kitchen: false });
  f.wait(1800);
  await f.pulse(false);
  assert.equal((await f.state()).world.tick, start);
  assert.equal(f.requests.length, 0);
  for (const [seconds, expected] of [[0,'low'], [1199,'low'], [1200,'moderate'], [1201,'moderate'],
    [2399,'moderate'], [2400,'high'], [2401,'high'], [3599,'high'], [3600,'high'], [3601,'high'], [86400,'high']]) {
    f.advance(start + seconds - f.tick());
    if (seconds === 2399) await f.restart();
    let observed;
    await f.say(f.session, '合成观测');
    f.reply.push(input => { observed = data(input).life.body; return sdk.assistantText('收到'); });
    assert.equal(await f.pulse(false), 'completed');
    assert.equal(observed.observedAt, start + seconds);
    assert.deepEqual(levels(observed), [expected, expected, expected]);
  }
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n, 0);
  assert.deepEqual(f.body(), { at: start, hunger: 0, thirst: 0, fatigue: 0 }); // snapshots are lazy
  await f.chat(input => tool('drink', { itemRef: data(input).scene.items.find(i => i.name === '一壶凉水').itemRef }));
  assert.deepEqual(f.body(), { at: start + 86400, hunger: 3600, thirst: 2100, fatigue: 3600 });
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 5);
});

// Two native calls in the same turn. With legacyCallLimits (2 tools), the
// background path ends immediately after dispatching the second tool; with
// penguinCallLimits (5 tools), 3 tool slots remain so a 3rd decision round is
// offered where the synthetic baseline chooses silent completion ('').
async function meal(f, before, after, fatigue, initial = false) {
  const prior = f.body(), inventory = f.stock(), calls = f.requests.length;
  const maxTools = f.callLimits.toolCalls;
  const postMealRemaining = maxTools - 2;
  if (initial) await f.say(f.session, '合成初始轮');
  let water, observed, first, second, between;
  f.reply.push(input => {
    const { life, scene } = data(input);
    observed = life.body;
    water = scene.items.find(i => i.name === '饮水桶').itemRef;
    const food = scene.items.find(i => i.name === '蟹肉饭团') ?? scene.items.find(i => i.name === '一筐苹果');
    return tool('eat', { itemRef: food.itemRef });
  }, input => {
    first = result(input);
    between = f.body();
    return tool('drink', { itemRef: water });
  });
  if (!initial && postMealRemaining > 0) {
    f.reply.push(input => {
      second = result(input);
      return sdk.assistantText('');
    });
  }
  const outcome = await f.pulse(!initial);
  assert.equal(outcome, !initial && postMealRemaining > 0 ? 'silent' : 'completed');
  if (!initial) {
    const expectedAttempts = postMealRemaining > 0 ? 3 : 2;
    assert.equal(f.requests.length - calls, expectedAttempts);
    const request = f.requests[calls];
    assert.match(request.systemPrompt, new RegExp(`本轮最多调用 ${maxTools} 次工具`));
    assert.match(request.systemPrompt, new RegExp(`本轮还可调用 ${maxTools} 次工具。`));
    assert.match(f.requests[calls + 1].systemPrompt, new RegExp(`本轮还可调用 ${maxTools - 1} 次工具。`));
    assert.deepEqual(data(request).scene.destinations.map(d => d.name).sort(), ['海景露台', '海边小屋 · 书房'].sort());
    for (const name of ['move', 'observe', 'rest', 'open']) assert.ok(request.tools.some(tool => tool.name === name));
    if (postMealRemaining > 0) {
      const postMealRequest = f.requests[calls + 2];
      assert.match(postMealRequest.systemPrompt, new RegExp(`本轮还可调用 ${postMealRemaining} 次工具。`));
      assert.equal(second.status, 'committed');
      assert.equal(second.action, 'drink');
      for (const name of ['move', 'observe', 'rest', 'open', 'read']) {
        assert.ok(postMealRequest.tools.some(tool => tool.name === name));
      }
    }
  }
  assert.deepEqual(levels(observed), [before, before, fatigue].map(grade));
  assert.equal(first.status, 'committed');
  assert.equal(first.action, 'eat');
  assert.deepEqual(between, { at: f.tick(), hunger: after, thirst: before, fatigue });
  assert.deepEqual(f.body(), { at: f.tick(), hunger: after, thirst: after, fatigue });
  assert.equal(Math.min(3600, prior.hunger + f.tick() - prior.at), before);
  assert.deepEqual(f.stock(), { food: inventory.food - 1, water: inventory.water - 1 });
  const receipts = f.db.prepare(`SELECT json_extract(m.fact,'$.visible.action') action,
      json_extract(m.fact,'$.visible.status') status,s.contentRef FROM mat_effects m JOIN facts e USING(eventId)
      JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
      WHERE e.kind='item.consumed' AND e.occurredAt=? ORDER BY e.seq`).all(f.tick());
  assert.deepEqual(receipts.map(r => [r.action, r.status]), [['eat', 'committed'], ['drink', 'committed']]);
  if (!initial) assert.ok(receipts.every(r => r.contentRef === 'initiative'));
  return { postMealRemaining };
}

async function run24hEatDrinkBaseline(t, initial, callLimits) {
  const f = await fixture(t, initial, { callLimits });
  assert.deepEqual(f.stock(), { food: 72, water: 96 });
  assert.equal(f.one('SELECT count(*) n FROM entity_origins').n, 5);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bread'").portions, 4);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions, 6);
  if (initial) await meal(f, 3600, 2100, 3600, true);
  const baseline = f.one('SELECT max(seq) seq FROM gate_attempt').seq;
  const firstThree = initial ? [[3600,2100],[3600,2100],[3600,2100]] : [[1800,300],[2100,600],[2400,900]];
  const high = { hunger: 0, thirst: 0, fatigue: 0 };
  let postMealOpportunities = 0;
  for (let slot = 1; slot <= 48; slot++) {
    const previous = f.body();
    assert.equal(f.next() - f.args.clock(), 1_800_000);
    if (slot === 3) {
      await f.restart();
      assert.deepEqual(f.body(), previous);
    }
    f.advance(1799);
    assert.equal(await f.pulse(), undefined);
    f.advance(1);
    const [before, after] = firstThree[slot - 1] ?? (initial ? [3600,2100] :
      [Math.min(3600, 1500 + 300 * slot), Math.min(2100, 300 * slot)]);
    const { postMealRemaining } = await meal(f, before, after, Math.min(3600, initial + 1800 * slot));
    if (postMealRemaining > 0) postMealOpportunities++;
    // Integrate each verified half-hour interval at +1 unit/s, before
    // applying the two instantaneous recoveries at its right boundary.
    for (const key of Object.keys(high)) high[key] += Math.max(0, 1800 - Math.max(0, 2400 - previous[key]));
  }
  assert.deepEqual(high, initial ? { hunger: 72000, thirst: 72000, fatigue: 86400 }
    : { hunger: 64500, thirst: 64500, fatigue: 84000 });
  assert.equal(f.tick(), start + 86400);
  assert.equal(f.one("SELECT count(*) n FROM stimuli WHERE contentRef='initiative'").n, 48);
  assert.equal(f.one('SELECT count(*) n FROM life_dispatch').n, 0);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n, initial ? 98 : 96);
  assert.deepEqual(f.stock(), initial ? { food: 23, water: 47 } : { food: 24, water: 48 });
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE id='rice' AND (placeId IS NOT NULL OR holderId IS NOT NULL OR parentId IS NOT NULL)").n, 0);
  assert.equal(f.one('SELECT count(*) n FROM entity_portions WHERE vesselId IS NOT NULL').n, 2);
  assert.equal(f.one('SELECT place FROM world_actors').place, 'kitchen');
  const cost = f.one(`SELECT count(*) calls,sum(actual) microUSD FROM gate_attempt WHERE seq>? AND state='settled'`, baseline);
  return { high, stock: f.stock(), cost, postMealOpportunities, postMealRemaining: f.callLimits.toolCalls - 2 };
}

for (const initial of [0, 3600]) test(`UX05/06 · default kitchen, 24 h, every ordinary opportunity eats and drinks, initial ${initial}`, async t => {
  const res = await run24hEatDrinkBaseline(t, initial, legacyCallLimits);
  assert.equal(res.postMealRemaining, 0);
  assert.equal(res.postMealOpportunities, 0);
  assert.equal(res.cost.calls, 96);
  assert.equal(res.cost.microUSD, 15168);
  assert.equal(res.cost.calls / 24, 4);
  assert.equal(res.cost.microUSD / 24, 632);
  t.diagnostic(`M1 legacyCallLimits(2 tools/3 attempts) initial=${initial}, idle=48, postMealRemaining=0 (0/48), high seconds=${JSON.stringify(res.high)}, synthetic attempts=${res.cost.calls} (4/h), microUSD=${res.cost.microUSD} (632/h)`);
});

for (const initial of [0, 3600]) test(`UX05/06 · M1.1 5-tool penguinCallLimits, 24 h same eat+drink choice preserves 3 post-meal tool slots, initial ${initial}`, async t => {
  const res = await run24hEatDrinkBaseline(t, initial, m11CallLimits);
  assert.equal(res.postMealRemaining, 3);
  assert.equal(res.postMealOpportunities, 48);
  assert.equal(res.cost.calls, 144);
  assert.equal(res.cost.microUSD, 22752);
  assert.equal(res.cost.calls / 24, 6);
  assert.equal(res.cost.microUSD / 24, 948);
  assert.equal(res.cost.calls - 96, 48);
  assert.equal(res.cost.microUSD - 15168, 7584);
  t.diagnostic(`M1.1 penguinCallLimits(5 tools/6 attempts) initial=${initial}, idle=48, postMealRemaining=3 (48/48), high seconds=${JSON.stringify(res.high)}, synthetic attempts=${res.cost.calls} (6/h, +48 third-round post-meal decision opportunities vs 96), microUSD=${res.cost.microUSD} (948/h, +7584 vs 15168)`);
});

test('UX05/06 · M1.1 post-meal continuous autonomous life chain (eat -> drink -> move -> observe -> read): 2 tools vs 5 tools', async t => {
  const desiredChain = ['eat', 'drink', 'move', 'observe', 'read'];

  // 1. 2-tool cap (legacyCallLimits): single idle opportunity only completes eat + drink (2/5 = 40%).
  const f2 = await fixture(t, 2400, { callLimits: legacyCallLimits });
  const baseline2 = f2.one('SELECT max(seq) seq FROM gate_attempt').seq;
  const messagesBefore2 = f2.one('SELECT count(*) n FROM town_messages').n;
  f2.wait(1800);
  await meal(f2, 2400, 900, 2400);
  const firstTurnActions2 = f2.db.prepare(`SELECT json_extract(w.response,'$.visible.action') action,
    json_extract(w.response,'$.visible.status') status FROM native_calls n
    JOIN world_calls w ON w.receipt_id=n.receiptId
    WHERE n.turnId=(SELECT turnId FROM turns ORDER BY rowid DESC LIMIT 1) ORDER BY n.rowid`).all();
  assert.deepEqual(firstTurnActions2.map(r => [r.action, r.status]), [['eat', 'committed'], ['drink', 'committed']]);
  const completionRate2 = firstTurnActions2.length / desiredChain.length;
  assert.equal(completionRate2, 0.4);
  assert.equal(f2.callLimits.toolCalls - firstTurnActions2.length, 0);
  assert.equal(f2.one('SELECT place FROM world_actors').place, 'kitchen');
  assert.equal(f2.one("SELECT count(*) n FROM mat_activities WHERE action='read' AND status='active'").n, 0);
  const firstTurnCost2 = f2.one(`SELECT count(*) calls,sum(actual) microUSD FROM gate_attempt WHERE seq>? AND state='settled'`, baseline2);
  assert.equal(firstTurnCost2.calls, 2);
  assert.equal(firstTurnCost2.microUSD, 316);

  // Waiting for the 2nd idle cycle (+1800s extra wait): hunger/thirst regrow from 900 to 2700 ('high').
  // Even if the actor skips eating/drinking to move(study) + observe, 2-tool cap cuts off before read (4/5 = 80%).
  f2.advance(1800);
  let cycle2Body, observedStudy2;
  f2.reply.push(input => {
    cycle2Body = data(input).life.body;
    const study = data(input).scene.destinations.find(d => d.name === '海边小屋 · 书房');
    return tool('move', { destinationRef: study.destinationRef });
  }, input => {
    assert.equal(result(input).status, 'committed');
    return tool('observe', {});
  });
  assert.equal(await f2.pulse(), 'completed');
  assert.deepEqual(levels(cycle2Body), ['high', 'high', 'high']);
  assert.equal(f2.one('SELECT place FROM world_actors').place, 'study');
  assert.equal(f2.one("SELECT count(*) n FROM mat_activities WHERE action='read' AND status='active'").n, 0);

  // Waiting for the 3rd idle cycle (+3600s total extra wait across 3 idle cycles) is required to finally start read(pool).
  f2.advance(1800);
  let readStarted2;
  f2.reply.push(input => {
    observedStudy2 = data(input).scene;
    const book = observedStudy2.items.find(i => i.name === '《潮池手记》');
    return tool('read', { itemRef: book.itemRef });
  }, input => {
    readStarted2 = result(input);
    return sdk.assistantText('');
  });
  assert.equal(await f2.pulse(), 'silent');
  assert.equal(readStarted2.status, 'accepted');
  assert.equal(readStarted2.action, 'read');
  assert.equal(f2.one("SELECT count(*) n FROM mat_activities WHERE action='read' AND status='active' AND itemId='pool'").n, 1);
  assert.equal(f2.one('SELECT count(*) n FROM town_messages').n, messagesBefore2);

  // 2. 5-tool cap (m11CallLimits): single idle opportunity completes eat -> drink -> move(study) -> observe -> read(pool) (5/5 = 100%).
  const f5 = await fixture(t, 2400, { callLimits: m11CallLimits });
  const baseline5 = f5.one('SELECT max(seq) seq FROM gate_attempt').seq;
  const messagesBefore5 = f5.one('SELECT count(*) n FROM town_messages').n;
  const callsBefore5 = f5.requests.length;
  f5.wait(1800);
  let water5, study5, eatRes5, drinkRes5, moveRes5, observeRes5;
  f5.reply.push(input => {
    const { life, scene } = data(input);
    assert.deepEqual(levels(life.body), ['high', 'high', 'high']);
    water5 = scene.items.find(i => i.name === '饮水桶').itemRef;
    study5 = scene.destinations.find(d => d.name === '海边小屋 · 书房').destinationRef;
    const food = scene.items.find(i => i.name === '蟹肉饭团');
    return tool('eat', { itemRef: food.itemRef });
  }, input => {
    eatRes5 = result(input);
    assert.deepEqual(f5.body(), { at: start, hunger: 900, thirst: 2400, fatigue: 2400 });
    return tool('drink', { itemRef: water5 });
  }, input => {
    drinkRes5 = result(input);
    assert.deepEqual(f5.body(), { at: start, hunger: 900, thirst: 900, fatigue: 2400 });
    return tool('move', { destinationRef: study5 });
  }, input => {
    moveRes5 = result(input);
    assert.equal(f5.one('SELECT place FROM world_actors').place, 'study');
    return tool('observe', {});
  }, input => {
    observeRes5 = result(input);
    const book = observeRes5.items.find(i => i.name === '《潮池手记》');
    assert.ok(book);
    return tool('read', { itemRef: book.itemRef });
  });
  const outcome5 = await f5.pulse();
  assert.equal(outcome5, 'completed');
  assert.equal(f5.requests.length - callsBefore5, 5);
  for (let i = 0; i < 5; i++) {
    assert.match(f5.requests[callsBefore5 + i].systemPrompt, new RegExp(`本轮还可调用 ${5 - i} 次工具。`));
  }
  assert.equal(eatRes5.status, 'committed');
  assert.equal(drinkRes5.status, 'committed');
  assert.equal(moveRes5.status, 'committed');
  assert.equal(observeRes5.status, 'observed');
  assert.equal(observeRes5.place.name, '海边小屋 · 书房');
  const turnActions5 = f5.db.prepare(`SELECT json_extract(w.response,'$.visible.action') action,
    json_extract(w.response,'$.visible.status') status FROM native_calls n
    JOIN world_calls w ON w.receipt_id=n.receiptId
    WHERE n.turnId=(SELECT turnId FROM turns ORDER BY rowid DESC LIMIT 1) ORDER BY n.rowid`).all();
  assert.deepEqual(turnActions5.map(r => [r.action ?? 'observe', r.status]), [
    ['eat', 'committed'],
    ['drink', 'committed'],
    ['move', 'committed'],
    ['observe', 'observed'],
    ['read', 'accepted'],
  ]);
  const completionRate5 = turnActions5.length / desiredChain.length;
  assert.equal(completionRate5, 1);
  assert.equal(f5.one('SELECT place FROM world_actors').place, 'study');
  const activeRead = f5.one("SELECT action,status,itemId,place,progress,total FROM mat_activities WHERE personaId='guest'");
  assert.deepEqual({ ...activeRead }, { action: 'read', status: 'active', itemId: 'pool', place: 'study', progress: 0, total: 5 });
  assert.deepEqual(f5.body(), { at: start, hunger: 900, thirst: 900, fatigue: 2400 });
  assert.deepEqual(f5.stock(), { food: 71, water: 95 });
  const cost5 = f5.one(`SELECT count(*) calls,sum(actual) microUSD FROM gate_attempt WHERE seq>? AND state='settled'`, baseline5);
  assert.equal(cost5.calls, 5);
  assert.equal(cost5.microUSD, 790);
  assert.equal(f5.one('SELECT count(*) n FROM town_messages').n, messagesBefore5);
  assert.equal(f5.one('SELECT count(*) n FROM town_channel_outbox').n, 0);
  t.diagnostic(`M1.1 5-step chain: legacyCallLimits(2 tools) single-turn=${firstTurnActions2.length}/5 (${completionRate2 * 100}%), postMealRemaining=0, place=kitchen, extraWait=1800-3600s (2-3 cycles, body regrows 900->2700 high at +1800s); penguinCallLimits(5 tools) single-turn=${turnActions5.length}/5 (${completionRate5 * 100}%), postMealRemaining=3, place=study, activeActivity=read(pool), extraWait=0s, attempts=${cost5.calls} (no 6th narration round), microUSD=${cost5.microUSD}`);
});

test('UX06 · declining meals and staying in the kitchen creates no automatic consumption or movement', async t => {
  const f = await fixture(t, 3600);
  const inventory = f.stock();
  for (let slot = 0; slot < 3; slot++) {
    f.advance(1800);
    let seen;
    f.reply.push(input => { seen = data(input); return sdk.assistantText(''); });
    assert.equal(await f.pulse(), 'silent');
    assert.deepEqual(levels(seen.life.body), ['high', 'high', 'high']);
    assert.ok(seen.scene.items.some(i => i.name === '朝海的窗'));
    assert.ok(seen.scene.destinations.some(d => d.name === '海景露台'));
    assert.equal(f.one('SELECT place FROM world_actors').place, 'kitchen');
    assert.deepEqual(f.stock(), inventory);
  }
  assert.equal(f.one("SELECT count(*) n FROM stimuli WHERE contentRef='initiative'").n, 3);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n, 0);
});

test('UX06 · exhausted kitchen batches stay spent after reopen, vessel water stays separate', async t => {
  // Separate scarcity control. Only the two kitchen supply totals differ.
  const seed = structuredClone(world);
  seed.items = seed.items.filter(i => i.id !== 'apple');
  for (const item of seed.items) if (['rice', 'water'].includes(item.id)) item.portions = 1;
  const f = await fixture(t, 3600, { seed });
  assert.deepEqual(f.stock(), { food: 1, water: 1 });
  f.advance(1800);
  await meal(f, 3600, 2100, 3600);
  await f.restart();
  f.advance(1800);
  let seen;
  f.reply.push(i => { seen = data(i); return sdk.assistantText(''); });
  assert.equal(await f.pulse(), 'silent');
  assert.equal(seen.scene.items.some(i => ['蟹肉饭团', '饮水桶'].includes(i.name)), false);
  assert.deepEqual(levels(seen.life.body), ['high', 'high', 'high']);
  assert.deepEqual(f.stock(), { food: 0, water: 0 });
  assert.equal(f.one("SELECT count(*) n FROM entity_portions WHERE vesselId='jug'").n, 2);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n, 2);
  assert.equal(f.one('SELECT place FROM world_actors').place, 'kitchen');
});

test('UX05 · interrupted sleep across midnight recovers only the earned interval', async t => {
  const f = await fixture(t, 1800, { kitchen: false });
  f.advance(1300);
  assert.equal((await f.chat(() => tool('sleep', { duration: 1800 }))).status, 'accepted');
  f.advance(30);
  await f.pulse(false);
  await f.restart();
  f.advance(100);
  await f.pulse(false);
  // The town does not deliver a new chat turn to a sleeping actor. Exercise
  // the kernel's synthetic noise input between pulses on this fixture only.
  const { world_instance_id: worldInstanceId } = f.one('SELECT world_instance_id FROM ema_store');
  const store = openStore({ ...f.args, worldInstanceId });
  try {
    const { person, scopeOf } = runtime(store);
    const shared = { ...store, person, scopeOf, clock: () => f.one('SELECT tick FROM world_clock').tick };
    const body = material({ ...shared, publish: delivery(shared).publish });
    assert.equal(body.noise('study', 'midnight'), true);
    assert.equal(body.noise('study', 'midnight'), false);
  } finally { store.close(); }
  assert.deepEqual({ ...f.one('SELECT progress,reasonCode FROM mat_activities') }, { progress: 100, reasonCode: 'NOISE' });
  assert.deepEqual(f.body(), { at: 86430, hunger: 3230, thirst: 3230, fatigue: 2730 });
  await f.restart();
  f.advance(1800);
  await f.pulse(false);
  assert.equal(f.one('SELECT status FROM mat_activities').status, 'paused');
  assert.equal(f.body().fatigue, 2730);
});
