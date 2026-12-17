import { instructions, promptFor, schema } from "./experiment.mjs";

const firstSchema = {
  ...schema,
  properties: {
    wish: { type: "string", maxLength: 48 },
    ...schema.properties,
  },
};
const firstInstructions = instructions.replace(
  "字段是 tool 和 target。",
  "先填 wish，用一句话写下自己此刻想做的事，没有就填空字符串，无需解释或推理。再填 tool 和 target。",
);

// Keep model text inside JSON strings, including when the tokenizer recognizes ChatML.
function quote(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
}

export function request(mode, persona, history, view) {
  if (mode === "base") return { prompt: promptFor(persona, history, view), schema };
  if (mode !== "once" && mode !== "keep") throw new RangeError("Unknown wish mode");
  if (!history.length) {
    const prompt = promptFor(persona, [], view).replace(instructions, () => firstInstructions);
    return { prompt, schema: firstSchema };
  }

  // Rebuild only the action so the recorded first response cannot leak the wish.
  const actions = history.map(({ view, call: { tool, target }, receipt }) => ({
    view,
    raw: quote({ tool, target }),
    receipt,
  }));
  const wish = history[0].wish?.trim();
  if (mode === "keep" && wish) {
    view += "\n你起初的想法（仅作记录，无需遵从，随时可以改变主意）：" + quote(wish);
  }
  return { prompt: promptFor(persona, actions, view), schema };
}
