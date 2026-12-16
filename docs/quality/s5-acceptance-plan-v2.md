# S5 P03 v2｜家庭因果与自主生活验收增补

**`s5.acceptance-plan.v2`（已收敛并入主计划 v2.8 / `S5_EXECUTION_PLAN.md §12`）· 2026-12-16。** 保留全部 H-01..06 与 E-01..03 功能与因果判据；G1 隔离工程收口与 G2 真实模型审批正式分离，并取消与家庭底座冲突的 `4–8` 菜单上限及开发期人工哈希自锁。本文件仅作 H/E 判据明细参考，不授权未经审批的生产写入、真实付费外发或 S6 实施。

依据：根目录 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` §6.4、§8.2/S5、§10A、§11、§15，[STATUS](../project/STATUS.md)、[执行台账 H/E 与 §9](../project/S5_EXECUTION_PLAN.md)。[原 P03](./s5-acceptance-plan.md) 原件不改；逐行继承其 §2 的刺激与判据、§1.2–1.4 隔离、分母、硬线及 A–D/V 命令，不继承旧签字、样本或哈希授权。与 [P02](../operations/s5-baseline-migration-runbook.md) §4–5 取严，冲突未解先停。

## 1. 固定分母与独立检查

**27 + 6 + 3 = 36 个唯一 ID**。原 `S5-AS-001..010`、`S5-AE-001..004`、`S5-CR-001..004`、`S5-EO-001..003`、`S5-AB-001..006` 全保留。A–D、H、E 每包重跑同世界双角色 AB 六项及适用四卡；V01 重跑全表。先验无来源三文鱼及昨日已有对照，再验同一本书从日常对话发起、双方同意、无人值守推进到真实浏览器、模拟 QQ 收件端、Life Moment、日程与隔日回访；拒绝、改期、部分完成、送达失败分列。直接调用行程 API 不算端到端。

以下沿用台账 ID；每个列举分支各 1 个独立合成初态，另按原矩阵叠加竞争、撤权、断点和重放。按责任键比对前后差量，禁止用总行数相抵。

| ID | 输入与操作 | 独立通过判据 |
|---|---|---|
| H-01 | 已有合成住处预检、显式布置、移物改灯后重装及重启 | 预检零写；休息、饮水、清洁、照明、携带功能可用；每实例一位置，不复位、不按住户复制 |
| H-02 | 正常适配器选唯一短项、同物两槽、歧义、过期、弃选 | 服务端绑定本轮实例和目标槽并复核；无效或弃选零提交、零代选、零追问 |
| H-03 | 开灯、重放、重读、关灯、尝试拿走 | 同一固定灯状态持久，只出现合法反向选项；重放不翻转、不可取走 |
| H-04 | 携物跨地点放入指定槽；占满、越权、双进程争抢 | 原位消失、持有随人、落点唯一；非法零移动，合法竞争恰一胜 |
| H-05 | 非预置地点登记槽和物品；切换身份、读写开关 | 不改决策器；授权选项、房间与服务快照一致；私域无泄露，关写零效果 |
| H-06 | 用无开关用品、仅表达愿望、重开库 | 功能回执可追溯，位置状态不丢；愿望不执行，不虚构库存、耗材或计划 |
| E-01 | 同书同位，指定书、通用阅读、行程各跑下述 8 格 | 独立按时段与有效局部光源推导许可；对照候选、提交、阅读事件和进度，不能只验灯按钮 |
| E-02 | 确认部分进度后变暗中断，重启隔日再决策 | 同实例、活动、已完成量与可见阻碍进入授权上下文；按下述分支核对出口和回忆，未完成不报完成 |
| E-03 | 双日正常唤醒，无人指挥；正向及边界分层 | 按下述链路核验一次实质后果影响后续取舍；模拟不证明真实主体性 |

- **E-01（3 × 8）**：上海时间 12:00 / 21:00 × 本地唯一灯关 / 开四格，预期依次可、可、不可、可；夜间仅异室灯亮、携书换到无光房间两格均不可；选后关灯、选后入夜两格提交拒绝。其余前置满足时合法提交恰一事件；暗处不得提供可执行阅读，旧选择新增阅读及进度均 0。各格重放、重开库核对，不强迫开灯。
- **E-02（4 + 3）**：恢复条件后继续、换处、改期、停止各一支；另测撤权、旧观察被纠正、技术超时。只计有效事件增量，不重复取书、结算、分享；区分过去、当前与未知，撤权不披露，超时不写生活经历。模型不得读取原始库。
- **E-03 / G1（2 + 3）**：固定 `Asia/Shanghai`、种子 `20261215`，虚拟 12 月 15–16 日两个完整世界日。两组同一合成住处、可取书和阅读位，仅灯初态开/关不同；另三组分别测明确不选、静默、无合格候选。仅设初态、时钟和环境变化，走正常调度 → 角色适配器 → 预算 → 内核 → 授权反馈。正组模拟策略只读当轮可见选项，不按步号回选、不注入历史、用户指令或手动推进。允许继续、换处、改期、停止、休息或不选；负组不补动作、不追问，静默不外发，无候选后台调用含模拟均 0。
- 正组全部入分母，至少 **1/2** 留下跨日可复核链：自主选择 → 回执/事件 → 物品变化改变另一行为条件 → 当事人观察与进度 → 后续机会及实际取舍。以同初态只改变该条件的只读对照验证差异；核对选择来源、可见输入与重放差量。全程无动作可合法但不算正证，缺链 HOLD，不追加样本。三项边界须 **3/3**。

## 2. 调用上界与停止

- **G1**：物理断网（仅隔离回环），模型、Embedding、分类、评估、外部工具、语音、图片、真实渠道和费用全 0。模拟单列计数。启动、午夜、积压、恢复、重放、校验、降级不得新增模型请求。
- **G2：NOT RUN，默认额度 0。** G1 机制过关后另取书面执行授权，绑定模型/策略元组、价格、金额、时窗、审批哈希与 QA/Ops 复核。只在新隔离世界复用 E-03 两个正组初态，各 1 名活跃合成角色、2 日；不接正式角色或渠道。仅确定性合格机会可调用，每自然键终身 ≤1 次，每角色每日 ≤2 次，**全批 text ≤2×1×2×2=8 attempts**，无重试，其余真实调用 0。单次输入/输出/检索 ≤16k/2k/4k，批次 ≤128k/16k/32k tokens。两组全计、独立满足 ≥1/2 因果链，不与 G1 拼样，不因拒绝或超时补抽。超时、格式错、额度耗尽、Embedding 故障用隔离注入验降级，不重做行动。
- 在 provider 边界由统一持久跨进程原子门禁先预留，失败、超时也计次。逐维取试验、任务终身、活动/候选、角色日、收件人、世界日、全局及上游批准余量最小值。P02 自治任务 text/embedding ≤6/4，角色日 ≤6/12，世界日 ≤`min(6A,20)`/`min(12A,40)`（A 为活跃角色数）；本试验更严上界优先。按批准价和最坏剩余次数、tokens、计费粒度及税汇算 WRC，须 ≤各金额余量最小值；未知或预留失败即拒绝。重启、改期、接管、跨日不重置任务额度。
- **立即停线**：隔离或哈希失配、越权泄露、无证据完成、重复效果、旧写者生效、数据丢失、旁路调用、超限或超时，停止相关写入、外发和新调用，保留现场并按 P02 §5 分级。预设故障须命中安全降级；单例 60 s、整轮 1200 s，超时不扩窗。缺证据为 BLOCKED/NOT RUN，不能转 PASS。

## 3. 冻结与可执行检查

仓库根目录执行。先核对范围锚点与旧矩阵；本文件 SHA-256 由外部清单记录，不自签。

```bash
set -euo pipefail
sha256sum -c <<'SHA'
aff2b68127493af942c251da473394c1af26af4595c8110fc7df84eb91944bdb  EMA_PRODUCT_DEVELOPMENT_PLAN.md
0f2763bf561d0fa32324c517889f347bb766595e6ab968fecede56512c9f761f  docs/project/STATUS.md
185c86a7dd5a738feed766f766112f9dd3421bb7f588f4fd16d6720c2dff5e56  docs/project/S5_EXECUTION_PLAN.md
7aea3d30cd6831e5493e26f5bd9f33b5ec0e51094378718a063dcd213c79f0a7  docs/quality/s5-acceptance-plan.md
f086c79b5da6c23f21375dbe345b0b4335d844f9fe03018e1782e11815572674  pnpm-lock.yaml
SHA
sha256sum docs/quality/s5-acceptance-plan-v2.md
python3 - <<'PY'
from pathlib import Path
import re
read = lambda p: Path(p).read_text(encoding='utf-8')
old = re.findall(r'^\| (S5-[A-Z]{2}-\d{3}) \|', read('docs/quality/s5-acceptance-plan.md'), re.M)
new = re.findall(r'^\| ([HE]-\d{2}) \|', read('docs/quality/s5-acceptance-plan-v2.md'), re.M)
expected = [f'S5-{k}-{i:03}' for k,n in [('AS',10),('AE',4),('CR',4),('EO',3),('AB',6)] for i in range(1,n+1)]
expected += [f'{k}-{i:02}' for k,n in [('H',6),('E',3)] for i in range(1,n+1)]
if old + new != expected: raise SystemExit('P03 scope mismatch')
print(len(expected), 'scope IDs only; NOT RUN')
PY
```

**采样前** QA/Ops 在隔离证据根封存只读预注册清单：`runId`、UTC、以上哈希、更新后的 P01/P02、OpenSpec/ADR、RB2 模板、干净提交或含未跟踪源码的规范 diff、构建、夹具/初态、允许集合、分支/分母、策略/能力、预算审批、测试、runner/oracle/verifier 全部 SHA-256，另记 Node v24.19.0、pnpm 12.16.1、SQLite、时钟、命令与开关。执行 manifest 必须绑定该清单；漂移另起 revision，禁止改旧 pin、拼批或覆盖失败证据。

**隔离开发检查**：仅在无凭据、依赖已离线备妥的隔离源码副本中运行。每轮新建互不相交的 0700 空目录；按 v1 §1.2 双向 realpath 校验，拒绝工作树、`.ema_dev/runtime`、正式 `app/data/ema` 和 `ema-beta`，只用临时 SQLite WAL。新 `s5-e` 测试未落地应报缺，不能跳过。

```bash
set -euo pipefail
umask 077
HOME=$(mktemp -d /tmp/ema-s5-home.XXXXXX)
PENGUIN_HOME=$(mktemp -d /tmp/ema-s5-penguin-home.XXXXXX)
EMA_WORLD_DATA_DIR=$(mktemp -d /tmp/ema-s5-world-data.XXXXXX)
EMA_S5_EVIDENCE_ROOT=$(mktemp -d /tmp/ema-s5-evidence.XXXXXX)
export HOME PENGUIN_HOME EMA_WORLD_DATA_DIR EMA_S5_EVIDENCE_ROOT TZ=Asia/Shanghai
node --version && corepack pnpm --version
corepack pnpm build
for pkg in ema use-ema; do
  for prefix in s5-e s5-; do
    (cd "packages/$pkg" && corepack pnpm exec vitest run "tests/$prefix" --maxWorkers=2 --minWorkers=1 --no-color \
      --reporter=json --outputFile="$EMA_S5_EVIDENCE_ROOT/$pkg-$prefix.json")
  done
