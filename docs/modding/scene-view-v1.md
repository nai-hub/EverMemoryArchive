# 只读场景与可视化插件 · ema.scene/v1 草案

18-M1.1 · 离线约定。公开格式不公开数据。本文不注册插件、不提供线上地址。正式授权与计时移动留给 [18-M2](../stages/rebuild/18-开放接口与开源Mod生态开发指南.md#timed-motion)。

## 写第一个消费者

宿主选择一个主插件。插件声明支持的快照版本和资源格式（可为空）。宿主替身交给它一个只读对象，只有两个异步方法：

```js
const s = await port.scene();
if (s.schema !== 'ema.scene/v1' || !s.watermark.complete) throw Error('incompatible');
const lines = s.places.map(p => p.label);
for (const o of s.objects) {
  lines.push(o.label);
  // 可选；文字消费者无需取图。只传本次快照的引用，不传文件名。
  if (o.assetRef) await port.asset(o.assetRef, s.visualRevision);
}
```

把标签当纯文本。上屏前还要核对挂载代次、授权、水位和请求是否仍为最新。宿主已按查看者、世界、用途 `map`、插件身份、授权与安装代次绑定端口；浏览器不能自填这些权限。I08 提交时可见上限和 I11 当前权限取交集，再与插件授权相交。插件没有聊天、居民操作、管理、凭据、数据库、模型或外发能力。

## 快照字段

字段名为逻辑约定，非现有 HTTP 响应。引用只在本次范围内有效。整数版本非负；长度单位、钟速不由帧率决定。

| 字段 | 来源与含义 |
|---|---|
| `schema`, `worldInstanceId`, `runGeneration`, `permissionVersion`, `visualRevision` | 协议、生活世界及当前运行、权限、视觉版本，由宿主核对。不是渠道 ID 或写凭证 |
| `watermark: {seq, version, tick, generatedAt, complete}` | 本授权投影序号、版本、世界秒、生成时刻（Unix 毫秒）、是否完整。只在同范围比较。允许完整快照跳号；拒收倒退、残缺和旧请求。不得使用全局事件数 |
| `clock: {rate, paused}`, `weather?` | 每现实秒推进的世界秒数、暂停状态；可见天气文字。环境缺项为未知，不补晴天或本机时间 |
| `places[]`, `edges[]` | 地点 `{id,label}` 和允许显示的有向连接 `{from,to}`。缺边不推导通路 |
| `objects[]` | `{id,label,place,assetRef?,lit?,position?}`。`lit` 为可见灯态，缺省未知。可选 `position` 只给获准的 `{region,floor,x,y,scale}`，每世界单位有 `scale` 个整数刻度，不是屏幕像素 |
| `actors[]` | `{id,label,place?,assetRef?,activity?,usingFacilityId?,motion?}`。在途不同时占据两端。仅当 `activity` 为进行中的 `read` 且引用同地可见座椅时对座。活动中断即停，不推断心情或读完 |
| `motion?` | 普通地点当前段 `{ref,version,from,to,state,progress,remaining}`，状态 `moving` 或 `paused`，有效进度 0～1，剩余世界秒。起始与当前均获准看见人物、行动、两端和连接才有整段。只在时间依据有效期内插值，预计到时等待新快照，禁止自行判定抵达 |

消费方不需要精灵、导航图或特定引擎。普通地点仅凭当前 `motion` 可以按可见布局避让；精确区不另选物理路径。缺字段、两个站位、旧私人事件或日程都不构成行走证据。重连不补演。

## 资源与失效

- `asset(assetRef, visualRevision)` 只取当前快照列出的裁剪资源。宿主复验版本、状态、可见性与锁定摘要。样例使用 `swatch/v1` 的 `{format,color}`，颜色为 `#rrggbb`；不是正式贴图接口。未授权与不存在同样拒绝，隐藏对象不占位、不取图。可见对象缺图或格式不支持仍显示文字。
- 未登记、授权范围错误、事实版本不支持或失效时停止读取、清空视图，回到另行授权的文字工坊。撤权、切世界、换插件或卸载须先使旧会话失效、取消挂起工作，再释放画布、监听与资源。迟到的快照、解码和资源均不得复活。重挂重新授权；相同用户或水位不代表同一会话。
- 玩法包、视觉包与适配声明各自解析。按来源和局部 ID 互认，不按名称合并。地块冲突拒绝布局，皮肤同槽同级未选保留默认。键位和快捷栏由宿主管理，不由内容包接管。普通地点不需要精确坐标；声明了必需空间能力而内核不支持时不能安装逻辑。示例预演只读合成设计，不是 `WorldPack v1` 或 `.emamod.zip` 新字段。

**建筑示例。** 能看露台和外墙，不代表能看书房。能看书房，不代表能取整屋图集、卧室锚点或室内所有人物。先按权限裁剪场景与资源，无法安全拆分就拒绝该资源。插件可用获准地点和布局决定画哪些层；镜头、屋顶透明度与观察者选择只是本地显示状态，不是授权凭据或世界字段。缺少对应关系时不猜室内，也不从 `motion.to` 提前认定进屋。

## 复现（Node 24，仓库根目录）

[样本与消费者](../../examples/scene-lab/replay.mjs)使用[菜园预演](../../examples/scene-lab/garden.mjs)产生的可见物件。下面各行独立运行。SVG 色点仅是第二种读取方式，不代表样板画质。

```sh
node examples/scene-lab/replay.mjs --moving --json
node examples/scene-lab/replay.mjs --moving
node examples/scene-lab/replay.mjs --moving --svg > scene.svg
node examples/scene-lab/replay.mjs --moving --hidden
node --test test/r18-scene-lab.test.mjs test/r18-garden.test.mjs
```

预期：木椅、台灯（未知）、贝壳风铃和番茄苗；阿澄处于书房至露台当前段的 50%。不传 `--moving` 时只有书房站位；最后一组隐藏露台和在途人物，不显示路线。`sample({reading:true,lit:false})` 对照坐读和灯灭，`sample({skin:'coast'})` 只换番茄色点。图文各读一份同源快照，不用引擎状态。

`viewport` 以替身的 `mount → present → close` 演练单视口替换。完整快照更新用重新挂载模拟，适用于受信的固定样例，非任意外部输入校验器。宿主可在 `close` 使旧端口和迟到结果失效，但同进程不能证明恶意插件隔离。样例没有联网、真实读取授权、游戏写入、工具、模型或存档迁移。
