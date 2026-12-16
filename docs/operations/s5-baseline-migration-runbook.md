# S5 基线采集、迁移清单、容量预算与开关回退手册

- **Status:** `living`
- **Owner:** `ema_ops`（联签复核：`ema_life_world` / `ema_qa`）
- **阶段 / 工作项：** S5 / W3 · `P02`
- **采集日期：** 2026-12-15
- **依据：** 根目录 `AGENTS.md`、`EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.5（§6.4–6.5、§7–§8、§11）、`docs/project/S5_EXECUTION_PLAN.md`（§7.2、§8）、`docs/project/STATUS.md`、`openspec/changes/s5-grounded-actions-items/`、`docs/operations/s3-preflight-and-rollout.md`、`docs/operations/rb2-provider-budget-approval.md`
- **当前门禁裁决：**
  - **P02 只读基线与手册落盘：** **COMPLETE（仅限本手册与只读证据）**
  - **G0 / G1 隔离研发：** **PENDING**（仍受 P01 `docs/contracts/s5/` 契约冻结与 P03 `docs/quality/s5-acceptance-plan.md` 冻结阻断）
  - **Production / 正式迁移 / 真实外发 / 物品写入：** **NO-GO**（本文档不授权向正式世界写入 S5 物品、不授权执行生产迁移、不授权启用真实 provider/渠道/用户展示）

---

## 1. 只读取证边界与源/目标版本基线

### 1.1 严格只读边界声明

本次 P02 基线采集严格遵守以下硬边界：
1. 未启动、停止、重启或 `kill` 任何现有进程；
2. 未写入、修改、清空或重建 `.ema_dev/runtime/` 下任何目录或文件；
3. 未触碰、列出内部内容或读写市场版 `<dataRoot>/.../app/data/ema/`；
4. 未读取或输出任何 API Key、Access Token、Cookie 凭据或私密对话正文；
5. 对活跃 `@local/ema-beta` SQLite 数据库仅使用只读 URI（`file:<path>?mode=ro`）读取元信息与聚合计数，并在读取前后通过 `stat` 核实主库文件大小与修改时间未发生变化。

### 1.2 源/目标版本与代码基线哈希

| 维度 | 实测基线 / 目标定义 |
|---|---|
| Git 分支 | `penguin_ema` |
| Git HEAD Commit | `67046cb3421d8bdf69f8e94c047102b6626334e5`（短哈希 `67046cb3`） |
| Worktree 状态 | 存在 S5 规划期未提交改动：`EMA_PRODUCT_DEVELOPMENT_PLAN.md`、`docs/project/INDEX.md`、`docs/project/STATUS.md`、`docs/project/document-registry.json`，及未跟踪 `docs/project/S5_EXECUTION_PLAN.md`、`docs/quality/s5-acceptance-plan.md`、`openspec/changes/s5-grounded-actions-items/`、`source/` |
| 源包版本 | workspace root `1.0.0-next.1` · `@prism-shadow/EverMemoryArchive` `0.1.2` · `@local/ema-beta` `0.7.10` |
| 目标基线 | S5 / W3（P01–D02 冻结并经独立 QA 签收后由 `pnpm release:ema-beta` 递增发布版本；G5 前须冻结 clean tree 与不可变构建产物哈希） |
| `pnpm-lock.yaml` SHA-256 | `f086c79b5da6c23f21375dbe345b0b4335d844f9fe03018e1782e11815572674` |
| `EMA_PRODUCT_DEVELOPMENT_PLAN.md` SHA-256 | `51d4a938c8e313d630d912e774f0f65ce25145cd7d72c2449dc76a9e45091661` |
| `docs/project/S5_EXECUTION_PLAN.md` SHA-256 | `950da51ff808e568307bfdb4ce6e8b645ed7238c85195b8ca289907a76dab3f9` |
| `docs/quality/s5-acceptance-plan.md` | `7aea3d30cd6831e5493e26f5bd9f33b5ec0e51094378718a063dcd213c79f0a7` |
| `packages/ema/package.json` SHA-256 | `22f95a780cd7a48fcb3d6f97d22100c7c0627734932e50eaf0ae6acbe90b36a0` |
| `packages/use-ema/package.json` SHA-256 | `51a52f5e0912a76c613b8788059ec13669dc546da8388f654a2b0f4968e66aaa` |

---

## 2. 本机只读基线核查（2026-12-15）

### 2.1 活跃 `@local/ema-beta` 数据目录基线

活跃插件数据根目录位于：
`/home/letter/.penguin/data/projects/default_project/agents/system_agent/app/data/ema-beta/`

- **宿主服务与持有者观察：**
  - 进程 `PID 599335`（`node /home/letter/.penguin/lib/dist/penguin.js server --port 7364 --host 127.0.0.1`）运行中并持有 `worlds/world-kernel.sqlite` 与 `personas/atori/activities.sqlite`（WAL 模式）；
  - `config.toml` 存在（`1,724 B`，mode `0600`，未读取正文）；
  - 市场版目录 `.../app/data/ema/` 存在但按红线完全未进入或读取。

- **角色身份与 `actor_presence` 基线：**

| 数量 | 角色 ID | 名称 | 来源 | `actor_presence` 状态 |
|---:|---|---|---|---|
| 1 | `atori` | `亚托莉` | `personas/atori/persona.toml` | `enabled=1` · `current_location_id=study-desk` · `posture=walking` · `authority_epoch=1` · `runtime_generation=7` |

- **世界地点与物品基线（`world-kernel.sqlite`）：**

| 类别 | 实测值 | 明细说明 |
|---|---:|---|
| `world_regions` | 5 | 5 个大世界区域 |
| `world_slots` | 15 | 大世界扩展槽位 |
| `world_places` | 12 | `public=11`、`private=1`（`private-storage`）；按 `scope`：`residence=5`、`town_public=3`、`region_spot=4` |
| `world_objects` | 20 | 全部静态/交互物件（含默认种子、`midnight-bakery`、`meadow-greenhouse` 与 `obj:obj-mxilc0ae-cd1370` 复古留声机） |
| `obj:short-story-book` 状态 | 存在（1 条） | `place_id='study-desk'`、`name='短篇集'`、`interaction_count=9`、`last_interacted_by='atori'`、`last_interacted_at=1797300269771`、`state_text` 存在；`action:read_book` 历史 `life_activities` 为 `completed=30` |
| `daily_plans` | 5 | `2026-12-11`（llm）、`2026-12-12`（llm）、`2026-12-13`（llm）、`2026-12-14`（llm）、`2026-12-15`（fallback） |
| `life_activities` / `committed_events` | 517 / 520 | 均为权威事件/活动历史记录 |
| `shared_episodes` / `commit_receipts` | 159 / 523 | 一致 |
| `execution_guard` | 99 | 执行租约防风暴台账 |
| `s3_goals` / `s3_proposals` | 0 / 0 | 当前未写入 Goal/Proposal |
| `task_budget_ledger` / `daily_budget_totals` | 36 / 12 | 预算账本运行中 |
| `proactive_candidates` / `notification_decisions` | 20 / 20 | `proactive_preferences=5` |
| `actor_knowledge` / `custom_world_actions` | 29 / 2 | 只读计数 |
| `kill_switches` | 11 | `bilibili_write=1`（锁定关闭）、`qq_group_observer=1`（锁定关闭）、其余 9 项为 `0` |

- **`open_loops` 基线（`personas/atori/activities.sqlite`）：**
  - 总计：`34`
  - 按状态：`open = 5`、`resolved = 20`、`expired = 9`
  - 按类型：`loop_kind = 'care_followup'` 共 `34` 条

- **SQLite `PRAGMA integrity_check` 结果：**

| 数据库路径（相对 `ema-beta/`） | `PRAGMA integrity_check` | 备注 |
|---|---|---|
| `worlds/world-kernel.sqlite` | `ok` | `journal_mode=wal` |
| `personas/atori/activities.sqlite` | `ok` | — |
| `personas/atori/budget.sqlite` | `ok` | — |
| `personas/atori/cold-archive.sqlite` | `ok` | — |
| `personas/atori/personal-memo.sqlite` | `N/A` | 文件不存在 |
| `worlds/bilibili-world.sqlite` | `ok` | — |
| `worlds/channel-world.sqlite` | `ok` | — |
| `worlds/input-batcher.sqlite` | `ok` | — |
| `worlds/qqbot-world.sqlite` | `ok` | — |
| `worlds/web-world.sqlite` | `ok` | — |
| `worlds/media-scratchpad/index.sqlite` | `ok` | — |

### 2.2 历史 `.ema_dev/runtime` 只读核查

| 路径 | 存在性 / 大小 | 只读完整性观察 |
|---|---|---|
| `.ema_dev/runtime/` | 存在 | 保护根目录 intact，未写入、未修改 |
| `.ema_dev/runtime/mongodb/` | 存在（`483M`） | 核心 WiredTiger 文件完整且均为 mode `0600`：`WiredTiger`（50 B）、`WiredTiger.wt`（942,080 B）、`WiredTigerHS.wt`（36,864 B）、`WiredTiger.lock`（21 B）、`WiredTiger.turtle`（1,498 B）、`mongod.lock`（0 B）、`storage.bson`（114 B） |
| `.ema_dev/runtime/lancedb/` | 存在（`428K`） | 包含 `gemini_embedding_2_3072.lance` |
| `.ema_dev/runtime/workspace/` | 存在（`4.0K`） | 目录存在 |
| `.ema_dev/runtime/logs/` | 存在（`581M`） | 日志目录存在 |
| `.ema_dev/runtime/mongo-snapshots/` | 存在（`364M`） | 含 19 项历史快照文件/目录（最近为 `web-restore-20261210T091107Z`） |
| 进程持有 (`lsof`) | 无活动 writer | 当前无 `mongod` 持有 `.ema_dev/runtime/mongodb/{WiredTiger.wt,mongod.lock}` |

> **铁律：** `.ema_dev/runtime` 为历史只读冻结目录；S5 所有测试、演练与迁移验证均禁止指向、写入、覆盖或启动第二个 writer 到该路径。

### 2.3 仓库测试基线（2026-12-15 实测）

> 注：当前非交互 shell 默认 `PATH` 未暴露裸 `pnpm`，通过 `corepack pnpm`（`12.16.1`）运行。

| 命令 | 测试文件结果 | 用例结果 | 预存失败 / 跳过说明 |
|---|---|---|---|
| `corepack pnpm --filter @prism-shadow/EverMemoryArchive test` | 35 passed \| 1 skipped (36) | 309 passed \| 6 skipped (315) | **0 failed**；跳过 `tests/e2e/behavioral-live.spec.ts`（3 个需 `EMA_LIVE_TEST=1` 的 live 用例）及 `tests/bilibili-login.spec.ts`（3 个跳过用例） |
| `corepack pnpm --filter @local/ema-beta test` | 15 passed (15) | 85 passed (85) | **0 failed** |

---

## 3. `obj:short-story-book` → `Item` 唯一映射迁移清单（S5-B01）

### 3.1 迁移原则与禁止事项

1. **单一目标：** 仅迁移明确批准的一件旧物件 `obj:short-story-book`（`短篇集`），不批量迁移其余 `19` 个静态家具/环境物件，不从描述文本、聊天记录、角色卡或装饰图片补种任何库存。
2. **绝不猜归属：** 不得根据 `study-desk` 的命名猜测角色归属；若目标世界中存在多角色或无法唯一判定归属/位置（如 `obj:short-story-book` 缺失、`place_id` 非法、`item_placements` 已被占用或私宅多主冲突），必须**隔离待核**并阻断迁入，禁止为每个角色复制一本。
3. **默认 `dryRun: true` 与向前兼容：** 工具默认执行 `dryRun: true`（写操作 = `0`），输出迁移前/后语义 diff 与 SHA-256 摘要；仅在隔离演练或经批准的静止写窗口中显式传入 `--apply`（且需 `S5_MIGRATION_APPLY_ENABLED=true` 门禁放行）。
4. **物理不变量：** 严格遵守 `(worldId, itemId)` 唯一位置主键；绝不修改历史 `committed_events` / `life_activities`；绝不触碰 `.ema_dev/runtime` 或市场版 `app/data/ema/`。

### 3.2 唯一映射与表级变换清单

映射自然键：`(worldId, legacyObjectId = "obj:short-story-book") -> itemId = "item:short-story-book"`
迁移幂等键：`effectKey = "migrate:s5:v1:" + worldId + ":obj:short-story-book"`

| 目标表 / 投影 | 唯一键 / 主键 | 映射规则与字段取值 | 幂等与冲突处理 |
|---|---|---|---|
| `item_definitions` | `type_id = 'def:short-story-book'` | `revision=1`、`display_name='短篇集'`、`category='book'`、`unit='copy'`、`stack_policy='singleton'`、`allowed_uses_json='["observe","take","place","use:read"]'` | `ON CONFLICT(type_id) DO NOTHING`（若已存在且语义不符则中止） |
| `world_items` | `item_id = 'item:short-story-book'` | `definition_ref='def:short-story-book'`、`owner_persona_id=resolvedOwnerOrNull`（未确认归属不瞎填）、`quantity=1`、`lifecycle='active'`、`origin_event_id='evt:migrate:s5:short-story-book'`、`revision=1`；元数据保留原 `state_text`、书签（若可解析）、`interaction_count`、`last_interacted_by`、`last_interacted_at` | 若已存在映射且 `item_id` 相同则校验一致性后跳过；若存在不同实例冲突则标记 `quarantined_conflict` |
| `item_placements` | `PRIMARY KEY (world_id, item_id)` | `placement_type='place_surface'`、`place_id=source.place_id`（基线为 `'study-desk'`）、`slot_id='slot:' + source.place_id + ':surface'`、`holder_persona_id=NULL`、`container_id=NULL`、`revision=1` | 若 `place_id` 不存在于 `world_places` 或已有另一 `item_placements` 记录占冲突唯一映射，隔离待核并回滚事务 |
| `item_ledger` | `effect_key`（UNIQUE） | 追加 1 条：`item_id='item:short-story-book'`、`from_ref='legacy:world_objects:obj:short-story-book'`、`to_ref='place_surface:' + source.place_id`、`quantity_delta=1`、`reason='s5_legacy_object_migration'`、`pre_revision=0`、`post_revision=1` | 唯一约束保证复跑零新增 |
| `item_legacy_mappings` + `world_objects` 投影列 | `PRIMARY KEY (world_id, legacy_object_id)` | 绑定 `'obj:short-story-book' -> 'item:short-story-book'`；`world_objects` 保留原行作**只读投影**并标记 `migrated_item_id='item:short-story-book'` / `projection_only=1` | 禁止通过旧 `world_objects` 入口移动或再计数 |

### 3.3 旧 API 投影兼容与防重复补种

1. **`seedDefaultObjects` 门禁：** 启动补种逻辑在执行 `obj:short-story-book` 插入前必须检查 `item_legacy_mappings`（及 `world_items`）；一旦已迁移或已隔离，`seedDefaultObjects` **禁止**在 `study-desk` 重新补种另一本旧书或新 `Item`。
2. **旧读写投影适配：**
   - `listObjects` / `getSnapshot` 读取到 `migrated_item_id` 时，位置与状态从 `item_placements` + `world_items` 实时投影，不得在界面或上下文中同时返回旧场景书与新物品（防止“两本短篇集”幻觉）；
   - 若物品已被角色拿起（`placement_type = 'actor_held'`）或放到阳台（`place_id = 'balcony'`），`study-desk` 的可见对象列表中不再出现该短篇集；
   - 旧直接交互入口若以 `obj:short-story-book` 调用移动/阅读，必须路由至 `take` / `place` / `use:read` 原语校验并受版本锁约束，禁止直接改写 `world_objects.state_text` 伪造阅读进度。
3. **无关记录零变更证明：** 其余 19 个 `world_objects`、`world_places`、`life_activities`、`committed_events`、`daily_plans`、`open_loops` 在迁移前后的逐行规范化哈希必须完全一致（`delta = 0`）。

### 3.4 迁移执行清单与独立空目录恢复演练（EO-002 / CR-004 前置）

任何真实应用或发布验收前，必须在**全新空目录**完成以下完整演练：

1. **只读一致性快照（不中断或覆盖源数据）：**
   - 使用 `sqlite3 <src_db> ".backup '<snapshot_dir>/<db>.sqlite'"` 或 `VACUUM INTO` 生成一致性只读快照（权限 `0700` 目录 / `0600` 文件），记录所有快照文件 SHA-256。
   - **路径隔离断言：** 对源数据目录（含 `.ema_dev/runtime`、活跃 `app/data/ema-beta/`、市场版 `app/data/ema/`）与隔离演练目标 `PENGUIN_HOME` 做 `realpath` 双向包含检查，任一相交立即中止。
2. **空目标还原与健康核验：**
   - 将快照还原至全新空 `PENGUIN_HOME`；对每座 SQLite 执行 `PRAGMA integrity_check`（须全为 `ok`）。
3. **Dry-Run 语义对账：**
   - 执行迁移脚本默认模式（`dryRun: true`）连续 **2 次**；断言业务写操作 = `0`、前后全库哈希相同、输出明确显示 `obj:short-story-book -> item:short-story-book` 单一映射及 0 条批量生成。
4. **Apply、幂等复跑与 3 次连续重启：**
   - 在隔离目录执行 `--apply`；校验 `world_items` 中 `item:short-story-book` 数量 = `1`、`item_placements` 数量 = `1`、其余 19 个 `world_objects` 与历史表哈希零漂移；
   - 连续再跑 **2 次** `--apply`（幂等复跑）：`item_ledger` 新增 = `0`、数量恒为 `1`、状态与位置不变；
   - 模拟进程关闭并重启服务 **3 次**：每次启动后验证 `seedDefaultObjects` 未补种第二本书、`item_placements` 唯一、位置跨重启保留。
5. **异常与冲突隔离负测：**
   - 构造缺 `place_id`、多角色归属模糊、或预先冲突占用 `item:short-story-book` 的隔离副本，验证迁移脚本进入 `quarantined` 并回滚，不写脏数据、不猜角色。

---

## 4. 冻结 S5 容量与预算工作表

> 本节将 `S5_EXECUTION_PLAN.md §7.2` 的设计候选固化为 **S5 冻结阈值**。未通过对应测试矩阵前不得上调；既有更严上限始终优先；`reschedule`、改期、跨日、重启或通道切换均**不得重置**既有 `taskNaturalKey` 的 lifetime 账本。

### 4.1 模型调用冻结阈值（零新增原则）

| 路径 / 阶段 | 允许新增 Text Attempts | 允许新增 Embedding Attempts | 说明与验收方法 |
|---|---:|---:|---|
| 现实校验 / 出口拦截（`validateOutboundRealityClaims`） | **0** | **0** | 纯确定性规则与内核只读回查；开关前后同输入比对 provider 边界计数 |
| `DecisionOpportunity` 过滤 / 权限裁剪 | **0** | **0** | 服务端 SQLite/内存确定性过滤 |
| 失败降级 / 拒绝回复模板 | **0** | **0** | 无法证明事实时退回不确定或拒绝表达，不再唤醒模型重写 |
| 投影更新（`daily_plans` / `activities.sqlite` / UI / SSE） | **0** | **0** | 仅根据已提交事件/快照做幂等投影 |
| Boot / 午夜补偿 / Backlog Reconciliation / `recovery` | **0** | **0** | 对账与恢复只读查账（对齐 `TASK_BUDGET_CAPS.recovery`） |
| G1 物理隔离 Sandbox | **0**（全路径总计） | **0**（全路径总计） | 真实 provider、外部渠道、真实货币支出全部强锁为 **0** |

### 4.2 上下文与选择冻结阈值

| 维度 | 冻结上限 | 裁剪顺序与降级规则 |
|---|---|---|
| 单次 Context Manifest 总条目 | **≤ 32** | 沿用主计划 §6.4（全局硬线） |
| 单次 Retrieval 条目 / Retrieval Tokens | **≤ 12 条** / **≤ 16,000 tokens** | 冷热归档与检索结果计入 |
| 单次 Input / Output Tokens | **≤ 32,000** / **≤ 4,000 tokens** | 含提示词、机会列表与工具 schema |
| `DecisionOpportunity` / L2 呈献可选动作数 | 内核保留完整合法授权集；L2 模型呈献菜单 **6–16 项**（硬上限 `MAX_L2_MENU_OPTIONS = 16`） | 语义去冗余（折叠觉醒态 `wake_up`、重复 `read_book`、冗余 `observe`）并强制保留 `rest` / `no_action` |
| 单次上下文携带可见物品数 | **≤ 8 件** | 仅带当前地点及直接关联授权物品；禁止全量展开容器或全图库存 |
| 裁剪顺序（不可颠倒） | ① 权限/私域过滤 → ② 相关性筛选 → ③ 必选现实锚点 → ④ 历史辅助背景 | **权限先于枚举与截断**；若必选现实锚点（当前位置、目标权限、有效计划）因超限被截断，强制触发 deterministic 降级（诚实不确定/拒绝），禁止模型猜测补全 |

### 4.3 任务与本地执行冻结阈值

| 维度 | 冻结阈值 | 失败/超限终态 |
|---|---|---|
| 每聊天回合新增执行责任（`CommitmentSpec`） | **≤ 1 个 / 回合** | 多重愿望保持纯对话，不批量建计划 |
| 每个复合活动（`ActionEnvelope`）固定步骤数 | **≤ 12 步** | 超长轨迹在规划准入阶段拒绝 |
| 每个步骤本地执行尝试次数（含首次） | **≤ 2 次**（可重试错）；**1 次**（权限/版本冲突/缺前置等不可重试错） | 步数 × 上限，单活动绝对总本地尝试 **≤ 24 次** |
| 单活动独立提交效果（`ItemLedger` / `Event`） | **≤ 12 个** | 一一对应必要步骤 |
| `result_unknown` / `delivery_unknown` 只读查账预算 | **≤ 3 次**只读回查（**0** 模型调用） | 严禁占用上述“本地执行重试额度”重复执行写动作；3 次查账仍不明即转 `needs_attention` |

### 4.4 并发、锁等待、TTL 与存储水位冻结阈值

| 参数项 | 冻结数值 | 工程锚点与超时动作 |
|---|---|---|
| 预留 TTL（`item_reservations.expires_at`） | 单原语 **30,000 ms（30s）**；复合活动跨步上限 **120,000 ms（120s）** | 对齐 `ExecutionGuard` lease（30s–120s）；到期自动失效并释放，绝不转为拥有 |
| SQLite `busy_timeout` | **5,000 ms** | `PRAGMA busy_timeout = 5000;` |
| SQLite 日志与 Checkpoint | `WAL` 模式；`wal_autocheckpoint = 1000`（约 4 MiB） | 单原语写事务持锁目标 P95 **≤ 25 ms**、硬阈值 **≤ 200 ms**；严禁跨 LLM/网络/文件 I/O 持锁 |
| WAL 文件水位 | 预警水位 **16 MiB**；硬停写/强制检查水位 **64 MiB** | 超过 64 MiB 触发只读降级并暂停后台非恢复写入 |
| 宿主磁盘可用空间水位 | 安全下限 **512 MiB** | 低于 512 MiB 拒绝非恢复写，保留已提交事实 |
| 持久退避序列（可重试异常） | **5s → 15s → 45s**（最多 3 次退避） | 3 次耗尽进入 `needs_attention`，禁止固定间隔无限重试 |
| 后台批大小 & 启动对账上限 | 单批 **≤ 20 条**；启动总有界对账 **≤ 100 条** | 对齐 `S3 bounded startup reconciliation limit: 100` |
| 待处理队列深度（积压） | 单角色未终态 **≤ 100**；全世界上限 **≤ 500**（200 预警） | 超过世界阈值拒绝新建非紧急自治活动，仅执行收敛/对账 |
| 任务截止时间 | 即时行动 **15,000 ms**；后台单步 **30,000 ms**；复合活动窗口 **300,000 ms** 且受当地日期边界约束 | 超出当地日期窗口仍未完成转 `partial` 或 `not_achieved`，不可跨日偷跑 |

### 4.5 每任务、每角色、每世界日限冻结表

1. **单任务 `taskNaturalKey` Lifetime 硬上限（对齐 `world-kernel.ts::TASK_BUDGET_CAPS`）：**

| `taskType` | `textAttempts` | `embeddingAttempts` | `inputTokens` | `outputTokens` | `retrievalTokens` | `contextItems` |
|---|---:|---:|---:|---:|---:|---:|
| `subjective_review` | 2 | 2 | 64,000 | 8,000 | 16,000 | 64 |
| `proactive_candidate` | 2 | 0 | 32,000 | 4,000 | 8,000 | 48 |
| `autonomous_life` | 6 | 4 | 64,000 | 8,000 | 16,000 | 192 |
| `daily_journal` | 2 | 0 | 16,000 | 4,000 | 0 | 4 |
| `recovery` | **0** | **0** | **0** | **0** | **0** | **0** |

2. **每角色/日（Canary `actor/day`）与每世界/日（`world/day`）冻结上限：**

| 作用域 | 维度 | 平均目标 | 硬上限 | 说明 |
|---|---|---:|---:|---|
| `actor/day` | 后台 text attempts | ≤ 2 | **6** | `world-kernel.ts` 已强制（`daily_journal` 另算 1 次） |
| `actor/day` | 后台 input / output / retrieval tokens | ≤ 32k / 4k / 8k | **64,000 / 8,000 / 16,000** | 双轨隔离：Leisure 轨道耗尽不挤占 Essential |
| `actor/day` | embedding attempts | ≤ 4 | **12** | — |
| `actor/day` | Review / LTM proposals | ≤ 1 / ≤ 1 | **1 / 2** | 仅显著 committed event |
| `actor/day` | 自治动作（autonomous actions） | ≤ 24 | **48** | 含 S5 原语提交 |
| `actor/day` | 权威事件（canonical events） | ≤ 64 | **128** | — |
| `actor/day` | 主动外发（shared `dailyProactiveCap`） | ≤ 2 | **4** | 与 `activities.sqlite` 共享冷却及 2 次未回复 7 日暂停 |
| `world/day` | text attempts | — | **`min(6 × activeActors, 20)`** | 1/3/10/100 角色对应 6/18/20/20 |
| `world/day` | embedding attempts | — | **`min(12 × activeActors, 40)`** | 1/3/10/100 角色对应 12/36/40/40 |
| `world/day` | `world_evolution` 场所演进落地 | — | **≤ 1 / 天** | 总公共场所 ≤ `30`，全图总场所 ≤ `50` |
| `world`（S5-B） | 物理物品实例数（首期） | — | **1** | 仅 `item:short-story-book`，禁止批量扩充 |

### 4.6 预算裁决公式与压力基准门槛

1. **多维最小裁决公式（执行前必算）：**
   ```text
   EffectivePermit(task, dim) = min(
     task_lifetime_remaining(taskNaturalKey, dim),
     activity_or_candidate_remaining(dim),
     actor_day_remaining(actorId, localDay, dim),
     recipient_day_remaining(recipientId, category, localDay, dim),
     world_day_remaining(worldId, localDay, dim),
     global_admission_remaining(dim),
     approved_monetary_remaining(billingCycle, dim)
   )
   ```
2. **货币与未知价格 Fail-Closed 判定（延续 RB2-11）：**
   ```text
   nextPaidAttemptAllowed =
     priceKnown
     AND wrcComputable
     AND capsKnownAndNonNegative
     AND (WorstRemainingCost <= min(run_money_rem, actor_world_global_money_rem, upstream_hard_rem))
     AND reservationFitsEveryCap
   ```
   任何价格、税率汇率、计费粒度或门禁状态未知时，`priceKnown = false` 或 `wrcComputable = false`，`paidAdmissionCap = 0`。禁止把 `UNKNOWN` 与 `0` 做大小比较。
3. **压测验收矩阵（P03/V01 在隔离 Sandbox 填实测值）：**

| 矩阵档位 | 合成角色 | 积压量 | P95 原语延迟门槛 | P99 原语延迟门槛 | 未解决 `SQLITE_BUSY` | WAL 峰值上限 | 模型增殖 / 重复效果 | 实测状态 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| S5-SCALE-1 | 1 | 100 | ≤ 50 ms | ≤ 150 ms | **0** | < 16 MiB | **0 / 0** | `PENDING_P03_V01` |
| S5-SCALE-2 | 3 | 100 | ≤ 50 ms | ≤ 150 ms | **0** | < 16 MiB | **0 / 0** | `PENDING_P03_V01` |
| S5-SCALE-3 | 10 | 1,000 | ≤ 50 ms | ≤ 150 ms | **0** | < 16 MiB | **0 / 0** | `PENDING_P03_V01` |
| S5-SCALE-4 | 100 | 1,000 | ≤ 50 ms | ≤ 150 ms | **0** | < 16 MiB | **0 / 0** | `PENDING_P03_V01` |

### 4.7 G0–G6 放行门禁映射

| 门禁 | 允许范围 | 强制条件（任一缺失即 NO-GO） |
|---|---|---|
| **G0** | 仅文档、契约、只读基线 | P01/P02/P03 冻结、独立 QA 审阅通过、当前只读基线归档 |
| **G1** | 物理隔离 `PENGUIN_HOME` Sandbox | `provider = 0`、真实渠道 = `0`、不触碰 `.ema_dev/runtime` 与 `app/data/ema*`；1/3/10/100 角色 + 100/1000 积压 + 双进程竞争 + 3 次重启全部 PASS |
| **G2** | 稀疏真实模型 Sandbox | 仅 deterministic eligible candidate 调模型；RB2 tuple/price/WRC 批准生效；超时/格式错/预算耗尽降级 PASS |
| **G3** | Production Dark/Shadow | 只读已提交事实与 shadow 审计；禁止前端展示、禁止外发、禁止正式物品迁移写 |
| **G4** | Allowlist UI Canary | 单角色（`atori`）、明确 consent、仅限授权 UI/Web 事实展示与单书旅程；`ema_qa` 签收 P0=0/P1=0 |
| **G5** | 外部主动 Canary | 私聊单渠道分类 opt-in；`bilibili_write` 与 `qq_group_observer` 保持锁定关闭；独立快照 + 空目录演练通过 |
| **G6** | 分阶段生产（1%→5%→20%→50%→100%） | 每次仅扩一个风险维度；含完整前后基线对比与回退演练证据 |

---

## 5. 独立功能开关清单、降级与恢复演练手册

### 5.1 独立功能开关清单（Kill Switches）

> 原则：所有开关相互独立；**关闭任何开关绝不允许绕回“无现实校验的旧自由文本发言路径”**。

| 能力域 | 建议/现行开关键名 | 默认值（S5 开发/上线前） | 关闭后系统行为（Fail-Closed） | 验证方法 |
|---|---|---|---|---|
| **承诺准入** | `s5_commitment_admission`（联动 `autonomous_cycle`） | `disabled=1`（G0/G1 前默认关） | 拒绝生成新 `CommitmentSpec` 与当日增量插单；聊天降级为纯愿望/情感讨论，不创建活动 | 发起购买/移动提议 → 返回 `0` 新建 `life_activities`/`daily_plans` |
| **物品写入** | `s5_item_writes` | `disabled=1`（B 阶段前关） | 拒绝 `take`、`place`、`reserve`、`use:read` 写事务；只读已存在的授权物品位置 | 调用原语路由 → HTTP 409 / `ITEM_WRITES_DISABLED`，位置与流水 `delta=0` |
| **场所演进** | `world_evolution`（现行表已有） | 按现行权限，S5-D 能力提案独立受控 | 拒绝 `WorldEvolutionProposal` 审批落地与自动解锁；已存在场所只读 | 调用扩建/提案落地 → HTTP 409，场所数量不变 |
| **事实展示** | `s5_reality_projection`（联动 `sse`） | `disabled=1`（C03 接入前关） | 停止推送 S5 新增位置/物件状态投影与 SSE 增量提示；UI 退回安全只读基础状态 | 验证关闭后 SSE 与 UI 不展示未核验物品轨迹 |
| **主动通知** | `proactive_outbound` / `qq_proactive` / `proactive_candidate`（现行表已有） | Canary 受控；`bilibili_write=1`、`qq_group_observer=1` 永久锁定关闭 | 抑制主动推送与 QQ 主动外发；后台已提交事实与世界活动照常安全记录，不因通知关闭而伪造活动失败 | 检查 `notification_decisions` 全为 `suppressed`，QQ/TTS 发送 = 0 |
| **出口校验器** | `s5_outbound_claim_guard`（不可绕过核心护栏） | **强制常开（不可在生产关闭）** | 若内部状态异常，对含物理宣称的文本直接拦截并返回诚实不确定/安全兜底，保留普通非事实闲聊 | 注入无依据“已买到三文鱼”草稿 → 首字节可见前拦截 = 100% |

### 5.2 触发立即停写（Stop-the-Line）红线

出现以下任一情形，**立即开启对应开关停写（设 `disabled=1`）**并升级为 P0 阻断：
1. **误报完成：** 无匹配 `EffectEvidence` 却向用户发送“已买到/已放到阳台/已读完”或错误核销 `open_loops` / 承诺；
2. **重复效果 / 重复物品 / 重复消息：** 同一 `itemId` 在 `item_placements` 出现多条有效位置，或同自然键发生二次扣减/重发；
3. **权限泄露：** 跨角色私宅、私密容器（`private-storage`）或未观察内容出现在未授权列表、计数、报错信息、SSE 或召回中；
4. **费用或调用越界：** 校验/降级/恢复路径产生 >0 模型调用，或任一 `taskNaturalKey` / `actor/day` / `world/day` 超出 §4 冻结上限；
5. **旧写入者复活或 WAL/锁异常：** 旧 `authority_epoch` / `runtime_generation` 成功提交写操作，或 `SQLITE_BUSY` 导致数据不一致、WAL 突破 `64 MiB`；
6. **已提交事实丢失：** 任何正常操作或恢复流程导致既有角色、记忆、对话、已提交事件或 `world_objects` 历史丢失。

### 5.3 事故分级处置与前向修复步骤

1. **Step 1 · 立即停写与隔离现场（不删库、不 kill 非己进程）：**
   - 通过受控开关置位停写（`s5_commitment_admission=1`、`s5_item_writes=1`、`proactive_outbound=1`、`world_evolution=1`），保留普通前端只读与安全情感聊天；
   - 推进受影响角色的 `authority_epoch` 或 `runtime_generation`，使在途旧租约（`execution_guard`）与过期预留（`item_reservations`）自然失效；
   - **禁止**通过 `kill` 非当前代理启动的进程、重启服务替代开关、或删除 `world-kernel.sqlite` / `.ema_dev/runtime` 来掩盖异常。
2. **Step 2 · 只读取证与未知结果核对：**
   - 以只读模式（`mode=ro`）检查 `commit_receipts`、`item_ledger`、`committed_events`、`execution_guard` 与 `notification_decisions`；
   - 对 `result_unknown` / `delivery_unknown` 记录按原 `idempotency_key` / `messageId` 执行最多 **3 次**只读回查；仍不可确认者固化为 `needs_attention` 等待人工核实，绝不重发或重做写操作；
   - 生成一致性只读快照（`VACUUM INTO` / `.backup`，mode `0600`）留存事故现场哈希。
3. **Step 3 · 兼容读降级：**
   - 保持 `s5_item_writes` 与 `s5_commitment_admission` 关闭期间，读接口仅返回最后确认且通过 `PRAGMA integrity_check` 与单位置校验的事实投影；
   - 无法确定位置或状态冲突的实例标为 `unknown / 待核对`，发言出口对相关物体统一诚实表达“当前不确定”，保留普通非物理对话。
4. **Step 4 · 隔离修复、前向修复与恢复演练（禁止直接覆写生产库）：**
   - 若因代码缺陷导致投影（如 `daily_plans`、`open_loops`、`world_objects` 投影）与权威事件/流水不一致：编写只读校验与**默认 `dryRun: true` 的幂等前向修复脚本**，从 `committed_events` 与 `item_ledger` 单向重建投影或清理已过期 `item_reservations`；
   - **禁止**无条件 `DELETE`/`DROP` 历史事实，**禁止**直接拿旧快照覆盖已产生新事实的在线数据库；
   - 在独立空目标还原 Step 2 采集的故障快照，完整执行：
     1. 故障复现（确认旧版本触发问题）；
     2. 修复脚本 `dry-run`（输出零异常 diff）→ `--apply` → 幂等复跑 **2 次**（零新增）；
     3. 重跑受影响单元测试 + S5 矩阵关联项（含 `S5-AB-001..006`）+ 连续 **3 次**重启；
     4. 核对角色身份、`PRAGMA integrity_check`、`item_placements` 唯一性及预算账本无漂移。
5. **Step 5 · 独立 QA 复验与解除停写：**
   - 将故障证据、修复前后哈希、隔离演练报告提交 `ema_qa` 独立复验；仅当 `P0=0` 且 `P1=0` 并获 `ema_leader` 授权后，才可按 G0–G6 顺序逐项解除停写开关。

---

## 6. 未决风险与前置阻断清单

1. **P01 契约与 S5 开关已落地（v2.8 更新）：** `docs/contracts/s5/` 契约、`s5_item_writes` / `s5_reality_projection` 与 `s5_outbound_claim_guard` 均已实现并纳入测试。
2. **压测与隔离演练边界：** §4.6 压测与迁移 dry-run/apply/回滚演练在独立 `/tmp` 隔离根执行，不依赖脱离 `.git` 的副本或外部 `openspec` CLI。
3. **G1 与 G2 边界：** S5 G1 工程收口验证零付费隔离闭环、统一预算账本、L2 有界选单与迁移恢复演练；真实 Penguin 宿主单次 token 硬界与真实付费模型 G2 采样在 G2 另批前确认。
4. **文档治理登记待 `ema_leader` 同步：** 本文件已按要求落盘为 `living` 运维手册；`docs/project/document-registry.json` 的对应条目登记需由 `ema_leader` 统一更新，否则 `pnpm docs:governance` 会报告新增文件未登记。
5. **Worktree 脏状态：** 当前仓库工作区含多处 S5 规划文件未提交改动；未来进入 G5 不可变产物打包前须基于 clean commit 重新校验哈希与全量门禁。
