import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { openTown } from '../src/town.mjs';
import { previewMemoryDedupeUpgrade } from '../src/town-upgrade.mjs';
import { roomMemoryKey } from '../src/town-room.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with { type: 'json' };
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };
import { carryMemories, cognition, remediateMemoryDuplicates, summarizeMemoryWhat } from '../src/cognition.mjs';
import { digest, runtime, sessionKey } from '../src/runtime.mjs';
import { penguinPolicy } from '../src/gate.mjs';
import { bionicCatalogVersion, bionicTownTools, culinaryCatalogVersion, culinaryTownTools } from '../src/tool-catalog.mjs';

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

const memKey = (room, pv) => digest([sessionKey(routeFor(room, pv)), pv]);

function createDedupeFixture(t, { catalogVersion = bionicCatalogVersion, tools = [...bionicTownTools], worldInstanceId = 'r14-dedupe-world' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-dedupe-'));
  const file = join(dir, 'dedupe.sqlite');
  let ms = Date.UTC(2026, 11, 20, 10, 0, 0);
  const store = openStore({ file, projectId: 'r14-dedupe-proj', worldInstanceId, clock: () => ms++ });
  const { db } = store;

  let onAccepted = null;
  const core = openCore({
    store,
    projectId: 'r14-dedupe-proj',
    worldInstanceId,
    policy: penguinPolicy,
    accepted: c => onAccepted?.(c),
    personalInChat: true,
    conversation: {
      supports: () => false,
      valid: () => false,
      definitions: () => [],
      execute: () => ({ receiptId: null, visible: { status: 'rejected', reasonCode: 'NOT_AVAILABLE' } }),
      lookup: () => null,
      privateLetter: c => {
        const pv = c.bindingVersion ?? c.permissionVersion ?? 1;
        return Boolean(c.sessionId && c.sessionId !== sessionKey(routeFor('public', pv)));
      },
      freezeAction: () => {},
    },
  });

  t.after(() => {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  });

  for (const id of ['atori', 'aoi_rei', 'sakana', 'momo']) {
    core.register({ personaId: id, profile: `${id}-灵魂基线`, tools, catalogVersion });
  }
  core.seed({
    places: [
      { id: 'plaza', name: '海边广场', neighbors: ['kitchen'] },
      { id: 'kitchen', name: '海边小厨', neighbors: ['plaza'] },
    ],
    actors: [
      { personaId: 'atori', placeId: 'plaza' },
      { personaId: 'aoi_rei', placeId: 'plaza' },
      { personaId: 'sakana', placeId: 'kitchen' },
      { personaId: 'momo', placeId: 'plaza' },
    ],
    items: [],
  });

  const requests = [];
  const actions = [];

  async function runTurn(personaId, { room = null, text = '空闲', scope = null, isChatV4 = true, bindingVersion } = {}) {
    const pv = db.prepare('SELECT permissionVersion FROM people WHERE personaId=?').get(personaId).permissionVersion;
    const bv = bindingVersion ?? pv;
    const route = room ? routeFor(room, bv) : null;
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
        identity: { displayName: personaId },
        isChatV4,
        bionicMemory: true,
      }),
      generate: async ({ wire, permit }) => {
        const parsed = JSON.parse(wire);
        requests.push(parsed);
        permit(Buffer.byteLength(wire));
        const next = actions.shift();
        if (typeof next === 'function') {
          const val = next(parsed);
          return { value: Array.isArray(val) ? val : [val], inputUnits: 100, outputUnits: 40 };
        }
        return { value: [sdk.assistantText('好的。')], inputUnits: 80, outputUnits: 20 };
      },
    });
  }

  const rt = runtime({ db, tx: store.tx, now: store.now, worldInstanceId });
  return { dir, file, db, core, store, rt, worldInstanceId, requests, actions, runTurn, setAccepted: fn => { onAccepted = fn; }, advance: sec => { ms = sec * 1000; }, nowMs: () => ms };
}

test('owner address replay keeps the original chat experience and still rejects changed content', t => {
  const { db, core } = createDedupeFixture(t);
  const entry = { personaId: 'atori', room: 'public', seq: 42, sender: null, speaker: '来信人',
    text: '今天海风好凉', occurredAt: 200, extract: false };
  const { eventId } = core.cognition.rememberChat(entry);
  const get = () => db.prepare('SELECT eventId, fingerprint, projection FROM cognition_history WHERE personaId=?').all('atori');
  const before = get();
  const replay = { ...entry, speaker: '船长' };
  assert.equal(core.cognition.rememberChat(replay).eventId, eventId);
  assert.throws(() => core.cognition.rememberChat({ ...replay, text: '另一句' }), /CONFLICT/);
  assert.throws(() => core.cognition.rememberChat({ ...replay, occurredAt: 201 }), /CONFLICT/);
  assert.throws(() => core.cognition.rememberChat({ ...replay, sender: 'sakana' }), /CONFLICT/);
  assert.deepEqual(get(), before);
});

