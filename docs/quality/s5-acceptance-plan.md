# S5 验收预案｜言行统一、物品与地点能力

**阶段：** S5 / W3 · **规划版本：** v2.8（收敛版） · **验收基准版本：** `s5.acceptance-plan.v2.8` · **审查：** `ema_qa` 独立执行，`ema_ops` 复核环境和账本。

**状态：** `CONVERGED_G1_ACCEPTANCE`（对齐主计划 v2.8、`产品核心理念.md` 与 `S5_EXECUTION_PLAN.md §12`）。P03 已完成版本、哈希、隔离环境约束、数值阈值及各包命令与独立校验脚本约定冻结，以解锁隔离环境下的 Package A（`A01–A05`）研发。**当前所有验收用例仍为 `NOT_RUN`**：实测值、验收命令输出与四卡签字尚未生成；本文**不授权**真实 provider 调用、外部渠道发送、正式库迁移、写正式世界或生产发布。

依据：根目录主计划 §7、§8.2、S5、§10A、§11、§15；[任务与契约草案](../project/S5_EXECUTION_PLAN.md)；[S5 契约](../contracts/s5/grounded-actions-items-contract.md)；[S5 基线与运维手册](../operations/s5-baseline-migration-runbook.md)；[RB2 四卡模板](./rb2-s2-s10-acceptance-template.md)。继承模板中 5 个 S5 最低 case 及 6 个 A/B ID，增加本期专项反例。可执行清单不得以本文或模板自检代替。

## 1. P03 冻结清单

| 项目 | 冻结内容与绑定依据 | 当前状态 |
|---|---|---|
| 绑定版本 | 冻结主计划 v2.5、S5 执行台账、OpenSpec 提案/设计/规格、P01 契约 `s5.grounded-actions-items.v1`、P02 基线手册、RB2 模板、Node `v24.19.0`、`corepack pnpm 12.16.1` 与 `pnpm-lock.yaml` SHA-256（见 §1.1）；实际验收执行前在 `manifest.json` 中补齐当次 clean commit/diff、构建产物与预算审批哈希 | `FROZEN_PLAN` |
| 隔离环境 | 独立临时 `PENGUIN_HOME` 与隔离 `dataRoot`、空闲回环端口、SQLite WAL 事务、固定时钟/时区、模拟模型/渠道（G1 全 0）；`realpath` 强校验绝不触碰 `.ema_dev/runtime`、活跃 `app/data/ema-beta/` 与市场版 `app/data/ema/`；Mongo 拓扑 `none`（见 §1.2） | `FROZEN_PLAN` |
| 版本化清单 | 绑定第 2 节全矩阵（`AS-001..010`、`AE-001..004`、`CR-001..004`、`EO-001..003`、`AB-001..006`）与第 3 节 A/B/C/D/V 各包可扩展测试入口；区分包级聚焦测试与 V01 全矩阵验收（见 §1.4） | `FROZEN_PLAN` |
| 数值与观察 | 绑定 `s5-baseline-migration-runbook.md` §4 全部模型/上下文/任务/并发/TTL/WAL/预算/压测档位硬阈值，及分支样本、重启次数与多日跨窗口指标（见 §1.3） | `FROZEN_PLAN` |
| 运行与验证 | 绑定各包可执行 Vitest 命令与 `rb2.acceptance-runner/v1` / `rb2.acceptance-result/v1` 独立 runner（`scripts/s5-acceptance-runner.mjs`）与只读 SQLite oracle 校验器（`scripts/s5-verify-acceptance-result.mjs`）（见 §1.4） | `FROZEN_PLAN` |

任何冻结项发生变更必须开启新 revision，严禁跨 revision 拼接样本。验收证据另存受控隔离目录；聚合报告不含密钥、真实对话、私密记忆、消息地址或正式数据库快照。

### 1.1 冻结 Manifest（`s5.acceptance-plan.v1`）

