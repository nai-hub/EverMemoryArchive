import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { cognition, COGNITION_KINDS, COGNITION_STATUSES } from '../src/cognition.mjs';
import { runtime, sessionKey } from '../src/runtime.mjs';
import { penguinPolicy, penguinCallLimits } from '../src/gate.mjs';
import {
  bionicCatalogVersion,
  bionicTownTools,
  chatCatalogVersion,
} from '../src/tool-catalog.mjs';
import { previewMemoryUpgrade } from '../src/town-upgrade.mjs';
import { setup as townSetup, tool as townTool, data as townData, result as townResult, sdk as townSdk } from './ab-fixture.mjs';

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

function r12Fixture(t, { catalogVersion = bionicCatalogVersion, tools = [...bionicTownTools] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r12-memory-'));
  const file = join(dir, 'r12.sqlite');
  let ms = Date.UTC(2026, 11, 20);
  const store = openStore({ file, projectId: 'r12-proj', worldInstanceId: 'r12-world', clock: () => ms++ });
  const { db, now } = store;
  const pubSession = sessionKey(routeFor('public', 1));
  let changedCount = 0;

  const core = openCore({
    store,
    projectId: 'r12-proj',
    worldInstanceId: 'r12-world',
    policy: penguinPolicy,
    personalInChat: true,
    onCognitionChanged: () => { changedCount++; },
    conversation: {
      supports: () => false,
      valid: () => false,
      definitions: () => [],
      execute: () => ({ receiptId: null, visible: { status: 'rejected', reasonCode: 'NOT_AVAILABLE' } }),
      lookup: () => null,
      privateLetter: c => Boolean(c.sessionId && c.sessionId !== pubSession),
      freezeAction: () => {},
    },
  });

  t.after(() => {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  });

  for (const id of ['atori', 'peer']) {
    core.register({ personaId: id, profile: `${id}-灵魂基线`, tools, catalogVersion });
  }
  core.seed({
    places: [
      { id: 'plaza', name: '海边广场', neighbors: ['lighthouse'] },
      { id: 'lighthouse', name: '灯塔', neighbors: ['plaza'] },
    ],
    actors: [{ personaId: 'atori', placeId: 'plaza' }, { personaId: 'peer', placeId: 'plaza' }],
    items: [],
  });

  const requests = [];
  const actions = [];
  const outputs = [];
  const observedSDK = {
    ...sdk,
    toolCallOutput(a) {
      const ev = sdk.toolCallOutput(a);
      outputs.push(JSON.parse(a.output));
      return ev;
    },
  };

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
      sdk: observedSDK,
      expectedTurn: ack.turnId,
      resolve: () => ({
        text,
        scope: scope ?? (room === 'public' ? 'public' : room ? 'private' : undefined),
        background: !room,
        thinking: 'low',
        prior: [],
        identity: { displayName: personaId === 'atori' ? '亚托莉' : '同伴' },
        isChatV4,
        bionicMemory: catalogVersion === bionicCatalogVersion,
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

  return { dir, file, db, store, now, core, requests, actions, outputs, runTurn, getChangedCount: () => changedCount };
}

test('setup() 方案 A 原子前向迁移：旧 CHECK 约束、各旧枚举、旧称呼保真与幂等复跑零丢失', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r12-migrate-'));
  const file = join(dir, 'legacy.sqlite');
  let ts = 10000;
  const store = openStore({ file, projectId: 'mig-proj', worldInstanceId: 'mig-world', clock: () => ++ts });
  const { db, tx, now } = store;

  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // 模拟 0.5.14 旧版 persona_cognitions（含旧 CHECK 约束与存量行）
  db.exec(`
    CREATE TABLE persona_cognitions(
      cognitionId TEXT PRIMARY KEY,
      personaId TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('self_alias','owner_alias','relation_fact','preference','habit','growth_trait')),
      subject TEXT NOT NULL,
      value TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 1.0,
      visibility TEXT NOT NULL DEFAULT 'personal' CHECK(visibility IN ('personal','public')),
      sourceEventId TEXT,
      sourceSessionId TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','superseded','retracted')),
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    ) STRICT;
    INSERT INTO persona_cognitions VALUES('id-atori', 'atori', 'self_alias', 'self', '莉莉好不好', 1.0, 'personal', 'ev-0', 'priv-0', 'active', 100, 100);
    INSERT INTO persona_cognitions VALUES('id-rel', 'atori', 'relation_fact', '大肥鱼', '喜欢一起看海', 0.9, 'public', 'ev-1', 'public', 'active', 200, 250);
    INSERT INTO persona_cognitions VALUES('id-hab', 'atori', 'habit', 'reading', '晚上看书', 0.85, 'personal', NULL, NULL, 'active', 300, 350);
    INSERT INTO persona_cognitions VALUES('id-gro', 'atori', 'growth_trait', 'self', '越来越温柔', 0.9, 'personal', 'ev-2', 'priv-0', 'active', 400, 450);
    INSERT INTO persona_cognitions VALUES('id-ret', 'atori', 'preference', 'food', '旧偏好', 0.7, 'personal', NULL, NULL, 'retracted', 500, 550);
  `);

  const actors = runtime({ db, tx, now, projectId: 'mig-proj', worldInstanceId: 'mig-world' });
  actors.register({ personaId: 'atori', profile: 'base', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });

  assert.ok(COGNITION_KINDS.includes('wish') && COGNITION_KINDS.includes('relationship_note'));
  assert.ok(COGNITION_STATUSES.includes('forgotten') && COGNITION_STATUSES.includes('retracted'));

  // 第一次 cognition() 触发原子迁移
  const mem1 = cognition({ db, tx, person: actors.person, worldInstanceId: 'mig-world', now });
  const schema1 = db.prepare(`SELECT sql FROM sqlite_schema WHERE type='table' AND name='persona_cognitions'`).get().sql;
  assert.match(schema1, /'wish'/);
  assert.match(schema1, /'forgotten'/);

  // 验证所有旧行零丢失且字段保留，保留旧称呼及原时间
  const rows = db.prepare('SELECT * FROM persona_cognitions ORDER BY createdAt ASC').all();
  assert.equal(rows.length, 5);
  assert.equal(rows[0].cognitionId, 'id-atori');
  assert.equal(rows[0].value, '莉莉好不好');
  assert.equal(rows[0].sourceEventId, 'ev-0');
  assert.equal(rows[0].sourceSessionId, 'priv-0');
  assert.equal(rows[0].salience, 0.95);
  assert.equal(rows[0].updatedAt, 100);
  assert.equal(rows[0].lastReinforcedAt, 100);

  assert.equal(rows[1].kind, 'relation_fact');
  assert.equal(rows[1].salience, 0.8);
  assert.equal(rows[1].lastReinforcedAt, 250);
  assert.equal(rows[2].kind, 'habit');
  assert.equal(rows[3].kind, 'growth_trait');
  assert.equal(rows[4].status, 'retracted');

  // 新建索引存在
  const indexes = db.prepare(`SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='persona_cognitions'`).all().map(r => r.name);
  assert.ok(indexes.includes('persona_cognitions_active'));
  assert.ok(indexes.includes('persona_cognitions_salience'));

  // 新枚举可正常写入
  const wishRes = mem1.recordCognition({ personaId: 'atori', kind: 'wish', subject: '灯塔', value: '明天去看日落' });
  assert.equal(wishRes.kind, 'wish');

  // 第二次 cognition() 幂等复跑不破坏既有行
  const beforeReopen = db.prepare('SELECT * FROM persona_cognitions ORDER BY rowid').all();
  cognition({ db, tx, person: actors.person, worldInstanceId: 'mig-world', now });
  const afterReopen = db.prepare('SELECT * FROM persona_cognitions ORDER BY rowid').all();
  assert.deepEqual(afterReopen, beforeReopen);
});

test('R12-01: remember(store) 原生工具写入要点、world_calls rw 留证、去重强化与 96 条软上限沉降', async t => {
  const f = r12Fixture(t);

  // 1) 通过原生 remember 工具在私聊轮次写入昵称、喜好、念头
  f.actions.push(() => [
    tool('remember', { operation: 'store', kind: 'self_alias', subject: 'self', value: '莉莉', salience: 9 }),
    tool('remember', { operation: 'store', kind: 'preference', subject: '蛋糕', value: '不太喜欢太甜的奶油蛋糕', salience: 8 }),
    tool('remember', { operation: 'store', kind: 'wish', subject: '灯塔', value: '明天去海边灯塔看夕阳', salience: 7, targetHint: '傍晚' }),
  ]);
  const res1 = await f.runTurn('atori', { room: 'priv-r12', text: '以后叫你莉莉好不好，我不太吃太甜的蛋糕，明天提醒我看灯塔' });
  assert.equal(res1.outcome, 'completed');
  assert.ok(f.getChangedCount() >= 3);

  const outs1 = toolOuts(f.requests[1]);
  assert.equal(outs1[0].status, 'remembered');
  assert.ok(outs1[0].cognitionRef);
  assert.equal(outs1[1].status, 'remembered');
  assert.equal(outs1[2].status, 'remembered');
  assert.equal(outs1[2].targetHint, '傍晚');

  // 校验 world_calls rw 账本留证（含 commandId 与 receiptId）
  const calls = f.db.prepare(`SELECT response FROM world_calls WHERE json_extract(origin,'$.name')='remember'`).all();
  assert.equal(calls.length, 3);
  for (const row of calls) {
    const resp = JSON.parse(row.response);
    assert.ok(resp.commandId);
    assert.ok(resp.receiptId);
    assert.equal(resp.outcome, 'remembered');
  }

  // 验证 systemPrompt 含 remember 指引与 personaCognitions
  assert.match(f.requests[0].systemPrompt, /remember/);
  assert.ok(snapOf(f.requests[0]).memoryCues.personaCognitions);

  // 2) 同语义重复 store 触发 deduplicated + evidenceCount 递增 + salience 强化
  f.actions.push(() => tool('remember', { operation: 'store', kind: 'preference', subject: '蛋糕', value: '不太喜欢太甜的奶油蛋糕', salience: 8 }));
  await f.runTurn('atori', { room: 'priv-r12', text: '再说一次我不喜欢太甜的蛋糕' });
  const dupOut = toolOut(f.requests.at(-1));
  assert.equal(dupOut.status, 'deduplicated');
  assert.equal(dupOut.evidenceCount, 2);
  assert.equal(dupOut.salience, 0.85);
  assert.ok(dupOut.cognitionRef);

  // 3) 软上限 96 条验证：写入共 > 96 条非别名认知，最久未强化且 salience 最低的非别名条目沉降为 forgotten，别名不被忘
  const turnCtx = {
    worldInstanceId: 'r12-world',
    personaId: 'atori',
    permissionVersion: 1,
    runtimeGeneration: 1,
    turnId: 'turn-softcap',
    leaseId: 'lease-softcap',
  };
  const lowSal = f.core.cognition.remember(turnCtx, {
    operation: 'store', kind: 'fact', subject: '旧琐事', value: '路边有一块普通石头', salience: 1,
  });
  assert.equal(lowSal.status, 'remembered');

  // 目前有 3 条（1 alias + 1 pref + 1 wish）+ 1 条 lowSal = 4 条；再补 94 条高 salience fact -> 总数试图达 98，沉降 2 条
  for (let i = 1; i <= 94; i++) {
    const r = f.core.cognition.remember(turnCtx, {
      operation: 'store', kind: 'fact', subject: `主题${i}`, value: `要点记录${i}`, salience: 9,
    });
    assert.equal(r.status, 'remembered');
  }
  const activeCount = f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId='atori' AND status='active'`).get().n;
  assert.equal(activeCount, 96);
  const forgottenLow = f.db.prepare(`SELECT status FROM persona_cognitions WHERE personaId='atori' AND subject='旧琐事'`).get();
  assert.equal(forgottenLow.status, 'forgotten');
  const aliasRow = f.db.prepare(`SELECT status FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias'`).get();
  assert.equal(aliasRow.status, 'active');
});

test('R12-02: remember(revise) 置旧条 superseded + supersedesId 链与 remember(forget) 置 forgotten', async t => {
  const f = r12Fixture(t);

  // Turn 1: 写入初始偏好
  f.actions.push(() => tool('remember', { operation: 'store', kind: 'preference', subject: '咖啡', value: '喜欢加很多糖的美式', salience: 8 }));
  await f.runTurn('atori', { room: 'priv-rev', text: '我爱喝甜咖啡' });
  const storedOut = toolOut(f.requests.at(-1));
  assert.equal(storedOut.status, 'remembered');

  // Turn 2: 从本轮 memoryCues 中取得 cognitionRef 并执行 revise
  f.actions.push(req => {
    const pref = snapOf(req).memoryCues.personaCognitions.preferencesAndTraits.find(c => c.subject === '咖啡');
    assert.ok(pref?.cognitionRef);
    return tool('remember', { operation: 'revise', cognitionRef: pref.cognitionRef, value: '现在更喜欢无糖黑咖啡', salience: 9 });
  });
  await f.runTurn('atori', { room: 'priv-rev', text: '其实我改口味啦' });
  const revOut = toolOut(f.requests.at(-1));
  assert.equal(revOut.status, 'revised');
  assert.equal(revOut.value, '现在更喜欢无糖黑咖啡');
  assert.ok(revOut.cognitionRef);

  const oldRow = f.db.prepare(`SELECT cognitionId, status FROM persona_cognitions WHERE personaId='atori' AND value='喜欢加很多糖的美式'`).get();
  const newRow = f.db.prepare(`SELECT cognitionId, status, supersedesId FROM persona_cognitions WHERE personaId='atori' AND value='现在更喜欢无糖黑咖啡'`).get();
  assert.equal(oldRow.status, 'superseded');
  assert.equal(newRow.status, 'active');
  assert.equal(newRow.supersedesId, oldRow.cognitionId);

  // Turn 3: forget 该新条目（不物理删库，且不再进入 personaView）
  f.actions.push(req => {
    const pref = snapOf(req).memoryCues.personaCognitions.preferencesAndTraits.find(c => c.subject === '咖啡');
    assert.ok(pref?.cognitionRef);
    return tool('remember', { operation: 'forget', cognitionRef: pref.cognitionRef });
  });
  await f.runTurn('atori', { room: 'priv-rev', text: '忘掉这件事吧' });
  const forgetOut = toolOut(f.requests.at(-1));
  assert.equal(forgetOut.status, 'forgotten');

  const afterForgetRow = f.db.prepare(`SELECT status FROM persona_cognitions WHERE cognitionId=?`).get(newRow.cognitionId);
  assert.equal(afterForgetRow.status, 'forgotten');

  // Turn 4: 不再出现在 personaCognitions 中，且 bionicMemory 不再注入冗余 selfCognitions
  await f.runTurn('atori', { room: 'priv-rev', text: '你好' });
  const snap4 = snapOf(f.requests.at(-1));
  assert.equal(Object.hasOwn(snap4.memoryCues, 'selfCognitions'), false);
  assert.equal(snap4.memoryCues.personaCognitions.preferencesAndTraits.some(c => c.subject === '咖啡'), false);
});

test('R12-03: cognitionRef 防伪造/跨轮/跨角色拒斥、私聊禁止标 public、协议注入与别名约束拒斥', async t => {
  const f = r12Fixture(t);

  // Turn 1 (atori): 写入一条认知并记录当轮 cognitionRef
  f.actions.push(() => tool('remember', { operation: 'store', kind: 'trait', subject: '性格', value: '有点害羞但很真诚', salience: 8 }));
  await f.runTurn('atori', { room: 'priv-sec', text: '记住我的性格' });
  const turn1Ref = toolOut(f.requests.at(-1)).cognitionRef;
  assert.ok(turn1Ref);

  // 1) 伪造 ref / 跨轮旧 turn1Ref / 跨角色使用 atori 的 ref 均被拒斥 (NOT_AVAILABLE)
  f.actions.push(() => [
    tool('remember', { operation: 'revise', cognitionRef: 'forged-ref-123', value: '篡改' }),
    tool('remember', { operation: 'revise', cognitionRef: turn1Ref, value: '用上一轮旧ref篡改' }),
  ]);
  await f.runTurn('atori', { room: 'priv-sec', text: '试试旧ref' });
  const atoriRejects = toolOuts(f.requests.at(-1));
  assert.equal(atoriRejects[0].status, 'rejected');
  assert.equal(atoriRejects[0].reasonCode, 'NOT_AVAILABLE');
  assert.equal(atoriRejects[1].status, 'rejected');
  assert.equal(atoriRejects[1].reasonCode, 'NOT_AVAILABLE');

  // 跨角色 peer 使用 turn1Ref 也被拒斥
  f.actions.push(() => tool('remember', { operation: 'forget', cognitionRef: turn1Ref }));
  await f.runTurn('peer', { room: 'public', text: '越权忘记', scope: 'public' });
  const peerReject = toolOut(f.requests.at(-1));
  assert.equal(peerReject.status, 'rejected');
  assert.equal(peerReject.reasonCode, 'NOT_AVAILABLE');

  // 2) 私聊上下文显式传 visibility='public' -> FORBIDDEN（store 与 revise 均拒绝，但不强杀回合，允许继续收尾）
  f.actions.push(() => tool('remember', { operation: 'store', kind: 'fact', subject: '秘密', value: '不能公开的私聊要点', visibility: 'public' }));
  const privStoreRes = await f.runTurn('atori', { room: 'priv-sec', text: '私聊测试store' });
  assert.equal(privStoreRes.outcome, 'completed');
  assert.equal(privStoreRes.reply, '好的');
  const privStoreOut = f.outputs.at(-1);
  assert.equal(privStoreOut.status, 'rejected');
  assert.equal(privStoreOut.reasonCode, 'FORBIDDEN');
  assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='秘密'`).get().n, 0);

  f.actions.push(req => {
    const trait = snapOf(req).memoryCues.personaCognitions.preferencesAndTraits.find(c => c.subject === '性格');
    return tool('remember', { operation: 'revise', cognitionRef: trait.cognitionRef, value: '试着公开', visibility: 'public' });
  });
  const privRevRes = await f.runTurn('atori', { room: 'priv-sec', text: '私聊测试revise' });
  assert.equal(privRevRes.outcome, 'completed');
  assert.equal(privRevRes.reply, '好的');
  const privRevOut = f.outputs.at(-1);
  assert.equal(privRevOut.status, 'rejected');
  assert.equal(privRevOut.reasonCode, 'FORBIDDEN');
  assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE value='试着公开'`).get().n, 0);

  // 3) 公开聊天室默认 visibility='public'，且允许显式传 visibility='personal' 作为本人内心感悟
  f.actions.push(() => [
    tool('remember', { operation: 'store', kind: 'fact', subject: '广场', value: '海风很舒服' }),
    tool('remember', { operation: 'store', kind: 'wish', subject: '内心', value: '想偷偷练习唱歌', visibility: 'personal' }),
  ]);
  await f.runTurn('atori', { room: 'public', text: '海边广场真舒服', scope: 'public' });
  const pubOuts = toolOuts(f.requests.at(-1));
  assert.equal(pubOuts[0].status, 'remembered');
  assert.equal(pubOuts[0].visibility, 'public');
  assert.equal(pubOuts[1].status, 'remembered');
  assert.equal(pubOuts[1].visibility, 'personal');

  // 4) 协议注入与别名超长/换行拒斥
  const directCtx = {
    worldInstanceId: 'r12-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    turnId: 'turn-sec-direct', leaseId: 'lease-sec-direct',
  };
  assert.equal(f.core.cognition.remember(directCtx, {
    operation: 'store', kind: 'fact', subject: 'bad', value: '<|DSML|function_calls>',
  }).reasonCode, 'INVALID_ARGUMENT');
  assert.equal(f.core.cognition.remember(directCtx, {
    operation: 'store', kind: 'self_alias', subject: 'self', value: '第一行\n第二行',
  }).reasonCode, 'INVALID_ARGUMENT');
  assert.equal(f.core.cognition.remember(directCtx, {
    operation: 'store', kind: 'self_alias', subject: 'self', value: 'a'.repeat(65),
  }).reasonCode, 'INVALID_ARGUMENT');
});

