import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { sessionKey } from '../src/runtime.mjs';
import { penguinPolicy } from '../src/gate.mjs';
import { townGrowth, validNote, notebook } from '../src/town-growth.mjs';
import { sceneTownTools, sceneCatalogVersion } from '../src/tool-catalog.mjs';

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
const tool = (name, args, toolCallId = randomUUID()) => sdk.toolCall({ name, arguments: JSON.stringify(args), toolCallId });
const snapOf = req => JSON.parse(req.systemPrompt.split('\n').at(-1));
const toolOut = req => JSON.parse(req.messages.at(-1).payload.output);
const toolOuts = req => req.messages.filter(m => m.payload.type === 'tool_call_output').map(m => JSON.parse(m.payload.output));

const routeFor = (room, bindingVersion = 1) => ({
  channelPluginId: 'ema-town',
  accountRef: 'local',
  ownerId: 'owner',
  scope: room === 'public' ? 'public' : 'private',
  senderRef: 'owner',
  externalConversationRef: room,
  audienceRef: room === 'public' ? 'members' : 'owner',
  bindingVersion,
});

function r11Fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r11-memory-'));
  const file = join(dir, 'r11.sqlite');
  let ms = Date.UTC(2026, 11, 20);
  const store = openStore({ file, projectId: 'r11-proj', worldInstanceId: 'r11-world', clock: () => ms++ });
  const { db, now } = store;

  db.exec(`
    CREATE TABLE IF NOT EXISTS town_people(id TEXT PRIMARY KEY, name TEXT, address TEXT, trainingSource TEXT, session TEXT, at INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS town_sessions(id TEXT PRIMARY KEY, persona TEXT, at INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS town_messages(seq INTEGER PRIMARY KEY, room TEXT, at INTEGER, sender TEXT, text TEXT, mention TEXT, receipt TEXT, replyTo INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS town_moments(seq INTEGER PRIMARY KEY, at INTEGER, sender TEXT, content TEXT, receipt TEXT, audience TEXT) STRICT;
    CREATE TABLE IF NOT EXISTS town_tools(turnId TEXT, callId TEXT, receipt TEXT UNIQUE NOT NULL, result TEXT NOT NULL, PRIMARY KEY(turnId, callId)) STRICT;
    CREATE TABLE IF NOT EXISTS town_inputs(seq INTEGER, persona TEXT, generation INTEGER, permissionVersion INTEGER, runtimeGeneration INTEGER, deadline INTEGER, turnId TEXT UNIQUE, seenAt INTEGER, status TEXT, PRIMARY KEY(seq, persona)) STRICT;
  `);

  let growth;
  const requests = [];
  const actions = [];
  const pubSession = sessionKey(routeFor('public', 1));
  const conversation = {
    supports: name => name === 'notebook',
    valid: (name, args) => name === 'notebook' && validNote(args),
    definitions: () => [notebook],
    execute: (c, call) => {
      const receipt = randomUUID();
      const visible = growth.execute({ ...c, allowAllNotebook: true }, call, receipt);
      db.prepare('INSERT INTO town_tools VALUES(?,?,?,?)').run(c.turnId, call.callId, receipt, JSON.stringify(visible));
      return { receiptId: receipt, visible };
    },
    lookup: (c, callId) => {
      const row = db.prepare('SELECT result FROM town_tools WHERE turnId=? AND callId=?').get(c.turnId, callId);
      return row ? JSON.parse(row.result) : null;
    },
    privateLetter: c => Boolean(c.sessionId && c.sessionId !== pubSession),
    freezeAction: () => {},
  };

  const core = openCore({
    store,
    projectId: 'r11-proj',
    worldInstanceId: 'r11-world',
    policy: penguinPolicy,
    personalInChat: true,
    conversation,
    notesLookup: (...args) => growth.searchNotes(...args),
    chatInbox: c => [{
      room: c.sessionId ? 'active' : 'public',
      title: '聊天软件',
      unreadCount: 1,
      hasPendingMention: false,
      inFocusWindow: true,
      recentMessages: [],
    }],
  });

  growth = townGrowth({
    db,
    now,
    active: () => true,
    changed: () => {},
    onNoteSaved: (c, note) => {
      core.cognition.extract({
        personaId: c.personaId,
        speaker: 'owner',
        text: `${note.title} ${note.text}`,
        sourceEventId: note.noteRef,
        sourceSessionId: c.sessionId ?? null,
        at: now(),
      });
    },
  });

  t.after(() => {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  });

  for (const id of ['atori', 'peer']) {
    core.register({ personaId: id, profile: `${id}-基线人格`, tools: [...sceneTownTools], catalogVersion: sceneCatalogVersion });
    db.prepare('INSERT INTO town_people VALUES(?,?,?,?,?,?)').run(id, id === 'atori' ? '亚托莉' : '同伴', '主人', '', `${id}-priv-1`, 1);
  }
  core.seed({
    places: [
      { id: 'plaza', name: '海边广场', neighbors: ['kitchen'] },
      { id: 'kitchen', name: '小厨房', neighbors: ['plaza'] },
    ],
    actors: [{ personaId: 'atori', placeId: 'plaza' }, { personaId: 'peer', placeId: 'plaza' }],
    items: [],
  });

  async function runTurn(personaId, { room = null, text = '空闲', scope = null, isChatV4 = true } = {}) {
    const route = room ? routeFor(room, 1) : null;
    const wakeId = core.signal({
      personaId,
      sourceId: `src-${randomUUID()}`,
      contentRef: room ? `letter:${randomUUID()}` : 'initiative',
      deadline: ms + 60000,
      ...(route && { route }),
    });
    const ack = core.consume(wakeId);
    assert.equal(ack.outcome, 'queued');
    core.confirm(ack);

    return core.run(personaId, {
      sdk,
      expectedTurn: ack.turnId,
      resolve: () => ({
        text,
        scope: scope ?? (room === 'public' ? 'public' : room ? 'private' : undefined),
        background: !room,
        thinking: 'low',
        prior: [],
        identity: { displayName: personaId === 'atori' ? '亚托莉' : '同伴' },
        isChatV4,
      }),
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        const req = JSON.parse(wire);
        requests.push(req);
        const rec = actions.length ? await actions.shift()(req) : sdk.assistantText(room ? '好的' : '');
        return { value: Array.isArray(rec) ? rec : [rec], inputUnits: 200, outputUnits: 50 };
      },
    });
  }

  return { db, store, now, core, growth, requests, actions, runTurn };
}

