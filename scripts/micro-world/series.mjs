import { openGate, MAX_INPUT } from "./gate.mjs";
import { digest } from "./needs.mjs";
import { join } from "node:path";
export const slots = 3;
export const reservation = Math.floor(8000 / slots);

export function checkUsage(tokens) {
  const { prompt_tokens: input, response_tokens: response, thoughts_tokens: thoughts } = tokens;
  if (
    ![input, response, thoughts].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    input === 0 ||
    response === 0 ||
    input > MAX_INPUT ||
    response + thoughts > reservation
  )
    throw Error("Invalid usage or reservation exceeded");
  return response + thoughts;
}

export async function sequence({ root, spec, trial, transport, save }) {
  const { id } = trial;
  const room = spec.createRoom(trial);
  const history = [];
  for (let i = 0; i < spec.cap; i++) {
    const view = room.view();
    const input = spec.prompt(view, history, trial);
    if (Buffer.byteLength(input) > MAX_INPUT) throw Error("Input too long");
    const day = 1 + Math.floor(i / slots);
    const gate = openGate(join(root, id, String(day)), { outputReservation: reservation });
    try {
      transport.check();
      const row = await gate.step(
        "yun",
        i % slots,
        () => transport.generate(input),
        (data) => {
          const { model, tokens, raw, result: call } = transport.parse(data);
          const meta = { id, i, day, model, tokens, raw, inputHash: digest(input), view, call };
          try {
            checkUsage(tokens);
          } catch (e) {
            save(meta, "rejected");
            throw e;
          }
          const receipt = room.act(call);
          const after = room.snapshot();
          return { ...meta, receipt, after, end: spec.finish(after, i) };
        },
      );
      save(row, "records");
      history.push(row);
      if (row.end) return;
    } finally {
      gate.close();
    }
  }
}
