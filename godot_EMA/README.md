# Godot EMA · 海玻璃小屋

[后续开发计划与上线标准](docs/DEVELOPMENT_PLAN.md) · [角色与内核迁移顺序](docs/MIGRATION.md)

独立 Penguin 工作台插件 `@local/godot-ema`，工作台 ID 为 `godot-ema`。本目录只开发新版，不参与测试版的构建、安装或启动。直接用 Chrome 打开 `preview.html` 即可试玩。已构建的插件资源位于 `workbenches/godot-ema/ui/`。试玩与观察只用合成数据。人物工坊可按需调用 Penguin 项目的识图和生图工具。请勿将小屋的操作记录导入真人格记忆。

## v0.2.0 · 书桌旁的生活

[夜读实拍](docs/reading.png) · [动作演示](docs/desk.mp4) · [手机界面](docs/desk-mobile.png)

1. 进入「卧室」，点台灯与手账之间的短篇集，或选「坐下读书」。澄夏会走近、转身、取书、落座，开始试读《半张海图》。
2. 「下一段」在翻页完成时推进一次书签。角色自己翻页、反复点书、开关灯都不推进进度。夜晚关灯时合书暂停，开灯后点手中的书、原书位、「继续读」或按空格恢复。白天、黄昏允许自然光阅读。
3. 点地面或另一件家具，居民先放回书、起身，再去目标。也可选「离座」或用方向键离开。书签在本轮试玩内保留，切房后可回来续读。「回到起点」、进入观察演示和刷新会清空书签。观察演示不执行阅读。

书桌动作由 `game/desk.gd` 控制，独立 PNG 和接触位置见 `game/art/study/`。内置居民的斜俯视角使用专用动作，正面与导入角色兼容原有 12 帧，手部位置按通用尺寸估算。试玩书签仅在页面内有效，没有连接 EMA 的书本、角色记忆或行动记录。

## v0.1.2 · 海景小屋

[卧室更新前后](docs/compare.png) · [工作台](docs/overview.png) · [开灯夜读](docs/reading.png)

斜俯视角用 960×616 画布。三个室内空间各有两面独立墙景、投影地毯与窗光，阳台使用连续海湾全景。桌椅、书柜和人物保留独立遮挡。宽屏右侧可切换房间和环境，最近 16 条试玩动静只在当前页面显示。

## 斜俯家具与人物工坊

[四房间实拍](docs/rooms.png) · [斜俯家具](docs/furniture.png) · [人物工坊与素材来源](docs/ART.md)

打开「人物工坊」可直接试用 Penguin 生成的澄夏，或导入 4×3 动作稿、768×80 透明 PNG。工作台支持上传自有参考图，本地取色，填入外观描述后点「生成 12 帧」。识图可选，需要项目绑定 `i2t`。生图需要 `t2i`，会单独创建存图会话。两项调用均可能计费，日常试玩不调用模型。离线版支持导入、导出和试用，刷新后恢复默认外观。

## 看什么

- 默认固定斜俯视。选「切换正面」或在游戏区按 V 比较视角。已坐下阅读或等灯时切换视角会保留座位和书签。其他情况下切换视角仍会回到房间起点并停止局部动作。四个房间都能切换视角。
- 在「小屋试玩」中点地面或家具，方向键行走，空格触发最近目标，T 切时段，L 切灯，M 开关声音，R 切雨，1–4 切换房间。关灯夜读会停止，灯亮后可再读。仅本次打开有效。
- 在「观察演示」中点「下一帧」，依次观察同一合成身份的客厅、书房、厨房、阳台、外出和睡眠。离开小屋时隐藏人物。这里不响应玩家控制，也不会把阅读姿态计为一次读书。回试玩重新开始。
- `docs/rooms.png` 是四个实际画面的拼图。`docs/resident.png` 展示原创居民澄夏的 12 帧动作，`art.html` 和 `art.zip` 是通用素材册与导出文件。

## 如何继续开发

- `game/project.godot` 用 Godot 4.8 标准版打开。`house.gd` 管理试玩与观察状态、动作和正面画面。`axon.gd` 管理 12×12 地面、投影、家具占地和深度排序。地面屏幕轴为 `(18,6.75)` 与 `(-18,6.75)`。这是一种固定二维投影，人物保持竖直。参考 [dsh-fishhome 的公开说明](https://github.com/suika1984/dsh-fishhome) 的投影思路，未从参考仓库复制场景和人物图。
- `projection.mjs` 定义观察模式的合成数据与最小字段转换。`shell.html` 管理 iframe、可见性和交互。`build.py` 在临时目录导出 Godot，`pack.py` 同时生成单文件试玩及工作台资源。工作台只使用同源 21 个文本分片，装配前校验 SHA-256。需 localhost 或 HTTPS 的 Web Crypto 和 WebGL 2。正式部署前应验证包体、缓存和资源更新消耗。
- `resident.py` 绘制独立像素图集。替换 `game/art/env/guest.png` 时使用 768×80 RGBA，单帧 64×80，脚底锚点 `(32,77)`，顺序见 `assets.json`。替换图后执行 `python3 -I gallery.py` 并重新构建。运行 `resident.py` 会重绘原创居民，按需使用。`props.py`、`environment.py` 分别重绘道具、环境。图集镜像与 2 帧行走适合视角测试，还没有完整四方向人物动作。
- `game/rooms.json` 中的摆件坐标为正面模式，斜俯坐标见 `game/axon.gd` 的 `LAYOUT`。十个 EMA 标准物品 ID 是未来接线用的关联键，不能由物件是否可见推断真实存档中的位置。`art.zip` 含两套视角素材、正面布局和锚点索引。斜俯家具用 `python3 -I furniture.py` 从 `sources/` 原稿复建，环境与内置斜俯人物用 `python3 -I scenery.py` 复建。两者更新后运行 `python3 -I desk_art.py` 重建书桌动作分层，再运行 `python3 -I gallery.py` 并重新构建。

## 本地复建

需要 Python 3.12、Pillow 10.2、Node 24、Godot 4.8 以及同版本的 `web_nothreads_release.zip`。项目不含原始编辑器和导出模板。下列命令只针对本项目，预览输出到新的临时目录。`build.py` 同时刷新本目录的工作台分片。确认后将打印的 `cabin.html` 作为 `preview.html`。

```sh
python3 -I build.py /path/to/godot /path/to/web_nothreads_release.zip
node --test tests/projection.test.mjs
node tests/install.mjs
node tests/web.mjs
node tests/studio.mjs
```

插件与浏览器测试需要本地 Penguin Core 和 Playwright。工坊测试用真实成图与模拟模型响应，不会产生模型费用。可用 `PENGUIN_CORE_ENTRY`、`PW_ENTRY`、`CHROME_PATH` 指向相应的本地绝对路径。浏览器测试在临时数据目录里调用 Penguin 的插件读取与工作台安装 API，用合成宿主和断网浏览器加载安装副本。另可在 Godot 导入后的临时工程中复制 `tests/navigation.gd` 到项目根，用 `godot --headless --path /tmp/project --script res://navigation.gd` 验证全部 23 个斜俯视可交互物的寻路与最近目标。同样复制 `tests/reading.gd` 并以 `--script res://reading.gd` 检查两个视角的动作中断、夜读与书签。
