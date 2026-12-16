// In an offline built copy ONLY, with four empty mktemp roots per P03 v2:
//   TZ=Asia/Shanghai node scripts/s5-v2-runner.mjs --dev-he
// 2 = complete development capture, acceptance blocked. 1 = stop and retain evidence.
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { repo, isolate, binding, save, sha, cases } from "./s5-v2-common.mjs";
import { inspect, assemble } from "./s5-v2-oracle.mjs";

function run() {
  process.umask(0o077);
  assert(
    process.argv.slice(2).length === 1 && ["--dev-he", "--g1-he"].includes(process.argv[2]),
    "pass --dev-he or --g1-he",
  );
  assert.equal(process.env.TZ, "Asia/Shanghai");
  const roots = isolate(process.env, true),
    root = roots.EMA_S5_EVIDENCE_ROOT;
  const bound = binding();
  const manifest = { bound, roots, runId: randomUUID(), started: Date.now(), argv: process.argv.slice(2) };
  save(root + "/manifest.json", manifest);
  const seal = sha(root + "/manifest.json");
  console.log(`evidence=${root} manifestSha256=${seal} mode=${bound.mode}`);
  const deadline = manifest.started + bound.totalMs;
  let groupStart, group;
  const measurements = [];
  for (const item of cases) {
    const { name, id } = item;
    if (id !== group) {
      group = id;
      groupStart = Date.now();
    }
    isolate(roots);
    assert.equal(sha(root + "/manifest.json"), seal);
    const dir = roots.EMA_WORLD_DATA_DIR + "/" + name,
      out = root + "/" + name;
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.mkdirSync(out, { mode: 0o700 });
    const args = [
      "--permission",
      ...Object.values(roots).map((p) => "--allow-fs-read=" + p),
      ...[
        "scripts",
        "packages/ema/dist",
        "packages/use-ema/dist",
        "packages/use-ema/node_modules",
        "node_modules",
        "packages/ema/node_modules",
        "packages/ema/package.json",
        "packages/use-ema/package.json",
        "package.json",
      ].map((p) => "--allow-fs-read=" + repo + "/" + p),
      "--allow-fs-write=" + dir,
      "--allow-fs-write=" + out,
      ...(name === "H-04-race" ? ["--allow-child-process"] : []),
      repo + "/scripts/s5-v2-fixture.mjs",
      name,
    ];
    const started = Date.now();
    const timeout = Math.min(groupStart + bound.caseMs, deadline) - started;
    assert(timeout > 0, "deadline");
    const proc = spawnSync(process.execPath, args, {
      env: {
        ...roots,
        TMPDIR: dir,
        TZ: bound.timezone,
        NODE_NO_WARNINGS: "1",
        S5_MANIFEST: seal,
        PATH: "/usr/bin:/bin",
      },
      encoding: "utf8",
      timeout,
      killSignal: "SIGKILL",
    });
    const finished = Date.now();
    if (proc.status !== 0 || proc.error) {
      save(out + "/stop.json", {
        name,
        started,
        finished,
        exit: proc.status,
        signal: proc.signal,
        code: proc.error?.code,
      });
      throw Error(
        `${name} stopped: ${proc.error?.code ?? proc.signal ?? proc.status} ${proc.stderr?.slice(0, 1300)}`,
      );
    }
    const timing = { name, started, finished, exit: proc.status };
    save(out + "/execution.json", timing);
    measurements.push(inspect(manifest, item)); // stop before the next writer on a bad invariant
    assert(Date.now() <= Math.min(groupStart + bound.caseMs, deadline));
  }
  assert.deepEqual(bound, binding());
  assert.equal(sha(root + "/manifest.json"), seal);
  const result = assemble(manifest, measurements, Date.now());
  save(root + "/result.json", result);
  console.log(JSON.stringify(result.summary));
  console.log(`resultSha256=${sha(root + "/result.json")} verdict=${result.summary.verdict}`);
  process.exitCode = result.summary.verdict === "PASS" ? 0 : 1;
}
try {
  run();
} catch (e) {
  console.error("STOP", e.stack.slice(0, 1750));
  process.exitCode = 1;
}
