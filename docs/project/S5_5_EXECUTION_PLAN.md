# S5.5 执行台账｜世界丰度与日常物质底座（S8 核心提前）

- **日期 / 阶段：** 2026-12-16 · `S5.5` / `W4-Core`（Batch 1 立即实施，Batch 2 随后）
- **主责：** `ema_leader`
- **权威依据：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.9（§8.0、§8/S5.5）与 `产品核心理念.md`
- **设计红线：** 补齐功能地点、家庭容器、有限获取与消耗品、多本书与后续穿戴/简餐，但**不做 RPG 饥饿/口渴/热量数值条、不做自由货币经济、不做全图无上限堆砌**；保持 `MAX_L2_MENU_OPTIONS = 16` 与统一预算门禁零旁路。

---

## Batch 1（本批交付）：小镇功能地点 + 家庭容器 + 有限获取与消耗品 + 多本新书 + 线上激活

### 1.1 地点与能力扩展

| 地点 ID | 名称 | 归属 / 分区 | 双向连接 | 真实服务能力 / 可获物品（每日有限库存） |
|---|---|---|---|---|
| `corner-market` | 街角小市集 | `town_public` / `town` | `lighthouse-square` | `fresh-salmon`（新鲜三文鱼，每日 2 份）、`oolong-tea`（乌龙茶叶罐，含 4 泡）、`fresh-milk`（鲜牛奶，每日 2 盒），营业时段 07:00–21:00 |
| `town-park` | 街角公园 | `town_public` / `town` | `lighthouse-square`、`bookshop` | 林荫长椅休闲与户外阅读位（支持日光下阅读） |
| `midnight-bakery` | 深夜面包房 | `town_public` / `town`（已有/按需补齐） | `lighthouse-square` | `croissant`（牛角面包，每日 3 份）、`hot-cocoa`（热可可，每日 2 杯），营业时段 18:00–02:00（非时段或售罄真实拒绝） |
| `bookshop` | 街角书店 | `town_public` / `town`（已有） | `home-living-room`、`town-park` | 3 本独立可读新书：`book:seabreeze-essays`（《海风散文集》）、`book:star-atlas-notes`（《冬夜星图手记》）、`book:botanical-tea`（《植物与茶》），书架/店内可读、可带走 |
| `place-mxhq0052-d3c403`（及兼容别名 `seaside-cafe`） | 海边咖啡馆 | `region_spot` / `coast`（已有/按需补齐） | `lighthouse-square` | `pour-over-coffee`（手冲咖啡，每日 2 杯）、`strawberry-cake`（草莓蛋糕，每日 2 块） |
| `meadow-greenhouse` | 玻璃花房 | `region_spot` / `meadow`（已有/按需补齐） | `town-park` / `lighthouse-square` | `chamomile-sprig`（洋甘菊鲜花，每日 2 枝），可带回家插进客厅花瓶 |

### 1.2 家庭容器扩展（依托 `s5-household.ts` 槽位体系）

| 容器 ID | 地点 | 名称 | 类型 / 策略 | 容量 | 允许品类 |
|---|---|---|---|---:|---|
| `container:kitchen:fridge` | `kitchen` | 厨房冰箱 | `container_object` / `owner_only` | 10 | `ingredient`, `food`, `drink` |
| `container:study:bookshelf` | `study-desk` | 书房书架 | `container_object` / `owner_only` | 8 | `book` |
| `container:living:vase` | `home-living-room` | 客厅花瓶 | `container_object` / `owner_only` | 3 | `flower` |
| `container:living:entry-rack` | `home-living-room` | 玄关收纳架 | `place_surface` / `owner_only` | 6 | `wearable`, `umbrella`, `tool`, `book`, `food` |

### 1.3 通用属性组件与内核原语

