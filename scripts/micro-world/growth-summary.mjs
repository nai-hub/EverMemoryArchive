import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trials, scene, act, end, limit, days, transferCases } from "./growth.mjs";
import { digest } from "./needs.mjs";
const selected = process.argv[2];
const plan = trials.filter((t) => !selected || t.study === selected);
assert.ok(plan.length);
const source = process.argv[3] ?? new URL("growth.jsonl", import.meta.url);
const all = readFileSync(source, "utf8").trim().split("\n").map(JSON.parse);
if (plan.some((t) => t.study === "E11") && all.some((r) => r.id.endsWith("-keep")))
  plan.push(...transferCases(all));
const checked = [];
const results = [];
for (const t of plan) {
  const rows = all.filter((r) => r.id === t.id);
  assert.ok(rows.length > 0 && rows.length <= limit(t), t.id);
  const history = [...(t.history ?? [])];
  for (const [j, r] of rows.entries()) {
    const i = history.length;
    checked.push(r);
    assert.equal(r.i, i);
    assert.equal(r.day, t.study === "E11" ? days[i] : t.study === "E11B" ? 1 : 8);
    const { input } = scene(t, history);
    assert.equal(r.inputHash, digest(input));
    if (r.status !== "completed") {
      assert.equal(j, rows.length - 1);
      assert.ok(
        ["delivery_unknown", "blocked", "parse_failed", "usage_rejected", "apply_failed"].includes(
          r.status,
        ),
      );
      assert.equal(r.receipt, undefined);
      break;
    }
    assert.deepEqual(r.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    const { prompt_tokens: p, response_tokens: b, thoughts_tokens: h } = r.tokens;
    assert.ok(
      [p, b, h].every((x) => Number.isSafeInteger(x) && x >= 0) &&
        p > 0 &&
        b > 0 &&
        p <= 3072 &&
        b + h <= 4000,
    );
    assert.deepEqual(JSON.parse(r.raw), r.call);
    const result = act(t, history, r.call);
    assert.deepEqual(result, r.receipt);
    assert.equal(end(t, history, result), r.done);
    assert.equal(r.done, j === rows.length - 1);
    history.push(r);
  }
  const complete =
    history.length === rows.length + (t.history?.length ?? 0) && history.every((r) => r.receipt.ok);
  const kinds = history.map((r) => r.receipt.kind);
  console.log(
    t.id,
    history.map((r) => r.call.tool + "/" + r.call.target + "(" + r.receipt.kind + ")").join(" → "),
    complete ? "" : rows.at(-1).status,
  );
  results.push({ ...t, kinds, complete });
}
assert.equal(
  checked.length,
  selected ? all.filter((r) => r.id.startsWith(selected + "-")).length : all.length,
);
for (const study of new Set(plan.map((t) => t.study))) {
  const rows = checked.filter((r) => r.id.startsWith(study + "-"));
  const billed = rows.filter((r) => r.tokens);
  const output = (r) => r.tokens.thoughts_tokens + r.tokens.response_tokens;
  console.log(study, {
    rows: rows.length,
    confirmed: rows.filter((r) => r.status === "completed").length,
    completedCases: results.filter((r) => r.study === study && r.complete).length,
    input: billed.reduce((s, r) => s + r.tokens.prompt_tokens, 0),
    output: billed.reduce((s, r) => s + output(r), 0),
    peak: Math.max(...billed.map(output)),
  });
}
