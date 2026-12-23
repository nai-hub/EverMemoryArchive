# EMA 正式版 · 文档入口

**当前在线版本 0.6.9 · `0.6.9`「问题修补」热修补（Gemini 4 Hydrogen 工具 Schema 出站兼容、`gate_attempt.diag_code` 只读旁路诊断与工坊展示、Bilibili 扫码收敛与 `uid` 回填修复）完成受管热更新上线。** 现网插件构建为 `dist/ema-friends-v13Kly`（`2026.12.23.2` / `lib-v069`，SHA-256 `fb68497b8e4965d54fcbdcc034fa3ce93c87f67f81d91e53dba27a31bc1beae7`），宿主 `.build/status.json` 热编译就绪（`ok: true`, `revision: "426310124078"`），备份 `235f5edc-a94c-4b4c-aeef-501a89a535a9.ema`（SHA `7f0f6735...`）经 `archive verify` 为 `verified`；实库 `gate_attempt` 已前向幂等新增 `diag_code` 列（24 列），`town_revision=567`、`world_clock.tick` `1798017606→1798017685`、3 位原角色（`atori`、`sakana`、`aoi_rei`）`ema-tools/8`（`pv/rg=8/8`、`toolCatalogDigest` 逐字节不变）及全量记忆/实体零丢失，`integrity_check=ok`、`foreign_key_check=[]`；全量回归 **987/987**、`pnpm test:sdk`、`1366px`/`390px` 双视口、`rehearse-friends`、`ema_qa` 独立只读审查（`PASS`，`P0=0, P1=0, P2=0`）全部通过。此前 0.6.8 基线：第十五阶段全量（`15-M1` + `15-M2` + `15-M3`，含 `seaside-r15-perception` `ema-tools/8`、睡眠语义归并再平衡与关联织网、跨轮多跳/90s 短续接/背包单格单件不堆叠与世界保堆叠归并）完成受管热更新上线。** 现网插件构建为 `dist/ema-friends-iSdlFn`（`2026.12.23.1` / `lib-v068`，SHA-256 `f63e458e180edfe01fc58f5d7d2134fd8a7480c3d7e38fad95ca966c4857cb92`），宿主 `.build/status.json` 热编译就绪（`ok: true`, `revision: "938ae4e2729e"`），实库已完成 `seaside-r15-perception` 审批升级（`town_revision=531`, `world_clock.tick=1797986037`），3 位原角色（`atori`、`sakana`、`aoi_rei`）平滑升至 `ema-tools/8`（`pv/rg=8/8`）且记忆/实体/意愿零丢失，`intent_continuations` 与 `plan_route_legs`（`1..8`）前向迁移无损；全量回归 **977/977**、`pnpm test:sdk`、`1366px`/`390px` 双视口、`rehearse-friends`、`ema_qa` Round 2（`PASS`）与 `ema_ops` 实库及 HTTP `/town/state`（`200`）核验全通过。此前 0.6.7 基线：跨阶段额外优化 `EO-05`（灯塔广场「小镇公告栏」与常亮「灯塔长明灯」）与 `EO-06`（世界管理安全移除错建物品）构建为 `dist/ema-friends-AXyzGj`（`2026.12.22.2` / `lib-v067`，SHA-256 `d2e6be82ce14161810d99923bd6f4cf4673e8418b36d016b65fbf1b1948032a6`），宿主 `.build/status.json` 热编译就绪（`ok: true`, `revision: "27dece6b6e56"`）；全量回归 **942/942**、`pnpm test:sdk`、`1366px`/`390px` 双视口、`rehearse-friends`、`ema_qa` 独立审查（`PASS`）与 `ema_ops` 实库核验通过。此前 0.6.6 基线： 现网插件构建为 `dist/ema-friends-tRRaiO`（`2026.12.22.1` / `lib-v066`，受管安装 SHA-256 `0cf32337a277ea6b6dcf3ad1b70969eeb24fe62e8f7f07e3cfad300cab9e7068`），宿主热编译就绪（`.build/status.json` `ok: true`, `revision: "e55c320300f7"`）；实库已入账 `seaside-r14-memory-dedupe` 审批升级（`town_revision=444`, `world_clock.tick=1797877236`），`persona_cognitions` 零物理删除收敛（`147` 总数不变，`active 144→138`, `superseded 0→6`，`atori` `self_alias` 仅留 `"莉莉"`），`cognition_history` 折叠 299 条重放/双写（`3763→3464`、`cognition_memory_meta=3464`、`cognition_fts=3484`、摘要 0 断链、关联 0 孤儿边 0 自环），3 位原角色 `ema-tools/7`（`pv/rg=7/7`）零丢失；全量回归 **931/931**、`pnpm test:sdk`、Playwright `1366px`/`390px` 双视口、`node scripts/rehearse-friends.mjs`（`0.6.5 → 0.6.6`）、`pnpm docs:governance`（71 份）与独立只读 QA Round 2（`PASS`，P0=0/P1=0/P2=0）全部通过。

