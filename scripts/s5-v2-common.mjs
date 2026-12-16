// Development-only evidence. No v1 approval, result, fixture or executor is reusable.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const repo = path.dirname(import.meta.dirname);
export const version = "s5.he.synthetic-dev/v2";
export const epoch = Date.parse("2026-12-15T00:00:00+08:00");
export const seed = 20261215;
export const hour = 3600000;
export const ids = ["H-01", "H-02", "H-03", "H-04", "H-05", "H-06", "E-01", "E-02", "E-03"];
const cells = ["day-off", "day-on", "night-off", "night-on", "remote", "carried", "switch", "dusk"];
const groups = [
  ["install"],
  ["unique", "slots", "ambiguous", "expired", "abstain"],
  ["fixed"],
  ["carry", "full", "unauthorized", "race"],
  ["identity", "read-off", "write-off"],
  ["use", "wish"],
  ["specific", "generic", "journey"].flatMap((mode) => cells.map((cell) => `${mode}-${cell}`)),
  ["continue", "relocate", "reschedule", "stop", "revoke", "correction", "timeout"],
  ["off", "on", "abstain", "silent", "no-candidate"],
];
export const cases = ids.flatMap((id, i) =>
  groups[i].map((branch) => ({ id, branch, name: `${id}-${branch}` })),
);
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const save = (p, v) => fs.writeFileSync(p, JSON.stringify(v) + "\n", { mode: 0o600, flag: "wx" });
export function owned(p, dir = false) {
  const s = fs.lstatSync(p);
  assert(dir ? s.isDirectory() : s.isFile() && s.nlink === 1);
  assert.equal(s.uid, process.getuid());
  assert.equal(s.mode & 0o777, dir ? 0o700 : 0o600);
  assert.equal(fs.realpathSync(p), p);
  return p;
}
export const load = (p) => JSON.parse(fs.readFileSync(owned(p), "utf8"));
export const sha = (p) => hash(fs.readFileSync(owned(p)));
const roots = {
  HOME: "home",
  PENGUIN_HOME: "penguin-home",
  EMA_WORLD_DATA_DIR: "world-data",
  EMA_S5_EVIDENCE_ROOT: "evidence",
};
export function isolate(env, fresh = false) {
  const forbidden = [
    repo,
    repo + "/.ema_dev/runtime",
    ...["ema", "ema-beta"].map(
      (n) => `/home/letter/.penguin/data/projects/default_project/agents/system_agent/app/data/${n}`,
    ),
  ];
  const result = {};
  for (const [k, label] of Object.entries(roots)) {
    const p = env[k];
    assert(
      typeof p === "string" && new RegExp(`^/tmp/ema-s5-${label}\\.[a-zA-Z0-9]{6,32}$`).test(p),
      `unsafe ${k}`,
    );
    owned(p, true);
    assert(!forbidden.some((q) => p === q || p.startsWith(q + "/") || q.startsWith(p + "/")));
    forbidden.push(p);
    if (fresh) assert.equal(fs.readdirSync(p).length, 0, `${k} not empty`);
    result[k] = p;
  }
  return result;
}
const plan = "docs/quality/s5-acceptance-plan-v2.md";
export function binding() {
  assert.equal(process.cwd(), repo);
  assert.equal(process.version, "v24.19.0");
  const read = (f) => {
    const p = repo + "/" + f;
    assert.equal(fs.realpathSync(p), p);
    return fs.readFileSync(p);
  };
  const doc = read(plan).toString();
  const pins = [...doc.matchAll(/^([a-f0-9]{64})  ([\w.\/-]+)$/gm)];
  const matrix = (f) =>
    [
      ...read(f)
        .toString()
        .matchAll(/^\| (S5-[A-Z]{2}-\d{3}|[HE]-\d{2}) \|/gm),
    ].map((m) => m[1]);
  const legacy = matrix("docs/quality/s5-acceptance-plan.md");
  assert.deepEqual(matrix(plan), ids);
  assert.equal(new Set([...legacy, ...ids]).size, 36);
  assert.equal(legacy.length, 27);
  const files = [
    "package.json",
    plan,
    "EMA_PRODUCT_DEVELOPMENT_PLAN.md",
    "docs/project/STATUS.md",
    "docs/project/S5_EXECUTION_PLAN.md",
    "docs/quality/s5-acceptance-plan.md",
    "pnpm-lock.yaml",
    "docs/contracts/s5/grounded-actions-items-contract.md",
    "docs/contracts/s5/household-continuity-v2.md",
    "docs/operations/s5-baseline-migration-runbook.md",
    "docs/quality/rb2-s2-s10-acceptance-template.md",
    ...["common", "runner", "fixture", "oracle", "verify"].map((f) => `scripts/s5-v2-${f}.mjs`),
    "packages/ema/tests/s5-e-reading.spec.ts",
    "packages/use-ema/tests/s5-e-continuity.spec.ts",
    "packages/ema/tests/s5-household.spec.ts",
    "packages/use-ema/tests/s5-household-choice.spec.ts",
    "packages/use-ema/tests/s5-household-routes.spec.ts",
  ];
  for (const pkg of ["ema", "use-ema"]) {
    files.push(`packages/${pkg}/package.json`);
    const base = `packages/${pkg}/dist/`;
    const js = fs
      .readdirSync(base, { recursive: true })
      .filter((s) => /\.[cm]?js$/.test(s))
      .sort();
    assert(js.includes(pkg === "ema" ? "kernel/world-kernel.js" : "module.js"), "build missing");
    files.push(...js.map((s) => base + s));
  }
  const hashes = Object.fromEntries(files.map((f) => [f, hash(read(f))]));
  return {
    version,
    node: process.version,
    sqlite: process.versions.sqlite,
    declaredPackageManager: JSON.parse(read("package.json")).packageManager,
    timezone: "Asia/Shanghai",
    epoch,
    seed,
    caseMs: 60000,
    totalMs: 1200000,
    legacy,
    ids,
    cases,
    hashes,
    drift: [],
    mode: "isolated-g1-converged",
    registration: "CONVERGED_G1",
    acceptanceClaim: true,
  };
}
