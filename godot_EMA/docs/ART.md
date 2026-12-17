# 人物工坊与斜俯家具

[四房间实拍](rooms.png) · [人物工坊界面](studio.png) · [试穿效果](custom.png) · [斜俯家具一览](furniture.png) · [素材册](../art.html)

## v0.2.0 书桌分层

[实际动作](desk.mp4) · [夜读](reading.png) · [暂停](desk-dark.png)

`python3 -I desk_art.py` 从已有的斜俯书桌、书桌椅和澄夏图集制作桌面、桌沿、座面、椅背及 5 帧姿势，并绘制独立的 10 帧书页。PNG 和锚点清单位于 `game/art/study/`。替换素材后先运行 `python3 -I gallery.py` 再重新构建。`reader` 单帧 128×160，脚底 `(64,154)`，坐姿、手部和书本锚点位于图集单帧内，按双倍分辨率换算。玩家自制图集和正面视角使用原 12 帧中的行走、坐姿加独立翻页层，特殊体型的握书姿势可能有偏差。

## v0.1.2 画面更新

[卧室前后对照](compare.png) · [工作台](overview.png) · [夜读](reading.png)

房间实际画布为 960×616。交互使用 480×308 逻辑坐标，斜俯和正面原点分别下移 37 和 19 个单位。斜俯墙高 121 个逻辑单位，地面保持原有 12×12 格和 0.375 投影。`game/art/scene` 保存独立的室内墙景、地面、地毯、软装、窗光和高分辨率人物。`game/art/axon` 中的家具由原稿重新缩绘为双倍纹理，`pivot` 以原图像素表示，绘制时除以 `texelsPerUnit`。人物工坊继续兼容 64×80 单帧规范。正面视角保留原来的素材和摆放。

新增三张 `penguin-go / gemini-nano-banana-2.1` 原稿。

| 内容 | 提示词 | 原图 |
| --- | --- | --- |
| 三室独立窗景与墙面 | [墙面](../sources/walls-prompt.txt) | [2752×1536](../sources/t2i-9ca1631c.png) |
| 海湾与花园 | [露台](../sources/terrace-prompt.txt) | [1376×768](../sources/t2i-567c73e5.png) |
| 地毯、座椅、绿植和行李 | [软装](../sources/details-prompt.txt) | [2048×2048](../sources/t2i-738a0b9d.png) |

从项目根目录执行 `python3 -I scenery.py` 重新处理这些素材及原先的澄夏动作稿。脚本会重建 `game/art/scene/` 下的对应 PNG，包含程序绘制的橡木拼板、陶瓷花砖、露台木板和光影。`python3 -I gallery.py` 更新素材册与 ZIP。宽屏的「屋里的动静」仅列出本次试玩中的切房、灯光、时段和互动，时间为设备本地时间，不写入存档或记忆。

## 给自己的角色换外观

在「人物工坊」点「在小屋试用」，可先试穿内置的澄夏示例。随时可恢复默认居民。换外观不会改变角色身份、房间、当前位置或阅读进度。刷新会回到默认外观，想保留成图请下载 PNG 和规格。

1. 在 Penguin 工作台选一张有权使用的单人角色图。PNG、JPEG、WebP 均可，透明或简单背景的全身图最适合取色。文件上限为 12 MB、1600 万像素和单边 8192 像素。选文件时只在浏览器内读取、缩放和提取配色。
2. 填写发型、服装、配饰等特征。项目配置了 `i2t` 时可点「识图填入描述」，会发送最长边 1024 像素的参考图到项目识图模型。发送前请确认图片适合上传。检查描述后再生图。
3. 点击「生成 12 帧」调用一次 Penguin `t2i` 生成一张 1K 动作稿。当前 `@penguinharness/multimodal-tools` 0.2.22 的 `t2i` 只接受文字，因此工坊使用配色和文字描述，无法保证逐像素还原参考图。识图、生图分别可能计费。未配置时在 Penguin 项目模型设置中绑定对应工具。工坊不会修改绑定。
4. 逐帧检查走路、持物和坐姿。图集校验能发现空帧、背景和分隔问题，无法判断每个动作的语义。需要修图时保存原始成图，处理后重新导入。确认后点「在小屋试用」。

