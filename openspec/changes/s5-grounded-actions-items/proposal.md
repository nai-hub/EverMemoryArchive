# Change: S5 / W3 Grounded Actions, Unified Exit Gate & Single-Placement Item Authority

## Why

当前 EMA 系统虽然已经具备轻世界内核（`EmaBetaWorldKernelStore`）、`ema world kernel` CLI/路由及 D0 `action_commitment` 提取，但对话表达与世界执行之间仍存在结构性断层：
1. 聊天回合与行动未闭环：角色在聊天中声明“我现在出门买东西”，但未通过内核执行真实移动或行动；当缺少某地或某物品时，大模型倾向于在台词里幻想“菜市场”或“三文鱼”；
2. 日内承诺断层：当天已生成晨间计划后，白天聊天新产生的 `action_commitment` 无法增量进入当天 `daily_plans`，且现有核销缺少结构化 `requiredEffects` 校验；
3. 缺少可追溯物品模型：`world_objects` 仅表达绑定在固定地点的静态家具，缺乏 `ItemDefinition`、`Item`、`Placement`、`Container`、`Observation`、`Reservation` 与 `ItemLedger`，无法表达“去书桌拿起同一本短篇集带到阳台阅读并放下”，也无法作为未来多角色共享世界的物理底座；
4. 地点名称/描述与真实 `Capability` 未隔离，缺少有界的 `WorldEvolutionProposal` 约束。

## What Changes

- **S5-A（言行统一与出口门禁）**：
  - 引入结构化 `CommitmentSpec`、`ActionEnvelope`、`EffectEvidence` 与 `UtteranceClaim` 契约；
  - 支持同回合即时受控行动（`ema world kernel`）与同日 `daily_plans` 增量插单（append/replan）；
  - 统一所有用户可见出口（Web 聊天、QQ 回复、defer/idle、主动分享、手账、Web world SSE/interact）的首次可见前现实校验；
  - 严格分离对话记忆、世界事件与角色观察，不以备注、`stateText`、舞台动作或任意 `accepted=true` 替代效果证明。
- **S5-B/C（一件可追溯的物品、观察与取放旅程）**：
  - 在 `world-kernel.sqlite` 中新增 `item_definitions`、`world_items`、`item_placements`、`world_containers`、`item_observations`、`item_reservations`、`item_ledger`；
  - 强制单位置不变式（`(world, itemId)` 恰一位置）、CAS 版本锁、`reserve/release/observe/take/place/use:read` 原语；
  - 对现有 `obj:short-story-book` 提供默认 `dryRun` 的幂等映射迁移，旧对象转为只读投影；
  - 在 WebUI 与路由中展示授权后的位置/活动/物件投影，不引入库存管理面板。
- **S5-D（地点服务能力与有界演进）**：
  - 新增 `world_capabilities` 白名单注册与只读来源状态查询（区分未知/未开放/不可达/无权限/售罄）；
  - 规范 `WorldEvolutionProposal` 生命周期，提案、审批与落地分离且不自动生货。

## Impact

- Affected specs: `grounded-actions`, `single-placement-items`, `location-capabilities`
- Affected packages:
  - `packages/ema/src/kernel/world-kernel.ts`
  - `packages/ema/src/activities/` & `packages/ema/src/dreaming/micro-dream.ts`
  - `packages/ema/src/prompts/world-turn.ts` & `packages/ema/src/cli.ts`
  - `packages/ema/src/worlds/web/world.ts` & `packages/ema-world-qqbot/src/world.ts`
  - `packages/use-ema/src/{index.ts,module.ts,routes/kernel-world.ts,services/autonomous-life.ts,services/world-dispatch.ts,services/chat-session.ts}`
  - `packages/use-ema/skills/ema-beta-world/SKILL.md`
  - `packages/use-ema/workbenches/ema-beta/ui/src/{types.ts,kernel.ts,world-stage.ts}`
