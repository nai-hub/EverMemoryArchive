// The caller admits the event. The base room owns the clock and all lasting effects.
export function overlay(base, event) {
  const { op, target, detail } = event;
  if (op === "none") return base;
  const active = () => base.snapshot().step === 15;

  function view() {
    const scene = base.view();
    if (!active()) return scene;
    if (op === "add") return scene + "身旁还多了" + target + "，可以查看。";
    return scene + target + (op === "pause" ? "暂时无法使用。" : "有些变化。") + detail;
  }

  function act(call) {
    if (
      !active() ||
      !call ||
      Object.keys(call).length !== 2 ||
      !Object.hasOwn(call, "tool") ||
      !Object.hasOwn(call, "target") ||
      call.target !== target ||
      !["inspect", "use"].includes(call.tool)
    )
      return base.act(call);
    if (call.tool === "use" && op === "trace") return base.act(call);
    base.act({ tool: "wait", target: "" });
    if (call.tool === "inspect") return { ok: true, message: detail };
    return { ok: false, message: op === "add" ? "这件东西只能查看。" : target + "暂时无法使用。" };
  }

  return { view, act, snapshot: () => base.snapshot() };
}