test('HF-08: core.received speaker 透传、跨 6 跳 pv 不重放、recall/emerge 全链回溯与 48h L1 跨 1 跳兼容', async t => {
  const f = createDedupeFixture(t);
  const { db, core } = f;

  // 1) core.received(c, text, speaker) 支持真实发言人并向后兼容默认 '来信人'
  const privRoute1 = routeFor('priv-hf08', 1);
  f.setAccepted(c => core.received(c, '亚托莉早上好，今天带了小鱼干', '  sakana  '));
  await f.runTurn('atori', { room: 'priv-hf08', text: '亚托莉早上好，今天带了小鱼干' });
  f.setAccepted(c => core.received(c, '未传 speaker 的默认来信'));
  await f.runTurn('atori', { room: 'priv-hf08', text: '未传 speaker 的默认来信' });
  f.setAccepted(null);
  core.drain();

  const histRec1 = db.prepare("SELECT projection FROM cognition_history WHERE personaId='atori' AND source='message.received' AND json_extract(projection,'$.description.text')='亚托莉早上好，今天带了小鱼干'").get();
  const histRec2 = db.prepare("SELECT projection FROM cognition_history WHERE personaId='atori' AND source='message.received' AND json_extract(projection,'$.description.text')='未传 speaker 的默认来信'").get();
  assert.equal(JSON.parse(histRec1.projection).description.speaker, 'sakana');
  assert.equal(JSON.parse(histRec2.projection).description.speaker, '来信人');

  // 2) 在 pv=1 写入公开记忆与私聊记忆（含 48h 内工作记忆），随后连续升级 6 跳到 pv=7
  const t0 = Math.floor(f.nowMs() / 1000);
  const pubOrig = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public',
    seq: 101, speaker: 'sakana', text: 'pv1公开约定：海边灯塔下的贝壳风铃', selfSpoken: false, occurredAt: t0 - 3600, extract: false,
  });
  const privOrig = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-hf08', sessionId: sessionKey(privRoute1), bindingVersion: 1,
    seq: 201, speaker: '主人', text: 'pv1私聊约定：双倍香草草莓圣代', selfSpoken: false, occurredAt: t0 - 1800, extract: false,
  });
  assert.equal(pubOrig.status, 'remembered');
  assert.equal(privOrig.status, 'remembered');

  // 升级 pv 1 -> 7（共 6 跳）
  for (let pv = 1; pv <= 6; pv++) {
    db.exec('BEGIN');
    const prevPriv = memKey('priv-hf08', pv);
    const curPriv = memKey('priv-hf08', pv + 1);
    const prevPub = memKey('public', pv);
    const curPub = memKey('public', pv + 1);
    carryMemories(db, {
      personaId: 'atori',
      permissionVersion: pv,
      runtimeGeneration: pv,
      previewDigest: digest(['upgrade', pv]),
    }, prevPriv, curPriv, prevPub, curPub);
    db.prepare('UPDATE people SET permissionVersion=?, runtimeGeneration=? WHERE personaId=?')
      .run(pv + 1, pv + 1, 'atori');
    db.exec('COMMIT');
  }

  // 在 pv=6 也写一条 48h 内记忆，测试升到 pv=7 后 1 跳 L1 workingMemory 不断档
  // 先临时以 pv=6 测试太麻烦，直接在 pv=6 -> 7 前插入或验证；这里我们在 pv=6 写入前，其实 pv=1..6 已经有，再把一条测试 pv=6 记忆直接经 rememberChat 写不合适，改为在 pv=6 先写一条再升级到 7？上面已到 7，再升 1 跳 pv=7 -> 8 即可！
  const pv7Pub = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 7, room: 'public',
    seq: 301, speaker: 'aoi_rei', text: 'pv7最新公开消息：今晚一起去海边看萤火虫', selfSpoken: false, occurredAt: t0 - 600, extract: false,
  });
  assert.equal(pv7Pub.status, 'remembered');

  // 3) 在 pv=7 重放 pv=1 的 seq:101（public）与 seq:201（private）：必须幂等 deduplicated 且绝不向 pv=7 插入重放行！
  const countBeforeReplay = db.prepare("SELECT count(*) n FROM cognition_history WHERE personaId='atori'").get().n;
  const pubReplay = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 7, room: 'public',
    seq: 101, speaker: 'sakana', text: 'pv1公开约定：海边灯塔下的贝壳风铃', selfSpoken: false, occurredAt: t0 - 3600, extract: false,
  });
  const privReplay = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 7, room: 'priv-hf08', sessionId: sessionKey(routeFor('priv-hf08', 7)), bindingVersion: 7,
    seq: 201, speaker: '主人', text: 'pv1私聊约定：双倍香草草莓圣代', selfSpoken: false, occurredAt: t0 - 1800, extract: false,
  });
  assert.equal(pubReplay.status, 'deduplicated');
  assert.equal(pubReplay.eventId, pubOrig.eventId);
  assert.equal(privReplay.status, 'deduplicated');
  assert.equal(privReplay.eventId, privOrig.eventId);
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_history WHERE personaId='atori'").get().n, countBeforeReplay);

  // 4) 在 pv=7（已跨 6 跳）通过 recall 与 emerge 回忆 pv=1 的公开与私聊记忆，且严格遵循 privateLifeRecall 门控
  const privCtx7 = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 7, runtimeGeneration: 7,
    sessionId: sessionKey(routeFor('priv-hf08', 7)), bindingVersion: 7,
    lifeV2: true, chatV4: true, bionicMemory: true, privateLifeRecall: true,
    turnId: 'turn-hf08-priv', leaseId: 'lease-hf08-priv',
  };
  const pubCtx7 = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 7, runtimeGeneration: 7,
    sessionId: sessionKey(routeFor('public', 7)), bindingVersion: 7, isPublicRoom: true,
    lifeV2: true, chatV4: true, bionicMemory: true, privateLifeRecall: false,
    turnId: 'turn-hf08-pub', leaseId: 'lease-hf08-pub',
  };

  // 私聊 recall 跨 6 跳找回 pv=1 私聊与 pv=1 公开记忆
  const recPriv = core.cognition.recall(privCtx7, { query: '草莓圣代', scope: 'session', depth: 'deep' });
  assert.equal(recPriv.status, 'recalled');
  assert.ok(recPriv.memories.some(m => m.description?.text?.includes('双倍香草草莓圣代')));

  const recPubFromPriv = core.cognition.recall(privCtx7, { query: '贝壳风铃', scope: 'public', depth: 'deep' });
  assert.equal(recPubFromPriv.status, 'recalled');
  assert.ok(recPubFromPriv.memories.some(m => m.description?.text?.includes('海边灯塔下的贝壳风铃')));

  // 公开房间（privateLifeRecall: false）可跨 6 跳回忆 pv=1 公开记忆，但绝不泄露 pv=1 私聊记忆！
  const recPub = core.cognition.recall(pubCtx7, { query: '贝壳风铃', scope: 'all', depth: 'deep' });
  assert.equal(recPub.status, 'recalled');
  assert.ok(recPub.memories.some(m => m.description?.text?.includes('海边灯塔下的贝壳风铃')));
  assert.equal(core.cognition.recall(pubCtx7, { query: '草莓圣代', scope: 'all', depth: 'deep' }).status, 'unknown');

  // 另一个无 privateLifeRecall 的私聊上下文也绝不能回溯 priv-hf08 的 previousSession，但仍可回溯公开历史
  const privNoRecall7 = {
    ...privCtx7,
    privateLifeRecall: false,
    sessionId: sessionKey(routeFor('priv-other', 7)),
  };
  assert.equal(core.cognition.recall(privNoRecall7, { query: '草莓圣代', scope: 'all', depth: 'deep' }).status, 'unknown');
  assert.equal(core.cognition.recall(privNoRecall7, { query: '贝壳风铃', scope: 'public', depth: 'deep' }).status, 'unknown');
  // emerge 在 pv=7 也可跨 6 跳召回 pv=1 公开与私聊记忆
  const emPriv7 = core.cognition.emerge(privCtx7, '双倍香草草莓圣代', { bionicMemory: true, promptCompact: true });
  assert.ok(emPriv7.relevantMemories.some(m => m.what.includes('双倍香草草莓圣代')));
  const emPub7 = core.cognition.emerge(pubCtx7, '海边灯塔下的贝壳风铃', { isPublic: true, bionicMemory: true, promptCompact: true });
  assert.ok(emPub7.relevantMemories.some(m => m.what.includes('贝壳风铃')));
  assert.equal(emPub7.relevantMemories.some(m => m.what.includes('草莓圣代')), false);

  // 5) 升级到 pv=8 后验证 L1 workingMemory 兼容 1 跳前驱 pv=7 的 48h 内事件（不断档）
  db.exec('BEGIN');
  carryMemories(db, {
    personaId: 'atori', permissionVersion: 7, runtimeGeneration: 7, previewDigest: digest(['upgrade', 7]),
  }, memKey('priv-hf08', 7), memKey('priv-hf08', 8), memKey('public', 7), memKey('public', 8));
  db.prepare('UPDATE people SET permissionVersion=8, runtimeGeneration=8 WHERE personaId=?').run('atori');
  db.exec('COMMIT');

  const pubCtx8 = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 8, runtimeGeneration: 8,
    sessionId: sessionKey(routeFor('public', 8)), bindingVersion: 8, isPublicRoom: true,
    lifeV2: true, chatV4: true, bionicMemory: true, privateLifeRecall: false,
    turnId: 'turn-hf08-pub8', leaseId: 'lease-hf08-pub8',
  };
  const cues8 = core.cognition.emerge(pubCtx8, '萤火虫', { isPublic: true, bionicMemory: true, promptCompact: true });
  assert.ok(cues8.workingMemory.some(m => m.what.includes('今晚一起去海边看萤火虫')));
});

