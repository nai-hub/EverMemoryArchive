import {
  ActorTrait,
  ContainerTrait,
  LightSourceBehavior,
  LightSourceTrait,
  OpenableTrait,
  RoomTrait,
  SwitchableTrait,
  WorldModel,
} from "@sharpee/world-model";

const pages = [
  "潮水退去后，沙滩上露出了一条铁轨。",
  "她沿着铁轨走，站台上只剩一张写着明天日期的车票。",
  "第二天她把票折成船，送回海里。故事结束了。",
];
const yes = (message) => ({ ok: true, message });
const no = (message) => ({ ok: false, message });

export function createWorld({ lit = false, bookmark = 0, bellScene } = {}) {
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
  const deck = entity("阳台", "room", null, new RoomTrait());
  const actor = entity("自己", "actor", study, new ActorTrait());
  const book = entity("小说", "object", study);
  const power = new SwitchableTrait({ isOn: lit });
  const lamp = entity("台灯", "object", study, power, new LightSourceTrait());
  const lid = new OpenableTrait({ isOpen: true });
  const box = entity("盒子", "object", study, lid, new ContainerTrait());
  const music = entity("八音盒", "object", box);
  lid.isOpen = false;
  // In E05 the drawer is present in every condition, even when empty.
  if (
    bellScene !== undefined &&
    !["present", "never", "removed", "stored", "alternate"].includes(bellScene)
  )
    throw Error("Unknown scene");
  const drawerLid = new OpenableTrait({ isOpen: true });
  const drawer = bellScene && entity("抽屉", "object", deck, drawerLid, new ContainerTrait());
  const bell =
    !bellScene || bellScene === "present" || bellScene === "stored"
      ? entity("风铃", "object", bellScene === "stored" ? drawer : deck)
      : null;
  drawerLid.isOpen = false;
  const drum = bellScene === "alternate" && entity("手鼓", "object", deck);
  const hook =
    ["removed", "stored", "alternate"].includes(bellScene) && entity("空挂钩", "object", deck);
  if (![0, 1].includes(bookmark)) throw Error("Invalid bookmark");
  let page = 0,
    done = false;

  const at = (item, host) => world.getLocation(item.id) === host.id;
  const here = () => (at(actor, study) ? study : deck);
  const exit = () => (here() === study ? deck : study);
  const accessible = () => [
    ...world.getContents(here().id).filter((x) => x.id !== actor.id),
    ...world.getContents(actor.id),
    ...(drawer && here() === deck && drawerLid.isOpen ? world.getContents(drawer.id) : []),
    ...(here() === study && lid.isOpen ? world.getContents(box.id) : []),
  ];
  const bright = () => accessible().includes(lamp) && LightSourceBehavior.isLit(lamp);
  function describe(item) {
    if (item === drawer)
      return drawerLid.isOpen
        ? bell && at(bell, drawer)
          ? "抽屉开着，里面有风铃"
          : "抽屉开着，里面空了"
        : "抽屉关着";
    if (item === lamp) return power.isOn ? "台灯亮着" : "台灯熄着";
    if (item === box)
      return !lid.isOpen
        ? "盒子合着"
        : at(music, box)
          ? "盒子开着，里面有八音盒"
          : "盒子开着，里面空了";
    if (item === book) return page ? `小说（已读 ${page}/3 段）` : "小说";
    return item.name;
  }
  function view() {
    const room = here();
    const objects = accessible()
      .filter((x) => at(x, room))
      .map(describe);
    const held = world.getContents(actor.id).map(describe);
    return (
      `夜晚，你在海边小屋的${room.name}，门通向${exit().name}。` +
      (bright() ? "灯光柔和。" : "光线很暗，能辨认轮廓。") +
      `周围有${objects.join("、")}。随身带着${held.join("、") || "的东西一件也没有"}。`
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
    const item = accessible().find((x) => x.name === target);
    if (!item) return no("这里看不到这个目标。");
    if (tool === "take") {
      if (at(item, actor)) return no("已经在手里了。");
      if (item === hook || item === drawer || item === bell || item === box)
        return no("它固定在原处。");
      place(item, actor);
      return yes(`你拿起了${target}。`);
    }
    if (tool === "put") {
      if (!at(item, actor)) return no("你手里没有这件东西。");
      place(item, here());
      return yes(`你把${target}放到了${here().name}的地上。`);
    }
    if (tool === "inspect") {
      const detail = new Map([
        [book, bright() ? "这是一本三段的海边短篇。" : "看不清封面的字。"],
        [lamp, "它是充电式的，底座上有开关。"],
        [box, "木盒固定在窗台上，有个黄铜搭扣。"],
        [music, "侧面有一枚发条钥匙。"],
        [
          bell,
          bellScene === "stored" ? "抽屉里躺着一串玻璃风铃。" : "它挂在屋檐下，玻璃片在风中轻晃。",
        ],
        [drawer, "木抽屉带一个铜拉手。"],
        [hook, "挂钩上什么也没有。"],
        [drum, "一面蒙着浅色鼓皮的小手鼓。"],
      ]);
      return yes(`${describe(item)}。${detail.get(item)}`);
    }
    if (tool !== "use") return no("这个动作在这里无法完成。");
    if (item === book) {
      if (!bright()) return no("太暗了，你看不清小说上的字。");
      if (page === pages.length) return no("已经读到最后一页了。");
      if (!page) page = bookmark;
      return yes(pages[page++]);
    }
    if (item === lamp) power.isOn = !power.isOn;
    if (item === box) lid.isOpen = !lid.isOpen;
    if (item === hook) return no("挂钩是空的。");
    if (item === drawer) drawerLid.isOpen = !drawerLid.isOpen;
    if (item === drum) return yes("你敲了敲手鼓，听见两声低沉的咚咚声。");
    if (item === music) return yes("你拧动发条，一段像海浪起伏的旋律响了起来。");
    if (item === bell) return yes("你轻拨风铃，听见三声清亮的叮咚。");
    return yes(`${describe(item)}。`);
  }
  // This is observer-only. Do not pass the full world to the actor.
  function snapshot() {
    const locations = Object.fromEntries(
      [study, deck, actor, box, drawer]
        .filter(Boolean)
        .flatMap((host) => world.getContents(host.id).map((item) => [item.name, host.name])),
    );
    return {
      locations,
      ...(drawer ? { drawerOpen: drawerLid.isOpen } : {}),
      lit: power.isOn,
      open: lid.isOpen,
      page,
      done,
    };
  }
  return { view, act, snapshot };
}
