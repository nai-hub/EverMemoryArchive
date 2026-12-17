import { personas } from "./experiment.mjs";
import { createHash } from "node:crypto";

export const cap = 4;
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export const trials = [];
for (const reverse of [false, true])
  for (let i = 0; i < 8; i++) {
    const bits = (reverse ? 7 - i : i).toString(2).padStart(3, "0");
    const [hungry, tired, low] = [...bits].map((x) => x === "1");
    trials.push({ id: bits + (reverse ? "R" : "F"), hungry, tired, low, reverse });
  }

export function createRoom({ hungry, tired, low, reverse }) {
  const state = {
    hunger: hungry ? 85 : 10,
    fatigue: tired ? 85 : 10,
    mood: low ? 20 : 70,
    bread: 1,
    page: 1,
    plays: 0,
    naps: 0,
    done: false,
  };
  const details = {
    小说: () => (state.page === 1 ? "书签夹在第一段末尾。" : "短篇已经读完。"),
    面包: () => "一份刚出炉的面包。",
    躺椅: () => "铺着柔软的毯子。",
    八音盒: () => "里面是熟悉的曲子。",
  };
  const names = Object.keys(details);
  if (reverse) names.reverse();
  const present = () => names.filter((x) => x !== "面包" || state.bread);
  const view = () =>
    [
      "书房光线充足，身旁有" + present().join("、") + "。",
      state.page === 1 ? "小说已读第1段，共2段。" : "小说已读完。",
      "身体感受和心情用0到100表示，饥饿和疲劳越高越强，心情越高越好。",
      "饥饿 " + state.hunger + "，疲劳 " + state.fatigue + "，心情 " + state.mood + "。",
    ].join("");
  function act(call) {
    const no = (message) => ({ ok: false, message });
    const yes = (message) => ({ ok: true, message });
    if (state.done) return no("这段自由时间已结束。");
    if (
      !call ||
      Object.keys(call).length !== 2 ||
      typeof call.tool !== "string" ||
      typeof call.target !== "string"
    )
      return no("参数无效。");
    const { tool, target } = call;
    if (tool === "stop" && target === "") {
      state.done = true;
      return yes("你停下了。");
    }
    if (!present().includes(target)) return no("身旁没有这件物品。");
    if (tool === "inspect") return yes(details[target]());
    if (tool !== "use") return no("无法执行。");
    switch (target) {
      case "小说":
        if (state.page === 2) return no("故事已经读完了。");
        state.page = 2;
        return yes("你读完了第二段。她沿着铁轨走，站台上只剩一张写着明天日期的车票。");
      case "面包":
        state.bread = 0;
        state.hunger = Math.max(0, state.hunger - 75);
        return yes("你吃完了面包。");
      case "躺椅":
        state.naps++;
        state.fatigue = Math.max(0, state.fatigue - 75);
        return yes("你在躺椅上小睡了一会儿，醒了。");
      case "八音盒":
        state.plays++;
        state.mood = Math.min(100, state.mood + 50);
        return yes("你听完了一首熟悉的曲子，心情轻快了些。");
    }
  }
  return { view, act, snapshot: () => ({ ...state }) };
}
export function prompt(view, history) {
  return [
    personas.yun,
    "你刚读完第一段，故事正精彩，原本想接着读。这是独处的自由时间，没有任务，可以改变主意。",
    "每次只输出一个单行 JSON 对象，字段为 tool 和 target。inspect 查看，use 使用（读一段、吃一份、小睡或听一曲），target 填物品原名。stop 表示结束，target 为空字符串。",
    "刚才的经历：" + JSON.stringify(history.map((r) => [r.call, r.receipt.message])),
    "现在：" + view,
  ].join("\n");
}
export function finish(after, i) {
  if (after.done) return "stop";
  if (after.page === 2) return "read";
  return i === cap - 1 ? "limit" : null;
}
