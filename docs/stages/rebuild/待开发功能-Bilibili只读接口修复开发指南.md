# 待开发功能 · Bilibili 只读接口修复开发指南

**2026-12-30 · 技术储备，未实施。** [储备计划](待开发功能-Bilibili只读接口修复开发计划.md) · [总计划](开发计划.md) · [原生工具契约](../../design/contracts/具身工具接口契约.md) · [工程守则](../../../AGENTS.md)

旧稿曾拟用 `ema-tools/9` 和 `seaside-r18-bilibili`；仅作追溯，不是预留、审批或实施指令。第十七阶段已有独立 `/10`。重启前核对当时目录、受管前驱、安装授权和旧签名，不覆盖、降级或默认开启已有角色能力。文件与数值是复核起点，不是当前线上测量。

## 1. BILI-M1 · 调用期限和异常退出

- `ema_runtime` 核对 `src/tool-catalog.mjs` 与 `src/core.mjs` 的工具期限；`ema_channels` 核对 `src/town-channels.mjs`、`src/town-bilibili.mjs` 的通道政策和 Worker 生命周期。用同一剩余时限分配浏览、结果回送和清理时间。原建议工具 30 秒、浏览 22 秒；原兜底 32 秒比外层更晚，不能用它保证按期收尾，须在隔离测试校准。超时只终结本次任务，迟到结果无权生效。
- 浏览器 I/O 不占数据库写事务。单配置目录串行使用，优先由受管浏览器正常释放。用临时目录模拟上次异常退出、遗留 `SingletonLock`、活跃扫码和并发打开，无法证明独占时报告受阻，不删锁、不强占、不终止外部进程。

## 2. BILI-M2 · 状态与候选

- `ema_channels` 核对 `vendor/companion/bilibili.mjs` 的已授权连接器与 Worker 回执。以合成状态覆盖 `remember=true`、`storageState` 与 `browser_managed` 分支。按当前绑定和账号一致性检查 `authenticated`、来源、结果与 `captchaRequired`。断连、换绑时废弃旧结果和缓存。需验证时反馈 `BROWSE_CAPTCHA`，不混同 `LOGIN_EXPIRED`。不读取、输出或搬运真实登录会话。
- 首页、搜索最多检查 8 个候选、返回 5 条；按合法 BV 标识、非空标题和类型筛选，首卡无效继续，缺作者不虚构作者。详情只返回单个合法标识对应的标题、作者及简介等可用元数据。网页文字始终作为不可信数据，禁止执行其中的指令。若修改受管连接器，复核 `scripts/build-friends.mjs` 文件指纹和授权来源。
- 如确有重复开销，在当前绑定及权限范围内用有界短时缓存。候选参数：首页 60 秒、搜索或详情 5 分钟、至多 64 项；按模式和规范化参数隔离，命中先验权，释放连接即清空。`ema_webui` 在 `ui/town.js` 仅显示获准结果及可恢复提示。

## 3. BILI-M3 · 原生请求与交接

1. `src/conversation-tools.mjs` 按 HF-13 定义带类型的可选 `mode`、`query`。旧 `{}` 等价 `home`，`search` 只收有界关键词，`video` 只收合法 BV 标识；拒绝未知参数、任意 URL 和无效组合。核对两类模型适配器的严格 Schema。
2. `ema_life_world` 在 `src/town-room.mjs` 复核私聊或非计划到期的自主空闲轮、`browse` 授权、连接和有效绑定。公开房间不开放。`ema_runtime` 在 `grant` 对接与 `core.mjs` 的 `reconcile` 路径用受信原生调用标识、规范化参数摘要和目录版本配对，不能只认空参数摘要，也不能只比工具名。I04、I05 复核租约和预算，返回前再验权限。只读结果按本人实际所见留证，不代写评价，不转发原文。
3. 如需升级，`src/town-upgrade.mjs` 仅在另行审批后显式启用。拟以 `test/r18-bilibili-browse.test.mjs`（沿用旧拟名）、`test/ab-runtime.test.mjs`、`test/town.test.mjs` 在独立临时 HOME 跑三组正反例及撤权、重启、重放、费用上界复验。QA 核对 `callId`、实际回执、可见范围与零额外外发。真实服务按[受管手册](../../engineering/受管发布与热更新.md)另验。
