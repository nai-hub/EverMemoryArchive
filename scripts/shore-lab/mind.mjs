// Offline control, not an LLM. A thought is a goal, not a menu of available actions.
// The controller sees only its own last observations and physical receipts.
export const names = {
  bedroom: "卧室",
  living: "客厅",
  kitchen: "厨房",
  garden: "庭院",
  beach: "海滩",
  book: "图鉴",
  shell: "贝壳",
  flower: "花",
  stone: "石子",
  pencil: "铅笔",
  paper: "纸",
  jar: "玻璃罐",
  cup: "杯子",
  meal: "饭",
  stove: "灶台",
  lamp: "台灯",
};
const rooms = ["living", "kitchen", "bedroom", "garden", "beach"]; // familiar floor plan, not contents
const label = (x) => names[x] ?? x;
const act = (op, target = "", item = "") => ({ op, target, item });
export function describe({ op, target = "", item = "" }) {
  const verb = {
    move: "走到",
    take: "拾起",
    drop: "放下",
    inspect: "查看",
    read: "翻阅",
    draw: "画下",
    eat: "吃",
    cook: "做饭",
    switch: "按开关",
    wait: "发呆",
    rest: "休息",
    sleep: "睡到次晨",
    sense: "环顾",
  };
  if (op === "put") return `将${label(item)}放入${label(target)}`;
  return (verb[op] ?? op) + (op === "cook" ? "" : label(target));
}
export function fresh() {
  return {
    seen: {},
    visits: {},
    progress: 0,
    drawn: [],
    stored: {},
    last: {},
    lost: [],
    next: 0,
    plan: null,
    latest: "还没有记录",
  };
}
export function observe(m, v) {
  m.visits[v.room] = v.minute;
  for (const id of [...v.visible, ...v.held]) m.seen[id] = v.held.includes(id) ? "hand" : v.room;
  for (const id of Object.keys(m.seen)) {
    if (m.seen[id] === v.room && !v.visible.includes(id)) {
      delete m.seen[id];
      if (!m.lost.includes(id)) m.lost.push(id);
    }
  }
  m.lost = m.lost.filter((id) => !m.seen[id]);
}
export function remember(m) {
  const book = m.seen.book;
  const loc = book === "hand" ? "手上" : label(book);
  return [
    book
      ? `图鉴上次在${loc} · ${m.progress}/3`
      : m.lost.includes("book")
        ? "图鉴不在原处"
        : "尚未见过图鉴",
    m.latest,
  ].join(" ｜ ");
}
// Deterministic preference baseline: novelty, unfinished work, and decaying interest.
// No absolute dates, prescribed daily sequence, quota or global lookup in this function.
export function think(v, m) {
  let best = { text: "留一会儿空白", key: "idle", steps: [act("wait")] },
    value = 0;
  function consider(key, text, score, steps) {
    const age = v.minute - (m.last[key] ?? -10000);
    const weight = score - Math.max(0, 135 - age / 7);
    if (weight > value) {
      best = { text, key, steps };
      value = weight;
    }
  }
  for (const room of rooms)
    if (room !== v.room) {
      const interest = { beach: 31, living: 35, garden: 18, kitchen: 11, bedroom: 3 }[room];
      consider("walk:" + room, `去${label(room)}走走`, interest + (room in m.visits ? 0 : 60), [
        act("move", room),
        act("wait"),
      ]);
    }
  if ((m.seen.book || m.lost.includes("book")) && m.progress < 3)
    consider("read:" + m.progress, "接着看图鉴", m.progress ? 76 : 89, [act("read", "book")]);
  const portable = ["shell", "stone", "flower"].filter((x) => m.seen[x] && !m.stored[x]);
  for (const subject of portable) {
    if (subject !== "stone" && m.seen.paper && m.seen.pencil && !m.drawn.includes(subject))
      consider("draw:" + subject, `试着画${label(subject)}`, 97, [
        act("take", "paper"),
        act("take", "pencil"),
        act("draw", subject),
      ]);
    for (const vessel of ["jar", "cup"])
      if (m.seen[vessel] && !Object.values(m.stored).includes(vessel))
        consider(
          "keep:" + subject + vessel,
          `用${label(vessel)}收藏${label(subject)}`,
          subject === "stone" ? 52 : 65,
          [act("take", subject), act("put", vessel, subject), act("inspect", vessel)],
        );
  }
  if (m.seen.stove)
    consider("meal", "做点吃的", Math.max(10, 75 - v.energy / 2), [
      act("cook", "stove"),
      act("eat", "meal"),
    ]);
  return best;
}

// Familiar skills: locate tools only by belief, then search each room at most once.
// A rejected physical attempt stops the skill (one conditional resume after rain).
export function body(v, m) {
  const p = m.plan;
  if (!p) return act(v.energy < 35 ? "rest" : "wait");
  while (p.steps.length) {
    const a = p.steps[0];
    if (a.op === "take" && v.held.includes(a.target)) {
      p.steps.shift();
      continue;
    }
    if (
      a.target &&
      a.op !== "move" &&
      !v.visible.includes(a.target) &&
      !v.held.includes(a.target)
    ) {
      p.checked ??= [];
      p.checked.push(v.room);
      const where = m.seen[a.target];
      const dest = [where, ...rooms].find((r) => rooms.includes(r) && !p.checked.includes(r));
      if (!dest) return null;
      return act("move", dest);
    }
    if (p.shelter && v.weather === "rain") return act("wait");
    return a;
  }
  return null;
}
export function feedback(m, v, a, r) {
  const p = m.plan;
  let note = "";
  if (!r.ok) {
    if (p && !p.shelter && a.op === "draw" && r.reason === "rain") {
      p.shelter = true;
      return "雨中作画受阻，等雨停";
    }
    m.plan = null;
    return `动作未完成：${r.reason}`;
  }
  if (a.op === "read") {
    m.progress = r.progress;
    note = `图鉴阅读进度 ${m.progress}/3`;
  }
  if (a.op === "put") {
    m.stored[a.item] = a.target;
    delete m.seen[a.item];
    note = describe(a);
  }
  if (a.op === "inspect")
    note = `${label(a.target)}里：${r.contents.map(label).join("、") || "空"}`;
  if (a.op === "draw") {
    m.drawn.push(a.target);
    note = (p?.shelter ? "雨停后续上，" : "") + `画下了${label(a.target)}`;
  }
  if (a.op === "eat") delete m.seen[a.target];
  if (a.op === "cook") note = "做了一餐饭";
  if (note) m.latest = note;
  if (p && a === p.steps[0]) {
    p.steps.shift();
    p.checked = [];
    if (!p.steps.length) m.plan = null;
  }
  return note;
}
