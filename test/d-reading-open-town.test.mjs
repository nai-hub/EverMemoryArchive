import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { lifeCatalogVersion } from '../src/tool-catalog.mjs';
import { setup, tool, settings, data, result, sdk } from './ab-fixture.mjs';

const pages = label => [`${label}第一页`, `${label}第二页`, `${label}第三页标记`];
const readingWorld = {
  places: [
    { id: 'study', name: '书房情境', neighbors: ['terrace'] },
    { id: 'terrace', name: '露台情境', neighbors: ['study', 'kitchen'] },
    { id: 'kitchen', name: '厨房情境', neighbors: ['terrace', 'bedroom'] },
    { id: 'bedroom', name: '单选情境', neighbors: ['kitchen', 'beach'] },
    { id: 'beach', name: '中断情境', neighbors: ['bedroom'] },
  ],
  items: [
    { id: 'same-study', placeId: 'study', name: '《同题短篇》', kind: 'book', pages: pages('书房') },
    { id: 'alt-study', placeId: 'study', name: '《书房备选》', kind: 'book', pages: pages('备选甲') },
    { id: 'same-terrace', placeId: 'terrace', name: '《同题短篇》', kind: 'book', pages: pages('露台') },
    { id: 'alt-terrace', placeId: 'terrace', name: '《露台备选》', kind: 'book', pages: pages('备选乙') },
    { id: 'same-kitchen', placeId: 'kitchen', name: '《同题短篇》', kind: 'book', pages: pages('厨房') },
    { id: 'alt-kitchen', placeId: 'kitchen', name: '《厨房备选》', kind: 'book', pages: pages('备选丙') },
    { id: 'single', placeId: 'bedroom', name: '《唯一读物》', kind: 'book', pages: pages('单选') },
    { id: 'forced', placeId: 'beach', name: '《中断读物》', kind: 'book', pages: pages('中断') },
    { id: 'alt-beach', placeId: 'beach', name: '《海岸备选》', kind: 'book', pages: pages('备选四') },
  ],
};

const continuityWorld = structuredClone(readingWorld);
continuityWorld.items.find(item => item.id === 'same-study').pages = [
  '书房第一页', '书房第二页', '书房第三页标记', '书房第四页未读', '书房第五页未读',
];

const persona = id => ({ id, name: id, address: '主人', profile: '合成阅读角色', training: '', avatar: '' });
const currentSession = (f, id) => f.one('SELECT session FROM town_people WHERE id=?', id).session;
const json = value => JSON.parse(JSON.stringify(value));

async function add(f, id) {
  await f.send('create', persona(id));
  await f.send('settings', settings(id, { budget: 20, leisure: 20, limit: 200 }));
  return currentSession(f, id);
}

async function chatTool(f, id, name, makeArgs, expected = 'committed') {
  await f.say(currentSession(f, id), `合成 ${name}`);
  f.reply.push(input => tool(name, makeArgs(data(input))));
  assert.equal(await f.pulse(), 'completed', name);
  const answer = result(f.requests.at(-1));
  assert.equal(answer.status, expected, JSON.stringify(answer));
  return answer;
}

async function idleRead(f, id, title) {
  f.wait(1801);
  f.db.prepare('UPDATE mat_bodies SET at=?,hunger=0,thirst=0,fatigue=0,revision=revision+1 WHERE personaId=?')
    .run(Math.floor(f.args.clock() / 1000), id);
  let observed;
  f.reply.push(input => {
    observed = data(input);
    assert.equal(observed.plan.status, 'plan');
    assert.equal(observed.life.body.hunger === 'high' || observed.life.body.thirst === 'high' ||
      observed.life.body.fatigue === 'high', false);
    const item = observed.scene.items.find(row => row.name === title);
    assert.ok(item, `${title} unavailable in ${observed.scene.place.name}`);
    return tool('read', { itemRef: item.itemRef, choice: 'voluntary' });
  });
  assert.equal(await f.pulse(), 'completed', 'idle read');
  assert.equal(result(f.requests.at(-1)).status, 'accepted');
  return observed;
}

