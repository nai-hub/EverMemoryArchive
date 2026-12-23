# 第十七阶段 · Bilibili 渠道接口修复与开源 Mod 开发者生态开发计划（发包前收官）

**文档状态：规划待审（发包前收官阶段 · 依赖第十六阶段 `WorldPack v1` · 2026-12-23 · 对应 [L0 设计哲学与架构原则 v1.3](../../design/设计哲学与架构原则.md)（P01–P10、I01–I11）、[具身工具接口契约](../../design/contracts/具身工具接口契约.md)、[第十六阶段开发计划](16-异世界沙盒引擎与自由创世开发计划.md) 与 [开发守则](../../../AGENTS.md)）**

[返回总开发计划](开发计划.md) · [第十七阶段开发指南](17-Bilibili接口修复与开源Mod生态开发指南.md) · [第十六阶段开发计划](16-异世界沙盒引擎与自由创世开发计划.md) · [状态与发布记录](../STATUS.md)

---

## 1. 背景与定位（修通 Bilibili 现有接口 + 开源 Mod 生态收官）

经产品负责人确认，发包前不再额外引入通用“外部世界电脑/RSS/全网信息流”新接口，而是聚焦把两件事彻底打通并达到开源发包水准：

1. **彻底修复目前角色无法稳定使用 Bilibili 接口的问题（`17-M1`）**：
   结合现有 `src/town-bilibili.mjs`、`src/town-channels.mjs`、`src/town-room.mjs`、`src/tool-catalog.mjs`、`src/core.mjs` 与 `vendor/companion/bilibili.mjs` 排查，当前虽有 `browseFeed` 工具，但存在 4 类导致角色“几乎用不了”的真实缺陷：
   - **超时链条打架导致必现 `FORBIDDEN`**：`src/tool-catalog.mjs:52` 给 `browseFeed` 设的 `timeoutMs` 为 `10000ms`（`core.mjs` `withinToolDeadline` 据此校验），而 `src/town-bilibili.mjs:214` 冷启动 Playwright Chromium + 加载 B 站首页传入了 `15000ms`（Worker 28s / 通道 30s）；一旦真实浏览器冷启动耗时超过 10 秒，结果刚抓回就被 `core.mjs` 误杀为 `FORBIDDEN`；
   - **持久 Profile 死锁与跨线程登录态不同步**：超时强杀 `Worker` 易在 `dir/profile` 残留 Chromium `SingletonLock` 锁死后续全部浏览；同时 `browseBilibiliFeedViaBrowser` 只回灌 `bilibili-cookies.json` 的 `SESSDATA` 而未兜底 `storageStatePath`，且 Worker 刷新后的认证态未同步回主线程 `s.world`；
   - **单条盲抽极易被推广/无作者卡片触发 `NOT_AVAILABLE`**：`src/town-bilibili.mjs:214` 写死 `maxItems: 1` 且严格要求 `item.author?.trim()` 与 12 位 `BV` 号，一旦首页第 1 张卡片是新版布局缺作者或广告/番剧，直接报错并把通道标 `s.issue = 'BROWSE'`；
   - **场景被 `!c.sessionId` 封死且能力过窄**：`src/town-room.mjs:699` 仅在无主空闲唤醒（且非 `plan-due`）才开放 `browseFeed`，主人私聊提及 B 站时角色根本拿不到工具；且当前仅支持盲看 1 条首页标题，既不支持多条/关键词搜索，也未接入 `vendor/companion/bilibili.mjs` 已有缓存的 `inspectVideo`（查看单个 `BV` 视频简介与元数据）。
2. **建立标准化的开源 Mod 三层规范与开发者工具链（`17-M2`、`17-M3`）**：
   让开源社区开发者与 Mod 创作者能安全、低门槛地扩展世界包、内容、规则、角色卡与适配器，同时守住 EMA 的防调用风暴（`gate.mjs`）、单写者事务（`writer.lock`）、G04 表属主与隐私隔离（P03/P08）红线。

---

## 2. 总体架构与安全边界

### 2.1 Bilibili 渠道安全与可用性红线（`17-M1`）
- **严格只读与反注入（P03/P07）**：仅读取已绑定账号的首页推荐、关键词搜索结果与单个视频只读元数据/简介；**严禁自动评论、投稿、点赞、关注或发 B 站私信**；所有网页文本均标记 `untrusted: true`，防 Prompt 注入。
- **单次事务外执行 + 缓存去重**：浏览器 I/O 严格在 SQLite 写事务外执行，复用现有 `town_channel_reads` 与短时 TTL 内存/本地元数据缓存，避免连续高频唤醒重复起 Chromium。

### 2.2 三层开源 Mod 标准体系（`EmaMod v1`，`17-M2`、`17-M3`）