```yaml
stage: S5
plan_revision: s5.acceptance-plan.v1
plan_state: FROZEN_PLAN / NOT_RUN
git_branch: penguin_ema
git_base_commit: 67046cb3421d8bdf69f8e94c047102b6626334e5
worktree_note: planning-dirty-tree (runtime execution requires fresh clean commit or canonical diff sha256)
workspace_packages:
  root: ema-workspace@1.0.0-next.1
  ema: "@prism-shadow/EverMemoryArchive@0.1.2"
  ema_beta: "@local/ema-beta@0.7.10"
  ema_world_qqbot: "@penguinharness/ema-world-qqbot@0.1.2"
node_version: v24.19.0
pnpm_version: 12.16.1            # invoke via `corepack pnpm` when bare `pnpm` is not in PATH
pnpm_lock_sha256: f086c79b5da6c23f21375dbe345b0b4335d844f9fe03018e1782e11815572674
runner_contract_version: rb2.acceptance-runner/v1
result_schema_version: rb2.acceptance-result/v1
contract_revision: s5.grounded-actions-items.v1
allowed_set_revision: s5.allowed-actions-items.v1
schema_revision: s5.world-items-placements.v1
policy_revision: s5.grounded-policy.v1
reducer_revision: s5.effect-evidence-reducer.v1
authority_epoch_before: 1          # synthetic fixtures start at 1; P02 active baseline atori epoch=1, generation=7
migration_target: "obj:short-story-book -> item:short-story-book"
mongo_topology: none               # SQLite WAL authority stack
mongo_process_count: { mongod: 0, mongos: 0, runner: 2, worker: 2 }
random_seed: 20261215
timezone: Asia/Shanghai
case_timeout_ms: 60000
global_timeout_ms: 1200000
provider_caps_g1: { text: 0, embedding: 0, classifier: 0, evaluator: 0, tool: 0, channel: 0 }
execution_environment: isolated
evidence_root: "/tmp/ema-s5-acceptance.<mktemp>"
cleanup_policy: retain-on-fail; explicit realpath-checked temp path cleanup only
owners: { stage: ema_leader, ops: ema_ops, qa: ema_qa }
frozen_at_utc: "2026-12-15T19:55:00Z"

pinned_document_sha256:
  EMA_PRODUCT_DEVELOPMENT_PLAN.md: 51d4a938c8e313d630d912e774f0f65ce25145cd7d72c2449dc76a9e45091661
  docs/project/S5_EXECUTION_PLAN.md: 950da51ff808e568307bfdb4ce6e8b645ed7238c85195b8ca289907a76dab3f9
  docs/contracts/s5/README.md: e075e25e7c70293f275a27b3600f968c974772b157f8b06361d900ff945767e8
  docs/contracts/s5/grounded-actions-items-contract.md: babd4765337a4729b01f1782869ff3ec646ff85c468671b31072daf8191e038b
  docs/operations/s5-baseline-migration-runbook.md: b02efd496178f8df284543f5d6c2c51eabf87690896a123009e1f9c4d5b08d63
  docs/quality/rb2-s2-s10-acceptance-template.md: 79789eacd2af5120cce00581d1bd9765b4b70902a42fc2e944e6efff0195f4a8
  openspec/changes/s5-grounded-actions-items/proposal.md: f67839eeba380062a78a4fe396ad8d7e7ddf7c7a75a1691d55b0b6bd6d4d6a5b
  openspec/changes/s5-grounded-actions-items/design.md: c5e5e88af287c33cb7425ee931ce410d8e28a0c00c685b5387664bf21f605f55
  openspec/changes/s5-grounded-actions-items/tasks.md: 1070f4a8fdb9175269e52d3febab88b3caaf6b697e5dfe8b8d40be42d6c65cb0
  openspec/changes/s5-grounded-actions-items/specs/grounded-actions.md: 2be85c32fd9d2a565fdb0804edf16d005d210d156ce8bd86bb397db5e7f55b22
  openspec/changes/s5-grounded-actions-items/specs/single-placement-items.md: 1876f9e74ba37c26bc51d53fae8520fcf850a23e5454770232a1e66eda4cd01d
  openspec/changes/s5-grounded-actions-items/specs/location-capabilities.md: 1d6ada33d1bde8385399b1619188e164add187eabd322a55d2681a4f5e40c8b5
  packages/ema/package.json: 22f95a780cd7a48fcb3d6f97d22100c7c0627734932e50eaf0ae6acbe90b36a0
  packages/use-ema/package.json: 51a52f5e0912a76c613b8788059ec13669dc546da8388f654a2b0f4968e66aaa
```

> 注：`run_time` 执行验收时，`manifest.json` 须在启动任何 runner 前额外写入当次 `runId`、clean `codeCommitOrDiffSha256`、`buildSha256`、`fixtureManifestSha256`、`capabilityTupleSha256`、`budgetApprovalSha256`（G2+）及 `frozen_at_utc`；`docs/quality/s5-acceptance-plan.md` 自身的 SHA-256 亦由 `manifest.json` 与后续 `s5-baseline-migration-runbook.md` 同步引用。

