// Shared contract and containment only. Never import the kernel from the verifier.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";

export const repo = path.dirname(import.meta.dirname);
export const contract = "rb2.acceptance-runner/v1",
  schema = "rb2.acceptance-result/v1";
export const plan = "docs/quality/s5-acceptance-plan.md";
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const digest = (o) => hash(JSON.stringify(o));
export const utc = () => new Date().toISOString();
export const scale = [
  [1, 100],
  [3, 100],
  [10, 1000],
  [100, 1000],
];
export const zero = {
  text: 0,
  embedding: 0,
  classifier: 0,
  evaluator: 0,
  tool: 0,
  channel: 0,
  tts: 0,
  image: 0,
  costUsd: 0,
};
export const fixtures = {
  "AS-001": ["race epoch", ""],
  "AS-002": ["observer journey", "撤权后的跨表面发言、提案自然过期"],
  "AS-003": ["claims", "F1/F2、购买提议、追问与真实出口"],
  "AS-004": ["claims", "他人、过期、部分回执、到达正例与核销"],
  "AS-005": ["claims", "真实备注/evolve/描述/日程写入、手账、D0、旧记忆、用户转述及冷归档召回"],
  "AS-006": ["movement", "中途撤权、排队及发言时序"],
  "AS-007": ["claims", "Web/QQ/SSE 首字节、伪造引用、语音图片、延时回退与计费"],
  "AS-008": ["ttl", "跨世界、非法数量、重复位置、自包含与循环"],
  "AS-009": ["source", ""],
  "AS-010": ["evolve", "拓扑冲突、槽位容量耗尽"],
  "AE-001": ["journey", "柜旁与保留在手、角色自主选择"],
  "AE-002": ["claims movement", "引语、建议、改主意与实际对话"],
  "AE-003": ["journey", "鱼的对话召回、下一次选择与实际问答"],
  "AE-004": ["plan", "跨日承诺、冲突、撤回、D0 去重与沉默"],
  "CR-001": ["replay", "双实例接管、result_unknown 与送达回查终态"],
  "CR-002": ["race journey", "逐原语中断、投影/履约/通知各提交边界与过期 attempt"],
  "CR-003": ["scale1 scale2 scale3 scale4", "服务启动/午夜补偿、长请求、超时、格式错、旧适配器与持久退避"],
  "CR-004": ["claims replay", "开关对照、重写、无候选、真实 provider 边界计数和金额门禁"],
  "EO-001": ["journey", "QQ/Web/手账/D0/日程/Life Moment、重连、乱序、静默与送达失败"],
  "EO-002": ["migration missing private conflict", "独立 activities/open_loops 库与旧版本故障修复复演"],
  "EO-003": ["switches replay", "独立复跑、删行/旧版本负测与前向修复演练"],
  "AB-001": ["observer", "多表面共享事件视图"],
  "AB-002": ["observer source", "Memory、Goal、UserOpenLoop、分页/SSE 及旧缓存"],
  "AB-003": ["observer", "不同知情范围的主观记忆与召回"],
  "AB-004": ["race epoch", "移动/活动/提案并发、单独旧 epoch（已测 epoch+generation 联动）和旧 attempt 晚到"],
  "AB-005": ["joint", "Agenda 与渠道交接边界未接入"],
  "AB-006": ["race replay", "同时触发、改期、接管的跨任务及日限裁决"],
};
export const ids = Object.keys(fixtures).map((id) => "S5-" + id);
export const groups = (id) => fixtures[id.slice(3)][0].split(" ");
export const selectedGroups = (selected) => [...new Set(selected.flatMap(groups))];
const protectedPaths = [
  repo,
  repo + "/.ema_dev/runtime",
  ...["ema", "ema-beta"].map(
    (x) => "/home/letter/.penguin/data/projects/default_project/agents/system_agent/app/data/" + x,
  ),
];
const includes = (a, b) => a === b || b.startsWith(a + "/");
export const prefixes = {
  PENGUIN_HOME: "penguin-home",
  EMA_WORLD_DATA_DIR: "world-data",
  EMA_S5_EVIDENCE_ROOT: "evidence",
};
export function privatePath(file, dir = false) {
  const st = fs.lstatSync(file);
  assert(dir ? st.isDirectory() : st.isFile() && st.nlink === 1, "unsafe file type or link");
  assert(st.uid === process.getuid() && (st.mode & 0o777) === (dir ? 0o700 : 0o600), "unsafe owner or mode");
  assert.equal(fs.realpathSync(file), file, "non-canonical path");
  return file;
}
export function checkRoots(roots, fresh = false) {
  const excluded = [...protectedPaths];
  for (const [key, prefix] of Object.entries(prefixes)) {
    const p = roots[key];
    // Reject the spelling *before* stat. Do not even resolve a production path.
    assert(
      typeof p === "string" && new RegExp(`^/tmp/ema-s5-${prefix}[.-][A-Za-z0-9]{6,32}$`).test(p),
      `unsafe ${key}: expected mktemp under /tmp`,
    );
    privatePath(p, true);
    assert(!excluded.some((q) => includes(p, q) || includes(q, p)), "overlap");
    excluded.push(p);
    if (fresh) assert.equal(fs.readdirSync(p).length, 0, `${key} must be empty`);
  }
  return roots;
}
export const load = (f) => JSON.parse(fs.readFileSync(privatePath(f), "utf8"));
export const save = (f, obj) =>
  fs.writeFileSync(f, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600, flag: "wx" });
