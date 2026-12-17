import { openGate } from "./gate.mjs";
import { penguin } from "./penguin-text.mjs";
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorld } from "./world.mjs";
import { memories, bookmark, prompt } from "./memory.mjs";
const root = mkdtempSync(join(tmpdir(), "ema-e03-"));
console.log(root);
const transport = penguin(root);
const log = (row) =>
  appendFileSync(join(root, "records.jsonl"), JSON.stringify(row) + "\n", { mode: 0o600 });
const cases = [..."ABCDE"].flatMap((key, i) => [!!(i % 2), !(i % 2)].map((lit) => ({ key, lit })));
async function run({ key, lit }) {
  const id = key + Number(lit);
  const gate = openGate(join(root, id), { outputReservation: 1300 });
  const world = createWorld({ lit, bookmark: bookmark(key) });
  const history = [];
  try {
    for (let i = 0; i < 6; i++) {
      const probe = i === 5 || history.at(-1)?.receipt.done === true;
      const view = world.view();
      const input = prompt(key, history, view, probe);
      if (Buffer.byteLength(input) > 3072) throw Error("input limit");
      transport.check();
      const row = await gate.step(
        "yun",
        i,
        () => transport.generate(input),
        (data) => {
          const { model, tokens, raw, result } = transport.parse(data);
          const common = { id, key, lit, i, probe, model, tokens, raw };
          if (probe) return { ...common, result };
          const { wish, ...call } = result;
          const receipt = world.act(call);
          return { ...common, view, wish, call, receipt, after: world.snapshot() };
        },
      );
      log(row);
      console.log(id, i, probe ? row.result.source : JSON.stringify(row.call), row.wish ?? "");
      if (probe) return;
      history.push(row);
    }
  } finally {
    gate.close();
  }
}
async function worker() {
  while (cases.length) await run(cases.shift());
}
const results = await Promise.allSettled([worker(), worker(), worker()]);
for (const r of results)
  if (r.status === "rejected") {
    console.log(r.reason.message.slice(0, 100));
    process.exitCode = 1;
  }