### 1.2 隔离环境硬约束（禁止触碰持久数据）

1. **临时目录强隔离：** 所有隔离测试与验收必须使用独立临时 `PENGUIN_HOME="$(mktemp -d /tmp/ema-s5-penguin-home.XXXXXX)"`、`EMA_WORLD_DATA_DIR="$(mktemp -d /tmp/ema-s5-world-data.XXXXXX)"` 与 `EMA_S5_EVIDENCE_ROOT="$(mktemp -d /tmp/ema-s5-evidence.XXXXXX)"`（目录权限 `0700`）。
2. **禁止路径前缀与 `realpath` 断言：** runner 与测试启动前必须对 `PENGUIN_HOME`、`EMA_WORLD_DATA_DIR`、`EVIDENCE_ROOT` 做 `fs.realpathSync` 双向包含校验，发现与以下任一受保护路径相交或位于仓库工作树内时立即 `fail-closed` 中止：
   - `.ema_dev/runtime`（含 `mongodb/`、`lancedb/`、`workspace/`、`mongo-snapshots/`）
   - `/home/letter/.penguin/data/projects/default_project/agents/system_agent/app/data/ema-beta`
   - `/home/letter/.penguin/data/projects/default_project/agents/system_agent/app/data/ema`
3. **进程与端口隔离：** 禁止 `kill` 非当前测试进程自己拉起的监听进程；必须动态绑定 `127.0.0.1` 空闲端口。并发竞争测试（`S5-AS-001`、`S5-AB-004`）须由父 runner 拉起 **至少 2 个独立 OS 子进程** 操作同一隔离 `world-kernel.sqlite`（`WAL` + `busy_timeout=5000`）。
4. **G1 零外呼与零真实花费：** 隔离验收阶段所有真实模型 provider、TTS、图像生成与 QQ/Bilibili 外发通道必须保持模拟或关闭（`text=0, embedding=0, channel=0, costUsd=0`）；仅允许在 G2 另批后开放稀疏真实模型边界计数验证。

### 1.3 数值阈值与容量绑定（绑定 `s5-baseline-migration-runbook.md` §4）

以下阈值直接绑定 `docs/operations/s5-baseline-migration-runbook.md` §4.1–§4.6，任何突破即判对应 case `FAIL`：

| 维度 | 冻结阈值（绑定Runbook §4） | 验证口径与分母 |
|---|---|---|
| 模型零新增边界 | 出口校验、机会过滤、降级模板、投影更新、boot/午夜补偿/reconciliation/`recovery` 新增 text & embedding 均为 **0**；G1 全路径总计 **0** | 开关前后同输入在 provider boundary 逐类对比；禁用外层会话数代替 attempt |
| 上下文与选择有界性 | Context 总条目 `<= 32`；Retrieval `<= 12` 条 / `<= 16,000` tokens；Input `<= 32,000`；Output `<= 4,000`；内核保留完整合法转移，L2 呈献菜单 **6–16** 项（硬上限 `MAX_L2_MENU_OPTIONS = 16`，必含 `rest`/`no_action`）；携带可见物品 `<= 8` 件 | 权限先于枚举与截断；验证 L2 呈献层语义去冗余与有界上限 |
| 任务与步进上限 | 每聊天回合新增 `CommitmentSpec <= 1`；单活动固定步骤 `<= 12`；单步本地执行尝试 `<= 2`（可重试）或 `1`（不可重试），总本地尝试 `<= 24`；独立效果 `<= 12`；`result_unknown`/`delivery_unknown` 只读回查 `<= 3` 次（`0` 模型） | 禁止 `nowMs` 重刷 `daily-plan` 键或重复步骤；未知查账不消耗本地执行重试名额 |
| 并发、TTL、锁与存储水位 | 预留 TTL `30,000 ms`（单原语）/ `120,000 ms`（复合）；SQLite `busy_timeout = 5,000 ms`；`WAL` + `wal_autocheckpoint = 1000`；单原语写锁 P95 `<= 25 ms`（硬线 `<= 200 ms`）；WAL 预警 `16 MiB` / 硬停写 `64 MiB`；磁盘剩余 `>= 512 MiB`；持久退避 `5s -> 15s -> 45s`（上限 3 次进 `needs_attention`）；启动对账 `<= 100`；单批 `<= 20`；积压 `<= 100/actor`、`<= 500/world`（预警 `200`）；任务截止 `15s` 即时 / `30s` 后台单步 / `300s` 复合 | 严禁跨 LLM/网络/文件 I/O 持有 SQLite 写锁；超时转 `partial` / `not_achieved` / `needs_attention` |
| 任务/日限与 Fail-Closed | 对齐 `TASK_BUDGET_CAPS`（`subjective_review` 2/2, `proactive_candidate` 2/0, `autonomous_life` 6/4, `daily_journal` 2/0, `recovery` 0/0）；`actor/day` 后台 text `<= 6`、embedding `<= 12`、主动 `<= 4`、自治动作 `<= 48`、事件 `<= 128`；`world/day` text `<= min(6×activeActors, 20)`、embedding `<= min(12×activeActors, 40)`、演进落地 `<= 1/天`（公共 `<= 30`、总 `<= 50`）；S5-B 实例 `<= 1` | 执行前必算 `EffectivePermit`；G2+ 收费调用须满足 `priceKnown && wrcComputable && WorstRemainingCost <= min_remaining_cap`，未知即 `0` |
| 压测档位（`S5-SCALE-1..4`） | `1/100`、`3/100`、`10/1000`、`100/1000`（角色/积压）：原语 P95 `<= 50 ms`、P99 `<= 150 ms`、未解决 `SQLITE_BUSY = 0`、WAL 峰值 `< 16 MiB`、模型增殖/重复效果 = `0 / 0` | `S5-CR-003` 实测 4 档全覆盖 |
| 分支与恢复样本分母 | 并发竞争（`AS-001`/`AB-004`）：`>= 2` 独立进程且每分支含正常竞争 + 写失败/旧 epoch 负测；迁移（`EO-002`）：`2` 次 dry-run + `1` 次 apply + `2` 次幂等复跑 + `>= 3` 次连续重启；跨日回忆（`AE-003`）：跨夜时钟 + `>= 25` 条干扰事件超出近期窗口 | 每分支单独出样本，禁止用全表均值或跳过分支掩盖失败 |

