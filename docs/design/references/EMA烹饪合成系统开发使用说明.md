# EMA 烹饪合成系统参考数据开发使用说明

**文档状态：参考说明 · 2026-12-20 · 配合 [EMA 设计哲学与架构原则](../设计哲学与架构原则.md)（P01–P05、P08）及 [第十三阶段开发指南](../../stages/rebuild/13-动态世界生态与工坊体验开发指南.md)（§5.2 `13-M3`，前置依赖 `13-M1.5` 统一实体内核）使用**

本文说明 `docs/design/references/` 目录下整理的三份《塞尔达传说：荒野之息》（BotW）烹饪参考文件，如何在 `13-M3`（`src/craft-recipes.mjs`、`src/material.mjs`、`src/world.mjs`）及后续生态扩展中直接提取使用。

---

## 1. 参考资产清单

| 文件 | 用途 | 适用阶段 |
| --- | --- | --- |
| `docs/design/references/ema-cooking-synthesis.json` | **主力开发提取文件**：已将 BotW 规则精简为 EMA 风格的“材料名称 + 材质标签（`tags`）+ 优先级公式（`formula`）”结构，内置海边小镇即用子集（`emaSeaside`）与全量 BotW 简化库（`botwSimplified`） | `13-M3` 直接提取 + 后续扩充 |
| `docs/design/references/botw-cooking-recipes.json` | 原始结构化备份（135 条原始优先级配方、149 种食材四级分类与恢复/时效数据、12 种效果与 4 步合成算法说明） | 核查原始细节与公式边界 |
| `docs/design/references/botw-cooking-zeldawiki.wikitext` | Zelda Wiki 机制全文备份（含明火烘烤、冷冻、温泉煮蛋、大成功机制等说明） | 未来新增环境加工（烤/冻）时参考 |

---

## 2. 核心设计思路：食谱学习与自由实验双轨并行

在原有 `13-M3` 指南中，“未命中配方一律返回 `INCOMPATIBLE`”会让角色在厨房面临不自然的“空气墙”。参考 BotW 改造后，烹饪系统采用以下三层结果：

1. **精确食谱（`tier: "signature"`，高恢复 + 温热舒适）**
   - 严格守住 **P03 / P08 知识隔离红线**：配方**绝不注入 `systemPrompt`**，也**不在 `inspect(灶台/茶壶)` 中剧透**。
   - 角色需通过 `read`《海边小厨实用食谱》、他人对话转述或留言板获取精确做法，才能稳定做出最高收益的精品料理（如 `热薄荷茶`、`海鲜烤饭团`、`香甜烤苹果`）。
2. **通用菜系公式（`tier: "category"`，中等恢复，自由试错空间）**
   - 角色即便没读过食谱，只要把风味兼容的可食用原料放入合适厨具（例如 `苹果 + 薄荷叶 + 水` 用茶壶煮，或 `奶油面包 + 苹果` 用灶台烤），系统通过**材质标签公式**确定性结算出一道合理家常菜（如 `花果草本热茶`、`果香烘烤点心`）。
3. **冲突兜底（`tier: "dubious"`，黑暗料理）**
   - 投入硬质异物（如海滩捡来的 `浅粉色扇贝壳`），或风味/厨具严重冲突（如用茶壶煮 `鱼干`、`蟹肉饭团 + 苹果` 混炒）时，**真实消耗材料**并产出低恢复、带负面味觉反馈的黑暗料理（`硬邦邦的奇怪锅物`、`奇怪的浑浊热汤`、`可疑的黑暗料理`）。
4. **物理非法输入（`rejectRules`，硬拒绝不消耗）**
   - 投入 `non_cookable` 物品（如《潮池手记》等书籍）、茶壶纯水空煮、无输入材料或超出 `inputRefs` 上限（`0..3`）时，直接返回 `INCOMPATIBLE` / `INVALID_ARGUMENT`，不扣减任何物品。

---

## 3. `ema-cooking-synthesis.json` 结构解读

`docs/design/references/ema-cooking-synthesis.json` 包含四个核心区块：