test('R11-01 & R11-02: 私聊约定"以后叫你莉莉" -> 新建私聊会话记住 + 公开聊天室认出"莉莉"', async t => {
  const f = r11Fixture(t);

  f.core.cognition.rememberChat({
    personaId: 'atori',
    permissionVersion: 1,
    room: 'priv-session-A',
    sessionId: sessionKey(routeFor('priv-session-A', 1)),
    bindingVersion: 1,
    seq: 1,
    speaker: '主人',
    text: '以后称呼你为莉莉，记住哦',
    selfSpoken: false,
    occurredAt: 100,
  });

  // R11-01: 开启全新私聊会话 B，直接喊"莉莉"
  f.actions.push(() => tool('recall', { query: '莉莉' }));
  const resB = await f.runTurn('atori', { room: 'priv-session-B', text: '莉莉，今天在干嘛呀？' });
  assert.equal(resB.outcome, 'completed');

  const snapB = snapOf(f.requests[0]);
  assert.ok(snapB.memoryCues.selfCognitions.some(c => c.kind === 'self_alias' && c.value === '莉莉'));
  assert.doesNotMatch(f.requests[0].systemPrompt, /sourceSessionId/);
  const recallB = toolOut(f.requests[1]);
  assert.equal(recallB.status, 'recalled');
  assert.ok(recallB.memories.some(m => m.source === 'persona_cognitions' && m.value === '莉莉'));

  // R11-02: 转到公开聊天室，只发"莉莉今天天气不错"
  f.core.cognition.rememberChat({
    personaId: 'atori',
    permissionVersion: 1,
    room: 'public',
    seq: 10,
    speaker: '主人',
    text: '莉莉今天天气不错',
    selfSpoken: false,
    occurredAt: 200,
  });

  f.actions.push(() => tool('recall', { query: '莉莉' }));
  const resPub = await f.runTurn('atori', { room: 'public', text: '莉莉今天天气不错', scope: 'public' });
  assert.equal(resPub.outcome, 'completed');

  const snapPub = snapOf(f.requests[2]);
  assert.ok(snapPub.memoryCues.selfCognitions.some(c => c.kind === 'self_alias' && c.value === '莉莉'));
  const recallPub = toolOut(f.requests[3]);
  assert.equal(recallPub.status, 'recalled');
  assert.ok(recallPub.memories.some(m => m.source === 'persona_cognitions' && m.value === '莉莉'));
});

