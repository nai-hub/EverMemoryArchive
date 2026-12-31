# EMA 文档总索引

**2026-12-31 · 潮见岛三维沙盒专项**　[开发计划](stages/rebuild/潮见岛-三维沙盒开发计划.md) · [实施与验收](stages/rebuild/潮见岛-三维沙盒开发指南.md)。从海港 0.6.20 独立开发，保留原工坊、二维海港与既有世界。

本目录按设计、阶段开发和工程操作组织文档。Agent 从[工作守则](../AGENTS.md)按任务选择工程规范。

- **唯一产品与架构基准**：[设计哲学与架构原则（L0）](design/设计哲学与架构原则.md)

**海港漫游 · 0.6.20 本机候选**　[启动与操作](../README.md) · [画面和观察模式](stages/rebuild/19-官方像素世界可视化插件开发指南.md#harbor-result) · [路线、存档和 AI 授权](stages/rebuild/20-玩家具身化与生活玩法开发指南.md#harbor-result) · [包与数据保护记录](stages/rebuild/08-数据保护与切换.md#harbor-result)

## 1. 设计文档（`docs/design/`）

- [设计体系总入口](design/README.md) · [文档体系的成套性原则](design/文档体系的成套性原则.md)
- `design/architecture/`：系统总体技术架构与 14 个专题模块设计（L1）
- `design/contracts/`：具身工具接口、世界事件与回执、数据与权限、模块交互协议（L2）
- `design/verification/`：架构符合性、角色自主行为、可靠性与世界因果验收规范（L2）
- `design/references/`：[烹饪合成系统开发使用说明](design/references/EMA烹饪合成系统开发使用说明.md) 与结构化食谱参考数据

- [可视化插件公开只读契约与离线重放](modding/scene-view-v1.md)

## 2. 阶段开发文档（`docs/stages/`）

- [项目状态与发布记录](stages/STATUS.md) · [总开发计划（01–20 阶段总览）](stages/rebuild/开发计划.md) · [文档维护规范](stages/GOVERNANCE.md)
- 第十七阶段 · 角色真人感与自主生活：[计划](stages/rebuild/17-角色真人感与自主生活开发计划.md) · [指南](stages/rebuild/17-角色真人感与自主生活开发指南.md)
- 第十八阶段 · 开放接口与开源 Mod 生态：[计划](stages/rebuild/18-开放接口与开源Mod生态开发计划.md) · [指南](stages/rebuild/18-开放接口与开源Mod生态开发指南.md) · [多包组合、空间字段、官方选型与高清样板](stages/rebuild/18-开放接口与开源Mod生态开发指南.md#renderer-contract) · [UI 设计指南（原样板）](stages/rebuild/18-大地图与聊天抽屉UI设计指南.md)
- 第十九阶段 · 官方像素世界可视化插件：[计划](stages/rebuild/19-官方像素世界可视化插件开发计划.md) · [指南](stages/rebuild/19-官方像素世界可视化插件开发指南.md)
- 第二十阶段 · 玩家具身化与生活玩法（当面交谈、双向交接与精确空间样例）：[计划](stages/rebuild/20-玩家具身化与生活玩法开发计划.md) · [指南](stages/rebuild/20-玩家具身化与生活玩法开发指南.md)
- 待开发功能 · Bilibili 只读接口修复：[计划](stages/rebuild/待开发功能-Bilibili只读接口修复开发计划.md) · [指南](stages/rebuild/待开发功能-Bilibili只读接口修复开发指南.md)
- [团队协作契约（EMA_CODEX_TEAM）](stages/coordination/EMA_CODEX_TEAM.md) · [文档登记表](stages/document-registry.json)
- `stages/rebuild/`：各阶段开发计划、开发指南、审计记录、数据保护与切换台账（`08`）、额外优化记录与问题修补记录

## 3. 工程规范（`docs/engineering/`）

- [开发与验收规范](engineering/开发与验收规范.md) · [多智能体协作规范](engineering/多智能体协作规范.md)
- [实库安全与数据保护](engineering/实库安全与数据保护.md) · [受管发布与热更新](engineering/受管发布与热更新.md) · [事故防复发规范](engineering/事故防复发规范.md)
