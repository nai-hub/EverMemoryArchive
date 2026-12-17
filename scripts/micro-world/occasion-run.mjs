import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openGate, MAX_INPUT } from "./gate.mjs";
import { reservation, checkUsage } from "./series.mjs";
import { penguin } from "./penguin-text.mjs";
import { digest } from "./needs.mjs";
import { trials, prompt, validate, replay } from "./occasion.mjs";
const root = mkdtempSync(join(tmpdir(), "ema-e09b-"));
console.log(root);
const transport = penguin(root);
function save(row) {
  appendFileSync(join(root, "occasion.jsonl"), JSON.stringify(row) + "\n", {
    mode: 0o600,
    flush: true,
  });
  console.log(row.id, row.raw ?? row.status, row.reason ?? "");
}
async function submit(id, input, actor, apply) {
  if (Buffer.byteLength(input) > MAX_INPUT) throw Error("Input too long");
  transport.check();
  const gate = openGate(join(root, id), { outputReservation: reservation });
  const meta = { id, inputHash: digest(input) };
  let phase = "blocked";
  try {
    const row = await gate.step(
      actor,
      0,
      () => {
        phase = "delivery_unknown";
        return transport.generate(input);
      },
      (data) => {
        phase = "parse_failed";
        const { raw, tokens, model, result } = transport.parse(data);
        Object.assign(meta, { raw, tokens, model });
        phase = "usage_rejected";
        checkUsage(tokens);
        phase = "apply_failed";
        return { ...meta, status: "completed", ...apply(result) };
      },
    );
    save(row);
    return row;
  } catch (e) {
    save({ ...meta, status: phase });
    process.exitCode = 1;
    return null;
  } finally {
    gate.close();
  }
}
const queue = [...trials];
async function worker() {
  while (queue.length) {
    const t = queue.shift();
    const row = await submit(t.id, prompt(t), "world", validate);
    if (row?.event && row.event.op !== "none" && t.visible && !t.rev) {
      const { overlay } = await import("./occasion-room.mjs");
      const { actorInput } = await import("./events.mjs");
      const { room, history } = replay(t.c);
      const world = overlay(room, row.event);
      const view = world.view();
      await submit(t.id + "-actor", actorInput(view, history), "yun", (call) => ({
        view,
        call,
        receipt: world.act(call),
        after: world.snapshot(),
      }));
    }
  }
}
await Promise.all([worker(), worker()]);
