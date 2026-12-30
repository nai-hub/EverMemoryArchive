Original prompt: 阅读引用的 EMA 对话，接续原工坊可视化工作。按阶段开发计划和 UI 开发指南推进到 20-M1，第一版画面先给产品负责人确认，按阶段提交 Git。

- 2026-12-30 · 18-M1.1。首次停在角色基准与南向试播。按 R18-16 → 17 → 18，先补 PixiJS 同输入对照。以本地提交 6d1007a2 保存既有原型，阶段测试 38/38，构建和文档治理通过。独立临时 HOME 需将 PENGUIN_LIB 指向已安装 SDK 库目录。
- 只做离线样例。原工坊、实库和发布保持不动。后续先确认画质，20-M0 单独评审玩家身份与权限。
- R18-17。首轮技术页图形对照完成。旧书房视觉被否决，按要求撤下 Canvas 2D / DOM 绘制。bench.html 仅限技术基准，PixiJS 8.24.0 WebGL 和同输入文字，缺图与上下文丢失退文字。已修独立 QA 发现的暂停恢复和 600px 抽屉问题。
- 复验通过 pnpm build:scene-lab、pnpm build、专项 38/38、断网双视口、资源释放、Web Game 客户端截图与状态。主管实测 1366/390 首绘 83.9/75ms，帧间隔 p95 29.2/16.9ms。另三轮桌面中有一轮为 33.7ms。见开发指南 §6。下一步只交 R18-18 首版画质，复核 UI 指南 §1、§5、A2、H3、I、F/G。
- 2026-12-30 · 负责人委托视觉判断。晴潮来信见 `index.html`，室内与外观分包；三档常服、红瓦书房五层、合成往返、聊天和降级，独立 QA 复验通过。离线图集依赖 `pnpm build:scene-lab`、`python3 scripts/scene-study/prepare.py` 及本机原料。`node scripts/browser-coast.mjs` 双视口，详见 18 指南 #coast-evidence。未签收正式宿主与玩家入口，未发布。
- 2026-12-30 · 工坊海港版。用户委托引擎、风格与画质选择，旧示意图不作约束。以 40eb2098 为起点，先做 I11 观察和新的实景，再接隔离玩家和模型适配。现网 0.6.19 前验稳定。旧版六地点仍只在 resident-lab，原打包清单未含图形与玩家。
- 2026-12-31 · 海港漫游 0.6.20。当前入口为候选工坊「海港漫游」，或构建后在仓库运行 `pnpm play:harbor`。本目录留作旧样板。已在成品验证公开观察、独立六地居民、拾贝手作、种花布置、朋友手册和当面听闻。运行 `pnpm test:harbor:browser` 与 `node scripts/browser-harbor.mjs timings` 复核。14 组浏览器、87 项专项、1,651 项全量通过。真实 SDK 配离线合成选择，未验真实模型表现、通用 L4 或正式上线。见 [19 实景](../../docs/stages/rebuild/19-官方像素世界可视化插件开发指南.md#harbor-result)、[20 试玩](../../docs/stages/rebuild/20-玩家具身化与生活玩法开发指南.md#harbor-result)和[打包](../../docs/stages/rebuild/08-数据保护与切换.md#harbor-result)。