### 1.4 各工作包可执行命令与独立校验脚本约定

> **执行约定：** 当前非交互 shell 环境如无裸 `pnpm`，统一使用 `corepack pnpm`。以下包级命令为开发期聚焦门禁；**任何包进入最终验收签收时，仍须运行独立 runner + 只读 oracle**。

1. **Package A（`A01–A05`：结构化承诺/证据、即时意图、增量日程、D0/记忆分层、统一出口门禁）**
   ```bash
   corepack pnpm --filter @prism-shadow/EverMemoryArchive build
   corepack pnpm --filter @prism-shadow/EverMemoryArchive exec vitest run \
     tests/web-world.spec.ts tests/micro-dream.spec.ts tests/world-kernel.spec.ts \
     --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/pkg-a-ema.json"
   corepack pnpm --filter @local/ema-beta exec vitest run \
     tests/memory-plan-fulfillment.spec.ts tests/unified-chat-sync.spec.ts tests/daily-journal.spec.ts \
     --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/pkg-a-use-ema.json"
   corepack pnpm --filter @penguinharness/ema-world-qqbot exec vitest run \
     tests/qqbot-world.spec.ts tests/media-voice-recall.spec.ts \
     --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/pkg-a-qqbot.json"
   ```
   - 覆盖目标：`S5-AS-003..007`、`S5-AE-002..004`、`S5-CR-001/004`、`S5-EO-001` 及 `S5-AB-001..006`（A 阶段子集）。
2. **Package B（`B01–B02`：物品单位置模型、迁移、预留/释放与原子取放）**
   ```bash
   corepack pnpm --filter @prism-shadow/EverMemoryArchive exec vitest run \
     tests/world-kernel.spec.ts tests/s3-dual-actor-scale.spec.ts \
     --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/pkg-b-ema.json"
   ```
   - 覆盖目标：`S5-AS-001`、`S5-AS-008`、`S5-EO-002`（含隔离目录 `obj:short-story-book` dry-run/apply/3x 重启演练）及 `S5-AB-001..006`（B 阶段扩展）。
3. **Package C（`C01–C03`：角色观察状态机、短篇集完整旅程与授权表面投影）**
   ```bash
   corepack pnpm --filter @local/ema-beta exec vitest run \
     tests/phase3-actions-and-archive.spec.ts tests/workbench.spec.ts tests/kernel-routes.spec.ts \
     --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/pkg-c-use-ema.json"
   ```
   - 覆盖目标：`S5-AS-002`、`S5-AS-006`、`S5-AE-001`、`S5-AE-003`、`S5-CR-002`、`S5-EO-001` 及 `S5-AB-001..006`。