async function idleReadThenCancel(f, id, title) {
  f.wait(1801);
  f.db.prepare('UPDATE mat_bodies SET at=?,hunger=0,thirst=0,fatigue=0,revision=revision+1 WHERE personaId=?')
    .run(Math.floor(f.args.clock() / 1000), id);
  f.reply.push(input => {
    const item = data(input).scene.items.find(row => row.name === title);
    return tool('read', { itemRef: item.itemRef, choice: 'voluntary' });
  });
  f.reply.push(input => {
    const started = result(input);
    assert.equal(started.status, 'accepted');
    return tool('controlActivity', { activityRef: started.activityRef, operation: 'cancel' });
  });
  assert.equal(await f.pulse(), 'completed', 'idle read/cancel');
  const cancelled = result({messages:f.outputs});
  assert.equal(cancelled.status, 'committed');
  assert.equal(cancelled.activity.reasonCode, 'REQUESTED');
  return cancelled;
}

async function finishThreePages(f, id, itemId) {
  f.wait(180);
  await f.pulse();
  const activity = f.one(`SELECT status,progress,total FROM mat_activities
    WHERE personaId=? ORDER BY rowid DESC LIMIT 1`, id);
  assert.deepEqual(json(activity), { status: 'completed', progress: 3, total: 3 });
  assert.equal(f.one('SELECT progress FROM mat_cursors WHERE personaId=? AND itemId=?', id, itemId).progress, 3);
}

async function pauseAtThirdPage(f, id, itemId) {
  f.wait(180);
  await f.pulse();
  const activity = f.one(`SELECT status,progress,total,reasonCode FROM mat_activities
    WHERE personaId=? ORDER BY rowid DESC LIMIT 1`, id);
  assert.deepEqual(json(activity), { status: 'paused', progress: 3, total: 5, reasonCode: 'GRANT_LIMIT' });
  assert.equal(f.one('SELECT progress FROM mat_cursors WHERE personaId=? AND itemId=?', id, itemId).progress, 3);
}

async function move(f, id, destination) {
  return chatTool(f, id, 'move', input => ({
    destinationRef: input.scene.destinations.find(row => row.name === destination).destinationRef,
  }));
}

async function recall(f, id, query, inspect) {
  await f.say(currentSession(f, id), `请回想 ${query}`);
  f.reply.push(input => {
    inspect?.(data(input));
    return tool('recall', { query });
  });
  assert.equal(await f.pulse(), 'completed');
  return result(f.requests.at(-1));
}