test('R11-03: 私聊"草莓蛋糕"原文与私密笔记在公开聊天室上下文、recall 与旁人视角中零泄露', async t => {
  const f = r11Fixture(t);

  f.core.cognition.rememberChat({
    personaId: 'atori',
    permissionVersion: 1,
    room: 'priv-secret-A',
    sessionId: sessionKey(routeFor('priv-secret-A', 1)),
    bindingVersion: 1,
    seq: 1,
    speaker: '主人',
    text: '我今天偷偷藏了草莓蛋糕，以后叫你莉莉',
    selfSpoken: false,
    occurredAt: 100,
  });

  // 通过原生 notebook 工具写入一条 audience='self' 的私密笔记包含"草莓蛋糕"
  f.actions.push(() => tool('notebook', { operation: 'create', kind: 'memos', audience: 'self', title: '蛋糕秘藏', text: '主人偷偷藏了草莓蛋糕' }));
  await f.runTurn('atori', { room: 'priv-secret-A', text: '记下来' });
  assert.equal(toolOut(f.requests.at(-1)).status, 'saved');

  // 1) 公开聊天室上下文、memoryCues 与 recall 中均零泄露草莓蛋糕
  f.actions.push(() => tool('recall', { query: '草莓蛋糕' }));
  await f.runTurn('atori', { room: 'public', text: '莉莉，有人提到蛋糕吗？', scope: 'public' });

  const pubReq0 = f.requests.at(-2);
  const pubRecallOut = toolOut(f.requests.at(-1));
  assert.doesNotMatch(pubReq0.systemPrompt, /草莓蛋糕|偷偷藏了|sourceSessionId/);
  assert.ok(snapOf(pubReq0).memoryCues.selfCognitions.some(c => c.value === '莉莉'));
  assert.equal(pubRecallOut.status, 'unknown');
  assert.deepEqual(pubRecallOut.memories, []);

  // 2) 旁人（peer）视角在公开场中均零泄露
  f.actions.push(() => [tool('recall', { query: '莉莉' }), tool('recall', { query: '草莓蛋糕' })]);
  await f.runTurn('peer', { room: 'public', text: '大家聊聊', scope: 'public' });
  const peerReq0 = f.requests.at(-2);
  assert.doesNotMatch(peerReq0.systemPrompt, /草莓蛋糕|莉莉/);
  const peerOuts = toolOuts(f.requests.at(-1));
  assert.equal(peerOuts[0].status, 'unknown');
  assert.equal(peerOuts[1].status, 'unknown');

  // 3) 回到原私聊 A 可正常召回草莓蛋糕原文与私密笔记
  f.actions.push(() => tool('recall', { query: '草莓蛋糕' }));
  await f.runTurn('atori', { room: 'priv-secret-A', text: '记得吗' });
  const privRecallOut = toolOut(f.requests.at(-1));
  assert.equal(privRecallOut.status, 'recalled');
  assert.ok(privRecallOut.memories.some(m => m.source === 'message.received' && m.shareable === false));
  assert.ok(privRecallOut.memories.some(m => m.source === 'town_notes' && m.shareable === false));
});

