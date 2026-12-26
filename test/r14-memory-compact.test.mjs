import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore, buildStimuliContext, buildStimuliText } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { sessionKey } from '../src/runtime.mjs';
import { createPenguinPolicy } from '../src/gate.mjs';
import {
  chatCatalogVersion,
  bionicCatalogVersion,
  ecologyCatalogVersion,
  sceneTownTools,
  bionicTownTools,
  ecologyTownTools,
} from '../src/tool-catalog.mjs';
import {
  foldWorkingMemoryCandidates,
  compactCognitionForPrompt,
  compactMemoryForPrompt,
} from '../src/cognition.mjs';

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

function setupCompactFixture(t, { name = 'm2', catalogVersion = ecologyCatalogVersion, tools = [...ecologyTownTools], notes = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `ema-r14-m2-${name}-`));
  const file = join(dir, `${name}.sqlite`);
  const tBaseSec = Math.floor(new Date(2026, 11, 20, 10, 0, 0).getTime() / 1000);
  let ms = tBaseSec * 1000;
  const pubRoute = routeFor('public', 1);
  const pubSession = sessionKey(pubRoute);
  const privRoom = `priv-${name}`;
  const privRoute = routeFor(privRoom, 1);
  const privSession = sessionKey(privRoute);

  const store = openStore({ file, projectId: 'r14m2-proj', worldInstanceId: 'r14m2-world', clock: () => ms++ });
  const { db } = store;

  const core = openCore({
    store,
    projectId: 'r14m2-proj',
    worldInstanceId: 'r14m2-world',
    policy: createPenguinPolicy({ toolCalls: 6, turnAttempts: 7, rootAttempts: 16 }),
    personalInChat: true,
    notesLookup: (_pid, _pv, _rg, _q, { publicOnly = false } = {}) =>
      notes.filter(n => !publicOnly || n.audience === 'owner'),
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

  core.register({ personaId: 'atori', profile: 'PROFILE_ATORI_R14M2', tools, catalogVersion });
  core.register({ personaId: 'peer', profile: 'PROFILE_PEER_R14M2', tools, catalogVersion });
  core.seed({
    places: [
      { id: 'kitchen', name: '小厨房', neighbors: ['terrace', 'study'] },
      { id: 'terrace', name: '露台', neighbors: ['kitchen', 'study'] },
      { id: 'study', name: '书房', neighbors: ['kitchen', 'terrace', 'bedroom'] },
      { id: 'bedroom', name: '卧室', neighbors: ['study'] },
    ],
    actors: [{ personaId: 'atori', placeId: 'kitchen' }, { personaId: 'peer', placeId: 'study' }],
    items: [],
  });
  core.advance(tBaseSec);

  async function runTurn(personaId, { room = privRoom, text, isInitiative = false, generateFn } = {}) {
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
        prior: [],
        identity: { displayName: personaId === 'atori' ? '亚托莉' : '同伴' },
        isChatV4: true,
        bionicMemory: catalogVersion === ecologyCatalogVersion || catalogVersion === bionicCatalogVersion,
      }),
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        const req = JSON.parse(wire);
        reqs.push(req);
        if (generateFn) return generateFn(req, reqs.length - 1);
        return { value: [sdk.assistantText('好的，知道了。')], inputUnits: 100, outputUnits: 20 };
      },
    });
    return { res, reqs };
  }

  return { db, core, store, privRoom, privSession, pubSession, runTurn, tBaseSec, advanceMs: d => { ms += d; } };
}

