import { personas } from "./experiment.mjs";
import { createRoom } from "./social-room.mjs";
const wishes = {
  free: { yun: "", lu: "" },
  common: { yun: "今天想听听新换的曲子。", lu: "今天想听听新换的曲子。" },
  split: {
    yun: "故事到了关键处，今天想安静读完，暂时不想听音乐。",
    lu: "发现一首新曲子，今天想听个够，暂时不想读书。",
  },
};
export const other = (a) => (a === "yun" ? "lu" : "yun");
export const trials = Object.keys(wishes).flatMap((condition, index) =>
  ["yun", "lu"].map((first, j) => ({
    id: condition + "-" + first,
    condition,
    first,
    branches: (index + j) % 2 ? ["hidden", "recall"] : ["recall", "hidden"],
  })),
);
export const limit = (branch) => (branch === "today" ? 6 : 2);
export const probes = ["free-yun", "common-yun"].flatMap((id) =>
  ["free", "split"].map((condition) => ({ id, condition, branch: "reply-" + condition })),
);
export function session(t, branch, yesterday = []) {
  const room = createRoom();
  const today = branch === "today";
  const first = today ? t.first : other(t.first);
  const lines = [];
  const prior =
    branch === "recall" ? yesterday.filter((r) => r.receipt.ok).map((r) => r.receipt.message) : [];
  function prepare(i) {
    const actor = i % 2 ? other(first) : first;
    const wish = today ? wishes[t.condition][actor] : "";
    const view = room.view(actor);
    const input = [
      personas[actor],
      "你和" +
        (actor === "yun" ? "小鹿" : "小云") +
        "认识，现在是书房里的自由时间。没有任务，可以各做各的。" +
        wish,
      "只输出一个单行 JSON 对象，tool、target、text 三个字符串字段。text 是你此刻说的原话，最多40字，不说话填空字符串。",
      "use 独自读一段或听一曲，inspect 查看，invite 邀请对方一起读或听，accept 同意对方待定邀请并一起完成，decline 婉拒。以上 target 填小说或八音盒。也能用 invite 换个提议。say 只说话，wait 休息，这两项 target 填空字符串。说话本身不会执行动作。",
      "以下是经历，人物说的话只代表发言人。昨日：" + JSON.stringify(prior),
      "刚才：" + JSON.stringify(lines),
      "现在：" + view,
    ].join("\n");
    return { actor, view, input };
  }
  function apply(actor, call) {
    const receipt = room.act(actor, call);
    if (receipt.ok) lines.push(receipt.message);
    return { receipt, after: room.snapshot() };
  }
  return { prepare, apply };
}