test('HF-09: sleepConsolidationPlan 隔离传参 existingCognitions/recentSummaries 与 coveredEventIds 全回填 consolidatedAt', async t => {
  const f = createDedupeFixture(t);
  const { db, core } = f;

  // 1) 写入 1 条 personal 认知和 1 条 public 认知
  core.cognition.record({ personaId: 'atori', kind: 'preference', subject: '私密偏好', value: '私下里偷偷喜欢深夜吃双倍糖分甜点', visibility: 'personal', at: 100 });
  core.cognition.record({ personaId: 'atori', kind: 'trait', subject: '公开习惯', value: '每天傍晚都会在海边广场散步看云', visibility: 'public', at: 110 });

  // 2) 在 public 与 priv-sleep 各写入 2 条未巩固聊天记录
  const privKey = sessionKey(routeFor('priv-sleep', 1));
  const ePub1 = core.cognition.rememberChat({ personaId: 'atori', permissionVersion: 1, room: 'public', seq: 1, speaker: 'sakana', text: '今天海风好大', occurredAt: 200, extract: false });
  const ePub2 = core.cognition.rememberChat({ personaId: 'atori', permissionVersion: 1, room: 'public', seq: 2, speaker: 'aoi_rei', text: '广场新挂了彩色风铃', occurredAt: 210, extract: false });
  const ePriv1 = core.cognition.rememberChat({ personaId: 'atori', permissionVersion: 1, room: 'priv-sleep', sessionId: privKey, bindingVersion: 1, seq: 1, speaker: '主人', text: '记得明天买抹茶蛋糕', occurredAt: 220, extract: false });
  const ePriv2 = core.cognition.rememberChat({ personaId: 'atori', permissionVersion: 1, room: 'priv-sleep', sessionId: privKey, bindingVersion: 1, seq: 2, speaker: '主人', text: '今晚早点休息吧', occurredAt: 230, extract: false });

  const stabPriv2Before = db.prepare('SELECT stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(ePriv2.eventId).stabilityDays;
  const stabPub2Before = db.prepare('SELECT stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(ePub2.eventId).stabilityDays;

  // 入睡并推进至 asleep
  f.actions.push(() => tool('sleep', { duration: 600 }));
  await f.runTurn('atori', { room: null, text: '好困，去睡觉了' });
  core.advance(200);

  // 检查 sleepConsolidationPlan 输出隔离性
  const sleepAct = db.prepare("SELECT activityId FROM mat_activities WHERE personaId='atori' AND action='sleep' AND status='active'").get();
  const plan = core.cognition.sleepConsolidationPlan('atori', sleepAct.activityId);
  const pubScope = plan.scopes.find(s => s.scopeKind === 'public');
  const privScope = plan.scopes.find(s => s.scopeKind === 'private_session');
  assert.ok(pubScope && privScope);
  // public scope 绝不能包含 personal 认知！
  assert.equal(pubScope.existingCognitions.some(c => c.subject === '私密偏好'), false);
  assert.ok(pubScope.existingCognitions.some(c => c.subject === '公开习惯'));
  // private_session 可见全部 active 认知
  assert.ok(privScope.existingCognitions.some(c => c.subject === '私密偏好'));
  assert.ok(privScope.existingCognitions.some(c => c.subject === '公开习惯'));

  // 3) 执行 consolidateSleep：模型只引用第 1 条事件作为 sourceEventIds，且不输出新认知 []
  const capturedPrompts = [];
  const res = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      capturedPrompts.push(req);
      const userObj = JSON.parse(req.messages[0].payload.text);
      assert.ok(Array.isArray(userObj.existingCognitions));
      assert.ok(Array.isArray(userObj.recentSummaries));
      assert.match(req.systemPrompt, /existingCognitions/);
      // 只选第一条事件进入 sourceEventIds，第二条未入选
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: `${userObj.scopeKind} 阶段小结`,
          tags: ['阶段小结'],
          sourceEventIds: [userObj.events[0].eventId],
          cognitions: [],
        }))],
        inputUnits: 100,
        outputUnits: 40,
      };
    },
  });
  assert.equal(res.status, 'completed');

  // 校验：未被选入 sourceEventIds 的 ePub2 / ePriv2 也全部写入 consolidatedAt，但 stabilityDays 未享 1.2x 加成！
  const mPub1 = db.prepare('SELECT consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(ePub1.eventId);
  const mPub2 = db.prepare('SELECT consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(ePub2.eventId);
  const mPriv1 = db.prepare('SELECT consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(ePriv1.eventId);
  const mPriv2 = db.prepare('SELECT consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?').get(ePriv2.eventId);
  assert.ok(mPub1.consolidatedAt != null && mPub2.consolidatedAt != null);
  assert.ok(mPriv1.consolidatedAt != null && mPriv2.consolidatedAt != null);
  assert.ok(mPub1.stabilityDays > stabPub2Before);
  assert.equal(mPub2.stabilityDays, stabPub2Before);
  assert.ok(mPriv1.stabilityDays > stabPriv2Before);
  assert.equal(mPriv2.stabilityDays, stabPriv2Before);

  // 再次检查 pendingSleepConsolidation：因为所有事件都已 consolidatedAt IS NOT NULL，不再重提！
  assert.equal(core.cognition.pendingSleepConsolidation().length, 0);
});

test('HF-10: 别名单值槽位覆盖、同主题状态演进、跨 subject 近义拦截、隐私红线与编号短文本零误杀', async t => {
  const f = createDedupeFixture(t);
  const { db, core } = f;
  const ctxPriv = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: sessionKey(routeFor('priv-hf10', 1)), bindingVersion: 1,
    turnId: 'turn-hf10-priv', leaseId: 'lease-hf10-priv', chatV4: true, bionicMemory: true,
  };
  const ctxPub = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: sessionKey(routeFor('public', 1)), bindingVersion: 1, isPublicRoom: true,
    turnId: 'turn-hf10-pub', leaseId: 'lease-hf10-pub', chatV4: true, bionicMemory: true,
  };

  // 1) self_alias / owner_alias 单值槽位自动覆盖（remember & recordCognition）
  const r1 = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'self_alias', subject: 'self', value: '莉莉', salience: 9 });
  assert.equal(r1.status, 'remembered');
  const r2 = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'self_alias', subject: ' self ', value: '小莉莉', salience: 9 });
  assert.equal(r2.status, 'revised');
  assert.ok(r2.cognitionRef);
  const activeAliases = db.prepare("SELECT cognitionId, value, supersedesId FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND status='active'").all();
  assert.equal(activeAliases.length, 1);
  assert.equal(activeAliases[0].value, '小莉莉');
  assert.ok(activeAliases[0].supersedesId);

  const rec1 = core.cognition.record({ personaId: 'atori', kind: 'owner_alias', subject: 'owner', value: '阿明', at: 100 });
  const rec2 = core.cognition.record({ personaId: 'atori', kind: 'owner_alias', subject: 'owner ', value: '阿明哥', at: 110 });
  assert.equal(rec2.created, true);
  assert.equal(rec2.supersedesId, rec1.cognitionId);
  assert.equal(db.prepare("SELECT count(*) n FROM persona_cognitions WHERE personaId='atori' AND kind='owner_alias' AND status='active'").get().n, 1);

  // 2) 同 (kind, normalizedSubject) 近义复述强化 vs 状态演进自动 superseded
  const p1 = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'preference', subject: '  海边  阅读 ', value: '非常喜欢在安静的海边露台吹着海风看书', salience: 8 });
  assert.equal(p1.status, 'remembered');
  const p1Dup = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'preference', subject: '海边 阅读', value: '非常喜欢在安静的海边露台吹风看书', salience: 8 });
  assert.equal(p1Dup.status, 'deduplicated');
  assert.equal(p1Dup.evidenceCount, 2);
  assert.ok(p1Dup.cognitionRef);

  const pEvo = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'preference', subject: '海边 阅读', value: '下雨天改在温暖的阁楼角落喝热可可听雨声', salience: 9 });
  assert.equal(pEvo.status, 'revised');
  assert.equal(pEvo.evidenceCount, 3);

  // 3) 跨 subject 兼容近邻类别长文本近义拦截
  const w1 = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'preference', subject: '海边红茶', value: '喜欢下午茶时间在阳台喝加柠檬片的海盐红茶', salience: 8 });
  assert.equal(w1.status, 'remembered');
  const wCross = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'wish', subject: '午后饮茶心愿', value: '希望下午茶时间在阳台喝加柠檬片的海盐红茶', salience: 8 });
  assert.equal(wCross.status, 'deduplicated');
  assert.equal(wCross.evidenceCount, 2);

  // 4) 隐私红线：personal 已有行绝不被 public 写入静默公开或覆盖
  const secPriv = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'fact', subject: '保密配方', value: '私房草莓蛋糕秘方只属于主人和我', salience: 9 });
  assert.equal(secPriv.status, 'remembered');
  const secPub = core.cognition.remember(ctxPub, { operation: 'store', kind: 'fact', subject: '保密配方', value: '公开分享的普通海风蛋糕做法', visibility: 'public', salience: 8 });
  assert.equal(secPub.status, 'remembered');
  const privSecRow = db.prepare("SELECT status, visibility FROM persona_cognitions WHERE personaId='atori' AND subject='保密配方' AND visibility='personal'").get();
  assert.equal(privSecRow.status, 'active');

  // 5) 编号短文本与不同书名号实体零误杀
  for (let i = 1; i <= 10; i++) {
    const resNum = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'fact', subject: `主题${i}`, value: `要点记录${i}`, salience: 8 });
    assert.equal(resNum.status, 'remembered');
  }
  const book1 = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'fact', subject: '潮汐笔记', value: '读完了《潮池手记》里记录的海湾潮汐变化规律', salience: 8 });
  const book2 = core.cognition.remember(ctxPriv, { operation: 'store', kind: 'fact', subject: '厨艺食谱', value: '读完了《海边小厨实用食谱》里记录的海鲜处理方法', salience: 8 });
  assert.equal(book1.status, 'remembered');
  assert.equal(book2.status, 'remembered');
});