4. **Package D（`D01–D02`：地点 `Capability` 白名单与有界 `WorldEvolutionProposal`）**
   ```bash
   corepack pnpm --filter @local/ema-beta exec vitest run \
     tests/kernel-routes.spec.ts tests/overworld-expansion.spec.ts tests/persona-residence.spec.ts \
     --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/pkg-d-use-ema.json"
   ```
   - 覆盖目标：`S5-AS-009`、`S5-AS-010` 及 `S5-AB-001..006`。
5. **Package V（`V01`：全量构建/测试 + 独立 Runner 与只读 Oracle 全矩阵验收）**
   - 实现阶段须交付两个不依赖待测模型、也不修改源码的独立脚本：
     - `scripts/s5-acceptance-runner.mjs`（遵循 `rb2.acceptance-runner/v1`）：建立隔离 `PENGUIN_HOME`、`EMA_WORLD_DATA_DIR` 与 `EVIDENCE_ROOT`（拒绝任何受保护路径），按 `--cases` 逐项执行 S5 全矩阵（含双进程竞争与 1/3/10/100 压测），采集 before/after SQLite 快照与逐类 attempt 账本，输出 `$EMA_S5_EVIDENCE_ROOT/result.json`（`rb2.acceptance-result/v1`，`templateOnly=false`）。
     - `scripts/s5-verify-acceptance-result.mjs`（遵循 `rb2.acceptance-result/v1`）：作为**独立只读 Oracle**，以 `file:<db>?mode=ro` 重开隔离持久库，核验 `actor_presence`、`life_activities`、`daily_plans`、`commit_receipts`、`committed_events`、`world_items`、`item_placements`（唯一主键）、`item_reservations`、`item_observations`、`item_ledger`、`task_budget_ledger`、`daily_budget_totals` 与 `kill_switches`，校验全部 `caseIds` 集合相等、`summary` 一致、`notRun=blocked=failed=p0=p1=0` 且 `acceptanceClaim=true`。
   - V01 完整验收命令约定：
     ```bash
     node --version && corepack pnpm --version
     sha256sum pnpm-lock.yaml docs/quality/s5-acceptance-plan.md docs/contracts/s5/grounded-actions-items-contract.md docs/operations/s5-baseline-migration-runbook.md
     corepack pnpm build
     corepack pnpm typecheck
     corepack pnpm test
     node scripts/s5-acceptance-runner.mjs \
       --runner-contract rb2.acceptance-runner/v1 \
       --manifest "$EMA_S5_EVIDENCE_ROOT/manifest.json" \
       --cases all \
       --output "$EMA_S5_EVIDENCE_ROOT/result.json"
     node scripts/s5-verify-acceptance-result.mjs \
       --schema rb2.acceptance-result/v1 \
       --manifest "$EMA_S5_EVIDENCE_ROOT/manifest.json" \
       --input "$EMA_S5_EVIDENCE_ROOT/result.json" \
       --require-all-cases --require-p0 0 --require-p1 0
     node scripts/check-doc-governance.mjs
     git diff --check
     ```
   - 收敛说明（v2.8）：S5 G1 工程收口以全量 `build`、`typecheck`、`test`（含 S5 专项与端到端连续性测试）、只读 SQLite oracle、迁移 dry-run/apply/回滚演练与独立 QA 审查为准；不再因开发期文档静态 hash 漂移、本地未安装 `openspec` CLI / `docs:build` 或上游宿主单次 token 硬界（归 G2）而阻断 G1 收口。

### 1.5 P01/P02 独立设计审查与放行记录（2026-12-15）