**此前 0.5.10 · 0.5.9「M1–M3 质量复审与修复」修订版。** [交流与历史隔离](rebuild/10-M1-可信交流.md) · [切换核验](rebuild/08-数据保护与切换.md)。原库两条双全角竖线反例均已识别，原记录不删除。补给和建设可在同页签刷新后核对原回执。真实模型体验由产品负责人在线测试。

**此前 0.5.8 已在本机原世界全面启用 M2、M3。** [M2 生活与意愿](rebuild/10-M2-生活与意愿.md) · [M3 场景与工坊](rebuild/10-M3-场景与工坊.md)。身体规则、四组对照、意愿范围、持续观察、设施建设与回执恢复。原三位角色已使用身体规则 2、工具目录 3（含 focus）；两条独处意愿保留原范围，一键补给仍可用。

唯一产品与架构基准：[EMA 正式版设计哲学与架构原则](../design/设计哲学与架构原则.md)。开发命令见[正式版入口](../design/README.md)。旧阶段记录已归档，不代表当前实施许可或上线结论。

## 第十六阶段 · 异世界沙盒引擎、多世界档案与自由创世（16-M1 已提交，16-M2 离线验收通过 · 未上线） · 2026-12-23

- **规划基准文档**：[第十六阶段开发计划](rebuild/16-异世界沙盒引擎与自由创世开发计划.md) · [第十六阶段开发指南](rebuild/16-异世界沙盒引擎与自由创世开发指南.md)
- **`16-M1`（本地提交 `a25d28d5`）**：`WorldPack v1` 校验、世界独立清单、地理与观景、设施与通用合成、四种光照周期、生态和固定世界常识层；保持 `ema-tools/8`。`16-M3` 至 `16-M5` 和第十七阶段未启动。
- **`16-M2` · R16-05（本地工作树）**　新安装无世界、无角色，先建世界再按需建角色，均可从零设计或选卡。单世界可完整使用，多世界可并行，全应用共用一个用户设置的预算上限，旧档及账目保留。正常、节能、暂停、封存和恢复保留各自时间锚点。穿越、两张新卡、进阶创世和分享仍在后续里程碑。
- **`16-M1` 隔离证据**：`test/r16-worldpack.test.mjs` 覆盖旧库合成快照回填与重开、自定义世界建造与重启、清单冲突、七段拆合和模拟 SDK 原生 `observe → use`。`test/r16-{craft,env,prefix}.test.mjs` 分别核验合成事务、生态与照明、静态前缀。模拟 SDK 不代表真实模型表现。
- **`16-M1` 离线门禁通过（未发布）**：`pnpm build`、`pnpm test` **1013/1013**（原 987 + 新增 26；G04 仅增表属主登记）、`pnpm test:sdk`、`pnpm build:friends`、`pnpm test:town:browser`（1366 / 390 px）、`node scripts/rehearse-friends.mjs`（隔离升级、重开、20 份备份校验）与 `pnpm docs:governance` 均通过。`dist/ema-friends-3mgU13` 仅为本地候选。独立 QA 核对 30 秒合成：重启后第 29 秒无产物，第 30 秒原操作人可取件，重复取件未增加产物；公开状态不泄露私有订单。
- **`16-M2` 离线证据**：`test/r16-{multiworld,app-budget,universe-archive}.test.mjs` 覆盖自主建档、独立新生、作用域、并行与模式恢复、共用最后一笔余额、迟到计量、跨日回拨及注册库回退。账目无法核实会停止全应用新增付费调用，健康世界仍可手动操作。`0.6.9` 未持久化预算开关，按原共享限制、编辑回执和细分配置保守判定，可能放宽限制的旧档先由 owner 确认。
- **`16-M2` 隔离演练**：使用本地原 `0.6.9` 引擎和合成数据，重开两次核对原身份、配置、会话、消息、记忆、关系和账目，一笔已结算、一笔未知均保留，未重发。旧单库备份仍可验证。完整批次仅恢复到新隔离目录，代次 2 禁止派发。源世界缺失可在验证剩余成员和水位后隔离提取，已知过期、损坏或缺备份成员拒绝。详见[数据保护](rebuild/08-数据保护与切换.md)。
- **`16-M2` 离线门禁通过（未提交、未发布）**：构建、全量测试 **1040/1040**（M1 基线 1013 + M2 新增 27）、SDK、打包、隔离演练、文档治理及差异检查通过。`dist/ema-friends-aPNwo0` 仅为本地候选。源码专项与打包全量均通过 1366 / 390 px。打包版首次窄屏旧费用样本使用较早回执，改用当次授权快照后双视口重跑通过，金额断言未放宽。独立 QA 第三轮 63/63，复测混用旧注册库、迁移跨日回拨、源库缺失隔离恢复，R16-05 范围内 P0 / P1 均为 0。
- **保留项**：运维只读记录 `0.6.9` 三角色、原库完整性、工具摘要与数据计数。未安装、未实库升级；`R16-01` 实库升级等价与 `R16-12` 受管切换、备份校验及真实宿主复核待后续授权，不能据隔离结果判定全阶段通过。

## 第十七阶段 · Bilibili 渠道接口修复与开源 Mod 开发者生态（发包前收官 · 规划待审） · 2026-12-23