1. **有限来源与获取（`acquire:<sourceItemId>`）**：
   - 店铺每日库存按当地日期（`Asia/Shanghai`）持久化在 `source_stock_ledger`（`world_id, source_id, day_date`），首次生成时按每日上限初始化，不依赖模型或文本；
   - `submitIntent({ actionId: "acquire:<sourceId>", ... })` 在短事务内检查：① 地点一致且无睡眠/禁用锁；② 营业时段（`opensHour`–`closesHour`）；③ 剩余库存 > 0；④ 角色持有槽位未超限（默认持有上限放宽至 5 件以免带新书+食材即卡手）；扣减库存 1 次并原子生成唯一 `itemId` 放入角色持有位，写入 `item_ledger`、`committed_events`、`effect_evidence` 与 `commit_receipts`；
   - 关门（`SOURCE_CLOSED`）或售罄（`SOURCE_SOLD_OUT`）均返回结构化拒绝码与自然原因，不生成库存，也不阻碍正常聊天。
2. **消耗品与份数（`use:eat` / `use:drink` / `use:arrange_flower`）**：
   - `world_items.quantity`（或 `servings`）表示剩余可用份数；每次执行 `use:eat` / `use:drink` 扣减 `1` 份，写 `item_used` 权威事件；当份数降至 `0` 时，将 `world_items.lifecycle = 'consumed'` 并从 `item_placements` 释放占用（不再虚占容器容量）；
   - `use:arrange_flower` 将花枝放入/留在花瓶并记录赏花事件；不引入饥饿/口渴/心情条。
3. **多本可读物通用化（`s5-reading.ts` + `s5-claims.ts`）**：
   - 取消 `readingProgress` 对 `item:short-story-book` 的硬编码名称映射，按书目实际 `name` 汇报阅读进度；
   - 支持已获取的真实可读物与消耗品进入 `s5-claims.ts` 授权事实验证集合（无来源/未获取依然 100% 拦截）。
4. **线上激活（`ema_ops` 安全窗口）**：
   - 备份线上 `world-kernel.sqlite` 后，显式执行 `migrateLegacyShortStoryBook({ dryRun: false })`、`installHousehold({ personaId: 'atori', dryRun: false })` 与 `installAbundanceBatch1({ personaId: 'atori', dryRun: false })`，并打开 `s5_item_writes=0`、`s5_reality_projection=0`，核验前后基线无损。

### 1.4 Batch 1 验收清单

- [x] 隔离单测覆盖：市集/面包房营业时段与售罄拒绝、双进程/幂等并发争抢最后 1 份货源、`acquire` → 放入冰箱/书架 → `use:eat`/`use:drink` 份数递减至 `consumed` 释放槽位、多本书独立阅读进度与夜间照明规则、无来源宣称继续拦截；
- [x] `MAX_L2_MENU_OPTIONS = 16` 在新增地点与物品后全房间均不超过上限且保留有效核心选项；
- [x] 全工作区 `build` / `typecheck` / `test` 与 S5 G1 回归全通过（`ema_qa` GO：P0=0, P1=0, P2=2）；
- [x] 线上备份、`@local/ema-beta v0.8.1` 发布与 S5+S5.5 Batch 1 底座激活完成（待 `:7364` 重启刷新内存路由后全量接口生效）。

---

## Batch 2（已完成交付 · `@local/ema-beta` `v0.8.2`）

- [x] **天气/温度延迟计算（0 模型轮询）**：`evaluateWorldWeather` 与 `evaluateBeverageTemperature`（`hot` ≤30m / `warm` 30–90m / `cool` >90m）纯查询投影。
- [x] **穿戴与雨具（W5）**：新增 `container:study:wardrobe` 卧室衣柜与 3 件穿戴/雨具（浅米色风衣、厚针织开衫、透明长柄雨伞），支持 `actor_worn` 单外衣槽位、`wear:`/`takeoff:`/`use:open_umbrella`/`use:close_umbrella`，户外移动注入雨天/冷风真实感知。
- [x] **极简生活配方（W6）**：`craft:recipe:hot-tea`、`craft:recipe:pan-seared-salmon`、`craft:recipe:warm-milk` 在 `kitchen` 原子扣料并产出唯一成品，缺料零扣料返 `MISSING_INGREDIENTS`。
- [x] **街角市集 / 街角公园加载修复**：`GET /kernel/world-scene` 清洗模板脏 `kernel_interact` 控件，`world-stage.ts` 修复动态列表未就绪时的 `selectMap()` / `renderTabs()` 切换与跨角色缓存校验，独立 QA GO（P0=0, P1=0, P2=2）。