| 层级 | 面向创作者 | 扩展能力范围 | 安全与架构边界（L0 硬约束） |
|---|---|---|---|
| **L1 · 静态内容与视觉包** | 普通玩家、世界观作者、美术/写手 | ① `WorldPack v1` 世界包；<br>② 增量扩展包（向既有世界追加物品/配方/书籍/生态刷新条目）；<br>③ 角色灵魂卡包（原生 `persona.toml` + **兼容导入 Character Card V2/V3 JSON/PNG 元数据**）；<br>④ 主题皮肤与 2D 像素地图/物件图标资源包。 | **零可执行代码**：沿用 `cards.mjs` 静态安全扫描模式，校验无符号链接、无 `..` 路径、大小受限、无工具协议注入。 |
| **L2 · 声明式规则 Hook（Safe Rule DSL）** | 进阶 Mod 创作者 | 在 `onUse` / `onEnterPlace` / `onEnvTick` / `onCraft` 节点声明纯 JSON 条件-效果规则（如“进入未通电低温舱加速疲劳”“使用魔法水晶恢复自定义能量槽位 `world_custom_meters`”）。 | **沙盒化确定性求值**：无 `eval`、无 `fs`、无网络请求、无直接 SQL、**禁止绕过 `gate.mjs` 触发模型调用**；仅通过白名单确定性原语写内核状态。 |
| **L3 · 宿主外设与协议插件** | 社区工程师、全栈开发者 | 接入新的 IM 消息渠道（参照 `town-qq`/`town-bilibili`）、外部内容源适配器、或自定义前端交互面板/2D 渲染视图。 | 必须通过 Penguin 插件契约与 EMA **`I01–I11`** 接口通信，不得绕过 `writer.lock` 直写 `town.sqlite` 或读取 `.vault.toml`。 |

---

## 3. 阶段里程碑规划（3 个独立发版版本：`17-M1` → `17-M2` → `17-M3`）

| 里程碑 | 主题 | 核心交付内容 | 依赖与兼容性 |
|---|---|---|---|
| **`17-M1`** | **Bilibili 渠道接口可用性全面修复与交互闭环** | ① **修复超时链条与防死锁**：对齐 `tool-catalog.mjs`（`browseFeed` `timeoutMs` 提至合理上限如 `30000ms`）与 `town-bilibili.mjs` / `town-channels.mjs` 期限；在启动 Worker 浏览前安全清理私有 `profile` 目录内遗留的 `SingletonLock`/`SingletonSocket`/`SingletonCookie`，防止单次超时永久锁死 Profile；<br>② **修复登录态跨 Worker 同步与首屏筛选容错**：`browseBilibiliFeedViaBrowser` 补充 `storageStatePath` 回灌、`inPageNav` 登录态确认与新版首页卡片选择器兼容；`town-bilibili.mjs` 改为抓取 `maxItems: 8` 过滤无效/缺作者项后返回多条摘要，不再因第 1 张广告/异形卡整轮报错，并将 Worker 侧最新鉴权状态准确同步回主线程；<br>③ **打通私聊可用性与实用只读参数（`ema-tools/9`）**：允许角色在**私聊对话**（主人提到或主动想分享时）及空闲唤醒中使用已授权的 Bilibili 只读浏览能力（保持未连接/关闭 `browse` 时绝对不可见）；`browseFeed` 支持可选 `{ mode?: 'home' | 'search' | 'video', query?: string }`（首页 3–5 条摘要、关键词搜索、按 `BV` 号通过 `inspectVideo` 查详情与缓存），并配套 `seaside-r17-bilibili` 显式升级审批（保持老版本工具目录向后兼容）。 | 依赖 `0.6.9`（可独立先修，亦可接续第十六阶段）；保留 `test/town.test.mjs` 与 `test/ab-runtime.test.mjs` 原有安全边界 |
| **`17-M2`** | **开源 Mod 三层标准 `EmaMod v1` 与 CCv2/CCv3 角色卡导入** | ① 新增 `src/mod-loader.mjs`：从 `<root>/mods/` 与工作台导入目录安全发现并校验 `EmaMod v1`（`mod.json` 清单 + 依赖声明 + L1 内容包 + L2 规则 DSL）；<br>② 实现 **L2 Safe Rule DSL 求值器**（`src/mod-rules.mjs`）与 `world_custom_meters` 表：支持声明式条件（时间/天气/当前地点标签/持有物/数值阈值）与确定性效果（增减自定义仪表、改写物体属性、发出可感知 `reasonHint`）；<br>③ 实现 **Character Card V2/V3（JSON / PNG `ccv3`/`chara` chunk）只读导入转换器**，让开源社区庞大的存量角色卡生态一键转为 EMA 合法角色卡（只导入人设基线与可选世界观摘要，不自动伪造历史经历）；<br>④ 规范化 L3 插件扩展注册表（渠道适配器、外设扩展与 UI 主题扩展）。 | 依赖第十六阶段 `WorldPack v1`；L1/L2 Mod 热启停零损现有存档 |
| **`17-M3`** | **`ema-mod` CLI 工具链、开源文档体系与发包前总验收** | ① 提供 **`ema-mod` 开发者 CLI**（`scripts/ema-mod.mjs`）：`init`（生成 WorldPack / Mod 骨架）、`check`（静态 Schema、拓扑连通、协议注入与 P01–P10 合规性全自动检查）、`pack`（生成校验签名 `.emamod.zip` / `.emaworld`）；<br>② 编写发包级开源文档：`README.md`（产品介绍、架构亮点、快速启动与本地部署）、`docs/modding/`（`WorldPack v1` 规范、`EmaMod v1` 规范、L2 Rule DSL 手册、L3 适配器接口与 2 个完整开源示例 Mod 模板）；<br>③ **发包前终极门禁验收**：全量空白新库冷启动 + `0.6.9` 实库无损迁移 + 多 Preset + 第三方示例 Mod 混装压力测试 + 全量离线/双视口/SDK/QA 安全审计（零密钥残留、零越权、零内存/进程泄漏）。 | 依赖 `17-M1` + `17-M2`；满足后即达到对外开源与正式发包标准 |

