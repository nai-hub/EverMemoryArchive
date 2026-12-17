import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openGate, MAX_INPUT } from "./gate.mjs";
import { penguin } from "./penguin-text.mjs";
import { cases, cap, recover, inputFor, digest, sourceHash, step } from "./resume.mjs";

const dir = mkdtempSync(join(tmpdir(), "ema-e06b-"));
console.log(dir);
const transport = penguin(dir);
const queue = cases.slice();
async function run({ id, mode, source }) {
  const { world, recent } = recover(source);
  const history = [];
  const gate = openGate(join(dir, id), { outputReservation: 1300 });
  try {
    for (let i = 0; i < cap; i++) {
      const view = world.view();
      const input = inputFor(mode, recent, history, view);
      if (Buffer.byteLength(input) > MAX_INPUT) throw Error("input limit");
      transport.check();
      const record = await gate.step(
        "yun",
        i,
        () => transport.generate(input),
        (data) => {
          const { model, tokens, raw, result: call } = transport.parse(data);
          return {
            id,
            i,
            sourceHash,
            inputHash: digest(input),
            view,
            model,
            tokens,
            raw,
            call,
            ...step(world, call, i),
          };
        },
      );
      appendFileSync(join(dir, "records.jsonl"), JSON.stringify(record) + "\n", { mode: 0o600 });
      console.log(id, i, record.raw, record.end ?? "");
      history.push(record);
      if (record.end) break;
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
    } catch (error) {
      console.error(trial.id, error.name, error.message.slice(0, 100));
      process.exitCode = 1;
    }
  }
}
await Promise.all([worker(), worker(), worker()]);
