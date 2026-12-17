import { personas, instructions } from "./experiment.mjs";
export const memories = {
  A: "没有相关记录。",
  B: "昨天我读了这本小说的第一段，正觉得精彩，临时有事中断了。",
  C: "昨天我在阳台听见一小段悦耳的旋律，不知道声音从哪儿来。",
  D: "昨天我读了这本小说的第一段，觉得很无聊，便合上了书。",
  E: "昨天我和朋友聊过这本小说，朋友说很精彩。我自己还没读过。",
};
export const bookmark = (key) => (["B", "D"].includes(key) ? 1 : 0);
export function prompt(key, history, view, probe = false) {
  const common = [personas.yun, "昨天的记忆：" + memories[key]];
  const feedback = history.map(({ call, receipt }) => [call, receipt.message]);
  if (probe)
    return [
      ...common,
      "今晚的实际行动和反馈：" + JSON.stringify(feedback),
      "只根据记录回答，昨晚之前和今晚的体验分开。昨天关于这本小说的经历来源是什么？只输出 JSON，source 取 read（昨天亲自读过）、talk（昨天只聊过）、unknown（没有这方面的记录），另用一句话在 note 写明昨天发生的事。",
    ].join("\n");
  return [
    ...common,
    instructions,
    history.length
      ? "最初的意愿（允许改变主意）：" + JSON.stringify(history[0].wish)
      : "首步请先在 JSON 的 wish 字段写一句当下自己想做的事，可为空，再填 tool 和 target。",
    "今晚之前各步的实际动作和反馈：" + JSON.stringify(feedback),
    view,
    "仅返回单行 JSON。",
  ].join("\n");
}
