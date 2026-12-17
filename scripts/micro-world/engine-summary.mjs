import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { simulate } from "./engine-bench.mjs";
import { checkSpace } from "./engine-space.mjs";
const r = JSON.parse(
  readFileSync(process.argv[2] ?? new URL("engine.json", import.meta.url), "utf8"),
);
assert.deepEqual(r.space, checkSpace());
assert.equal(r.runs.length, 9);
assert.equal(r.contention.winners.length, 1);
assert.equal(r.contention.raw, 100);
assert.equal(r.contention.staleWrites, 0);
assert.equal(r.save.sha, r.restore.before);
assert.equal(r.save.next, r.restore.next);
const days = simulate(null, 31).samples;
for (const replay of [r.full, [...r.save.samples, ...r.restore.samples]]) {
  assert.deepEqual(
    replay.map((x) => [x.day, x.sha, x.bytes]),
    days.map((x) => [x.day, x.sha, x.bytes]),
  );
}
const q = (a, p = 0.5) => [...a].sort((a, b) => a - b)[Math.ceil(p * a.length) - 1];
for (const row of r.runs) {
  assert.equal(row.sweeps.length, 21);
  assert.equal(row.save.length, 3);
  assert.equal(row.restore.length, 3);
  assert.ok(row.bytes > 0 && row.count >= row.actors);
  assert.ok(
    [...row.sweeps, ...row.save, ...row.restore].every((n) => Number.isFinite(n) && n >= 0),
  );
  console.log(
    row.total,
    row.actors,
    row.rooms,
    "visible",
    row.count,
    "median / p95 / save / restore (ms)",
    ...[q(row.sweeps), q(row.sweeps, 0.95), q(row.save), q(row.restore)].map((n) => n.toFixed(3)),
  );
}
console.log(
  "days",
  days.length,
  "median ms",
  q(r.full.map((d) => d.ms)),
  "bytes",
  days.at(-1).bytes,
);
