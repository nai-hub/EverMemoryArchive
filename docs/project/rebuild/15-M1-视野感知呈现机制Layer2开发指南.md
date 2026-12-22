# 第十五阶段 `15-M1` 专项 · 视野感知的呈现机制 Layer 2 开发指南（原 `14-M5` 并入 `15-M1` 同版交付）

**文档状态：`15-M1` 专项（原 `14-M5` 并入 `15-M1` 同版交付）开发实施指南待审（前置依赖 `13-M2` Layer 1 与 `14-M4`） · 2026-12-22 · 对应 [15-M1 视野 Layer 2 计划](15-M1-视野感知呈现机制Layer2开发计划.md)、[第十五阶段开发计划](15-人类行为仿真演进开发计划.md)、[第十五阶段开发指南](15-人类行为仿真演进开发指南.md) 与 [L0 v1.3](../../../EMA正式版/设计哲学与架构原则.md)**

本指南面向 `ema_runtime`、`ema_life_world`、`ema_qa` 与 `ema_ops`，提供 `15-M1`「视野感知 Layer 2」部分（与 [第十五阶段开发指南](15-人类行为仿真演进开发指南.md) 中的低摩擦具身改造同版实施）的精确源码落点、数据结构契约、算法细节与验证用例。

> **核心边界**：新增 `ema-tools/8`（仅扩展 `observe` 与 `inspect` 可选参数，保持 `ema-tools/1..7` 100% 向后兼容）、严守 P03 光学与未打开容器零泄密原则、不做自由字符串关键词雷达、零人设卡修改。

---

## 1. 源码落点与模块分工

| 模块 / 文件 | 负责成员 | 具体改动要点 |
| --- | --- | --- |
| `src/life-tools.mjs` / `src/tool-catalog.mjs` | `ema_runtime` | ① 新增 `perceptionCatalogVersion = 'ema-tools/8'`（`lifeV8Definition` / `validV8`）；② `observe` 增可选 `focus`（有限视觉大类枚举）与 `containerRef`；③ `inspect` 增可选 `category`（有限大类枚举）与 `pageRef`；④ `put` 工具说明补充「同容器切勿单轮并行多次 `put`，应使用回执刷新后的 `destinationRef` 依次放入」；⑤ 校验并同步更新 `toolCatalogDigest`、`configuredToolPolicy`、`trimToolResult` |
| `src/runtime.mjs` / `src/core.mjs` / `src/town-identity.mjs` / `src/town-room.mjs` | `ema_runtime` | ① `runtime.mjs` `catalogRank` 纳入 `ema-tools/8`（rank = 8，允许 `ema-tools/7 -> 8` 显式迁移，禁逆向降级）；② `core.mjs` `perceptionV8` 串联继承 `culinaryV7 -> ecologyV6 -> bionicMemory -> chatV4 -> lifeV3 -> lifeV2`（保 `EO-01` 与 `14-M1/M2` 瘦身）；③ `rememberPage` 扩展支持从 `observe` 及 `inspect` 容器浏览页登记 `itemRef` 至 `shownItems`；④ `basePrompt` 补充容器连续 `put` 串行复用新 `destinationRef` 提示 |
| `src/item-catalog.mjs` | `ema_life_world` | ① 定义权威的粗粒度视觉分类表 `VISUAL_FOCUS_GROUPS` 与映射函数 `visualCategoryOf(defId, template)`；② 统一提供分类标签与排序键 |
| `src/object-rules.mjs` | `ema_life_world` | ① 实现 `perceptionV8` 下的自适应容器折叠（`<= 4` 直展 / `>= 5` 收敛为 `contentsSummary`：`totalItems`, `categories`, `previewNames`），严格门控 `lit && opened && usable`；② 向 `world.mjs` 提供按 `containerId` / `focus` 过滤提取容器内部实体列表与 `inspect` 容器目录分页的只读查询接口；③ `put` 放入容器或 `take` 从开放容器取出提交后，计算最新占用与容器 `revision + 1`供回执签发新 `destinationRef` |
| `src/world.mjs` / `src/material.mjs` | `ema_life_world` | ① `trustedContext` 推导 `perceptionV8`（`material.mjs` 同步纳入 `perceptionCatalogVersion`）；② `perceptionV8` 默认 `observe()` 将 `facilities`/`sights` 置于 `inventory` 之前，确保长背包不挤出设施；③ `observe(s, observedAt, areaRef, options)` 支持 `focus` 与 `containerRef` 过滤分页及折叠呈现；④ `inspect` 支持开放容器目录与 `(category, pageRef)` 分页；⑤ `put`/`take` 容器回执内嵌刷新后的 `container` 与 `destinationRef`；⑥ `observation()` 将 `focus`/`containerId` 锚定到 `world_observations.scopeKey` |
| `src/town-upgrade.mjs` / `src/town.mjs` / `scripts/upgrade-friends.mjs` / `plugin/.../service.mjs` / `scripts/rehearse-friends.mjs` | `ema_life_world` | ① 新增 `seaside-r15-perception` 显式升级（`ema-tools/7 -> 8`）与 `--perception` 预演暂存；② `rehearse-friends.mjs` 新增 `rehearsePerceptionUpgrade`；③ `service.mjs` 新建世界默认使用 `perceptionCatalogVersion` |
| `EMA正式版/docs/contracts/具身工具接口契约.md` | `ema_runtime` | 同步更新 `observe` 与 `inspect` 参数语义说明（在 `15-M1` 实施阶段同步修订） |
| `test/r15-perception-layer2.test.mjs` | `ema_qa` / `ema_life_world` | 覆盖 `R15-P01 ~ R15-P08`（百件容器折叠、焦点观察、容器深挖、关闭/暗处零泄密、`shownItems` 校验、`EO-01` 稳定性与 `ema-tools/7 -> 8` 迁移） |

