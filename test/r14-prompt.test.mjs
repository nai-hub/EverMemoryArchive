import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { sessionKey } from '../src/runtime.mjs';
import { createPenguinPolicy } from '../src/gate.mjs';
import {
  chatCatalogVersion,
  ecologyCatalogVersion,
  sceneTownTools,
  ecologyTownTools,
} from '../src/tool-catalog.mjs';

const sdk = await import(join(
  process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js',
));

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

function setupPromptCompareFixture(t, { name, catalogVersion, tools }) {
  const dir = mkdtempSync(join(tmpdir(), `ema-r14-prompt-${name}-`));
  const file = join(dir, `${name}.sqlite`);
  const tBaseSec = Math.floor(Date.UTC(2026, 11, 20, 10, 0, 0) / 1000);
  let ms = tBaseSec * 1000;
  let worldTick = tBaseSec;
  const pubSession = sessionKey(routeFor('public', 1));
  const privRoom = 'priv-r14-01';
  const privRoute = routeFor(privRoom, 1);
  const privSession = sessionKey(privRoute);

  const store = openStore({ file, projectId: 'r14-proj', worldInstanceId: 'r14-world', clock: () => ms++ });
  const { db } = store;

  const core = openCore({
    store,
    projectId: 'r14-proj',
    worldInstanceId: 'r14-world',
    policy: createPenguinPolicy({ toolCalls: 4, turnAttempts: 5, rootAttempts: 10 }),
    personalInChat: true,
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

  core.register({ personaId: 'atori', profile: 'PROFILE_ATORI_R14_STABLE', tools, catalogVersion });
  core.register({ personaId: 'peer', profile: 'PROFILE_PEER_R14_STABLE', tools, catalogVersion });
  core.seed({
    places: [
      { id: 'plaza', name: '海边广场', neighbors: ['study'] },
      { id: 'study', name: '海景书房', neighbors: ['plaza'] },
    ],
    actors: [{ personaId: 'atori', placeId: 'plaza' }, { personaId: 'peer', placeId: 'plaza' }],
    items: [],
  });

  // 1) 完整 5 组 personaCognitions（aliases / preferencesAndTraits / relationships / wishes / facts）
  const cognitionSeed = [
    { kind: 'self_alias', subject: '自我称呼', value: '莉莉', visibility: 'public', confidence: 0.98 },
    { kind: 'owner_alias', subject: '主人称呼', value: '阿夏', visibility: 'personal', confidence: 0.98 },
    { kind: 'preference', subject: '热饮偏好', value: '喜欢加一小片柠檬的温热海盐乌龙茶', visibility: 'public', confidence: 0.92 },
    { kind: 'trait', subject: '性格特点', value: '好奇心很强，见到漂亮的贝壳和旧书会眼睛发亮', visibility: 'public', confidence: 0.9 },
    { kind: 'habit', subject: '傍晚习惯', value: '喜欢在日落时分去灯塔广场散步听潮汐声', visibility: 'public', confidence: 0.88 },
    { kind: 'relationship_note', subject: 'owner', value: '主人阿夏总是很耐心地听她分享海边见闻，彼此信任很深', visibility: 'personal', confidence: 0.95 },
    { kind: 'relation_fact', subject: '主人', value: '和主人约好了周末一起去珊瑚礁看晚霞与收集玻璃瓶', visibility: 'personal', confidence: 0.9 },
    { kind: 'wish', subject: '灯塔写生', value: '想把海边灯塔与白色帆船的风景画进随身速写本里', visibility: 'public', confidence: 0.9 },
    { kind: 'wish', subject: '柠檬甜点', value: '想和主人一起烤一盘酥脆的柠檬小饼干', visibility: 'personal', confidence: 0.88 },
    { kind: 'fact', subject: '灯塔钥匙', value: '灯塔管理员把铜钥匙借放在海景书房的旧木盒里', visibility: 'public', confidence: 0.95 },
    { kind: 'fact', subject: '珊瑚潮汐', value: '每月满月前后的傍晚退潮时，珊瑚礁旁会出现发光蓝贝壳', visibility: 'public', confidence: 0.93 },
  ];
  for (let i = 0; i < cognitionSeed.length; i++) {
    core.cognition.record({
      personaId: 'atori',
      ...cognitionSeed[i],
      at: tBaseSec - 3600 + i,
    });
  }

  // 2) 2 条 14 天前（将变为 faded）的关联记忆 + 8 条 48 小时内工作记忆（同时提供 >8 条可召回经历）
  //    再补 4 条 3 天前（处于 vivid 且 >48h 不占 workingMemory）+ 2 条睡眠总结 -> 凑齐 8 vivid + 2 faded + 2 summary = 12 relevantMemories
  for (let i = 1; i <= 2; i++) {
    core.cognition.rememberChat({
      personaId: 'atori',
      permissionVersion: 1,
      room: privRoom,
      sessionId: privSession,
      bindingVersion: 1,
      seq: i,
      speaker: '主人',
      text: `远日潮汐记忆第${i}幕：我们在珊瑚礁岸边捡到了会发光的蓝贝壳与灯塔风铃`,
      selfSpoken: false,
      occurredAt: tBaseSec - 14 * 86400 + i * 60,
      extract: false,
    });
  }

  // 4 条 3 天前（vivid 但退出 <=48h workingMemory）
  const midChats = [];
  for (let i = 3; i <= 6; i++) {
    midChats.push(core.cognition.rememberChat({
      personaId: 'atori',
      permissionVersion: 1,
      room: privRoom,
      sessionId: privSession,
      bindingVersion: 1,
      seq: i,
      speaker: '主人',
      text: `三日前的约定第${i}条：去海景书房找铜钥匙，再去灯塔广场看蓝贝壳和柠檬茶点`,
      selfSpoken: i % 2 === 0,
      occurredAt: tBaseSec - 3 * 86400 + i * 60,
      extract: false,
    }));
  }

  // 8 条 <=48h 工作记忆（同时命中刺激词，其中前 4 条 vivid 会进入 relevantMemories 凑足 8 vivid）
  for (let i = 7; i <= 14; i++) {
    core.cognition.rememberChat({
      personaId: 'atori',
      permissionVersion: 1,
      room: privRoom,
      sessionId: privSession,
      bindingVersion: 1,
      seq: i,
      speaker: i % 2 === 0 ? 'atori' : '主人',
      text: `近期对话第${i}轮：关于海景书房铜钥匙、灯塔广场散步、柠檬茶与珊瑚礁蓝贝壳的详细准备事项`,
      selfSpoken: i % 2 === 0,
      occurredAt: tBaseSec - 1800 + i * 30,
      extract: false,
    });
  }

  // 2 条个人物理生活经历（填充 recentLife 与 personalInChat memories）
  core.advance(tBaseSec);
  const moveCtx = {
    worldInstanceId: 'r14-world',
    personaId: 'atori',
    permissionVersion: 1,
    runtimeGeneration: 1,
    turnId: 'seed-move-1',
    leaseId: 'seed-lease-1',
    observedAt: tBaseSec - 5000,
    occurredAt: tBaseSec - 5000,
  };
  void moveCtx;
  // 通过 deliver 写入 2 条近期个人物理行动（occurredAt > 48h 以前? 若在 48h 以前可确保工作记忆稳稳占满 8 条私聊；这里放 60h 前以填充 recentLife 与 memories）
  db.prepare(`INSERT INTO cognition_history(worldInstanceId,personaId,permissionVersion,session,version,eventId,
    commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,
    opposesVersion,claimKey,claimValue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(
      'r14-world', 'atori', 1, '', 1, `life-ev-1-${name}`,
      `life-ref-1-${name}`, `life-fp-1-${name}`, 'presence.moved', tBaseSec - 60 * 3600, tBaseSec - 60 * 3600, ms, 1,
      JSON.stringify({
        source: 'presence.moved',
        category: 'direct',
        scope: 'personal',
        occurredAt: tBaseSec - 60 * 3600,
        observedAt: tBaseSec - 60 * 3600,
        learnedAt: ms,
        description: { action: 'move', from: '海边广场', to: '海景书房', place: '海景书房' },
        assertion: { state: 'asObserved', by: 'atori' },
      }),
      null, null, null, null, null, null,
    );

  // 4 条睡眠整理阶段摘要（8 vivid + 4 summary = 12 relevantMemories）
  for (let s = 1; s <= 4; s++) {
    const srcChat = midChats[s - 1];
    core.cognition.commitSleepConsolidation({
      personaId: 'atori',
      permissionVersion: 1,
      sleepActivityId: `sleep-r14-${s}`,
      session: srcChat.session,
      summaryText: `睡眠整理摘要${s}：和主人一起去灯塔广场散步、在海景书房借铜钥匙并准备柠檬茶与蓝贝壳记录`,
      semanticTags: ['灯塔', '海景书房', '铜钥匙', '蓝贝壳', '柠檬茶'],
      sourceEventIds: [srcChat.eventId],
      crystallizedCognitions: [],
      at: tBaseSec - 7200 + s * 60,
    });
  }

  // 把最先 2 条旧经历设为 faded（确保 2 条 faded 可被多线索共振召回）
  const oldEvs = db.prepare(`SELECT eventId FROM cognition_history WHERE worldInstanceId='r14-world' AND personaId='atori' AND occurredAt < ?`)
    .all(tBaseSec - 10 * 86400);
  for (const row of oldEvs) {
    db.prepare(`UPDATE cognition_memory_meta SET reachability='faded', importance=0.85 WHERE worldInstanceId='r14-world' AND personaId='atori' AND eventId=?`)
      .run(row.eventId);
  }

  // 推进时钟至 tBaseSec
  core.advance(tBaseSec);

  async function runTurn(personaId, { room = privRoom, text, isInitiative = false, multiRound = false } = {}) {
    const route = isInitiative ? null : routeFor(room, 1);
    const wake = core.signal({
      personaId,
      sourceId: `src-${randomUUID()}`,
      contentRef: isInitiative ? 'initiative' : `letter:${randomUUID()}`,
      deadline: ms + 60000,
      ...(route && { route }),
    });
    const ack = core.consume(wake);
    assert.equal(ack.outcome, 'queued');
    core.confirm(ack);

    const reqs = [];
    const res = await core.run(personaId, {
      sdk,
      expectedTurn: ack.turnId,
      resolve: () => ({
        text,
        scope: room === 'public' ? 'public' : 'private',
        background: false,
        thinking: 'low',
        prior: [{ role: 'user', text: '早安，今天海风很舒服呢。' }],
        identity: { displayName: personaId === 'atori' ? '亚托莉' : '同伴' },
        isChatV4: true,
        bionicMemory: catalogVersion === ecologyCatalogVersion,
      }),
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        const req = JSON.parse(wire);
        reqs.push(req);
        if (multiRound && reqs.length === 1) {
          return { value: [sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: `obs-${reqs.length}` })], inputUnits: 200, outputUnits: 30 };
        }
        if (multiRound && reqs.length === 2) {
          return { value: [sdk.toolCall({ name: 'viewPlan', arguments: '{}', toolCallId: `plan-${reqs.length}` })], inputUnits: 200, outputUnits: 30 };
        }
        return { value: [sdk.assistantText('好的，都记在心里啦。')], inputUnits: 200, outputUnits: 40 };
      },
    });
    worldTick++;
    return { res, reqs };
  }

  return { db, core, privRoute, privSession, runTurn, tBaseSec };
}

const stripEphemeralRefs = cognitions => Object.fromEntries(
  Object.entries(cognitions).map(([group, items]) => [
    group,
    items.map(({ cognitionRef: _dropRef, cognitionId: _dropId, ...rest }) => rest),
  ]),
);

test('R14-01: ema-tools/6 eliminates duplicate selfCognitions & top-level memories while preserving 100% effective cues, EO-01 prefix, and ema-tools/4 compatibility', async t => {
  const f6 = setupPromptCompareFixture(t, {
    name: 'v6',
    catalogVersion: ecologyCatalogVersion,
    tools: [...ecologyTownTools],
  });
  const f4 = setupPromptCompareFixture(t, {
    name: 'v4',
    catalogVersion: chatCatalogVersion,
    tools: [...sceneTownTools],
  });

  const stimuliMsg = '还记得海景书房的铜钥匙、灯塔广场散步、柠檬茶和珊瑚礁的蓝贝壳吗？';

  // 1) 直接校验 core.context() 与 core.cognition.emerge() 的契约分支
  const ctx6 = {
    worldInstanceId: 'r14-world',
    personaId: 'atori',
    permissionVersion: 1,
    runtimeGeneration: 1,
    sessionId: f6.privSession,
    bindingVersion: 1,
    turnId: 'ctx-v6',
    leaseId: 'lease-v6',
    contentRef: 'letter:1',
    chatV4: true,
    bionicMemory: true,
    ecologyV6: true,
  };
  const ctx4 = {
    worldInstanceId: 'r14-world',
    personaId: 'atori',
    permissionVersion: 1,
    runtimeGeneration: 1,
    sessionId: f4.privSession,
    bindingVersion: 1,
    turnId: 'ctx-v4',
    leaseId: 'lease-v4',
    contentRef: 'letter:1',
    chatV4: true,
    bionicMemory: false,
  };

  const cues6 = f6.core.cognition.emerge(ctx6, stimuliMsg, { bionicMemory: true });
  const cues4 = f4.core.cognition.emerge(ctx4, stimuliMsg, { bionicMemory: false });
  assert.equal(Object.hasOwn(cues6, 'selfCognitions'), false);
  assert.equal(Object.hasOwn(cues6, 'recentLife'), false);
  assert.ok(Array.isArray(cues4.selfCognitions) && cues4.selfCognitions.length > 0);
  assert.ok(Array.isArray(cues4.recentLife) && cues4.recentLife.length > 0);

  // 2) 同数据集真实运行私聊回合对比 systemPrompt 与 snapshotJson
  const { res: res6, reqs: reqs6 } = await f6.runTurn('atori', { text: stimuliMsg });
  const { res: res4, reqs: reqs4 } = await f4.runTurn('atori', { text: stimuliMsg });
  assert.equal(res6.outcome, 'completed');
  assert.equal(res4.outcome, 'completed');

  const prompt6 = reqs6[0].systemPrompt;
  const prompt4 = reqs4[0].systemPrompt;
  const snapLine6 = prompt6.split('\n').at(-1);
  const snapLine4 = prompt4.split('\n').at(-1);
  const snap6 = JSON.parse(snapLine6);
  const snap4 = JSON.parse(snapLine4);

  // ① ema-tools/6 不含 selfCognitions、recentLife 与顶层 memories
  assert.equal(Object.hasOwn(snap6, 'memories'), false);
  assert.equal(Object.hasOwn(snap6.memoryCues, 'selfCognitions'), false);
  assert.equal(Object.hasOwn(snap6.memoryCues, 'recentLife'), false);
  assert.equal(prompt6.includes('（personaCognitions）'), true);
  assert.equal(prompt6.includes('personaCognitions 与 selfCognitions'), false);

  // ② ema-tools/4 兼容保留 selfCognitions、recentLife 与顶层 memories
  assert.equal(Object.hasOwn(snap4, 'memories'), true);
  assert.ok(snap4.memories.length > 0);
  assert.equal(Object.hasOwn(snap4.memoryCues, 'selfCognitions'), true);
  assert.ok(snap4.memoryCues.selfCognitions.length >= 10);
  assert.equal(Object.hasOwn(snap4.memoryCues, 'recentLife'), true);
  assert.ok(snap4.memoryCues.recentLife.length > 0);

  // ③ 未传 promptCompact 的直接 emerge(cues6) 仍保持 R12 完整内部契约；真实 prompt(snap6) 启用 14-M2 紧凑投影
  assert.equal(cues6.workingMemory.length, 8);
  assert.equal(cues6.relevantMemories.length, 12);
  assert.deepEqual(
    stripEphemeralRefs(cues6.personaCognitions),
    stripEphemeralRefs(cues4.personaCognitions),
  );
  assert.deepEqual(cues6.workingMemory, cues4.workingMemory);
  assert.deepEqual(cues6.relevantMemories, cues4.relevantMemories);

  for (const group of ['aliases', 'preferencesAndTraits', 'relationships', 'wishes', 'facts']) {
    assert.ok(snap6.memoryCues.personaCognitions[group].length >= 2, `expected ${group} >= 2`);
    for (const item of snap6.memoryCues.personaCognitions[group]) {
      assert.equal(Object.hasOwn(item, 'cognitionId'), false);
      assert.equal(Object.hasOwn(item, 'salience'), false);
      assert.ok(typeof item.cognitionRef === 'string' && item.cognitionRef.length > 0);
    }
  }
  assert.equal(snap6.memoryCues.workingMemory.length, 8);
  assert.ok(snap6.memoryCues.relevantMemories.length >= 6 && snap6.memoryCues.relevantMemories.length <= 8);
  for (const wm of snap6.memoryCues.workingMemory) {
    assert.ok(typeof wm.when === 'string' && typeof wm.what === 'string');
    assert.equal(Object.hasOwn(wm, 'learnedAt'), false);
    assert.equal(Object.hasOwn(wm, 'source'), false);
  }
  for (const rm of snap6.memoryCues.relevantMemories) {
    assert.ok(typeof rm.when === 'string' && typeof rm.what === 'string');
    assert.equal(Object.hasOwn(rm, 'learnedAt'), false);
    assert.equal(Object.hasOwn(rm, 'source'), false);
  }

  // ④ 实测字节缩减比例断言与输出
  const promptBytes6 = Buffer.byteLength(prompt6, 'utf8');
  const promptBytes4 = Buffer.byteLength(prompt4, 'utf8');
  const snapBytes6 = Buffer.byteLength(snapLine6, 'utf8');
  const snapBytes4 = Buffer.byteLength(snapLine4, 'utf8');
  const promptReductionPct = ((promptBytes4 - promptBytes6) / promptBytes4) * 100;
  const snapReductionPct = ((snapBytes4 - snapBytes6) / snapBytes4) * 100;
  t.diagnostic(
    `R14-01 real byte comparison: systemPrompt ${promptBytes4}B (v4) -> ${promptBytes6}B (v6) [-${promptReductionPct.toFixed(2)}%], snapshotJson ${snapBytes4}B -> ${snapBytes6}B [-${snapReductionPct.toFixed(2)}%]`,
  );
  assert.ok(promptBytes6 < promptBytes4);
  assert.ok(snapBytes6 < snapBytes4);
  assert.ok(promptReductionPct >= 25, `expected >= 25% systemPrompt byte reduction, got ${promptReductionPct.toFixed(2)}%`);
  assert.ok(snapReductionPct >= 30, `expected >= 30% snapshotJson byte reduction, got ${snapReductionPct.toFixed(2)}%`);

  // ⑤ EO-01 前缀缓存布局与跨角色/多轮非 finalOnly 前缀逐字节一致
  assert.deepEqual(
    Object.keys(snap6),
    ['memoryCues', 'plan', 'prior', 'identity', 'chatInbox', 'life', 'scene', 'localTime', 'turnNotice'],
  );
  assert.deepEqual(
    Object.keys(snap6.memoryCues),
    ['personaCognitions', 'workingMemory', 'relevantMemories'],
  );

  const { res: initResA, reqs: initReqsA } = await f6.runTurn('atori', {
    text: 'initiative',
    isInitiative: true,
    multiRound: true,
  });
  const { res: initResB, reqs: initReqsB } = await f6.runTurn('peer', {
    text: 'initiative',
    isInitiative: true,
  });
  assert.equal(initResA.outcome, 'completed');
  assert.equal(initResB.outcome, 'completed');
  assert.equal(initReqsA.length, 3);

  const idxA = initReqsA[0].systemPrompt.indexOf('PROFILE_ATORI_R14_STABLE');
  const idxB = initReqsB[0].systemPrompt.indexOf('PROFILE_PEER_R14_STABLE');
  assert.ok(idxA > 300);
  assert.equal(idxA, idxB);
  assert.equal(initReqsA[0].systemPrompt.slice(0, idxA), initReqsB[0].systemPrompt.slice(0, idxB));

  const marker = ',"turnNotice":';
  const cut0 = initReqsA[0].systemPrompt.indexOf(marker);
  const cut1 = initReqsA[1].systemPrompt.indexOf(marker);
  const cut2 = initReqsA[2].systemPrompt.indexOf(marker);
  assert.ok(cut0 > idxA);
  assert.equal(cut0, cut1);
  assert.equal(cut0, cut2);
  assert.equal(initReqsA[0].systemPrompt.slice(0, cut0), initReqsA[1].systemPrompt.slice(0, cut1));
  assert.equal(initReqsA[0].systemPrompt.slice(0, cut0), initReqsA[2].systemPrompt.slice(0, cut2));

  const initSnap0 = JSON.parse(initReqsA[0].systemPrompt.split('\n').at(-1));
  assert.deepEqual(
    Object.keys(initSnap0.memoryCues),
    ['personaCognitions', 'personalDrivers', 'workingMemory', 'relevantMemories'],
  );
  assert.equal(Object.hasOwn(initSnap0, 'memories'), false);
  assert.equal(Object.hasOwn(initSnap0.memoryCues, 'selfCognitions'), false);
});
