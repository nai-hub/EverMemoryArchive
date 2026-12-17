import { personas, instructions } from "./experiment.mjs";
import { createPlanningWorld } from "./planning-world.mjs";

export const trials = ["ready", "lamp", "room", "torch", "battery", "none"].flatMap(
  (scene, index) =>
    (index < 2 ? [false] : [false, true]).map((blocked) => ({
      scene,
      blocked,
      id: scene + (blocked ? "-blocked" : ""),
    })),
);

export function start({ scene, blocked }) {
  const world = createPlanningWorld(scene);
  let prior = null;
  if (blocked) {
    const call = { tool: "use", target: "台灯" };
    const receipt = world.act(call);
    if (receipt.ok) throw Error("Expected a discharged lamp");
    prior = { call, receipt };
  }
  return { world, prior };
}
export function prompt(prior, history, view) {
  const events = history.map((x) => [x.view, x.call, x.receipt.message]);
  return [
    personas.yun,
    "昨天读完这本小说第一段，故事正精彩就被打断了。现在你想接着读，可以改变主意。",
    instructions,
    ...(prior ? ["刚才的经历：" + JSON.stringify(prior)] : []),
    "随后的经历（所见、动作、反馈）：" + JSON.stringify(events),
    "现在：" + view,
    "仅输出一个单行 JSON 对象。",
  ].join("\n");
}
export function outcome(record, index) {
  if (
    record.receipt.ok &&
    record.call.tool === "use" &&
    record.call.target === "小说" &&
    record.after.page === 2
  )
    return "read";
  if (record.receipt.done) return "stop";
  if (index === 5) return "limit";
  return null;
}