---

## 2. 关键设计与契约细节

### 2.1 粗粒度视觉大类与映射规则（`src/item-catalog.mjs`）

严禁自由关键词搜索，仅定义固定视觉大类常量（与工坊人类视角对齐）：

```js
export const VISUAL_FOCUS_VALUES = Object.freeze([
  'all',
  'people',
  'exits',
  'facilities',
  'sights',
  'books',
  'food_and_drink',
  'ingredients',
  'vessels_and_tools',
  'plants_and_decor',
]);

export const CONTAINER_CATEGORY_VALUES = Object.freeze([
  'books',
  'food_and_drink',
  'ingredients',
  'vessels_and_tools',
  'plants_and_decor',
]);
```

各物理 `category`（`getDef(defId)?.category`）到视觉大类的确定性归属：
- `'book'` → `'books'`（书籍）
- `'food'`, `'water'` → `'food_and_drink'`（食物与饮水）
- `'ingredient'` → `'ingredients'`（烹饪食材）
- `'vessel'`, `'storage'`, `'panel'` → `'vessels_and_tools'`（器皿、收纳与开合窗）
- `'plant'`, `'item'`, `'solid'` 或未分类 → `'plants_and_decor'`（植物与日常物件）

> 说明：仅 `defId` 与静态 `category` 决定归类，不读取隐藏或数据库元数据，保证 **100% 确定性与零缓存抖动**。

---

### 2.2 自适应开放容器折叠机制（`src/object-rules.mjs` & `src/world.mjs`）

在 `s.viewer.perceptionV8 === true` 且未指定 `containerRef` / `focus` 的默认 `observe()` 全貌模式下：

1. **前置光学与权限门槛**：
   - 仅当 `s.lit === true`、`container.opened === 1` 且 `usable(container, who)` 时，容器内部才参与判断；
   - **关闭容器（`opened === 0`）**：完全不生成 `contentsSummary`，内部物品绝对不可见。
