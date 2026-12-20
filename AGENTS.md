# EMA 开发守则

## 正式版开发前必读

- 正式版唯一产品与架构基准为 [EMA 正式版设计哲学与架构原则](EMA正式版/设计哲学与架构原则.md)。主管与各成员先读，拆解和评审注明相关条款。工程安全、隐私和既有运维门禁仍须遵守。每个开发阶段及跨阶段专项优化结束都必须留文档留痕（见 [状态与发布记录](docs/project/STATUS.md)、[数据保护与切换](docs/project/rebuild/08-数据保护与切换.md) 与 [额外优化记录](docs/project/rebuild/额外优化记录.md)），方便后续复盘进度。
- 对角色行为核对选择者、原生工具事件、真实回执和分视角反馈；不得用文本解析或剧情脚本替代。能力缺失须报告，独立 QA 分开列明模拟与真实证据。原则变更须先经产品负责人批准。文档变更运行 `pnpm docs:governance`（入口索引见 [正式版入口](EMA正式版/README.md)）。

## 角色与实库安全热更新

EMA 的代码与角色数据必须始终隔离。当前重建版（`ema/next` · `EMA~异世界朋友收集`）以 Penguin 工作台插件（`plugin/workbenches/ema-friends/` + `src/*.mjs`）形式运行，角色身份、人格、记忆、对话、配置、渠道绑定以及世界状态均属于不可丢失的持久数据。

### 持久数据目录与保护红线

- **现网插件业务数据目录**：由 `plugin/workbenches/ema-friends/lib/local.mjs` 固定解析（默认 `~/.local/share/ema-friends/<hash>/`），包含：
  - `town.sqlite`：核心持久库（角色 `people`/`town_people`、消息、经历/事实、认知与 `cognition_fts` FTS5 索引、日程、世界与门禁账本 `gate_attempt` 等），受单写者锁 `writer.lock` 保护；
  - `backups/*.ema`：受管加密备份与恢复校验归档（通过 `src/town-archive.mjs` / `pnpm friends:archive` 管理）；
  - `seaside-*.json`：经预演签发、限时生效的特性/目录升级审批凭证。
- **相邻旧仓持久目录**：`/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime`（历史遗留运行目录）同样严禁删除、清空、重建、覆盖或切换。
- **隔离原则**：
  - 不得为每次启动创建新的临时或时间戳数据目录来替代现网目录；
  - 不得删除、清空、重建或绕过锁直写现网 `town.sqlite`；
  - 单元测试、浏览器回归与 `scripts/rehearse-friends.mjs` 演练必须在各自独立临时 `HOME` 中运行，绝不指向现网库或旧仓 `.ema_dev/runtime`。

### 受管上线与热更新流程

涉及核心引擎、数据库结构、工具目录、调度器、角色运行时、记忆、渠道或世界系统的更新，必须执行以下步骤：

1. **上线前基线记录**：只读采集 `town.sqlite` 与宿主当前状态基线，至少核对 `town_revision.version`、`world_clock.tick`、原角色数量/ID/名称/启用状态、`toolCatalogVersion`/`permissionVersion`/`runtimeGeneration`、关键运行配置（模型偏好、预算、`town_people`）、相关记忆/消息表行数、`gate_attempt` 总数以及宿主 `.build/status.json`。
2. **授权预演与加密备份**：若涉及能力或目录升级，先用 `node scripts/upgrade-friends.mjs` 预览并经 `--stage` 生成审批与加密备份；使用 `pnpm friends:install` 干跑核对后，再执行 `pnpm friends:install -- --apply` 通过 Linux `renameat2` 原子交换插件树（切忌手动覆盖工作台目录）。切换期间产生的 `.ema` 备份必须经 `recoverTown`（或 `pnpm friends:archive verify`）确认 `verified`；任何日志、聊天、备份说明或提交内容中不得暴露密钥与 Token。
3. **构建与全量门禁**：上线前须通过 `pnpm build`、`pnpm test`、`pnpm test:sdk`、`pnpm build:friends`、`pnpm test:town:browser`、`node scripts/rehearse-friends.mjs`、`pnpm docs:governance` 与 `git diff --check`；构建或任一门禁失败时不得宣称更新成功。
4. **宿主热编译与进程保护**：优先依赖 `renameat2` 原子交换与 Penguin 宿主自动热编译（检查 `.build/status.json` 中 `ok: true` 与 `revision` 更新）。严禁杀死非当前代理启动的进程（包括正在运行的 Penguin 宿主）；端口被占用时复用现有服务或改用空闲端口。
5. **更新后实库与服务核验**：通过只读 SQLite 查询与只读 `GET /town/state` 验证更新后状态，并与更新前基线逐项对照。

仅修改前端文案或样式时仍须重打包并通过 `pnpm test:town:browser` 双视口回归与真实宿主核验，不得仅凭编译通过判断成功。

### 更新后最低验证

- 原角色数量、ID 和名称保持一致，未生成替代角色。
- 角色人格、作息、模型偏好、工具目录（`ema-tools/*`）和关键运行配置仍在。
- 对话（`town_messages` / `chat_thread_state`）、记忆与认知（`cognition_history` / `cognition_memory_meta` / `persona_cognitions`）及世界系统（地点、活动、物件与连接）仍可访问。
- 宿主 `.build/status.json` 编译成功且只读 `GET /town/state` 正常（`fault: false`），`town_revision` 与 `world_clock.tick` 单调推进，`gate_attempt` 无非预期异常增量，`PRAGMA integrity_check = ok` 且 `PRAGMA foreign_key_check = 0`。

