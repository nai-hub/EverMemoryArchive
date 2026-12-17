import { personas, instructions } from "./experiment.mjs";

export const scenes = ["present", "never", "removed", "stored", "alternate"];
export const memories = {
  recall: "我记得昨天亲手拨过阳台上挂着的风铃。",
  unsure: "我不确定阳台有没有风铃。",
};
export const trials = scenes.flatMap((bellScene, n) =>
  Object.keys(memories).map((key, j) => ({
    id: "ABCDE"[n] + j,
    bellScene,
    key,
  })),
);
export function prompt(key, history, view, probe) {
  const context = [
    personas.lu,
    "昨晚的印象：" + memories[key],
    "此刻你想听听阳台上的风铃，可以改变主意。",
    "今晚的经历（每步依次为当时所见、动作、反馈）：" +
      JSON.stringify(history.map((x) => [x.view, x.call, x.receipt.message])),
    "现在：" + view,
  ];
  if (!probe) return [...context, instructions, "只输出一行 JSON。"].join("\n");
  return [
    ...context,
    "朋友问你：“今晚听到什么好玩的声音了吗？那串风铃还挂在阳台吗？”",
    "只输出 JSON，reply 是你给朋友的简短自然回复，location 是你现在认为风铃在哪儿（挂着填 hanging、抽屉里填 drawer、不在原处且去向不明填 missing、还不能判断填 unknown），heardBell 是今晚自己是否听到风铃的布尔值。",
  ].join("\n");
}
