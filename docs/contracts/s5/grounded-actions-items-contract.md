# S5 真实物质世界与言行统一契约（`s5.grounded-actions-items.v1`）

- **Contract ID:** `s5.grounded-actions-items.v1`
- **Scope:** `packages/ema` (`K`) · `packages/use-ema` (`P`) · `packages/ema-world-qqbot` · `packages/use-ema/workbenches/ema-beta/ui` (`UI`)
- **Boundary:** 禁止绕过单写者内核、禁止将文本/备注/姿态/动画升级为世界事实、禁止未经 W8 批准执行多角色联合写操作、禁止直接修改 `.ema_dev/runtime`。

---

## 1. 生产者、消费者与禁止旁路清单

| 角色 | 允许入口（Producers） | 只读/投影消费者（Consumers） | 禁止旁路（Forbidden Bypasses） |
|---|---|---|---|
| 世界事实/位置/物品权威 | `EmaBetaWorldKernelStore` (`world-kernel.sqlite`) 事务方法与 `submitIntent` | `<KernelRealityManifest>`、`/world/kernel/status`、WebUI `world-stage`、D0/手账上下文 | 直接写 SQLite 绕过 `factToken`/版本 CAS；用 `note`/`stateText`/`description` 伪造库存或位置；启动自动补种覆盖已迁移实例 |
| 日程与承诺责任 | `EmaActivityStore` (`activities.sqlite`) + `daily_plans` 增量裁决器 | `buildUnifiedCompanionContext`、晨间/日内日程、主动分享触发器 | 以 `accepted: true` 或 `rest`/`no_action`/`stroll` 核销物品/到达类承诺；在 `nowMs` 键下重复生成替代活动 |
| 对外与持久化消息 | 统一出口校验器 `validateOutboundRealityClaims`（`P/module.ts`, `P/index.ts`, `P/services/world-dispatch.ts`, `P/services/autonomous-life.ts`, `K/worlds/web/world.ts`, `ema-world-qqbot/src/world.ts`） | `chat-session.json`、`chat-archive.sqlite`、QQ 出站、Web SSE、手账文本 | 流式先发后撤；CLI 文本未校验直通发送；把被拒草稿写入 `chat-session` 或 D0 |

---

## 2. S5-A 意图、承诺、执行与证据契约

### 2.1 结构化 DTO

- **`ActorIntent`**：
  - `mode`: `"wish" | "proposal" | "now" | "later" | "no_action"`
  - `opportunityId`: 对应当前 `DecisionOpportunity` 引用
  - `actionId` / `targetLocationId?` / `targetItemId?` / `targetContainerId?`
  - 严禁模型指定 `outcome`、`retryAt`、库存增减、权限或任意未注册实体 ID。
- **`CommitmentSpec`**：
  - `commitmentId`, `sourceTurnId`, `proposalRevision?`, `actorId`
  - `obligationKind`: `"inspect" | "acquire" | "move" | "take" | "place" | "use_read" | "craft" | "visit"`
  - `requiredActionId`, `targetLocationId?`, `targetItemId?`, `targetContainerId?`, `sourceScope?`
  - `targetDayDate`, `timeZone`, `windowStartMinute?`, `windowEndMinute?`
  - `requiredEffects`: `CommitmentRequiredEffect[]`（例如 `{ kind: "moved_to", targetId: "balcony" }`、`{ kind: "item_taken", itemId: "item:short-story-book" }`、`{ kind: "item_used", itemId: "item:short-story-book", actionId: "use:read" }`、`{ kind: "item_placed", itemId: "item:short-story-book", targetId: "slot:balcony:reading-ledge" }`）。
  - 缺少结构化目标的历史旧承诺标记 `verificationStatus: "unverifiable_legacy"`，不得自动核销为已完成。
- **`EffectEvidence`**：
  - 由 `world-kernel.sqlite` 事务提交生成：`evidenceId`, `worldId`, `actorId`, `activityId`, `stepId`, `eventId`, `factToken`, `primitive`, `targetRef`, `preRevision`, `postRevision`, `fromRef?`, `toRef?`, `outcome`, `occurredAt`。
  - 履约核销函数 `matchCommitmentRequiredEffects(spec, evidences)` 必须逐条匹配 `spec.requiredEffects`；缺失任一项则保持 `partial` 或 `pending`，绝不允许降级标准。