- `appliances`：声明当前小镇的两类 `cookware`（`kitchen-stove` 对应 `cook`；`tea-kettle` 对应 `brew` 且 `requireWater: true`）。
- `rejectRules`：在进入公式匹配前先执行的前置拒收条件（输入数量越界、`non_cookable`、茶壶缺水或仅有水、余量不足 `INSUFFICIENT_QUANTITY`）。
- `emaSeaside`：直接对齐 `plugin/workbenches/ema-friends/lib/seaside.json` 与 `13-M3` 规划物品的即用子集：
  - `materials`：9 组标准化材料（含 `aliases` 用于兼容历史命名映射，及扁平 `tags` 数组；`13-M1.5` 后优先由 `src/item-catalog.mjs` 的 `defId` 直接提供标准 `tags`）。
  - `recipes`：13 条按 `priority` 升序排列的合成公式。
- `botwSimplified`：149 种材料 + 135 条配方的通用标签公式库，供后续版本增加小镇食材时批量摘取。

---

## 4. 在 `13-M3` 代码中的落地步骤

### Step 1：把 `inputRefs` 解析为“权威原料 + `tags`”（`src/world.mjs` & `src/craft-recipes.mjs`）

在 `use(targetRef, affordanceRef, inputRefs)` 的同事务裁决内：

1. 将每个 `inputRef` 解析为当前持有人手中、当前地点地面或已打开容器内的可达 `world_entities`：
   - **基于 `defId` 与统一 `entity_consumables` 解析（`13-M1.5` 底座）**：优先按实体的 `defId` 从 `src/item-catalog.mjs` 读取静态 `tags`（并保留对 `emaSeaside.materials.aliases` 的名称兜底）；若该实体挂有 `entity_consumables`（如食物、饮水或采收食材），校验 `portions >= 1`；若属于单件非消耗物但命中可烹饪条目（如 `loot.pink_shell`），按单件（1 份）处理；若属于书籍等不可烹饪条目（如 `book.*`），赋予 `['non_cookable']`。
   - **盛水容器（同属 `world_entities` + `entity_containers` / `entity_portions`）**：对于挂有 `entity_portions` 且至少剩余 1 份水的水壶/杯子（如 `玻璃水壶`、`蓝杯`、`白杯`），直接视作含 `['water', 'liquid', 'potable']` 标签的水源，扣减 1 份 `entity_portions` 而不销毁容器本身。
2. 先执行 `rejectRules`：只要存在 `non_cookable`、数量不合法、茶壶缺水或仅有水、余量不足，立即返回拒绝码，零副作用。

### Step 2：纯确定性公式求值（严禁在内核调用 LLM）

按 `emaSeaside.recipes` 的 `priority` 从小到大顺序遍历，命中第一条即止。公式仅有 5 种极简规则（纯集合运算，无模型调用）：

```js
// 伪代码参考（与 docs/design/references/ema-cooking-synthesis.json 1:1 对应）
// mats = 解析后的输入原料列表（长度 1..3）
// allTags = mats 中所有 tags 的并集
// uniqueMats = 按标准材料 id 去重后的原料列表
for (const recipe of recipesSortedByPriority) {
  if (!recipe.appliances.includes(facilityId) || !recipe.affordances.includes(affordance)) continue;
  const f = recipe.formula;
  if (mats.length < f.minInputs || mats.length > f.maxInputs) continue;

  if (f.rule === 'any_tag' && f.requireTags.some(t => allTags.has(t))) return recipe;

  if (f.rule === 'kettle_with_clash'
      && f.requireTags.every(t => allTags.has(t))
      && f.anyForbiddenTags.some(t => allTags.has(t))) return recipe;

  if (f.rule === 'exact_tags') {
    const hasAll = f.allOf.every(t => allTags.has(t));
    const exactSet = uniqueMats.every(m => f.allOf.some(t => m.tags.includes(t)));
    if (hasAll && (f.allowExtraUnique || exactSet)) return recipe;
  }

  if (f.rule === 'subset_tags') {
    const hasAll = f.requireAll.every(t => allTags.has(t));
    const allowed = new Set(f.allowedTags);
    const subsetOk = mats.every(m => m.tags.every(t => allowed.has(t)));
    if (hasAll && subsetOk) return recipe;
  }

  if (f.rule === 'fallback') return recipe;
}
```

### Step 3：物权守恒与产物效果差异化（`src/material.mjs`）

