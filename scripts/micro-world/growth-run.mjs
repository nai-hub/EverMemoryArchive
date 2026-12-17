import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openGate, MAX_INPUT } from "./gate.mjs";
import { penguin } from "./penguin-text.mjs";
import { digest } from "./needs.mjs";
import { trials, scene, act, end, limit, days, transferCases } from "./growth.mjs";
const root = mkdtempSync(join(tmpdir(), "ema-growth-"));
console.log(root);
const transport = penguin(root);
const queue =
  process.argv[2] === "transfer"
    ? transferCases(
        readFileSync(process.argv[3] ?? new URL("growth.jsonl", import.meta.url), "utf8")
          .trim()
          .split("\n")
          .map(JSON.parse),
      )
    : trials.filter((t) => !process.argv[2] || t.study === process.argv[2]);
if (!queue.length) throw Error("Unknown experiment");
function save(row) {
  appendFileSync(join(root, "growth.jsonl"), JSON.stringify(row) + "\n", {
    mode: 0o600,
    flush: true,
  });
  console.log(row.id, row.i, row.status, row.call, row.receipt?.kind);
}
async function run(t) {
  const history = [...(t.history ?? [])];
  for (let i = history.length; i < limit(t); i++) {
    const { input } = scene(t, history);
    const day = t.study === "E11" ? days[i] : t.study === "E11B" ? 1 : 8;
    const gate = openGate(join(root, t.id, String(day)), { outputReservation: 4000 });
    const meta = { id: t.id, i, day, inputHash: digest(input) };
    let stage = "blocked",
      row;
    try {
      if (Buffer.byteLength(input) > MAX_INPUT) throw Error("Input too long");
      transport.check();
      row = await gate.step(
        "yun",
        t.study === "E11B" ? i : 0,
        () => {
          stage = "delivery_unknown";
          return transport.generate(input);
        },
        (data) => {
          stage = "parse_failed";
          const { model, raw, tokens, result: call } = transport.parse(data);
          Object.assign(meta, { model, raw, tokens, call });
          stage = "usage_rejected";
          const { prompt_tokens: p, response_tokens: r, thoughts_tokens: h } = tokens;
          if (
            ![p, r, h].every((x) => Number.isSafeInteger(x) && x >= 0) ||
            !p ||
            !r ||
            p > MAX_INPUT ||
            r + h > 4000
          )
            throw Error("Budget");
          stage = "apply_failed";
          const receipt = act(t, history, call);
          return { ...meta, status: "completed", receipt, done: end(t, history, receipt) };
        },
      );
    } catch (e) {
      save({ ...meta, status: stage });
      process.exitCode = 1;
      return;
    } finally {
      gate.close();
    }
    save(row);
    history.push(row);
    if (row.done) return;
  }
}
async function worker() {
  while (queue.length) await run(queue.shift());
}
await Promise.all([worker(), worker()]);
