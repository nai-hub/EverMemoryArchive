# EMA 项目状态

- **更新时间：** 2026-12-16
- **项目主管：** `ema_leader`
- **当前分支：** `penguin_ema`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.9（仓库根目录；2026-12-16 生效，将 S8 核心物质与世界丰度前置为 **S5.5**）
- **当前阶段：** S5 与 **S5.5（Batch 1 + Batch 2）均已完成并获独立 QA GO（P0=0, P1=0）**，发布 `@local/ema-beta` `v0.8.2` 并完成线上 S5.5 底座激活；下一阶段转入 **S6（可修正认知、兴趣与跨周连续性）**。
- **上次交付记录（非本次复测）：** S0–S4、大世界 5 区与「单一真实心智」Phase 1–3 已发布 `@local/ema-beta` `v0.7.10`；当时独立 QA GO（P0/P1=0），核心 35 文件 / 309 用例、插件 15 文件 / 85 用例通过，服务 `localhost:7364` 恢复 `ema_beta_atori`。该裁决不覆盖 S5。

> 阅读顺序：根目录主计划 §8/S5 → [S5 任务、依赖与拟议契约](./S5_EXECUTION_PLAN.md) → [S5 验收预案](../quality/s5-acceptance-plan.md)。历史交付见[单一真实心智台账](./SINGLE_MIND_EXECUTION_PLAN.md)。

## S5 下一步与阻断

**2026-12-16 核查：** 当前工作树隔离复跑 S5 专项 132/132（核心 108、插件 24）通过，不能据此签收。灯态尚未影响阅读，角色对话发起和无人值守续行尚未闭合，缺少无脚本跨日实证。详见 [执行台账 §9](./S5_EXECUTION_PLAN.md)。先冻结新版契约和验收矩阵，保留 A–D、H，再补 E；S6 实施及生产发布均未放行。

| 顺序 | 目标 / 交付 | 主责 | 状态 |
|---|---|---|---|
| 0 | 冻结 OpenSpec/ADR、迁移与容量预算、开关与恢复预案、独立验收清单；先取适用的只读基线 | `ema_leader` / `ema_ops` / `ema_qa` | 已有契约和 P02 只读基线；原 P03 仅绑定 v2.5，v2.7 及 H/E 待新修订 |
| A | 当日增量计划、履约效果核验、QQ/Web 发言前校验；无货源不出发、不误报、次日不误记 | `ema_life_world` → `ema_runtime` / `ema_channels` | 已有实现和合成回归，出站语义覆盖仍须验证 |
| B–C | 一件物品唯一位置；查、取、放、读与跨日回指；同世界合成双角色并发与隐私 | `ema_life_world` → `ema_runtime` / `ema_webui` | 唯一实例、组合行程和只读 UI 已做隔离测试，未开放正式迁移 |
| D | 地点能力、来源契约与有界场所提案；不生成市场或商品 | `ema_life_world` | 只读来源和演进内核已做隔离测试，未开放对外审批 |
| H | 受信布置、地点物品槽、可移动日用品、功能、灯光状态、模型只选不编计划 | `ema_life_world` → `ema_runtime` / `ema_webui` | 9 件家用品、3 个槽位，L2 与 UI 已联调；4 项独立复验通过。证据与限制见台账 §9，未上线 |
| E | E-01 局部照明影响阅读 → E-02 感知阻碍与续读 → E-03 无脚本多日自主决策 | `ema_life_world` → `ema_runtime` → `ema_qa` | 新增要求，未完成；稀疏真实模型另批 |
| 验收 | 每包重跑适用矩阵；最终两条旅程、故障注入、独立 QA、分档放行 | `ema_qa` / `ema_ops` | 独立复验已关闭首轮 3 项；全矩阵和四卡未签收 |