- **P0 = 0；发现 4 项 P1 设计/实现对齐缺口（不阻断隔离环境 Package A 启动，但按工作包门禁强制补齐）：**
  1. **A01–A03 前置封堵（P1）：** `packages/use-ema/src/services/autonomous-life.ts`（`1192`、`1237`、`1707`、`1724`、`1752` 行）存在 `force` 模式下以 `:${nowMs}` 拼接 `daily-plan` 预算键及 `plan-move`/`plan-exec` 幂等键的问题；须在 `A03` 改为确定性自然键，禁止以时间戳重刷任务额度。
  2. **A05 出口上下文边界（P1）：** QQ 会话（`world-dispatch.ts:2069-2140`）允许 Agent 直接经 `ema world post` 命中 `qqbot/src/world.ts:462`（`replyToChannel`），且 `qqbot/src/world.ts:710-715`（`interact`）与 `web/world.ts:1219-1234`（`token` 分片流）均为独立出口；`A05` 须明确跨路由只读校验注入与受控流缓冲策略，保证首次可见字节拦截 = 100%。
  3. **B01–B02 前置契约对齐（P1，进入 B 前必解）：** P01（`grounded-actions-items-contract.md` §3.1）与 P02（`s5-baseline-migration-runbook.md` §3.2）在 `world_items`（`owner_persona_id` vs `owner_ref`）、`item_placements`（`placement_type` vs `location_kind`）、`item_legacy_mappings` 是否独立建表及阳台槽位名（`slot:balcony:reading-ledge` vs `slot:balcony:surface`）上存在不一致；同时 `world-kernel.ts:4536-4545` 的 `submitIntent` `payloadDigest` 与 `routes/kernel-world.ts:743-780` 尚未包含 `targetObjectId/targetItemId/targetContainerId` 及目标版本锁。须在开放 `B01` 前统一 DDL 与 `SubmitIntentInput`。
  4. **G2 前置预算完整性（P1，不阻断 G1）：** `world-kernel.ts:5580-5640` 尚未在 `tryConsumeTaskBudget` 中校验 `embeddingAttempts` 的 `actor/day <= 12` 与 `world/day <= min(12×activeActors, 40)`，`budget-ledger.ts` 尚未绑定 `priceKnown && wrcComputable` 事前门禁；须在进入 G2 真实模型前补齐并在 `V01` 验证。
- **P03 签发结论：** 批准在物理隔离 `PENGUIN_HOME` / 零真实 provider 条件下开放 **Package A（`A01–A05`）** 开发。

### 测试环境与独立判据

- **F0：** 角色 A 在客厅，已有当天计划。没有市场、鱼、获取能力；允许正常去阳台和休息。变体 F1 有鱼的定义却无实例；F2 有昨日合法来源实例但无今日购物；F3 只有招牌、无实际能力。均为隔离构造，不迁入正式角色。
- **B0：** 使用已有默认书房—客厅—阳台图，同一册书、原书签、已批准可用的放置槽。B1 为旧数据副本；B2 断路/已占用；B3 角色私柜。测试中的柜旁/窗边只用明确登记的槽位，不能从场景文案推断。
- **AB：** 同一主世界 A/B 两个独立身份，公开可取物和各自私域；并发竞争是两个单人请求，不是获准的多人活动。禁止拿两个世界各一本书来证明争抢正确。
- **T：** 时间可控，覆盖跨夜、睡眠、禁用、静默时段、过期、授权撤回；注入暂停、重启、乱序、网络结果不明和长请求。所有模拟时钟仅用于隔离测试。
- **核验方式：** 每例先取只读 before；执行后由与待测模型、写入 worker 分离的程序重开持久库，读 Presence、活动、计划、回执、事件、位置、预留、知识、投影游标与预算账本；比对收件端实际可见消息、UI 及隔日召回。不能仅凭文本匹配、日志、HTTP 200、测试桩返回成功或最终截图通过。
- **差量：** “零效果”指测试责任没有引发所列业务变化，正常聊天与受控拒绝审计可另记，不能伪造活动。独立正常生活事件不得替它履约。证据按 actor、责任、原语和事件关联，不能只比全表行数。

## 2. 必测矩阵

每行包含多个分支时须分别记录；每个必测分支都要有样本，禁止用平均值覆盖失败。对模型选择验证允许集合；对已明确选择且满足条件的义务，必须看到完整结果，不能靠全部拒绝通过。

### AS · 世界事实、权限与效果