test('R11-04: 全场景 recall 与 notebook（公开聊天室、独处生活、私聊）合法开放且受作用域保护', async t => {
  const f = r11Fixture(t);

  // 独处生活轮次：写入 owner 可分享笔记 + self 私密笔记，并调用 recall
  f.actions.push(
    () => [
      tool('notebook', { operation: 'create', kind: 'plans', audience: 'owner', title: '灯塔约定', text: '明天一起看海鸥', progress: 'todo' }),
      tool('notebook', { operation: 'create', kind: 'diary', audience: 'self', title: '小秘密', text: '其实有点害羞' }),
    ],
    () => tool('recall', { query: '灯塔' }),
  );
  const soloRes = await f.runTurn('atori', { room: null, text: '独处时间' });
  assert.equal(soloRes.outcome, 'silent');
  const soloNbOuts = toolOuts(f.requests[1]);
  assert.equal(soloNbOuts[0].status, 'saved');
  assert.equal(soloNbOuts[1].status, 'saved');
  const soloRecallOut = toolOut(f.requests[2]);
  assert.equal(soloRecallOut.status, 'recalled');
  assert.ok(soloRecallOut.memories.some(m => m.source === 'town_notes' && m.shareable === true));

  // 公开聊天室：合法开放 notebook 与 recall，且 recall 绝不泄露 self 笔记
  f.actions.push(
    () => [
      tool('notebook', { operation: 'create', kind: 'memos', audience: 'owner', title: '群聊记事', text: '大家约好去海边广场' }),
      tool('recall', { query: '灯塔' }),
      tool('recall', { query: '害羞' }),
    ],
  );
  const pubRes = await f.runTurn('atori', { room: 'public', text: '聊聊灯塔', scope: 'public' });
  assert.equal(pubRes.outcome, 'completed');
  const pubOuts = toolOuts(f.requests.at(-1));
  assert.equal(pubOuts[0].status, 'saved');
  assert.equal(pubOuts[1].status, 'recalled');
  assert.ok(pubOuts[1].memories.some(m => m.source === 'town_notes' && m.title === '灯塔约定'));
  assert.equal(pubOuts[2].status, 'unknown');
  assert.deepEqual(pubOuts[2].memories, []);
});

test('R11-05 (P2-2): 公开聊天室 rememberChat 仅在目标受众匹配或显式 extract 时提取别名，extract:false 仅幂等写历史', async t => {
  const f = r11Fixture(t);

  // 1) 公开聊天室中对他人 @bob 的 "以后叫你大壮" 进行 rememberChat，绝不为 atori 错误提取 self_alias = "大壮"
  const otherMentionRes = f.core.cognition.rememberChat({
    personaId: 'atori',
    permissionVersion: 1,
    room: 'public',
    seq: 11,
    speaker: '主人',
    mention: 'bob',
    text: '以后叫你大壮',
    selfSpoken: false,
    occurredAt: 210,
  });
  assert.equal(otherMentionRes.status, 'remembered');
  assert.deepEqual(otherMentionRes.extracted, []);
  assert.equal(
    f.core.cognition.list({ personaId: 'atori', permissionVersion: 1 }).some(c => c.kind === 'self_alias' && c.value === '大壮'),
    false,
  );

  // 2) extract === false 时仅幂等写入 cognition_history，不调用 extractAndRecord
  const noExtract1 = f.core.cognition.rememberChat({
    personaId: 'atori',
    permissionVersion: 1,
    room: 'priv-no-extract',
    sessionId: sessionKey(routeFor('priv-no-extract', 1)),
    bindingVersion: 1,
    seq: 1,
    speaker: '主人',
    text: '以后叫你二狗',
    selfSpoken: false,
    occurredAt: 215,
    extract: false,
  });
  assert.equal(noExtract1.status, 'remembered');
  assert.deepEqual(noExtract1.extracted, []);
  const noExtract2 = f.core.cognition.rememberChat({
    personaId: 'atori',
    permissionVersion: 1,
    room: 'priv-no-extract',
    sessionId: sessionKey(routeFor('priv-no-extract', 1)),
    bindingVersion: 1,
    seq: 1,
    speaker: '主人',
    text: '以后叫你二狗',
    selfSpoken: false,
    occurredAt: 215,
    extract: false,
  });
  assert.equal(noExtract2.status, 'deduplicated');
  assert.deepEqual(noExtract2.extracted, []);
  assert.equal(
    f.core.cognition.list({ personaId: 'atori', permissionVersion: 1 }).some(c => c.kind === 'self_alias' && c.value === '二狗'),
    false,
  );

  // 3) kind: "read" + entries 路径在公开聊天室按目标受众与 entry.extract 控制别名提取
  const batchRes = f.core.cognition.rememberChat({
    kind: 'read',
    personaId: 'atori',
    permissionVersion: 1,
    room: 'public',
    entries: [
      { seq: 20, sender: null, mention: 'bob', text: '以后叫你大壮', at: 220 },
      { seq: 21, sender: 'peer', mention: 'atori', text: '以后叫你阿猫', at: 221 },
      { seq: 22, sender: null, mention: null, text: '以后叫你阿狗', at: 222 },
      { seq: 23, sender: null, mention: 'atori', text: '以后叫你小星', extract: false, at: 223 },
      { seq: 24, sender: null, mention: 'atori', text: '以后叫你莉莉', at: 224 },
      { seq: 25, sender: null, mention: null, text: '以后叫你小米', extract: true, at: 225 },
    ],
  });
  assert.equal(batchRes.status, 'remembered');
  assert.equal(batchRes.count, 6);

  const aliases = f.core.cognition.list({ personaId: 'atori', permissionVersion: 1 })
    .filter(c => c.kind === 'self_alias')
    .map(c => c.value);
  assert.deepEqual(aliases, ['小米']);
  const allAliasRows = f.db.prepare(`SELECT value, status, supersedesId FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' ORDER BY rowid ASC`).all();
  assert.deepEqual(allAliasRows.map(r => [r.value, r.status]), [['莉莉', 'superseded'], ['小米', 'active']]);

  // 公开轮次 memoryCues 与 recall 均不包含 persona_cognitions("大壮")，但保留公开聊天原文历史
  f.actions.push(() => tool('recall', { query: '大壮' }));
  const resPub = await f.runTurn('atori', { room: 'public', text: '大家在聊什么', scope: 'public' });
  assert.equal(resPub.outcome, 'completed');
  assert.equal(snapOf(f.requests[0]).memoryCues.selfCognitions.some(c => c.value === '大壮'), false);
  const recallOut = toolOut(f.requests[1]);
  assert.equal(recallOut.status, 'recalled');
  assert.ok(recallOut.memories.some(m => m.source === 'message.received' && m.description?.text === '以后叫你大壮'));
  assert.equal(recallOut.memories.some(m => m.source === 'persona_cognitions'), false);
});