---

## 4. 全阶段验收准则（`R17-01 ~ R17-12`）

| 编号 | 所属版本 | 验收标准（对应 L0 P10） |
|---|---|---|
| **`R17-01`** | `17-M1` | **超时对齐与 Profile 防死锁**：模拟冷启动耗时 `12–18s` 的 Bilibili 浏览请求能够完整返回并被 `core.mjs` 合法接纳（不误判 `FORBIDDEN`）；模拟 Worker 中途超时强杀后，下次 `browse` 可自动清理残留 `SingletonLock` 恢复正常使用。 |
| **`R17-02`** | `17-M1` | **登录态一致性与首页容错**：`remember=true` 重启恢复后、以及仅有 `storageState` / `browser_managed` 凭据时，主线程与 Worker 对登录态判定一致；首页首条出现广告/无作者卡片时自动跳过并从后续 `maxItems: 8` 候选正常提取，不误报 `BROWSE` 故障。 |
| **`R17-03`** | `17-M1` | **私聊可用性、搜索/视频详情与严格防注入（P03/P07）**：已开启 `browse` 且已连接 Bilibili 的角色在**私聊**和**空闲唤醒**中均可调用 `browseFeed`（`home` / `search` / `video`），返回带 `untrusted: true` 边界的结构化元数据并写入真实 `experiences`；未授权/断连/公开房间外发隔离严格拒止。 |
| **`R17-04`** | `17-M2` | **L1 Mod 安全加载与冲突隔离**：恶意构造的 L1 Mod（含符号链接、`../` 路径穿越、超限资产、重复冲突 `defId` 未声明覆盖策略）被 `mod-loader` 拒绝并给出清晰诊断，不影响已有世界运行。 |
| **`R17-05`** | `17-M2` | **L2 Rule DSL 确定性求值与防旁路**：在魔幻/辐射示例 Mod 中，L2 规则按确定性条件正确更新 `world_custom_meters` 并向角色返回局部可见提示；DSL 严格无法访问 `globalThis`/`process`/`fetch`/DB 连接，且在 0 次额外模型调用下执行。 |
| **`R17-06`** | `17-M2` | **Character Card V2/V3 便携导入**：标准 `ccv3` PNG/JSON 角色卡可无损提取名称、性格摘要、开场语风格与可选内建 `character_book`（转为世界常识草案），绝不把卡内静态示例对话伪造为角色真实已发生的记忆。 |
| **`R17-07`** | `17-M2` | **Mod 启用/禁用不毁档**：对已运行的世界启用再禁用 L1/L2 扩展 Mod 时，基础核心表保持完整，`integrity_check = ok`、`foreign_key_check = []`，原有角色和基础实体零丢失。 |
| **`R17-08`** | `17-M3` | **`ema-mod` CLI 全流程验证**：`ema-mod init` 生成的两个示例模板无需手工修补即可通过 `ema-mod check` 与 `ema-mod pack`，并在真实 `openTown` 隔离实例中成功加载运行。 |
| **`R17-09`** | `17-M3` | **开源文档与可复制性验证**：按照新 `README.md` 与 `docs/modding/` 文档在全新干净 `HOME` 下执行构建、测试与示例 Mod 安装，命令 100% 准确无断链，通过 `pnpm docs:governance`。 |
| **`R17-10`** | 全阶段 | **安全与防风暴复验**：`ema_qa` 审查确认 Bilibili Worker 隔离、Mod 加载器与 Rule DSL 不存在 RCE、XSS、私聊跨界泄露与模型调用旁路，`gate_attempt` 门禁 100% 完好。 |
| **`R17-11`** | 全阶段 | **发包清洁度审计**：仓库全量扫描无个人私钥、Token、硬编码本地用户名路径、遗留测试密钥或现网数据库副本混入包内。 |
| **`R17-12`** | 全阶段 | **全量门禁与上线闭环**：`pnpm build`、`pnpm test`、`pnpm test:sdk`、`pnpm build:friends`、`pnpm test:town:browser`、`node scripts/rehearse-friends.mjs`、`pnpm docs:governance` 与本机受管上线核验全部通过。 |