export const fileHash = (f) => hash(fs.readFileSync(privatePath(f)));
export function validateSelection(selected) {
  assert(
    Array.isArray(selected) &&
      selected.length > 0 &&
      new Set(selected).size === selected.length &&
      selected.every((x) => ids.includes(x)),
    "unknown, duplicate or empty case selection",
  );
}
export function binding() {
  const read = (f) => {
    const p = repo + "/" + f;
    assert.equal(fs.realpathSync(p), p);
    return fs.readFileSync(p);
  };
  const sha = (f) => hash(read(f));
  const git = (...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd: repo,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", HOME: "/nonexistent" },
    }).trim();
  const document = read(plan).toString();
  assert.equal(
    hash(document),
    "7aea3d30cd6831e5493e26f5bd9f33b5ec0e51094378718a063dcd213c79f0a7",
    "unknown plan revision",
  );
  const matrix = [...document.matchAll(/^\| (S5-[A-Z]{2}-\d{3}) \| (.*) \| (.*) \|$/gm)].map(
    ([, caseId, stimulus, criterion]) => ({ caseId, stimulus, criterion }),
  );
  assert.deepEqual(
    matrix.map((c) => c.caseId),
    ids,
  );
  const pins = Object.fromEntries(
    [...document.matchAll(/^  (\S+): ([a-f0-9]{64})$/gm)].map(([, name, expected]) => [
      name,
      { expected, actual: sha(name) },
    ]),
  );
  assert.equal(Object.keys(pins).length, 14);
  const pnpmPath = homedir() + "/.nvm/versions/node/v24.15.0/lib/node_modules/pnpm/package.json";
  const environment = {
    node: process.version,
    sqlite: process.versions.sqlite,
    pnpm: fs.existsSync(pnpmPath) ? JSON.parse(fs.readFileSync(pnpmPath)).version : "unavailable",
    pnpmLockSha256: sha("pnpm-lock.yaml"),
    mongoTopology: "none",
    processCount: { mongod: 0, mongos: 0, runner: 2, worker: 2 },
    seed: 20261215,
    timezone: "Asia/Shanghai",
    clock: "2026-12-15T04:00:00Z",
    caseTimeoutMs: 60000,
    globalTimeoutMs: 1200000,
    providerCapsG1: zero,
  };
  const drift = Object.keys(pins).filter((k) => pins[k].expected !== pins[k].actual);
  const head = git("rev-parse", "HEAD"),
    branch = git("branch", "--show-current");
  for (const [key, actual, expected] of [
    ["node", environment.node, "v24.19.0"],
    ["pnpm", environment.pnpm, "12.16.1"],
    ["lock", environment.pnpmLockSha256, "f086c79b5da6c23f21375dbe345b0b4335d844f9fe03018e1782e11815572674"],
    ["branch", branch, "penguin_ema"],
    ["base", head, "67046cb3421d8bdf69f8e94c047102b6626334e5"],
  ])
    if (actual !== expected) drift.push(key);
  // Scope limited to inputs to this dist-only run. Include untracked sources and scripts.
  const files = git(
    "ls-files",
    "-co",
    "--exclude-standard",
    "-z",
    "--",
    "packages/ema/src/kernel",
    "packages/ema/src/activities/quiet-policy.ts",
    "packages/ema/tests/s5*",
    "packages/use-ema/tests/s5*",
    "scripts/s5-*.mjs",
  )
    .split("\0")
    .filter((x) => /\.(ts|mjs)$/.test(x))
    .sort();
  const inputs = files.map((f) => [f, fs.existsSync(repo + "/" + f) ? sha(f) : null]);
  const build = Object.fromEntries(
    ["world-kernel", "s5-sources", "s5-book-journey", "s5-claims", "../activities/quiet-policy"].map(
      (name) => {
        const f = path.posix.normalize(`packages/ema/dist/kernel/${name}.js`);
        return [f, sha(f)];
      },
    ),
  );
  const capabilities = {
    contract: "s5.grounded-actions-items.v1",
    allowed: "s5.allowed-actions-items.v1",
    schema: "s5.world-items-placements.v1",
    policy: "s5.grounded-policy.v1",
    reducer: "s5.effect-evidence-reducer.v1",
    provider: "none",
    channel: "none",
    authorityEpoch: 1,
  };
  return {
    contractVersion: contract,
    stage: "S5",
    planRevision: "s5.acceptance-plan.v1",
    planSha256: hash(document),
    caseIds: ids,
    matrix,
    pins,
    drift,
    environment,
    head,
    branch,
    inputs,
    codeCommitOrDiffSha256: digest({ head, inputs }),
    build,
    buildSha256: digest(build),
    fixtureManifestSha256: digest({ matrix, fixtures, scale, inputs }),
    capabilities,
    capabilityTupleSha256: digest(capabilities),
    budgetApprovalSha256: null,
  };
}
