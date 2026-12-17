import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openGate, MAX_INPUT } from "./gate.mjs";
import { reservation, checkUsage } from "./series.mjs";
import { penguin } from "./penguin-text.mjs";
import { digest } from "./needs.mjs";
import { trials, session, limit, probes } from "./social.mjs";
import { prepareReply } from "./social-replies.mjs";
const root = mkdtempSync(join(tmpdir(), "ema-e10-"));
console.log(root);
const transport = penguin(root);
function save(row) {
  appendFileSync(join(root, "social.jsonl"), JSON.stringify(row) + "\n", {
    mode: 0o600,
    flush: true,
  });
  console.log(row.id, row.branch, row.i, row.actor, row.receipt?.message ?? row.status);
}
async function run(t, branch, yesterday, reply) {
  const gate = openGate(join(root, t.id, branch), { outputReservation: reservation });
  const world = reply?.room ?? session(t, branch, yesterday);
  const rows = [];
  try {
    for (let i = 0; i < (reply ? 1 : limit(branch)); i++) {
      const { actor, view, input } = reply ?? world.prepare(i);
      const meta = { id: t.id, branch, i, actor, view, inputHash: digest(input) };
      let phase = "blocked";
      let row;
      try {
        if (Buffer.byteLength(input) > MAX_INPUT) throw Error("Input too long");
        transport.check();
        row = await gate.step(
          actor,
          Math.floor(i / 2),
          () => {
            phase = "delivery_unknown";
            return transport.generate(input);
          },
          (data) => {
            phase = "parse_failed";
            const { raw, tokens, model, result: call } = transport.parse(data);
            Object.assign(meta, { raw, tokens, model, call });
            phase = "usage_rejected";
            checkUsage(tokens);
            phase = "apply_failed";
            return { ...meta, status: "completed", ...world.apply(actor, call) };
          },
        );
      } catch (e) {
        save({ ...meta, status: phase });
        process.exitCode = 1;
        return;
      }
      save(row);
      rows.push(row);
    }
    return rows;
  } finally {
    gate.close();
  }
}
const queue = [...trials];
async function worker() {
  while (queue.length) {
    const t = queue.shift();
    const day = await run(t, "today");
    if (day) for (const branch of t.branches) await run(t, branch, day);
  }
}
if (process.argv[2] === "replies") {
  const source = process.argv[3] ?? new URL("social.jsonl", import.meta.url);
  for (const p of probes) await run(p, p.branch, [], prepareReply(p, source));
} else if (!process.argv[2]) await Promise.all([worker(), worker()]);
else throw Error("Invalid mode");
