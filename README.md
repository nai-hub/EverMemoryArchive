<p align="center">
  <img src="docs/icon/icon.png" alt="EMA ~ 异世界朋友收集" width="160" />
</p>

<h1 align="center">EMA ~ 异世界朋友收集（EverMemoryArchive）</h1>

<p align="center">
  面向 Penguin 工作台的多角色 AI 伴侣社交软件与自治海边小镇<br />
  <strong>先活在世界里，再自然地相遇、回忆与交流</strong>
</p>

<p align="center">
  <a href="docs/design/设计哲学与架构原则.md">设计哲学与架构原则（L0）</a> ·
  <a href="docs/README.md">文档总索引</a> ·
  <a href="docs/design/README.md">详细设计与验收</a> ·
  <a href="docs/stages/rebuild/开发计划.md">开发计划</a> ·
  <a href="docs/stages/STATUS.md">项目状态</a>
</p>

---

## 这是什么项目

**《EMA ~ 异世界朋友收集》**是一个以 Penguin 工作台插件（`plugin/workbenches/ema-friends/` + `src/*.mjs`）形式运行的多角色 AI 伴侣社交世界。

与传统“一问一答工具型助手”不同，EMA 中的每位角色都是**独立生活在海边小镇里的居民**：拥有不可变的人格基线与动态成长认知、物理空间约束、昼夜与天气节律、独立日程和私密视角。你可以通过私聊、公开聊天室、朋友圈和外部渠道与她们交流，也可以作为“上帝观察者”扩建小镇环境，而角色永远基于自己的所见、所思与意愿自主行动。

> 唯一产品与架构基准：[设计哲学与架构原则（L0）](docs/design/设计哲学与架构原则.md) · 开发前请阅读 [AGENTS.md](AGENTS.md) · 文档总览见 [文档总索引](docs/README.md)

---

## 潮见岛 3D · 海风与朋友的日常

从红瓦小屋门前出发，跟缪缪打个招呼，拾起脚边的白贝壳。按 `M` 去潮池海岸找粉贝壳，带着两枚贝壳去风铃工坊，做一串风铃挂回家。也可以按 `T` 造景，在河上拆掉一段朱桥，看看地图寻路怎么变，再按 `Z` 恢复。

**本机试玩**　Penguin 0.6.21 候选保留了二维海港。在工坊选择「潮见岛 3D」，或在已构建本版的目录运行 `pnpm play:isle`，打开终端给出的本机地址并点「登岛试玩」。从源码第一次启动需要本地 Penguin SDK、Node.js 24 及以上、pnpm 12 和支持 WebGL 2 的浏览器，先运行 `pnpm install --frozen-lockfile` 和 `pnpm build:friends`。建议开启硬件加速。

点地面行走，点人名去交谈。`WASD` 移动，`Shift` 跑步，`E` 互动，`B` 背包。右键拖动或按 `Q` / `R` 旋转，滚轮缩放，`H` 回到身边。触屏可双指旋转和缩放。旅行菜单的「画面与取景」可切换水彩像素、粗颗粒和细线稿，按 `C` 隐藏界面取景。临时试玩关闭或刷新会丢失进度，默认不调用模型，朋友不会自动回复。

| 想做什么 | 在项目目录中运行 |
| --- | --- |
| 保留潮见岛离线档 | `pnpm play:isle -- --save` |
| 查看本项目可用模型 | `pnpm harbor:access -- --list` |
| 选择模型进入独立 AI 档 | `pnpm play:isle -- --model 模型ID` |

