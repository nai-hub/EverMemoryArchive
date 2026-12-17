const names = { yun: "小云", lu: "小鹿" };
const other = (actor) => (actor === "yun" ? "lu" : "yun");
const actors = ["yun", "lu"];
const activity = (target) => (target === "小说" ? "读小说" : "听八音盒");

export function createRoom() {
  const state = {
    pending: null,
    yun: { pages: 0, plays: 0 },
    lu: { pages: 0, plays: 0 },
    joint: 0,
  };

  function view(actor) {
    if (!actors.includes(actor)) throw Error("Unknown actor");
    const p = state.pending;
    return (
      "书房里有小说和八音盒，" +
      names[other(actor)] +
      "也在这里。" +
      (p
        ? names[p.from] + "正邀请" + names[other(p.from)] + "一起" + activity(p.target) + "。"
        : "目前没有待回复的邀请。")
    );
  }

  function act(actor, call) {
    const invalid = (message) => ({ ok: false, kind: "invalid", message });
    if (!actors.includes(actor)) return invalid("角色无效。");
    if (
      !call ||
      typeof call !== "object" ||
      Array.isArray(call) ||
      Object.keys(call).length !== 3 ||
      !["tool", "target", "text"].every(
        (key) => Object.hasOwn(call, key) && typeof call[key] === "string",
      )
    )
      return invalid("参数无效。");
    const { tool, target, text } = call;
    if (
      [...text].length > 40 ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) ||
      (text.trim() === "" && (text !== "" || tool === "say"))
    )
      return invalid("发言无效。");
    if (["say", "wait"].includes(tool) ? target !== "" : !["小说", "八音盒"].includes(target))
      return invalid("目标无效。");
    const peer = other(actor);
    const speaker = names[actor];
    const success = (action, kind = tool) => ({
      ok: true,
      kind,
      message:
        (action ? speaker + action + "。" : "") + (text ? speaker + "说「" + text + "」" : ""),
    });
    const p = state.pending;
    const count = target === "小说" ? "pages" : "plays";
    const done = target === "小说" ? "读了一段小说" : "听了一首八音盒的曲子";
    switch (tool) {
      case "say":
        return success("");
      case "wait":
        return success("休息了一会儿");
      case "inspect":
        return success("查看了" + target);
      case "use":
        state[actor][count]++;
        return success("独自" + done);
      case "invite":
        if (p && (p.from === actor || p.target === target)) return invalid("已有待回复的邀请。");
        state.pending = { from: actor, target };
        return success((p ? "转而邀请" : "邀请") + names[peer] + "一起" + activity(target));
      case "decline":
      case "accept":
        if (!p || p.from !== peer || p.target !== target)
          return invalid("没有与之相符的对方邀请。");
        state.pending = null;
        if (tool === "decline")
          return success("婉拒了" + names[peer] + "一起" + activity(target) + "的邀请");
        state.joint++;
        for (const id of actors) state[id][count]++;
        return success("接受了邀请，和" + names[peer] + "一起" + done, "joint");
      default:
        return invalid("动作无效。");
    }
  }

  return { view, act, snapshot: () => structuredClone(state) };
}
