# EMA 项目状态

- **更新时间：** 2026-12-14
- **项目主管：** `ema_leader`
- **当前分支：** `penguin_ema`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3（仓库根目录；2026-12-10 生效）
- **当前阶段：** **单一真实心智（Single Grounded Mind）联合重构 Phase 1–3 已全面完成并发布 `@local/ema-beta` `v0.7.8`**。
- **当前裁决：** Phase 1、Phase 2、Phase 3 均已获独立 `ema_qa` **GO（P0=0, P1=0）**，全仓 `packages/ema`（309 passed）与 `@local/ema-beta`（84 passed）通过；详细台账与验收记录见 [`SINGLE_MIND_EXECUTION_PLAN.md`](./SINGLE_MIND_EXECUTION_PLAN.md)。

> 本页是执行摘要，不覆盖 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3 中的范围、门禁和完成定义。当前阶段台账：[`SINGLE_MIND_EXECUTION_PLAN.md`](./SINGLE_MIND_EXECUTION_PLAN.md)。

## 当前允许

- 按 [`SINGLE_MIND_EXECUTION_PLAN.md`](./SINGLE_MIND_EXECUTION_PLAN.md) 分阶段实施 **Phase 1 → Phase 2 → Phase 3**（每阶段须经 `ema_qa` 独立复验 GO 后推进下一阶段）；
- 保持历史 `.ema_dev/runtime/` 与市场版 `app/data/ema/` 完全隔离；
- 对线上 `atori` 存量噪音数据的清理须先经 `ema_ops` 隔离副本 dry-run 验证。

## 当前禁止

- 解除 `bilibili_write` 与 `qq_group_observer` 默认锁定开关；
- 触碰、删改或向历史 `.ema_dev/runtime/` 写入数据；
- 跳过阶段文档回看与独立 QA 门禁直接跨阶段叠加修改。