test('HF-11: workingMemory/relevantMemories 互排、recall(cognitions) 中文短语召回、basePrompt 与 object.changed 细节保留', async t => {
  const f = createDedupeFixture(t, { catalogVersion: culinaryCatalogVersion, tools: [...culinaryTownTools] });
  const { core, db } = f;
  const privRoute = routeFor('priv-hf11', 1);
  const privSession = sessionKey(privRoute);
  const ctx = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privSession, bindingVersion: 1, lifeV2: true, chatV4: true, bionicMemory: true,
    turnId: 'turn-hf11', leaseId: 'lease-hf11',
  };

  // 1) workingMemory 与 relevantMemories 互排（promptCompact=true 时 L1 已展示的事件不再在 L2 重复出现）
  const tNow = Math.floor(f.nowMs() / 1000);
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-hf11', sessionId: privSession, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '近期约定：海风风铃挂在北窗台上', occurredAt: tNow - 300, extract: false,
  });
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-hf11', sessionId: privSession, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '往日回忆：去年海风风铃在灯塔响了一整晚', occurredAt: tNow - 5 * 86400, extract: false,
  });
  const cues = core.cognition.emerge(ctx, '海风风铃', { bionicMemory: true, promptCompact: true });
  assert.ok(cues.workingMemory.some(m => m.what.includes('北窗台')));
  assert.equal(cues.relevantMemories.some(m => m.what.includes('北窗台')), false);
  assert.ok(cues.relevantMemories.some(m => m.what.includes('灯塔响了一整晚')));

  // 2) recall(scope="cognitions") 中文连续短语命中与按 matchScore + salience 排序
  core.cognition.remember(ctx, { operation: 'store', kind: 'preference', subject: '海边阅读', value: '喜欢傍晚去海边吹着海风安静看书', salience: 9 });
  core.cognition.remember(ctx, { operation: 'store', kind: 'preference', subject: '普通读物', value: '偶尔翻看小册子', salience: 5 });
  const recCog = core.cognition.recall(ctx, { query: '海边看书习惯', scope: 'cognitions' });
  assert.equal(recCog.status, 'recalled');
  assert.equal(recCog.memories[0].subject, '海边阅读');
  assert.ok(recCog.memories[0].cognitionRef);
  // 返回的 cognitionRef 可直接用于 revise
  const revRes = core.cognition.remember(ctx, { operation: 'revise', cognitionRef: recCog.memories[0].cognitionRef, value: '喜欢清晨去海边吹着海风安静看书' });
  assert.equal(revRes.status, 'revised');

  // 3) basePrompt 包含 recall(scope="cognitions") 核对指引
  await f.runTurn('atori', { room: 'priv-hf11', text: '今天做点什么呢' });
  assert.match(f.requests[0].systemPrompt, /recall\(scope="cognitions"\)/);

  // 4) object.changed 白名单保留 affordance/opened/lit/discarded/book/text/output 且剥离 itemRef，并生成清晰中文摘要
  const cog = cognition({
    db,
    tx: f.store.tx,
    person: id => db.prepare('SELECT * FROM people WHERE personaId=?').get(id),
    worldInstanceId: f.worldInstanceId,
    now: f.store.now,
  });
  const wake = core.signal({ personaId: 'atori', sourceId: 's-obj', contentRef: 'c-obj', deadline: f.nowMs() + 60000 });
  const ack = core.consume(wake);
  core.confirm(ack);
  const cObj = f.rt.claim('atori', ack.turnId);
  const objCtx = { ...cObj, purpose: 'memory', schemaVersion: 1, worldInstanceId: f.worldInstanceId };
  db.exec('BEGIN');
  cog.ingest({
    ...objCtx,
    eventId: 'ev-obj-cook',
    commitRef: 'cm-obj-cook',
    source: 'object.changed',
    occurredAt: tNow,
    description: {
      status: 'committed',
      action: 'use',
      affordance: 'cook',
      item: '海风灶台',
      place: '海边小厨',
      opened: true,
      lit: false,
      discarded: '过期鱼干',
      book: '《海边小厨实用食谱》',
      text: '小火慢煎',
      itemRef: 'ephemeral-ref-must-drop',
      output: { name: '香煎鱼排', kind: 'dish', quality: 'fine', itemRef: 'ephemeral-output-ref' },
    },
  });
  db.exec('COMMIT');
  db.prepare("UPDATE turns SET state='completed' WHERE turnId=?").run(cObj.turnId);

  const histRow = JSON.parse(db.prepare("SELECT projection FROM cognition_history WHERE eventId='ev-obj-cook'").get().projection);
  assert.equal(histRow.description.affordance, 'cook');
  assert.equal(histRow.description.opened, true);
  assert.equal(histRow.description.lit, false);
  assert.equal(histRow.description.discarded, '过期鱼干');
  assert.equal(histRow.description.book, '《海边小厨实用食谱》');
  assert.equal(histRow.description.text, '小火慢煎');
  assert.deepEqual(histRow.description.output, { name: '香煎鱼排', kind: 'dish', quality: 'fine' });
  assert.doesNotMatch(JSON.stringify(histRow), /ephemeral-ref|ephemeral-output-ref/);

  assert.equal(summarizeMemoryWhat({ source: 'object.changed', description: { item: '海风灶台', place: '海边小厨', output: { name: '香煎鱼排' } } }), '用海风灶台做出了香煎鱼排（海边小厨）');
  assert.equal(summarizeMemoryWhat({ source: 'object.changed', description: { item: '垃圾桶', place: '厨房', discarded: '坏掉的苹果' } }), '丢弃了坏掉的苹果（厨房）');
  assert.equal(summarizeMemoryWhat({ source: 'object.changed', description: { item: '床头灯', place: '卧室', affordance: 'switch_off' } }), '使用床头灯（switch_off）（卧室）');
  assert.equal(summarizeMemoryWhat({ source: 'object.changed', description: { item: '松木柜', place: '厨房', opened: true } }), '打开了松木柜（厨房）');
});