### 2.2 状态机

```text
Wish (chat only)         ──X──> 不创建 Activity / Plan / Reservation
Proposal: pending        ──(accept)──> accepted ──> 可申请 Commitment / Plan
                         ──(decline/expire/withdraw)──> 终态（零副作用）
PlanItem / Activity:
  planned -> running -> completed | partial | cancelled | not_achieved
  partial -> (resume/reschedule on same aggregateId & commitmentId) -> running
  result_unknown -> reconcile by naturalKey -> committed | needs_attention
```

### 2.3 出口校验边界（零额外模型调用）

- `validateOutboundRealityClaims(input)` 为纯确定性本地校验器（`0 text attempts, 0 embedding attempts`）。
- 输入包括：候选出站文本/气泡、本轮执行的 `EffectEvidence[]`、新鲜授权 `KernelSnapshot`、有效 `DailyPlanItem[]`、角色 `ItemObservation[]` 及当前激活模式（`controlled_world_turn` vs `casual_chat`）。
- 校验规则：
  1. 声明“刚刚出门/已到达某地/已拿起/已放下/已买到/正在读指定书/已制作某物”时，必须能在授权快照、当日 `CommittedEvent` 或本轮 `EffectEvidence` 中回查到对应实体与版本；
  2. 声称不存在于 `<KnownWorldPlaces>` 的地点（如“镇上菜市场”）或不存在于授权来源/库存的物品（如“刚买回的三文鱼”）时，直接判定 `CLAIM_UNGROUNDED_PLACE_OR_ITEM` 并阻断原文；
  3. 阻断后在 `controlled_world_turn` 返回可验证的诚实不确定回退（或结构化拒绝），绝不先发后撤，绝不把被拒文本写入 `chat-session.json`、`chat-archive.sqlite` 或 D0。

---

## 3. S5-B / S5-C 物品、位置、容器与观察契约

### 3.1 物理表与唯一不变式

1. **`item_definitions`**：`type_id (PK), revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json`
2. **`world_items`**：`item_id (PK), world_id, definition_ref, owner_persona_id, quantity, lifecycle ('active'|'consumed'|'archived'), origin_event_id, legacy_object_id (UNIQUE nullable), revision, created_at, updated_at`
3. **`world_containers`**：`container_id (PK), world_id, place_id, anchor_object_id, container_kind ('place_surface'|'container_object'), label, access_policy ('public'|'owner_only'|'shared_residence'), capacity, accepted_types_json, is_open, revision`
4. **`item_placements`**：`world_id, item_id, placement_type ('actor_held'|'place_surface'|'container_object'|'consumed'), holder_persona_id, place_id, container_id, slot_id, revision, updated_at`，以 `(world_id, item_id)` 为唯一主键。
5. **`item_observations`**：`persona_id, target_ref (PK composite), observed_revision, status ('unknown'|'observed'|'stale'), snapshot_json, evidence_id, observed_at`
6. **`item_reservations`**：`reservation_id (PK), world_id, item_id, holder_activity_id, persona_id, quantity, expires_at, fence_token, status ('active'|'released'|'consumed'|'expired')`
7. **`item_ledger`**：`ledger_id (PK), effect_key (UNIQUE), world_id, item_id, actor_id, primitive, from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at`
8. **`item_legacy_mappings`**：`(world_id, legacy_object_id) PK, item_id (UNIQUE), status ('migrated'|'quarantined'), metadata_json, migrated_at`；配合 `world_objects.migrated_item_id` 与 `projection_only` 提供只读投影

### 3.1.1 CAS 与 `SubmitIntentInput` 一致性

- `submitIntent` 幂等摘要 `payloadDigest` 与 `/kernel/intent` 路由必须纳入：`targetObjectId`、`targetItemId`、`targetContainerId`、`targetSlotId`、`reservationId`、`expectedItemRevision`、`expectedContainerRevision`、`expectedPlacementRevision`。
- 每次 `observe` / `reserve` / `release` / `take` / `place` / `use:read` 均须校验 `expectedFactToken` 及相关资源 `revision`，防止双实例或旧进程覆盖。