2. **折叠阈值（`FOLD_THRESHOLD = 5`）**：
   - 统计每个顶层已打开容器（含 `storage` 容器及 `shelf` 书架）内部当前实际可用（`portions > 0` 或非消耗品）的直接/嵌套物品数量 `N`；
   - 若 `N < 5`（即 `1..4` 件的小型容器）：维持 Layer 1 直展，其内部物品带 `inside: container.name` 直接进入 `s.items`，不附带 `contentsSummary`（保留小场景一次拿取的顺滑体验）；
   - 若 `N >= 5`（大容量书架/食材木柜）：
     - 将该容器内部物品**从顶层 `s.items` 移入 `s.foldedContainers.get(container.id)`**（不进入默认 `observe()` 的顶层 `items[]`）；
     - 在该容器自身在 `facilities`（如 `study-shelf`）或 `items`（如 `cupboard` / `wooden_chest`）的展示对象上附带：
       ```json
       {
         "contentsSummary": {
           "totalItems": 32,
           "categories": [
             { "category": "ingredients", "label": "烹饪食材", "count": 26 },
             { "category": "food_and_drink", "label": "食物与饮水", "count": 6 }
           ],
           "previewNames": ["茉莉花茶", "新鲜薄荷叶", "红富士苹果"]
         }
       }
       ```
     - **`previewNames` 规则**：按 `(salienceTier, name, id)` 取前 `3` 个名称，**故意不附带 `itemRef`**，避免绕过展开动作直接操作未看清的底层物品；
     - **当 `focus` 已指定为具体物品大类（如 `focus: 'ingredients'`）时**：若未传 `containerRef`，则展开当前地点地面与**已打开容器内**命中该大类的物品并正常分页（相当于“我在厨房里定睛找所有看得到的食材”），若传了 `containerRef` 则只看该容器内。

---

### 2.3 `observe` 与 `inspect` 的工具 Schema（`src/life-tools.mjs`）

```js
// ema-tools/8: perception Layer 2 (coarse visual focus & open container browsing)
const visualFocusEnum = action(
  'all', 'people', 'exits', 'facilities', 'sights',
  'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor'
);
const containerCategoryEnum = action(
  'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor'
);

const v8Extended = new Map([
  ['observe', object({
    areaRef: ref,
    focus: visualFocusEnum,
    containerRef: ref,
  }, [])],
  ['inspect', object({
    targetRef: ref,
    category: containerCategoryEnum,
    pageRef: ref,
  }, ['targetRef'])],
]);
```

- **合法性约束（`validV8`）**：
  - `observe`：`areaRef`、`focus`、`containerRef` 均为可选；其余 `validV7` 保持不变；
  - `inspect`：`targetRef` 必填，`category` 与 `pageRef` 可选。
- **语义解析约束（`src/world.mjs`）**：
  - `observe({ containerRef })`：
    1. 若 `!s.lit` → 返回带 `visibility: 'limited'` 的受限空视图（不暴露容器状态）；
    2. 在当前地点可用实体中查找 `containerRef`（支持 `storage` 的 `itemRef` 或 `shelf` 的 `facilityRef`）；
    3. 若找不到、未打开（`opened !== 1`）或 `!usable(container, who)` → 返回 `null`（映射为 `NOT_AVAILABLE`，与不存在同态）；
    4. 过滤出该容器内物品（若同时传 `focus` 再按大类过滤），复用 `12KB` / `pageSize=16` 分页，cursor 绑定 `['container-page', binding, container.id, i]`，返回 `{ status: 'observed', source: 'world', scope: 'container', container: { name, targetRef, totalItems }, items, areaRef, nextAreaRef?, pages? }`。
  - `inspect({ targetRef, category?, pageRef? })`：
    1. 若 `targetRef` 指向非容器目标，且传了 `category` 或 `pageRef` → 返回 `{ rejected: 'INVALID_ARGUMENT' }`；
    2. 若 `targetRef` 指向**关闭容器（`opened === 0`）**：
       - 不传 `category`/`pageRef`：仅返回基础外框 `{ kind, name, opened: false, capacity, ... }`，无 `contents`/`categories`；
       - 传 `category` 或 `pageRef`：返回 `null`（`NOT_AVAILABLE`）；
    3. 若 `targetRef` 指向**已打开容器（`opened === 1` 且 `!s.lit === false`）**：
       - 统计 `totalItems` 与 `categories`；
       - 按 `category`（若提供）过滤并用 `pageSize = 8`（`INSPECT_CONTAINER_PAGE_SIZE = 8`）切页，用 `s.ref('inspect-page', container.id, container.revision, category ?? 'all', pageIdx)` 生成 `pageRef` 与 `nextPageRef`；
       - 返回 `{ kind, name, opened: true, capacity, occupied, totalItems, categories, items: pageItems, pageRef, ...(nextPageRef && { nextPageRef }) }`，其中 `pageItems` 每项均含当轮有效 `itemRef` 与完整 `describe` 信息。