test('R11-13: 1,000+ 连续经历突破 512 窗口毫秒级召回第 10 条旧事、遗忘降权且提取强化 recallCount 递增', async t => {
  const f = r11Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-1000', 1));

  // 通过 core.cognition.rememberChat 在单个事务中批量写入 1,030 条连续经历（第 10 条为关键旧事）
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 1; i <= 9; i++) {
      core.cognition.rememberChat({
        personaId: 'atori', permissionVersion: 1, room: 'priv-1000',
        sessionId: privKey, bindingVersion: 1,
        seq: i, speaker: '主人', text: `第${i}次散步经过走廊`, selfSpoken: false, occurredAt: i, extract: false,
      });
    }
    core.cognition.rememberChat({
      personaId: 'atori', permissionVersion: 1, room: 'priv-1000',
      sessionId: privKey, bindingVersion: 1,
      seq: 10, speaker: '主人', text: '旧事约定：一起在灯塔下埋了蓝色玻璃珠', selfSpoken: false, occurredAt: 10,
    });
    for (let i = 11; i <= 1030; i++) {
      core.cognition.rememberChat({
        personaId: 'atori', permissionVersion: 1, room: 'priv-1000',
        sessionId: privKey, bindingVersion: 1,
        seq: i, speaker: '主人', text: i % 2 === 0 ? '喝了一口清水' : '在走廊来回走动', selfSpoken: false, occurredAt: i,
        extract: false,
      });
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  // 在原生轮次中以 '玻璃珠' 触发 emerge 与 recall
  f.actions.push(() => tool('recall', { query: '玻璃珠' }));
  const t0 = performance.now();
  const res = await f.runTurn('atori', { room: 'priv-1000', text: '还记得灯塔和玻璃珠吗？喝口清水吧' });
  const elapsedMs = performance.now() - t0;
  assert.equal(res.outcome, 'completed');
  assert.ok(elapsedMs < 2000, `expected fast turn with 1000+ history, got ${elapsedMs}ms`);

  const snap = snapOf(f.requests[0]);
  assert.ok(snap.memoryCues.relevantMemories.some(m => m.description?.text?.includes('蓝色玻璃珠')));
  const recallOut = toolOut(f.requests[1]);
  assert.equal(recallOut.status, 'recalled');
  assert.ok(recallOut.memories.some(m => m.description?.text?.includes('蓝色玻璃珠')));

  const meta = db.prepare(`SELECT m.recallCount, m.reachability FROM cognition_memory_meta m
    JOIN cognition_history h USING(worldInstanceId,personaId,eventId)
    WHERE h.personaId='atori' AND json_extract(h.projection,'$.description.text') LIKE '%蓝色玻璃珠%'`).get();
  assert.ok(meta.recallCount >= 2, `expected recallCount >= 2 after emerge+recall, got ${meta.recallCount}`);
  assert.equal(meta.reachability, 'vivid');
});

