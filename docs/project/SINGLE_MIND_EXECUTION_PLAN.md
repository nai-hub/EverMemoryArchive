# 单一真实心智（Single Grounded Mind）联合重构执行计划

- **文档状态：** Active
- **Owner：** `ema_leader`
- **协同成员：** `ema_runtime`、`ema_life_world`、`ema_webui`、`ema_ops`、`ema_qa`
- **创建日期：** 2026-12-14
- **权威依据：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3、`AGENTS.md`

---

## 一、联合审计发现的 6 项底层原则性问题

基于代码审查与线上 `atori` 持久数据核查（`cognitive-state.json`、`activities.sqlite`、`world-kernel.sqlite`、`chat-session.json`），当前系统存在以下跨模块结构性矛盾：

1. **双主动管线割裂与事实编造**：`EmaActivityScheduler`（`activities.sqlite` + `<Event type="idle_wakeup">`）与 `lifeLoop` / `triggerProactiveWorldShare`（`world-kernel.sqlite` + `daily_plans`）各自独立运行、各记冷却与未回复计数；前者看不到全镇地点与真实日程，导致出现编造“去鱼市”写入记忆或否认“雪山/滑雪场”存在。
2. **内部系统事件污染长期记忆**：`parseSessionTraceTurns` 将 `<Event type="idle_wakeup">`（含 `cooldown_active`、剩余冷却分钟等内部提示）和静默巡检写入 D0，导致线上 `memoryIndex` 约 30%（13/44 条）为系统静默流水账，并在 `open_loops` 中连续复制出 4 条“练琴”、4 条“杂炊”。
3. **长会话在线记忆盲窗**：`computeAgentsStylePrefixHash` 仅哈希 `AGENTS.md` `## 7.` 之前以保护 KV Cache，导致不轮换会话时在线 `worldRouteSessionId` 无法即时看见新落库的 `memoryIndex`、`softThreads` 与 `commonGround`。
4. **多套待办存储各自为战与世界失明**：`personal-memo.sqlite` 闲置，`open_loops` 缺语义聚类与自动清理；`KernelRealityManifest` 缺少 `<KnownWorldPlaces>` 全景视野。
5. **聊天不能受控驱动世界行动**：`ema-beta-world` 技能缺少受内核白名单保护的 `move` / `interact` 命令，对话中产生即时想法只能干聊。
6. **对话历史单文件无限膨胀与跨天时间感缺失**：`chat-session.json` 无热冷归档边界，长间隔恢复对话缺少 `<TimeGapContext>`。

---

## 二、五大架构不变式（不可违背）

1. **单一现实源**：物理地点、可去处、当前位置与真实事件唯一权威为 `world-kernel.sqlite`；未在内核提交的出行不得写为“今天去了哪里”。
2. **单一发声与防打扰总闸**：所有主动外发共用统一冷却、安静时段、每日上限与 7 天无回复退避账本。
3. **纯净记忆边界**：只存档真实人机交互、真实世界事件与真实发出的主动消息；内部静默/冷却信号永不入长期记忆与 `open_loops`。
4. **静态人格 + 动态记忆分离**：`AGENTS.md` 固化核心人格与协议（稳定 KV Cache）；动态记忆、全镇地点、有效待办与时间间隔按 Turn 预算受控注入。
5. **说与做统一**：对话约定可跨日进入 `daily_plans` 并履约回响，也可在白名单门禁下当场行动。

---

## 三、分阶段实施与严格验收标准