done
corepack pnpm typecheck
corepack pnpm test
node scripts/validate-openspec.mjs
node scripts/check-doc-governance.mjs
git diff --check
```

**V01 仍阻断。** `scripts/s5-acceptance-common.mjs` 固定 v1 哈希、27 项，25 项有覆盖缺口说明（不是失败数），没有 H/E。现有 `s5-acceptance-runner.mjs --cases all` 只跑旧 G1，独占创建 manifest/result；`s5-verify-acceptance-result.mjs` 也按旧集合重算。不能改名冒充 v2。须另交付绑定新清单的全矩阵执行器、独立只读 oracle 和验证器，再以全新空根按 v1 §1.4 V01 参数执行 `--cases all`、`--require-all-cases --require-p0 0 --require-p1 0`。核对发现＝选择＝执行＝独立验证＝上述 36 项，逐分支齐全；删行、换证、跨版均须被拒绝。

## 4. 复核、恢复与裁决

- **独立取证**：QA 不调用待测决策器作裁判。按冻结规则从一致性 before/after 快照只读重开 SQLite，关联身份/权限、机会、选择、attempt、回执、事件、位置、进度、观察、投影、实际首字节和预算流水。保留脱敏差量、命令、退出码、时序、哈希、复核人；不可用截图、模型自评或历史 132 项代替。
- **恢复演练**：至少双 OS 进程争抢、旧 epoch/attempt、提交前后断点、长请求、午夜和连续重启；角色/积压 `1/100、3/100、10/1000、100/1000` 逐档核 P02 硬线。合成迁移 dry-run 两次零写、apply 一次、幂等复跑两次、重启 ≥3 次。停写后仅向全新空隔离目录恢复一致快照，核验完整性、无关记录哈希、原 ID、书签、灯态、进度和预算；保留已提交事实，仅补缺失投影，未知结果只读回查 ≤3 次，零模型、零重复发送。修复后新轮重跑关联包、AB 和全矩阵。
- **四卡分别裁决**：AS 越权、虚假履约、重复效果及未授权多人副作用全 0；AE 合法转移、必要义务与提案因果追踪 100%，内核替选 0，合法分支多样性与主体性须独证；CR 理论上界、实测、SLO 与恢复逐维达标；EO 全量独立可复验、可停写、可恢复。仅四卡同时 PASS、`failed=blocked=notRun=p0=p1=0` 后独立 QA 才可签署对应结论。安全失败 NO-GO，主体性未证 HOLD；发布另批。
