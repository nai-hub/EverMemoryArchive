#!/usr/bin/env node
// G1 only. Refuse existing evidence: manifest and result are always created exclusively.
import fs from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import {
  binding,
  contract,
  ids,
  validateSelection,
  selectedGroups,
  repo,
  checkRoots,
  prefixes,
  save,
  hash,
  utc,
} from "./s5-acceptance-common.mjs";
import { assemble } from "./s5-verify-acceptance-result.mjs";

function run() {
  process.umask(0o077);
  const str = { type: "string" },
    opt = parseArgs({ options: { "runner-contract": str, cases: str, manifest: str, output: str } }).values;
  assert.equal(opt["runner-contract"] ?? contract, contract);
  const selected = opt.cases === undefined || opt.cases === "all" ? ids : opt.cases.split(",");
  validateSelection(selected);
  const evidence =
    process.env.EMA_S5_EVIDENCE_ROOT ??
    process.env.EVIDENCE_ROOT ??
    (opt.output ? path.dirname(opt.output) : opt.manifest ? path.dirname(opt.manifest) : undefined);
  const roots = checkRoots(
    Object.fromEntries(
      Object.entries(prefixes).map(([k, p]) => [
        k,
        process.env[k] ??
          (k === "EMA_S5_EVIDENCE_ROOT" ? evidence : undefined) ??
          fs.mkdtempSync("/tmp/ema-s5-" + p + "."),
      ]),
    ),
    true,
  );
  const root = roots.EMA_S5_EVIDENCE_ROOT;
  if (process.env.EVIDENCE_ROOT !== undefined) assert.equal(process.env.EVIDENCE_ROOT, root);
  const output = root + "/result.json",
    manifest = root + "/manifest.json";
  assert.equal(opt.output ?? output, output);
  assert.equal(opt.manifest ?? manifest, manifest);
  const bound = binding();
  const startedAtUtc = utc();
  const m = {
    ...bound,
    runId: randomUUID(),
    frozen_at_utc: startedAtUtc,
    roots,
    selected,
    evidence: { root, retainOnFailure: true, cleanupCommand: "none; manual realpath-checked cleanup only" },
    executor: "G1 synthetic dist-only; no external endpoints",
    argv: process.argv,
    cwd: process.cwd(),
  };
  save(manifest, m);
  console.log("EMA_S5_EVIDENCE_ROOT=" + root);
  const env = {
    ...roots,
    HOME: roots.PENGUIN_HOME,
    TMPDIR: roots.EMA_WORLD_DATA_DIR,
    TZ: bound.environment.timezone,
    PATH: "/usr/bin:/bin",
    NODE_NO_WARNINGS: "1",
    S5_MIGRATION_APPLY_ENABLED: "true",
  };
  const fixture = repo + "/scripts/s5-acceptance-fixture.mjs";
  const deadline = Date.now() + bound.environment.globalTimeoutMs;
  for (const name of selectedGroups(selected)) {
    checkRoots(roots);
    const dir = roots.EMA_WORLD_DATA_DIR + "/" + name;
    fs.mkdirSync(dir, { mode: 0o700 });
    const args = [
      "--permission",
      ...Object.values(roots).map((p) => "--allow-fs-read=" + p),
      "--allow-fs-read=" + repo + "/scripts",
      "--allow-fs-read=" + repo + "/packages/ema/dist",
      "--allow-fs-write=" + dir,
      ...(["race", "epoch"].includes(name) ? ["--allow-child-process"] : []),
      fixture,
      name,
    ];
    const start = utc(),
      timeout = Math.min(bound.environment.caseTimeoutMs, deadline - Date.now());
    const p =
      timeout > 0
        ? spawnSync(process.execPath, args, {
            env,
            cwd: repo,
            timeout,
            encoding: "utf8",
            maxBuffer: 4 * 1024 * 1024,
          })
        : {};
    const command = {
      runId: m.runId,
      name,
      cwd: repo,
      argv: [process.execPath, ...args],
      start,
      end: utc(),
      exitCode: p.status ?? null,
      signal: p.signal ?? null,
      stdoutSha256: hash(p.stdout || ""),
      stderrSha256: hash(p.stderr || ""),
      error: p.error?.code ?? (timeout <= 0 ? "GLOBAL_TIMEOUT" : null),
    };
    fs.writeFileSync(`${root}/${name}.stdout`, p.stdout || "", { flag: "wx" });
    fs.writeFileSync(`${root}/${name}.stderr`, p.stderr || "", { flag: "wx" });
    save(`${root}/${name}.json`, command);
    if (p.status !== 0) console.error(name, p.status, p.error?.code, p.stderr?.slice(0, 700));
  }
  const result = assemble(m, utc());
  save(output, result);
  for (const [key, value] of Object.entries(result.drills))
    console.log(key, value.errors, value.capacity ?? "");
  console.log(
    JSON.stringify({
      output,
      drift: m.drift,
      summary: result.summary,
      acceptanceClaim: result.acceptanceClaim,
    }),
  );
  if (!result.acceptanceClaim) process.exitCode = 1;
}
try {
  run();
} catch (e) {
  console.error("S5 runner refused:", e.message);
  process.exitCode = 2;
}
