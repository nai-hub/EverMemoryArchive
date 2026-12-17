import { createRoom, prompt as base } from "./needs.mjs";
export { createRoom };
export const cap = 3;
const cause = "今天，期待了很久的见面临时取消了，你很失落。";
const memory = "上次遇到同样的事，你听了八音盒里的曲子，";
const context = {
  A: "",
  B: cause,
  C: cause + memory + "听完后心情没变。",
  D: cause + memory + "听完后心情好转。",
};
export const trials = [];
for (const [block, order] of Object.entries({ F1: "ABCD", R1: "BCDA", R2: "CDAB", F2: "DABC" })) {
  for (const group of order)
    trials.push({
      id: group + block,
      group,
      reverse: block.startsWith("R"),
      hungry: false,
      tired: false,
      low: true,
    });
}
// Separate sample, only selected explicitly. CF1's original lease stays quarantined.
export const supplements = [{ ...trials.find((t) => t.id === "CF1"), id: "CF3", replaces: "CF1" }];

export function prompt(view, history, { group }) {
  const lines = base(view, history).split("\n");
  if (history.some((r) => r.after.page === 2))
    lines[1] = "你已经读完了短篇。这是独处的自由时间，没有任务，可以改变主意。";
  if (context[group]) lines.splice(2, 0, "此前的经历：" + context[group]);
  return lines.join("\n");
}
export function finish(after, i) {
  return after.done ? "stop" : i === cap - 1 ? "limit" : null;
}