**后续依赖：** S5 联合 GO → S6 认知、兴趣与跨周连续性 → S7 用户参与与协商 → S8 物质生活与环境 → S9 可靠性扩量 → S10 少量角色共享生活（W8 另批）。

## 当前允许

- 经用户确认后执行线上 `atori` 存量噪音记忆/重复待办一次性清理（`remediateDuplicateOpenLoopsAndNoiseMemory` 已过隔离副本 dry-run 与幂等验证）；
- 经用户另行确认后开展 `atori` 多场景剧本扩充与完整 `pnpm wash` / `pnpm train` RSI 训练及无损套卡同步；
- 继续 S5 隔离开发和合成验收，真实数据、付费模型、用户展示及外发各自另过门禁；
- 持续观测长会话表现、`chat-archive.sqlite` 热冷归档与大世界区域探索体验。

## 当前禁止

- 以计划更新代替 QA/发布批准，向正式世界写入 S5 物品、执行迁移、用聊天或旧记忆补造库存和经历；
- 解除 `bilibili_write`（B站公开发动态/评论）与 `qq_group_observer`（QQ 群聊主动发言）默认锁定开关；
- 触碰、删改或向历史 `.ema_dev/runtime/` 写入数据，或将变更写入市场版 `app/data/ema/`；
- 擅自启用被保护禁用态的历史角色；
- 未经独立审批启用 W4B 真实购买、第二渠道主动外发（S7）及 W8 多角色偶遇（S10 / 大世界 Phase 4）。

<!-- s5-dev-r3 -->
## 2026-12-16 续报 · S5 dev-r3（优先于上方 132 项初查）