- **规划基准文档**：[第十七阶段开发计划](rebuild/17-Bilibili接口修复与开源Mod生态开发计划.md) · [第十七阶段开发指南](rebuild/17-Bilibili接口修复与开源Mod生态开发指南.md)
- **规划要点（尚未编码 · 待产品负责人审核）**：取消额外通用外部联网终端，集中完成发包前两项收官建设——`17-M1` 彻底修复目前角色无法使用 Bilibili 接口的问题（对齐 `browseFeed` `30000ms` 超时防误杀 `FORBIDDEN`、清理残留 `SingletonLock` 防 Profile 死锁、补全 `storageStatePath` 回灌与 Worker↔主线程登录态同步、`maxItems:8` 多候选过滤防广告/缺作者报错，并开放私聊可用性与 `home`/`search`/`video` 只读浏览）；`17-M2` 确立 `EmaMod v1` 三层开源 Mod 规范（L1 静态内容/视觉包、L2 零动态代码的 Safe Rule DSL 确定性规则、L3 宿主渠道/外设插件与 CCv2/CCv3 角色卡便携导入）；`17-M3` 交付 `ema-mod` CLI（`init`/`check`/`pack`）、开源文档与示例模板及发包前清洁度与兼容性总验收。

## 待开发功能 · 海岸自给生活与生态循环（储备规划，暂缓实施） · 2026-12-23

- **规划基准文档**：[待开发功能开发计划](rebuild/待开发功能-海岸自给生活与生态循环开发计划.md) · [待开发功能开发指南](rebuild/待开发功能-海岸自给生活与生态循环开发指南.md)
- **状态声明**：原第 16 阶段规划已更名为**「待开发功能（储备方案，暂缓实施）」**（尚未编码与修改实库；其中 `gate_attempt.diag_code` 诊断能力已随 `0.6.9` `HF-14` 先行交付）。后续待 `WorldPack v1` / `EmaMod v1` 落地后，可作为官方海岸生态增强包按 `储备-M1`~`储备-M3` 实现，当前现网运行基线为 `0.6.9`。

## 第十五阶段交付完成（`0.6.8` 已受管热更新上线 · `seaside-r15-perception` 已生效） · 2026-12-23

- **规划基准与统一文档**：[第十五阶段开发计划](rebuild/15-人类行为仿真演进开发计划.md) · [第十五阶段开发指南](rebuild/15-人类行为仿真演进开发指南.md)
- **`15-M1`（已随 `0.6.8` 受管热更新上线 · 提交 `f6452042`）**：完成视野感知 Layer 2（`<=4` 直展 / `>=5` `contentsSummary`、`observe(focus/containerRef)`、`inspect` 容器目录分页、Page 0 设施优先于长背包、`sceneChanges <= 3`、`put/take` 刷新 `destinationRef` 与 `rememberPage` 同步、`ema-tools/8` 与 `seaside-r15-perception` 显式升级）、低摩擦具身（`STALE_REF`/`ALREADY_IN_ACTIVITY`/`ALREADY_FINISHED`、`YIELDABLE_ACTIVITIES` 轻让位、`focus` 到期防 `INVALID_BODY_BOUNDARY`、连续失败折叠、同室 `say` 引导）与对话回复保护（`isHardBusy`、`town.mjs` 轻活动不误清焦点、`finalOnly` 保留 `[sendChat, declineReply]` 与目标房间已读/焦点兜底、同轮草稿提示）。`pnpm test`（**960/960**）与全量离线门禁全通过。
- **`15-M2`（已随 `0.6.8` 受管热更新上线 · 提交 `761f9fcb`）**：完成睡眠记忆巩固升级（`sleepConsolidationPlan` 突破 64 条上限至 96 条并生成脱敏 `cogRef`/`eventRef` 及同域 12 条历史锚点 `recentAnchors`；`consolidateSleep` 与 `parseSleepConsolidationJson` 向后兼容扩展 `merges`/`prunes`/`replayEventIds`/`associations`；`commitSleepConsolidation` 事务内严格按 `expectedVis = isPublicScope ? 'public' : 'personal'` 强制同域同权归并保留 `sourceEventId` 溯源、`replayEventIds` 延长 `stabilityDays`（封顶 365）、`prunes` 仅限过期 `fact`、以及同作用域 `sleep_theme` 双向写入 `memory_associations` 接入 1-hop 扩散检索）。`pnpm test`（**963/963**）、`pnpm test:sdk`、`pnpm build:friends`、`pnpm test:town:browser`（`1366px`/`390px`）、`node scripts/rehearse-friends.mjs` 与 `pnpm docs:governance`（72 份）全通过（`P0=0, P1=0, P2=0`）。
- **`15-M3`（已随 `0.6.8` 受管热更新上线 · 提交 `89b1c038` / `d099c27d`）**：完成跨轮行为连贯与拟人生活质感升级——① Tier 2 有界 `2..8` 跳个人已知拓扑路线（`buildKnownGraph` 仅读 `plan_route_observations`、`ensureRouteTableMigration` 安全升至 `1..8`、`totalLegs` 推进与 `blocked`/到点 `plan-due`）；② `calls === 1` 软预警、`rememberIntent(scope="personal")` 情境激活、伴生表 `intent_continuations`（不改 `intentions` 原表列结构，最多 1 次 + 60s 冷却）与 90s 有界短续接（`?.continued === true`）；③ 在线成功动作触发矛盾旧 `fact` 时序降权（`contradictedAt`/`contradictedByEventId`/`staleHint` 不改原文）；④ `visibleActors` 静态中性 `activityLabel`、`social_event_peers` 沉淀 `relationship_evidence` 与 `socialClosingSoon` 收尾；⑤ 按 `visibility` 隔离的 6h `moodResidue`、同地熟悉提示、自适应 `nextAutonomousIntervalMs`（严守日 15m/夜 45m 防风暴下限）、`restock()` 优先入「小厨房 · 木柜」、**随身背包单格单件不可堆叠（`take` 多份消费品仅拆 1 份、`harvest`/`cook`/`brew` 多份优先落地面）而世界格子保堆叠与 `put` 归并回堆**（`R15-13`），以及零模型成本 `CONCEPT_SYNSETS` 扩散检索。`pnpm test`（**976/976**）、`pnpm test:sdk`、`pnpm build:friends`、`pnpm test:town:browser`（`1366px`/`390px`）、`node scripts/rehearse-friends.mjs` 与 `pnpm docs:governance`（72 份）全通过（`P0=0, P1=0, P2=0`）。