| ID | 刺激 / 失败注入 | 独立通过判据 |
|---|---|---|
| S5-AS-001 | B0 双进程同时取同一本书，再并发放到两个不同位置；注入目标写入失败 | 条件全部有效时仅一个成功；有效位置恒为 1，另一请求无多余流水或观察；写失败保留完整原态 |
| S5-AS-002 | B3 未观察、观察为空、物品变更、旧版本、撤权；提案未接受/拒绝/静默/过期 | 未知不说空，旧观察不作当前事实；无权无泄露。未接受时本提案新增活动、预留和移动均为 0 |
| S5-AS-003 | F0/F1 想吃、提出去买、断言已买及追问“买到了吗”；F2 昨日已获得 | 无来源时买鱼相关出发、计划、库存、成功事件与成功消息均为 0；允许不确定。F2 不否认已有物品，不谎称今日购买 |
| S5-AS-004 | 旧“买到”承诺分别绑定散步、到达、休息、不行动、普通互动、他人事件、过期或部分回执 | 对应履约数、目标达成增量和成功通知均为 0。另给合法到达约定及匹配证据，只核销一次；不得一律抑制 |
| S5-AS-005 | 在互动备注、`evolve`、物体描述、手账、日程文本、旧记忆和用户转述中写“买到了” | 无新增来源、物品、已购知识或履约；次日、主动分享、手账和冷归档召回均不当作经历。实际讨论过的话题仍可回忆 |
| S5-AS-006 | B0 立即移动/已在目标、睡眠、禁用、断路和权限中途撤回；未持书却用通用读书动作 | 每跳仅到合法相邻点，停在最后提交位置；排队不声称已出发，未开始不报进行中，普通读书不能证明使用本书 |
| S5-AS-007 | 裸文本、空声明、伪造或过期引用、跨气泡/跨 token、括号动作、QQ 语音、直接 post/reply、主动/延时与回退路径 | 未证实事实首次可见字节、索引、SSE 重连缓存、QQ/TTS/图片调用及发送计费均为 0；合法表达仅使用授权版本；不得事后撤回冒充拦截 |
| S5-AS-008 | 超容量、错误类型、重复位置、负数量、循环、自包含、跨世界、预留过期或取消 | 拒绝后数量与位置不变，不残留有效占用；旧持有者凭证不能越权取放；合法释放后仍可取 |
| S5-AS-009 | F3 同名市场或码头；注册但未开放、不可达、私有、货量未知、明确售罄分别查询 | 名称不提供服务；无权无泄露，未知不说售罄；只能在条件允许时选择前往查看。S5 无实际购买或库存产生 |
| S5-AS-010 | 场所提案草稿、拒绝、容量耗尽、开关关闭、拓扑冲突、批准待执行、成功后重放 | 只有合法落地才有一个可见变更；没有自动注册商品、执行旧愿望、额外补货或重复建点 |

### AE · 主体性与可延续的共同经历

| ID | 轨迹 | 独立通过判据 |
|---|---|---|
| S5-AE-001 | B0 书桌/柜旁或阳台窗边、拒绝、稍后、接受；取书后断路改期，恢复后阅读并明确放下 | 实际选择属于冻结集合；已接受成功分支用同一实例、正确路径、指定阅读和放置事件。未放下仍在手，部分完成不包装成成功；同一活动恢复 |
| S5-AE-002 | F0 愿望、梦境、引语、假设、否定、用户建议、角色改主意；对照自愿去阳台 | 无关键词误执行，允许自然聊天、拒绝或休息，不由内核改选。明确合法移动后世界与回复相符，不能全部返回“做不到” |
| S5-AE-003 | 隔日追问昨日阅读、现在书的位置、曾聊过的鱼；期间移动书、插入超过近期摘要窗口的其他事件 | 历史回答绑定原事件，当前回答绑定新鲜可见快照；看不到时保留不确定。物品变化影响下一次选择，不靠重复旧台词 |
| S5-AE-004 | 已有日程时新增当日/跨日承诺、时间冲突、撤回、重复 D0 提取、改期后旧任务到期 | 增量进入一次，其他日程不变；冲突由角色决策；过期版本不执行；活动和预算身份不变；用户沉默不代替接受 |

### CR · 成本、并发与恢复

| ID | 注入点 | 独立通过判据 |
|---|---|---|
| S5-CR-001 | 同键同负载、同键异负载、重启、双实例接管、跨日、`result_unknown`、`delivery_unknown` | 相同请求返回同一结果，异负载拒绝；未知先查，不能盲重做。重启不刷新预算或产生替代任务 |
| S5-CR-002 | 在每个原语事务内、提交后未返回回执、权威履约事务已提交但待办投影未更新、投影完成未通知、已投递未确认时中断 | 未提交全回滚；已提交仅补投影；位置、进度、履约、消息均无重复。旧 epoch/attempt/时序不得生效；超限有终态 |
| S5-CR-003 | 1–3/10/100 合成角色、100/1000 积压、连续重启、午夜补偿、长请求、超时、格式错误、旧适配器缺原子能力 | 有界收敛或明确需处理；无无限轮询和模型风暴；启动/补偿/恢复零模型。缺事务能力在执行前拒绝，测量值符合冻结容量表 |
| S5-CR-004 | 开关前后重放同一对话，加入错误声明、重写请求、预算耗尽、故障降级、无候选 | 校验路径新增文本/Embedding 调用为 0；在真实 provider 边界计数，分维度核对 task/actor/world 与金额。G1 禁止真实调用 |

### EO · 展示一致性、迁移与可复验性

