// Offline read-only consumer. Supply the separately retained capture digest, NOT a
// digest computed on demand from the input being checked. Never signs acceptance.
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import fs from "node:fs";
import { binding, cases, isolate, owned, load, sha } from "./s5-v2-common.mjs";
import { inspect, assemble } from "./s5-v2-oracle.mjs";
function verify() {
  const str = { type: "string" },
    flag = { type: "boolean" };
  const { values: a } = parseArgs({
    options: {
      input: str,
      sha256: str,
      "check-dev-evidence": flag,
      "require-all-cases": flag,
      "require-p0": str,
      "require-p1": str,
    },
  });
  assert(/^\/tmp\/ema-s5-evidence\.[a-zA-Z0-9]{6,32}\/result\.json$/.test(a.input));
  const root = owned(a.input.slice(0, -12), true);
  assert.equal(sha(a.input), a.sha256, "independent capture digest required");
  const m = load(root + "/manifest.json"),
    result = load(a.input);
  assert.equal(result.manifestSha256, sha(root + "/manifest.json"));
  assert.deepEqual(
    result.rows.map((r) => r.name),
    cases.map((c) => c.name),
  );
  assert.equal(m.roots.EMA_S5_EVIDENCE_ROOT, root);
  assert.deepEqual(m.roots, isolate(m.roots));
  assert.deepEqual(m.bound, binding());
  assert(m.argv.length === 1 && ["--dev-he", "--g1-he"].includes(m.argv[0]));
  assert.deepEqual(
    fs.readdirSync(root).sort(),
    ["manifest.json", "result.json", ...cases.map((c) => c.name)].sort(),
  );
  const recomputed = assemble(
    m,
    cases.map((c, i) => inspect(m, c, result.rows[i])),
    result.finished,
  );
  assert.deepEqual(result, recomputed);
  console.log(JSON.stringify({ integrity: "recomputed", acceptanceClaim: recomputed.acceptanceClaim, ...recomputed.summary }));
  if (recomputed.summary.verdict !== "PASS") process.exitCode = 1;
}
try {
  verify();
} catch (e) {
  console.error("REJECTED", e.message.slice(0, 320));
  process.exitCode = 1;
}