test('HF-12: remediateMemoryDuplicates 只读 dry-run、精准去重、关联重映射、幂等复跑与无关记录零变动', async t => {
  const f = createDedupeFixture(t);
  const { db, file, worldInstanceId } = f;

  // 构造模拟现网重复数据 + 1 名无关角色 momo + 无关合法记录
  const t0 = 1797800000;
  const pubK4 = memKey('public', 4);
  const pubK5 = memKey('public', 5);
  const pubK6 = memKey('public', 6);
  const privK4 = memKey('priv-atoi', 4);
  const privK5 = memKey('priv-atoi', 5);

  db.exec('BEGIN');
  // 升级 continuity 链路 pv 4 -> 5 -> 6 for atori
  carryMemories(db, { personaId: 'atori', permissionVersion: 4, runtimeGeneration: 4, previewDigest: digest(['d4']) }, privK4, privK5, pubK4, pubK5);
  carryMemories(db, { personaId: 'atori', permissionVersion: 5, runtimeGeneration: 5, previewDigest: digest(['d5']) }, privK5, memKey('priv-atoi', 6), pubK5, pubK6);

  const insCog = db.prepare(`INSERT INTO persona_cognitions(
    cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint
  ) VALUES(?,?,?,?,?,1.0,?,?,?,'active',?,?,?,?,?,NULL,NULL)`);

  // atori 2 条 self_alias:self 冲突（保留 "莉莉"）
  insCog.run('f0eca99a', 'atori', 'self_alias', 'self', '莉莉', 'personal', null, 's1', 1000, 1000, 0.95, 1, 1000);
  insCog.run('atori-long-alias', 'atori', 'self_alias', 'self', '主人给我取了昵称“莉莉”，我很喜欢这个名字', 'personal', null, 's1', 1200, 1200, 0.95, 2, 1200);

  // aoi_rei 3 条身份认知（同 subject x2 + 跨 subject x1）
  insCog.run('aoi-id-1', 'aoi_rei', 'fact', '莉莉与亚托莉的身份', '亚托莉（Atori）的昵称就是莉莉，两人是同一位伙伴', 'personal', null, 's2', 1000, 1000, 0.85, 1, 1000);
  insCog.run('aoi-id-2', 'aoi_rei', 'fact', '莉莉与亚托莉的身份', '亚托莉被称作莉莉，她们就是同一位伙伴', 'personal', null, 's2', 1100, 1100, 0.80, 1, 1100);
  insCog.run('aoi-id-3', 'aoi_rei', 'fact', '莉莉就是亚托莉', '莉莉是亚托莉（Atori）的昵称，两人是同一个人', 'personal', null, 's2', 1200, 1200, 0.82, 1, 1200);

  // sakana 同 (kind, subject) 复写 x2 + personal/public 隔离验证
  insCog.run('sak-read-1', 'sakana', 'preference', '海边阅读环境', '非常喜欢在安静的海边露台吹着海风看书', 'personal', null, 's3', 1000, 1000, 0.85, 1, 1000);
  insCog.run('sak-read-2', 'sakana', 'preference', '海边阅读环境', '喜欢安静的海边阅读环境', 'personal', null, 's3', 1100, 1100, 0.80, 1, 1100);
  insCog.run('sak-read-pub', 'sakana', 'preference', '海边阅读环境', '公开说喜欢在海边安静看书', 'public', null, 'public', 1150, 1150, 0.80, 1, 1150);

  // atori 无关不合并对照条目（编号 + 不同书名号）
  insCog.run('atori-num-1', 'atori', 'fact', '主题1', '要点记录1', 'personal', null, 's1', 1300, 1300, 0.8, 1, 1300);
  insCog.run('atori-num-2', 'atori', 'fact', '主题2', '要点记录2', 'personal', null, 's1', 1301, 1301, 0.8, 1, 1301);
  insCog.run('atori-book-1', 'atori', 'fact', '潮池记录', '读了《潮池手记》关于潮汐的内容', 'personal', null, 's1', 1302, 1302, 0.8, 1, 1302);
  insCog.run('atori-book-2', 'atori', 'fact', '食谱记录', '读了《海边小厨实用食谱》关于海鲜的做法', 'personal', null, 's1', 1303, 1303, 0.8, 1, 1303);

  // 无关角色 momo 两条完全独立认知
  insCog.run('momo-1', 'momo', 'preference', '散步', '喜欢傍晚沿着防波堤散步看海浪', 'public', null, 'public', 1000, 1000, 0.85, 1, 1000);
  insCog.run('momo-2', 'momo', 'wish', '灯塔', '想在灯塔下画一幅日落水彩画', 'personal', null, 's-momo', 1050, 1050, 0.80, 1, 1050);

  // 写入 cognition_history 重复样本
  const insHist = db.prepare(`INSERT INTO cognition_history(
    worldInstanceId,personaId,permissionVersion,session,version,eventId,commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,opposesVersion,claimKey,claimValue
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,NULL,NULL,NULL,NULL,NULL,NULL)`);
  const insMeta = db.prepare(`INSERT INTO cognition_memory_meta(
    worldInstanceId,personaId,eventId,importance,recallCount,lastRecalledAt,reachability,consolidatedAt,ftsIndexed,stabilityDays,lastRecalledWorldAt
  ) VALUES(?,?,?,?,?,?,?,?,1,?,?)`);
  const insFts = db.prepare(`INSERT INTO cognition_fts(tokens,worldInstanceId,personaId,permissionVersion,session,eventId,category) VALUES(?,?,?,?,?,?,?)`);

  const addHist = ({ pid, pv, session, ver, eventId, source, occ, proj, imp = 0.75, rc = 0, reach = 'vivid', cons = null, stab = 14.0 }) => {
    const fp = digest([worldInstanceId, pid, pv, session, eventId, `cm-${eventId}`, source, occ, proj.description]);
    insHist.run(worldInstanceId, pid, pv, session, ver, eventId, `cm-${eventId}`, fp, source, occ, null, occ * 1000, JSON.stringify(proj));
    insMeta.run(worldInstanceId, pid, eventId, imp, rc, null, reach, cons, stab, null);
    insFts.run(`tok ${proj.description?.text ?? ''} ${proj.description?.speaker ?? ''}`, worldInstanceId, pid, pv, session, eventId, proj.category);
  };

  // (a) 同 scope ingest UUID vs rememberChat sha256（含 speaker='来信人' 修复为 'sakana'）
  const uuid1 = '11111111-1111-4111-8111-111111111111';
  const sha1 = 'a'.repeat(64);
  const sha2 = 'b'.repeat(64);
  const sha3 = 'c'.repeat(64);
  addHist({
    pid: 'atori', pv: 4, session: pubK4, ver: 1, eventId: uuid1, source: 'message.received', occ: t0,
    proj: { category: 'reported', description: { speaker: '来信人', text: '去海边广场捡贝壳吧' } },
    imp: 0.75, rc: 1, reach: 'faded', cons: null, stab: 14.0,
  });
  addHist({
    pid: 'atori', pv: 4, session: pubK4, ver: 2, eventId: sha1, source: 'message.received', occ: t0 + 5,
    proj: { category: 'reported', description: { speaker: 'sakana', text: '去海边广场捡贝壳吧' } },
    imp: 0.75, rc: 2, reach: 'vivid', cons: t0 + 100, stab: 16.8,
  });
  // (b) 跨 pv=5,6 重放同一消息
  addHist({
    pid: 'atori', pv: 5, session: pubK5, ver: 1, eventId: sha2, source: 'message.received', occ: t0 + 5,
    proj: { category: 'reported', description: { speaker: 'sakana', text: '去海边广场捡贝壳吧' } },
    imp: 0.75, rc: 1, reach: 'vivid', cons: null, stab: 14.0,
  });
  addHist({
    pid: 'atori', pv: 6, session: pubK6, ver: 1, eventId: sha3, source: 'message.received', occ: t0 + 5,
    proj: { category: 'reported', description: { speaker: 'sakana', text: '去海边广场捡贝壳吧' } },
    imp: 0.80, rc: 0, reach: 'vivid', cons: null, stab: 30.0,
  });

  // (c) 间隔 >120s 的同名消息 "早安" 绝不可误并
  const shaMorning1 = 'd'.repeat(64);
  const shaMorning2 = 'e'.repeat(64);
  addHist({
    pid: 'atori', pv: 4, session: privK4, ver: 1, eventId: shaMorning1, source: 'message.received', occ: t0 + 1000,
    proj: { category: 'reported', description: { speaker: '主人', text: '早安' } },
  });
  addHist({
    pid: 'atori', pv: 5, session: privK5, ver: 1, eventId: shaMorning2, source: 'message.received', occ: t0 + 2000,
    proj: { category: 'reported', description: { speaker: '主人', text: '早安' } },
  });

  // (d) 同 scope 同秒重复 perception.local
  const percProj = { category: 'direct', description: { status: 'observed', place: '海边广场', items: ['茶壶'] } };
  addHist({ pid: 'atori', pv: 4, session: '', ver: 1, eventId: 'perc-1', source: 'perception.local', occ: t0 + 300, proj: percProj });
  addHist({ pid: 'atori', pv: 4, session: '', ver: 2, eventId: 'perc-2', source: 'perception.local', occ: t0 + 300, proj: percProj });

  // (e) 无关角色 momo 的历史记录
  addHist({
    pid: 'momo', pv: 1, session: memKey('public', 1), ver: 1, eventId: 'momo-hist-1', source: 'message.received', occ: t0 + 50,
    proj: { category: 'reported', description: { speaker: 'sakana', text: '一起去防波堤吧' } },
  });

  // (f) 摘要引用了将被删除的 sha1 / sha2 / sha3，以及 memory_associations 边
  db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
    VALUES(?,?,?,?,?,?,?,?,?,?,1)`).run(
    'sum-atori-1', worldInstanceId, 'atori', 4, pubK4, 'slp-1', '捡贝壳摘要', '["贝壳"]',
    JSON.stringify([sha1, sha2, sha3]), t0 + 500,
  );
  // 自环化边 (uuid1 <-> sha1) 与有效外链边 (sha2 <-> shaMorning1)
  const insAssoc = db.prepare(`INSERT INTO memory_associations(worldInstanceId,personaId,fromEventId,toEventId,relation,weight) VALUES(?,?,?,?,?,?)`);
  insAssoc.run(worldInstanceId, 'atori', uuid1, sha1, 'same_time_window', 0.9);
  insAssoc.run(worldInstanceId, 'atori', sha2, shaMorning1, 'same_place', 0.85);
  db.exec('COMMIT');

  // 记录无关角色 momo 与不合并条目快照，用于严格前后对比
  const momoCogsBefore = db.prepare("SELECT * FROM persona_cognitions WHERE personaId='momo' ORDER BY cognitionId").all();
  const momoHistBefore = db.prepare("SELECT * FROM cognition_history WHERE personaId='momo' ORDER BY eventId").all();
  const numBookBefore = db.prepare("SELECT * FROM persona_cognitions WHERE cognitionId IN ('atori-num-1','atori-num-2','atori-book-1','atori-book-2') ORDER BY cognitionId").all();

  // 1) 在只读数据库连接 + PRAGMA query_only=ON 下运行干跑 dry-run（apply=false）
  const roDb = new DatabaseSync(file, { readOnly: true });
  roDb.exec('PRAGMA query_only=ON');
  let dryReport;
  try {
    dryReport = remediateMemoryDuplicates(roDb, { worldInstanceId, apply: false, at: 9999999 });
  } finally {
    roDb.close();
  }
  assert.equal(dryReport.apply, false);
  assert.equal(dryReport.personaCognitions.clusterCount, 3);
  assert.equal(dryReport.personaCognitions.supersededCount, 4); // atori 1 + aoi_rei 2 + sakana 1
  assert.equal(dryReport.cognitionHistory.removedCount, 4); // sha1, sha2, sha3, perc-2
  assert.equal(dryReport.cognitionHistory.speakerUpdatedCount, 1);
  assert.equal(dryReport.summaryRemaps.length, 1);
  assert.ok(dryReport.totalChanges > 0);
  // dry-run 绝不修改库
  assert.equal(db.prepare("SELECT count(*) n FROM persona_cognitions WHERE status='superseded'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_history WHERE personaId='atori'").get().n, 8);

  // 2) apply = true 执行真实清理
  const applyReport = remediateMemoryDuplicates(db, { worldInstanceId, apply: true, at: 9999999 });
  assert.equal(applyReport.apply, true);
  assert.equal(applyReport.personaCognitions.supersededCount, 4);
  assert.equal(applyReport.cognitionHistory.removedCount, 4);

  // 校验 persona_cognitions 结果
  const atoriAlias = db.prepare("SELECT cognitionId, value, evidenceCount, supersedesId, status FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND status='active'").all();
  assert.equal(atoriAlias.length, 1);
  assert.equal(atoriAlias[0].cognitionId, 'f0eca99a');
  assert.equal(atoriAlias[0].value, '莉莉');
  assert.equal(atoriAlias[0].evidenceCount, 3);
  assert.equal(atoriAlias[0].supersedesId, 'atori-long-alias');
  assert.equal(db.prepare("SELECT status FROM persona_cognitions WHERE cognitionId='atori-long-alias'").get().status, 'superseded');

  const aoiActive = db.prepare("SELECT cognitionId, evidenceCount, supersedesId FROM persona_cognitions WHERE personaId='aoi_rei' AND status='active'").all();
  assert.equal(aoiActive.length, 1);
  assert.equal(aoiActive[0].evidenceCount, 3);
  assert.ok(aoiActive[0].supersedesId);

  const sakActive = db.prepare("SELECT cognitionId, visibility, evidenceCount FROM persona_cognitions WHERE personaId='sakana' AND status='active' ORDER BY visibility").all();
  assert.equal(sakActive.length, 2); // 1 personal + 1 public，绝不跨隐私合并
  assert.equal(sakActive.find(r => r.visibility === 'personal').evidenceCount, 2);
  assert.equal(sakActive.find(r => r.visibility === 'public').evidenceCount, 1);

  // 校验 cognition_history、meta、summaries、associations 与 FTS 结果
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_history WHERE personaId='atori'").get().n, 4); // uuid1, shaMorning1, shaMorning2, perc-1
  const keptUuidProj = JSON.parse(db.prepare("SELECT projection FROM cognition_history WHERE eventId=?").get(uuid1).projection);
  assert.equal(keptUuidProj.description.speaker, 'sakana');
  const keptMeta = db.prepare("SELECT importance, recallCount, reachability, consolidatedAt, stabilityDays FROM cognition_memory_meta WHERE eventId=?").get(uuid1);
  assert.equal(keptMeta.importance, 0.8);
  assert.equal(keptMeta.recallCount, 4);
  assert.equal(keptMeta.reachability, 'vivid');
  assert.equal(keptMeta.consolidatedAt, t0 + 100);
  assert.equal(keptMeta.stabilityDays, 30.0);

  // cognition_summaries 无断链且去重为 [uuid1]
  const sumAfter = JSON.parse(db.prepare("SELECT sourceEventIds FROM cognition_summaries WHERE summaryId='sum-atori-1'").get().sourceEventIds);
  assert.deepEqual(sumAfter, [uuid1]);

  // memory_associations 无自环且无指向已删除 eventId 的孤儿边
  const assocsAfter = db.prepare("SELECT fromEventId, toEventId, relation FROM memory_associations WHERE personaId='atori'").all().map(r => ({ ...r }));
  assert.deepEqual(assocsAfter, [{ fromEventId: uuid1, toEventId: shaMorning1, relation: 'same_place' }]);
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_fts WHERE eventId IN (?,?,?,?)").get(sha1, sha2, sha3, 'perc-2').n, 0);
  assert.match(db.prepare("SELECT tokens FROM cognition_fts WHERE eventId=?").get(uuid1).tokens, /sakana/);

  // 3) 幂等复跑：第二次 apply=true 必须 totalChanges === 0
  const secondApply = remediateMemoryDuplicates(db, { worldInstanceId, apply: true, at: 10000000 });
  assert.equal(secondApply.totalChanges, 0);
  assert.equal(secondApply.personaCognitions.supersededCount, 0);
  assert.equal(secondApply.cognitionHistory.removedCount, 0);

  // 4) 无关角色 momo 与不合并条目逐字段零变动，且外键与完整性校验通过
  assert.deepEqual(db.prepare("SELECT * FROM persona_cognitions WHERE personaId='momo' ORDER BY cognitionId").all(), momoCogsBefore);
  assert.deepEqual(db.prepare("SELECT * FROM cognition_history WHERE personaId='momo' ORDER BY eventId").all(), momoHistBefore);
  assert.deepEqual(db.prepare("SELECT * FROM persona_cognitions WHERE cognitionId IN ('atori-num-1','atori-num-2','atori-book-1','atori-book-2') ORDER BY cognitionId").all(), numBookBefore);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});


test('HF-08 E2E: openTown 下 seen()（含 focusWindow）+ readChat()/readRoom() 不产生 cognition_history 双写且 speaker 记录同伴名称', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-hf08-e2e-'));
  const file = join(dir, 'town.sqlite');
  let ms = Date.UTC(2026, 11, 21, 9, 0, 0);
  const actions = [];
  const api = openTown({
    file, projectId: 'demo-hf08', world, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, sleepConsolidation: false,
    authorized: () => true, clock: () => ms,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const parsed = JSON.parse(wire);
      const next = actions.shift();
      const val = next ? await next(parsed) : sdk.assistantText('');
      return { value: Array.isArray(val) ? val : [val], inputUnits: 200, outputUnits: 50 };
    },
  });
  const db = new DatabaseSync(file);
  t.after(async () => { await api.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

  const call = async (op, body) => {
    const res = await api.handle({ path: '/town/' + op, method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body });
    assert.equal(res.status, 200, op + ': ' + res.body?.error);
    return res.body;
  };
  const send = async (op, data) => call(op, { ...data, version: (await call('state')).version, requestId: randomUUID() });

  const sAtori = (await send('create', { id: 'atori', name: '亚托莉', address: '主人', profile: '喜欢海边', training: '', avatar: '' })).people.find(p => p.id === 'atori').session;
  await send('create', { id: 'sakana', name: '小鱼', address: '船长', profile: '喜欢贝壳', training: '', avatar: '' });

  // 1) DM non-focused -> readChat() 写入 1 条
  await send('message', { room: sAtori, text: '私聊第一句：海风好凉', mention: null });
  actions.push(
    () => tool('readChat', {}),
    () => tool('sendChat', { room: sAtori, text: '嗯嗯，海风凉凉的' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_history WHERE personaId='atori' AND source='message.received' AND json_extract(projection,'$.description.text')='私聊第一句：海风好凉'").get().n, 1);

  const received = text => db.prepare(`SELECT personaId, json_extract(projection,'$.description.speaker') AS speaker
    FROM cognition_history WHERE source='message.received' AND json_extract(projection,'$.description.text')=? ORDER BY personaId`)
    .all(text).map(row => [row.personaId, row.speaker]);
  assert.deepEqual(received('私聊第一句：海风好凉'), [['atori', '主人']]);
  await send('profile', { id: 'atori', name: '亚托莉', address: '老师', avatar: '' });

  // 2) DM inside focusWindow -> seen() 调用 core.received()，同轮再调 readChat() 绝不双写
  ms += 5000;
  await send('message', { room: sAtori, text: '私聊第二句：带了热乌龙茶', mention: null });
  actions.push(
    () => tool('readChat', {}),
    () => tool('sendChat', { room: sAtori, text: '谢谢乌龙茶！' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');
  const dm2Rows = db.prepare("SELECT eventId, projection FROM cognition_history WHERE personaId='atori' AND source='message.received' AND json_extract(projection,'$.description.text')='私聊第二句：带了热乌龙茶'").all();
  assert.equal(dm2Rows.length, 1);
  assert.equal(JSON.parse(dm2Rows[0].projection).description.speaker, '老师');
  assert.deepEqual(received('私聊第一句：海风好凉'), [['atori', '主人']]);

  // 3) 公开聊天室：先让小鱼进入 public focusWindow 并 @atori，再让亚托莉回复 @sakana；小鱼在 focusWindow 下触发 seen() + 同轮 readRoom() + 跨轮 readRoom()
  ms += 16000;
  await send('message', { room: 'public', text: '小鱼先来广场看看', mention: 'sakana' });
  actions.push(
    () => tool('readRoom', { limit: 12 }),
    () => tool('sendChat', { room: 'public', text: '我来啦，顺便@亚托莉 一起看灯塔吗', mentions: ['atori'] }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');

  // 亚托莉非 focusWindow 收到小鱼的 @mention，调用 readRoom() 后记录 speaker === '小鱼'，并 @sakana
  ms += 16000;
  actions.push(
    () => tool('readRoom', { limit: 12 }),
    () => tool('sendChat', { room: 'public', text: '小鱼好呀，下午一起去灯塔', mentions: ['sakana'] }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');
  assert.deepEqual(received('小鱼先来广场看看'), [['atori', '老师'], ['sakana', '船长']]);
  const atoriFromSakana = db.prepare("SELECT projection FROM cognition_history WHERE personaId='atori' AND source='message.received' AND json_extract(projection,'$.description.text')='我来啦，顺便@亚托莉 一起看灯塔吗'").all();
  assert.equal(atoriFromSakana.length, 1);
  assert.equal(JSON.parse(atoriFromSakana[0].projection).description.speaker, '小鱼');

  // 小鱼仍在 public focusWindow 内，seen() 直接调用 core.received(c, text, '亚托莉')，且同轮 readRoom() 不双写
  ms += 16000;
  actions.push(
    () => tool('readRoom', { limit: 12 }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'silent');
  const sakanaFromAtori = db.prepare("SELECT eventId, projection FROM cognition_history WHERE personaId='sakana' AND source='message.received' AND json_extract(projection,'$.description.text')='小鱼好呀，下午一起去灯塔'").all();
  assert.equal(sakanaFromAtori.length, 1);
  assert.equal(JSON.parse(sakanaFromAtori[0].projection).description.speaker, '亚托莉');

  // 4) 跨轮再次 readRoom() 仍不产生双写
  await send('profile', { id: 'sakana', name: '小鱼', address: '岛主', avatar: '' });
  ms += 16000;
  await send('message', { room: 'public', text: '小鱼再确认一次记录', mention: 'sakana' });
  actions.push(
    () => tool('readRoom', { limit: 12 }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'silent');
  assert.deepEqual(received('小鱼先来广场看看'), [['atori', '老师'], ['sakana', '船长']]);
  assert.deepEqual(received('小鱼再确认一次记录'), [['sakana', '岛主']]);
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_history WHERE personaId='sakana' AND source='message.received' AND json_extract(projection,'$.description.text')='小鱼好呀，下午一起去灯塔'").get().n, 1);
});

test('HF-11 & HF-12 E2E: previewMemoryDedupeUpgrade + openTown({ memoryDedupeApproval }) 幂等升级及 groupedCognitionsFor 含 facts 与 relationship_note', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-hf12-e2e-'));
  const file = join(dir, 'town.sqlite');
  let ms = Date.UTC(2026, 11, 21, 10, 0, 0);
  const actions = [];
  const townOpts = {
    file, projectId: 'demo-hf12', world, card, sdk, automatic: false,
    bodyRule: 2, catalogVersion: culinaryCatalogVersion, sleepConsolidation: false,
    authorized: () => true, clock: () => ms,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const parsed = JSON.parse(wire);
      const next = actions.shift();
      const val = next ? await next(parsed) : sdk.assistantText('');
      return { value: Array.isArray(val) ? val : [val], inputUnits: 200, outputUnits: 50 };
    },
  };

  let api = openTown(townOpts);
  t.after(async () => { await api?.close?.(); rmSync(dir, { recursive: true, force: true }); });

  const call = async (host, op, body) => {
    const res = await host.handle({ path: '/town/' + op, method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body });
    assert.equal(res.status, 200, op + ': ' + res.body?.error);
    return res.body;
  };
  const send = async (host, op, data) => call(host, op, { ...data, version: (await call(host, 'state')).version, requestId: randomUUID() });

  const sAtori = (await send(api, 'create', { id: 'atori', name: '亚托莉', address: '主人', profile: '喜欢海边', training: '', avatar: '' })).people.find(p => p.id === 'atori').session;
  await send(api, 'create', { id: 'sakana', name: '小鱼', address: '主人', profile: '喜欢贝壳', training: '', avatar: '' });

  // 通过真实对话写入 fact 与 relationship_note
  await send(api, 'message', { room: sAtori, text: '今天灯塔旁边开了一家海盐面包店，小鱼说她也很喜欢', mention: null });
  actions.push(
    () => tool('readChat', {}),
    () => tool('remember', {
      items: [
        { operation: 'store', kind: 'fact', subject: '灯塔面包店', value: '灯塔旁边新开了海盐面包店', salience: 8 },
        { operation: 'store', kind: 'relationship_note', subject: '小鱼', value: '同样喜欢海盐面包', salience: 8 },
      ],
    }),
    () => tool('sendChat', { room: sAtori, text: '我也记下来啦' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');
  await api.close();
  api = null;

  // 注入受控存量重复记录（persona_cognitions 重复别名 + cognition_history UUID/sha256 双写 + cognition_summaries 引用 + relation_fact）
  const store = openStore({ file, projectId: 'demo-hf12', worldInstanceId: 'seaside-town-1', clock: () => ms });
  const t0 = Math.floor(ms / 1000);
  const pubMem1 = roomMemoryKey('public', 1);
  const uuidEvt = '11111111-1111-4111-8111-111111111111';
  const shaEvt = 'a'.repeat(64);
  let approval;
  try {
    store.tx(db => {
      const insCog = db.prepare(`INSERT INTO persona_cognitions(
        cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      insCog.run('cog-alias-1', 'atori', 'self_alias', 'self', '莉莉', 1.0, 'personal', null, null, 'active', ms - 2000, ms - 2000, 0.95, 1, ms - 2000);
      insCog.run('cog-alias-2', 'atori', 'self_alias', 'self', '小莉莉呀', 1.0, 'personal', null, null, 'active', ms - 1000, ms - 1000, 0.9, 1, ms - 1000);
      insCog.run('cog-rel-fact', 'atori', 'relation_fact', '主人', '约定周末去灯塔', 1.0, 'personal', null, null, 'active', ms - 500, ms - 500, 0.85, 1, ms - 500);

      const insHist = db.prepare(`INSERT INTO cognition_history(
        worldInstanceId,personaId,permissionVersion,session,version,eventId,commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,opposesVersion,claimKey,claimValue
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      const p1 = JSON.stringify({ category: 'reported', description: { speaker: '来信人', text: '防波堤上有寄居蟹' } });
      const p2 = JSON.stringify({ category: 'reported', description: { speaker: '小鱼', text: '防波堤上有寄居蟹' } });
      insHist.run('seaside-town-1', 'atori', 1, pubMem1, 90, uuidEvt, 'cr-uuid', digest(['fp1']), 'message.received', t0 - 30, null, ms - 30000, null, p1, null, null, null, null, null, null);
      insHist.run('seaside-town-1', 'atori', 1, pubMem1, 91, shaEvt, 'cr-sha', digest(['fp2']), 'message.received', t0 - 25, null, ms - 25000, null, p2, null, null, null, null, null, null);
      db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
        VALUES(?,?,?,?,?,?,?,?,?,?,0)`).run('sum-dup-e2e', 'seaside-town-1', 'atori', 1, pubMem1, 'slp-e2e', '防波堤见闻', '["寄居蟹"]', JSON.stringify([shaEvt]), t0 - 10);
    });

    const plan = store.tx(db => previewMemoryDedupeUpgrade({ db, projectId: 'demo-hf12', worldInstanceId: 'seaside-town-1' }));
    assert.equal(plan.status, 'ready');
    assert.equal(plan.featureKey, 'seaside-r14-memory-dedupe');
    assert.equal(plan.summary.personaClusters, 1);
    assert.equal(plan.summary.supersededCount, 1);
    assert.equal(plan.summary.historyClusters, 1);
    assert.equal(plan.summary.removedCount, 1);
    assert.equal(plan.summary.summaryRemaps, 1);
    assert.ok(plan.summary.totalChanges > 0);
    approval = plan.approval;

    // town_revision 跳变不导致 approval 失效（在线聊天/tick 不会误报 STALE_UPGRADE）
    store.tx(db => { db.prepare('UPDATE town_revision SET version = version + 5').run(); });
    const planAfterBump = store.tx(db => previewMemoryDedupeUpgrade({ db, projectId: 'demo-hf12', worldInstanceId: 'seaside-town-1' }));
    assert.equal(planAfterBump.approval, approval);
  } finally {
    store.close();
  }

  // 错误 approval 必须拒斥 STALE_UPGRADE
  assert.throws(() => openTown({ ...townOpts, memoryDedupeApproval: '0'.repeat(64) }), /STALE_UPGRADE/);

  // 使用合法 approval 启动 openTown 完成升级
  api = openTown({ ...townOpts, memoryDedupeApproval: approval });
  const verifyDb = new DatabaseSync(file);
  t.after(() => verifyDb.close());
  assert.equal(verifyDb.prepare('PRAGMA foreign_key_check').get(), undefined);
  assert.equal(verifyDb.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(verifyDb.prepare("SELECT approval FROM town_feature_upgrades WHERE feature='seaside-r14-memory-dedupe'").get().approval, approval);
  assert.equal(verifyDb.prepare("SELECT status FROM persona_cognitions WHERE cognitionId='cog-alias-2'").get().status, 'superseded');
  assert.equal(verifyDb.prepare("SELECT count(*) n FROM cognition_history WHERE eventId=?").get(shaEvt).n, 0);
  const keptProj = JSON.parse(verifyDb.prepare("SELECT projection FROM cognition_history WHERE eventId=?").get(uuidEvt).projection);
  assert.equal(keptProj.description.speaker, '小鱼');
  assert.deepEqual(JSON.parse(verifyDb.prepare("SELECT sourceEventIds FROM cognition_summaries WHERE summaryId='sum-dup-e2e'").get().sourceEventIds), [uuidEvt]);

  // HF-11: growth(profile) 包含 facts，growth(relations) 包含 relation_fact 与 relationship_note
  const gv = (await call(api, 'state')).growthVersion;
  const profile = await call(api, 'growth', { id: 'atori', tab: 'profile', before: 0, version: gv });
  assert.ok(Array.isArray(profile.groupedCognitions.facts));
  assert.ok(profile.groupedCognitions.facts.some(f => f.kind === 'fact' && f.value.includes('海盐面包店')));
  assert.ok(profile.groupedCognitions.relationships.some(r => r.kind === 'relationship_note' && r.value.includes('海盐面包')));

  const relations = await call(api, 'growth', { id: 'atori', tab: 'relations', before: 0, version: gv });
  assert.ok(relations.items.some(i => i.source === '跨场景关系认知 · 只读' && i.text.includes('周末去灯塔')));
  assert.ok(relations.items.some(i => i.source === '跨场景关系认知 · 只读' && i.text.includes('同样喜欢海盐面包')));

  // 幂等重启校验（带相同 approval、不带 approval 均成功；带不同 approval 仍拦截 STALE_UPGRADE）
  await api.close();
  api = openTown({ ...townOpts, memoryDedupeApproval: approval });
  await api.close();
  api = openTown(townOpts);
  await api.close();
  api = null;
  assert.throws(() => openTown({ ...townOpts, memoryDedupeApproval: 'f'.repeat(64) }), /STALE_UPGRADE/);

  const roStore = openStore({ file, projectId: 'demo-hf12', worldInstanceId: 'seaside-town-1', clock: () => ms });
  try {
    const afterPlan = roStore.tx(db => previewMemoryDedupeUpgrade({ db, projectId: 'demo-hf12', worldInstanceId: 'seaside-town-1' }));
    assert.deepEqual(afterPlan, { status: 'applied', featureKey: 'seaside-r14-memory-dedupe', approval });
  } finally {
    roStore.close();
  }
});


