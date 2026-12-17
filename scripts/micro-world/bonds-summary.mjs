import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trials, scene, act, end, limit, dayOf } from "./bonds.mjs";
import { digest } from "./needs.mjs";

const selected = process.argv[2];
const plan = trials.filter((t) => !selected || t.study === selected);
assert.ok(plan.length);
const source = process.argv[3] ?? new URL("bonds.jsonl", import.meta.url);
const all = readFileSync(source, "utf8").trim().split("\n").map(JSON.parse);
const checked = [];
const results = [];

for (const t of plan) {
  const rows = all.filter((r) => r.id === t.id);
  assert.ok(rows.length > 0 && rows.length <= limit(t), t.id);
  const history = [];
  for (const [j, r] of rows.entries()) {
    const i = history.length;
    checked.push(r);
    assert.equal(r.i, i);
    assert.equal(r.day, dayOf(t, i));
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
  const complete = history.length === rows.length && history.every((r) => r.receipt.ok);
  const trace = history
    .map(
      (r) =>
        `${r.call.tool}/${r.call.target}(${r.receipt.kind})` +
        (r.call.text ? `「${r.call.text}」` : ""),
    )
    .join(" → ");
  console.log(t.id, trace, complete ? "" : rows.at(-1).status);
  results.push({ ...t, history, complete });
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
