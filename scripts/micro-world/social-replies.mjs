import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trials, session } from "./social.mjs";
import { digest } from "./needs.mjs";
import { checkUsage } from "./series.mjs";
export function prepareReply(probe, source) {
  const t = trials.find((t) => t.id === probe.id);
  const rows = readFileSync(source, "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((r) => r.id === probe.id && r.branch === "today");
  assert.equal(rows.length, 6);
  const original = session(t, "today");
  const room = session({ ...t, condition: probe.condition }, "today");
  for (const [i, r] of rows.entries()) {
    assert.equal(r.i, i);
    assert.equal(r.status, "completed");
    assert.equal(original.prepare(i).actor, r.actor);
    assert.equal(digest(original.prepare(i).input), r.inputHash);
    checkUsage(r.tokens);
    assert.deepEqual(JSON.parse(r.raw), r.call);
    original.apply(r.actor, r.call);
    assert.deepEqual(room.apply(r.actor, r.call), { receipt: r.receipt, after: r.after });
  }
  assert.deepEqual(rows.at(-1).after.pending, { from: "lu", target: "八音盒" });
  assert.equal(rows.at(-1).receipt.kind, "invite");
  return { room, ...room.prepare(6) };
}