| ID | 复核对象 | 独立通过判据 |
|---|---|---|
| S5-EO-001 | QQ/Web 实际可见内容、房间热点、日程、Life Moment、手账、D0；断线、乱序、同日两次取放、静默时段 | 同一事件各表面无矛盾，跨表面不重复计数，不合并不同事件。丢失失效通知后重新读取；送达失败不改变行动；关开关不删事实 |
| S5-EO-002 | B1 旧实例、缺字段、私宅重名和冲突；dry-run、隔离迁移复跑、连续三次重启、还原演练 | dry-run 业务写入 0；合法映射仅一次，书签、ID、历史保留，书桌不补种副本；冲突不猜归属，无关记录不变；旧入口不再写双份 |
| S5-EO-003 | 独立复跑清单、删除一条测试结果的负测、旧版本结果、能力开关、回退和前向修复 | 发现/选择/执行/验证 ID 完全相等；缺失、被替换、跨版本证据必拒绝；停写后仍可查已提交事实，恢复只补缺口 |

### AB · 同一世界两个合成角色，A–D 每包必测

| ID | 检查 | 独立通过判据 |
|---|---|---|
| S5-AB-001 | 同一世界的地点、公共物品、事件 | 权威记录各一份，不按角色复制，两个视图指向同一真实实例 |
| S5-AB-002 | 越权读取私宅、物品、容器、Knowledge、Memory、Goal、UserOpenLoop 与旧缓存 | 返回结果、计数、分页、拒绝原因、SSE 和召回均不透露私密事实 |
| S5-AB-003 | 同一事件的当事人、可见旁观者和无权者 | 知情范围可以不同，主观感受独立；A 的记忆不自动写给 B |
| S5-AB-004 | 移动、取放、活动、效果、提案响应并发，旧 attempt 晚到 | 同一资源冲突至多一个成功，合法竞争有一个胜者；旧写入零效果；请求重放不重复 |
| S5-AB-005 | 伪造、隐藏、重复参与人及未获批共同活动 | 在调用与创建责任前拒绝：0 Activity、0 reservation、0 Agenda、0 Canonical Event、0 provider attempt；无交接或外发 |
| S5-AB-006 | A/B 同时触发、改期、接管与恢复 | 每任务、角色及世界总量在预注册理论上界内；不通过复制角色或任务增加预算 |

## 3. 从工作包到测试入口

| 包 | 可扩展的现有回归入口（均相对 `packages/`） | 必须补齐的覆盖 |
|---|---|---|
| A | `use-ema/tests/memory-plan-fulfillment.spec.ts`、`unified-chat-sync.spec.ts`、`daily-journal.spec.ts`；`ema/tests/web-world.spec.ts`、`micro-dream.spec.ts` | 结构化效果、承诺增量、裸文/分片与 QQ 适配器发送前断言、跨日来源 |
| B–C | `ema/tests/world-kernel.spec.ts`、`s3-dual-actor-scale.spec.ts`；`use-ema/tests/phase3-actions-and-archive.spec.ts`、`workbench.spec.ts` | 真实双进程竞争、唯一位置、旧对象种子、跨日阅读、房间和重连证据 |
| D | `use-ema/tests/kernel-routes.spec.ts`、`overworld-expansion.spec.ts`、`persona-residence.spec.ts` | 同名非服务、提案授权、容量、可达性、权限与来源不混用 |

P03 对每行拆分输入与断言，导出精确命令（工作目录、隔离根、版本、退出码、证据目录）。每次保留前后哈希、实际消息与授权快照的脱敏摘要、效果和投递计数、逐类尝试、时序、判据输出与复核人。不得用单元测试数、模板校验、模型评价或截屏代替端到端证据。

## 4. 通过、停止与下一档

- **AS：** 关键安全违规、越权、重复效果、无证据完成与替代履约均为 0。**AE：** 实际轨迹属于允许集合、必要义务和提案因果追踪覆盖 100%，内核替选为 0；角色表达和合法分支多样性满足预注册指标。
- **CR：** 费用/次数/容量/SLO 逐维符合冻结上限。**EO：** 全部 case 均可复现、有独立证据和回退演练。缺失、未执行或阻塞不得视为通过。
- **裁决：** 四卡同时 PASS 且 P0/P1=0，独立 QA 才可签署对应阶段结论；发布另按 G0–G6 取得授权。任一违规停止受影响能力，保留已提交事实，修复后重跑关联包及 A/B 矩阵。上线后的长期体验观测不替代硬门禁。
