import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "ema-m5-"));
const worker = fileURLToPath(new URL("../packages/ema/tests/m5-world-worker.mjs", import.meta.url));
function run(name, mode, expected = 0) {
  const child = spawnSync(process.execPath, [worker, join(dir, name + ".sqlite"), mode], {
    encoding: "utf8",
    timeout: 60000,
  });
  if (child.error) throw child.error;
  assert.equal(child.status, expected, child.stderr);
  return child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
try {
  const continuous = run("continuous", "continuous");
  assert.equal(continuous.length, 32);
  for (const mode of ["before", "after"]) {
    const partial = run(mode, mode, 45);
    assert.equal(partial.length, 14);
    const restored = run(mode, "resume-" + mode);
    assert.deepEqual([...partial, ...restored], continuous);
  }
  console.log(
    JSON.stringify({
      days: 31,
      crashDay: 15,
      commitWindows: ["before", "after"],
      ...continuous.at(-1),
    }),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