for (const stopped of [false,true]) test(`G15 openTown: sessionless page three survives day eight, stopped=${stopped}, with scoped recall`, async t => {
  const f = setup(t, { world: continuityWorld });
  const session = await add(f, 'reader');
  assert.ok(session);

  const initialAttempts = f.requests.length;
  await idleRead(f, 'reader', '《同题短篇》');
  await pauseAtThirdPage(f, 'reader', 'same-study');
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.progressed'").n, 2);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.paused'").n, 1);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n, 0);
  assert.equal(f.one('SELECT count(*) n FROM town_messages').n, 0, 'autonomous life must remain sessionless');

  if (stopped) await f.restart(7 * 86400);
  else for (let day=1;day<=7;day++) {
    f.wait(86400);
    await f.pulse(false);
  }
  assert.equal(f.requests.length,2);
  assert.equal(f.one("SELECT count(*) n FROM mat_effects WHERE json_extract(fact,'$.effect.page') IS NOT NULL").n,3);
  await f.send('session', { id: 'reader' });
  const continuous = await recall(f, 'reader', '第三页标记', input => {
    const projection = JSON.stringify(input.memories);
    assert.match(projection, /书房第三页标记/);
    assert.doesNotMatch(projection, /第四页|停机|补写/);
  });
  assert.equal(continuous.status, 'recalled');
  const factsBefore = f.one('SELECT count(*) n FROM facts').n;
  const attemptsBefore = f.one('SELECT count(*) n FROM gate_attempt').n;
  await f.restart();
  await f.restart();
  assert.equal(f.one('SELECT count(*) n FROM facts').n, factsBefore);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, attemptsBefore);
  assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n, 0);

  await f.send('session', { id: 'reader' });
  const remembered = await recall(f, 'reader', '第三页标记', input => {
    const projection = JSON.stringify(input.memories);
    assert.match(projection, /书房第三页标记/);
    assert.doesNotMatch(projection, /第四页|停机|补写/);
  });
  assert.deepEqual(json(remembered.memories), json(continuous.memories));
  assert.equal(remembered.memories.length, 1);
  assert.equal(remembered.memories[0].description.progress, 3);
  assert.equal((await recall(f, 'reader', '第四页')).status, 'unknown');

  await f.say('public', '公开问她第三页', 'reader');
  f.reply.push(input => {
    assert.doesNotMatch(JSON.stringify(data(input)), /第三页标记/);
    return tool('recall', { query: '第三页标记' });
  });
  assert.equal(await f.pulse(), 'completed');
  assert.equal(result(f.requests.at(-1)).status, 'unknown');

  await add(f, 'peer');
  const peerRecall = await recall(f, 'peer', '第三页标记', input => {
    assert.doesNotMatch(JSON.stringify(input.memories), /第三页标记/);
  });
  assert.equal(peerRecall.status, 'unknown');

  const store = openStore({ ...f.args, worldInstanceId: 'seaside-town-1' });
  try {
    const actors = runtime(store);
    const old = actors.person('reader');
    assert.ok(actors.rotate('reader', old.permissionVersion, {
      enabled: true,
      tools: JSON.parse(old.tools),
      catalogVersion: lifeCatalogVersion,
    }));
  } finally {
    store.close();
  }
  const afterRotation = await recall(f, 'reader', '第三页标记', input => {
    assert.doesNotMatch(JSON.stringify(input.memories), /第三页标记/);
  });
  assert.equal(afterRotation.status, 'unknown');
  assert.equal(f.requests.length - initialAttempts, 14, 'restart and day-eight reconciliation add no model attempts');
});