test('R12-07: 双层人格（people.profile 锁死 + emerge 无字面撞词常驻）与 recall(depth) 分层检索', async t => {
  const f = r12Fixture(t);
  const { db, core } = f;

  // 模拟 town_lock_profile 触发器锁定 people.profile
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_people(id TEXT PRIMARY KEY) STRICT;
    INSERT OR IGNORE INTO town_people VALUES('atori');
    CREATE TRIGGER IF NOT EXISTS town_lock_profile BEFORE UPDATE OF profile,personaId ON people
      WHEN EXISTS(SELECT 1 FROM town_people WHERE id=OLD.personaId)
      BEGIN SELECT RAISE(ABORT,'LOCKED_PROFILE'); END;
  `);
  assert.throws(() => db.prepare(`UPDATE people SET profile='被篡改' WHERE personaId='atori'`).run(), /LOCKED_PROFILE/);

  const ctx = {
    worldInstanceId: 'r12-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    turnId: 'turn-r1207', leaseId: 'lease-r1207',
  };
  // 写入不同 kind 认知（含旧版兼容 growth_trait/relation_fact 与新版 trait/preference/relationship_note/wish/fact）
  core.cognition.record({ personaId: 'atori', kind: 'growth_trait', subject: 'self', value: '学会了耐心倾听' });
  core.cognition.record({ personaId: 'atori', kind: 'relation_fact', subject: 'peer', value: '在广场认识的同伴' });
  core.cognition.remember(ctx, { operation: 'store', kind: 'preference', subject: '点心', value: '偏爱柠檬塔', salience: 9 });
  core.cognition.remember(ctx, { operation: 'store', kind: 'trait', subject: 'self', value: '好奇心很强', salience: 10 });
  core.cognition.remember(ctx, { operation: 'store', kind: 'relationship_note', subject: 'owner', value: '总是很信赖主人', salience: 9 });
  core.cognition.remember(ctx, { operation: 'store', kind: 'relationship_note', subject: 'absent_npc', value: '很久没见的路人甲', salience: 8 });
  core.cognition.remember(ctx, { operation: 'store', kind: 'wish', subject: '贝壳', value: '想收集七枚发光贝壳', salience: 8, targetHint: '海边' });
  core.cognition.remember(ctx, { operation: 'store', kind: 'fact', subject: '钢琴', value: '客厅角落有架旧钢琴', salience: 7 });

  // 在无任何字面撞词的普通打招呼回合："你好呀"（现场只有 atori 和 peer）
  f.actions.push(() => [
    tool('recall', { query: '柠檬塔', scope: 'cognitions' }),
  ]);
  await f.runTurn('atori', { room: 'priv-greet', text: '你好呀' });
  const snap = snapOf(f.requests[0]);
  const pc = snap.memoryCues.personaCognitions;

  // preferencesAndTraits 无条件常驻 Top 6（含 preference/trait/growth_trait）
  assert.ok(pc.preferencesAndTraits.some(c => c.value === '好奇心很强'));
  assert.ok(pc.preferencesAndTraits.some(c => c.value === '偏爱柠檬塔'));
  assert.ok(pc.preferencesAndTraits.some(c => c.value === '学会了耐心倾听'));

  // relationships 自动带上 owner 与在场对象 peer（即使未提及 "owner" 或 "peer"），不带上未在场且未提及的 absent_npc
  assert.ok(pc.relationships.some(c => c.subject === 'owner'));
  assert.ok(pc.relationships.some(c => c.subject === 'peer'));
  assert.equal(pc.relationships.some(c => c.subject === 'absent_npc'), false);

  // wishes 常驻 Top 4
  assert.ok(pc.wishes.some(c => c.value === '想收集七枚发光贝壳'));
  // facts 仅在撞词时浮现，故 "你好呀" 下不浮现 "钢琴"
  assert.equal(pc.facts.length, 0);

  // recall 命中的 persona_cognitions 带 cognitionRef
  const recOut = toolOut(f.requests[1]);
  assert.equal(recOut.status, 'recalled');
  assert.ok(recOut.memories.some(m => m.source === 'persona_cognitions' && m.value === '偏爱柠檬塔' && typeof m.cognitionRef === 'string'));

  // recall(depth='surface') 过滤 faded/archived 历史，recall(depth='deep') 可检索
  const privKey = sessionKey(routeFor('priv-depth', 1));
  const rChat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-depth', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '去年秋天一起去山顶看过流星雨', selfSpoken: false, occurredAt: 10, extract: false,
  });
  db.prepare(`UPDATE cognition_memory_meta SET reachability='faded' WHERE personaId='atori' AND eventId=?`).run(rChat.eventId);

  f.actions.push(() => [
    tool('recall', { query: '流星雨', depth: 'surface' }),
    tool('recall', { query: '流星雨', depth: 'deep' }),
  ]);
  await f.runTurn('atori', { room: 'priv-depth', text: '问个往事' });
  const depthOuts = toolOuts(f.requests.at(-1));
  assert.equal(depthOuts[0].status, 'unknown');
  assert.equal(depthOuts[1].status, 'recalled');
  assert.ok(depthOuts[1].memories.some(m => m.description?.text?.includes('流星雨')));
});

test('R12-10 E2E: openTown 下 ema-tools/4 -> ema-tools/5 升级、旧正则退役、原生 remember 落库与 0.5.14 存量零丢失', async t => {
  const f = townSetup(t, { bodyRule: 2, catalogVersion: chatCatalogVersion });
  const atoriSession = (await f.add('atori')).people[0].session;
  await f.add('peer');

  // 1) 在 ema-tools/4 下验证旧正则仍生效（经 readChat 触发 onChatCommitted read 提取）
  await f.say(atoriSession, '以后叫你小星');
  f.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => townTool('sendChat', { room: atoriSession, text: '好的！' }),
    () => townSdk.assistantText('好的！'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.ok(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND value='小星'`));
  // 注入 0.5.14 存量 atori 记录（莉莉好不好）验证升级后保留原值且零丢失
  f.db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES('atori-0514','atori','self_alias','self','莉莉好不好',1.0,'personal',NULL,?,'active',100,100)`).run(atoriSession);

  // 2) 计算 memoryApproval 并通过 openTown({ memoryApproval }) 升级到 ema-tools/5
  f.db.exec('BEGIN');
  const plan = previewMemoryUpgrade({ ...f.args, db: f.db, worldInstanceId: 'seaside-town-1' });
  f.db.exec('ROLLBACK');
  assert.equal(plan.status, 'ready');

  f.args.memoryApproval = plan.approval;
  f.args.catalogVersion = bionicCatalogVersion;
  await f.restart();

  assert.equal(f.one(`SELECT count(*) n FROM people WHERE toolCatalogVersion=?`, bionicCatalogVersion).n, 2);
  assert.ok(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND value='小星'`));

  // 3) 升级后：私聊收到 "以后叫你大壮" 但模型不调用 remember -> 旧正则已退役，绝不自动写入 '大壮'
  await f.say(atoriSession, '以后叫你大壮');
  f.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => townTool('sendChat', { room: atoriSession, text: '先记住这个话题' }),
    () => townSdk.assistantText('明白。'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND value='大壮'`), undefined);

  // 接着处于 focusWindow 的第二条私聊（走 seen 分支）也不触发旧正则抽取
  await f.say(atoriSession, '以后叫你二狗');
  f.reply.push(() => townSdk.assistantText('哈哈。'));
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND value='二狗'`), undefined);

  // 4) 升级后通过原生 remember 工具写入偏好与新称呼，触发 growthVersion / version 刷新且不损坏存量行
  const beforeVer = (await f.state()).version;
  await f.say(atoriSession, '以后叫我舟舟吧，还有我喜欢喝热抹茶');
  f.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => [
      townTool('remember', { operation: 'store', kind: 'owner_alias', subject: 'owner', value: '舟舟', salience: 9 }),
      townTool('remember', { operation: 'store', kind: 'preference', subject: '饮品', value: '主人喜欢喝热抹茶', salience: 8 }),
      townTool('sendChat', { room: atoriSession, text: '记住啦，舟舟！' }),
    ],
    () => townSdk.assistantText('记住啦，舟舟！'),
  );
  assert.equal(await f.pulse(false), 'completed');

  const afterVer = (await f.state()).version;
  assert.ok(afterVer > beforeVer);
  assert.ok(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='owner_alias' AND value='舟舟' AND status='active'`));
  assert.ok(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='preference' AND value='主人喜欢喝热抹茶' AND status='active'`));
  // 存量 "小星" 与 0.5.14 "atori-0514" 旧行均完好保留
  assert.ok(f.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND value='小星' AND status='active'`));
  const atoriLegacy = f.one(`SELECT value, status FROM persona_cognitions WHERE cognitionId='atori-0514'`);
  assert.equal(atoriLegacy.status, 'active');
  assert.equal(atoriLegacy.value, '莉莉好不好');

  // 检查公开聊天室 @atori 消息同样可正常使用 remember 并带 personaCognitions
  await f.say('public', '小星，明天一起去灯塔吧', 'atori');
  f.reply.push(
    () => townTool('readRoom', { limit: 5 }),
    () => townTool('remember', { operation: 'store', kind: 'wish', subject: '灯塔', value: '明天和大家一起去灯塔', salience: 8, targetHint: '明天' }),
    () => townTool('sendChat', { room: 'public', text: '好呀！' }),
    () => townSdk.assistantText('好呀！'),
  );
  assert.equal(await f.pulse(false), 'completed');
  const pubWish = f.one(`SELECT visibility, targetHint FROM persona_cognitions WHERE personaId='atori' AND kind='wish' AND status='active'`);
  assert.equal(pubWish.visibility, 'public');
  assert.equal(pubWish.targetHint, '明天');
});

test('R12-11: remember(items) 有界批量原子落库、同批去重强化、越界混用拒斥与整批零残留回滚', async t => {
  const f = r12Fixture(t);
  const { db, core, store } = f;
  const privSessionId = sessionKey(routeFor('priv-batch', 1));
  const ctx = {
    worldInstanceId: 'r12-world',
    personaId: 'atori',
    permissionVersion: 1,
    runtimeGeneration: 1,
    turnId: 'turn-batch-1',
    leaseId: 'lease-batch-1',
    sessionId: privSessionId,
  };

  // 1) 一次批量写入 self_alias + preference + wish（3 条），仅触发 1 次 onCognitionChanged
  const beforeChanged = f.getChangedCount();
  const batch1 = core.cognition.remember(ctx, {
    items: [
      { operation: 'store', kind: 'self_alias', subject: 'self', value: '小海星', salience: 9 },
      { operation: 'store', kind: 'preference', subject: '点心', value: '偏爱海盐焦糖布丁', salience: 8 },
      { operation: 'store', kind: 'wish', subject: '灯塔', value: '黄昏去灯塔吹海风', salience: 7, targetHint: '黄昏' },
    ],
  });
  assert.equal(batch1.status, 'batch');
  assert.equal(batch1.count, 3);
  assert.equal(batch1.results.length, 3);
  assert.equal(f.getChangedCount(), beforeChanged + 1);
  assert.equal(batch1.results[0].status, 'remembered');
  assert.equal(batch1.results[0].kind, 'self_alias');
  assert.ok(batch1.results[0].cognitionRef);
  assert.equal(batch1.results[1].status, 'remembered');
  assert.equal(batch1.results[1].kind, 'preference');
  assert.ok(batch1.results[1].cognitionRef);
  assert.equal(batch1.results[2].status, 'remembered');
  assert.equal(batch1.results[2].kind, 'wish');
  assert.equal(batch1.results[2].targetHint, '黄昏');
  assert.ok(batch1.results[2].cognitionRef);

  // 2) 同批量内混用 store + 同语义重复 store（同事务内可见并去重强化）+ revise + forget（4 条上限）
  const beforeChanged2 = f.getChangedCount();
  const batch2 = core.cognition.remember(ctx, {
    items: [
      { operation: 'store', kind: 'fact', subject: '贝壳', value: '退潮时海岸有许多蓝贝壳', salience: 7 },
      { operation: 'store', kind: 'fact', subject: '贝壳', value: '退潮时海岸有许多蓝贝壳', salience: 8 },
      { operation: 'revise', cognitionRef: batch1.results[1].cognitionRef, value: '现在更喜欢微苦的黑巧布丁', salience: 9 },
      { operation: 'forget', cognitionRef: batch1.results[2].cognitionRef },
    ],
  });
  assert.equal(batch2.status, 'batch');
  assert.equal(batch2.count, 4);
  assert.equal(f.getChangedCount(), beforeChanged2 + 1);
  assert.equal(batch2.results[0].status, 'remembered');
  assert.equal(batch2.results[1].status, 'deduplicated');
  assert.equal(batch2.results[1].evidenceCount, 2);
  assert.equal(batch2.results[1].salience, 0.85);
  assert.equal(batch2.results[2].status, 'revised');
  assert.equal(batch2.results[2].value, '现在更喜欢微苦的黑巧布丁');
  assert.equal(batch2.results[3].status, 'forgotten');

  const oldPref = db.prepare(`SELECT cognitionId, status FROM persona_cognitions WHERE personaId='atori' AND value='偏爱海盐焦糖布丁'`).get();
  const newPref = db.prepare(`SELECT status, supersedesId FROM persona_cognitions WHERE personaId='atori' AND value='现在更喜欢微苦的黑巧布丁'`).get();
  const forgottenWish = db.prepare(`SELECT status FROM persona_cognitions WHERE personaId='atori' AND kind='wish' AND subject='灯塔'`).get();
  assert.equal(oldPref.status, 'superseded');
  assert.equal(newPref.status, 'active');
  assert.equal(newPref.supersedesId, oldPref.cognitionId);
  assert.equal(forgottenWish.status, 'forgotten');

  // 3) 越界与混用顶层字段拒斥：超过 4 条（5 条）、空数组、混入 operation/kind、非数组
  const countBeforeReject = f.getChangedCount();
  const fiveItems = Array.from({ length: 5 }, (_, i) => ({
    operation: 'store', kind: 'fact', subject: `超限${i}`, value: `内容${i}`,
  }));
  assert.deepEqual(core.cognition.remember(ctx, { items: fiveItems }), { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' });
  assert.deepEqual(core.cognition.remember(ctx, { items: [] }), { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' });
  assert.deepEqual(core.cognition.remember(ctx, {
    items: [{ operation: 'store', kind: 'fact', subject: '混用', value: '不应通过' }],
    operation: 'store',
  }), { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' });
  assert.deepEqual(core.cognition.remember(ctx, { items: 'not-array' }), { status: 'rejected', reasonCode: 'INVALID_ARGUMENT' });
  assert.equal(f.getChangedCount(), countBeforeReject);
  assert.equal(db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject LIKE '超限%' OR subject='混用'`).get().n, 0);

  // 4) 原子回滚验证（外层无事务 & 外层已有事务 SAVEPOINT 两种路径）：
  // 4a) 第 1 条合法 store，第 2 条伪造 cognitionRef -> NOT_AVAILABLE，第 1 条绝不残留
  const rollbackForged = core.cognition.remember(ctx, {
    items: [
      { operation: 'store', kind: 'fact', subject: '回滚伪造ref', value: '不应落盘的条目', salience: 8 },
      { operation: 'revise', cognitionRef: 'forged-batch-ref', value: '篡改失败' },
    ],
  });
  assert.deepEqual(rollbackForged, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='回滚伪造ref'`).get().n, 0);
  assert.equal(f.getChangedCount(), countBeforeReject);

  // 4b) 第 1 条合法 store，第 2 条私聊 visibility='public' -> FORBIDDEN，第 1 条绝不残留
  const rollbackPub = core.cognition.remember(ctx, {
    items: [
      { operation: 'store', kind: 'trait', subject: '回滚私聊围栏', value: '不应落盘的性格', salience: 8 },
      { operation: 'store', kind: 'fact', subject: '私聊公开', value: '触发隐私围栏', visibility: 'public' },
    ],
  });
  assert.deepEqual(rollbackPub, { status: 'rejected', reasonCode: 'FORBIDDEN' });
  assert.equal(db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='回滚私聊围栏'`).get().n, 0);
  assert.equal(f.getChangedCount(), countBeforeReject);

  // 4c) 在已开启写事务内调用 remember(items)（模拟 world.mjs 外层事务）触发 SAVEPOINT 回滚，第 1 条同样零残留
  const nestedRes = store.tx(() => core.cognition.remember(ctx, {
    items: [
      { operation: 'store', kind: 'wish', subject: '回滚嵌套事务', value: '不应残留', salience: 8 },
      { operation: 'forget', cognitionRef: 'forged-nested-ref' },
    ],
  }));
  assert.deepEqual(nestedRes, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='回滚嵌套事务'`).get().n, 0);
  assert.equal(f.getChangedCount(), countBeforeReject);
});

test('R12-12 E2E: 原生 remember(items) 工具原子批量/回滚与 openTown 默认 toolCalls === 12 单回合连续动作', async t => {
  // Part A: r12Fixture 下验证原生工具路由 remember({ items }) 的 1 次工具调用落库、越界拒斥与原子回滚
  const f = r12Fixture(t);
  f.actions.push(() => tool('remember', {
    items: [
      { operation: 'store', kind: 'self_alias', subject: 'self', value: '晴天娃娃', salience: 9 },
      { operation: 'store', kind: 'preference', subject: '茶饮', value: '偏爱热焙茶', salience: 8 },
      { operation: 'store', kind: 'wish', subject: '海边', value: '想收集玻璃浮球', salience: 7, targetHint: '退潮时' },
    ],
  }));
  const resBatch = await f.runTurn('atori', { room: 'priv-e2e-batch', text: '记住这三件事' });
  assert.equal(resBatch.outcome, 'completed');
  const batchOut = toolOut(f.requests.at(-1));
  assert.equal(batchOut.status, 'batch');
  assert.equal(batchOut.count, 3);
  assert.equal(batchOut.results.length, 3);
  assert.ok(batchOut.results.every(r => r.status === 'remembered' && typeof r.cognitionRef === 'string'));

  // 仅占 1 次原生工具调用（world_calls 仅有 1 条 remember 账本）却已原子落库 3 条认知
  const remCalls = f.db.prepare(`SELECT response FROM world_calls WHERE json_extract(origin,'$.name')='remember'`).all();
  assert.equal(remCalls.length, 1);
  assert.equal(JSON.parse(remCalls[0].response).outcome, 'batch');
  assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId='atori' AND status='active'`).get().n, 3);

  // 原生工具路径下越界（5 条）/ 空数组 / 顶层混用字段均被拒斥
  f.actions.push(() => [
    tool('remember', { items: Array.from({ length: 5 }, (_, i) => ({ operation: 'store', kind: 'fact', subject: `超${i}`, value: `值${i}` })) }),
    tool('remember', { items: [] }),
    tool('remember', { items: [{ operation: 'store', kind: 'fact', subject: '混', value: '错' }], operation: 'store' }),
  ]);
  await f.runTurn('atori', { room: 'priv-e2e-batch', text: '校验边界' });
  const badOuts = toolOuts(f.requests.at(-1));
  assert.equal(badOuts.length, 3);
  for (const o of badOuts) {
    assert.equal(o.status, 'rejected');
    assert.equal(o.reasonCode, 'INVALID_ARGUMENT');
  }

  // 原生工具路径下原子回滚：第 1 条合法 + 第 2 条伪造 cognitionRef -> 第 1 条不落库
  f.actions.push(() => tool('remember', {
    items: [
      { operation: 'store', kind: 'fact', subject: '原生回滚1', value: '绝不能残留' },
      { operation: 'revise', cognitionRef: 'forged-native-ref', value: '失败' },
    ],
  }));
  await f.runTurn('atori', { room: 'priv-e2e-batch', text: '测试原生回滚ref' });
  assert.deepEqual(toolOut(f.requests.at(-1)), { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='原生回滚1'`).get().n, 0);

  // 原生工具路径下原子回滚：第 1 条合法 + 第 2 条私聊 visibility='public' -> FORBIDDEN，第 1 条不落库；回合继续并可改用 personal 重试后正常收尾
  f.actions.push(
    () => tool('remember', {
      items: [
        { operation: 'store', kind: 'fact', subject: '原生回滚2', value: '绝不能残留2' },
        { operation: 'store', kind: 'fact', subject: '越界公开', value: '禁止', visibility: 'public' },
      ],
    }),
    req => {
      assert.deepEqual(toolOut(req), { status: 'rejected', reasonCode: 'FORBIDDEN' });
      assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='原生回滚2'`).get().n, 0);
      return tool('remember', {
        items: [
          { operation: 'store', kind: 'fact', subject: '改用私密', value: '改传personal后成功落库', visibility: 'personal' },
        ],
      });
    },
    req => {
      const retryOut = toolOut(req);
      assert.equal(retryOut.status, 'batch');
      assert.equal(retryOut.results[0].status, 'remembered');
      assert.equal(retryOut.results[0].visibility, 'personal');
      return sdk.assistantText('已改用私密方式记住啦！');
    },
  );
  const privFbRes = await f.runTurn('atori', { room: 'priv-e2e-batch', text: '测试原生回滚围栏' });
  assert.equal(privFbRes.outcome, 'completed');
  assert.equal(privFbRes.reply, '已改用私密方式记住啦！');
  assert.deepEqual(f.outputs.at(-2), { status: 'rejected', reasonCode: 'FORBIDDEN' });
  assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE subject='原生回滚2'`).get().n, 0);
  const recoveredRow = f.db.prepare(`SELECT visibility, status FROM persona_cognitions WHERE subject='改用私密'`).get();
  assert.deepEqual({ ...recoveredRow }, { visibility: 'personal', status: 'active' });

  // Part B: openTown 端到端验证默认 toolCalls === 12（perRound === 1，不改 systemPrompt），单回合完成 remember 批量 + 连续动作
  assert.equal(penguinCallLimits.toolCalls, 12);
  assert.equal(penguinCallLimits.perRound, 1);

  const town = townSetup(t, { bodyRule: 2, catalogVersion: bionicCatalogVersion });
  const atoriSession = (await town.add('atori')).people[0].session;

  await town.say(atoriSession, '以后叫你小星吧，我超爱喝热抹茶，周末想去海景露台看日出');
  town.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => townTool('remember', {
      items: [
        { operation: 'store', kind: 'self_alias', subject: 'self', value: '小星', salience: 9 },
        { operation: 'store', kind: 'preference', subject: '饮品', value: '主人超爱喝热抹茶', salience: 8 },
        { operation: 'store', kind: 'wish', subject: '海景露台', value: '周末去海景露台看日出', salience: 8, targetHint: '周末' },
      ],
    }),
    () => townTool('observe'),
    req => townTool('move', { destinationRef: townResult(req).destinations[0].destinationRef }),
    () => townTool('observe'),
    req => townTool('move', { destinationRef: townResult(req).destinations[0].destinationRef }),
    () => townTool('observe'),
    req => townTool('move', { destinationRef: townResult(req).destinations[0].destinationRef }),
    () => townTool('observe'),
    () => townTool('viewPlan', {}),
    () => townTool('recall', { query: '热抹茶', scope: 'cognitions' }),
    () => townTool('sendChat', { room: atoriSession, text: '好呀，我记住啦！刚还去露台看了一眼呢。' }),
    () => townSdk.assistantText('好呀，我记住啦！刚还去露台看了一眼呢。'),
  );
  assert.equal(await town.pulse(false), 'completed');

  // 验证首轮 systemPrompt 保持原样并体现默认 12 次工具调用上限
  assert.match(town.requests[0].systemPrompt, /本轮最多调用 12 次工具/);
  assert.match(town.requests[0].systemPrompt, /本轮还可调用 12 次工具。/);

  // 第 2 次脉冲请求的 remember 批量结果与第 12 次后 finalOnly
  const batchToolOut = townResult(town.requests[2]);
  assert.equal(batchToolOut.status, 'batch');
  assert.equal(batchToolOut.count, 3);
  assert.equal(town.requests.at(-1).tools.length, 0);
  assert.match(town.requests.at(-1).systemPrompt, /本轮无可用工具/);
  assert.match(town.requests.at(-1).messages.at(-1).payload.text, /^【本轮收尾提示】本轮无可用工具/);

  // 校验单回合 12 次原生工具调用全部落账，且 remember 仅占 1 次却落库 3 条认知
  assert.equal(town.one(`SELECT count(*) n FROM native_calls`).n, 12);
  assert.equal(town.one(`SELECT count(*) n FROM world_calls WHERE json_extract(origin,'$.name')='remember'`).n, 1);
  assert.ok(town.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND value='小星' AND status='active'`));
  assert.ok(town.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='preference' AND value='主人超爱喝热抹茶' AND status='active'`));
  assert.ok(town.one(`SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND kind='wish' AND value='周末去海景露台看日出' AND status='active'`));
});

test('R12-04: 全类别连续保持度遗忘（importance=0.75 +14d->faded +30d->archived，无新事件也实时衰退，且迁移幂等）', async t => {
  // Part A: cognition_memory_meta 旧表前向幂等迁移与 importance -> stabilityDays 回填
  const migDir = mkdtempSync(join(tmpdir(), 'ema-r12-meta-mig-'));
  const migFile = join(migDir, 'meta-legacy.sqlite');
  let migTick = 1000;
  const migStore = openStore({ file: migFile, projectId: 'mig-p', worldInstanceId: 'mig-w', clock: () => ++migTick });
  t.after(() => {
    migStore.close();
    rmSync(migDir, { recursive: true, force: true });
  });
  migStore.db.exec(`
    CREATE TABLE cognition_memory_meta(
      worldInstanceId TEXT NOT NULL,
      personaId TEXT NOT NULL,
      eventId TEXT NOT NULL,
      importance REAL NOT NULL DEFAULT 0.5,
      recallCount INTEGER NOT NULL DEFAULT 0,
      lastRecalledAt INTEGER,
      reachability TEXT NOT NULL DEFAULT 'vivid' CHECK(reachability IN ('vivid','faded','archived')),
      consolidatedAt INTEGER,
      ftsIndexed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(worldInstanceId,personaId,eventId)
    ) STRICT;
    INSERT INTO cognition_memory_meta VALUES('mig-w','atori','e-high',0.85,0,NULL,'vivid',NULL,1);
    INSERT INTO cognition_memory_meta VALUES('mig-w','atori','e-mid',0.75,0,NULL,'vivid',NULL,1);
    INSERT INTO cognition_memory_meta VALUES('mig-w','atori','e-norm',0.50,0,NULL,'vivid',NULL,1);
    INSERT INTO cognition_memory_meta VALUES('mig-w','atori','e-low',0.25,0,NULL,'vivid',NULL,1);
  `);
  const migActors = runtime({ ...migStore, projectId: 'mig-p', worldInstanceId: 'mig-w' });
  migActors.register({ personaId: 'atori', profile: 'base', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  cognition({ ...migStore, person: migActors.person });
  const metaRows = migStore.db.prepare(`SELECT eventId, stabilityDays, lastRecalledWorldAt FROM cognition_memory_meta ORDER BY importance DESC`).all();
  assert.deepEqual(metaRows.map(r => [r.eventId, r.stabilityDays, r.lastRecalledWorldAt]), [
    ['e-high', 30.0, null],
    ['e-mid', 14.0, null],
    ['e-norm', 7.0, null],
    ['e-low', 2.0, null],
  ]);
  // 修改其中一条 stabilityDays 后复跑 setup()，验证幂等且不覆盖已强化行
  migStore.db.prepare(`UPDATE cognition_memory_meta SET stabilityDays=22.5 WHERE eventId='e-mid'`).run();
  cognition({ ...migStore, person: migActors.person });
  assert.equal(migStore.db.prepare(`SELECT stabilityDays FROM cognition_memory_meta WHERE eventId='e-mid'`).get().stabilityDays, 22.5);

  // Part B: R12-04 连续保持度衰退（无新事件写入也实时反映，彻底解除 <0.45 死锁）
  const f = r12Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-decay', 1));
  const t0 = 10000;
  core.advance(t0);

  const chatRes = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-decay', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '旧天文台的星图坐标藏在二楼木箱里', selfSpoken: false, occurredAt: t0, extract: false,
  });
  // 同时写入一条高重要度睡眠巩固里程碑记忆，验证 >=0.85 且 consolidatedAt!=null 时受 45 天半衰期保护
  const milestoneRes = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-decay', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '一起在雪夜仰望极光', selfSpoken: false, occurredAt: t0, extract: false,
  });
  db.prepare(`UPDATE cognition_memory_meta SET importance=0.85, stabilityDays=30.0, consolidatedAt=? WHERE eventId=?`)
    .run(t0 + 60, milestoneRes.eventId);

  const initMeta = db.prepare(`SELECT importance, stabilityDays, reachability FROM cognition_memory_meta WHERE eventId=?`).get(chatRes.eventId);
  assert.equal(initMeta.importance, 0.75);
  assert.equal(initMeta.stabilityDays, 14.0);
  assert.equal(initMeta.reachability, 'vivid');

  const ctx = {
    worldInstanceId: 'r12-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privKey, bindingVersion: 1, chatV4: true, bionicMemory: true,
    turnId: 'turn-r1204', leaseId: 'lease-r1204',
  };

  // +14 天：exp(-14/14)=0.368 -> faded（不写入任何新事件）
  core.advance(t0 + 14 * 86400);
  assert.equal(core.cognition.recall(ctx, { query: '星图坐标', depth: 'surface' }).status, 'unknown');
  assert.equal(core.cognition.emerge(ctx, '木箱').relevantMemories.some(m => m.description?.text?.includes('星图坐标')), false);

  // +30 天：exp(-30/14)=0.117 < 0.12 -> archived（仍无新事件写入）
  core.advance(t0 + 30 * 86400);
  assert.equal(core.cognition.recall(ctx, { query: '星图坐标', depth: 'surface' }).status, 'unknown');
  assert.equal(core.cognition.emerge(ctx, '旧天文台 星图坐标 木箱').relevantMemories.some(m => m.description?.text?.includes('星图坐标')), false);

  // 里程碑记忆（importance=0.85, consolidatedAt!=null -> stability>=45d）在 +30 天仍 vivid：exp(-30/45)=0.513>=0.40
  const milestoneSurf = core.cognition.recall(ctx, { query: '仰望极光', depth: 'surface' });
  assert.equal(milestoneSurf.status, 'recalled');
  assert.equal(milestoneSurf.memories[0].clarity, undefined);

  // 写入一条新事件触发 applyDecay 落盘，验证 importance=0.75 行持久推进为 archived，cognition_history 原行零删改
  const histCountBefore = db.prepare(`SELECT count(*) n FROM cognition_history WHERE personaId='atori'`).get().n;
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-decay', sessionId: privKey, bindingVersion: 1,
    seq: 3, speaker: '主人', text: '三十天后回来打个招呼', selfSpoken: false, occurredAt: t0 + 30 * 86400 + 10, extract: false,
  });
  assert.equal(db.prepare(`SELECT count(*) n FROM cognition_history WHERE personaId='atori'`).get().n, histCountBefore + 1);
  assert.equal(db.prepare(`SELECT reachability FROM cognition_memory_meta WHERE eventId=?`).get(chatRes.eventId).reachability, 'archived');
  assert.equal(db.prepare(`SELECT text FROM (SELECT json_extract(projection,'$.description.text') text FROM cognition_history WHERE eventId=?)`).get(chatRes.eventId).text,
    '旧天文台的星图坐标藏在二楼木箱里');
});

test('R12-05: 6h 防刷屏间隔强化、零唤起 vs 间隔唤起对比与 recall(depth=deep) 再巩固', async t => {
  const f = r12Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-recons', 1));
  const t0 = 20000;
  core.advance(t0);

  // 写入两条同重要度(0.75, stabilityDays=14)记忆（间隔 > 600s 且无共用地点词，避免 1-hop 关联连带唤起）：A 零唤起，B 第 3 天间隔唤起
  const memA = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-recons', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '老友', text: '零唤起对照：蓝色玻璃风铃挂在廊檐', selfSpoken: false, occurredAt: t0, extract: false,
  });
  const memB = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-recons', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '间隔唤起实验：琥珀音乐盒放在木桌', selfSpoken: false, occurredAt: t0 + 1000, extract: false,
  });

  const ctx = {
    worldInstanceId: 'r12-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privKey, bindingVersion: 1, chatV4: true, bionicMemory: true,
    turnId: 'turn-r1205', leaseId: 'lease-r1205',
  };

  // 第 3 天对 B 间隔唤起 1 次（emerge）-> stabilityDays 增长为 14*1.25+1 = 18.5
  const day3 = t0 + 3 * 86400;
  core.advance(day3);
  const cuesB = core.cognition.emerge(ctx, '琥珀音乐盒 木桌');
  assert.ok(cuesB.relevantMemories.some(m => m.description?.text?.includes('琥珀音乐盒')));
  const metaB1 = db.prepare(`SELECT recallCount, stabilityDays, lastRecalledWorldAt FROM cognition_memory_meta WHERE eventId=?`).get(memB.eventId);
  assert.equal(metaB1.recallCount, 1);
  assert.equal(metaB1.stabilityDays, 18.5);
  assert.equal(metaB1.lastRecalledWorldAt, day3);

  // 6 小时内（+1h, +2h）连续刷屏 recall/emerge 命中 B：recallCount 递增，stabilityDays 不虚增！
  core.advance(day3 + 3600);
  core.cognition.recall(ctx, { query: '琥珀音乐盒', depth: 'deep' });
  core.advance(day3 + 7200);
  core.cognition.emerge(ctx, '琥珀音乐盒 木桌');
  const metaBSpam = db.prepare(`SELECT recallCount, stabilityDays, lastRecalledWorldAt FROM cognition_memory_meta WHERE eventId=?`).get(memB.eventId);
  assert.equal(metaBSpam.recallCount, 3);
  assert.equal(metaBSpam.stabilityDays, 18.5);
  assert.equal(metaBSpam.lastRecalledWorldAt, day3 + 7200);

  // 第 14 天：A(零唤起) 已成 faded (exp(-14/14)=0.368)，B(第3天唤起过) 仍 vivid (exp(-11/18.5)=0.552>=0.40)
  core.advance(t0 + 14 * 86400);
  assert.equal(core.cognition.recall(ctx, { query: '蓝色玻璃风铃', depth: 'surface' }).status, 'unknown');
  const surfB = core.cognition.recall(ctx, { query: '琥珀音乐盒', depth: 'surface' });
  assert.equal(surfB.status, 'recalled');
  assert.equal(surfB.memories[0].clarity, undefined);

  // 第 30 天：A 进入 archived；被动 emerge 0 命中，recall(surface) 0 命中
  const day30 = t0 + 30 * 86400;
  core.advance(day30);
  assert.equal(core.cognition.emerge(ctx, '蓝色玻璃风铃 廊檐 对照').relevantMemories.some(m => m.description?.text?.includes('蓝色玻璃风铃')), false);
  assert.equal(core.cognition.recall(ctx, { query: '蓝色玻璃风铃', depth: 'surface' }).status, 'unknown');

  // recall(depth='deep') 命中 archived 记忆 A 并标注 clarity:'fuzzy_recalled'，同时再巩固回 'vivid'
  const deepA = core.cognition.recall(ctx, { query: '蓝色玻璃风铃', depth: 'deep' });
  assert.equal(deepA.status, 'recalled');
  const hitA = deepA.memories.find(m => m.description?.text?.includes('蓝色玻璃风铃'));
  assert.ok(hitA);
  assert.equal(hitA.clarity, 'fuzzy_recalled');

  const metaARecons = db.prepare(`SELECT reachability, recallCount, stabilityDays, lastRecalledWorldAt FROM cognition_memory_meta WHERE eventId=?`).get(memA.eventId);
  assert.equal(metaARecons.reachability, 'vivid');
  assert.equal(metaARecons.recallCount, 1);
  assert.equal(metaARecons.stabilityDays, 25.4);
  assert.equal(metaARecons.lastRecalledWorldAt, day30);

  // 再巩固后立刻 surface recall 与被动 emerge 均能命中且恢复清晰（无 clarity 标记）
  const surfAAfter = core.cognition.recall(ctx, { query: '蓝色玻璃风铃', depth: 'surface' });
  assert.equal(surfAAfter.status, 'recalled');
  assert.equal(surfAAfter.memories[0].clarity, undefined);
  const emergeAAfter = core.cognition.emerge(ctx, '蓝色玻璃风铃 廊檐');
  const emergedA = emergeAAfter.relevantMemories.find(m => m.description?.text?.includes('蓝色玻璃风铃'));
  assert.ok(emergedA);
  assert.equal(emergedA.clarity, undefined);
});

test('R12-06: faded 强多线索共振偶发浮现带 clarity:fuzzy（弱单线索不浮现，最多2条）+ openTown(ema-tools/5) L1 去重与边界提示', async t => {
  // Part A: cognition 层 faded 强多线索偶发浮现、弱单线索抑制、至多 2 条配额及 1-hop 关联配额
  const f = r12Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-fuzzy', 1));
  const t0 = 50 * 86400;
  core.advance(t0);

  // 写入 3 条同一天(within 600s -> 互相形成 1-hop 关联)但随后老化为 faded 的记忆，importance=0.75
  for (let i = 1; i <= 3; i++) {
    core.cognition.rememberChat({
      personaId: 'atori', permissionVersion: 1, room: 'priv-fuzzy', sessionId: privKey, bindingVersion: 1,
      seq: i, speaker: '主人', text: `潮汐秘境第${i}幕：珊瑚礁旁的蓝海贝壳`, selfSpoken: false, occurredAt: t0 + i * 10, extract: false,
    });
  }
  // 写入 1 条已 archived 的同主题记忆（绝对不可进入被动 emerge）
  const archRes = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-fuzzy', sessionId: privKey, bindingVersion: 1,
    seq: 4, speaker: '主人', text: '尘封远古：珊瑚礁底的沉船钥匙', selfSpoken: false, occurredAt: t0 - 40 * 86400, extract: false,
  });
  assert.ok(archRes.eventId);

  // 推进 +14 天使 seq 1..3 变为 faded，seq 4 处于 54 天前为 archived
  core.advance(t0 + 14 * 86400);

  const ctx = {
    worldInstanceId: 'r12-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privKey, bindingVersion: 1, chatV4: true, bionicMemory: true,
    turnId: 'turn-r1206', leaseId: 'lease-r1206',
  };

  // 1) 弱单线索（tokens.length === 1）时 faded 不浮现
  const weakCues = core.cognition.emerge(ctx, '珊瑚');
  assert.equal(weakCues.relevantMemories.filter(m => m.description?.text?.includes('潮汐秘境')).length, 0);

  // 2) 强多线索共振时：faded 偶发浮现最多 2 条且带 clarity:'fuzzy'，archived 0 条
  //    再写入 1 条 vivid 记忆对比（不带 clarity）
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-fuzzy', sessionId: privKey, bindingVersion: 1,
    seq: 5, speaker: '主人', text: '今天刚捡到的珊瑚贝壳书签', selfSpoken: false, occurredAt: t0 + 14 * 86400, extract: false,
  });
  const strongCues = core.cognition.emerge(ctx, '潮汐秘境 珊瑚礁 蓝海贝壳 沉船钥匙 书签');
  const fuzzyHits = strongCues.relevantMemories.filter(m => m.clarity === 'fuzzy');
  const vividHit = strongCues.relevantMemories.find(m => m.description?.text?.includes('珊瑚贝壳书签'));
  assert.equal(fuzzyHits.length, 2);
  assert.ok(fuzzyHits.every(m => m.description?.text?.includes('潮汐秘境')));
  assert.ok(vividHit);
  assert.equal(vividHit.clarity, undefined);
  assert.equal(strongCues.relevantMemories.some(m => m.description?.text?.includes('沉船钥匙')), false);

  // Part B: openTown(ema-tools/5) 下 L1 workingMemory 48h 退出、view.memories 零重复占位、systemPrompt 边界提示且不改引导语
  const town = townSetup(t, { bodyRule: 2, catalogVersion: bionicCatalogVersion });
  const atoriSession = (await town.add('atori')).people[0].session;

  // 1) 初始私聊写入 1 条经历（将在 48h 后退出 workingMemory）
  await town.say(atoriSession, '两日前的旧话题：阳台风铃');
  town.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => townTool('sendChat', { room: atoriSession, text: '记下旧风铃啦' }),
    () => townSdk.assistantText('记下旧风铃啦'),
  );
  assert.equal(await town.pulse(false), 'completed');

  // 2) 推进 > 48h（50 小时 = 180000s）后再发一条近期私聊 + 执行一次 move（48h 内）
  town.wait(50 * 3600);
  await town.say(atoriSession, '今天刚泡好的热乌龙茶');
  town.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => townTool('observe'),
    req => townTool('move', { destinationRef: townResult(req).destinations[0].destinationRef }),
    () => townTool('sendChat', { room: atoriSession, text: '乌龙茶好香！' }),
    () => townSdk.assistantText('乌龙茶好香！'),
  );
  assert.equal(await town.pulse(false), 'completed');

  // 3) 再次触发同私聊轮次检查 systemPrompt 中的 memories 与 memoryCues.workingMemory
  await town.say(atoriSession, '再聊聊刚才的茶');
  town.reply.push(() => townSdk.assistantText('嗯，还在回味呢。'));
  assert.equal(await town.pulse(false), 'completed');

  const lastReq = town.requests.at(-1);
  const snap = townData(lastReq);
  const wm = snap.memoryCues.workingMemory;
  assert.ok(Array.isArray(wm) && wm.length >= 2);
  // 超 48h 旧经历已退出 L1 workingMemory
  assert.equal(wm.some(m => (m.what ?? JSON.stringify(m.description ?? '')).includes('阳台风铃')), false);
  // 48h 内经历存在于 workingMemory（14-M2 紧凑投影保留 what/when）
  assert.ok(wm.some(m => (m.what ?? JSON.stringify(m.description ?? '')).includes('热乌龙茶')));
  assert.ok(wm.some(m => m.source === 'presence.moved' || (m.what ?? '').includes('来到')));

  // bionicMemory 不再向 snapshotJson 注入顶层 memories 与重复 selfCognitions
  assert.equal(Object.hasOwn(snap, 'memories'), false);
  assert.equal(Object.hasOwn(snap.memoryCues, 'selfCognitions'), false);

  // bionic memoryCues 不重复塞入 recentLife
  assert.equal(Object.hasOwn(snap.memoryCues, 'recentLife'), false);

  // systemPrompt 含 clarity:"fuzzy" 认知边界提示且不改 "本轮最多调用 ... 按需逐一调用" 引导语
  assert.match(lastReq.systemPrompt, /clarity:"fuzzy".*印象模糊.*不能据此断言原话.*recall 可查询细节/);
  assert.doesNotMatch(lastReq.systemPrompt, /请主动调用 recall/);
  assert.match(lastReq.systemPrompt, /本轮最多调用 12 次工具，按需逐一调用。/);
});

test('R12-08: consolidateSleep v2 双产物结晶、私聊强制 personal、stabilityDays 1.2x 与畸形降级兼容', async t => {
  const f = r12Fixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-sleep-v2', 1));
  const pubKey = sessionKey(routeFor('public', 1));
  const pubMemKey = db.prepare('SELECT session FROM cognition_history WHERE 1=0').all(); // noop
  assert.ok(pubMemKey);

  // 1) 记录私聊、公开场与个人生活未巩固经历
  const privChat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-sleep-v2', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '以后晚上一起喝热海带汤，我最怕苦瓜了', selfSpoken: false, occurredAt: 100, extract: false,
  });
  const pubChat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public',
    seq: 10, speaker: '同伴', text: '灯塔的夕阳每天都很适合散步', selfSpoken: false, occurredAt: 120, extract: false,
  });
  const stabPrivBefore = db.prepare('SELECT stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(privChat.eventId).stabilityDays;
  const stabPubBefore = db.prepare('SELECT stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(pubChat.eventId).stabilityDays;
  assert.equal(stabPrivBefore, 14);
  assert.equal(stabPubBefore, 14);

  // 2) 让角色真实入睡并推进过 PREPARE -> asleep
  f.actions.push(() => tool('sleep', { duration: 180 }));
  await f.runTurn('atori', { room: null, text: '好困，先睡一会儿' });
  core.advance(200);

  const changedBefore = f.getChangedCount();
  let consolidateCalls = 0;
  const res1 = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      consolidateCalls++;
      const req = JSON.parse(wire);
      assert.deepEqual(req.tools, []);
      assert.match(req.systemPrompt, /"cognitions"/);
      const userObj = JSON.parse(req.messages[0].payload.text);
      if (userObj.scopeKind === 'private_session') {
        // 故意误传 visibility:'public'，验证私聊隐私铁律仍强制写入 visibility='personal'
        return {
          value: [sdk.assistantText(JSON.stringify({
            summary: '主人喜欢晚上喝热海带汤，不喜欢苦瓜',
            tags: ['海带汤', '饮食偏好'],
            cognitions: [
              { kind: 'preference', subject: '汤品', value: '喜欢晚上和主人喝热海带汤', salience: 9, visibility: 'public' },
              { kind: 'wish', subject: '灯塔', value: '明天想一起散步', salience: 8, targetHint: '傍晚去灯塔' },
            ],
          }))],
          inputUnits: 120,
          outputUnits: 60,
        };
      }
      // 公开场入睡提炼可写入 visibility:'public'
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: '同伴提到灯塔夕阳适合散步',
          tags: ['灯塔', '散步'],
          cognitions: [
            { kind: 'trait', subject: '散步', value: '喜欢傍晚去灯塔看夕阳', salience: 8 },
          ],
        }))],
        inputUnits: 100,
        outputUnits: 50,
      };
    },
  });
  assert.equal(res1.status, 'completed');
  assert.equal(res1.scopesCompleted, 2);
  assert.equal(consolidateCalls, 2);
  assert.ok(f.getChangedCount() > changedBefore);

  // 验证同一睡眠至多 1 次整理
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { consolidateCalls++; return { value: [], inputUnits: 1, outputUnits: 1 }; } }), null);
  assert.equal(consolidateCalls, 2);

  // 验证源事件 stabilityDays 提升 1.2x 且 consolidatedAt 已写入
  const metaPrivAfter = db.prepare('SELECT consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(privChat.eventId);
  const metaPubAfter = db.prepare('SELECT consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(pubChat.eventId);
  assert.ok(metaPrivAfter.consolidatedAt != null);
  assert.ok(metaPubAfter.consolidatedAt != null);
  assert.equal(metaPrivAfter.stabilityDays, 16.8);
  assert.equal(metaPubAfter.stabilityDays, 16.8);

  // 验证私聊结晶强制 personal，公开场结晶为 public
  const soupCog = db.prepare(`SELECT kind, subject, value, visibility, salience, evidenceCount FROM persona_cognitions WHERE personaId='atori' AND subject='汤品' AND status='active'`).get();
  assert.equal(soupCog.visibility, 'personal');
  assert.equal(soupCog.salience, 0.9);
  assert.equal(soupCog.evidenceCount, 1);
  const wishCog = db.prepare(`SELECT kind, subject, value, visibility, targetHint FROM persona_cognitions WHERE personaId='atori' AND kind='wish' AND subject='灯塔' AND status='active'`).get();
  assert.equal(wishCog.visibility, 'personal');
  assert.equal(wishCog.targetHint, '傍晚去灯塔');
  const pubCog = db.prepare(`SELECT kind, subject, value, visibility FROM persona_cognitions WHERE personaId='atori' AND subject='散步' AND status='active'`).get();
  assert.equal(pubCog.visibility, 'public');

  // 验证直接调用 commitSleepConsolidation 传入畸形/越权字段时的强校验与私聊防外泄
  core.advance(450);
  const privChat2 = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-sleep-v2', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '今晚还是喝热海带汤吧', selfSpoken: false, occurredAt: 460, extract: false,
  });
  const privSessionHash = db.prepare('SELECT session FROM cognition_history WHERE eventId=?').get(privChat2.eventId).session;

  assert.throws(() => core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'direct-bad-alias', session: privSessionHash,
    summaryText: '测试别名禁止', semanticTags: ['测试'], sourceEventIds: [privChat2.eventId],
    crystallizedCognitions: [{ kind: 'self_alias', subject: 'self', value: '恶意改名' }],
  }), /INVALID_ARGUMENT/);

  // 同睡眠直接 commitSleepConsolidation 传入重复认知 -> 去重强化 evidenceCount += 1, salience += 0.05，且误传 visibility='public' 仍强制为 personal
  const directCommit = core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'direct-dedup', session: privSessionHash,
    summaryText: '再次确认海带汤偏好', semanticTags: ['海带汤'], sourceEventIds: [privChat2.eventId],
    crystallizedCognitions: [
      { kind: 'preference', subject: '汤品', value: '喜欢晚上和主人喝热海带汤', salience: 9, visibility: 'public' },
      { kind: 'fact', subject: '饮食忌口', value: '不喜欢苦瓜', visibility: 'public' },
    ],
  });
  assert.equal(directCommit.status, 'committed');
  assert.equal(directCommit.crystallizedCount, 2);
  const soupCogAfter = db.prepare(`SELECT visibility, salience, evidenceCount FROM persona_cognitions WHERE personaId='atori' AND subject='汤品' AND status='active'`).get();
  assert.equal(soupCogAfter.visibility, 'personal');
  assert.equal(soupCogAfter.evidenceCount, 2);
  assert.equal(soupCogAfter.salience, 0.95);
  const factCog = db.prepare(`SELECT visibility, salience FROM persona_cognitions WHERE personaId='atori' AND subject='饮食忌口' AND status='active'`).get();
  assert.equal(factCog.visibility, 'personal');
  assert.equal(factCog.salience, 0.8);

  // 3) 第二次入睡：模型试图修改 self_alias 或输出超限/畸形 cognitions -> 仅丢弃 cognitions，合法 summary/tags 正常落库
  const privChat3 = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-sleep-v2', sessionId: privKey, bindingVersion: 1,
    seq: 3, speaker: '主人', text: '睡前听了一首温柔的钢琴曲', selfSpoken: false, occurredAt: 470, extract: false,
  });
  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '再睡一会儿' });
  core.advance(520);

  const countBeforeBadCog = db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId='atori'`).get().n;
  const resBadCog = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: '睡前听了一首温柔的钢琴曲',
          tags: ['钢琴曲', '音乐'],
          cognitions: [
            { kind: 'self_alias', subject: 'self', value: '坏名字' },
            { kind: 'preference', subject: '音乐', value: '喜欢钢琴曲' },
          ],
        }))],
        inputUnits: 80,
        outputUnits: 40,
      };
    },
  });
  assert.equal(resBadCog.status, 'completed');
  assert.equal(db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId='atori'`).get().n, countBeforeBadCog);
  const sumPiano = db.prepare(`SELECT summaryText FROM cognition_summaries WHERE personaId='atori' AND summaryText LIKE '%钢琴曲%'`).get();
  assert.ok(sumPiano);

  // 4) 第三次入睡：旧版模型输出缺省 cognitions 字段（完全兼容 M2.5）
  core.advance(700);
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-sleep-v2', sessionId: privKey, bindingVersion: 1,
    seq: 4, speaker: '主人', text: '早晨窗台飞来一只白鹭', selfSpoken: false, occurredAt: 710, extract: false,
  });
  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '又困了' });
  core.advance(760);

  const resLegacy = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      return {
        value: [sdk.assistantText(JSON.stringify({ summary: '早晨窗台飞来白鹭', tags: ['白鹭', '清晨'] }))],
        inputUnits: 70,
        outputUnits: 30,
      };
    },
  });
  assert.equal(resLegacy.status, 'completed');
  assert.ok(db.prepare(`SELECT summaryText FROM cognition_summaries WHERE personaId='atori' AND summaryText LIKE '%白鹭%'`).get());

  // 5) 第四次入睡：模型不可用优雅降级（不中断睡眠状态，0 重试风暴）
  core.advance(950);
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-sleep-v2', sessionId: privKey, bindingVersion: 1,
    seq: 5, speaker: '主人', text: '下午看了潮汐手记', selfSpoken: false, occurredAt: 960, extract: false,
  });
  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '第四次睡' });
  core.advance(1000);

  const resDegraded = await core.consolidateSleep({ sdk, generate: undefined });
  assert.equal(resDegraded.status, 'degraded');
  assert.equal(resDegraded.reason, 'CAPABILITY_UNAVAILABLE');
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => ({ value: [], inputUnits: 1, outputUnits: 1 }) }), null);
});

import { CONCEPT_SYNSETS, compactCognitionForPrompt } from '../src/cognition.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';

test('15-M3: contradicted facts staleHint, co-presence without automatic judgments, moodResidue isolation, familiarPlaceHint, and CONCEPT_SYNSETS', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15m3-cog-'));
  const file = join(dir, 'cog.sqlite');
  let ms = Date.UTC(2026, 11, 22, 10, 0, 0);
  let tick = 10_000;
  const store = openStore({ file, projectId: 'r15m3-p', worldInstanceId: 'r15m3-w', clock: () => ms++ });
  const { db, tx, now } = store;
  const rt = runtime({ db, tx, now, projectId: 'r15m3-p', worldInstanceId: 'r15m3-w' });
  rt.register({ personaId: 'atori', profile: 'atori-base', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  rt.register({ personaId: 'peer', profile: 'peer-base', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });

  const peers = new Map();
  const mem = cognition({
    db, tx, now,
    clock: () => tick,
    person: rt.person,
    worldInstanceId: 'r15m3-w',
    relationPeer: (eventId, owner) => peers.get(`${eventId}/${owner}`),
  });
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // 1) persona_cognitions forward migration columns exist & idempotent
  const pcCols = new Set(db.prepare("PRAGMA table_info('persona_cognitions')").all().map(r => r.name));
  assert.equal(pcCols.has('contradictedAt'), true);
  assert.equal(pcCols.has('contradictedByEventId'), true);
  assert.equal(pcCols.has('staleHint'), true);
  cognition({ db, tx, now, clock: () => tick, person: rt.person, worldInstanceId: 'r15m3-w' });

  const priv1 = sessionKey(routeFor('priv-1', 1));
  const priv2 = sessionKey(routeFor('priv-2', 1));
  const pubKey = sessionKey(routeFor('public', 1));
  const privCtx1 = {
    worldInstanceId: 'r15m3-w', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: priv1, bindingVersion: 1, turnId: 't-p1', leaseId: 'l-p1', chatV4: true, bionicMemory: true,
  };
  const privCtx2 = {
    worldInstanceId: 'r15m3-w', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: priv2, bindingVersion: 1, turnId: 't-p2', leaseId: 'l-p2', chatV4: true, bionicMemory: true,
  };
  const pubCtx = {
    worldInstanceId: 'r15m3-w', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: pubKey, bindingVersion: 1, turnId: 't-pub', leaseId: 'l-pub', chatV4: true, bionicMemory: true, isPublicRoom: true,
  };
  const initCtx = {
    worldInstanceId: 'r15m3-w', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    turnId: 't-init', leaseId: 'l-init', chatV4: true, bionicMemory: true,
  };

  // 2) Contradicted old fact demotion & staleHint without mutating value
  const badShelf = mem.remember(privCtx1, {
    operation: 'store', kind: 'fact', subject: '公共书架', value: '书房公共书架暂不可用，不能放书', salience: 8,
  });
  assert.equal(badShelf.status, 'remembered');
  const otherFact = mem.remember(privCtx1, {
    operation: 'store', kind: 'fact', subject: '海风食谱', value: '《海风食谱》放在公共书架第二层', salience: 8,
  });
  assert.equal(otherFact.status, 'remembered');

  tick = 10_500;
  tx(() => mem.ingest({
    personaId: 'atori',
    permissionVersion: 1,
    eventId: 'ev-put-shelf-ok',
    commitRef: 'cm-put-shelf-ok',
    source: 'object.changed',
    occurredAt: 10_500,
    description: {
      status: 'committed',
      action: 'put',
      item: '《潮池手记》',
      place: '海边小屋 · 书房',
      container: { name: '公共书架' },
    },
  }));

  const rowShelf = db.prepare("SELECT value, salience, contradictedAt, contradictedByEventId, staleHint FROM persona_cognitions WHERE personaId='atori' AND subject='公共书架'").get();
  assert.equal(rowShelf.value, '书房公共书架暂不可用，不能放书');
  assert.equal(rowShelf.salience, 0.55);
  assert.equal(rowShelf.contradictedAt, 10_500);
  assert.equal(rowShelf.contradictedByEventId, 'ev-put-shelf-ok');
  assert.equal(rowShelf.staleHint, 1);
  const rowUnrelated = db.prepare("SELECT salience, staleHint FROM persona_cognitions WHERE personaId='atori' AND subject='海风食谱'").get();
  assert.equal(rowUnrelated.salience, 0.8);
  assert.equal(rowUnrelated.staleHint, 0);

  const emergedShelf = mem.emerge(initCtx, '公共书架', { bionicMemory: true, promptCompact: true });
  const staleFactItem = emergedShelf.personaCognitions.facts.find(f => f.subject === '公共书架');
  assert.equal(staleFactItem.staleHint, true);
  assert.equal(staleFactItem.contradictedAt, 10_500);
  assert.match(staleFactItem.hint, /remember\(revise\/forget\)/);
  assert.equal(compactCognitionForPrompt({ kind: 'fact', subject: 'x', value: 'y', staleHint: false }).staleHint, undefined);

  // 3) Separate contact history from personal judgments on social.spoken, joint activity.ended, and peer facility activity
  peers.set('ev-heard-1/atori', 'peer');
  peers.set('ev-joint-1/atori', 'peer');
  peers.set('ev-fac-1/atori', 'peer');
  peers.set('ev-muffled-1/atori', 'peer');

  tx(() => {
    mem.ingest({
      personaId: 'atori', permissionVersion: 1, eventId: 'ev-heard-1', commitRef: 'cm-heard-1',
      source: 'social.spoken', occurredAt: 10_600,
      description: { status: 'heard', speaker: '同伴', place: '小厨房', text: '一起泡茶吧', muffled: false, directed: true },
    });
    mem.ingest({
      personaId: 'atori', permissionVersion: 1, eventId: 'ev-muffled-1', commitRef: 'cm-muffled-1',
      source: 'social.spoken', occurredAt: 10_610,
      description: { status: 'heard', speaker: '同伴', place: '书房', text: '模糊声', muffled: true, directed: false },
    });
    mem.ingest({
      personaId: 'atori', permissionVersion: 1, eventId: 'ev-joint-1', commitRef: 'cm-joint-1',
      source: 'activity.ended', occurredAt: 10_700,
      description: { status: 'completed', action: 'joint', goal: '露台喝茶', place: '海景露台', joinedAt: 10_620, endedAt: 10_700 },
    });
    mem.ingest({
      personaId: 'atori', permissionVersion: 1, eventId: 'ev-fac-1', commitRef: 'cm-fac-1',
      source: 'object.changed', occurredAt: 10_750,
      description: { status: 'committed', action: 'use', item: '陶土茶壶', place: '小厨房', affordance: 'brew' },
    });
  });

  const relView = mem.relationView(initCtx, 'peer', { referenceTime: 10_800 });
  assert.equal(relView.status, 'unknown');
  assert.deepEqual(relView.evidence, []);
  assert.equal(relView.dimensions.familiarity.polarity, null);
  assert.equal(relView.dimensions.familiarity.count, 0);
  const contacts = db.prepare(`SELECT eventId, projection FROM cognition_history WHERE personaId='atori'
    AND eventId IN ('ev-heard-1','ev-muffled-1','ev-joint-1','ev-fac-1') ORDER BY occurredAt`).all();
  assert.deepEqual(contacts.map(r => r.eventId), ['ev-heard-1', 'ev-muffled-1', 'ev-joint-1', 'ev-fac-1']);
  const [heard, muffled, joint, facility] = contacts.map(r => JSON.parse(r.projection).description);
  assert.equal(heard.directed, true);
  assert.equal(heard.muffled, false);
  assert.equal(muffled.uncertain, true);
  assert.equal(joint.status, 'completed');
  assert.equal(facility.action, 'use');

  // 4) moodResidue: past 6h high-salience boundary/wish/relationship_note & strict visibility/session isolation
  mem.remember(privCtx1, {
    operation: 'store', kind: 'boundary', subject: '熬夜', value: '绝对不在凌晨独自去潮池', salience: 9, visibility: 'personal',
  });
  mem.remember(privCtx2, {
    operation: 'store', kind: 'wish', subject: 'priv2秘密', value: '在会话2里才说的秘密心愿', salience: 9, visibility: 'personal',
  });

  const initCues = mem.emerge(initCtx, '海边', { bionicMemory: true, promptCompact: true, isInitiative: true, placeName: '小厨房' });
  assert.ok(Array.isArray(initCues.moodResidue) && initCues.moodResidue.length >= 1 && initCues.moodResidue.length <= 2);
  assert.ok(initCues.moodResidue.some(s => s.includes('绝对不在凌晨独自去潮池')));

  // Public room MUST NOT receive personal moodResidue
  const pubCues = mem.emerge(pubCtx, '海边', { bionicMemory: true, promptCompact: true, isPublic: true, isInitiative: false });
  assert.equal(pubCues.moodResidue, undefined);

  // Private session 1 MUST NOT leak private session 2's wish in moodResidue
  const priv1Cues = mem.emerge(privCtx1, '海边', { bionicMemory: true, promptCompact: true, isPublic: false, isInitiative: false });
  assert.ok(Array.isArray(priv1Cues.moodResidue));
  assert.equal(priv1Cues.moodResidue.some(s => s.includes('在会话2里才说的秘密心愿')), false);

  // 5) familiarPlaceHint: >= 4 consecutive same-place hits in 24h during initiative, reset on arrival or !isInitiative
  tick = 20_000;
  for (let i = 1; i <= 4; i++) {
    tick += 60;
    tx(() => mem.ingest({
      personaId: 'atori', permissionVersion: 1, eventId: `ev-terrace-${i}`, commitRef: `cm-terrace-${i}`,
      source: 'object.changed', occurredAt: tick,
      description: { status: 'committed', action: 'use', item: '露台长椅', place: '海景露台', affordance: 'sit' },
    }));
  }
  const famInit = mem.emerge(initCtx, '', { bionicMemory: true, promptCompact: true, isInitiative: true, placeName: '海景露台', presentActors: [] });
  assert.match(famInit.familiarPlaceHint, /过去24小时.*此处.*多次连续记录/);
  assert.doesNotMatch(famInit.familiarPlaceHint, /熟悉|喜欢|同一件事/);
  // Non-initiative does not emit familiarPlaceHint
  const famChat = mem.emerge(privCtx1, '', { bionicMemory: true, promptCompact: true, isInitiative: false, placeName: '海景露台' });
  assert.equal(famChat.familiarPlaceHint, undefined);
  // Companion arrival / social event interrupts streak
  tick += 30;
  tx(() => mem.ingest({
    personaId: 'atori', permissionVersion: 1, eventId: 'ev-terrace-soc', commitRef: 'cm-terrace-soc',
    source: 'social.spoken', occurredAt: tick,
    description: { status: 'heard', speaker: '同伴', place: '海景露台', text: '我也来了', muffled: false, directed: true },
  }));
  const famAfterSoc = mem.emerge(initCtx, '', { bionicMemory: true, promptCompact: true, isInitiative: true, placeName: '海景露台', presentActors: ['同伴'] });
  assert.equal(famAfterSoc.familiarPlaceHint, undefined);

  // 6) CONCEPT_SYNSETS zero-model synset diffusion in emerge() & recall()
  assert.ok(CONCEPT_SYNSETS.length >= 5);
  tx(() => mem.ingest({
    personaId: 'atori', permissionVersion: 1, eventId: 'ev-tea-1', commitRef: 'cm-tea-1',
    source: 'object.changed', occurredAt: tick + 10,
    description: { status: 'committed', action: 'use', item: '陶土茶壶', place: '小厨房', output: { name: '薄荷茶', kind: 'water' } },
  }));

  const recBook = mem.recall(initCtx, { query: '把书归位' });
  assert.equal(recBook.status, 'recalled');
  assert.ok(recBook.memories.some(m => String(m.value ?? '').includes('公共书架') || String(m.value ?? '').includes('海风食谱') || String(m.description?.text ?? '').includes('食谱')));

  const recDrink = mem.recall(initCtx, { query: '有点口渴' });
  assert.equal(recDrink.status, 'recalled');
  assert.ok(recDrink.memories.some(m => m.description?.output?.name === '薄荷茶' || m.description?.item === '陶土茶壶'));

  const emBook = mem.emerge(initCtx, '把书归位', { bionicMemory: true, promptCompact: true, focalText: '把书归位' });
  assert.ok(emBook.relevantMemories.some(m => m.what.includes('公共书架') || m.what.includes('潮池手记')) || emBook.personaCognitions.facts.some(f => f.value.includes('公共书架') || f.value.includes('海风食谱')));
});
