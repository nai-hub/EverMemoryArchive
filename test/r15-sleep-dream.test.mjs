import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { digest, sessionKey } from '../src/runtime.mjs';
import { penguinPolicy } from '../src/gate.mjs';
import { bionicCatalogVersion, bionicTownTools } from '../src/tool-catalog.mjs';

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
const tool = (name, args, toolCallId = randomUUID()) => sdk.toolCall({ name, arguments: JSON.stringify(args), toolCallId });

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

function createSleepFixture(t, { worldInstanceId = 'r15-sleep-world', denyBudgetRef = { value: false } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r15-sleep-'));
  const file = join(dir, 'sleep.sqlite');
  let ms = Date.UTC(2026, 11, 20, 10, 0, 0);
  const store = openStore({ file, projectId: 'r15-sleep-proj', worldInstanceId, clock: () => ms++ });
  const { db } = store;

  let changedCount = 0;
  const actions = [];
  const core = openCore({
    store,
    projectId: 'r15-sleep-proj',
    worldInstanceId,
    policy: penguinPolicy,
    personalInChat: true,
    onCognitionChanged: () => { changedCount++; },
    admit: () => !denyBudgetRef.value,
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

  core.register({ personaId: 'atori', profile: 'atori-灵魂基线', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  core.seed({
    places: [
      { id: 'plaza', name: '海边广场', neighbors: ['studio'] },
      { id: 'studio', name: '阁楼画室', neighbors: ['plaza'] },
    ],
    actors: [{ personaId: 'atori', placeId: 'plaza' }],
    items: [],
  });

  const runTurn = async (personaId, { room = null, text = '空闲', scope = null, isChatV4 = true, bindingVersion } = {}) => {
    const pv = db.prepare('SELECT permissionVersion FROM people WHERE personaId=?').get(personaId).permissionVersion;
    const bv = bindingVersion ?? pv;
    const route = room ? routeFor(room, bv) : null;
    const wakeId = core.signal({
      personaId,
      sourceId: `turn-${randomUUID()}`,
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
        permit(Buffer.byteLength(wire));
        const next = actions.shift();
        if (typeof next === 'function') {
          const val = next(JSON.parse(wire));
          return { value: Array.isArray(val) ? val : [val], inputUnits: 100, outputUnits: 40 };
        }
        return { value: [sdk.assistantText('好的。')], inputUnits: 80, outputUnits: 20 };
      },
    });
  };

  return {
    db, core, store, actions, runTurn, worldInstanceId,
    getChangedCount: () => changedCount,
  };
}

test('R15-10: 睡眠存量语义归并（突破 64 条截断、supersedesId、evidenceCount、不断链）与严格隐私/类型隔离', async t => {
  const f = createSleepFixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-r15-10', 1));

  // 1) 构造 78 条 active 认知（突破 64 条截断盲区）
  core.cognition.record({ personaId: 'atori', kind: 'self_alias', subject: 'self', value: '莉莉', visibility: 'personal', at: 100 });
  core.cognition.record({ personaId: 'atori', kind: 'owner_alias', subject: 'owner', value: '阿明', visibility: 'personal', at: 101 });
  core.cognition.record({ personaId: 'atori', kind: 'boundary', subject: '作息底线', value: '凌晨两点后不再接高强度工作', visibility: 'personal', at: 102 });

  // 构造私聊事件，使 keep 认知拥有真实 sourceEventId
  const keepSrcEv = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-10', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '晚上肚子饿了就喝点热牛奶配苏打饼干', selfSpoken: false, occurredAt: 110, extract: false,
  });
  const keepPers = core.cognition.record({
    personaId: 'atori', kind: 'preference', subject: '夜宵习惯',
    value: '夜晚觉得饿时偏爱温热牛奶和苏打饼干', visibility: 'personal',
    sourceEventId: keepSrcEv.eventId, salience: 0.86, at: 120,
  });
  const dropPers1 = core.cognition.record({
    personaId: 'atori', kind: 'preference', subject: '深夜饮食',
    value: '睡前小饿的话喜欢来一杯热牛奶搭咸饼干', visibility: 'personal', salience: 0.72, at: 130,
  });
  db.prepare("UPDATE persona_cognitions SET salience=0.86 WHERE cognitionId=?").run(keepPers.cognitionId);
  const dropPers2 = core.cognition.record({
    personaId: 'atori', kind: 'fact', subject: '夜宵习惯',
    value: '经常在深夜加餐喝热牛奶吃饼干', visibility: 'personal', salience: 0.65, at: 140,
  });

  // 2 条 public 近义认知
  const pubEv = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public', seq: 1,
    speaker: 'sakana', text: '广场喷泉边下午太阳很舒服', selfSpoken: false, occurredAt: 150, extract: false,
  });
  const keepPub = core.cognition.record({
    personaId: 'atori', kind: 'preference', subject: '午后去处',
    value: '午后常去广场喷泉长椅晒太阳', visibility: 'public',
    sourceEventId: pubEv.eventId, salience: 0.85, at: 160,
  });
  const dropPub = core.cognition.record({
    personaId: 'atori', kind: 'preference', subject: '晒太阳地点',
    value: '下午喜欢坐在海边广场喷泉旁长椅晒暖阳', visibility: 'public', salience: 0.70, at: 170,
  });

  // 再补充 70 条 filler 认知（超过 64 条），测试第 65..96 条不会落入盲区
  for (let i = 0; i < 35; i++) {
    core.cognition.record({
      personaId: 'atori', kind: 'fact', subject: `公开见闻-${i}`,
      value: `广场第${i}块彩砖有贝壳花纹`, visibility: 'public', salience: 0.82, at: 200 + i,
    });
    core.cognition.record({
      personaId: 'atori', kind: 'fact', subject: `私人笔记-${i}`,
      value: `抽屉第${i}格放着干燥海藻标本`, visibility: 'personal', salience: 0.81, at: 250 + i,
    });
  }
  // 将两条待合并的 personal 认知 salience 故意调低到排在 64 名之后，验证突破 64 截断！
  db.prepare('UPDATE persona_cognitions SET salience=0.52 WHERE cognitionId IN (?,?)').run(dropPers1.cognitionId, dropPers2.cognitionId);

  // 写入待巩固事件
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-10', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '今晚早点休息，别太累', selfSpoken: false, occurredAt: 400, extract: false,
  });
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public', seq: 2,
    speaker: 'aoi_rei', text: '晚上广场的风铃声音真清脆', selfSpoken: false, occurredAt: 410, extract: false,
  });

  // 入睡并推进到 asleep
  f.actions.push(() => tool('sleep', { duration: 600 }));
  await f.runTurn('atori', { room: null, text: '好困，去睡觉了' });
  core.advance(200);

  const sleepAct = db.prepare("SELECT activityId FROM mat_activities WHERE personaId='atori' AND action='sleep' AND status='active'").get();
  const plan = core.cognition.sleepConsolidationPlan('atori', sleepAct.activityId);
  const pubScope = plan.scopes.find(s => s.scopeKind === 'public');
  const privScope = plan.scopes.find(s => s.scopeKind === 'private_session');
  assert.ok(pubScope && privScope);

  // 突破 64 条截断 & 严格隐私隔离
  assert.ok(privScope.existingCognitions.length > 64 && privScope.existingCognitions.length <= 96);
  assert.ok(pubScope.existingCognitions.every(c => c.visibility === 'public'));
  assert.equal(pubScope.existingCognitions.some(c => c.value.includes('热牛奶') || c.value.includes('海藻标本')), false);

  // 绝不把真实 cognitionId 暴露给模型，且非 alias 排在 alias 之前
  for (const item of privScope.existingCognitions) {
    assert.ok(/^C\d{2}$/.test(item.cogRef));
    assert.equal('cognitionId' in item, false);
  }
  const firstAliasIdx = privScope.existingCognitions.findIndex(c => c.kind === 'self_alias' || c.kind === 'owner_alias');
  assert.ok(firstAliasIdx >= 70);

  // 确认落入 65..78 区间的 dropPers1/dropPers2 均被收录
  const findRef = (scope, valueFragment) => scope.existingCognitions.find(c => c.value.includes(valueFragment))?.cogRef;
  assert.ok(findRef(privScope, '温热牛奶'));
  assert.ok(findRef(privScope, '热牛奶搭咸饼干'));
  assert.ok(findRef(privScope, '热牛奶吃饼干'));

  const changedBefore = f.getChangedCount();
  const res = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      const userObj = JSON.parse(req.messages[0].payload.text);
      // 确认 cogRefMap / eventRefMap 未被序列化进 wire
      assert.equal('cogRefMap' in userObj, false);
      assert.equal('eventRefMap' in userObj, false);

      if (userObj.scopeKind === 'private_session') {
        const keepRef = findRef(userObj, '温热牛奶');
        const drop1Ref = findRef(userObj, '热牛奶搭咸饼干');
        const drop2Ref = findRef(userObj, '热牛奶吃饼干');
        const pubKeepRef = findRef(userObj, '广场喷泉长椅晒太阳');
        const aliasRef = userObj.existingCognitions.find(c => c.kind === 'self_alias').cogRef;
        const boundaryRef = userObj.existingCognitions.find(c => c.kind === 'boundary').cogRef;
        const privFillerRef = findRef(userObj, '抽屉第0格');
        return {
          value: [sdk.assistantText(JSON.stringify({
            summary: '晚上和主人互道晚安后入睡',
            tags: ['晚安', '休息'],
            cognitions: [],
            merges: [
              // 合法合并：同属 personal（包含同 compat 组 preference+preference 及同主题 fact->preference）
              {
                keepRef,
                dropRefs: [drop1Ref, drop2Ref],
                mergedValue: '深夜小饿时最喜欢喝热牛奶配苏打饼干',
                reason: '同义宵夜偏好合并',
              },
              // 非法企图 1：试图把 personal 并入 public（必须被宿主跳过）
              {
                keepRef: pubKeepRef,
                dropRefs: [privFillerRef],
                mergedValue: '试图把私人海藻洗白进公开广场偏好',
                reason: '跨隐私洗白测试',
              },
              // 非法企图 2：试图归并 self_alias（必须被宿主跳过）
              {
                keepRef,
                dropRefs: [aliasRef],
                reason: '禁止归并别名',
              },
              // 非法企图 3：试图归并 boundary（必须被宿主跳过）
              {
                keepRef,
                dropRefs: [boundaryRef],
                reason: '禁止误消boundary',
              },
            ],
          }))],
          inputUnits: 120,
          outputUnits: 60,
        };
      }

      // public scope
      const pubKeepRef = findRef(userObj, '广场喷泉长椅晒太阳');
      const pubDropRef = findRef(userObj, '长椅晒暖阳');
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: '傍晚广场风铃随海风轻响',
          tags: ['广场', '风铃'],
          cognitions: [],
          merges: [
            { keepRef: pubKeepRef, dropRefs: [pubDropRef], reason: '公开同义归并' },
            // 伪造不存在的 C999 -> 被容错丢弃，不连累正常落库
            { keepRef: 'C999', dropRefs: [pubKeepRef], reason: '伪造引用' },
          ],
        }))],
        inputUnits: 100,
        outputUnits: 45,
      };
    },
  });

  assert.equal(res.status, 'completed');
  assert.equal(res.scopesCompleted, 2);
  assert.ok(f.getChangedCount() > changedBefore);

  // 验证 personal 归并结果：drop 置 superseded + supersedesId=keepId；keep evidenceCount += 2、保留原 sourceEventId
  const keepAfter = db.prepare('SELECT * FROM persona_cognitions WHERE cognitionId=?').get(keepPers.cognitionId);
  const d1After = db.prepare('SELECT * FROM persona_cognitions WHERE cognitionId=?').get(dropPers1.cognitionId);
  const d2After = db.prepare('SELECT * FROM persona_cognitions WHERE cognitionId=?').get(dropPers2.cognitionId);
  assert.equal(keepAfter.status, 'active');
  assert.equal(keepAfter.value, '深夜小饿时最喜欢喝热牛奶配苏打饼干');
  assert.equal(keepAfter.evidenceCount, 3);
  assert.equal(keepAfter.salience, 0.86);
  assert.equal(keepAfter.sourceEventId, keepSrcEv.eventId);
  assert.equal(d1After.status, 'superseded');
  assert.equal(d1After.supersedesId, keepPers.cognitionId);
  assert.equal(d2After.status, 'superseded');
  assert.equal(d2After.supersedesId, keepPers.cognitionId);

  // 验证 public 归并结果
  const pubKeepAfter = db.prepare('SELECT * FROM persona_cognitions WHERE cognitionId=?').get(keepPub.cognitionId);
  const pubDropAfter = db.prepare('SELECT * FROM persona_cognitions WHERE cognitionId=?').get(dropPub.cognitionId);
  assert.equal(pubKeepAfter.status, 'active');
  assert.equal(pubKeepAfter.evidenceCount, 2);
  assert.equal(pubKeepAfter.sourceEventId, pubEv.eventId);
  assert.equal(pubDropAfter.status, 'superseded');
  assert.equal(pubDropAfter.supersedesId, keepPub.cognitionId);

  // 验证跨隐私、别名、boundary 均未被误合并
  const aliasRow = db.prepare("SELECT status FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias'").get();
  const boundaryRow = db.prepare("SELECT status FROM persona_cognitions WHERE personaId='atori' AND kind='boundary'").get();
  const fillerRow = db.prepare("SELECT status FROM persona_cognitions WHERE personaId='atori' AND subject='私人笔记-0'").get();
  assert.equal(aliasRow.status, 'active');
  assert.equal(boundaryRow.status, 'active');
  assert.equal(fillerRow.status, 'active');
  assert.equal(pubKeepAfter.value, '午后常去广场喷泉长椅晒太阳');

  // P2 纵深加固验证：在私域作用域下，即使模型或调用方拿到 public 的 cogRef 企图合并两条 public 认知（改写 mergedValue）或修剪 public fact，也必须全部被宿主跳过
  core.advance(900);
  const privFollowEv = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-10', sessionId: privKey, bindingVersion: 1,
    seq: 3, speaker: '主人', text: '明天记得带伞', selfSpoken: false, occurredAt: 910, extract: false,
  });
  const pubFact0 = db.prepare("SELECT cognitionId, value, salience, status FROM persona_cognitions WHERE personaId='atori' AND subject='公开见闻-0' AND status='active'").get();
  const pubFact1 = db.prepare("SELECT cognitionId, value, salience, status FROM persona_cognitions WHERE personaId='atori' AND subject='公开见闻-1' AND status='active'").get();
  assert.ok(pubFact0 && pubFact1);

  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '再小憩一下' });
  core.advance(960);

  const sleepAct2 = db.prepare("SELECT activityId FROM mat_activities WHERE personaId='atori' AND action='sleep' AND status='active'").get();
  const plan2 = core.cognition.sleepConsolidationPlan('atori', sleepAct2.activityId);
  assert.equal(plan2.scopes.length, 1);
  assert.equal(plan2.scopes[0].scopeKind, 'private_session');

  const resPrivGuard = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      const userObj = JSON.parse(req.messages[0].payload.text);
      const pf0Ref = findRef(userObj, '第0块彩砖');
      const pf1Ref = findRef(userObj, '第1块彩砖');
      const pubKRef = findRef(userObj, '广场喷泉长椅晒太阳');
      assert.ok(pf0Ref && pf1Ref && pubKRef);
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: '主人提醒明天带伞',
          tags: ['带伞'],
          cognitions: [],
          merges: [
            { keepRef: pf0Ref, dropRefs: [pf1Ref], mergedValue: '私聊语境篡改公开见闻', reason: '越界合并public' },
          ],
          prunes: [
            { cogRef: pf0Ref, action: 'archive', reason: '越界归档public fact' },
            { cogRef: pf1Ref, action: 'demote', reason: '越界降权public fact' },
          ],
        }))],
        inputUnits: 90,
        outputUnits: 45,
      };
    },
  });
  assert.equal(resPrivGuard.status, 'completed');
  const pubFact0After = db.prepare("SELECT value, salience, status FROM persona_cognitions WHERE cognitionId=?").get(pubFact0.cognitionId);
  const pubFact1After = db.prepare("SELECT value, salience, status FROM persona_cognitions WHERE cognitionId=?").get(pubFact1.cognitionId);
  assert.deepEqual({ ...pubFact0After }, { value: pubFact0.value, salience: pubFact0.salience, status: 'active' });
  assert.deepEqual({ ...pubFact1After }, { value: pubFact1.value, salience: pubFact1.salience, status: 'active' });
});