test('R11-14: 1-hop memory_associations 同场事件顺藤摸瓜 + 私聊关联边绝不跨越到公开聊天室', async t => {
  const f = r11Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-assoc-A', 1));

  // 在同一私聊作用域与同时窗内发生事件 A(含词 "风筝") 与事件 B(含词 "贝壳" 无 "风筝")
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-assoc-A', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '海边广场放起了风筝', selfSpoken: false, occurredAt: 500,
  });
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-assoc-A', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '顺手捡了一枚发光贝壳', selfSpoken: false, occurredAt: 560,
  });
  // 在公开聊天室发生同时窗事件 C
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public',
    seq: 100, speaker: '路人', text: '海边广场放起了风筝真好看', selfSpoken: false, occurredAt: 520,
  });

  // 确认 memory_associations 中没有任何私聊 <-> 公开跨作用域边
  const crossEdges = db.prepare(`SELECT count(*) n FROM memory_associations a
    JOIN cognition_history h1 ON h1.worldInstanceId=a.worldInstanceId AND h1.personaId=a.personaId AND h1.eventId=a.fromEventId
    JOIN cognition_history h2 ON h2.worldInstanceId=a.worldInstanceId AND h2.personaId=a.personaId AND h2.eventId=a.toEventId
    WHERE h1.session != h2.session`).get().n;
  assert.equal(crossEdges, 0);

  // 1) 在原私聊以 "风筝" 触发 emerge 与 recall -> 顺藤摸瓜带出 "发光贝壳"
  f.actions.push(() => tool('recall', { query: '风筝' }));
  await f.runTurn('atori', { room: 'priv-assoc-A', text: '提起风筝就想到什么' });
  const privSnap = snapOf(f.requests[0]);
  assert.ok(privSnap.memoryCues.relevantMemories.some(m => m.description?.text?.includes('发光贝壳')));
  const privRecall = toolOut(f.requests[1]);
  assert.equal(privRecall.status, 'recalled');
  assert.ok(privRecall.associatedMemories?.some(m => m.description?.text?.includes('发光贝壳')));

  // 2) 在公开聊天室以 "风筝" 触发 emerge 与 recall -> 绝不带出私聊 "发光贝壳"
  f.actions.push(() => tool('recall', { query: '风筝' }));
  await f.runTurn('atori', { room: 'public', text: '风筝真好看', scope: 'public' });
  const pubSnap = snapOf(f.requests[2]);
  assert.doesNotMatch(JSON.stringify(pubSnap), /发光贝壳/);
  const pubRecall = toolOut(f.requests[3]);
  assert.doesNotMatch(JSON.stringify(pubRecall), /发光贝壳/);
});