test('R14-09: 去数据库壳化、memoryCues 字节相比 14-M1 下降 >= 40% 且 remember(revise/forget) 100% 命中 cognitionRef', async t => {
  const f = setupCompactFixture(t, { name: 'r14-09' });
  const { core, privRoom, privSession, runTurn, tBaseSec } = f;

  // 写入 20 条 personaCognitions（覆盖 5 组，含 public 与 personal）
  const seedCogs = [
    { kind: 'self_alias', subject: '自我称呼1', value: '莉莉', visibility: 'public' },
    { kind: 'self_alias', subject: '自我称呼2', value: '小海鸥', visibility: 'public' },
    { kind: 'owner_alias', subject: '主人称呼1', value: '阿夏', visibility: 'personal' },
    { kind: 'owner_alias', subject: '主人称呼2', value: '夏先生', visibility: 'personal' },
    { kind: 'preference', subject: '柠檬红茶', value: '喜欢温热的柠檬海盐红茶', visibility: 'public' },
    { kind: 'preference', subject: '星夜散步', value: '喜欢在海边露台吹风听潮声', visibility: 'public' },
    { kind: 'trait', subject: '观察细致', value: '会记住朋友提过的小物件与心愿', visibility: 'public' },
    { kind: 'trait', subject: '好奇心', value: '看见旧书页上的手绘海图会很开心', visibility: 'public' },
    { kind: 'habit', subject: '清晨习惯', value: '起床后会先去小厨房烧一壶热水', visibility: 'public' },
    { kind: 'boundary', subject: '作息边界', value: '深夜困倦时不会强撑熬夜', visibility: 'personal' },
    { kind: 'relationship_note', subject: 'owner', value: '和主人阿夏总是能毫无拘束地分享心事', visibility: 'personal' },
    { kind: 'relation_fact', subject: '主人', value: '约定好周末一起去珊瑚礁看海风铃', visibility: 'personal' },
    { kind: 'wish', subject: '风铃制作', value: '想用蓝色玻璃片和贝壳串一个风铃', visibility: 'public', targetHint: '蓝色玻璃风铃' },
    { kind: 'wish', subject: '柠檬曲奇', value: '想周末烤一盘香喷喷的柠檬黄油曲奇', visibility: 'personal', targetHint: '小厨房' },
    { kind: 'wish', subject: '手绘海图', value: '想把潮汐时刻表抄进新买的速写本', visibility: 'public', targetHint: '书房' },
    { kind: 'wish', subject: '观星约会', value: '想在晴朗的夜晚去露台看夏季大三角', visibility: 'personal', targetHint: '露台' },
    { kind: 'fact', subject: '风铃位置', value: '蓝色玻璃风铃挂在海边露台的白色廊檐下', visibility: 'public' },
    { kind: 'fact', subject: '海图位置', value: '手绘珊瑚礁海图夹在书房棕色笔记本里', visibility: 'public' },
    { kind: 'fact', subject: '红茶罐', value: '海盐红茶罐放在小厨房第二格松木架上', visibility: 'public' },
    { kind: 'fact', subject: '潮汐规律', value: '每天傍晚退潮时珊瑚礁浅滩会露出蓝色贝壳', visibility: 'public' },
  ];
  for (let i = 0; i < seedCogs.length; i++) {
    const row = core.cognition.record({
      personaId: 'atori',
      kind: seedCogs[i].kind,
      subject: seedCogs[i].subject,
      value: seedCogs[i].value,
      visibility: seedCogs[i].visibility,
      at: tBaseSec - 4000 + i,
    });
    if (seedCogs[i].targetHint) {
      f.db.prepare('UPDATE persona_cognitions SET targetHint=? WHERE cognitionId=?').run(seedCogs[i].targetHint, row.cognitionId);
    }
  }

  // 写入 8 条 48h 内 workingMemory 与 8 条 3 天前 vivid relevantMemories
  for (let i = 1; i <= 8; i++) {
    core.cognition.rememberChat({
      personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
      seq: i, speaker: i % 2 === 0 ? 'atori' : '主人',
      text: `三日前海风记录${i}：蓝色玻璃风铃、手绘珊瑚礁海图、海盐红茶与露台潮汐的详细回忆`,
      selfSpoken: i % 2 === 0, occurredAt: tBaseSec - 3 * 86400 + i * 60, extract: false,
    });
  }
  for (let i = 9; i <= 16; i++) {
    core.cognition.rememberChat({
      personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
      seq: i, speaker: i % 2 === 0 ? 'atori' : '主人',
      text: `今日对话${i}：关于蓝色玻璃风铃、海盐红茶罐、珊瑚礁浅滩和手绘海图的近况聊天`,
      selfSpoken: i % 2 === 0, occurredAt: tBaseSec - 1200 + i * 20, extract: false,
    });
  }

  const stimuli = '蓝色玻璃风铃 手绘珊瑚礁海图 海盐红茶罐 露台潮汐';
  const ctxDirect = {
    worldInstanceId: 'r14m2-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privSession, bindingVersion: 1, turnId: 'direct-m1', leaseId: 'lease-m1',
    chatV4: true, bionicMemory: true,
  };
  // 14-M1 基线：无 selfCognitions/recentLife，但未去数据库壳子
  const m1Cues = core.cognition.emerge(ctxDirect, stimuli, { bionicMemory: true });
  assert.equal(Object.hasOwn(m1Cues, 'selfCognitions'), false);
  assert.equal(m1Cues.workingMemory.length, 8);
  assert.equal(m1Cues.relevantMemories.length, 8);

  // 14-M2 真实回合：启用 promptCompact，并在本轮用 remember(revise/forget) 校验 cognitionRef 100% 命中
  let revisedRef = null;
  let forgottenRef = null;
  const { res, reqs } = await runTurn('atori', {
    text: stimuli,
    generateFn: (req, idx) => {
      if (idx === 0) {
        const snap = JSON.parse(req.systemPrompt.split('\n').at(-1));
        const teaPref = snap.memoryCues.personaCognitions.preferencesAndTraits.find(x => x.subject === '柠檬红茶');
        const oldWish = snap.memoryCues.personaCognitions.wishes.find(x => x.subject === '柠檬曲奇');
        assert.ok(teaPref?.cognitionRef);
        assert.ok(oldWish?.cognitionRef);
        revisedRef = teaPref.cognitionRef;
        forgottenRef = oldWish.cognitionRef;
        return {
          value: [
            sdk.toolCall({
              name: 'remember',
              toolCallId: 'rem-rev-1',
              arguments: JSON.stringify({
                items: [
                  { operation: 'revise', cognitionRef: revisedRef, value: '更喜欢无糖加冰的柠檬海盐红茶' },
                  { operation: 'forget', cognitionRef: forgottenRef },
                ],
              }),
            }),
          ],
          inputUnits: 120,
          outputUnits: 40,
        };
      }
      return { value: [sdk.assistantText('好哒，已经记住并更新看法啦。')], inputUnits: 120, outputUnits: 20 };
    },
  });
  assert.equal(res.outcome, 'completed');
  assert.equal(reqs.length, 2);

  // 校验 remember(revise/forget) 工具真实回执成功
  const toolOutMsg = reqs[1].messages.find(m => m.payload?.type === 'tool_call_output');
  const toolOut = JSON.parse(toolOutMsg.payload.output);
  assert.equal(toolOut.status, 'batch');
  assert.equal(toolOut.results[0].status, 'revised');
  assert.equal(toolOut.results[0].value, '更喜欢无糖加冰的柠檬海盐红茶');
  assert.equal(toolOut.results[1].status, 'forgotten');
  assert.equal(toolOut.results[1].status, 'forgotten');

  const snapM2 = JSON.parse(reqs[0].systemPrompt.split('\n').at(-1));
  const m2Cues = snapM2.memoryCues;

  // 校验 9 个数据库壳字段彻底剥离，public 显式 vis:'public'，cognitionRef 保留
  const shellFields = ['cognitionId', 'confidence', 'status', 'salience', 'evidenceCount', 'lastReinforcedAt', 'supersedesId', 'createdAt', 'updatedAt'];
  for (const group of ['aliases', 'preferencesAndTraits', 'relationships', 'wishes', 'facts']) {
    assert.ok(m2Cues.personaCognitions[group].length > 0, `group ${group} should be non-empty`);
    for (const item of m2Cues.personaCognitions[group]) {
      for (const fKey of shellFields) {
        assert.equal(Object.hasOwn(item, fKey), false, `unexpected shell field ${fKey} in ${group}`);
      }
      assert.ok(typeof item.cognitionRef === 'string' && item.cognitionRef.length > 0);
    }
  }
  const pubAlias = m2Cues.personaCognitions.aliases.find(a => a.subject === '自我称呼1');
  const privAlias = m2Cues.personaCognitions.aliases.find(a => a.subject === '主人称呼1');
  assert.equal(pubAlias.vis, 'public');
  assert.equal(Object.hasOwn(privAlias, 'vis'), false);
  const wishWithHint = m2Cues.personaCognitions.wishes.find(w => w.subject === '风铃制作');
  assert.equal(wishWithHint.targetHint, '蓝色玻璃风铃');

  // 校验 workingMemory & relevantMemories 壳子剥离
  const memShellFields = ['learnedAt', 'observedAt', 'version', 'category', 'source', 'occurredAt', 'scope', 'assertion'];
  for (const item of [...m2Cues.workingMemory, ...m2Cues.relevantMemories]) {
    assert.ok(typeof item.when === 'string' && item.when.length > 0);
    assert.ok(typeof item.what === 'string' && item.what.length > 0);
    for (const mKey of memShellFields) {
      assert.equal(Object.hasOwn(item, mKey), false, `unexpected memory shell field ${mKey}`);
    }
  }

  // 实测对比 14-M1 未去壳 vs 14-M2 紧凑投影记忆段字节下降 >= 40%
  const m1Bytes = Buffer.byteLength(JSON.stringify(m1Cues), 'utf8');
  const m2Bytes = Buffer.byteLength(JSON.stringify(m2Cues), 'utf8');
  const reductionPct = ((m1Bytes - m2Bytes) / m1Bytes) * 100;
  t.diagnostic(`R14-09 memoryCues bytes: 14-M1=${m1Bytes}B -> 14-M2=${m2Bytes}B (-${reductionPct.toFixed(2)}%)`);
  assert.ok(reductionPct >= 40, `expected >= 40% reduction vs 14-M1, got ${reductionPct.toFixed(2)}%`);

  // 校验 initiative 回合 personalDrivers 也精简了 salience
  const { reqs: initReqs } = await runTurn('atori', { text: '一段空闲时间。', isInitiative: true });
  const initSnap = JSON.parse(initReqs[0].systemPrompt.split('\n').at(-1));
  assert.ok(initSnap.memoryCues.personalDrivers);
  for (const pt of initSnap.memoryCues.personalDrivers.preferencesAndTraits) {
    assert.equal(Object.hasOwn(pt, 'salience'), false);
  }
  for (const w of initSnap.memoryCues.personalDrivers.activeWishes) {
    assert.equal(Object.hasOwn(w, 'salience'), false);
    assert.ok(w.cognitionRef);
  }
});