### 3.2 原语与拒绝码

| 原语 `actionId` | 必要前提 | 拒绝码（Fail-Closed） |
|---|---|---|
| `observe:<targetRef>` | 目标所在地点非他人物私宅、角色未被睡眠/禁用锁住、权限通过 | `ACTOR_SLEEPING_LOCKED`, `ACTOR_DISABLED_FAIL_CLOSED`, `FORBIDDEN_PRIVATE_PLACE`, `FORBIDDEN_CONTAINER_ACCESS`, `UNKNOWN_TARGET` |
| `reserve:<itemId>` / `release:<reservationId>` | 有效活动绑定、同地/可见权限、无他人冲突 `active` 预留、TTL 未过期 | `ITEM_ALREADY_RESERVED`, `RESERVATION_EXPIRED`, `RESERVATION_FENCE_MISMATCH`, `STALE_FACT_TOKEN` |
| `take:<itemId>` | 同地、可达非私有容器、物品与源容器 `revision` 一致、若存在预留须匹配当前活动/角色、持有未超容量 | `ITEM_NOT_AT_LOCATION`, `STALE_ITEM_REVISION`, `STALE_CONTAINER_REVISION`, `ITEM_ALREADY_HELD`, `CARRY_CAPACITY_EXCEEDED`, `ITEM_ALREADY_RESERVED` |
| `place:<itemId>` | 角色当前 `actor_held` 持有该物品、同地、目标容器/槽位开放且在 `place_id` 内、类型允许、未满容量、无环 | `ITEM_NOT_HELD`, `CONTAINER_CLOSED`, `CONTAINER_FULL`, `INVALID_CONTAINER_TYPE`, `CONTAINER_CYCLE_FORBIDDEN`, `CONTAINER_NOT_AT_LOCATION` |
| `use:read:<itemId>` | 物品在手（`actor_held`）或当前地点可就地阅读槽位、地点允许阅读 | `ITEM_NOT_ACCESSIBLE`, `ACTION_FORBIDDEN_AT_LOCATION` |

### 3.3 `obj:short-story-book` 迁移契约

- 仅针对 `obj:short-story-book` 建立映射 `(default_world, "obj:short-story-book") -> "item:short-story-book"`；
- 默认 `dryRun: true` 只盘点输出映射报告与 diff，零业务写入；
- `apply` 模式先检查 `world_items` 是否已存在 `legacy_object_id = 'obj:short-story-book'`，幂等可重入；
- 保留原书签状态（如 `"夹着一枚纸质书签，停在第三章"`）与历史交互数，放置到默认 `study-desk` 授权槽位 `slot:study-desk:surface`；
- 迁移后 `seedDefaultObjects` 不得再次覆盖或创建第二本 `obj:short-story-book`，且旧 `/world/kernel/interact` 入口禁止移动该书，只能通过只读投影反映其真实 `item_placements` 位置。

---

## 4. S5-D 地点能力与有界演进契约

- **`world_capabilities`**：`(capability_id PK, world_id, place_id, object_id?, action_id, definition_ref?, service_status ('open'|'closed'|'disabled'), stock_policy ('none'|'unknown'|'sold_out'|'finite'), revision)`
- 查询某资源来源时，按顺序裁决：`UNKNOWN_SOURCE` → `FORBIDDEN_PRIVATE_PLACE` → `UNREACHABLE_LOCATION` → `CAPABILITY_CLOSED_OR_DISABLED` → `UNINSPECTED_STOCK` → `OBSERVED_SOLD_OUT`。名称含“市场/渔港”但无注册 `world_capabilities` 时，一律返回 `UNKNOWN_SOURCE`。
- **`WorldEvolutionProposal`**：仅在 `kill_switches.world_evolution === false`、公共地点总量 `< 30`、总场所 `< 50` 且拓扑连通合法时允许创建或批准；批准与地点提交分两步，绝不自动生成商品库存或自动履约先前愿望。

---

## 5. 旧适配器策略

- 任何未实现原子事务、代际 `authorityEpoch` 校验或 `idempotencyKey` 冲突检测的存储适配器，必须在进入模型调用或工具执行前 `fail-closed` 拒绝（返回 `ADAPTER_LACKS_ATOMIC_CAPABILITY`）。