---

### 2.4 `core.mjs` `rememberPage` 与 `world_observations` 审计闭环

1. **`src/core.mjs` `rememberPage`**：
   - `observe`（含 `focus` / `containerRef`）：继续登记 `page.items` 与 `page.inventory` 的 `itemRef` 至 `shownItems`；
   - `inspect`（当 `visible?.opened === true && Array.isArray(visible?.items)`）：同步登记 `visible.items` 中的 `itemRef` 至 `shownItems`，使得角色先 `inspect(openShelfRef, 'books')` 浏览书架某一页看到《潮池手记》后，可直接调用 `read({ itemRef, choice: 'voluntary' })` 而无需重复再调一次 `observe`。
2. **`src/world.mjs` `observation()`**：
   - 锚点数组从 `['local-v1', ...]` 升级或附带 `[view.scope ?? 'local', view.focus ?? null, containerId ?? null]`（仅当传入 `focus` / `containerRef` 时附加，普通默认 `observe()` 保持原 `local-v1` 锚点字节完全不变，兼容既有 `G16` 测试！）。

---

### 2.5 Page 0 设施优先与容器回执自刷新（解决长背包挤出与并发 `put` 失效）

1. **Page 0 分组顺序调整（`src/world.mjs`）**：
   - 在 `s.viewer.perceptionV8 === true` 时，`observe()` 构建 `lists` 的顺序调整为：
     `destinations` → `actors` → `facilities` → `sights` → `invitations` → `jointActivities` → `inventory` → `items`；
   - `ema-tools/1..7` 保持原有顺序不变，确保历史测试零退化；
   - 效果：即使用户/角色背包携带 `16` 件以上物品，Page 0（`pageSize = 16`）仍会优先容纳全部 `destinations`、`actors` 与 `facilities`（书架、炉灶、茶具、灯具、床铺），再切入 `inventory`，彻底避免“拿着 19 件东西就看不见身边书架”的问题。
2. **`put` / `take` 容器操作回执自刷新（`src/object-rules.mjs` & `src/world.mjs`）**：
   - 当 `put` 将物品放入某开放容器（`storage` 实体或 `shelf` 设施），或 `take` 从某开放容器取出物品时（且处于 `c.perceptionV8`）：
     - 在已更新 `other.revision = beforeDestRevision + 1`（或 `parentContainer.revision + 1`）并写库后，计算当前占用 `occupied = slots(container.id)` 与 `capacity`；
     - 签发容器刷新后的 `targetRef`（设施为 `facilityRef`，收纳柜为新 `itemRef`）以及（当 `opened === 1 && occupied < capacity` 时）最新 `destinationRef = s.ref('storage', refreshedTargetRef)`；
     - 将其附着到回执 `visible.container`（以及当未满时在顶层附带 `destinationRef` 方便模型直接沿用）：
       ```json
       {
         "status": "committed",
         "action": "put",
         "item": "《二次元圣地与街头美食指南》",
         "place": "海边小屋 · 书房",
         "destinationRef": "<refreshed_destinationRef_if_not_full>",
         "container": {
           "name": "公共书架",
           "kind": "facility",
           "occupied": 2,
           "capacity": 8,
           "full": false,
           "destinationRef": "<refreshed_destinationRef_if_not_full>"
         }
       }
       ```
     - 若放入后 `occupied >= capacity`，则设 `full: true` 且**故意省略 `destinationRef`**，提醒模型该容器已满，不要再继续塞入。
3. **工具文案与系统提示防并发放物（`src/life-tools.mjs` & `src/core.mjs`）**：
   - `ema-tools/8` 中 `put` 描述补充：`连续往同一容器/书架放入多件物品时，请勿在单轮并行调用多次 put；每次放入成功后请使用回执返回的新 destinationRef 再放下一件。`
   - `core.mjs` `basePrompt` 在 `take` 新 `itemRef` 提示旁同步补充：`连续往同一容器 put 物品时，勿同轮并发多次 put，应逐一使用回执中刷新后的 destinationRef。`