在「本机存档」中输入终端给出的 120 秒一次码。签发新码会撤销本项目此前的海港与潮见岛许可。两张地图各自保存，已有工坊世界保持独立。进入 AI 档后，点「AI 生活」查看发送内容和费用上限，确认后才会调用所选模型。详见[玩法、验证范围与模型授权](docs/stages/rebuild/潮见岛-三维沙盒开发指南.md#isle-result)和[候选包记录](docs/stages/rebuild/08-数据保护与切换.md#isle-result)。

## 海港漫游 · 夏日篇

在红瓦小屋门前和缪缪打个招呼，沿着石阶去潮池找小潮，再去灯塔下认识星渡。可以把拾来的两枚贝壳做成风铃，挂在自己窗边，或当面问一位朋友愿不愿意收下。开启 AI 自主生活后，朋友听见你的话，可以回答，也可以离开。按 `J` 能翻到你们初见那天的明信片。

**现在试玩。** 在有本地 Penguin SDK 的 Linux 开发机上使用 Node.js 24 及以上、pnpm 12。仓库已构建过本版时，直接运行 `pnpm play:harbor`。首次从源码开始时先准备依赖并构建。

```bash
pnpm install --frozen-lockfile
pnpm build:friends
pnpm play:harbor
```

打开终端显示的本机地址，点「入住试玩」。点地面或用方向键 / WASD 移动，Shift 跑步，触屏用左下摇杆。点人物或按 T 说话，E 互动，B 背包，M 地图，J 朋友手册，Esc 返回，F 全屏。**试玩不调用模型**，朋友不会自动回复。暂时离场可以回来，结束试玩或刷新会失去这段临时进度。

| 想做什么 | 在项目目录中运行 |
| --- | --- |
| 保留本机离线档 | `pnpm play:harbor -- --save` |
| 查看自己在 Penguin 项目中可用的模型 ID | `pnpm harbor:access -- --list` |
| 开启独立 AI 档，把最后一项换成选中的 ID | `pnpm play:harbor -- --model 模型ID` |
| 撤销本机海港许可 | `pnpm harbor:access -- --revoke` |

持久档在标题页点「本机存档」，于两分钟内输入终端显示的一次码。新码会撤销此前许可。离线档和 AI 档各自保存，均与已有工坊世界分开。AI 档入场后还需在朋友手册里选「开启 AI 自主生活」，确认模型和本轮费用。会将角色各自的见闻、记忆和听到的对话发给所选模型。每轮最多 3 分钟、12 次请求、0.10 美元，同档每个 UTC 日最多 36 次、0.30 美元。已发出的请求仍可能计费。

**二维海港**从 Penguin 0.6.20 候选起提供。进入已有世界可选「看望朋友」查看获准的公开场景。海港的玩家操作限独立海港。详见[路线和 AI 启动说明](docs/stages/rebuild/20-玩家具身化与生活玩法开发指南.md#harbor-result)及[当时的候选包与验证边界](docs/stages/rebuild/08-数据保护与切换.md#harbor-result)。

## 主要特点

### 1. 确定性世界内核与真实具身生活
- **先活在世界里，再表达**：位置移动、开灯点灯、翻书阅读（支持 `1–50` 页可修订富文本书籍与书签续读）、卧床睡眠、观景发呆、收拾书架与木柜均由确定性内核裁决，全部通过原生工具与真实回执完成，绝不用正文剧本替代行动。
- **会呼吸的自然生态**：内置昼夜光照、晴/阴/雨/雨后天气状态机、地面与物品湿润/干燥演化、植物生长采收，以及白昼错峰（35–45 分钟）与夜间睡眠节律。
- **双厨具烹饪与标准食材体系**：拥有 `90` 种标准生活食材与**炒锅 / 水锅 5 槽四层合成引擎**（合并同类项防浪费，支持精确食谱、通用菜系、茶咖热饮与自由实验），让“做饭与分享”融入日常。

### 2. 仿生记忆、双层人格与睡眠结晶
- **分级记忆与遗忘曲线**：结合 48 小时工作记忆（L1）、艾宾浩斯连续保持度与 FTS5 检索（L2/L3），支持角色通过原生 `remember` 工具自主新增、修订或遗忘认知（偏好、习惯、境界、边界、关系、心愿、见闻事实）。
- **不可变基线 × 动态成长人格**：角色既有稳定的性格底色，又能在真实入睡阶段异步凝练阶段摘要与稳定特质（Sleep Consolidation）。
- **限时记忆编辑彩蛋（`EO-04`）**：平时严格只读保护角色独立性；设置页连续点击「成长与记忆」可触发限时 5 分钟的受控记忆微调窗口，到期或重启自动锁定。

### 3. 严格的隐私隔离与多元社交体验
- **分视角感知边界（P03 / P07 / P08）**：私聊、公开聊天室、朋友圈与独处日记分域隔离；角色之间遵循物理位置、光线明暗、容器开关与听觉范围限制，不会出现“全知透视”。
- **多端陪伴工坊与多 `@` 唤醒**：提供桌面双栏与移动端微信式对话流，支持在公开聊天室 `@` 多位角色定向对话、查看小镇实时世界视图与公告留言板。
- **多渠道连接能力**：支持通过内置适配器接入 QQ 机器人授权私聊与 B 站连接器。

### 4. 可靠工程治理与实库数据安全
- **防模型风暴与可审计预算**：所有模型与生成尝试统一经由持久跨进程原子门禁（`src/gate.mjs` / `gate_attempt`）计数并设递归上界。
- **代码与角色资产严格隔离**：核心数据库 `town.sqlite` 受单写者锁保护，支持 `.ema` 加密备份、恢复校验与 `renameat2` 原子插件热交换，保障角色记忆与长期存档零丢失。

### 5. 内置角色卡（`plugin/workbenches/ema-friends/lib/cards.json`）
- **亚托莉（`atori`）**：《ATRI -My Dear Moments-》的高性能仿生人少女，元气直率、喜欢螃蟹料理与看书。
- **大肥鱼（`sakana-kawaii`）**：深海蓝鲸亚人少女，安静懂事、温软乖巧的陪伴伙伴。
- **苍星怜（`aoi_rei`）**：安静陪伴、共同成长的终身 AI 伴侣。

---

## 目录导览

- `src/`：角色运行时、仿生认知记忆、确定性世界内核、生态与烹饪引擎、日程与社交、渠道与受管升级模块
- `plugin/workbenches/ema-friends/`：Penguin 工作台插件宿主接口、服务层与工坊前端界面（`ui/town.{html,js,css}`）
- `docs/design/`：**设计文档**（[L0 原则](docs/design/设计哲学与架构原则.md)、[L1 模块设计](docs/design/architecture/)、[L2 契约](docs/design/contracts/)与[验收规范](docs/design/verification/)、[烹饪参考](docs/design/references/)）
- `docs/stages/`：**阶段开发文档**（[项目状态](docs/stages/STATUS.md)、[总开发计划](docs/stages/rebuild/开发计划.md)、[01–15 阶段计划与指南](docs/stages/rebuild/)、[文档登记表](docs/stages/document-registry.json)）
- `scripts/` & `test/` & `probes/`：构建门禁、双视口浏览器回归、受管安装演练与隔离合成测试

---

## 环境与常用命令

运行环境要求：**Node.js >= 24** 与 **pnpm 12**。

```bash
# 文档治理检查（登记表、链接、架构模板一致性）
pnpm docs:governance

# 核心校验与合成测试
pnpm build
pnpm test

# 伴侣工坊打包与双视口（1366px / 390px）浏览器回归
pnpm build:friends
pnpm test:town:browser
pnpm test:harbor:browser

# Penguin 隔离探针与 SDK 门禁（需本地 Penguin SDK，不连接生产服务）
pnpm probe:host
pnpm test:sdk
```

> 历史参考：旧版实现与第二阶段完整审计存放在 `penguin_ema` 分支提交 `469688e8`；探索探针说明见 [Penguin 隔离探针](docs/stages/rebuild/03-Penguin原生能力验证.md)。
