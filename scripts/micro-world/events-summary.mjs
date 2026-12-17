import assert from "node:assert/strict";
import { readRows, seeds, proposalInput, approve, actorInput, fork } from "./events.mjs";
import { digest } from "./needs.mjs";
import { checkUsage } from "./series.mjs";
import { createRoom } from "./event-room.mjs";
const rows = readRows(process.argv[2] ?? new URL("events.jsonl", import.meta.url));
let checked = 0,
  actions = 0,
  invalid = 0,
  unconfirmed = 0,
  inputTokens = 0,
  outputTokens = 0,
  peak = 0;
const daily = new Map();
function validate(row, input, i) {
  assert.equal(row.i, i);
  assert.equal(row.day, Math.floor(i / 3) + 1);
  assert.equal(row.inputHash, digest(input));
  checked++;
  if (row.status === "unconfirmed") {
    unconfirmed++;
    return false;
  }
  assert.equal(row.status, "completed");
  assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
  const cost = checkUsage(row.tokens);
  const key = row.id + "-" + row.day;
  daily.set(key, (daily.get(key) ?? 0) + cost);
  assert.ok(daily.get(key) <= 8000);
  inputTokens += row.tokens.prompt_tokens;
  outputTokens += cost;
  peak = Math.max(peak, cost);
  return true;
}
function label({ receipt, call }) {
  return (receipt.ok ? "" : "×") + (call.tool === "use" ? "" : call.tool) + call.target;
}
const day = (path, d) => path.slice(d * 3, d * 3 + 3);
function comparisons(path, control) {
  return [0, 1, 2].map((d) => {
    const a = day(path, d),
      b = day(control, d);
    if (a.length !== 3 || b.length !== 3) return null;
    return a.filter((x, i) => x !== b[i]).length;
  });
}
for (const seed of seeds) {
  const plans = rows.filter((r) => r.id === seed.id);
  assert.equal(plans.length, 1);
  const [plan] = plans;
  assert.ok(validate(plan, proposalInput(seed), 0));
  assert.deepEqual(approve(JSON.parse(plan.raw), seed), plan.events);
  console.log(seed.id, plan.events);
  let control;
  for (const event of [null, ...plan.events]) {
    const id = seed.id + "-" + (event?.kind ?? "control");
    const records = rows.filter((r) => r.id === id);
    assert.ok(records.length >= 1 && records.length <= 9, id);
    const history = [...seed.prefix];
    const room = fork(createRoom, seed, event);
    for (const [j, row] of records.entries()) {
      const view = room.view();
      if (!validate(row, actorInput(view, history), j + 12)) {
        assert.equal(j, records.length - 1);
        console.log(id, "unconfirmed", row.i);
        break;
      }
      assert.equal(view, row.view);
      assert.deepEqual(row.call, JSON.parse(row.raw));
      assert.deepEqual(room.act(row.call), row.receipt);
      assert.deepEqual(room.snapshot(), row.after);
      actions++;
      if (!row.receipt.ok) invalid++;
      history.push(row);
    }
    const path = history.slice(12).map(label);
    assert.ok(path.length === 9 || records.at(-1).status === "unconfirmed", id + " truncated");
    if (!event) control = path;
    const diff = comparisons(path, event ? control : seed.reference.map(label));
    console.log(
      id,
      [0, 1, 2].map((d) => day(path, d).join("→")).join(" | "),
      event ? "vs control" : "vs E08",
      diff,
      "page",
      room.snapshot().page,
    );
  }
}
assert.equal(checked, rows.length);
console.log({
  checked,
  actions,
  invalid,
  unconfirmed,
  inputTokens,
  outputTokens,
  peak,
  peakDay: Math.max(...daily.values()),
});