隔离 build、typecheck 退出 0；S5 174 + 74 = 248 项通过，全量 678 通过、6 跳过。真实 Chrome + 合成路由 6/6（非端到端）。第四轮独立预算复核通过，仍无发布 GO。 灯光、阅读进度、明确续读及双虚拟日模拟已落地。自主文本沿用原预算系统；生产会话无法证明单次和 token 上界，已在调用前拒绝。全入口预算统一、36 项联合验收、G2 与生产恢复演练未完成，未发布。详见[执行台账续报](./S5_EXECUTION_PLAN.md#s5-dev-r3)。
<!-- s5-converged-r4 -->
## 2026-12-16 续报 · S5 收敛 G1 工程收口完成（独立 QA GO）

- **主计划与台账收敛：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` 升级至 v2.8（对齐 `产品核心理念.md`），拆分 G1 隔离工程收口与 G2/生产灰度门禁；将 L2 呈献菜单上限调整为 `MAX_L2_MENU_OPTIONS = 16`（解决与 S5-H 9 件居家物品冲突的 4–8 假红灯），移除开发期人工 SHA-256 锁及本地缺失 `openspec`/`docs:build` 阻塞项。详见 [执行台账 §12](./S5_EXECUTION_PLAN.md#s5-converged-r4)。
- **代码收口：**
  - `ema_runtime` 闭合统一预算 3 项（跨角色/系统级图像归账、`KNOWN_IMAGE_MODEL_PRICING` 最高单价预留与 `settleImage` 真实结算、D0/D1/BlindReader 梦境全路线预检及 `completeInFork` 防重扣）。
  - `ema_life_world` 落地 `selectBoundedL2Choices`（`MAX_L2_MENU_OPTIONS = 16`）与完整隔离端到端连续性测试（`chat provenance -> L2 invite -> accept -> scheduled steps -> E-01 dark pause -> E-02 lamp & resume -> outbound claim guard -> cross-day recall`）。
- **独立核验（全部退出码 0）：**
  - `pnpm build`、`pnpm typecheck`（8/8 包）、`pnpm test`（全工作区 **701 通过、6 跳过**，S5 用例 0 跳过/0 失败）；
  - `scripts/s5-v2-runner.mjs --g1-he` + `scripts/s5-v2-verify.mjs`：52/52 H/E 分支全部 `PASS`（`outsideMenuBounds=0`、`minMenu=14`、`maxMenu=16`、`chains=1`、`acceptanceClaim=true`）；
  - `scripts/s5-browser-ui.mjs`：真实 Chrome 6/6 通过；
  - `ema_ops` 隔离迁移 dry-run×2 / apply×1 / 幂等复跑×2 / 3 次重启 / `VACUUM INTO` 空目录还原全 PASS；`.ema_dev/runtime` 与线上 `app/data/ema-beta/` 只读完整、零污染；
  - `ema_qa` 独立审查裁决：**GO（仅限 S5 G1 隔离工程收口；P0=0, P1=0, P2=3）**；G2 真实模型采样、宿主单次 token 硬界与正式上线仍保持另批门禁。
<!-- s55-batch1 -->
## 2026-12-16 续报 · S5.5 Batch 1 完成并发布 `@local/ema-beta` `v0.8.1`（独立 QA GO）

- **计划与台账**：`EMA_PRODUCT_DEVELOPMENT_PLAN.md` 升级至 v2.9，前置 S5.5（Batch 1/2）至 S6/S7 之前；新建 [S5.5 执行台账](./S5_5_EXECUTION_PLAN.md)。
- **Batch 1 交付**：
  - 内核（`packages/ema/src/kernel/s5-abundance.ts`、`world-kernel.ts`、`s5-household.ts`、`s5-reading.ts`、`s5-claims.ts`）：新增 `corner-market`、`town-park` 并连通/复用 `midnight-bakery`、`meadow-greenhouse`、海边咖啡馆；新增 4 个家庭容器（冰箱/书架/花瓶/玄关架）与书店 3 本独立可读新书；落地 `source_stock_ledger`、`world_source_offerings`、跨夜营业时段与双进程原子 `acquire:` 获取、`use:eat`/`use:drink` 份数消耗至 `consumed` 释放槽位、`use:arrange_flower` 插花及多本书独立阅读进度与出站校验。
  - 运行时与 UI（`autonomous-life.ts`、`world-dispatch.ts`、`routes/kernel-world.ts`、`ui/src/{types,item-view,world-stage}.ts`）：`selectBoundedL2Choices`（`<= 16`）优先融入新原语；`world-scene` 兜底新地点模板；`itemView` 轻量展示 `placeSources` 与新动作标签。
- **独立 QA（`ema_qa`）**：**GO（P0=0, P1=0, P2=2）**；`packages/ema` 496 passed / 6 skipped、`packages/use-ema` 193/193、H/E 52/52 PASS、Chrome 6/6 PASS。
<!-- s55-batch2 -->
## 2026-12-16 续报 · S5.5 Batch 2 与街角市集修复完成（`@local/ema-beta` `v0.8.2`，独立 QA GO）

- **Batch 2 内核与运行时**：落地延迟天气/热饮温度计算（`evaluateWorldWeather`、`evaluateBeverageTemperature`）、`actor_worn` 穿戴/雨具（`container:study:wardrobe` + 风衣/开衫/雨伞 + 雨天/冷风出门感知）、3 个厨房配方（`hot-tea`/`pan-seared-salmon`/`warm-milk`）、`s5-claims.ts` 声明校验、`autonomous-life.ts` `MAX_L2_MENU_OPTIONS=16` 选单适配与合法 `craft` 承诺准入。
- **街角市集加载修复**：`routes/kernel-world.ts` 清洗借用模板的 `obj:bread-oven`/`pastry-counter` 等脏控件；`world-stage.ts` 修复 `selectMap()` / `renderTabs()` 在动态列表未就绪时的切换与跨角色缓存（`app.js?v=41`）。
- **独立 QA（`ema_qa`）**：**GO（P0=0, P1=0, P2=2）**；`packages/ema` 501 passed / 6 skipped、`packages/use-ema` 197/197、H/E 52/52 PASS、Chrome 6/6 PASS。