test('G17/G13 openTown: two voluntary contexts, active counterexample, limited branches and explicit habit stop', async t => {
  const f = setup(t, { world: readingWorld });
  await add(f, 'reader');

  await idleRead(f, 'reader', '《同题短篇》');
  await finishThreePages(f, 'reader', 'same-study');
  await move(f, 'reader', '露台情境');
  await idleRead(f, 'reader', '《同题短篇》');
  await finishThreePages(f, 'reader', 'same-terrace');

  await move(f, 'reader', '厨房情境');
  await idleReadThenCancel(f, 'reader', '《同题短篇》');

  await move(f, 'reader', '单选情境');
  await idleRead(f, 'reader', '《唯一读物》');
  await finishThreePages(f, 'reader', 'single');

  await move(f, 'reader', '中断情境');
  await idleRead(f, 'reader', '《中断读物》');
  await move(f, 'reader', '单选情境');
  const forced = await chatTool(f, 'reader', 'controlActivity', input => {
    assert.equal(input.life.activity.status, 'paused');
    assert.equal(input.life.activity.reasonCode, 'LEFT_PLACE');
    return {
      activityRef: input.life.activity.activityRef,
      operation: 'cancel',
    };
  });
  assert.equal(forced.activity.reasonCode, 'REQUESTED');

  const choices = f.db.prepare(`SELECT json_extract(projection,'$.description.topic') topic,
    json_extract(projection,'$.description.context') context,
    json_extract(projection,'$.description.choice') choice,
    json_extract(projection,'$.description.status') status,
    json_extract(projection,'$.description.conditions.alternatives') alternatives,
    json_extract(projection,'$.description.reasonCode') reasonCode
    FROM cognition_history WHERE source='activity.ended' AND topic IS NOT NULL ORDER BY version`).all().map(json);
  choices.sort((a, b) => `${a.topic}/${a.context}`.localeCompare(`${b.topic}/${b.context}`));
  const expectedChoices = [
    { topic: '《同题短篇》', context: '书房情境', choice: 'support', status: 'completed', alternatives: 1, reasonCode: null },
    { topic: '《同题短篇》', context: '露台情境', choice: 'support', status: 'completed', alternatives: 1, reasonCode: null },
    { topic: '《同题短篇》', context: '厨房情境', choice: 'counter', status: 'cancelled', alternatives: 1, reasonCode: 'REQUESTED' },
    { topic: '《唯一读物》', context: '单选情境', choice: 'limited', status: 'completed', alternatives: 0, reasonCode: null },
    { topic: '《中断读物》', context: '中断情境', choice: 'limited', status: 'cancelled', alternatives: 1, reasonCode: 'REQUESTED' },
  ];
  expectedChoices.sort((a, b) => `${a.topic}/${a.context}`.localeCompare(`${b.topic}/${b.context}`));
  assert.deepEqual(choices, expectedChoices);

  await f.send('session', { id: 'reader' });
  let habitRef;
  await f.say(currentSession(f, 'reader'), '这个阅读习惯先停下');
  f.reply.push(input => {
    const plan = data(input).plan;
    assert.ok(Array.isArray(plan.habits), 'G13 plan.habits is not wired to the formal model context');
    const habit = plan.habits.find(row => row.topic === '《同题短篇》');
    assert.ok(habit, JSON.stringify(plan.habits));
    assert.equal(habit.state, 'candidate');
    assert.equal(habit.automatic, false);
    assert.deepEqual(new Set(habit.applicability.contexts), new Set(['书房情境', '露台情境']));
    assert.deepEqual(habit.evidence.counter.map(row => row.context), ['厨房情境']);
    habitRef = habit.habitRef;
    return tool('rememberIntent', { operation: 'stopHabit', habitRef });
  });
  assert.equal(await f.pulse(), 'completed');
  assert.equal(result(f.requests.at(-1)).status, 'committed');
  assert.ok(habitRef);
  const saved=f.one('SELECT state,habitKey FROM life_habit_controls');
  assert.equal(saved.state,'stopped');assert.notEqual(saved.habitKey,habitRef);

  await f.say(currentSession(f, 'reader'), '再看一次当前习惯');
  f.reply.push(input => {
    const habit = data(input).plan.habits.find(row => row.topic === '《同题短篇》');
    assert.notEqual(habit.habitRef,habitRef);
    assert.equal(habit.state, 'stopped');
    assert.equal(habit.automatic, false);
    return sdk.assistantText('知道了。');
  });
  assert.equal(await f.pulse(), 'completed');
  assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n, 0);
  assert.equal(f.requests.length, 26, '11 ordinary tool rounds, one two-tool idle turn with remaining tool capacity and one text turn');
});

for (const count of [63, 64])
    test(`G15 day 8 after ${count} personal observations`, async (t) => {
        const f = setup(t, { world: continuityWorld });
        await add(f, 'reader');
        await idleRead(f, 'reader', '《同题短篇》');
        await pauseAtThirdPage(f, 'reader', 'same-study');
        for (let i = 0; i < count; i++) {
            f.wait(7200);
            f.reply.push(() => tool('observe', {}));
            assert.equal(await f.pulse(), 'completed');
        }
        f.wait(7 * 86400 - count * 7200);
        await f.restart();
        await f.send('session', { id: 'reader' });
        const r = await recall(f, 'reader', '第三页标记');
        const later = f.one(`SELECT count(*) n FROM cognition_history WHERE session='' AND json_extract(projection,'$.category') IN ('activity','action','direct') AND version>(SELECT max(version) FROM cognition_history WHERE source='activity.paused')`).n;
        const matches = f.one(`SELECT count(*) n FROM cognition_history WHERE session='' AND json_extract(projection,'$.description.text') LIKE '%第三页标记%'`).n;
        const page = f.one('SELECT progress FROM mat_cursors').progress;
        assert.equal(later, count);
        assert.equal(matches, 1);
        assert.equal(page, 3);
        assert.equal(r.status, 'recalled');
    });
