# 潮见岛春日衣装 · 造型与素材说明

## 旅人

旅人为 EMA 本次从空场景制作的角色。建模与分件保存在 `scripts/isle-wayfarer.py` 和 `examples/isle/wayfarer/旅人.blend`，面部原画为 `examples/isle/wayfarer/face.svg`，运行时网格由 `scripts/isle-wardrobe.py` 输出。没有使用千问的网格、贴图或附件。游戏的备用造型由 `dolls.js` 程序化生成，造型参考来自用户提供的 AI 拟人合照。外观不代表实际调用的模型或居民身份。

## 本机非商业试穿

四款来宾衣装仅由开发者在本机准备。普通构建不含这些第三方网格或贴图，转换脚本固定版本与 SHA-256。商标属于各自权利人。以下角色与本项目没有官方合作关系。

- DeepSeek 鲸鱼娘由[上善无形](https://space.bilibili.com/4456176)设计原型，[ZipZipPipe](https://www.pixiv.net/users/18604994)设计拟人女仆形象，见[《AI 娘化》](https://www.pixiv.net/artworks/148186519)。采用[大肥鱼 Q 版模型 v1.0.2](https://github.com/PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model/releases/tag/v1.0.2)的 `dafeiyu-maid.glb`。本地转换提取站姿，去掉其他动作道具、表情、骨骼与反法线描边，合并贴图、减面、烘焙部分光照，再使用游戏的关节动画。模型改作及其展示遵循 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，保留署名、来源和改动说明，仅作非商业使用，分享改作时沿用相同许可。围裙上的 DeepSeek 标志另受使用条件约束，参见[原作者说明](https://github.com/PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model/blob/v1.0.2/THIRD_PARTY_NOTICES.md)。
- Claude、ChatGPT、Gemini 拟人设计出自 [ZipZipPipe](https://www.pixiv.net/artworks/148186519)。[AI Girls 3D 模型馆 v1.0.0](https://github.com/dora2114/ai-girls-3d/releases/tag/v1.0.0)使用 Tripo AI 辅助生成静态网格与贴图，保留 AIGC 标记。采用 `claude-chibi.glb`、`chatgpt-chibi.glb`、`gemini-chibi.glb`，本机减面、重采样贴图、添加游戏内摆动与步态。依[模型馆说明](https://github.com/dora2114/ai-girls-3d/blob/main/NOTICE.md)署名并限非商业展示，独立模型及打包再分发范围尚未逐项确认。请勿将本机试穿包直接公开分发。

仓库代码的许可不覆盖第三方形象、商标、模型和贴图。使用前请核对相应来源与适用条件。首次下载需主动运行 `scripts/isle-outfits.py --download`。启动游戏、构建基础包与浏览衣装页都不向这些网站发请求。
