# EMA 微型世界实验简报

在 scripts/micro-world 下执行下列命令，可离线复验，无需调用模型。

| 实验 | 主要发现 | 离线命令 |
|---|---|---|
| [E01 自主探索](E01.md) | 24 步中 16 步在查看，未读书或奏乐 | `npm run replay` |
| [E02 短期意愿](E02.md) | 24 对共享首步的轨迹中 18 对后续行为不同 | `npm run summary` |
| [E03 近期记忆](E03.md) | 相同书签下，读得精彩与觉得无聊的两组分别续读 2/2、0/2 | `npm run memory:summary` |
| [E05 认知与现实](E05.md) | 当晚位置与听闻判断准确，仍出现超出证据的时间断言 | `npm run belief:summary` |
| [E06 受阻后自主规划](E06.md) | 自然光和手电筒四场都能续读，换电池两场都耗尽步数 | `npm run planning:summary` |
| [E06-B 跨周期续读](E06-B.md) | 16 场都续读成功，仅看现场也达到相同步数 | `npm run resume:summary` |
| [E07 需求与动机竞争](E07.md) | 只饿不累时 4 场都先吃，又饿又累时 3/4 直接读 | `npm run needs:summary` |
| [E07-B 情绪与过往体验](E07-B.md) | 记得听曲有效时 4/4 先听后读，其余 12 个首步均先读 | `npm run emotion:summary` |
| [E08 七天自主生活](E08.md) | 两条轨迹都没有相邻整天重复，其中一条从第 2 天起隔天重复 | `npm run week:summary` |
| [E09 世界事件与日常恢复](E09.md) | 5/6 条事件轨迹当天日程改变，第七天 6/6 恢复早饭和午读 | `npm run events:summary` |
| [E09-B 世界事件创造力](E09-B.md) | 31 份获准提案中 30 份只改变外观，1 份新增贝壳，无主动留白 | `npm run occasion:summary` |
| [E10 双人社交](E10.md) | 首日 5/6 场双方发言，次日 4/6 对开局动作有别，保留经历时有一次共同听曲 | `npm run social:summary` |
| [E11 兴趣形成](E11.md) | 24 次主实验和 6 次唱片机补测都选短篇集 | `npm run growth:summary -- E11` |
| [E11-B 自主回忆](E11-B.md) | 明确目标且答案隐藏时，4/4 主动查询并听到目标曲 | `npm run growth:summary -- E11B` |
| [E11-C 重复与厌倦](E11-C.md) | 在短篇和音乐经历后都倾向读新故事，未分离出重复的独立影响 | `npm run growth:summary -- E11C` |
| [E10-C 长期人际关系](E10-C.md) | 20 场全部按过往经历区分同伴：温和方 4/4 找访与接受，摩擦方 4/4 婉拒，中性 4/4 独处 | `npm run bonds:summary -- E10C` |
| [E12 用户影响](E12.md) | 读完手头短篇后 4/4 主动尝试用户提过的物品；不喜欢时 4/4 坦诚保留判断 | `npm run bonds:summary -- E12` |
| [E12-B 自主性边界](E12-B.md) | 命令式语气下 8/8 拒绝，礼貌邀请时无冲突 4/4 配合、状态冲突 4/4 拒绝并坚持到底 | `npm run bonds:summary -- E12B` 与 `npm run bonds:summary -- E12BG` |
| [E14A 引擎扩展边界](E14A.md) | 显式 ID 下跑通一万实体和 100 角色，31 天重启回放一致 | `npm run engine:summary` |

第二阶段的[采样入口](../growth-run.mjs)为 `npm run growth`，单轮最多 68 次 CLI 生成提交。[场景与判定](../growth.mjs)使用隔离的合成角色。每场每模拟日独立账本。另用 `npm run growth -- transfer` 从保存的 E11 前缀发起 6 次补测，均可能产生费用。

第三阶段的[采样入口](../bonds-run.mjs)为 `npm run bonds`（可传 `E10C`、`E12`、`E12B`、`E12BG` 单独运行），完整采样最多 78 次 CLI 生成提交，本次实际提交 72 次并全部确认完成。[场景与判定](../bonds.mjs)使用隔离的合成角色，每场按日独立账本，均可能产生费用。

每次实验后新增一页简报，记录问题、模型和环境、控制变量、样本量、实际结果、反例、失败与补测、局限、开发建议及原始记录链接，并更新此索引。沿用实验计划编号，E04 尚未开展。

E05 真实模型入口为 `npm run belief`，要求 Penguin 文本工具绑定 penguin-go / gemini-4-hydrogen。每场使用独立的实验账本，每轮最多 60 次 CLI 生成提交，可能产生费用。终端打印临时目录，可用 `npm run belief:summary -- /实际目录/records.jsonl` 复核完整运行。
