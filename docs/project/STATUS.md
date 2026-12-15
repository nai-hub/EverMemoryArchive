# EMA 项目状态

- **更新时间：** 2026-12-15
- **项目主管：** `ema_leader`
- **当前分支：** `penguin_ema`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.4（仓库根目录；2026-12-15 生效）
- **当前阶段：** **S0–S4、大世界 5 区拓展库（Phase 1–3）与「单一真实心智」Phase 1–3 均已完成并发布 `@local/ema-beta` `v0.7.10`**；下一步进入 **近期运维/角色卡深训（存量净化 + Atori RSI 训练）** 与 **S5（W3 真实可转移 Item）** 立项准备。
- **当前裁决：** 各阶段独立 `ema_qa` 均已 **GO（P0=0, P1=0）**；`@prism-shadow/EverMemoryArchive` 35 文件 / 309 用例通过，`@local/ema-beta` 15 文件 / 85 用例通过，`pnpm docs:governance`（88 篇）通过；运行服务 `localhost:7364` 已热加载 `v0.7.10` 并恢复 `ema_beta_atori` 正常响应。

> 本页是执行摘要，不覆盖 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.4 中的范围、门禁和完成定义。近期执行台账：[`SINGLE_MIND_EXECUTION_PLAN.md`](./SINGLE_MIND_EXECUTION_PLAN.md)。

## 当前允许

- 经用户确认后执行线上 `atori` 存量噪音记忆/重复待办一次性清理（`remediateDuplicateOpenLoopsAndNoiseMemory` 已过隔离副本 dry-run 与幂等验证）；
- 开展 `atori` 多场景剧本扩充与完整 `pnpm wash` / `pnpm train` RSI 训练及无损套卡同步；
- 启动 **S5（W3 真实 Item/Placement/Container）** 契约设计并新建独立执行台账；
- 持续观测长会话表现、`chat-archive.sqlite` 热冷归档与大世界区域探索体验。

## 当前禁止

- 解除 `bilibili_write`（B站公开发动态/评论）与 `qq_group_observer`（QQ 群聊主动发言）默认锁定开关；
- 触碰、删改或向历史 `.ema_dev/runtime/` 写入数据，或将变更写入市场版 `app/data/ema/`；
- 擅自启用被保护禁用态的历史角色；
- 未经独立审批启用 W4B 真实购买、第二渠道主动外发（S7）及 W8 多角色偶遇（S10 / 大世界 Phase 4）。