1. **事务内守恒提交**：
   - 统一锁定并扣减每项输入原料的 `1 portion`（对统一 `entity_consumables` 扣减 `portions`，归零且非容器/非书则归档清理；盛水容器仅扣减 `entity_portions` 1 份）；
   - 创建产物 `world_entities` + `entity_consumables`（`defId`、`kind: output.kind`、`portions: output.portions`），写入唯一 `entity_origins` 与 `object.changed` 事实事件，保证零凭空复制且并发争用时仅 1 人成功。
2. **让角色“尝出好坏”（`entity_consumables` 反功利元数据）**：
   - 当前 `src/material.mjs` 与 `src/body-dimensions.mjs` 中 `eatRecovery = 1440`、`drinkRecovery = 1600` 为固定值。基于 `13-M1.5` 统一建立的 `entity_consumables` 字段（`recovery`、`quality`、`flavor`、`sensation`、`temperatureDelta`），旧记录为 `NULL` 时自动回退 `bodyRules` 原默认常量，**零破坏既有测试**。
   - 依 `13-M3` 反功利设计：正经食物（现成补给/`category`/`signature`）压缩恢复差（如 `1150~1500`）且**回执绝不暴露数字**，仅黑暗料理压低至 `100~150`；`eat`/`drink` 回执返回中立风味标签、连吃单调反馈与低温热食回暖，由角色自主决定好恶并经 `remember`/睡眠沉淀偏好。

### Step 4：防垃圾堆积清理出口（保护单地点 `LIMIT = 64` 与 `12KB` 分页）

`src/world.mjs` 对每个地点的直接可见地板物品和角色随身物品有 `LIMIT = 64` 上限（超出触发 `floorFull` / `handFull` 并推高 `observe` `12KB` 分页体积；容器内物品已自 `13-M1.5` 起脱离地面计数）。
由于自由实验会产生黑暗料理，建议同步二选一或组合提供轻量出口：
- 允许在 `cookware` 上开放受限清理用途（如 `use(stoveRef, 'discard', [itemRef])`，仅限清理手头/地面可消耗料理，直接原子删除残余 `portions` 并留证 `object.changed`）；
- 或者对黑暗料理保持 `portions: 1`，并在被食用 1 次后自动耗尽清理。

---

## 5. 如何从 `botwSimplified` 批量扩充新食材与新菜系

当后续版本通过 `seaside.json`、`restock`、`build` 或 `tide_drop` 引入牛奶、鸡蛋、蜂蜜、小麦、蘑菇、辣椒、南瓜、鲜肉等食材时：

1. **挑材料**：从 `botwSimplified.materials` 中查找目标食材，直接复用其精简后的 `tags`（忽略 `botw:` 前缀与 `effect:*` 魔法标签，或将 `effect:spicy` / `effect:chilly` 映射为 EMA 的温热/清凉感官反馈）。
2. **挑公式**：从 `botwSimplified.recipes` 中筛选不依赖游戏怪物设定（排除 `Critter` / `Monster Part` / `Monster Extract` / `Fairy`）且 `slots.length <= 3`（契合 `ema-tools/6` `inputRefs: 0..3`）的条目。
3. **转中文菜名与配置**：将筛选出的公式按 `priority` 插入 `src/craft-recipes.mjs` 的 `signature` 或 `category` 区间，补齐 `kind`（`food` / `water`）、`portions`、`recovery` 与中文感官 `feedback`；如需作为可学习的高级菜谱，把做法同步写入《海边小厨实用食谱》新书页即可。

---

## 6. 对 `R13-12` 验收用例的扩充建议

引入本套机制后，`13-M3` 指南中的 `R13-12` 可按以下 4 类断言验收：

1. **物理非法拒绝**：拿《潮池手记》泡茶、茶壶只放水不放料 → 返回 `INCOMPATIBLE`，原材料零消耗。
2. **自由试错与黑暗料理**：未读食谱的角色任意组合合法食材 → 可确定性产出 `category` 泛化料理或 `dubious` 黑暗料理；食用黑暗料理仅获极低恢复量并收到负面味觉回执。
3. **食谱知识隔离不变**：`systemPrompt` 与 `inspect(灶台/茶壶)` 均不暴露精确食谱；仅读过《海边小厨实用食谱》的角色 A 可稳定做出高恢复 `signature` 料理，未读过的角色 B 上下文中零配方泄露。
4. **并发与防溢出**：两名角色争用最后 1 份原料并发烹饪时仅 1 人成功；实验料理可消耗或清理，不导致地点触发 `LIMIT = 48` 堵塞。
