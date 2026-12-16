# S5 Design Decisions (ADR)

## ADR-1: 单位置不变式与物理状态派生
- 同一 `(world, itemId)` 在 `item_placements` 中通过唯一主键保证同一时刻只有一个有效位置（`actor_held` | `place_surface` | `container_object` | `consumed`）。
- 角色随身清单、房间当前可见物品均从 `item_placements` 动态 JOIN 查询得出，禁止在角色认知状态或 UI 状态中另存第二份库存。
- 每次 `take`、`place`、`use:read` 均在短 SQLite 事务中同时校验 `actor_presence.fact_token`、`world_items.revision`、`item_placements.revision` 以及源/目标容器 `version`，任一受影响行数不为 1 则完整回滚。

## ADR-2: 承诺履约必须匹配结构化 `requiredEffects`
- `CommitmentSpec` 在创建/绑定时固化 `requiredActionId`、`targetPlaceId`、`targetItemId`（如有）及 `requiredEffects`（例如 `["move:balcony", "take:item:short-story-book", "use:read:item:short-story-book", "place:item:short-story-book:balcony"]`）。
- `rest`、`no_action`、通用散步、仅到达某地、互动 `note` 或 `accepted=true` 一律不得核销需要获得/制作/放置/指定使用效果的承诺。
- 缺少明确目标的旧承诺保持 `unverifiable_legacy` / 待确认状态，不自动标为已完成。

## ADR-3: 同一出口校验器守护所有对外/持久化边界
- 抽取确定性零模型开销的 `validateOutboundRealityClaims` 校验器（位于 `packages/ema` 共享导出），在写入 `chat-session.json`、返回 Web HTTP 响应、发送 `message.post`、执行 QQ `replyToChannel`、投递 `triggerProactiveWorldShare` 及保存 `daily_journals` 之前执行统一裁决。
- 对受控世界行动模式或包含物理事实断言的片段，无法回查到授权快照/当日事件/有效计划时，拒绝发出无依据物理声明并回退为诚实的不确定表达或拦截错误（不引发重复动作，不先发后撤）。
- 普通情感/日常闲聊不触及物理宣称校验失败，也不额外调用模型或 Embedding。

## ADR-4: 容器观察知识与权限隔离
- `item_observations` 按 `(personaId, targetRef)` 独立存储，状态为 `unknown | observed | stale`。
- 容器内容版本推进后，所有先前角色观察自动进入 `stale`（仅允许用于过去式回忆，不允许断言当前状态）。
- 私宅（`scope === "residence"` 且非本人所有）及 `private-storage` 与受限容器（`accessPolicy !== "public"`）在查询、枚举、名称解析与统计总数前直接过滤，防止旁路泄露存在性或数量。

## ADR-5: 地点 `Capability` 与 `WorldEvolutionProposal` 分离
- 地点的名称、描述、连线不授予采集/购买/加工能力；所有能力必须显式注册于 `world_capabilities`（S5 默认仅启用生活基础阅读/休息/茶点交互与合成测试注入能力，不启用真实商业购买或菜市场补货）。
- `WorldEvolutionProposal` 独立于库存与计划履约：提案批准只授权受限地点拓扑变更，不会自动生货、自动触发购物或自动核销旧愿望。
