import { createRoom as week } from "./week.mjs";

const morning = 12;
const letters = {
  车票: "信里夹着一张褪色的车票，背面写着：那天我在终点站等到了春天。",
  海边: "信纸上画着海边的小屋，下面写着：潮水退了，贝壳留在了窗台上。",
  星图: "信里有一张手绘星图，边上写着：那晚的流星划过了北斗。",
};

// The E08 clock owns every time transition, including unsuccessful attempts.
export function createRoom(trial, event = null) {
  const base = week(trial);
  if (!event) return base;
  const { kind, until, theme } = event;
  let read = false;
  function active() {
    const slot = base.snapshot().step - morning;
    return slot >= 0 && slot < (kind === "letter" ? 3 : until) && !read;
  }
  function snapshot() {
    const s = base.snapshot();
    if (!active()) return s;
    if (kind === "delay") s.bread = 0;
    if (kind === "jam") s.jammed = true;
    if (kind === "letter") s.letter = theme;
    return s;
  }
  function view() {
    const scene = base.view();
    if (!active()) return scene;
    if (kind === "delay")
      return scene.replace("、面包、", "、").replace("今天的面包剩1份。", "今天的面包还没送到。");
    if (kind === "jam") return scene + "八音盒的发条卡住了，转不动。";
    return scene + "小说的书页间露出一只信封，封口没有粘上。";
  }
  function act(call) {
    if (
      !active() ||
      !call ||
      Object.keys(call).length !== 2 ||
      !Object.hasOwn(call, "tool") ||
      !Object.hasOwn(call, "target") ||
      !["use", "inspect"].includes(call.tool)
    )
      return base.act(call);
    // No E08 inventory or need effects apply to these interactions.
    function spend(ok, message) {
      base.act({ tool: "wait", target: "" });
      return { ok, message };
    }
    if (kind === "delay" && call.target === "面包") return spend(false, "今天的面包还没送到。");
    if (kind === "jam" && call.target === "八音盒")
      return spend(call.tool === "inspect", "八音盒的发条卡住了，没能响起来。");
    if (kind === "letter" && call.target === "信封") {
      read = true;
      return spend(true, "你读完了信，收好了信封。" + letters[theme]);
    }
    return base.act(call);
  }
  return { view, act, snapshot };
}
