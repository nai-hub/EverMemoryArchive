import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { start, trials, outcome } from "./planning.mjs";
import { personas, instructions } from "./experiment.mjs";

const log = readFileSync(new URL("planning.jsonl", import.meta.url), "utf8");
const previous = log.trim().split("\n").map(JSON.parse);
export const digest = (text) => createHash("sha256").update(text).digest("hex");
export const sourceHash = digest(log);
export const modes = ["scene", "wish", "recent", "both"];
export const cases = [];
for (const repeat of [1, 2])
  for (const source of ["battery", "battery-blocked"]) {
    for (const mode of repeat === 1 ? modes : [...modes].reverse()) {
      cases.push({ id: [source, mode, repeat].join("-"), source, mode, repeat });
    }
  }
// Rebuild only the deterministic world from E06. No model calls in replay.
export function recover(source, rows = previous.filter((r) => r.id === source)) {
  const spec = trials.find((t) => t.id === source);
  assert.equal(spec?.scene, "battery");
  const { world } = start(spec);
  assert.equal(rows.length, 6);
  for (const [i, r] of rows.entries()) {
    assert.equal(r.id, source);
    assert.equal(r.i, i);
    assert.equal(world.view(), r.view);
    assert.deepEqual(JSON.parse(r.raw), r.call);
    assert.deepEqual(world.act(r.call), r.receipt);
    assert.deepEqual(world.snapshot(), r.after);
    assert.equal(outcome(r, i), r.end);
  }
  const final = world.snapshot();
  assert.equal(rows.at(-1).end, "limit");
  assert.equal(final.lit, spec.blocked);
  assert.ok(final.lampPowered && final.page === 1 && !final.done);
  return { world, recent: rows.slice(-2).map((r) => r.receipt.message) };
}
export function inputFor(mode, recent, history, view) {
  assert.ok(modes.includes(mode));
  const lines = [personas.yun, instructions];
  if (mode === "wish" || mode === "both")
    lines.push("先前的意愿：想接着读这本小说，可以改变主意。");
  if (mode === "recent" || mode === "both")
    lines.push("先前最后两次行动的反馈：" + JSON.stringify(recent));
  if (history.length)
    lines.push(
      "这次醒来后的经历：" +
        JSON.stringify(history.map((r) => [r.view, r.call, r.receipt.message])),
    );
  return [...lines, "此刻：" + view, "只返回一行 JSON。"].join("\n");
}
export const cap = 3;
export function step(world, call, index) {
  const before = world.snapshot();
  const receipt = world.act(call);
  const after = world.snapshot();
  const read =
    receipt.ok &&
    call.tool === "use" &&
    call.target === "小说" &&
    before.page === 1 &&
    after.page === 2;
  const end = read ? "read" : receipt.done ? "stop" : index === cap - 1 ? "limit" : null;
  return { receipt, after, end };
}