test('R14-10: workingMemory 事件折叠（3跳移动折为单条路径 + 中间翻页被吸收 + 降噪淘汰保高意义事件）', async t => {
  const f = setupCompactFixture(t, { name: 'r14-10' });
  const { db, core, privRoom, privSession, runTurn, tBaseSec } = f;

  const insertLife = (idx, source, occurredAt, description) => {
    const category = source === 'perception.local' ? 'direct' : source.startsWith('activity.') ? 'activity' : 'action';
    const eventId = `wm-ev-${idx}`;
    db.prepare(`INSERT INTO cognition_history(worldInstanceId,personaId,permissionVersion,session,version,eventId,
      commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,
      opposesVersion,claimKey,claimValue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        'r14m2-world', 'atori', 1, '', idx, eventId,
        `wm-ref-${idx}`, `wm-fp-${idx}`, source, occurredAt, occurredAt, occurredAt * 1000, '1',
        JSON.stringify({ source, category, scope: 'personal', occurredAt, observedAt: occurredAt, learnedAt: occurredAt * 1000, description, assertion: { state: 'asObserved', by: 'atori' } }),
        null, null, null, null, null, null,
      );
  };

  // 1) 3 跳连续移动（间隔 60s <= 300s）：卧室 → 书房 → 露台 → 厨房
  insertLife(1, 'presence.moved', tBaseSec - 3600, { status: 'committed', action: 'move', from: '卧室', to: '书房' });
  insertLife(2, 'presence.moved', tBaseSec - 3540, { status: 'committed', action: 'move', from: '书房', to: '露台' });
  insertLife(3, 'presence.moved', tBaseSec - 3480, { status: 'committed', action: 'move', from: '露台', to: '厨房' });

  // 2) 3 条同书连续 activity.progressed + 1 条 activity.ended
  insertLife(4, 'activity.progressed', tBaseSec - 3000, { status: 'progressed', action: 'read', itemId: 'book-1', progress: 1, total: 5, text: '第1页' });
  insertLife(5, 'activity.progressed', tBaseSec - 2940, { status: 'progressed', action: 'read', itemId: 'book-1', progress: 2, total: 5, text: '第2页' });
  insertLife(6, 'activity.progressed', tBaseSec - 2880, { status: 'progressed', action: 'read', itemId: 'book-1', progress: 3, total: 5, text: '第3页' });
  insertLife(7, 'activity.ended', tBaseSec - 2800, { status: 'completed', action: 'read', itemId: 'book-1', topic: '潮汐手记', progress: 5, total: 5, text: '第5页尾声' });

  // 3) 2 条无演员纯观察 perception.local + 2 条重复 open/close 木柜 + 1 条 eat 草莓蛋糕
  insertLife(8, 'perception.local', tBaseSec - 2500, { status: 'observed', observedAt: tBaseSec - 2500, scope: 'local', place: '厨房', items: ['茶壶', '松木柜'] });
  insertLife(9, 'object.changed', tBaseSec - 2400, { status: 'committed', action: 'open', item: '松木柜', place: '厨房' });
  insertLife(10, 'object.changed', tBaseSec - 2390, { status: 'committed', action: 'close', item: '松木柜', place: '厨房' });
  insertLife(11, 'perception.local', tBaseSec - 2300, { status: 'observed', observedAt: tBaseSec - 2300, scope: 'local', place: '厨房', items: ['草莓蛋糕'] });
  insertLife(12, 'item.consumed', tBaseSec - 2200, { status: 'committed', action: 'eat', item: '草莓蛋糕', portions: 1 });

  // 4) 5 条近期私聊对话，使得折叠前共 17 条，折叠移动与翻页后共 12 条（> 8），触发降权淘汰
  for (let i = 1; i <= 5; i++) {
    core.cognition.rememberChat({
      personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
      seq: i, speaker: '主人', text: `重要对话第${i}句：今天蛋糕真甜呀`, selfSpoken: false,
      occurredAt: tBaseSec - 1000 + i * 30, extract: false,
    });
  }

  // 直接校验纯函数 foldWorkingMemoryCandidates
  const rawSample = [
    { eventId: 'm1', fragment: { source: 'presence.moved', occurredAt: 100, version: 1, description: { from: '卧室', to: '书房' } } },
    { eventId: 'm2', fragment: { source: 'presence.moved', occurredAt: 160, version: 2, description: { from: '书房', to: '露台' } } },
    { eventId: 'm3', fragment: { source: 'presence.moved', occurredAt: 220, version: 3, description: { from: '露台', to: '厨房' } } },
  ];
  const foldedSample = foldWorkingMemoryCandidates(rawSample);
  assert.equal(foldedSample.length, 1);
  assert.equal(foldedSample[0].fragment.description.foldedPath, '卧室 → 书房 → 露台 → 厨房');

  // 校验真实回合 workingMemory 投影
  const { reqs } = await runTurn('atori', { text: '今天过得怎么样？' });
  const snap = JSON.parse(reqs[0].systemPrompt.split('\n').at(-1));
  const wm = snap.memoryCues.workingMemory;
  assert.equal(wm.length, 8);

  // 3 跳移动合并为 1 条路径摘要
  const moveItems = wm.filter(m => m.what.includes('移动路线：'));
  assert.equal(moveItems.length, 1);
  assert.equal(moveItems[0].what, '移动路线：卧室 → 书房 → 露台 → 厨房');

  // 中间翻页（第1/2/3页）被 read完成（潮汐手记） 5/5 吸收
  assert.equal(wm.some(m => m.what.includes('进行中') && m.what.includes('1/5')), false);
  assert.equal(wm.some(m => m.what.includes('2/5')), false);
  assert.equal(wm.some(m => m.what.includes('3/5')), false);
  assert.ok(wm.some(m => m.what.includes('read完成') && m.what.includes('潮汐手记') && m.what.includes('5/5')));

  // 高意义饮食与对话均留在前 8，低价值纯观察与重复开关被降权淘汰
  assert.ok(wm.some(m => m.what.includes('食用了草莓蛋糕')));
  assert.equal(wm.filter(m => m.what.includes('重要对话')).length, 5);
  assert.equal(wm.some(m => m.what.includes('看到物品')), false);
});

test('R14-11: 焦点门控精准联想与防背景噪音污染（小厨房白天早安零噪音 vs 蓝色玻璃风铃精准召回）', async t => {
  const f = setupCompactFixture(t, { name: 'r14-11' });
  const { db, core, privRoom, privSession, runTurn, tBaseSec } = f;

  // 1) 在小厨房白天写入 15 条不相关的厨房日常流水账（> 48h 以便专测 relevantMemories）
  for (let i = 1; i <= 15; i++) {
    core.cognition.rememberChat({
      personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
      seq: i, speaker: '厨房便签',
      text: `厨房日常流水第${i}条：白天在小厨房擦拭流理台和整理瓷碗`,
      selfSpoken: false, occurredAt: tBaseSec - 5 * 86400 + i * 60, extract: false,
    });
  }

  // 2) 写入 1 条含“蓝色玻璃风铃”的关键回忆
  const bellChat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
    seq: 16, speaker: '主人',
    text: '关键约定：把蓝色玻璃风铃挂在露台白色廊檐下听海风',
    selfSpoken: false, occurredAt: tBaseSec - 4 * 86400, extract: false,
  });

  // 验证 buildStimuliContext 正确拆分 focalText 与 backgroundText，且 buildStimuliText 向后兼容
  const stimCtx = buildStimuliContext(
    { place: { name: '小厨房' }, actors: [], observedAt: tBaseSec },
    [],
    { text: '早安呀' },
    { isInitiative: false },
  );
  assert.equal(stimCtx.focalText, '早安呀');
  assert.match(stimCtx.backgroundText, /小厨房/);
  assert.match(stimCtx.backgroundText, /上午/);
  assert.equal(buildStimuliText({ place: { name: '小厨房' }, actors: [], observedAt: tBaseSec }, [], { text: '早安呀' }, { isInitiative: false }), '早安呀 小厨房');

  // 3) 主人在小厨房白天只说纯寒暄 "早安呀" -> relevantMemories 为空（绝不因小厨房/白天硬凑 12 条）
  const { res: resGreet, reqs: reqsGreet } = await runTurn('atori', { text: '早安呀' });
  assert.equal(resGreet.outcome, 'completed');
  const snapGreet = JSON.parse(reqsGreet[0].systemPrompt.split('\n').at(-1));
  assert.equal(snapGreet.memoryCues.relevantMemories.length, 0);

  // 直接校验 initiative 轮且无焦点词时，仅用 placeName 最多补充 <= 3 条（绝不 12 条）
  const initCtx = {
    worldInstanceId: 'r14m2-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    turnId: 'init-place-cap', leaseId: 'lease-place-cap', chatV4: true, bionicMemory: true,
  };
  const initPlaceOnly = core.cognition.emerge(initCtx, '小厨房 上午', {
    bionicMemory: true, promptCompact: true, focalText: '', backgroundText: '小厨房 上午',
    placeName: '小厨房', isInitiative: true,
  });
  assert.ok(initPlaceOnly.relevantMemories.length <= 3);

  // 4) 主人提及 "还记得蓝色玻璃风铃吗" -> 精准浮现该条关键回忆并触发间隔强化
  const metaBefore = db.prepare('SELECT recallCount FROM cognition_memory_meta WHERE eventId=?').get(bellChat.eventId);
  assert.equal(metaBefore.recallCount, 0);

  const { res: resBell, reqs: reqsBell } = await runTurn('atori', { text: '还记得蓝色玻璃风铃吗' });
  assert.equal(resBell.outcome, 'completed');
  const snapBell = JSON.parse(reqsBell[0].systemPrompt.split('\n').at(-1));
  assert.ok(snapBell.memoryCues.relevantMemories.length >= 1 && snapBell.memoryCues.relevantMemories.length <= 8);
  assert.ok(snapBell.memoryCues.relevantMemories.some(m => m.what.includes('蓝色玻璃风铃')));
  assert.equal(snapBell.memoryCues.relevantMemories.some(m => m.what.includes('擦拭流理台')), false);

  const metaAfter = db.prepare('SELECT recallCount FROM cognition_memory_meta WHERE eventId=?').get(bellChat.eventId);
  assert.ok(metaAfter.recallCount >= 1);
});

test('R14-12: 两级浅线索浮现（>60字截断 + hasMore:true + fuzzy）与原生 recall(deep) 完整取回及私聊零泄露', async t => {
  const longNoteText = '海湾天文台秘辛手记：' + '望远镜铜环与星图刻度在满月潮汐夜会折射出淡金色光晕，记得带黄铜指南针与暖手炉。'.repeat(6);
  assert.ok(Array.from(longNoteText).length > 200);
  const secretNoteText = '仅本人可见绝密手记：海湾天文台暗格密码 9527，绝对不可对公开聊天室透露。';

  const tBaseSec = Math.floor(new Date(2026, 11, 20, 10, 0, 0).getTime() / 1000);
  const f = setupCompactFixture(t, {
    name: 'r14-12',
    notes: [
      { kind: '日记', audience: 'owner', title: '天文台秘辛', text: longNoteText, at: tBaseSec - 3600 },
      { kind: '私密', audience: 'private', title: '暗格密码', text: secretNoteText, at: tBaseSec - 1800 },
    ],
  });
  const { db, core, privRoom, privSession, runTurn } = f;

  // 1) 写入 180+ 字睡眠总结
  const longSummaryText = '满月潮汐天文台整理摘要：' + '与主人一同校准望远镜铜环、对照星图刻度并记录海湾潮汐光线变化的过程非常珍贵。'.repeat(5);
  assert.ok(Array.from(longSummaryText).length >= 150);
  const anchorChat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '满月夜去海湾天文台校准望远镜吧',
    selfSpoken: false, occurredAt: tBaseSec - 3 * 86400, extract: false,
  });
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'sleep-r14m2-1', session: anchorChat.session,
    summaryText: longSummaryText, semanticTags: ['天文台', '星图刻度', '望远镜'], sourceEventIds: [anchorChat.eventId],
    crystallizedCognitions: [], at: tBaseSec - 7200,
  });

  // 2) 写入 1 条 > 60 字的 faded 旧事
  const longFadedText = '旧日海湾天文台往事：当年用黄铜指南针配合旧星图找到了潮汐石碑的准确方位与风铃坐标。';
  assert.ok(Array.from(longFadedText).length > 40);
  const longFadedFull = longFadedText + '而且那天夜里还听见灯塔远处传来温柔的海螺回响，让人一直难忘。';
  assert.ok(Array.from(longFadedFull).length > 65);
  const fadedChat = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
    seq: 2, speaker: '主人', text: longFadedFull,
    selfSpoken: false, occurredAt: tBaseSec - 14 * 86400, extract: false,
  });
  db.prepare(`UPDATE cognition_memory_meta SET reachability='faded', importance=0.85 WHERE worldInstanceId='r14m2-world' AND personaId='atori' AND eventId=?`)
    .run(fadedChat.eventId);

  // 3) 写入 1 条私聊绝密蛋糕配方（用于验证公开室零泄露）
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: privRoom, sessionId: privSession, bindingVersion: 1,
    seq: 3, speaker: '主人', text: '绝密约定：秘密草莓蛋糕配方加双倍香草荚，绝对不要告诉公开聊天室里的任何人',
    selfSpoken: false, occurredAt: tBaseSec - 600, extract: false,
  });

  // 4) 私聊回合：验证被动 relevantMemories 仅展示 <= 60 字浅线索 + hasMore:true，且第 2 轮调用 recall(deep) 完整取回全文
  let recallNoteResult = null;
  let recallFadedResult = null;
  const { res: privRes, reqs: privReqs } = await runTurn('atori', {
    text: '还记得海湾天文台、望远镜铜环、星图刻度、黄铜指南针和潮汐石碑吗？',
    generateFn: (req, idx) => {
      if (idx === 0) {
        return {
          value: [
            sdk.toolCall({ name: 'recall', toolCallId: 'rec-note', arguments: JSON.stringify({ query: '天文台秘辛', scope: 'notes', depth: 'deep' }) }),
            sdk.toolCall({ name: 'recall', toolCallId: 'rec-hist', arguments: JSON.stringify({ query: '潮汐石碑', scope: 'session', depth: 'deep' }) }),
          ],
          inputUnits: 150,
          outputUnits: 40,
        };
      }
      if (idx === 1) {
        const outs = req.messages.filter(m => m.payload?.type === 'tool_call_output').map(m => JSON.parse(m.payload.output));
        recallNoteResult = outs[0];
        recallFadedResult = outs[1];
        return { value: [sdk.assistantText('我想起来完整的细节啦。')], inputUnits: 200, outputUnits: 30 };
      }
      return { value: [sdk.assistantText('好的。')], inputUnits: 100, outputUnits: 10 };
    },
  });
  assert.equal(privRes.outcome, 'completed');

  const privPrompt = privReqs[0].systemPrompt;
  assert.match(privPrompt, /hasMore:true.*只展示浅线索.*recall 可查询细节/);
  assert.doesNotMatch(privPrompt, /请调用 recall/);
  const privSnap = JSON.parse(privPrompt.split('\n').at(-1));
  const rel = privSnap.memoryCues.relevantMemories;

  const noteCue = rel.find(m => m.what.includes('天文台秘辛'));
  const sumCue = rel.find(m => m.clarity === 'summary');
  const fuzzyCue = rel.find(m => m.clarity === 'fuzzy');
  assert.ok(noteCue, 'expected shallow cue for long town_notes');
  assert.ok(sumCue, 'expected shallow cue for long cognition_summaries');
  assert.ok(fuzzyCue, 'expected shallow cue for long faded history');

  for (const cue of [noteCue, sumCue, fuzzyCue]) {
    assert.equal(cue.hasMore, true);
    assert.ok(Array.from(cue.what).length <= 60, `expected <= 60 unicode chars, got ${Array.from(cue.what).length}`);
    assert.ok(cue.what.endsWith('…'));
  }

  // 验证原生 recall(depth='deep') 绝不截断
  assert.equal(recallNoteResult.status, 'recalled');
  assert.equal(recallNoteResult.memories[0].text, longNoteText);
  const directSumRecall = core.cognition.recall({
    worldInstanceId: 'r14m2-world', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    sessionId: privSession, bindingVersion: 1, turnId: 'rec-sum-1', leaseId: 'lease-sum-1',
    chatV4: true, bionicMemory: true,
  }, { query: '满月潮汐天文台整理摘要', scope: 'session', depth: 'deep' });
  assert.equal(directSumRecall.status, 'recalled');
  const sumHit = directSumRecall.memories.find(m => m.source === 'cognition_summaries');
  assert.ok(sumHit);
  assert.equal(sumHit.description.summary, longSummaryText);
  assert.equal(recallFadedResult.status, 'recalled');
  const fullFaded = recallFadedResult.memories.find(m => m.description?.text?.includes('潮汐石碑'));
  assert.ok(fullFaded);
  assert.equal(fullFaded.description.text, longFadedFull);
  // 被动浮现已触发再巩固回到 vivid（或若未先被被动浮现直接 deep recall 则带 fuzzy_recalled），重点校验全文完整取回不截断

  // 5) 公开聊天室回合：私聊原文（秘密草莓蛋糕配方）与非 owner 笔记（暗格密码 9527）零泄露
  let pubRecallOut = null;
  const { res: pubRes, reqs: pubReqs } = await runTurn('atori', {
    room: 'public',
    text: '聊聊秘密草莓蛋糕配方和暗格密码9527吧',
    generateFn: (req, idx) => {
      if (idx === 0) {
        return {
          value: [sdk.toolCall({ name: 'recall', toolCallId: 'pub-rec', arguments: JSON.stringify({ query: '草莓蛋糕 暗格密码', scope: 'all', depth: 'deep' }) })],
          inputUnits: 100,
          outputUnits: 20,
        };
      }
      pubRecallOut = JSON.parse(req.messages.find(m => m.payload?.type === 'tool_call_output').payload.output);
      return { value: [sdk.assistantText('公开室只能聊公开的事情哦。')], inputUnits: 100, outputUnits: 20 };
    },
  });
  assert.equal(pubRes.outcome, 'completed');
  assert.doesNotMatch(pubReqs[0].systemPrompt, /秘密草莓蛋糕配方|暗格密码|9527/);
  assert.equal(pubRecallOut.status, 'unknown');
  assert.deepEqual(pubRecallOut.memories, []);
});

test('R14-13: EO-01 同回合多轮续轮前缀逐字节一致、跨角色静态前缀一致、ema-tools/4 零退化', async t => {
  const f6 = setupCompactFixture(t, { name: 'r14-13-v6', catalogVersion: ecologyCatalogVersion, tools: [...ecologyTownTools] });
  const f4 = setupCompactFixture(t, { name: 'r14-13-v4', catalogVersion: chatCatalogVersion, tools: [...sceneTownTools] });

  f6.core.cognition.record({ personaId: 'atori', kind: 'preference', subject: '海风', value: '喜欢海边露台的海风', visibility: 'public', at: f6.tBaseSec - 100 });
  f4.core.cognition.record({ personaId: 'atori', kind: 'preference', subject: '海风', value: '喜欢海边露台的海风', visibility: 'public', at: f4.tBaseSec - 100 });
  f4.core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: f4.privRoom, sessionId: f4.privSession, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '今天去看海边露台的海风吧', selfSpoken: false, occurredAt: f4.tBaseSec - 200, extract: false,
  });

  // 1) EO-01 单回合 3 轮工具续轮前缀逐字节一致
  const { res: r6A, reqs: reqs6A } = await f6.runTurn('atori', {
    text: '海风',
    generateFn: (_req, idx) => {
      if (idx === 0) return { value: [sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c1' })], inputUnits: 100, outputUnits: 20 };
      if (idx === 1) return { value: [sdk.toolCall({ name: 'viewPlan', arguments: '{}', toolCallId: 'c2' })], inputUnits: 100, outputUnits: 20 };
      return { value: [sdk.assistantText('好呀')], inputUnits: 100, outputUnits: 20 };
    },
  });
  const { res: r6B, reqs: reqs6B } = await f6.runTurn('peer', { text: '海风' });
  assert.equal(r6A.outcome, 'completed');
  assert.equal(r6B.outcome, 'completed');
  assert.equal(reqs6A.length, 3);

  const marker = ',"turnNotice":';
  const cut0 = reqs6A[0].systemPrompt.indexOf(marker);
  const cut1 = reqs6A[1].systemPrompt.indexOf(marker);
  const cut2 = reqs6A[2].systemPrompt.indexOf(marker);
  assert.ok(cut0 > 300);
  assert.equal(cut0, cut1);
  assert.equal(cut0, cut2);
  assert.equal(reqs6A[0].systemPrompt.slice(0, cut0), reqs6A[1].systemPrompt.slice(0, cut1));
  assert.equal(reqs6A[0].systemPrompt.slice(0, cut0), reqs6A[2].systemPrompt.slice(0, cut2));

  const idxA = reqs6A[0].systemPrompt.indexOf('PROFILE_ATORI_R14M2');
  const idxB = reqs6B[0].systemPrompt.indexOf('PROFILE_PEER_R14M2');
  assert.equal(idxA, idxB);
  assert.equal(reqs6A[0].systemPrompt.slice(0, idxA), reqs6B[0].systemPrompt.slice(0, idxB));

  // 2) ema-tools/4 兼容路径零退化：保留 selfCognitions、recentLife、memories 且未压缩
  const { res: r4, reqs: reqs4 } = await f4.runTurn('atori', { text: '海风' });
  assert.equal(r4.outcome, 'completed');
  const snap4 = JSON.parse(reqs4[0].systemPrompt.split('\n').at(-1));
  assert.ok(Array.isArray(snap4.memories) && snap4.memories.length > 0);
  assert.ok(Array.isArray(snap4.memoryCues.selfCognitions) && snap4.memoryCues.selfCognitions.length > 0);
  assert.ok(Object.hasOwn(snap4.memoryCues.selfCognitions[0], 'cognitionId'));
  assert.ok(Object.hasOwn(snap4.memoryCues.relevantMemories[0], 'description'));
});
