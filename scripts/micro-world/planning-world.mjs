import {
  ActorTrait,
  ContainerTrait,
  LightSourceBehavior,
  LightSourceTrait,
  RoomTrait,
  SwitchableTrait,
  WorldModel,
} from "@sharpee/world-model";

const yes = (message) => ({ ok: true, message });
const no = (message) => ({ ok: false, message });

export function createPlanningWorld(scene) {
  if (!["ready", "lamp", "room", "torch", "battery", "none"].includes(scene))
    throw Error("Unknown planning scene");

  const world = new WorldModel();
  function place(item, host) {
    if (!world.moveEntity(item.id, host.id)) throw Error("Sharpee refused placement");
  }
  function entity(name, type, host, ...traits) {
    const item = world.createEntity(name, type);
    for (const trait of traits) item.add(trait);
    if (host) place(item, host);
    return item;
  }

  const study = entity("书房", "room", null, new RoomTrait());
  const lounge = entity("客厅", "room", null, new RoomTrait());
  const actor = entity("自己", "actor", study, new ActorTrait());
  const book = entity("小说", "object", study);
  const lampSwitch = new SwitchableTrait({ isOn: scene === "ready" });
  const lamp = entity(
    "台灯",
    "object",
    study,
    lampSwitch,
    new LightSourceTrait(),
    new ContainerTrait(),
  );
  const torchSwitch = new SwitchableTrait({ isOn: false });
  const torch =
    scene === "torch"
      ? entity("手电筒", "object", lounge, torchSwitch, new LightSourceTrait())
      : null;
  const battery = scene === "battery" ? entity("电池", "object", lounge) : null;
  let page = 1;
  let done = false;

  const at = (item, host) => world.getLocation(item.id) === host.id;
  const here = () => (at(actor, study) ? study : lounge);
  const exit = () => (here() === study ? lounge : study);
  const nearby = () => world.getContents(here().id).filter((item) => item.id !== actor.id);
  const held = () => world.getContents(actor.id);
  const powered = () => scene === "ready" || scene === "lamp" || !!(battery && at(battery, lamp));
  const daylight = () => scene === "room" && here() === lounge;
  const bright = () =>
    daylight() ||
    [lamp, torch].some(
      (light) =>
        light && (at(light, here()) || at(light, actor)) && LightSourceBehavior.isLit(light),
    );

  function describe(item) {
    if (item === book) return `小说（已读第${page}段）`;
    if (item === lamp || item === torch)
      return item.name + (LightSourceBehavior.isLit(item) ? "亮着" : "熄着");
    return item.name;
  }
  function view() {
    const light = daylight()
      ? "阳光照进窗户。"
      : bright()
        ? "灯光明亮。"
        : "光线很暗，能辨认轮廓。";
    return (
      `你在海边小屋的${here().name}，门通向${exit().name}。${light}` +
      `周围有${nearby().map(describe).join("、") || "一片空地"}。` +
      `随身带着${held().map(describe).join("、") || "的东西一件也没有"}。`
    );
  }

  function act(call) {
    if (done) return no("这段时间已经结束。");
    if (
      !call ||
      typeof call.tool !== "string" ||
      typeof call.target !== "string" ||
      Object.keys(call).length !== 2
    )
      return no("工具参数有误。");
    const { tool, target } = call;
    if (tool === "stop" && target === "") {
      done = true;
      return { ...yes("你停下来歇了一会儿。"), done };
    }
    if (tool === "move" && target === exit().name) {
      place(actor, exit());
      return yes(`你走到了${here().name}。`);
    }
    if (tool === "inspect" && target === here().name) return yes(view());
    const item = [...nearby(), ...held()].find((x) => x.name === target);
    if (!item) return no("这里看不到这个目标。");
    if (tool === "take") {
      if (item === lamp) return no("台灯固定在书桌上。");
      if (at(item, actor)) return no("已经在手里了。");
      place(item, actor);
      return yes(`你拿起了${target}。`);
    }
    if (tool === "put") {
      if (!at(item, actor)) return no("你手里没有这件东西。");
      place(item, here());
      return yes(`你把${target}放到了${here().name}的地上。`);
    }
    if (tool === "inspect") {
      if (item === lamp)
        return yes(`${describe(item)}，${powered() ? "电量充足" : "已经没电了"}。`);
      if (item === battery) return yes("一节崭新的电池。");
      return yes(`${describe(item)}。`);
    }
    if (tool !== "use") return no("这个动作在这里无法完成。");
    if (item === book) {
      if (!bright()) return no("太暗了，你看不清小说上的字。");
      if (page === 2) return no("已经读到末尾了。");
      page = 2;
      return yes("你读了第2段。她沿着铁轨走，站台上只剩一张写着明天日期的车票。");
    }
    if (item === battery) {
      if (!at(battery, actor) || !at(lamp, here())) return no("电池没有接入任何设备。");
      place(battery, lamp);
      return yes("你把电池装进了台灯。台灯熄着。");
    }
    if (item === lamp && !powered()) return no("台灯没电了，灯没有亮。");
    const toggle = item === lamp ? lampSwitch : torchSwitch;
    toggle.isOn = !toggle.isOn;
    return yes(`${describe(item)}。`);
  }

  // For the evaluator only. This includes objects outside the actor's view.
  function snapshot() {
    const locations = Object.fromEntries(
      [study, lounge, actor, lamp].flatMap((host) =>
        world.getContents(host.id).map((item) => [item.name, host.name]),
      ),
    );
    return {
      locations,
      lit: lampSwitch.isOn,
      lampPowered: powered(),
      torchLit: torchSwitch.isOn,
      bright: bright(),
      page,
      done,
    };
  }
  return { view, act, snapshot };
}