test('R15-11: 记忆强度再平衡（replayEventIds 封顶365 & prunes 仅限过期 fact）与畸形容错/确定性降级', async t => {
  const denyBudgetRef = { value: false };
  const f = createSleepFixture(t, { denyBudgetRef });
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-r15-11', 1));
  const privSessionHash = digest([privKey, 1]);

  // 1) 先写入 2 条重要历史锚点事件与 1 条其他会话事件
  const hAnchor1 = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-11', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '主人', text: '把星辰指南针郑重交给你保管', selfSpoken: false, occurredAt: 100, extract: false,
  });
  const hAnchor2 = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-11', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '约定秋天一起去看潮汐灯会', selfSpoken: false, occurredAt: 120, extract: false,
  });
  const otherPubEv = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public', seq: 1,
    speaker: 'sakana', text: '今天海鸥飞得很低', selfSpoken: false, occurredAt: 130, extract: false,
  });

  // 完成第一次睡眠使锚点成为已巩固历史，并手动预设 hAnchor1 接近 365 上限 & faded，hAnchor2 稳定度为 14
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'pre-sleep-1', session: privSessionHash,
    summaryText: '收到指南针与灯会约定', semanticTags: ['指南针'], sourceEventIds: [hAnchor1.eventId, hAnchor2.eventId],
    at: 200,
  });
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'pre-sleep-pub', session: digest([sessionKey(routeFor('public', 1)), 1]),
    summaryText: '海鸥飞过', semanticTags: ['海鸥'], sourceEventIds: [otherPubEv.eventId],
    at: 200,
  });
  db.prepare(`UPDATE cognition_memory_meta SET importance=0.85, stabilityDays=320.0, reachability='faded' WHERE eventId=?`).run(hAnchor1.eventId);
  db.prepare(`UPDATE cognition_memory_meta SET importance=0.75, stabilityDays=14.0, reachability='vivid' WHERE eventId=?`).run(hAnchor2.eventId);

  // 2) 构造多种认知检验 prunes 白名单保护
  const lowFactDemote = core.cognition.record({ personaId: 'atori', kind: 'fact', subject: '临时天气', value: '上午十点广场飘过一小阵毛毛雨', visibility: 'personal', salience: 0.45, at: 210 });
  const lowFactArchive = core.cognition.record({ personaId: 'atori', kind: 'fact', subject: '临时摆设', value: '门口临时摆了一天蓝色水桶', visibility: 'personal', salience: 0.60, at: 220 });
  const highFactProtected = core.cognition.record({ personaId: 'atori', kind: 'fact', subject: '重要线索', value: '阁楼暗格钥匙藏在画架底座里', visibility: 'personal', salience: 0.85, at: 230 });
  const boundaryCog = core.cognition.record({ personaId: 'atori', kind: 'boundary', subject: '个人秘密', value: '不向陌生人透露主人住处', visibility: 'personal', salience: 0.90, at: 240 });
  const aliasCog = core.cognition.record({ personaId: 'atori', kind: 'self_alias', subject: 'self', value: '莉莉', visibility: 'personal', at: 250 });
  const traitCog = core.cognition.record({ personaId: 'atori', kind: 'trait', subject: '细心', value: '总会顺手把茶杯擦干摆齐', visibility: 'personal', salience: 0.80, at: 260 });
  const relCog = core.cognition.record({ personaId: 'atori', kind: 'relationship_note', subject: '主人', value: '很信任主人的直觉', visibility: 'personal', salience: 0.88, at: 270 });
  db.prepare("UPDATE persona_cognitions SET salience=0.45 WHERE cognitionId=?").run(lowFactDemote.cognitionId);
  db.prepare("UPDATE persona_cognitions SET salience=0.60 WHERE cognitionId=?").run(lowFactArchive.cognitionId);
  db.prepare("UPDATE persona_cognitions SET salience=0.85 WHERE cognitionId=?").run(highFactProtected.cognitionId);
  db.prepare("UPDATE persona_cognitions SET salience=0.90 WHERE cognitionId=?").run(boundaryCog.cognitionId);
  db.prepare("UPDATE persona_cognitions SET salience=0.80 WHERE cognitionId=?").run(traitCog.cognitionId);
  db.prepare("UPDATE persona_cognitions SET salience=0.88 WHERE cognitionId=?").run(relCog.cognitionId);

  // 3) 新事件入睡
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-11', sessionId: privKey, bindingVersion: 1,
    seq: 3, speaker: '主人', text: '晚上给指南针上了一层防锈油', selfSpoken: false, occurredAt: 500, extract: false,
  });

  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '先睡啦' });
  core.advance(100);

  const sleepAct = db.prepare("SELECT activityId FROM mat_activities WHERE personaId='atori' AND action='sleep' AND status='active'").get();
  const plan = core.cognition.sleepConsolidationPlan('atori', sleepAct.activityId);
  assert.equal(plan.scopes.length, 1);
  const scope = plan.scopes[0];
  // recentAnchors 只含同作用域历史事件，绝不含 public 的 otherPubEv
  assert.equal(scope.recentAnchors.length, 2);
  assert.ok(scope.recentAnchors.every(a => /^H\d{2}$/.test(a.eventRef)));
  assert.equal(scope.recentAnchors.some(a => a.summarySnippet.includes('海鸥')), false);

  const h1Ref = scope.recentAnchors.find(a => a.summarySnippet.includes('指南针')).eventRef;
  const h2Ref = scope.recentAnchors.find(a => a.summarySnippet.includes('灯会')).eventRef;
  const refOf = sub => scope.existingCognitions.find(c => c.subject === sub).cogRef;

  let calls = 0;
  const res = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      calls++;
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: '睡前保养了星辰指南针',
          tags: ['指南针', '保养'],
          cognitions: [{ kind: 'preference', subject: '工具保养', value: '喜欢睡前擦拭重要物件', salience: 8 }],
          replayEventIds: [h1Ref, h2Ref, 'H99'],
          prunes: [
            { cogRef: refOf('临时天气'), action: 'demote', reason: '过期天气流水账' },
            { cogRef: refOf('临时摆设'), action: 'archive', reason: '过期一次性摆设' },
            { cogRef: refOf('重要线索'), action: 'archive', reason: '试图遗忘高显著度fact' },
            { cogRef: refOf('个人秘密'), action: 'archive', reason: '越权修剪boundary' },
            { cogRef: refOf('self'), action: 'demote', reason: '越权修剪alias' },
            // 再直接验证畸形项（非法的 action）不连累前面合法字段
            { cogRef: refOf('细心'), action: 'delete', reason: '非法action' },
          ],
          merges: [
            { keepRef: '', dropRefs: [refOf('临时天气')] },
            { keepRef: refOf('临时天气'), dropRefs: [] },
          ],
          associations: [
            { fromRef: 'E01', toRef: 'E01', relation: 'sleep_theme', weight: 0.7 },
          ],
        }))],
        inputUnits: 120,
        outputUnits: 60,
      };
    },
  });
  assert.equal(res.status, 'completed');
  assert.equal(calls, 1);

  // 验证 replayEventIds 强化（<= 365 封顶、vivid、lastRecalledWorldAt 更新）
  const m1 = db.prepare('SELECT stabilityDays, reachability, lastRecalledWorldAt FROM cognition_memory_meta WHERE eventId=?').get(hAnchor1.eventId);
  const m2 = db.prepare('SELECT stabilityDays, reachability, lastRecalledWorldAt FROM cognition_memory_meta WHERE eventId=?').get(hAnchor2.eventId);
  assert.equal(m1.stabilityDays, 365);
  assert.equal(m1.reachability, 'vivid');
  assert.ok(m1.lastRecalledWorldAt > 0);
  assert.equal(m2.stabilityDays, 17.5);
  assert.equal(m2.reachability, 'vivid');

  // 验证 prunes 生效边界
  const rDemote = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(lowFactDemote.cognitionId);
  const rArchive = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(lowFactArchive.cognitionId);
  const rHighFact = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(highFactProtected.cognitionId);
  const rBound = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(boundaryCog.cognitionId);
  const rAlias = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(aliasCog.cognitionId);
  const rTrait = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(traitCog.cognitionId);
  const rRel = db.prepare('SELECT status, salience FROM persona_cognitions WHERE cognitionId=?').get(relCog.cognitionId);
  assert.equal(rDemote.status, 'active');
  assert.equal(rDemote.salience, 0.2);
  assert.equal(rArchive.status, 'forgotten');
  assert.equal(rHighFact.status, 'active'); // 高显著度 fact 绝不可直接遗忘
  assert.equal(rHighFact.salience, 0.55);
  assert.equal(rBound.status, 'active');
  assert.equal(rBound.salience, 0.90);
  assert.equal(rAlias.status, 'active');
  assert.equal(rTrait.status, 'active');
  assert.equal(rRel.status, 'active');

  // 验证合法新认知仍然正常落库，且同一睡眠不再重跑
  assert.ok(db.prepare("SELECT 1 FROM persona_cognitions WHERE personaId='atori' AND subject='工具保养' AND status='active'").get());
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 1, outputUnits: 1 }; } }), null);
  assert.equal(calls, 1);

  // 4) 直接调用 commitSleepConsolidation 验证 trait/relationship_note 即使 action='demote'/'archive' 也严格被拒
  const directEv = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-11', sessionId: privKey, bindingVersion: 1,
    seq: 4, speaker: '主人', text: '又整理了一遍工具箱', selfSpoken: false, occurredAt: 550, extract: false,
  });
  const directRes = core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'direct-prune-guard', session: privSessionHash,
    summaryText: '整理工具箱', semanticTags: ['工具'], sourceEventIds: [directEv.eventId],
    prunes: [
      { cogRef: traitCog.cognitionId, action: 'demote' },
      { cogRef: relCog.cognitionId, action: 'archive' },
    ],
    replayEventIds: [otherPubEv.eventId], // 跨 session 的 eventId 必须被宿主拦截
    at: 560,
  });
  assert.equal(directRes.prunedCount, 0);
  assert.equal(directRes.replayedCount, 0);
  assert.equal(db.prepare('SELECT salience, status FROM persona_cognitions WHERE cognitionId=?').get(traitCog.cognitionId).salience, 0.80);
  assert.equal(db.prepare('SELECT status FROM persona_cognitions WHERE cognitionId=?').get(relCog.cognitionId).status, 'active');

  // 5) 第二次入睡：预算拒绝时确定性退化，不打断睡眠且至多 0/1 次尝试无重试风暴
  core.advance(500);
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-11', sessionId: privKey, bindingVersion: 1,
    seq: 5, speaker: '主人', text: '夜深了听见海浪声', selfSpoken: false, occurredAt: 510, extract: false,
  });
  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '再睡一会儿' });
  core.advance(560);

  denyBudgetRef.value = true;
  const budgetRes = await core.consolidateSleep({
    sdk,
    generate: async () => { calls++; return { value: [], inputUnits: 1, outputUnits: 1 }; },
  });
  assert.equal(budgetRes.status, 'degraded');
  assert.equal(budgetRes.reason, 'local-budget');
  assert.equal(calls, 1);
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 1, outputUnits: 1 }; } }), null);
  assert.equal(calls, 1);

  // 6) 第三次入睡：模型不可用时确定性退化
  denyBudgetRef.value = false;
  core.advance(900);
  core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-11', sessionId: privKey, bindingVersion: 1,
    seq: 6, speaker: '主人', text: '清晨窗边海风徐徐', selfSpoken: false, occurredAt: 910, extract: false,
  });
  f.actions.push(() => tool('sleep', { duration: 120 }));
  await f.runTurn('atori', { room: null, text: '第三次睡' });
  core.advance(960);

  const degRes = await core.consolidateSleep({ sdk, generate: undefined });
  assert.equal(degRes.status, 'degraded');
  assert.equal(degRes.reason, 'CAPABILITY_UNAVAILABLE');
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 1, outputUnits: 1 }; } }), null);
  assert.equal(calls, 1);
});

