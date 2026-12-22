# 第十五阶段 `15-M1` 专项 · 视野感知的呈现机制 Layer 2 开发计划（原 `14-M5` 并入 `15-M1` 同版交付）

**文档状态：`15-M1` 专项（原 `14-M5` 并入第十五阶段第 1 个发布版本 `15-M1` 与低摩擦具身改造同版交付）规划与设计方案待产品负责人审核（前置依赖 `13-M2` Layer 1 与 `14-M4` 全量食材/食谱底座，当前在线基线 `0.6.6`） · 2026-12-22 · 对应 [第十五阶段开发计划](15-人类行为仿真演进开发计划.md)、[13-M2 Layer 1 指南](13-动态世界生态与工坊体验开发指南.md#43-人类注意力优先级的-observe-分层分页layer-1srcworldmjs--srcitem-catalogmjs)、[L0 v1.3](../../../EMA正式版/设计哲学与架构原则.md)（P01–P05、P08–P09）与 [具身工具接口契约](../../../EMA正式版/docs/contracts/具身工具接口契约.md)**

[返回第十五阶段开发计划](15-人类行为仿真演进开发计划.md) · [15-M1 视野 Layer 2 指南](15-M1-视野感知呈现机制Layer2开发指南.md) · [第十五阶段开发指南](15-人类行为仿真演进开发指南.md) · [返回总开发计划](开发计划.md)

---

## 1. 背景与现状诊断

在 `13-M2`（`0.6.0`）中，EMA 已落地 **视野感知 Layer 1**（`src/world.mjs` & `src/item-catalog.mjs`）：将 `observe()` 分页顺序调整为「空间骨架优先（`destinations` → `actors` → `inventory` → `facilities` → `sights` → `items`）」，按静态离散 `salienceTier` 稳定排序，并在多页时生成 `pages[].summary` 轮廓摘要。

然而随着 `14-M1` 开放多页书籍与 `parentId` 书架/收纳柜直放、`14-M4` 引入 46 种标准食材与 154 条全量生活食谱，现行 Layer 1 机制在**高密度空间与大容量容器场景**下暴露出 **4 项明确瓶颈**：

1. **开放容器（`opened = 1`）将内部物品全量平铺进地点 `items[]`，撑爆首屏与每轮快照**
   - `src/object-rules.mjs:1367` 在构建 `s.items` 时，将所有处于已打开容器（`cupboard`、`study-shelf`、`木箱` 等）内的物品全部拆平并附带 `inside: container.name` 直接混入地点的 `items[]`；
   - 一旦厨房木柜放入 30–46 种食材或图书馆书架放入 20–50 本书，角色在每轮开始收到的默认 `input.scene` 与 `observe()` Page 0 就会立刻塞满 `16` 件物品并分裂出 3–5 页，不仅推高每轮 `systemPrompt` 输入体积，也违背人类“先看到柜子/书架整体，走近或看向里面才细看具体物品”的视觉注意力层次。
2. **缺少“定睛看某一类/某一个开放容器”的粗粒度注意力焦点（`observe(focus)`）**
   - `observe` 当前仅支持 `{ areaRef? }` 线性翻页；面对 4 页以上物品清单，角色必须连续消耗 3–5 次 `observe({ areaRef })` 逐页盲翻才能确认有没有想要的食材或书，极易在 `toolCalls` 上限内耗尽轮次。
3. **`inspect(containerRef)` 无法发挥“近看容器内部目录与分组物品”的作用**
   - 当前对开放容器（如 `cupboard`、`study-shelf`、`chest`）调用 `inspect(targetRef)` 仅返回容量 `capacity`/`occupied` 等外框字段，**不列出内部分类目录或分页内容**，导致 `inspect` 无法承担“打开柜门近看里面有什么”的自然动作。
4. **必须守住 P03 光学与隐私边界（严禁做成“全知关键词雷达”）**
   - 任何 Layer 2 扩展绝不能退化为 `search("草莓")` 式的全知关键词搜索或跨房间透视：
     - **未打开的不透明容器（`opened = 0`）** 依然零泄露（不输出内部件数、不输出分类概览、不允许聚焦）；
     - **无光照场所（`lit = 0`）** 依然维持 `visibility: 'limited'` 与空物品/空容器/空同伴列表；
     - **他人私有/无权容器** 依然保持严格隔离与统一 `NOT_AVAILABLE` 拒绝语义。
5. **长背包挤出 Page 0 设施（`inventory >= 16` 遮蔽 `facilities`/`sights`）**
   - 现行 `src/world.mjs:455-486` 按 `destinations → actors → inventory → facilities → sights → items` 切页（`pageSize = 16`）；当角色随身携带 `16+` 件物品时，`inventory` 单独占满 Page 0 的 16 个槽位，把**书架、灶台、茶具、灯具等 `facilities` 与 `sights` 全部挤到 Page 1**，导致角色开局首屏“看不见身边的书架/炉灶”。
6. **并发 `put` 同一容器触发 `revision` 乐观锁连环失效，且回执缺少刷新引用**
   - `src/object-rules.mjs` 中每次 `put` / `take` 成功都会递增目标容器 `revision` 并使旧 `destinationRef` 立刻作废；若模型在同一轮并发发出多个 `put`（如一次往书架放 4 本书），第 1 次成功后其余 3 次全因旧 `destinationRef` 报 `NOT_AVAILABLE`，且成功回执不像 `move` 内嵌 `scene` 那样返回容器最新 `destinationRef`，迫使角色额外浪费轮次重新 `observe()`。

---

## 2. `15-M1` 视野感知目标与核心设计原则

在不改变 `EO-01` 前缀缓存稳定度、不破坏 `ema-tools/1..7` 向后兼容、**零人设卡改动**的前提下，构建符合人类视觉注意力的 **Layer 2 三级呈现体系**（「第一眼空间概览 → 定睛选看焦点/容器 → 近看分类细目」）：

1. **第一层（默认 `observe()` 空间第一眼）：自适应开放容器折叠**
   - 引入可控折叠阈值（在 `perceptionV2` / `ema-tools/8` 下生效，**`ema-tools/1..7` 保持原 Layer 1 行为不变**）：
     - 当已打开容器内部物品数量 `<= 4` 件（如平时只有 1–2 本书的书架/小木箱）时，保持轻量直展，零额外操作成本；
     - 当已打开容器内部物品数量 **`>= 5` 件**（或容器内物品会造成多页溢出压力）时，默认 `observe()` 自动将其内部物品从顶层 `items[]` **折叠收敛**到该容器自身的条目中，附带 **`contentsSummary`**：
       - `totalItems`（内部可用物品总件数）
       - `categories`（按粗粒度视觉大类统计：`[{ category, label, count }]`，如 `烹饪食材 24 件`、`书籍 12 本`）
       - `previewNames`（前 `3` 个高显著度代表物名称预览，仅作视觉轮廓印象，不含其 `itemRef`）
     - **零泄密铁律**：仅当 `lit === true`、`opened === 1` 且 `usable(container, who)` 时才生成 `contentsSummary`；关闭的容器不输出 `totalItems` 也不输出 `categories`。
   - **地面直放物（`parentId IS NULL`）**：继续按 Layer 1 的 `salienceTier` 排序呈现在 `items[]`，确保桌面/地面散落物品永远立即可见且可交互。
2. **第二层（定睛局部观察）：`observe({ areaRef?, focus?, containerRef? })`**
   - 将工具目录升级为 **`ema-tools/8`**（`perceptionCatalogVersion = 'ema-tools/8'`），仅以**全部可选参数**扩展 `observe` 与 `inspect`，保留全部其余工具不变：
   - **`focus`（粗粒度视觉大类枚举，严禁自由关键词文本）**：
     - 允许枚举：`['all', 'people', 'exits', 'facilities', 'sights', 'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor']`；
     - 在当前亮处地点内，仅保留命中该视觉大类的可见实体/线索与对应 `Ref`，同样按 `12KB` / `pageSize=16` 确定性分页（`areaRef` + `nextAreaRef`）；
     - 即使在 `focus: 'ingredients'` 时，也只返回**当前地点地面 + 已打开且有权容器**中该类别的可用物（暗处/关柜/他人物品绝对不可见）。
   - **`containerRef`（目光投向特定已打开容器）**：
     - 支持 `observe({ containerRef, focus?, areaRef? })` 直接查看指定开放容器内部的可取用实体及其 `itemRef`（同样按 `salienceTier` + `(name, id)` 稳定排序分页）；
     - 若目标非容器、未在当前地点、处于暗处、未打开（`opened = 0`）或无访问权，统一返回 `NOT_AVAILABLE`（不泄露隐藏存在性）。
3. **第三层（近看容器内部目录）：`inspect({ targetRef, category?, pageRef? })`**
   - 对普通物品、设施、同伴、景观、出口的 `inspect(targetRef)` 语义 100% 保留不变；
   - 当 `targetRef` 指向**同地、亮处、已打开且有权访问的容器（`storage` / `shelf`）**时：
     - 不传 `category` / `pageRef` 时：返回容器基础属性 + `contents` 概览（`totalItems`、`categories` 列表各带 `category` / `label` / `count`）以及**首页最多 `8` 件物品（带可用 `itemRef`）**；超过 8 件时附带 `nextPageRef`（或提示可传 `category` 按类近看）；
     - 传入 `category`（同有限大类枚举）或 `pageRef` 时：返回对应分类/分页下的物品列表及 `itemRef`、`nextPageRef`；
     - 传入关闭的容器（`opened = 0`）时：**绝不返回 `contents` / `categories` / `nextPageRef`**，仅返回外框 `{ kind, name, shape, capacity, opened: false, ... }`，保持既有门禁；
     - 对非容器目标传入 `category` 或 `pageRef` 时返回 `INVALID_ARGUMENT`。
4. **审计闭环、认知引用安全与 `EO-01` 缓存保护**
   - `src/core.mjs` 的 `rememberPage` 同步登记通过 `observe(...)`（含 `focus` / `containerRef`）与 `inspect(openContainerRef, ...)` 实际返回到角色眼前的 `itemRef` 到 `shownItems`（禁止未展开的容器内部伪造引用绕过 `shownItems`）；
   - `src/world.mjs` 的 `observation()` 将 `focus` 与 `containerId` 纳入 `world_observations.scopeKey` 锚点，精确记录局部观察证据；
   - `EO-01` 前缀缓存保护：所有折叠阈值、类别归类、排序规则均基于静态 `defId` 与确定性排序，**绝不引入实时时间戳或随机抖动**，保证静态前缀与稳定状态下 `snapshotJson` 高度稳定且更短；
   - 同步更新 L2 权威契约文档 `EMA正式版/docs/contracts/具身工具接口契约.md` 中 `observe` 与 `inspect` 的参数签名与约束描述。
5. **Page 0 空间骨架与交互设施优先于长背包（`perceptionV8`）**
   - 在 `perceptionV8` 下的默认 `observe()` / `input.scene` 中，将分页分组顺序调整为 **`destinations` → `actors` → `facilities` → `sights` → `invitations` → `jointActivities` → `inventory` → `items`**（`ema-tools/1..7` 维持原序不变），确保即使角色手持 `16+` 件物品，房间出口、同伴、书架、炉灶、茶具、窗景等空间基础设施也永远稳居 Page 0，不被随身背包挤走。
6. **容器操作回执自刷新（`put` / `take`）与串行防抖引导**
   - 参考 `move` 回执内嵌 `scene`、`take` 回执内嵌新 `itemRef` 的机制：当 `put`（放入某容器）或 `take`（从已打开容器取出）在 `perceptionV8` 下提交成功时，在工具回执中内嵌刷新后的容器快照字段（如 `container: { name, kind, occupied, capacity, full, ...(destinationRef && { destinationRef }) }`，若容器已满或被关闭则不提供 `destinationRef` 并标明 `full: true`），使得连续放书/放食材可直接复用回执中的新 `destinationRef`；
   - 同步在 `src/life-tools.mjs`（`put` 工具说明）与 `src/core.mjs`（`basePrompt`）明确提示：**同一容器切勿在单轮并行发出多次 `put`**，应按每次回执返回的新 `destinationRef` 依次放入。
7. **场景增量变化显著性线索（`sceneChanges`，借鉴帧间 Diff 注意力）**
   - 模仿人类视觉“瞬间捕捉刚发生变化之处”的机制：当角色在同房间且有光照（`lit === true`）的连续唤醒间（未切换地点）活动时，由系统比对“本角色上一次可见观测指纹”与“当前可见投影”，生成极短只读 `sceneChanges`（至多 3 条，如同伴进入/离开、可见桌面或已打开容器出现新物件/状态变更），挂在 `buildStimuliContext` 动态刺激区（不扰动 `EO-01` 静态前缀）；
   - **严格 P03 红线**：无光照（`lit === 0`）、刚进入新房间、或发生在关闭容器/他人物品内部的变化绝不产生增量提示。

---

## 3. 工作拆解与模块边界

| 子任务 | 核心内容 | 主要涉及文件 | 负责成员 |
| --- | --- | --- | --- |
| **15-M1-A** | 工具协议 `ema-tools/8`（`observe` 增 `focus`/`containerRef`、`inspect` 增 `category`/`pageRef`、`put` 串行防并发说明）与 `runtime` / `core` 接线（`rememberPage` 纳入容器页 `itemRef` + 串行放物提示 + `EO-01` 兼容） | `src/life-tools.mjs`、`src/tool-catalog.mjs`、`src/runtime.mjs`、`src/core.mjs`、`src/town-identity.mjs`、`src/town-room.mjs`、`EMA正式版/docs/contracts/具身工具接口契约.md` | `ema_runtime` |
| **15-M1-B** | Layer 2 视觉分类映射、自适应容器折叠（`<=4` 直展 / `>=5` 折叠 `contentsSummary`）、Page 0 设施优先于长背包、`observe(focus, containerRef)` 与 `inspect(openContainerRef, category, pageRef)` 实现、`put`/`take` 回执自刷新容器 `destinationRef` 及 `world_observations` 作用域更新 | `src/item-catalog.mjs`、`src/object-rules.mjs`、`src/world.mjs`、`src/material.mjs` | `ema_life_world` |
| **15-M1-C** | 显式工具目录迁移器（`seaside-r15-perception`：`ema-tools/7 -> 8`）、`upgrade-friends.mjs --perception`、`service.mjs` 与全仓升级演练对齐 | `src/town-upgrade.mjs`、`src/town.mjs`、`scripts/upgrade-friends.mjs`、`plugin/workbenches/ema-friends/lib/service.mjs`、`scripts/rehearse-friends.mjs` | `ema_life_world` |
| **15-M1-D** | 百件大容器 / 多品类高密度房间自动化测试矩阵（`R15-P01 ~ R15-P08`）、`ema_qa` 独立只读审查与 `ema_ops` 受管上线核验 | `test/r15-perception-layer2.test.mjs`、`test/life-tools.test.mjs`、`test/tool-catalog.test.mjs`、`test/runtime.test.mjs`、全仓门禁 | `ema_qa` / `ema_ops` |

---

## 4. `15-M1` 视野感知验收准则（`R15-P01 ~ R15-P08`）

1. **`R15-P01`（自适应开放容器折叠与 `input.scene` 首屏瘦身）**：
   - 在同一房间同时放置少量开放容器（`<= 4` 件，如 2 本书）与高容量开放容器（如 `cupboard` 内置 40 种标准食材、`study-shelf` 内置 30 本书）时：
     - `<= 4` 件的小容器保持直展，行为便捷无退化；
     - `>= 5` 件的大容器内物品从默认 `observe()` 顶层 `items[]` 折叠，改为容器条目自身携带 `contentsSummary: { totalItems, categories, previewNames }`（不含隐蔽内部 `itemRef`）；
     - 即使房间总藏品突破 `70+` 件且角色手持 **`16+` 件物品**，默认 `observe()` Page 0 仍稳稳保留全部空间骨架与交互设施（出口/同伴/`facilities`/`sights` 优先于长 `inventory`），首屏体积较 Layer 1 平铺大幅下降且严守 `<= 12KB`。
2. **`R15-P02`（`observe(focus)` 粗粒度视觉焦点与零关键词雷达红线）**：
   - 调用 `observe({ focus: 'ingredients' })`、`observe({ focus: 'books' })`、`observe({ focus: 'facilities' })`、`observe({ focus: 'food_and_drink' })` 等限定枚举时，精确仅返回当前地点对应大类的可见条目并支持 `areaRef`/`nextAreaRef` 分页；
   - 传入自由关键词字符串（如 `focus: '草莓'`）或未定义枚举时，原生工具校验层（`validV8`）直接拒收，严守“不做全知搜索雷达”。
3. **`R15-P03`（`observe({ containerRef })` 与 `inspect(containerRef, category, pageRef)` 容器深入浏览）**：
   - 对已打开的 40 件食材木柜 / 30 本书书架调用 `observe({ containerRef })` 或 `inspect({ targetRef: containerRef, category, pageRef })`：
     - 可按类（如 `'ingredients'` / `'books'`）与翻页游标稳定浏览全部内部物品并拿到当轮合法 `itemRef`；
     - 拿到的 `itemRef` 可直接用于 `take` / `read` / `eat` / `drink` / `use`（烹饪），且 `read({ choice: 'voluntary' })` 通过 `shownItems` 严格校验“先展开看过该页，才算看见该书”；
     - 对同一容器连续执行多次 `put` 或从容器 `take` 时，每次成功回执均内嵌最新 `container` 状态与可用 `destinationRef`（容器放满则 `full: true` 且不再提供 `destinationRef`），串行复用新 `destinationRef` 连续放满多本书无需重跑 `observe()`。
4. **`R15-P04`（P03 光学/开关/权限绝对隔离不退化）**：
   - 当容器处于 **关闭状态（`opened = 0`）** 时：默认 `observe()` 绝不输出 `contentsSummary`（不泄露件数与分类）；`observe({ containerRef })` 返回 `NOT_AVAILABLE`；`inspect(closedContainerRef)` 仅返回外框（`opened: false`），带 `category`/`pageRef` 返回 `NOT_AVAILABLE`；
   - 当房间 **无光照（`lit = 0`）** 时：带 `focus` 或 `containerRef` 的 `observe` 返回 `visibility: 'limited'` 且物品/容器均为空，`inspect` 返回 `NOT_AVAILABLE`；
   - 他人私有容器与跨房间容器引用统一返回 `NOT_AVAILABLE`，零信息泄露。
5. **`R15-P05`（`world_observations` 作用域与 `EO-01` 前缀缓存兼容）**：
   - `world_observations` 为不同 `focus` / `containerRef` 写入隔离且可审计的 `scopeKey`；
   - 同稳态下连续调用 `observe()` 排序与输出逐字节确定，不击穿 `EO-01` 前缀缓存；`ema-tools/1..7` 所有历史测试与行为 100% 向后兼容。
6. **`R15-P06`（工具升代 `ema-tools/7 -> 8` 显式迁移与幂等恢复）**：
   - `seaside-r15-perception` 必须通过 `upgrade-friends.mjs --perception` 显式预览、加密备份与授权审批才将启用角色从 `ema-tools/7` 升至 `ema-tools/8`（严禁隐式扩权），结转记忆与暂停阅读书签无冲突，重跑幂等。
7. **`R15-P07`（零人设卡改动与全仓门禁）**：
   - `cards.json` / `cards.mjs` / `atori.json`、`people.profile`、`town_baselines` 零改动；全仓 `pnpm build`、`pnpm test`、`pnpm test:sdk`、`pnpm build:friends`、`pnpm test:town:browser`、`node scripts/rehearse-friends.mjs`、`pnpm docs:governance`、`ema_qa` 与 `ema_ops` 上线核验全通过。

8. **`R15-P08`（场景增量变化显著性 `sceneChanges` 与零泄露隔离）**：
   - 角色在同地有光环境下前后两次唤醒间，若有同伴进出、开放桌面增减可见物或开放容器占用变化，准确输出 `<= 3` 条精简 `sceneChanges` 线索；关闭容器内部、暗处（`lit = 0`）或未到访房间的变化严格零输出。
