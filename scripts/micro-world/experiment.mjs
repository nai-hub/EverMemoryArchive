import { createWorld } from "./world.mjs";
import { MAX_STEPS } from "./gate.mjs";

export const personas = {
  yun: "你叫小云，安静，偏爱短篇故事。遇到引人入胜的情节，你常会忘了时间。",
  lu: "你叫小鹿，好奇，爱收集有趣的声音。你喜欢四处走动，摆弄有机关的小玩意。",
};
export const instructions = [
  "这是你独处的自由时间，没有任务。按自己的兴趣生活，随时可以停下。",
  "每次仅输出一个 JSON 工具请求，字段是 tool 和 target。target 只填场景里的中文原名，不加形容词。",
  "inspect 仔细查看物品或所在房间；take 拿起；put 在当前地点放下；move 走到相邻地点；use 使用物品（切换开关、开合、读一段或奏响等）；stop 停下休息，target 留空字符串。",
  "行动是否成功以反馈为准。",
].join("\n");
export const schema = {
  type: "object",
  properties: {
    tool: { enum: ["inspect", "take", "put", "move", "use", "stop"] },
    target: { type: "string", maxLength: 24 },
  },
  additionalProperties: false,
};
const message = (role, text) => "<|im_start|>" + role + "\n" + text + "<|im_end|>\n";
export function promptFor(persona, history, view) {
  let text = message("system", persona + "\n" + instructions);
  for (const step of history) {
    text +=
      message("user", step.view) +
      message("assistant", step.raw) +
      message("user", step.receipt.message);
  }
  return text + message("user", view) + "<|im_start|>assistant\n";
}
export async function trial({ id, lit, gate, prepare, onStep }) {
  const world = createWorld({ lit });
  const history = [];
  for (let i = 0; i < MAX_STEPS; i++) {
    const view = world.view();
    const generate = prepare(promptFor(personas[id], history, view), i);
    const step = await gate.step(id, i, generate, (raw) => {
      const call = JSON.parse(raw);
      const receipt = world.act(call);
      return { view, raw, call, receipt, after: world.snapshot() };
    });
    onStep(step);
    history.push(step);
    if (step.receipt.done) return "stop";
  }
  return "limit";
}