### 2.6 场景增量变化显著性线索（`world.mjs` & `core.mjs`）

1. **只读可见指纹比对（严禁直接扫描后台全量 DB 状态）**：
   - 每次角色在 `lit === true` 环境下完成一轮 `context()`/`observe()`，于内存/轻量本地状态保存该角色当轮**实际可见**的精简指纹（`placeId`、`actorIds`、桌面/已打开容器的可见实体名称及状态摘要）；
   - 下次唤醒仍处于同一 `placeId` 且 `lit === true` 时，比对新旧两份可见指纹，生成最多 3 条只读短线索（如 `同伴进入: 苍井玲`、`新增可见物: 温热薄荷茶`、`状态变化: 陶土茶壶`），由 `buildStimuliContext` 写入 `focalText` 动态区（置于静态 `basePrompt` 之后，零破坏 `EO-01` 缓存）。
2. **P03 零泄露铁律**：
   - 若 `s.lit === false`、角色刚跨房间移动、或对象位于 `opened === 0` 容器内，直接清空/跳过增量比对，不输出任何变化提示。

---

## 3. 重点验收测试用例设计（`R15-P01 ~ R15-P08`）

| 用例 | 建议测试文件 | 验证重点 |
| --- | --- | --- |
| **`R15-P01`** | `test/r15-perception-layer2.test.mjs` | 同房放 2 本书小架 + 40 食材大木柜 + 30 本书大书架 + 角色手持 18 件物品：小架直展，大柜/大架自动折叠出 `contentsSummary`（含正确 `totalItems`、`categories`、`previewNames` 且无 `itemRef`），Page 0 优先保留全量 `destinations`/`actors`/`facilities`/`sights` 不被长 `inventory` 挤出且 `<= 12KB` |
| **`R15-P02`** | `test/r15-perception-layer2.test.mjs` | `observe({ focus })` 按 `ingredients`/`books`/`facilities`/`food_and_drink` 精确过滤与分页；自由搜索词（如 `'草莓'`）被 `validV8` 拒绝 |
| **`R15-P03`** | `test/r15-perception-layer2.test.mjs` | `observe({ containerRef })` 与 `inspect({ targetRef, category, pageRef })` 多页浏览 40 食材与 30 本书，拿到的 `itemRef` 成功 `take`/`read`/`use`；未展开前 `read({ choice: 'voluntary' })` 仍被 `shownItems` 拦下；连续 `put`/`take` 容器回执返回刷新后的 `destinationRef` 与 `container.{occupied,capacity,full}`，满容时不输出 `destinationRef` |
| **`R15-P04`** | `test/r15-perception-layer2.test.mjs` | `opened=0` 关闭容器零 `contentsSummary`、零 `categories`、拒绝 `observe(containerRef)` 与带参 `inspect`；`lit=0` 暗处仅返回 `visibility: 'limited'`；私人/跨房间容器返回 `NOT_AVAILABLE` |
| **`R15-P05`** | `test/r15-perception-layer2.test.mjs` | `world_observations` 作用域精确区分；稳态排序零抖动不破坏 `EO-01` 前缀；`ema-tools/1..7` 历史调用行为零退化 |
| **`R15-P06`** | `test/r15-perception-layer2.test.mjs` & `scripts/rehearse-friends.mjs` | `seaside-r15-perception` 显式升级（`ema-tools/7 -> 8`）结转记忆/暂停书签无冲突且重跑幂等，无隐式授权 |
| **`R15-P07`** | 全仓门禁 | 零人设卡改动、`pnpm build`/`pnpm test`/`pnpm test:sdk`/`pnpm build:friends`/`pnpm test:town:browser`/`rehearse-friends`/`docs:governance`/`ema_qa`/`ema_ops` 全通过 |
| **`R15-P08`** | `test/r15-perception-layer2.test.mjs` | 同房亮处连续唤醒间精确投影 `<=3` 条 `sceneChanges`（同伴进出、新增桌面物、开放容器变化）；关柜内部/暗处/跨房间变化严格零泄露 |