### Phase 1：止血、净化记忆与清理重复待办
- **目标**：切断内部系统事件对记忆与 `open_loops` 的污染，升级语义去重与 48h 轻关怀自动清理，并提供可审计的干跑/清理机制消除历史冗余。
- **核心改动范围**：
  - `packages/ema/src/cognition/llm-client.ts` & `packages/ema/src/cognition/types.ts`：`parseSessionTraceTurns` 识别 `<Event type="idle_wakeup">` / `<Event type="defer_elapsed">`；静默无对外发消息的内部巡检不再产出 `LiveConversationTurn`；已发声的主动巡检清洗输入标签并标记 `turnSource: "proactive_outbound"`。
  - `packages/ema/src/dreaming/micro-dream.ts`：`runD0` 跳过纯内部无入站/无外发批次；`proactive_outbound` 仅允许 `resolvedLoopIds` 与记忆摘要，**禁止再生成新 `openLoops`**；`d0Prompt` 增加 `updateLoopId` 支持原地更新旧待办。
  - `packages/ema/src/activities/store.ts` & `packages/ema/src/activities/scheduler.ts`：`applyD0OpenLoopDelta` 接入 `updateLoopId` 与**语义主题关键词聚类去重**（如共享核心动作/食物/主题词合并），`care_followup` 单路由保留活跃上限（最多 5 条）；`EmaActivityScheduler` 每次 tick 自动调用 `pruneStaleCareLoops()`；提供带 dry-run 证明的存量去重清理函数 `remediateDuplicateOpenLoopsAndNoiseMemory`。
  - `packages/use-ema/src/index.ts`：`onActorWakeupCompleted` 仅在真实发出消息（`postedProactive === true`）时通知 D0，静默巡检 0 D0 模型消耗。
- **Phase 1 验收标准**：
  1. 静默 `idle_wakeup` 回合 **0 次**进入 `cold-archive.sqlite`、`memoryIndex` 与 `open_loops`。
  2. 连续多轮相似话题（如“练琴轻声回访” vs “轻声问练琴”、“晚上露一手” vs “晚上聊杂炊进展”）合并更新为同一条，不产生重复待办。
  3. `scheduler.ts` 正常 tick 自动清理 >48h 的 `care_followup` 而不误伤 `action_commitment`。
  4. 独立 `ema_qa` 审查 **GO (`P0=0, P1=0`)**，全仓 `build` / `typecheck` / `test` 全通过；若执行线上 `atori` 存量噪音清理，需先由 `ema_ops` 验证 dry-run 报告且不伤及真实记忆与 `action_commitment`（如 `明天拍景分享`）。

### Phase 2：统一主动门禁、动态记忆检索与全景世界认知
- **目标**：消除双主动管线割裂，让在线长会话实时看见全部相关记忆与全镇地点，并注入跨天时间感。
- **核心改动范围**：
  - `packages/ema/src/kernel/world-kernel.ts` & `packages/use-ema/src/services/autonomous-life.ts` & `packages/ema/src/activities/scheduler.ts`：统一主动外发门禁与计数同步（Kernel `proactive_preferences` 与 Scheduler `proactive_deliveries` 共享冷却、日上限与连续未回退避；`idle_wakeup` 严禁在无事实依据下编造出行经历）。
  - `packages/ema/src/kernel/world-kernel.ts`：`buildContextManifestXml` 新增精简 `<KnownWorldPlaces>`（列出全镇与各区域可见公开地点名称，隔离 `private-storage` 与他人小屋）。
  - `packages/use-ema/src/services/world-dispatch.ts` & `packages/use-ema/src/module.ts` & `packages/ema/src/prompts/world-turn.ts`：
    - 升级动态 `<RelevantMemories>`：按时间近因 + 当前消息/地点关键词相关性从 `memoryIndex` + `l1MemoryIndex` + `softThreads` + `commonGround` 确定性召回 Top 6 条（附 `sceneId`），消除 18k token 刷新前的新记忆盲窗；
    - 注入 `<TimeGapContext>`（超过 2 小时或跨自然日时显式标出时间差）。
- **Phase 2 验收标准**：
  1. 主动分享（`ActivityScheduler`、`triggerProactiveWorldShare`、`triggerDailyJournalShare`）共享同一份冷却与连续未回复状态，不互相绕过；
  2. 角色在长会话不重置条件下，能立即回忆起 D0 刚写入（非最后 3 条也含关键词召回）与 D1 阶段摘要中的历史事实；
  3. 角色能准确答出全镇与雪山/滑雪场/花房等全部可见地点，绝不暴露 `private-storage` 或他人小屋；
  4. 独立 `ema_qa` **GO (`P0=0, P1=0`)**，全仓构建与测试通过。