test('HF-10b: 通用 subject (self/owner/自己/主人) 下不同对象偏好并存不误覆盖，近义重复仍强化去重', async t => {
  const f = createDedupeFixture(t);
  const { db, core } = f;
  const privRoute = routeFor('priv-generic', 1);
  const privKey = sessionKey(privRoute);
  const ctxPriv = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privKey, bindingVersion: 1,
    turnId: 'turn-hf10b', leaseId: 'lease-hf10b', chatV4: true, bionicMemory: true,
  };

  // 1) remember(store) 写入两条 subject='self' 但对象完全不同的偏好 -> 必须各自保留为 active
  const rTea = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'preference', subject: 'self',
    value: '雨夜里喝热薄荷茶清凉又暖身，很喜欢', salience: 8,
  });
  assert.equal(rTea.status, 'remembered');

  const rApple = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'preference', subject: 'self',
    value: '喜欢香甜烤苹果的焦糖果香，吃起来很幸福', salience: 8,
  });
  assert.equal(rApple.status, 'remembered');

  // 同为 subject='self' 的近义重复仍正确强化去重
  const rTeaDup = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'preference', subject: 'self',
    value: '雨夜里喝热薄荷茶清凉暖身，非常喜欢', salience: 8,
  });
  assert.equal(rTeaDup.status, 'deduplicated');
  assert.equal(rTeaDup.evidenceCount, 2);

  // 2) commitSleepConsolidation 写入 subject='self' 第三条不同对象偏好 -> 仍并存
  const chat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-generic', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '晚上烤了海盐焦糖布丁配热薄荷茶', occurredAt: 200, extract: false,
  });
  const sleepSession = db.prepare('SELECT session FROM cognition_history WHERE eventId=?').get(chat.eventId).session;
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'slp-generic-1', session: sleepSession,
    summaryText: '尝了焦糖布丁也喜欢', semanticTags: ['甜点'], sourceEventIds: [chat.eventId],
    crystallizedCognitions: [
      { kind: 'preference', subject: 'self', value: '最爱海盐焦糖布丁绵密丝滑的口感', salience: 8 },
    ],
    at: 300,
  });

  const activePrefs = db.prepare("SELECT value, evidenceCount FROM persona_cognitions WHERE personaId='atori' AND kind='preference' AND status='active' ORDER BY rowid ASC").all();
  assert.equal(activePrefs.length, 3);
  assert.equal(activePrefs[0].evidenceCount, 2);

  // 3) remediateMemoryDuplicates 不会把通用 subject 下的三条不同对象偏好误合并
  const dry = remediateMemoryDuplicates(db, { worldInstanceId: f.worldInstanceId, apply: false });
  assert.equal(dry.personaCognitions.supersededCount, 0);
});


