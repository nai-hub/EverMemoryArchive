import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { penguin } from "./penguin-text.mjs";
import { openGate, MAX_INPUT } from "./gate.mjs";
import { trials, cap, createRoom, prompt, finish, digest } from "./needs.mjs";

const root = mkdtempSync(join(tmpdir(), "ema-e07-"));
console.log(root);
const transport = penguin(root);
const queue = trials.slice();
async function run(trial) {
  const { id } = trial;
  const room = createRoom(trial);
  const history = [];
  const gate = openGate(join(root, id), { outputReservation: 1300 });
  try {
    for (let i = 0; i < cap; i++) {
      const view = room.view();
      const input = prompt(view, history);
      if (Buffer.byteLength(input) > MAX_INPUT) throw Error("Input too long");
      transport.check();
      const row = await gate.step(
        "yun",
        i,
        () => transport.generate(input),
        (data) => {
          const { model, tokens, raw, result: call } = transport.parse(data);
          const receipt = room.act(call);
          const after = room.snapshot();
          return {
            id,
            i,
            model,
            tokens,
            raw,
            inputHash: digest(input),
            view,
            call,
            receipt,
            after,
            end: finish(after, i),
          };
        },
      );
      appendFileSync(join(root, "records.jsonl"), JSON.stringify(row) + "\n", { mode: 0o600 });
      console.log(id, i, row.raw, row.end ?? "");
      history.push(row);
      if (row.end) break;
    }
  } finally {
    gate.close();
  }
}
async function worker() {
  while (queue.length) {
    const trial = queue.shift();
    try {
      await run(trial);
    } catch (e) {
      console.error(trial.id, e.name, e.message.slice(0, 100));
      process.exitCode = 1;
    }
  }
}
await Promise.all([worker(), worker(), worker()]);