### Phase 3：对话当场行动工具、`AGENTS.md` 固化与消息热冷归档
- **目标**：打通聊天→世界即时行动、稳定 KV Cache 与长久运行不膨胀。
- **核心改动范围**：
  - `packages/ema/src/cli.ts` & `packages/use-ema/skills/ema-beta-world/SKILL.md`：新增受内核门禁保护的 `ema world kernel move` / `interact` 命令（严格校验禁用态、睡眠锁、`private-storage` 与他人小屋，复用 `/kernel/move-to` & `/kernel/intent`）。
  - `packages/ema/src/cognition/persona-mutator.ts` & `packages/use-ema/src/services/persona-store.ts`：`AGENTS.md` 剥离易变 `memoryIndex`（或保持纯静态锚点），全量由 `<RelevantMemories>` 承担，确保长期会话 KV Cache 稳定。
  - `packages/use-ema/src/services/chat-session.ts` & `packages/use-ema/src/module.ts`：`chat-session.json` 保留最近 200 条热窗口，超限历史消息安全归档至 `chat-archive.sqlite` 并支持分页回溯接口。
- **Phase 3 验收标准**：
  1. 对话中请求角色前往某可见地点或互动某公开物体时，角色可当场调用 `ema world kernel move/interact` 改变内核状态并基于真实新视角回复；睡眠态/禁用态/私密地点严格 403/409 拒绝。
  2. `AGENTS.md` 在 D0/D1 记忆增长后不引发无关 KV Cache 失效。
  3. `chat-session.json` 超过阈值自动归档且历史记录可无缝查询，0 消息丢失。
  4. 独立 `ema_qa` **GO (`P0=0, P1=0`)**、`ema_ops` 更新前后核验通过并发布新版本。

---

## 四、阶段进度追踪表（每阶段回看核对）

| 阶段 | 状态 | 实际交付与改动核对 | QA 裁决 | Ops 核验 |
|---|---|---|---|---|
| **Phase 1** | `completed` | 过滤静默 `idle_wakeup` (`traceOrdinal` 防游标倒挂)、纯 `proactive_outbound` 禁新 `openLoops`、`updates` 更新、语义聚类去重、48h 自动清理与 `remediateDuplicateOpenLoopsAndNoiseMemory` 均已实现 | **GO** (`P0=0, P1=0`) | `atori` 隔离副本验证通过（清除7噪音记忆+4重复待办，0误伤） |
| **Phase 2** | `completed` | 统一主动门禁（`checkSharedActivitySchedulerGate` + `externalProactiveGate`/`onExternalProactiveDelivered` 对称闭合）、`<KnownWorldPlaces>` 全景地点与隔离、`selectRelevantMemories`（L0+L1近因+关键词）与 `<TimeGapContext>` 均已落地 | **GO** (`P0=0, P1=0, P2=0`) | 单元与跨包集成测试 305+81 全通过 |
| **Phase 3** | `completed` | `ema world kernel status|move|interact` 与 `/world/kernel/*` 门禁路由、`maxSection7L0Count` 紧缩稳定、`chat-archive.sqlite` 200 条热冷归档与 `beforeId` 游标分页同步均已落地 | **GO** (`P0=0, P1=0`) | 已通过全量包构建、Playwright 验证与 Ops 基线核对 |

### 后续稳定性加固（`@local/ema-beta` `v0.7.9`–`v0.7.10`，2026-12-15）

- **问题修复**：消除 `ensureRegisteredPenguinAgent` 无锁并发 + `fs.rmSync` 删配置导致的 `409 agent_exists / 404 agent_not_found` 死锁，补充 `healCompanionSystemConfigOnDisk` 自愈与 `inFlightAgentRegistrations` 并发合并；加固 `resolvePenguinServerConnection` 在隔离 `dataRoot` 下屏蔽继承的 `localhost:7364` 环境变量，阻断测试向线上服务写测试 Agent。
- **线上恢复**：已恢复 `ema_beta_atori` `system_config.yaml` 并确认实时接口 `200` 与会话创建 `201` 正常；85/85 `@local/ema-beta` 用例与 309 `packages/ema` 用例全通过。