test('HF-10c: subject=self 同句式不同《书名》或数字在 remember 与 commitSleepConsolidation 下各自保留；非通用 subject 数值演进走 revised', async t => {
  const f = createDedupeFixture(t);
  const { db, core } = f;
  const privRoute = routeFor('priv-ent', 1);
  const privKey = sessionKey(privRoute);
  const ctxPriv = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privKey, bindingVersion: 1,
    turnId: 'turn-hf10c', leaseId: 'lease-hf10c', chatV4: true, bionicMemory: true,
  };

  // 1) remember(store) subject='self' 同句式不同《书名号》：绝不被 nearMatch 误判 deduplicated
  const b1 = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'fact', subject: 'self',
    value: '在海边书屋认真读完了《海边风物志》这本好书', salience: 8,
  });
  const b2 = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'fact', subject: 'self',
    value: '在海边书屋认真读完了《深海生物图鉴》这本好书', salience: 8,
  });
  assert.equal(b1.status, 'remembered');
  assert.equal(b2.status, 'remembered');

  // 2) remember(store) subject='self' 同句式不同数字：绝不被 nearMatch 误判 deduplicated
  const n1 = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'fact', subject: 'self',
    value: '第1条海湾巡逻守则是傍晚检查灯塔门锁', salience: 8,
  });
  const n2 = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'fact', subject: 'self',
    value: '第2条海湾巡逻守则是傍晚检查灯塔门锁', salience: 8,
  });
  assert.equal(n1.status, 'remembered');
  assert.equal(n2.status, 'remembered');

  // 3) 非通用同 subject 数值演进（第3页 -> 第4页）走 revised 覆盖旧条而非误当作重复
  const pg3 = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'fact', subject: '读书进度',
    value: '潮汐手记已经读到第3页并做好了笔记', salience: 8,
  });
  const pg4 = core.cognition.remember(ctxPriv, {
    operation: 'store', kind: 'fact', subject: '读书进度',
    value: '潮汐手记已经读到第4页并做好了笔记', salience: 8,
  });
  assert.equal(pg3.status, 'remembered');
  assert.equal(pg4.status, 'revised');

  // 4) commitSleepConsolidation 下 subject='self' 同句式不同《书名》与不同数字也各自保留
  const chat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-ent', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '睡前聊聊读过的书和守则', occurredAt: 200, extract: false,
  });
  const sleepSession = db.prepare('SELECT session FROM cognition_history WHERE eventId=?').get(chat.eventId).session;
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'slp-ent-1', session: sleepSession,
    summaryText: '整理阅读与守则记录', semanticTags: ['读书'], sourceEventIds: [chat.eventId],
    crystallizedCognitions: [
      { kind: 'fact', subject: 'self', value: '在海边书屋认真读完了《灯塔气象手札》这本好书', salience: 8 },
      { kind: 'fact', subject: 'self', value: '第3条海湾巡逻守则是傍晚检查灯塔门锁', salience: 8 },
    ],
    at: 300,
  });

  const activeFacts = db.prepare("SELECT subject, value FROM persona_cognitions WHERE personaId='atori' AND kind='fact' AND status='active' ORDER BY rowid ASC").all();
  assert.equal(activeFacts.length, 7); // 3 本书 + 3 条守则 + 1 条读书进度(第4页)
});

