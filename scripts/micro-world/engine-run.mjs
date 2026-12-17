import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir, cpus } from "node:os";
import assert from "node:assert/strict";
import { WorldModel } from "@sharpee/world-model";
import { simulate, hash } from "./engine-bench.mjs";
import { race } from "./engine-race.mjs";
import { checkSpace } from "./engine-space.mjs";
const root = mkdtempSync(join(tmpdir(), "ema-e14a-"));
console.log(root);
function child(mode, ...args) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("engine-child.mjs", import.meta.url)),
        mode,
        root,
        ...args.map(String),
      ],
      { encoding: "utf8", timeout: 120000 },
    ),
  );
}
const w = new WorldModel();
for (let i = 0; i < 1295; i++) w.createEntity("item", "object");
assert.throws(() => w.createEntity("overflow", "object"), /ID overflow/);
assert.ok(w.removeEntity("o01"));
assert.throws(() => w.createEntity("still full", "object"), /ID overflow/);
const boundary = { accepted: 1295, last: "ozz", failed: 1296, deleteReclaims: false };
assert.ok(w.hasEntity("ozz"));
const space = checkSpace();
const contention = await race(root);
const save = child("save");
const restore = child("restore");
assert.equal(save.sha, restore.before);
assert.equal(save.next, restore.next);
const full = simulate(null, 31).samples;
const restarted = [...save.samples, ...restore.samples];
assert.deepEqual(
  restarted.map((r) => r.sha),
  full.map((r) => r.sha),
);
assert.equal(hash(readFileSync(join(root, "checkpoint.json"))), full[14].sha);
const runs = [];
for (const params of [
  [10, 2, 2],
  [100, 2, 2],
  [1000, 2, 2],
  [10000, 2, 2],
  [10000, 2, 100],
  [10000, 10, 100],
  [10000, 50, 100],
  [10000, 100, 100],
  [10000, 100, 1],
]) {
  const result = child("bench", ...params);
  runs.push(result);
  console.log(
    ...params,
    result.count,
    result.sweeps.slice().sort((a, b) => a - b)[10],
    result.bytes,
  );
}
const pkg = JSON.parse(
  readFileSync(new URL("node_modules/@sharpee/world-model/package.json", import.meta.url)),
);
const data = {
  node: process.version,
  cpu: cpus()[0].model,
  sharpee: pkg.version,
  boundary,
  space,
  contention,
  save,
  restore,
  full,
  runs,
};
writeFileSync(join(root, "engine.json"), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ space, contention, boundary }));
