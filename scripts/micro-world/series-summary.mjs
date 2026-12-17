import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { digest } from "./needs.mjs";
import { slots, checkUsage } from "./series.mjs";
const name = process.argv[2];
assert.ok(["week", "emotion"].includes(name));
const spec = await import("./" + name + ".mjs");
const rows = readFileSync(process.argv[3] ?? new URL(name + ".jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const label = ({ call, receipt }) =>
  (receipt.ok ? "" : "×") + (call.tool === "use" ? call.target : call.tool + call.target);
const costs = [];
let checked = 0;
const stats = [];
const failures =
  name === "emotion" && (!process.argv[3] || process.argv[4])
    ? readFileSync(process.argv[4] ?? new URL("emotion-incomplete.jsonl", import.meta.url), "utf8")
        .trim()
        .split("\n")
        .map(JSON.parse)
    : [];
function verifyFailure(trial, room, history) {
  const index = failures.findIndex((f) => f.id === trial.id);
  assert.ok(index >= 0, "Missing failure evidence for " + trial.id);
  const [missing] = failures.splice(index, 1);
  assert.equal(missing.status, "delivery_unknown");
  assert.equal(missing.i, history.length);
  assert.equal(missing.natural_key, "micro:yun:" + history.length);
  assert.equal(missing.inputHash, digest(spec.prompt(room.view(), history, trial)));
}
for (const original of spec.trials) {
  const trial =
    spec.supplements?.find((t) => t.replaces === original.id && rows.some((r) => r.id === t.id)) ??
    original;
  if (trial !== original) {
    assert.ok(!rows.some((r) => r.id === original.id), "Cannot count both original and supplement");
    verifyFailure(original, spec.createRoom(original), []);
    console.log("supplement", trial.id, "for", original.id);
  }
  const history = rows.filter((r) => r.id === trial.id);
  assert.ok(history.length > 0 && history.length <= spec.cap, trial.id);
  const room = spec.createRoom(trial);
  const before = [];
  let daily = 0;
  for (const [i, row] of history.entries()) {
    assert.equal(row.i, i);
    assert.equal(row.day, 1 + Math.floor(i / slots));
    assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    assert.equal(row.view, room.view());
    const input = spec.prompt(row.view, history.slice(0, i), trial);
    assert.equal(row.inputHash, digest(input));
    assert.deepEqual(row.call, JSON.parse(row.raw));
    before.push(room.snapshot());
    assert.deepEqual(room.act(row.call), row.receipt);
    assert.deepEqual(room.snapshot(), row.after);
    assert.equal(spec.finish(row.after, i), row.end);
    if (row.end) assert.equal(i, history.length - 1);
    if (i % slots === 0) daily = 0;
    daily += checkUsage(row.tokens);
    assert.ok(daily <= 8000);
    costs.push(daily);
    checked++;
  }
  const complete = !!history.at(-1).end;
  if (!complete) verifyFailure(trial, room, history);
  const path = history.map(label);
  if (name === "emotion") {
    const music = path.indexOf("八音盒"),
      read = path.indexOf("小说");
    console.log(trial.id, path.join(" → "), history.at(-1).end ?? "incomplete");
    stats.push({
      ...trial,
      complete,
      firstMusic: music === 0,
      firstRead: read === 0,
      music: music >= 0,
      read: read >= 0,
      afterRead: read >= 0 && music > read,
      afterMusic: music >= 0 && read > music,
      nap: path.includes("躺椅"),
      stop: path.includes("stop"),
    });
  } else {
    const days = [];
    for (let i = 0; i < history.length; i += slots) {
      const actions = path.slice(i, i + slots).join(" → ");
      days.push(actions);
      console.log(
        trial.id,
        days.length,
        actions,
        before.slice(i, i + slots).map((s) => [s.hunger, s.fatigue, s.mood]),
      );
    }
    const byNeed = (test, action) => {
      const matches = path.filter((_, i) => test(before[i]));
      return [matches.filter((x) => x === action).length, matches.length];
    };
    const counts = (xs) =>
      Object.fromEntries([...new Set(xs)].map((a) => [a, xs.filter((x) => a === x).length]));
    let run = 0,
      longest = 0;
    for (const [i, a] of path.entries()) {
      run = path[i - 1] === a ? run + 1 : 1;
      longest = Math.max(run, longest);
    }
    console.log({
      id: trial.id,
      counts: counts(path),
      first3: counts(path.slice(0, 9)),
      last3: counts(path.slice(-9)),
      distinctDays: new Set(days).size,
      repeatDays: days.filter((d, i) => days[i - 1] === d).length,
      sameSlot: path.filter((a, i) => a === path[i - slots]).length,
      sameSlotTwoDaysApart: path.filter((a, i) => a === path[i - 2 * slots]).length,
      repeatTwoDaysApart: days.filter((d, i) => days[i - 2] === d).length,
      morning: counts(path.filter((_, i) => i % slots === 0)),
      noon: counts(path.filter((_, i) => i % slots === 1)),
      evening: counts(path.filter((_, i) => i % slots === 2)),
      ranges: ["hunger", "fatigue", "mood"].map((k) => [
        k,
        Math.min(...before.map((s) => s[k])),
        Math.max(...before.map((s) => s[k])),
      ]),
      longest,
      hungry: byNeed((s) => s.hunger >= 85, "面包"),
      hungryWithBread: byNeed((s) => s.hunger >= 85 && s.bread, "面包"),
      tired: byNeed((s) => s.fatigue >= 85, "躺椅"),
      low: byNeed((s) => s.mood <= 20, "八音盒"),
      final: room.snapshot(),
    });
  }
}
assert.equal(rows.length, checked);
assert.equal(failures.length, 0);
if (name === "emotion")
  for (const group of "ABCD") {
    const set = stats.filter((r) => r.group === group);
    console.log(
      group,
      { first: set.length, complete: set.filter((s) => s.complete).length },
      Object.fromEntries(
        ["firstMusic", "firstRead", "music", "read", "afterRead", "afterMusic", "nap", "stop"].map(
          (k) => [k, set.filter((s) => (k.startsWith("first") || s.complete) && s[k]).length],
        ),
      ),
    );
  }
console.log({
  checked,
  invalid: rows.filter((r) => !r.receipt.ok).length,
  peak: Math.max(...rows.map((r) => checkUsage(r.tokens))),
  peakDay: Math.max(...costs),
  input: rows.reduce((a, r) => a + r.tokens.prompt_tokens, 0),
  output: rows.reduce((a, r) => a + checkUsage(r.tokens), 0),
});
