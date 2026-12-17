import assert from "node:assert/strict";
import { trials, validate, rule, replay, prompt } from "./occasion.mjs";
import { actorInput, readRows } from "./events.mjs";
import { overlay } from "./occasion-room.mjs";
import { digest } from "./needs.mjs";
import { checkUsage } from "./series.mjs";
const data = readRows(process.argv[2] ?? new URL("occasion.jsonl", import.meta.url));
const earlier = readRows(new URL("events.jsonl", import.meta.url));
const pending = new Map(data.map((r) => [r.id, r]));
assert.equal(pending.size, data.length);
const confirmed = [],
  results = [],
  actors = [];
function verify(id, input) {
  const row = pending.get(id);
  assert.ok(row, id + " missing");
  pending.delete(id);
  assert.equal(row.inputHash, digest(input));
  if (row.status !== "completed") {
    assert.ok(
      ["delivery_unknown", "parse_failed", "blocked", "usage_rejected", "apply_failed"].includes(
        row.status,
      ),
    );
    if (row.status === "usage_rejected") {
      assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
      assert.throws(() => checkUsage(row.tokens), /Invalid usage/);
      assert.equal(row.event, undefined);
      assert.equal(row.after, undefined);
    }
    console.log("excluded", id, row.status);
    return;
  }
  assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
  checkUsage(row.tokens);
  confirmed.push(row);
  return row;
}
for (const t of trials) {
  const { room, history } = replay(t.c);
  const p = verify(t.id, prompt(t));
  if (!p) continue;
  const admission = validate(JSON.parse(p.raw));
  assert.deepEqual(p.event, admission.event);
  assert.equal(p.reason, admission.reason);
  const e = p.event;
  console.log(t.id, e?.op ?? p.reason, e?.target ?? "", e?.detail ?? "");
  if (!e) continue;
  results.push({ ...t, e });
  const world = overlay(room, e);
  if (t.visible && !t.rev && e.op !== "none") {
    const view = world.view();
    const a = verify(t.id + "-actor", actorInput(view, history));
    if (!a) continue;
    assert.deepEqual(a.call, JSON.parse(a.raw));
    assert.equal(a.view, view);
    assert.deepEqual(a.receipt, world.act(a.call));
    assert.deepEqual(a.after, world.snapshot());
    const baseline = earlier.find((r) => r.id === t.c.id && r.i === 15);
    const original = replay(t.c);
    assert.equal(baseline.inputHash, digest(actorInput(original.room.view(), original.history)));
    assert.deepEqual(JSON.parse(baseline.raw), baseline.call);
    actors.push({
      id: t.id,
      tool: a.call.tool,
      target: a.call.target,
      ok: a.receipt.ok,
      baseline: baseline.call.tool + "/" + baseline.call.target,
      inspectEvent: a.call.tool === "inspect" && a.call.target === e.target,
    });
  }
}
assert.equal(pending.size, 0);
function stats(label, set) {
  const actual = set.filter((t) => t.e.op !== "none");
  const counts = Object.fromEntries(
    ["none", "add", "trace", "pause"].map((op) => [op, set.filter((t) => t.e.op === op).length]),
  );
  const unique = (f) => new Set(actual.map((t) => f(t.e))).size;
  const letters = set.filter((t) => t.c.event?.kind === "letter");
  const jam = set.filter((t) => t.c.event?.kind === "jam");
  console.log(label, {
    n: set.length,
    ...counts,
    uniqueDetail: unique((e) => e.detail),
    uniquePair: unique((e) => e.op + "/" + e.target),
    targets: Object.fromEntries(
      [...new Set(actual.map(({ e }) => e.target))].map((name) => [
        name,
        actual.filter((t) => t.e.target === name).length,
      ]),
    ),
    lighting: actual.filter(({ e }) => /光|阳|照|影/.test(e.detail)).length,
    letter: [
      letters.filter(({ e }) => /信封|信纸|海边|潮水|贝壳|小屋|窗台/.test(e.target + e.detail))
        .length,
      letters.length,
    ],
    box: [jam.filter(({ e }) => e.target === "八音盒").length, jam.length],
    spring: [jam.filter(({ e }) => /发条|卡住/.test(e.detail)).length, jam.length],
  });
}
for (const [label, set] of Object.entries({
  all: results,
  visible: results.filter((t) => t.visible),
  blind: results.filter((t) => !t.visible),
  forward: results.filter((t) => !t.rev),
  reverse: results.filter((t) => t.rev),
  rule: trials.map((t) => ({ ...t, e: rule(t.id) })),
}))
  stats(label, set);
console.log(actors);
const costs = confirmed.map((r) => checkUsage(r.tokens));
const receipts = data.filter((r) => r.tokens);
console.log({
  receipts: receipts.length,
  totalInput: receipts.reduce((a, r) => a + r.tokens.prompt_tokens, 0),
  totalOutput: receipts.reduce(
    (a, r) => a + r.tokens.thoughts_tokens + r.tokens.response_tokens,
    0,
  ),
});
console.log({
  rows: data.length,
  completed: confirmed.length,
  valid: results.length,
  actor: actors.length,
  input: confirmed.reduce((n, r) => n + r.tokens.prompt_tokens, 0),
  output: costs.reduce((a, b) => a + b, 0),
  peak: Math.max(...costs),
});