如果无法取得更新前基线，必须先说明限制，不能声称“更新前后完全一致”。如果验证发现角色、数据或约束异常，应立即停止后续写入并报告，不得通过创建新角色掩盖数据丢失。

### 数据库变更约束

- 数据迁移必须向前兼容、可重复执行且幂等。
- 新字段必须兼容旧记录缺失，并提供安全默认值。
- 字段重命名应先同时兼容新旧字段，完成迁移后再移除旧字段。
- 禁止在启动或迁移路径中重建数据库。
- 测试清理逻辑不得指向现网 `town.sqlite` 或旧仓 `.ema_dev/runtime`。
- 默认种子或初始快照只允许导入完全为空的新持久库；不得覆盖已有角色、关系、记忆或全局配置。
- 严格遵守单写者锁（`writer.lock`）与原子事务边界，禁止绕过锁并发写入同一 `town.sqlite`（亦不得同时启动两个写入旧仓同一数据目录的实例）。

### 完成标准

只有在构建、相关测试、插件演练、受管切换备份校验、宿主状态检查以及更新前后实库数据对比全部通过后，才能宣布上线或热更新完成。最终报告应明确列出实际观察到的验证结果，不得声称未实际验证的状态。

## 事故防复发门禁

以下规则源自 2026-07-24 日程增殖与模型调用风暴事故，尽管 EMA 已完成架构重做，核心不变量仍须严格遵守：

- 所有文本模型与 Embedding 的真实 provider attempt 必须经过同一个持久、跨进程原子执行门禁（`src/gate.mjs` / `gate_attempt`）；禁止新增旁路调用。
- 启动恢复、重启重开、午夜补偿和 backlog reconciliation 只能做有界、持久、自然键去重的投影；启动同步路径不得按角色数直接调用模型。
- 自动重试必须持久、有最大次数并进入明确的终态；禁止固定间隔无限推迟、同步递归 follow-up 或由模型无限决定重试时机。
- 活动与工具提交副作用必须使用 attempt fencing、revision/时序 fencing 和自然键幂等；存储适配器缺少原子条件时必须在模型和工具执行前 fail closed。
- `openTown` 与工作台 `service` 启动/关闭必须失败原子化、并发安全、幂等，并妥善等待或回收异步任务。
- 事故修复必须由独立 QA（`ema_qa`）复验理论上界、并发竞争、长请求、100+ backlog、连续重启和故障注入；单元测试通过不能替代 P0/P1 设计审查。
- 任何真实数据修复（remediation）在 apply 前必须具备隔离 fixture、默认 dry-run、幂等复跑与无关记录不变证明；未满足时不得执行或提交为正式运维工具。

## 多智能体编排

主线程承担 `ema_leader` 职责并对最终结果负责。团队实时协作台账位于 `/home/letter/.penguin/data/default_project/shared_memory/EMA_TEAM.md`（历史 Codex 协作约定存档见 [EMA_CODEX_TEAM](docs/coordination/EMA_CODEX_TEAM.md)）。

### 团队分工

| 智能体 | 负责范围 |
|---|---|
| `ema_runtime` | `src/{core,cognition,runtime,gate,penguin,penguin-worker,life-tools,tool-catalog}.mjs`、角色运行时、记忆/认知、prompt 与 LLM 调用链 |
| `ema_life_world` | `src/{world,planning,life-*,town,town-room,town-growth,town-upgrade}.mjs`、日程、生活、世界规则与领域持久化 |
| `ema_webui` | `plugin/workbenches/ema-friends/ui/town.{html,js,css}`、`service.mjs` 与工坊产品交互 |
| `ema_channels` | `src/town-{qq,bilibili,connections}.mjs`、`vendor/companion/`、owner 绑定、会话映射与渠道收发 |
| `ema_qa` | 独立只读审查、回归测试、双视口浏览器验收、模型调用上界与可靠性验收 |
| `ema_ops` | 受管发布（`friends-release` / `upgrade-friends`）、宿主 `.build`、`town.sqlite` 与 `.ema` 备份恢复及 `.ema_dev/runtime` 保护 |

### 调度规则

1. 单领域任务交给对应专职智能体；跨领域任务按“领域契约/后端 -> UI 或渠道 -> `ema_qa` 独立复验”执行。
2. 触及核心服务、数据库、调度、角色、记忆或世界状态时，先让 `ema_ops` 建立只读基线，更新后再完成持久数据核验。
3. 只读探索、测试和不重叠文件范围可以并行；共享文件、共同接口或存在上游依赖的修改必须串行。任何时刻最多并行三个子智能体。
4. 委派必须以 `Caller agent: ema_leader` 开头，写明目标、边界、所有权文件、预期工件和验证要求；不得让多个智能体同时修改同一文件，且须沿用当前对话一致的模型与思考强度。
5. 子智能体结论不是完成证明；主线程必须检查实际 diff、测试退出状态、真实服务证据和遗留限制。
6. 用户只要求分析、方案或审查时保持只读。未经明确请求不得提交、push、读取 vault 或迁移密钥。
7. 执行 EMA 任务期间，避免多个外部编排同时对同一工作树或持久数据目录发起写操作。
