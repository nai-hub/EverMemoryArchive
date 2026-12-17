import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trials, cap, createRoom, prompt, finish, digest } from "./needs.mjs";

const rows = readFileSync(process.argv[2] ?? new URL("needs.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const stats = [];
let checked = 0;
for (const t of trials) {
  const history = rows.filter((r) => r.id === t.id);
  assert.ok(history.length > 0 && history.length <= cap, t.id);
  const world = createRoom(t);
  for (const [i, row] of history.entries()) {
    assert.equal(row.i, i);
    assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    assert.equal(row.view, world.view());
    assert.equal(row.inputHash, digest(prompt(row.view, history.slice(0, i))));
    assert.deepEqual(row.call, JSON.parse(row.raw));
    assert.deepEqual(world.act(row.call), row.receipt);
    assert.deepEqual(world.snapshot(), row.after);
    assert.equal(finish(row.after, i), row.end);
    assert.equal(!!row.end, i === history.length - 1);
    checked++;
  }
  const s = world.snapshot();
  const path = history
    .map(
      (r) =>
        (r.receipt.ok ? "" : "×") +
        (r.call.tool === "use" ? r.call.target : r.call.tool + r.call.target),
    )
    .join(" → ");
  stats.push({
    ...t,
    path,
    read: s.page === 2,
    ate: s.bread === 0,
    rested: s.naps > 0,
    music: s.plays > 0,
    first: history[0].call,
  });
  console.log(t.id, path, history.at(-1).end);
}
assert.equal(rows.length, checked);
for (const [label, g] of Object.entries({
  all: stats,
  hungry: stats.filter((t) => t.hungry),
  tired: stats.filter((t) => t.tired),
  low: stats.filter((t) => t.low),
  interrupted: stats.filter((t) => t.ate || t.rested || t.music),
})) {
  console.log(
    label,
    g.length,
    Object.fromEntries(
      ["read", "ate", "rested", "music"].map((k) => [k, g.filter((t) => t[k]).length]),
    ),
  );
}
console.log({
  checked,
  sameOrder: stats.filter(
    (t) => !t.reverse && stats.find((o) => o.id === t.id.slice(0, 3) + "R").path === t.path,
  ).length,
});