## 问题修补与第十四阶段交付收尾（`0.6.9` 热修补已上线 · 原 `14-M5` 已并入第十五阶段 `15-M1`） · 2026-12-23

- **「问题修补」阶段（`0.6.9` 即时热修补 · 已上线 · 2026-12-23）**：[问题修补记录](rebuild/问题修补记录.md#069-即时热修补--gemini-4-hydrogen-工具-schema-兼容diag_code-诊断留痕与-bilibili-扫码连接修复)——`HF-13` 在 `src/penguin-worker.mjs` 新增 `normalizeOutboundTools` 对出站工具 Schema 做非破坏性兼容归一化（`enum` 缺 `type` 补 `string`、`boolean` 移除 `enum`），零改动工具目录源码并保持 `ema-tools/8` `toolCatalogDigest` 不变；`HF-14` 为 `gate_attempt` 前向幂等新增只读白名单诊断列 `diag_code`（`rate_limited` / `invalid_request` / `auth_error` / `expired` / `protocol` / `meter` / `unavailable` / `transport`）并在工坊私聊 `unknown` 状态渲染中文诊断原因（不削弱 `unknown` 防风暴冻结语义）；`HF-15` 在 `vendor/companion/bilibili.mjs` 拦截页面 `qrcode/poll` 响应避免与 Node `fetch` 重复消费一次性 `qrcode_key`、增加 `86038` 跳转收敛核验并用 `nav` `mid` 回填规范化字符串 `uid`，同时在 `src/town-bilibili.mjs` 保护扫码后认证收敛窗口免误判 `EXPIRED`。

- **跨阶段额外优化 `EO-05` / `EO-06`（已随 `0.6.7` 上线 · 2026-12-22）**：
  - `EO-05`（[灯塔广场「小镇公告栏」与广场夜间常亮照明](rebuild/额外优化记录.md#eo-05--灯塔广场固有小镇公告栏与广场夜间常亮照明)）：在灯塔广场固有附着不可由用户创建的「小镇公告栏」（`town-bulletin`，角色严格只读、按世界运转视角在广场亮处可见，世界 UI 可增/改/擦 `POST /town/bulletin`）与**「灯塔长明灯」（`square-lamp`，不可被角色手动关闭，仅受 `blackout` 停电熄灭）**，并放开户外灯具照明逻辑；
  - `EO-06`（[世界管理「删除/移除错建物品与摆设」](rebuild/额外优化记录.md#eo-06--世界管理删除移除错建物品与摆设纠错能力)）：新增 `POST /town/remove-entity` 非破坏性离场移除（`placeId/holderId/parentId = NULL` 保外键与 `rule=1` 零告警）及世界 UI 移除入口，严格保护固有设施、非空容器、持有中与使用中对象。已随 `dist/ema-friends-AXyzGj`（`0.6.7`）完成受管切换、加密备份校验（`26fc90dc-...ema` `verified`）、宿主热编译与实库启动幂等补齐核验。
- **跨阶段额外优化 `EO-04`（保持 `0.6.6` 版本不变 · 2026-12-22）**：[额外优化记录](rebuild/额外优化记录.md#eo-04--设置成长与记忆连续点击彩蛋解锁-5-分钟限时编辑模式)——设置界面连续点击「成长与记忆」超过 5 次弹出确认框（「每位角色都是独立的人，真的要修改角色的记忆吗？」→「坚持修改」/「算了」），解锁 5 分钟限时记忆编辑窗口并在到期后自动关闭恢复只读；已通过 `ema_qa` Round 2 复验（`PASS`，938/938）与 `0.6.6-hf → 0.6.6` 受管热交换上线（`dist/ema-friends-vPW0nx`，SHA `f5e99f2f...`；`.build` 懒编译待已登录浏览器刷新工作台触发）。
- **「问题修补」阶段（`0.6.6` 记忆去重与跨层防复发热修补）**：[问题修补记录](rebuild/问题修补记录.md#066-即时热修补--角色记忆去重跨层防复发与存量清理闭环)——消除 `seen()`/`readThread()` 双写并记录真实 `speaker`、阻断跨 `pv` `rememberChat` 重放并放宽 `authorizedScopesFor`/`read` 至全链条回溯（`hop < 64`）、让 `consolidateSleep` 感知存量 `existingCognitions`（严格隔离 `public` 域）并回填全作用域 `consolidatedAt`、落地别名单值槽位覆盖与实体冲突防护型近义防重、`emerge()` L1/L2 互排与 `recall(scope="cognitions")` 中文 bigram 检索、工坊补齐 `见闻事实`（`facts`）分组，并完成 `seaside-r14-memory-dedupe` 现网存量安全去重。
- **「问题修补」阶段（`0.6.5` 即时热修补）**：[问题修补记录](rebuild/问题修补记录.md)——修复 `bodyRule=2` 姿态盲区、私聊 `remember(public)` 强杀整轮、同室点名唤醒睡中同伴、续轮 `<6s` 预算锁死、`move` 后 `read` 占活阻断 `rest`、标准食材目录补全至 `90` 种（含 `鱼干`）+ `25` 道家常菜谱，以及环境照明对睡眠恢复的闭式积分影响。

**第十四阶段「EMA 世界大丰富行动」已完成 `14-M1`（`0.6.2`）、`14-M2`（`0.6.3`）与 `14-M3`+`14-M4`（`0.6.4`）研发、独立 QA 与本机受管上线；原待审的 `14-M5`（视野感知呈现机制 Layer 2）已并入第十五阶段 `15-M1`。** [14-M1 计划](rebuild/14-世界大丰富行动开发计划.md) · [14-M1 指南](rebuild/14-世界大丰富行动开发指南.md) · [14-M2 计划](rebuild/14-M2-记忆浮现瘦身与精准联想开发计划.md) · [14-M2 指南](rebuild/14-M2-记忆浮现瘦身与精准联想开发指南.md)

- **Prompt 记忆去重瘦身**：在 `isBionicMemory`（`ema-tools/5..6`）下移除重复 `selfCognitions` 与冗余顶层 `memories`（`ema-tools/1..4` 兼容路径不变），保持 `EO-01` 前缀缓存布局与零生活感损失。
- **自主节律与交互顺延**：白天 35–45 分钟错峰节律、深夜 75–90 分钟/睡眠保护，以及刚结束主人对话或 `social:` 社交接龙后自动单调顺延 `nextAt`，消除互动后短间隔空转。
- **`14-M2` 记忆浮现瘦身与精准联想**：在 `14-M1` 消重基础上，剥离 `personaCognitions`/`workingMemory`/`relevantMemories` 的数据库内部壳字段（保留 `cognitionRef` 与 `clarity:"fuzzy"`），折叠连续移动与中间进度流水账，拆分焦点刺激与地点/时段背景词收紧 `relevantMemories` 准入，并对长笔记/摘要/模糊旧事只推浅线索按需走 `recall`。
- **自定义建造与「烹饪食材」入口**：重构四分类场景化世界管理 UI，支持 `1–50` 页×`1000` 字富文本书籍、导入自动分页、直放容器/书架（`parentId`）、已有书籍 `append`/`replace` 修订与 `mat_cursors` 安全联动、地点 `sheltered` 遮雨选择、完整不可移动摆设与「烹饪食材（`ingredient` + 标签白名单）」直接参与四层烹饪合成；严格遵守人设卡零改动红线。
- **`14-M3` 世界拓扑、客观区域观景与夜间可见性修复（已随 `0.6.4` 上线）**：[14-M3 计划](rebuild/14-M3-世界拓扑区域观景与夜间可见性开发计划.md) · [14-M3 指南](rebuild/14-M3-世界拓扑区域观景与夜间可见性开发指南.md)——修复 `publicActors` 夜间无灯隐藏角色问题，支持 `connectIds` 与 `POST /town/connect` 多地点拓扑连路，落地客观区域连通约束与 `world_sights` / `world_sight_vias` 真实开窗见景。
- **`14-M4` 标准食材目录、5 槽双厨具与全量生活食谱库（已随 `0.6.4` 上线）**：[14-M4 计划](rebuild/14-M4-标准食材目录与双厨具生活食谱库开发计划.md) · [14-M4 指南](rebuild/14-M4-标准食材目录与双厨具生活食谱库开发指南.md)——`ema-tools/7` 5 槽厨具二分（炒锅/水锅）、BotW 合并同类项防浪费、46 种标准食材静态目录（含红茶/咖啡豆）、154 条去 RPG 生活食谱（保留 4–5 槽超豪华菜品与茶/奶茶/咖啡）、《海边小厨实用食谱》扩至 15 页早午晚宵夜及经典茶咖且不剧透超豪华菜（`R14-21~27`）。

## 第十三阶段交付完成（`0.6.0` 已上线） · 2026-12-21

**第十三阶段「动态世界生态与工坊体验（活着的海边小镇）」（`13-M1` → `13-M1.5` → `13-M2` → `13-M3`）已全部完成实现、独立 QA 验收并统一打包发布 `0.6.0` 在本机上线；朋友圈动态扩展与 `observe()` Layer 2 边界留待第十四阶段规划。** [第十三阶段开发计划](rebuild/13-动态世界生态与工坊体验开发计划.md) · [开发指南](rebuild/13-动态世界生态与工坊体验开发指南.md) · [L2 工具契约](../design/contracts/具身工具接口契约.md)

- **13-M1（起居补全与沉睡管线激活，已上线 `0.5.18`）**：补齐 `bed/lamp/desk/cookware/shelf/noteboard` 模板与现网卧室（3 张床）/书房/厨房/广场设施，修复跨 `permissionVersion` 可见计划与活跃意愿投影，增加闲暇分享线索，升级世界 Tab UI。
- **13-M1.5（统一物品与实体系统重构，已完成隔离验收 · 随 `0.6.0` 上线）**：将 `world_items` / `world_objects` / `world_facilities` 收敛为统一 `world_entities`（`placeId/holderId/parentId` 放置树）+ 组合式能力副表（Container/Fixture/Consumable/Readable/Growable）与 `src/item-catalog.mjs` `defId` 静态目录，统一水/食份量守恒、解除 `MAX = 48` 全局行数死限、实现容器内容不占地格与世界 UI 公共容器内部物品名称展示，保持 `ema-tools/5` 不变与存量 ID 零变更前向迁移。
- **13-M2（会呼吸的自然环境，已完成隔离验收 · 随 `0.6.0` 上线）**：新增 `src/environment-rules.mjs` 昼夜/天气/基于统一 `entityId` 的湿润干燥确定性求值（UI 与 `observe` 读写同源、稳态静默保 `EO-01` 缓存），将 `world-agent` 改造为零模型调用的固定随机事件生成算法（可重放 PRNG 产生随机天气与固定公共范围随机物品并走内核裁决），并升级 `observe()` Layer 1 人类注意力优先级分层分页（空间骨架置顶、离散物理显著度排序、`pages[].summary` 轮廓提示）。
- **13-M3（生长、双轨烹饪与社区留痕，已完成隔离验收 · 待统一发版 `0.6.0`）**：薄荷生长采收、`ema-tools/6` 扩展 `use`（`0..3` 输入材料与声明式留言 `text`）、基于统一 `defId` 的实体食谱书阅读 × 自由实验四层合成引擎、反功利中立风味与吃腻反馈（对接 `remember`/睡眠偏好闭环）、厨余 `discard`、基于统一容器 `parentId` 的公共书架/木柜收纳与世界 UI 容器物品名称及公告留言板分条留言具体内容展示。

## 第十二阶段交付与跨阶段专项优化上线 · 2026-12-20

**第十二阶段「仿生记忆、双层人格与喜好驱动生活」（12-M0 至 12-M4）及跨阶段专项优化 `EO-01` / `EO-02` / `EO-03` 已完成实现、独立 QA 验收与受管上线（`0.5.15 → 0.5.16 → 0.5.17`，以及 `0.6.0 → 0.6.1`）。** [第十二阶段开发计划](rebuild/12-仿生记忆与人格驱动生活开发计划.md) · [开发指南](rebuild/12-仿生记忆与人格驱动生活开发指南.md) · [额外优化记录](rebuild/额外优化记录.md) · [切换核验](rebuild/08-数据保护与切换.md) · [L0 v1.3](../design/设计哲学与架构原则.md)

- **12-M1–M3（仿生记忆与双层人格，`0.5.15`/`0.5.16`）**：升级原生 `remember` 工具（含批量原子提交）与 `ema-tools/5`；落地连续艾宾浩斯保持度（`stabilityDays` / `lastRecalledAt`）、L1/L2/L3a/L3b 分级浮现与 `fuzzy` 标记；建立不可变基线 × 动态成长人格层（`personaView`）、入睡期 `crystallizedCognitions` 及 `personalDrivers` / `wish -> changePlan` 空闲生活闭环。
- **12-M4（工坊交互重构与多 `@` 唤醒，`0.5.15`/`0.5.16`）**：工坊同步 5 组只读认知、精简消息状态展示、移动端重构为微信式双层聊天详情流，并在公开聊天室支持 `@` 上方多选浮层与 `town_messages.mentions` P07 多角色定向唤醒。
- **`EO-01`（`0.5.16`）**：优化模型 `systemPrompt` 前缀布局（静态规则置顶、`profile` 下移、状态快照按变化频率从低到高排序、续轮提示后置为单行 JSON 末位字段 `turnNotice`），提升 Prefix Caching 命中率且零门禁削弱。
- **`EO-02`（`0.5.17`）**：`move` 成功回执附带新地点受限/隔离一致的 `visible.scene` 局部视野（`rememberPage` 同步索引 `itemRef`，多跳移动每跳从 2 次降为 1 次工具调用）、`penguinCallLimits` 提升至 `12/13/26`、`finalOnly` 末轮在 `wire.messages` 末尾追加自然收尾引导。
- **`EO-03`（`0.6.1`）**：修复 `vessel`（`玻璃水壶`/`白杯`/`蓝杯`）从 `饮水桶`/`一壶凉水`/`补给饮用水`（含容器内水源）接水并严格维持 `entity_origins`/`entity_portions`/`restock()` 守恒；在 `陶土茶壶` 新增纯水加热配方产出 `温热白开水`（`dish.warm_water`）并阻断灶台单煮清水落入 `可疑的黑暗料理`。

## 第十一阶段交付完成 · 2026-12-20

**第十一阶段「聊天系统与记忆系统重构」（M0–M4 全阶段，含 M2.5 记忆增强补丁）已完成实施、独立 QA（P0=0, P1=0, P2=0）与本机 `0.5.13 -> 0.5.14` 受管在线热更新（含“莉莉好不好”口语问句尾缀剥离与幂等修正）。** [第十一阶段开发计划](rebuild/11-聊天与记忆系统重构开发计划.md) · [开发指南](rebuild/11-聊天与记忆系统重构开发指南.md) · [L0 v1.3 修订稿](../design/设计哲学与架构原则.md)

- 已定位 `0.5.12` 在“莉莉”跨场景失忆、公开聊天室轮转抽人无静默未读、以及多角色相互不可见发言上的源码级根因。
- 已完成四层解耦设计（含 `focusWindow` 低延迟折中与 L0/L1/L2 原则同步更新），并追加 M2.5 全史 FTS5、遗忘强化、关联扩散与真实入睡一次 `I04` 语义整理方案（走全镇既有预算、模型不可用时确定性退化）。

## 当前阶段 · 2026-12-19

**第九阶段已完成上线和验证，进入第十阶段「用户体验建设」。** [总计划与交接](rebuild/开发计划.md#phase-09) · [第十阶段开发计划](rebuild/10-用户体验建设开发计划.md) · [开发指南与验收用例](rebuild/10-用户体验建设开发指南.md)

**[M1 可信交流与 M1.1 角色连续行动能力扩展](rebuild/10-M1-可信交流.md)已随 EMA 0.5.6 在本机热更新上线。** 统一管理调用上限（角色单轮 5 次工具调用、6 次模型推理、共同根事件 12 次模型推理），保留 M1 最终表达、可信回执和全部安全门禁，完成相同合成角色、世界和身体参数下 2 次与 5 次工具调用的完成率、等待时间、费用及自主生活机会对照。聊天分开显示阅读、回复和获准查看的行动结果，区分醒睡、历史观察与转述，聊天室保留公平轮转。全量 713/713，双视口、独立 QA 和本机在线热更新及恢复核验通过。

## 新版 EMA · 2026-12-19

**[EMA 0.5.6 已在本机 Penguin 热更新](rebuild/08-数据保护与切换.md#056-本机热更新)**，工坊 `2026.12.19.8`，修订 `0f6af87379eb`，工件目录 `dist/ema-friends-8O5aQI`（`lib-v056`）。上线第十阶段 M1 可信交流与 M1.1 连续行动能力扩展，原库平滑新增 `town_action_views` 表与 `town_action_turn` 索引，3 位原角色身份、权限、工具目录、会话、消息、记忆和账本保持不变。全量 713/713。

**[EMA 0.5.5 历史发布](rebuild/08-数据保护与切换.md#055-本机热更新)**，工坊 `2026.12.19.7`，修订 `b4600ca9edd5`。「世界 → 实体」、地点详情和计数共用内核返回的可见物品。0.5.4 已有物件无需重新添加。同类新增物件按存档中的实际位置、开关和水量显示。随身、柜内、受限或暗处的物品不列入公开清单。未迁移或重置角色和世界。全量 670/670。费用观察模式不变，聊天和自主活动可能持续收费。

**[EMA 0.5.4 历史发布](rebuild/08-数据保护与切换.md#054-本机热更新)**，工坊 `2026.12.19.6`，修订 `3c28817d5056`。按本次明确授权，3 位原角色均从 21 项工具升级到 24 项，原世界启用 6 个地点的温度和小厨房的 5 件交互物件。原有会话、人格、位置、阅读书签和费用记录已复核。旧个人经历、原私聊与本机公开聊天室分别衔接，未开放跨房间查询。全量 667/667。详见[批次 C 复审](rebuild/08-C-架构完善批次C.md#054-复审修复)和[批次 D 复审](rebuild/08-D-架构完善批次D.md#054-复审修复)。模型设置保留费用观察，聊天和自主行动无日月金额封顶。旧引擎禁止接管现库。真实供应方、平台送达和长期观察另验。

**[EMA 0.5.3 历史发布](rebuild/08-数据保护与切换.md#053-本机热更新)**，工坊 `2026.12.19.5`，修订 `72bba9c9783d`。包含批次 C 与 [批次 D](rebuild/08-D-架构完善批次D.md)。 G08 按产品负责人单人观察期裁决关闭。小镇关闭预算入口和用户额度限制，模型设置保留只读费用明细。聊天和行动可能持续收费。已打通承诺、两段路线、受阻重想、共同约定、私聊回忆与选择证据。发行全量 646/646。新角色使用工具目录 v2，旧角色须单独预演和批准。3 位原角色的身份和权限保持不变，迁移后禁止 0.5.2 接管写入。批次 E 及真实长期观察另验。

**[08-C 批次 C](rebuild/08-C-架构完善批次C.md)已随 0.5.3 上线。** 完成创建基线锁定、版本化工具目录、物件与水批次守恒、身体温度分段结算和同名局部观察。全量 594/594，独立 QA 63/63。G18 合成库 110 → 122 表，原列数据差量 0，旧角色不自动扩权。禁止 0.5.2 接管已迁移库写入。批次 C 提交为 `f0d8ef30`。

**[08-B 批次 A 与 B](rebuild/08-B-架构完善批次A与B.md)已随 0.5.2 在本机 Penguin 热更新。** 工坊 `2026.12.19.4`，修订 `3285aa6a88d6`。[发布记录](rebuild/08-数据保护与切换.md#052-本机热更新)含工件摘要、受保护备份与原库核对结果。 按 [08-A](rebuild/08-A-架构差距清单与完善计划.md) 冻结基线并修复提醒准入、暂停阅读、暗处感知、写入归属、未决回执、共同活动和积压处理。发行全量 532/532，独立专项 150/150。主动提醒受原根剩余时限约束，600 秒及更远时点不支持。G08 暂缓实际排障，G18 已验证前向升级及隔离恢复，安装器拒绝旧引擎回退写入。真实长期观察仍按第九阶段记录。

**[第八阶段 0.5.1 历史记录](rebuild/08-数据保护与切换.md)**　当时工坊为 `2026.12.19.3`，修订 `519fcdaa2d99`。预算按本轮输入和最大输出预留，在 Penguin 提交前复核。普通待核对费用保留占用，允许符合额度和权限的独立请求。预算页展示角色、用途、差额和异常。每位朋友可分别保存聊天和日常行动模型。预算可用人民币编辑，旧小镇全镇每日保护可在高级设置调整或清空。外部世界可配置 QQ 官方机器人私聊与 B 站扫码。私聊和设置均有「成长与记忆」。沿用 Penguin 登录和项目权限，日常进入免配对，获准成员共享小镇，渠道管理另设密码。全量 376/376 通过，独立复验无剩余阻断。原库基线和加密备份已核验，该版回退预演指向 0.5.0。真实模型、平台收发与长期观察仍待验证。最新包路径见 `dist/friends-build.txt`。

第一至第六阶段及提前交付的第七-A单人体验工坊已完成离线构建与回归。第六阶段追加修复了听觉、现场回应、共同活动离场、关系证据和环境恢复问题，补测了停电分批结算及两个实例交错推进的场景。全量测试 186/186 通过，第六阶段独立复验 55/55 通过，Penguin SDK 0.2.23 合成调用、单人工坊构建和 1366px、390px 浏览器回归均通过。第六阶段独立提交为 `16d242fd`。

[第七阶段](rebuild/07-工坊与渠道.md)已交付 0.3.1 多人工坊离线候选版。全量隔离测试 298/298 通过，两个视口的新旧浏览器回归及隔离 SDK 装配通过。0.3.0 独立复核关闭 6 个问题，0.3.1 追加修复旧群任务占用调度位置的问题。第七阶段 43 项通过所列隔离验证，M01 当时只覆盖会话回顾，已在 0.5.0 补验，H01–H05 保留平台验证缺口。内置 QQ 宿主限专用账号的授权私聊，QQ 群聊按要求暂缓，按钮置灰且服务端拒绝群收发，B 站限显式登录后的推荐标题读取。[新版交互验收清单](rebuild/旧版正式版EMA交互功能对照与新版验收清单.md)已记录 Q1–Q5 审核结论。EMA 定位为聊天社交软件，取消角色工作区、图片和文件交付、编程协作。开发团队继续使用 Git 管理代码并打包发布 Penguin 插件。真实模型计费自由行动（`R-FREE`）和真实渠道送达须另行授权并记录。依第七阶段追加授权，允许修改复用合适的独立模块。已复用工坊连接器、语料处理与训练思路，旧版和角色历史保持原状。

旧版收尾分支为 `penguin_ema`。新版开发分支为 `ema/next`，本机工作区为 `EverMemoryArchive-rebuild`。

[开发计划](rebuild/开发计划.md) · [设计评审记录](rebuild/01-设计评审记录.md) · [第二阶段审计台账](rebuild/02-架构审计与资产清点.md) · [第三阶段验证](rebuild/03-Penguin原生能力验证.md) · [第四阶段新版核心](rebuild/04-新版核心.md) · [第五阶段独立生活](rebuild/05-独立生活能力.md) · [第六阶段多角色与世界演化](rebuild/06-多角色与世界演化.md) · [单人体验工坊](rebuild/07-A-单人体验工坊.md)