离线版 `preview.html` 可本地取色、保存提示词、导入、试用和导出。可以导入[这次实际生成的原始动作稿](../sources/t2i-33715d3b.png) 或[转换好的 PNG](penguin-resident.png)。原稿按 4 列 × 3 行从左到右、从上到下排列，要求透明背景或纯品红底，四角留空、相邻动作之间有完整空隙。标准图集为 768×80 RGBA 横排，64×80 一帧，锚点 `(32,77)`，动作名按 `assets.json` 中 `guest.frames` 排列。标准图集保留帧内偏移。

工作台仅在打开工坊时读取当前项目的模型绑定。识图和生图分别直连同源 `multimodal-tools/i2t/run` 和 `multimodal-tools/t2i/run`。为取得可下载的文件，生图前通过工作台 `POST ../api/media-session` 创建独立的 `deny-all` 存图会话。Penguin 在这个会话中保存生成结果，不启动对话或 Agent 任务。待处理期间禁用重复提交，支持 Web Locks 的浏览器还会拦截同项目多个窗口的并发生图。不会自动重试。超时或刷新不代表后台已取消，请先查看 Penguin 记录。此版本未实现跨设备的持久预算管控。

## 家具如何贴合地面

参考 [dsh-fishhome 的几何](https://github.com/suika1984/dsh-fishhome/blob/main/src/scene-geom.js) 和[家具部件与锚点](https://github.com/suika1984/dsh-fishhome/blob/main/src/scene-parts.js) 的思路。家具、角色和房间没有取用该项目的图像。当前四个房间与正面视角继续用 Godot EMA 自带的布局和互动逻辑。

v0.1.1 通过 Penguin 的 `penguin-go / gemini-nano-banana-2.1` 生成三张独立图片。前两张拆出 21 件斜俯素材，另由脚本产生两盏灯的亮灯态。第三张用于人物工坊示例。

| 用途 | 提示词 | 原图 |
| --- | --- | --- |
| 书桌、沙发、钢琴、床、餐桌、橱柜、书架、藤椅、秋千 | [家具](../sources/furniture-prompt.txt) | [2048×2048](../sources/t2i-bd03e932.png) |
| 望远镜、盆栽、橙树、灯具、书本、玩偶、茶几、茶具、点心、风铃 | [小件](../sources/props-prompt.txt) | [2400×1792](../sources/t2i-29b4eb14.png) |
| 原创居民澄夏的 12 个姿势 | [人物](../sources/resident-prompt.txt) | [1024×1024](../sources/t2i-33715d3b.png) |

`python3 -I furniture.py` 从已保存的两张原图按实际留白裁切、去底、调整方向、缩绘并限色，写入 `game/art/axon/`。`python3 -I gallery.py` 更新索引、素材册和 ZIP。两条命令均不会请求模型。若直接修改成品 PNG，重新运行 `furniture.py` 会用原稿覆盖它们。

`game/art/axon/index.json` 中的 `pivot` 是图片局部像素落点，`footprint` 两轴每 18 个单位对应一格，`surface`、`seat` 是相对地面的像素高度。`game/axon.gd` 里的 `LAYOUT` 使用地面中心与朝向，附属物使用父物件名和桌面两轴偏移。地面投影斜率为 0.375，素材在绘制时只做平移和必要的水平镜像。透明度用于点击检测，地面占地用于寻路。模型画出的局部透视仍有少量差异，人物与大型家具目前按整件排序。

[亚托莉静态插画](../references/atri-postcard.png) 和[来源说明](../references/README.md) 独立存放，未进入游戏、插件或素材包。