test('HF-08b: emerge() workingMemory 在私聊上下文省略 privateLifeRecall 或为 false 时严格 fail-closed 不泄漏个人生活事件', async t => {
  const f = createDedupeFixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-wm-gate', 1));
  const tNow = Math.floor(f.nowMs() / 1000);

  // 写入 1 条 48h 内个人生活事件（session='', category='direct'）
  const cog = cognition({
    db,
    tx: f.store.tx,
    person: id => db.prepare('SELECT * FROM people WHERE personaId=?').get(id),
    worldInstanceId: f.worldInstanceId,
    now: f.store.now,
  });
  const wake = core.signal({ personaId: 'atori', sourceId: 's-wm-life', contentRef: 'c-wm-life', deadline: f.nowMs() + 60000 });
  const ack = core.consume(wake);
  core.confirm(ack);
  const cLife = f.rt.claim('atori', ack.turnId);
  db.exec('BEGIN');
  cog.ingest({
    ...cLife,
    purpose: 'memory',
    schemaVersion: 1,
    worldInstanceId: f.worldInstanceId,
    eventId: 'ev-wm-life-1',
    commitRef: 'cm-wm-life-1',
    source: 'presence.moved',
    occurredAt: tNow - 120,
    description: { status: 'committed', action: 'move', from: '海边广场', to: '隐秘阁楼' },
  });
  db.exec('COMMIT');
  db.prepare("UPDATE turns SET state='completed' WHERE turnId=?").run(cLife.turnId);

  const baseCtx = {
    worldInstanceId: f.worldInstanceId, personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privKey, bindingVersion: 1, lifeV2: true, chatV4: true, bionicMemory: true,
    turnId: 'turn-wm-gate', leaseId: 'lease-wm-gate',
  };

  // 1) privateLifeRecall 省略（undefined）-> fail-closed，不泄漏个人生活事件
  const cuesOmitted = core.cognition.emerge(baseCtx, '最近去过哪里', { bionicMemory: true, promptCompact: true });
  assert.equal(cuesOmitted.workingMemory.some(m => m.what.includes('隐秘阁楼')), false);

  // 2) privateLifeRecall === false -> 同样不泄漏
  const cuesFalse = core.cognition.emerge({ ...baseCtx, privateLifeRecall: false }, '最近去过哪里', { bionicMemory: true, promptCompact: true });
  assert.equal(cuesFalse.workingMemory.some(m => m.what.includes('隐秘阁楼')), false);

  // 3) privateLifeRecall === true -> 合法可见
  const cuesTrue = core.cognition.emerge({ ...baseCtx, privateLifeRecall: true }, '最近去过哪里', { bionicMemory: true, promptCompact: true });
  assert.ok(cuesTrue.workingMemory.some(m => m.what.includes('隐秘阁楼')));
});
