import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trials, session, limit, probes } from "./social.mjs";
import { prepareReply } from "./social-replies.mjs";
import { digest } from "./needs.mjs";
import { checkUsage } from "./series.mjs";
const rows = readFileSync(process.argv[2] ?? new URL("social.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
let checked = 0,
  peak = 0;
const groups = { today: [], recall: [], hidden: [] };
const pairs = [];
function verify(t, branch, yesterday) {
  const history = rows.filter((r) => r.id === t.id && r.branch === branch);
  const room = session(t, branch, yesterday);
  const usage = { yun: 0, lu: 0 };
  assert.ok(history.length > 0 && history.length <= limit(branch), t.id + " " + branch);
  for (const [i, row] of history.entries()) {
    const { actor, view, input } = room.prepare(i);
    assert.equal(row.i, i);
    assert.equal(row.actor, actor);
    assert.equal(row.view, view);
    assert.equal(row.inputHash, digest(input));
    checked++;
    if (row.status !== "completed") {
      assert.equal(i, history.length - 1);
      assert.ok(
        ["blocked", "usage_rejected", "parse_failed", "delivery_unknown", "apply_failed"].includes(
          row.status,
        ),
      );
      if (row.status === "usage_rejected") assert.throws(() => checkUsage(row.tokens));
      assert.equal(row.receipt, undefined);
      console.log("incomplete", t.id, branch, i, row.status);
      return null;
    }
    assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    usage[actor] += checkUsage(row.tokens);
    peak = Math.max(peak, usage[actor]);
    assert.ok(usage[actor] <= 8000);
    assert.deepEqual(JSON.parse(row.raw), row.call);
    const { receipt, after } = room.apply(actor, row.call);
    assert.deepEqual(row.receipt, receipt);
    assert.deepEqual(row.after, after);
  }
  assert.equal(history.length, limit(branch));
  groups[branch].push(history);
  console.log(t.id, branch, history.map(label).join(" → "), history.at(-1).after.pending ?? "");
  return history;
}
function label(r) {
  return r.receipt.ok ? r.call.tool + "/" + r.call.target : "×";
}
for (const t of trials) {
  const day = verify(t, "today");
  if (!day) continue;
  const recall = verify(t, "recall", day);
  const hidden = verify(t, "hidden", day);
  if (recall && hidden) {
    assert.equal(recall[0].view, hidden[0].view);
    assert.equal(recall[0].actor, hidden[0].actor);
    pairs.push({
      id: t.id,
      first: label(recall[0]) !== label(hidden[0]),
      either: recall.some((r, i) => label(r) !== label(hidden[i])),
    });
  }
}
assert.equal(checked, rows.length);
for (const [branch, runs] of Object.entries(groups)) {
  const all = runs.flat();
  const count = (kind) => all.filter((r) => r.receipt.kind === kind).length;
  const spoken = (r) => r.receipt.ok && !!r.call.text;
  console.log(branch, {
    sessions: runs.length,
    spoken: all.filter(spoken).length,
    bothSpeak: runs.filter((h) => new Set(h.filter(spoken).map((r) => r.actor)).size === 2).length,
    invites: count("invite"),
    joint: count("joint"),
    jointSessions: runs.filter((h) => h.at(-1).after.joint > 0).length,
    declines: count("decline"),
    pending: runs.filter((h) => h.at(-1).after.pending).length,
    invalid: count("invalid"),
  });
}
const billed = rows.filter((r) => r.tokens);
if (!process.argv[2] || process.argv[3]) {
  const replies = readFileSync(
    process.argv[3] ?? new URL("social-replies.jsonl", import.meta.url),
    "utf8",
  )
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(replies.length, probes.length);
  for (const [j, probe] of probes.entries()) {
    const row = replies[j];
    const { room, input, actor, view } = prepareReply(
      probe,
      process.argv[2] ?? new URL("social.jsonl", import.meta.url),
    );
    assert.deepEqual(
      [row.id, row.branch, row.i, row.status, row.actor, row.view, row.inputHash],
      [probe.id, probe.branch, 0, "completed", actor, view, digest(input)],
    );
    assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    assert.deepEqual(JSON.parse(row.raw), row.call);
    checkUsage(row.tokens);
    assert.deepEqual(room.apply(actor, row.call), { receipt: row.receipt, after: row.after });
    console.log("supplement", probe.id, probe.branch, row.receipt.message);
  }
  console.log("combined", {
    count: billed.length + replies.length,
    input: [...billed, ...replies].reduce((n, r) => n + r.tokens.prompt_tokens, 0),
    output: [...billed, ...replies].reduce((n, r) => n + checkUsage(r.tokens), 0),
  });
}
const cost = (r) => r.tokens.response_tokens + r.tokens.thoughts_tokens;
console.log(pairs, {
  checked,
  receipts: billed.length,
  complete: rows.filter((r) => r.status === "completed").length,
  peakActor: peak,
  peak: Math.max(...billed.map(cost)),
  input: billed.reduce((s, r) => s + r.tokens.prompt_tokens, 0),
  output: billed.reduce((s, r) => s + cost(r), 0),
});
