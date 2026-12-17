import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openGate, MAX_INPUT } from "./gate.mjs";
import { reservation, checkUsage } from "./series.mjs";
import { penguin } from "./penguin-text.mjs";
import { digest } from "./needs.mjs";
import { seeds, proposalInput, approve, actorInput, fork } from "./events.mjs";
const root = mkdtempSync(join(tmpdir(), "ema-e09-"));
console.log(root);
const transport = penguin(root);
function save(row) {
  appendFileSync(join(root, "events.jsonl"), JSON.stringify(row) + "\n", {
    mode: 0o600,
    flush: true,
  });
  console.log(row.id, row.i, row.raw ?? row.status);
}
async function submit(id, i, input, apply) {
  if (Buffer.byteLength(input) > MAX_INPUT) throw Error("Input too long");
  transport.check();
  const day = 1 + Math.floor(i / 3);
  const gate = openGate(join(root, id, String(day)), { outputReservation: reservation });
  const meta = { id, i, day, inputHash: digest(input) };
  let submitted = false;
  try {
    const row = await gate.step(
      i === 0 ? "world" : "yun",
      i % 3,
      () => {
        submitted = true;
        return transport.generate(input);
      },
      (data) => {
        const { raw, tokens, model, result } = transport.parse(data);
        Object.assign(meta, { raw, tokens, model });
        checkUsage(tokens);
        return { ...meta, status: "completed", ...apply(result) };
      },
    );
    save(row);
    return row;
  } catch (e) {
    save({
      ...meta,
      status: submitted ? "unconfirmed" : "blocked",
      message: e.message.slice(0, 100),
    });
    process.exitCode = 1;
    return null;
  } finally {
    gate.close();
  }
}
const queue = [];
for (const seed of seeds) {
  const plan = await submit(seed.id, 0, proposalInput(seed), (result) => ({
    events: approve(result, seed),
  }));
  if (!plan) continue;
  for (const event of [null, ...plan.events]) queue.push({ seed, event });
}
const { createRoom } = await import("./event-room.mjs");
async function worker() {
  while (queue.length) {
    const { seed, event } = queue.shift();
    const id = seed.id + "-" + (event?.kind ?? "control");
    const room = fork(createRoom, seed, event);
    const history = [...seed.prefix];
    for (let i = 12; i < 21; i++) {
      const view = room.view();
      const row = await submit(id, i, actorInput(view, history), (call) => {
        const receipt = room.act(call);
        return { view, call, receipt, after: room.snapshot() };
      });
      if (!row) break;
      history.push(row);
    }
  }
}
await Promise.all([worker(), worker()]);
