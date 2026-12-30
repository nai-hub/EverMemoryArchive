import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore, buildStimuliText } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { penguinPolicy } from '../src/gate.mjs';
import { bionicCatalogVersion, bionicTownTools } from '../src/tool-catalog.mjs';
import { setup as townSetup, tool as townTool, data as townData, result as townResult, settings as townSettings, sdk as townSdk } from './ab-fixture.mjs';

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));

test('R12-09 Unit: buildStimuliText 空闲刺激增强 + 普通对话不混入无关 wish + emerge personalDrivers 装配', async t => {
  // 1) 纯函数 buildStimuliText 验证时段词、身体需要、intentions、commitments 与 wishes
  const eveningSec = Math.floor(new Date(2026, 11, 20, 18, 30, 0).getTime() / 1000);
  const morningSec = Math.floor(new Date(2026, 11, 20, 7, 15, 0).getTime() / 1000);

  const initStim = buildStimuliText(
    { place: { name: '海边小屋 · 书房' }, actors: [], observedAt: eveningSec },
    [],
    { text: '一段空闲时间。' },
    {
      isInitiative: true,
      life: { body: { hunger: 'high', thirst: 'low', fatigue: 'high' } },
      plan: {
        intentions: [
          { state: 'active', text: '整理贝壳标本' },
          { state: 'suspended', text: '已暂停事项不应出现' },
        ],
        commitments: [
          { status: 'open', text: '晚上读完灯塔守夜人' },
          { status: 'fulfilled', text: '已完成约定不应出现' },
        ],
      },
      wishes: [
        { kind: 'wish', subject: '露台', value: '想去海景露台吹海风', targetHint: '傍晚看夕阳' },
      ],
    },
  );

  assert.match(initStim, /傍晚/);
  assert.match(initStim, /饥饿/);
  assert.doesNotMatch(initStim, /吃东西|休息|睡觉/);
  assert.match(initStim, /困倦/);
  assert.doesNotMatch(initStim, /口渴/);
  assert.match(initStim, /整理贝壳标本/);
  assert.doesNotMatch(initStim, /已暂停事项不应出现/);
  assert.match(initStim, /晚上读完灯塔守夜人/);
  assert.doesNotMatch(initStim, /已完成约定不应出现/);
  assert.match(initStim, /想去海景露台吹海风/);
  assert.match(initStim, /傍晚看夕阳/);

  const morningStim = buildStimuliText(
    { place: { name: '书房' }, actors: [], observedAt: morningSec },
    [],
    null,
    { isInitiative: true, life: { body: { hunger: 'low', thirst: 'high', fatigue: 'low' } }, plan: {}, wishes: [] },
  );
  assert.match(morningStim, /清晨/);
  assert.match(morningStim, /口渴/);
  assert.doesNotMatch(morningStim, /喝水/);

  // 2) 普通对话回合（extra.isInitiative !== true）不将无关 wish/body/intentions 塞入刺激词
  const chatStim = buildStimuliText(
    { place: { name: '书房' }, actors: [{ name: '主人' }], observedAt: eveningSec },
    [],
    { text: '今天天气不错' },
    {
      isInitiative: false,
      life: { body: { hunger: 'high', thirst: 'high', fatigue: 'high' } },
      plan: { intentions: [{ state: 'active', text: '秘密念头' }], commitments: [{ status: 'open', text: '秘密约定' }] },
      wishes: [{ kind: 'wish', subject: '灯塔', value: '无关愿望灯塔秘境' }],
    },
  );
  assert.doesNotMatch(chatStim, /无关愿望灯塔秘境|秘密念头|秘密约定|饥饿|傍晚/);

  // 3) emerge() 在 isInitiative=true 时输出 personalDrivers，普通会话不输出
  const dir = mkdtempSync(join(tmpdir(), 'ema-r12-sched-unit-'));
  const file = join(dir, 'sched.sqlite');
  let ms = new Date(2026, 11, 20, 18, 30, 0).getTime();
  const store = openStore({ file, projectId: 'r12-s', worldInstanceId: 'r12-sw', clock: () => ms++ });
  const core = openCore({
    store,
    projectId: 'r12-s',
    worldInstanceId: 'r12-sw',
    policy: penguinPolicy,
    personalInChat: true,
  });
  t.after(() => { core.close(); rmSync(dir, { recursive: true, force: true }); });

  core.register({ personaId: 'atori', profile: '喜欢海边散步', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  core.seed({
    places: [{ id: 'study', name: '书房', neighbors: ['terrace'] }, { id: 'terrace', name: '海景露台', neighbors: ['study'] }],
    actors: [{ personaId: 'atori', placeId: 'study' }],
    items: [],
  });

  // 通过真实回合的 remember 工具写入喜好、性格、人际印象与 wish（items 上限 4 条 + 单条 1 次）
  const wake0 = core.signal({ personaId: 'atori', sourceId: 'seed-cog', contentRef: 'initiative', deadline: ms + 60000 });
  const ack0 = core.consume(wake0);
  core.confirm(ack0);
  let step0 = 0;
  await core.run('atori', {
    sdk,
    expectedTurn: ack0.turnId,
    resolve: () => ({ text: '记下心得', background: true, thinking: 'low', prior: [], identity: { displayName: '亚托莉' }, isChatV4: true, bionicMemory: true }),
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      if (step0 === 0) {
        step0++;
        return {
          value: [sdk.toolCall({
            name: 'remember',
            toolCallId: randomUUID(),
            arguments: JSON.stringify({
              items: [
                { operation: 'store', kind: 'preference', subject: '海风', value: '喜欢傍晚去露台吹海风', salience: 9 },
                { operation: 'store', kind: 'trait', subject: '性格', value: '安静而好奇', salience: 8 },
                { operation: 'store', kind: 'wish', subject: '夕阳', value: '想在傍晚去看海景露台日落', targetHint: '海景露台', salience: 9 },
                { operation: 'store', kind: 'relationship_note', subject: '大肥鱼', value: '常一起看海的好友', salience: 7 },
              ],
            }),
          })],
          inputUnits: 100,
          outputUnits: 50,
        };
      }
      if (step0 === 1) {
        step0++;
        return {
          value: [sdk.toolCall({
            name: 'remember',
            toolCallId: randomUUID(),
            arguments: JSON.stringify({
              operation: 'store', kind: 'relationship_note', subject: '主人', value: '最信任的伙伴', salience: 8,
            }),
          })],
          inputUnits: 100,
          outputUnits: 30,
        };
      }
      return { value: [sdk.assistantText('')], inputUnits: 80, outputUnits: 10 };
    },
  });

  const memCtx = {
    worldInstanceId: 'r12-sw', personaId: 'atori', permissionVersion: 1, runtimeGeneration: 1,
    turnId: 'turn-u1', leaseId: 'lease-u1',
  };
  const initCues = core.cognition.emerge(memCtx, '书房 傍晚', { isInitiative: true, unreadSenders: ['大肥鱼'] });
  assert.ok(initCues.personalDrivers);
  assert.equal(initCues.personalDrivers.preferencesAndTraits.length, 2);
  assert.equal(initCues.personalDrivers.activeWishes.length, 1);
  assert.ok(initCues.personalDrivers.activeWishes[0].cognitionRef);
  assert.equal(initCues.personalDrivers.activeWishes[0].targetHint, '海景露台');
  // unreadSenders=['大肥鱼'] 优先排在前面并带 unread:true
  assert.equal(initCues.personalDrivers.pendingSocialThreads[0].subject, '大肥鱼');
  assert.equal(initCues.personalDrivers.pendingSocialThreads[0].unread, true);
  assert.equal(initCues.personalDrivers.pendingSocialThreads[1].subject, '主人');
  assert.equal(initCues.personalDrivers.pendingSocialThreads[1].unread, undefined);

  const nonInitCues = core.cognition.emerge(memCtx, '你好', { isInitiative: false });
  assert.equal(Object.hasOwn(nonInitCues, 'personalDrivers'), false);
});

test('R12-09 E2E: openTown(ema-tools/5) 空闲自主回合 -> personalDrivers + 时段/wish 召回 -> changePlan 排程与硬校验 + remember 更新 wish', async t => {
  // 设初始时间为本地 17:00，推进 49h 后恰好为第三天 18:00 (傍晚)
  let ms = new Date(2026, 11, 20, 17, 0, 0).getTime();
  const f = townSetup(t, {
    bodyRule: 2,
    catalogVersion: bionicCatalogVersion,
    clock: () => ms,
  });

  const created = await f.add('atori');
  const atoriSession = created.people[0].session;
  // 开启自主休闲预算（允许 initiative 自主回合）
  await f.send('settings', townSettings('atori', { leisure: 1 }));

  // 1) 在公开聊天室留下一段“傍晚 海景露台”记忆，并在私聊通过原生 remember 写入喜好、性格与 wish
  await f.say('public', '昨天傍晚在海景露台吹海风真舒服呀', 'atori');
  f.reply.push(
    () => townTool('readRoom', { limit: 5 }),
    () => townTool('sendChat', { room: 'public', text: '是呀，夕阳特别好看' }),
    () => townSdk.assistantText('是呀，夕阳特别好看'),
  );
  assert.equal(await f.pulse(false), 'completed');

  await f.say(atoriSession, '记下你的小愿望吧');
  f.reply.push(
    () => townTool('readChat', { limit: 5 }),
    () => townTool('remember', {
      items: [
        { operation: 'store', kind: 'preference', subject: '露台', value: '喜欢傍晚去海景露台吹海风', salience: 9 },
        { operation: 'store', kind: 'trait', subject: '习惯', value: '遇到好天气喜欢自己规划出门散步', salience: 8 },
        { operation: 'store', kind: 'relationship_note', subject: '主人', value: '喜欢向主人分享夜晚的见闻', salience: 8 },
        { operation: 'store', kind: 'wish', subject: '看夕阳', value: '今晚想去海景露台散步看海', targetHint: '傍晚 海景露台', salience: 9 },
      ],
    }),
    () => townTool('sendChat', { room: atoriSession, text: '嗯嗯，我记住啦！' }),
    () => townSdk.assistantText('嗯嗯，我记住啦！'),
  );
  assert.equal(await f.pulse(false), 'completed');

  // 普通有来信对话轮：memoryCues 不包含 personalDrivers，引导语仍保持 perRound=1 与 原有工具上限语
  const chatReq = f.requests.at(-1);
  const chatSnap = townData(chatReq);
  assert.equal(Object.hasOwn(chatSnap.memoryCues, 'personalDrivers'), false);
  assert.match(chatReq.systemPrompt, /本轮最多调用 12 次工具，按需逐一调用。/);

  // 2) 推进 49 小时进入第三天傍晚 18:00（> 48h 使旧经历退出 L1 workingMemory，且到达自主空闲时间），触发 initiative 回合
  ms += 49 * 3600 * 1000;
  let scheduledWindow = null;
  let wishRefAtInit = null;
  const reqIdxBeforeInit = f.requests.length;

  f.reply.push(
    req => {
      const snap = townData(req);
      // 验证空闲回合无未读消息、无他人在场
      assert.equal(snap.scene.actors?.length ?? 0, 0);
      assert.ok(snap.chatInbox.every(c => c.unreadCount === 0));

      // 验证 personalDrivers 完整注入
      const pd = snap.memoryCues.personalDrivers;
      assert.ok(pd, 'initiative turn must expose memoryCues.personalDrivers');
      assert.ok(pd.preferencesAndTraits.some(p => p.subject === '露台' && p.value.includes('海景露台')));
      assert.equal(pd.activeWishes.length, 1);
      assert.equal(pd.activeWishes[0].subject, '看夕阳');
      assert.equal(pd.activeWishes[0].targetHint, '傍晚 海景露台');
      assert.ok(pd.activeWishes[0].cognitionRef);
      wishRefAtInit = pd.activeWishes[0].cognitionRef;
      assert.ok(pd.pendingSocialThreads.some(s => s.subject === '主人'));

      // 验证 buildStimuliText 将时段（傍晚）+ 活跃 wish 注入，唤醒了昨天傍晚关于海景露台的记忆
      assert.ok(snap.memoryCues.relevantMemories.some(m => (m.what ?? JSON.stringify(m.description ?? '')).includes('海景露台')));

      // R17-06 保留状态和工具上界，不预选日程或愿望的优先级。
      assert.doesNotMatch(req.systemPrompt,/请优先结合/);
      assert.match(req.systemPrompt,/rememberIntent 登记的意愿、changePlan 排入的日程和实际完成是不同状态。受理不等于完成/);
      assert.match(req.systemPrompt, /本轮最多调用 12 次工具，按需逐一调用。/);

      // 先尝试一个非法/非相邻目标的 changePlan -> 必须被 planning.mjs 拒绝，不可被记忆文本绕过
      const startAt = snap.scene.observedAt + 120;
      const endAt = startAt + 180;
      scheduledWindow = { startAt, endAt, timeZone: 'UTC' };
      return townTool('changePlan', {
        operation: 'add',
        planRef: snap.plan.planRef,
        goalRef: 'forged-unreachable-square-ref',
        timeWindow: scheduledWindow,
      });
    },
    req => {
      assert.equal(townResult(req).status, 'rejected');
      assert.equal(townResult(req).reasonCode, 'NOT_AVAILABLE');
      const snap = townData(f.requests[reqIdxBeforeInit]);
      const terraceDest = snap.scene.destinations.find(d => d.name === '海景露台');
      assert.ok(terraceDest);
      // 合法排入相邻地点 "海景露台"
      return townTool('changePlan', {
        operation: 'add',
        planRef: snap.plan.planRef,
        goalRef: terraceDest.destinationRef,
        timeWindow: scheduledWindow,
      });
    },
    req => {
      const res = townResult(req);
      assert.equal(res.status, 'scheduled');
      // 再次尝试在同一冲突时间窗加第二条计划 -> 必须被 planning.mjs 拒绝 CONFLICT
      const kitchenDest = townData(f.requests[reqIdxBeforeInit]).scene.destinations.find(d => d.name === '小厨房');
      return townTool('changePlan', {
        operation: 'add',
        planRef: res.planRef,
        goalRef: kitchenDest.destinationRef,
        timeWindow: scheduledWindow,
      });
    },
    req => {
      assert.equal(townResult(req).status, 'rejected');
      assert.equal(townResult(req).reasonCode, 'CONFLICT');
      // 排程完毕后调用 remember(forget) 划掉已安排/改变念头的 wish
      return townTool('remember', {
        operation: 'forget',
        cognitionRef: wishRefAtInit,
      });
    },
    req => {
      assert.equal(townResult(req).status, 'forgotten');
      return townSdk.assistantText('');
    },
  );

  assert.equal(await f.pulse(true), 'silent');

  // 3) 校验数据库中权威日程已写入且 wish 已变为 forgotten
  const appts = f.db.prepare(`SELECT state, goal FROM appointments WHERE state='scheduled'`).all();
  assert.equal(appts.length, 1);
  assert.equal(JSON.parse(appts[0].goal).to, 'terrace');
  const wishRow = f.one(`SELECT status FROM persona_cognitions WHERE personaId='atori' AND kind='wish' AND subject='看夕阳'`);
  assert.equal(wishRow.status, 'forgotten');

  // 4) 再次进入空闲回合：activeWishes 已清空，已排入日程可见
  ms += 2800 * 1000;
  f.reply.push(req => {
    const snap = townData(req);
    assert.ok(snap.memoryCues.personalDrivers);
    assert.equal(snap.memoryCues.personalDrivers.activeWishes.length, 0);
    return townSdk.assistantText('');
  });
  assert.equal(await f.pulse(true), 'silent');
});