test('R15-12: 跨情境关联织网（sleep_theme 双向边接入 recall/emerge 1-hop 扩散）与跨 session/pv 拦截', async t => {
  const f = createSleepFixture(t);
  const { db, core } = f;
  const privKey = sessionKey(routeFor('priv-r15-12', 1));
  const privSessionHash = digest([privKey, 1]);
  const pubSessionHash = digest([sessionKey(routeFor('public', 1)), 1]);

  // Day 1 事件（海边栈桥 · 银色螺壳，与 Day 3 相隔 3 天且无字面重合词、无同说话人机械边）
  const day1Ev = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-12', sessionId: privKey, bindingVersion: 1,
    seq: 1, speaker: '老船长', text: '在海边栈桥捡到一枚银色螺壳送给你', selfSpoken: false, occurredAt: 100, extract: false,
  });
  // 另一作用域事件（public）
  const pubEv = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'public', seq: 1,
    speaker: 'sakana', text: '广场新开了花卉摊子', selfSpoken: false, occurredAt: 110, extract: false,
  });

  // 先巩固 Day 1 与 public 事件，使其进入 recentAnchors
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'sleep-day1', session: privSessionHash,
    summaryText: '在栈桥收到银色螺壳', semanticTags: ['螺壳'], sourceEventIds: [day1Ev.eventId], at: 150,
  });
  core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'sleep-day1-pub', session: pubSessionHash,
    summaryText: '广场花卉摊子', semanticTags: ['花卉'], sourceEventIds: [pubEv.eventId], at: 150,
  });
  db.prepare('UPDATE cognition_memory_meta SET importance=0.80 WHERE eventId=?').run(day1Ev.eventId);

  // Day 3 事件（阁楼画室 · 珍珠母贝颜料，无“栈桥/银色/螺壳”关键词）
  const day3At = 100 + 3 * 86400;
  const day3Ev = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-12', sessionId: privKey, bindingVersion: 1,
    seq: 2, speaker: '主人', text: '今晚在阁楼画室调出很温柔的珍珠母贝颜料', selfSpoken: false, occurredAt: day3At, extract: false,
  });

  f.actions.push(() => tool('sleep', { duration: 600 }));
  await f.runTurn('atori', { room: null, text: '去睡了' });
  core.advance(200);

  const sleepAct = db.prepare("SELECT activityId FROM mat_activities WHERE personaId='atori' AND action='sleep' AND status='active'").get();
  const plan = core.cognition.sleepConsolidationPlan('atori', sleepAct.activityId);
  const scope = plan.scopes.find(s => s.scopeKind === 'private_session');
  assert.ok(scope);
  const anchorRef = scope.recentAnchors.find(a => a.summarySnippet.includes('银色螺壳')).eventRef;
  const curRef = scope.events.find(e => e.eventId === day3Ev.eventId).eventRef;

  const res = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      return {
        value: [sdk.assistantText(JSON.stringify({
          summary: '在阁楼画室调出珍珠母贝颜料',
          tags: ['画室', '颜料'],
          cognitions: [],
          associations: [
            { fromRef: curRef, toRef: anchorRef, relation: 'sleep_theme', weight: 0.72 },
          ],
        }))],
        inputUnits: 100,
        outputUnits: 45,
      };
    },
  });
  assert.equal(res.status, 'completed');

  // 1) 校验双向 sleep_theme 关联边
  const edges = db.prepare(`SELECT fromEventId, toEventId, relation, weight FROM memory_associations
    WHERE personaId='atori' AND relation='sleep_theme' ORDER BY fromEventId ASC`).all();
  assert.equal(edges.length, 2);
  assert.ok(edges.some(e => e.fromEventId === day3Ev.eventId && e.toEventId === day1Ev.eventId && e.weight === 0.72));
  assert.ok(edges.some(e => e.fromEventId === day1Ev.eventId && e.toEventId === day3Ev.eventId && e.weight === 0.72));

  // 2) recall 1-hop 扩散命中跨天跨地点记忆（搜索 Day 3 “珍珠母贝颜料” -> associatedMemories 命中 Day 1 “银色螺壳”）
  const privCtx = {
    worldInstanceId: f.worldInstanceId,
    personaId: 'atori',
    permissionVersion: 1,
    runtimeGeneration: 1,
    sessionId: privKey,
    bindingVersion: 1,
    turnId: 'turn-r15-12-recall',
    leaseId: 'lease-r15-12',
    chatV4: true,
    bionicMemory: true,
    privateLifeRecall: true,
  };
  const rec = core.cognition.recall(privCtx, { query: '珍珠母贝颜料', scope: 'session', depth: 'deep' });
  assert.equal(rec.status, 'recalled');
  assert.ok(rec.memories.some(m => m.description?.text?.includes('珍珠母贝颜料')));
  assert.ok(rec.associatedMemories?.some(m => m.description?.text?.includes('银色螺壳') && m.associated?.relation === 'sleep_theme'));

  // 3) 推进到 Day 6（超过 48h 工作记忆窗），emerge 1-hop 扩散命中跨天跨地点记忆
  core.advance(6 * 86400);
  const cues = core.cognition.emerge(privCtx, '珍珠母贝颜料', { bionicMemory: true, promptCompact: true });
  const allRelevant = [...(cues.relevantMemories ?? []), ...(cues.memories ?? [])];
  assert.ok(allRelevant.some(m => (m.what ?? '').includes('银色螺壳') || m.description?.text?.includes('银色螺壳')));

  // 4) 验证跨 session / 跨 permissionVersion 非法连边被宿主严格拦截丢弃
  core.advance(6 * 86400 + 600);
  const day4Ev = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 1, room: 'priv-r15-12', sessionId: privKey, bindingVersion: 1,
    seq: 3, speaker: '主人', text: '把画框擦得干干净净', selfSpoken: false, occurredAt: 700, extract: false,
  });
  const badCrossSession = core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 1, sleepActivityId: 'sleep-cross-session', session: privSessionHash,
    summaryText: '擦画框', semanticTags: ['画框'], sourceEventIds: [day4Ev.eventId],
    associations: [
      { fromRef: day4Ev.eventId, toRef: pubEv.eventId, relation: 'sleep_theme', weight: 0.75 },
    ],
    at: 710,
  });
  assert.equal(badCrossSession.associatedCount, 0);
  assert.equal(db.prepare(`SELECT count(*) n FROM memory_associations WHERE personaId='atori' AND (fromEventId=? OR toEventId=?)`).get(pubEv.eventId, pubEv.eventId).n, 0);

  // 轮换到 permissionVersion = 2，验证跨 permissionVersion 连边被拦截
  core.rotate('atori', 1, { enabled: true, tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  const privKeyV2 = sessionKey(routeFor('priv-r15-12', 2));
  const privSessionHashV2 = digest([privKeyV2, 2]);
  const v2Ev = core.cognition.rememberChat({
    personaId: 'atori', permissionVersion: 2, room: 'priv-r15-12', sessionId: privKeyV2, bindingVersion: 2,
    seq: 1, speaker: '主人', text: '新年第一天在画室窗边晒画布', selfSpoken: false, occurredAt: 800, extract: false,
  });
  const badCrossPv = core.cognition.commitSleepConsolidation({
    personaId: 'atori', permissionVersion: 2, sleepActivityId: 'sleep-cross-pv', session: privSessionHashV2,
    summaryText: '晒画布', semanticTags: ['画布'], sourceEventIds: [v2Ev.eventId],
    associations: [
      { fromRef: v2Ev.eventId, toRef: day1Ev.eventId, relation: 'sleep_theme', weight: 0.75 },
    ],
    at: 810,
  });
  assert.equal(badCrossPv.associatedCount, 0);
  assert.equal(db.prepare(`SELECT count(*) n FROM memory_associations WHERE personaId='atori' AND (fromEventId=? OR toEventId=?)`).get(v2Ev.eventId, v2Ev.eventId).n, 0);
});