test('R11-15 & R11-16: 真实入睡语义整理支持同义词跨会话召回且公开零泄露 + 无模型退化与 FTS 重建', async t => {
  const f = r11Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-dessert', 1));

  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-dessert', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '今天在私聊偷偷准备了草莓甜点', selfSpoken: false, occurredAt: 100,
  });

  // 角色进入真实 sleep 并推进过 PREPARE -> stage='asleep'
  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '困了去睡觉' });
  // 非睡眠/preparing 期间不触发整理
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => ({ value: [], inputUnits: 1, outputUnits: 1 }) }), null);

  core.advance(50); // past PREPARE (30s) -> stage='asleep'
  let consolidateCalls = 0;
  const consRes = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      consolidateCalls++;
      const req = JSON.parse(wire);
      assert.deepEqual(req.tools, []);
      return {
        value: [sdk.assistantText(JSON.stringify({ summary: '主人在私聊里提到偷偷准备了草莓甜点', tags: ['蛋糕', '点心', '甜食'] }))],
        inputUnits: 120,
        outputUnits: 40,
      };
    },
  });
  assert.equal(consRes.status, 'completed');
  assert.equal(consolidateCalls, 1);

  // 同一次睡眠至多触发 1 次
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { consolidateCalls++; return { value: [], inputUnits: 1, outputUnits: 1 }; } }), null);
  assert.equal(consolidateCalls, 1);

  // 醒来后用户用近义词 "蛋糕" / "点心" 在原私聊中询问 -> emerge 与 recall 均命中语义摘要
  core.advance(200);
  f.actions.push(() => tool('recall', { query: '蛋糕' }));
  await f.runTurn('atori', { room: 'priv-dessert', text: '想吃点心或蛋糕了' });
  const wakeSnap = snapOf(f.requests.at(-2));
  assert.ok(wakeSnap.memoryCues.relevantMemories.some(m => m.source === 'cognition_summaries' && m.description?.tags?.includes('蛋糕')));
  const wakeRecall = toolOut(f.requests.at(-1));
  assert.equal(wakeRecall.status, 'recalled');
  assert.ok(wakeRecall.memories.some(m => m.source === 'cognition_summaries' && m.description?.tags?.includes('点心')));

  // 公开聊天室查 "蛋糕" / "点心" / "草莓甜点" -> 零泄露
  f.actions.push(() => [tool('recall', { query: '蛋糕' }), tool('recall', { query: '点心' })]);
  await f.runTurn('atori', { room: 'public', text: '大家想吃蛋糕还是点心', scope: 'public' });
  const pubSnap = snapOf(f.requests.at(-2));
  assert.doesNotMatch(JSON.stringify(pubSnap), /草莓甜点|偷偷准备/);
  const pubRecalls = toolOuts(f.requests.at(-1));
  assert.equal(pubRecalls[0].status, 'unknown');
  assert.equal(pubRecalls[1].status, 'unknown');

  // R11-16: 删除派生 cognition_fts 后调用 rebuildIndex 幂等恢复全量检索（含摘要同义词标签与历史流水）
  db.exec('DROP TABLE cognition_fts');
  const rec = core.cognition.rebuildIndex();
  assert.ok(rec.indexedHistory >= 1);
  assert.ok(rec.indexedSummaries >= 1);
  assert.deepEqual(core.cognition.rebuildIndex(), { indexedHistory: 0, indexedSummaries: 0, metaAdded: 0, associationsAdded: 0 });

  f.actions.push(() => tool('recall', { query: '点心' }));
  await f.runTurn('atori', { room: 'priv-dessert', text: '再来确认下点心' });
  assert.equal(toolOut(f.requests.at(-1)).status, 'recalled');
});

test('M4 hotfix: 口语问句尾缀（如“莉莉好不好”）准确提取称呼“莉莉”，且旧库“莉莉好不好”重启幂等修正', async t => {
  const f = r11Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-alias-fix', 1));

  // 1) 新消息带“好不好/行不行/可以吗/好吗”尾缀不会污染称呼
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-alias-fix',
    sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '亚托莉，我以后就叫你莉莉好不好，莉莉这个名字很好听', selfSpoken: false, occurredAt: 100,
  });
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-alias-fix',
    sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '以后叫我舟舟行不行', selfSpoken: false, occurredAt: 101,
  });
  const active = core.cognition.list({ personaId: 'atori' });
  assert.ok(active.some(c => c.kind === 'self_alias' && c.value === '莉莉'));
  assert.equal(active.some(c => c.value === '莉莉好不好'), false);
  assert.ok(active.some(c => c.kind === 'owner_alias' && c.value === '舟舟'));

  // 2) 模拟线上存量“莉莉好不好”记录，重开 openCore 自动幂等修正为“主人给我取了昵称“莉莉”，我很喜欢这个名字”
  db.prepare(`UPDATE persona_cognitions SET value='莉莉好不好' WHERE personaId='atori' AND kind='self_alias'`).run();
  const reopened = openCore({ store: f.store, projectId: 'r11-proj', worldInstanceId: 'r11-world', policy: penguinPolicy });
  const fixed = reopened.cognition.list({ personaId: 'atori' }).find(c => c.kind === 'self_alias');
  assert.equal(fixed.value, '主人给我取了昵称“莉莉”，我很喜欢这个名字');
});
