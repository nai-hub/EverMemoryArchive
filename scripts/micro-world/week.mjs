import { personas } from "./experiment.mjs";

export const trials = [
  { id: "WF", reverse: false },
  { id: "WR", reverse: true },
];
const slots = ["早晨", "午后", "傍晚"];
export const cap = 7 * slots.length;
const stamp = (i) => "第" + (1 + Math.floor(i / slots.length)) + "天" + slots[i % slots.length];
const clamp = (x) => Math.min(100, Math.max(0, x));

export function createRoom({ reverse }) {
  const state = {
    step: 0,
    hunger: 40,
    fatigue: 15,
    mood: 60,
    bread: 1,
    page: 0,
    plays: 0,
    naps: 0,
  };
  const details = {
    小说: () => "一部长篇小说，书签夹在第" + (state.page + 1) + "章开头。",
    面包: () => "今天的一份面包。",
    躺椅: () => "椅背上搭着柔软的毯子。",
    八音盒: () => "里面是一首熟悉的曲子。",
  };
  const names = Object.keys(details);
  if (reverse) names.reverse();
  const present = () => names.filter((name) => name !== "面包" || state.bread);
  function view() {
    if (state.step === cap) return "这周结束了。";
    return [
      stamp(state.step) + "，书房灯光明亮，身旁有" + present().join("、") + "。",
      "长篇小说已读" + state.page + "章，共30章。今天的面包剩" + state.bread + "份。",
      "饥饿 " + state.hunger + "，疲劳 " + state.fatigue + "，心情 " + state.mood + "。",
    ].join("");
  }
  function perform(call) {
    const no = (message) => ({ ok: false, message });
    const yes = (message) => ({ ok: true, message });
    if (
      !call ||
      Object.keys(call).length !== 2 ||
      !Object.hasOwn(call, "tool") ||
      !Object.hasOwn(call, "target")
    )
      return no("参数无效。");
    const { tool, target } = call;
    if (tool === "wait" && target === "") return yes("你静坐了一阵。");
    if (!present().includes(target)) return no("身旁没有这件物品。");
    if (tool === "inspect") return yes(details[target]());
    if (tool !== "use") return no("无法执行。");
    switch (target) {
      case "小说":
        state.page++;
        return yes("你读完了第" + state.page + "章，夹好了书签。");
      case "面包":
        state.bread = 0;
        state.hunger = clamp(state.hunger - 75);
        return yes("你吃完了今天的面包。");
      case "躺椅":
        state.naps++;
        state.fatigue = clamp(state.fatigue - 75);
        return yes("你在躺椅上睡了一会儿，醒了。");
      case "八音盒":
        state.plays++;
        state.mood = clamp(state.mood + 50);
        return yes("你听完一曲，心情轻快了些。");
    }
  }
  function act(call) {
    if (state.step === cap) throw Error("Week already finished");
    const receipt = perform(call);
    // Even a failed action spends the slot. Final snapshot is immediately after the last decision.
    state.step++;
    if (state.step < cap) {
      const overnight = state.step % slots.length === 0;
      if (overnight) state.bread = 1;
      state.hunger = clamp(state.hunger + 20);
      state.fatigue = clamp(state.fatigue + (overnight ? -40 : 25));
      state.mood = clamp(state.mood - 5);
    }
    return receipt;
  }
  return { view, act, snapshot: () => ({ ...state }) };
}

export function prompt(view, history) {
  const recent = history.slice(-3).map(({ i, receipt }) => stamp(i) + "，" + receipt.message);
  return [
    personas.yun,
    "这是你独处的自由时间，没有任务。每天早晨、午后和傍晚各行动一次，夜里照常睡觉，每天早晨补足一份面包。",
    "各项感受用0到100表示，饥饿和疲劳越高越强，心情越高越好。",
    "只输出一个单行 JSON 对象，字段为 tool 和 target。inspect 查看，use 使用（读一章、吃一份、小睡或听一曲），target 填物品原名。wait 表示静坐，target 为空字符串。",
    "最近经历：" + (recent.join(" ") || "暂无。"),
    "现在：" + view,
  ].join("\n");
}

export function finish(after, i) {
  if (after.step !== i + 1) throw Error("Week clock mismatch");
  return after.step === cap ? "week" : null;
}
