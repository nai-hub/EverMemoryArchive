# 海玻璃小屋 · Godot 2D 体验原型

用较新的 Chrome 或 Edge 在本地打开 [cabin.html](cabin.html)，无需账号、安装或联网。浏览器需支持 WebGL 2、WebAssembly 和 DecompressionStream。试玩页约 13 MB，内嵌 Godot 4.8 单线程运行时和许可。[四房间实拍拼图](preview.png) 与 [Penguin 组件实验截图](penguin.png) 来自两次不同的浏览器运行。

## 在小屋里试试

1. 打开声音，点客厅左边的钢琴。小熊会走到琴前，弹一段八音小调。点击沙发、鲸鱼或地板试试其他动作。
2. 切换卧室，点桌上摊开的书。切到夜晚，阅读会停下来。点左侧的折叠台灯，再点书。试读计数跨房间保留，最多 3 段。此计数仅用于验证互动，不代表原书内容、真实章节或正式记忆。
3. 在厨房点茶壶，再点点心盘。走到桌后，观察遮挡和寻路。切到阳台后打开雨，试试风铃和秋千。
4. 方向键走动，空格与最近的物件互动。聚焦游戏后，数字 1 到 4 切房间，T 切时段，R 切雨，L 切灯，M 切声音。重置或刷新会丢弃实验状态。

## 与 EMA 的关系

以 `packages/ema/src/kernel/world-kernel.ts`、`packages/use-ema/world-assets/maps/index.json` 和 `world-stage.ts` 的默认住宅为依据。厨房在原地图复用客厅，本实验为它单独布景。`game/rooms.json` 保存四个地点和十个内核对象 ID。坐标、光照、手动切房、试读和点心反馈是实验规则。试玩者为原创戴贝雷帽的小熊访客，只响应操作。未使用正式角色形象、模型、消息、私密资料或当前存档，未复刻线上摆放。没有生成式生图调用。

| 场景 | EMA 地点 | 对应物件 |
|---|---|---|
| living | home-living-room | 绿植、落地灯、旧钢琴 |
| bedroom | study-desk | 台灯、短篇集、手账本 |
| kitchen | kitchen | 陶瓷茶具、点心盘 |
| garden | balcony | 藤椅、玻璃风铃 |

## 复用美术

[素材册](art.html) 可逐张下载 PNG。[art.zip](art.zip) 包含 38 张 PNG、清单、布局和说明，独立于 Godot，可用于网页或其他引擎。19 张道具图含两种灯具的亮灭版本，19 张环境及角色图含 8 帧访客图集、三种海景、分层窗框与帘布、家具、光晕和阴影。图集和两盏灯的状态共享各自的锚点。

- 原生网格 480 × 270，原点左上、Y 轴向下。一般物品的坐标是底部中心，整幅背景以左上角定位。逐图宽高、锚点、摘要与访客帧索引见 [assets.json](assets.json)。建议最近邻采样、关闭 mipmap。
- `game/rooms.json` 每项依次为资源名、横坐标、纵坐标，可再指定中文交互名、走近目标 x、y 和内核对象 ID。复用同一资源时按房间区分实例。同一房间里每个交互物的资源名须唯一。移动餐桌时应连同桌面物品和靠近点一起移动；背景、遮挡和走动区域由 `house.gd` 处理。
- 在本目录执行 `python3 -I props.py`、`python3 -I environment.py`、`python3 -I gallery.py` 依次重绘、更新索引并打包。使用 Python 3.12 和 Pillow 10.2。只修改 PNG 时跳过重绘步骤；以后若再次重绘，务必同步修改绘制脚本。

## 构建与验证

Godot 4.8 标准版直接导入 `game/project.godot` 可调试场景；网页界面另见 `shell.html`。以官方导出模板里的 `templates/web_nothreads_release.zip` 构建，示例在本目录执行。`build.py` 会构建到新临时目录，打印完整输出路径。验证后手动选用该目录的 `cabin.html` 替换本目录试玩文件。`check.mjs` 使用仓库 Playwright 和 `/opt/google/chrome/chrome`，只打开本目录的文件，截图写入独立临时目录。

```sh
python3 -I build.py /path/to/godot /path/to/web_nothreads_release.zip
node check.mjs
```

`pack.py` 针对 4.8 Web 加载器，把 WASM 与 PCK 压缩进本地单页，音频 worklet 由内嵌数据加载。版本不同会在构建时拒绝不匹配的模板。正常静态站点也可直接服务输出目录 `web/`。正式 Penguin 工作台的文本读取器会跳过原始二进制文件，不能把整个 `web/` 直接当作插件源码分发。本次以已安装的 Penguin 0.2.22 工作台组件与路由在隔离页面中加载，测试处理器提供二进制资源，身份、数据与启动入口均为实验替身。未安装到正式工作台。

验证环境为 Linux、Chrome 158、SwiftShader。检查了 23 个交互热区、四个房间、声音开关、夜读门槛、重置、专注模式、390 像素窄屏、挂载及卸载。页面不可见时暂停 Godot 游戏处理与渲染，测试中帧计数从 102 保持 102，再恢复至 138。未验证物理音响、真实手机、长期内存、生产缓存或跨进程状态恢复。隔离导出时编辑器因禁用网络套接字记录监听失败和关联的编辑器图标错误；导出进程退出 0，成品另经浏览器实际运行核验。
