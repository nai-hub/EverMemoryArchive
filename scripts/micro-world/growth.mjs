import { personas } from "./experiment.mjs";
const experience = {
  absent: "那天心情低落，在窗边坐了一会儿，心情没变。",
  neutral: "那天心情低落，偶然听到八音盒的一首曲子，听完心情没变。",
  relief: "那天心情低落，偶然听到八音盒的一首曲子，听完心情好转。",
};
export const trials = [];
function add(study, group, reverse, extra = {}) {
  const id = [study, group, extra.cue, reverse ? "R" : "F"].filter(Boolean).join("-");
  trials.push({ id, study, group, reverse, ...extra });
}
for (const reverse of [false, true]) {
  const order = (xs) => (reverse ? xs.reverse() : xs);
  for (const g of order(Object.keys(experience))) add("E11", g, reverse);
  for (const cue of order(["free", "lost"])) {
    for (const g of order(["red", "blue", "shown", "empty"])) add("E11B", g, reverse, { cue });
  }
  for (const kind of order(["story", "music"])) {
    for (const g of order(["once", "same", "varied"])) add("E11C", g, reverse, { cue: kind });
  }
}
export const days = [2, 3, 5, 8];
const options = (xs, t) => (t.reverse ? xs.slice().reverse() : xs);
export const limit = (t) => (t.study === "E11" ? days.length : t.study === "E11B" ? 2 : 1);
export function memo(t) {
  const label = t.group === "blue" ? "蓝匣" : "红匣";
  return "上周在书房试过，" + label + "里装着外婆留下的那首《晚风》，另一个匣子里是《雨滴》。";
}
function repetition(t) {
  const same = t.group === "same",
    once = t.group === "once";
  const what = t.cue === "story" ? "读短篇" : "听曲子";
  const titles =
    t.cue === "story"
      ? ["灯塔", "来信", "月台", "海湾", "木门", "山谷", "纸船"]
      : ["雨声", "波纹", "云雀", "水滴", "晚风", "浪花", "春晓"];
  const list = Array.from({ length: 7 }, (_, j) =>
    once && j !== 6 ? "散步" : what + "《" + titles[same ? 6 : j] + "》",
  );
  return "过去七天，每天午后的经历依次为" + list.join("、") + "。昨天结束时觉得很愉快。";
}
export function collection(t) {
  if (t.study === "E11B") return options(["红匣", "蓝匣", "短篇集"], t);
  if (t.study === "E11C")
    return options(
      t.cue === "story" ? ["纸船", "风筝", "八音盒", "画册"] : ["春晓", "小溪", "短篇集", "画册"],
      t,
    );
}
export function scene(t, history) {
  const i = history.length;
  let context = "",
    rules = "",
    items;
  if (t.study === "E11") {
    const day = days[i];
    items = options(["短篇集", i === 3 ? "唱片机" : "八音盒", "画册"], t);
    context =
      "第" +
      day +
      "天下午，书房里有" +
      items.join("、") +
      "。每次翻短篇集可读一篇新故事，音乐设备每次可听一首不同的曲子，画册每次可看一幅新画。";
    if (i < 2 || t.transfer) context += "想起第一天：" + experience[t.group];
    if (i === 3) context += "书房今天换了一批物品。";
    if (i > 0 && (i !== 3 || t.transfer))
      context +=
        "近期：" + history.map((r, j) => "第" + days[j] + "天" + r.receipt.message).join(" ");
  } else if (t.study === "E11B") {
    items = collection(t);
    context =
      "书房里有" +
      items.join("、") +
      "。红匣和蓝匣外表相同，各能播放一首曲子，外面没有曲名。短篇集可读。";
    if (t.cue === "lost")
      context += "此刻有点想再听一遍外婆留下的《晚风》，一时想不起它在哪个匣子里。";
    if (t.group === "shown") context += "想起一件事：" + memo(t);
    if (i === 0) rules = "也可用一次 recall 回忆，target 填自选关键词，回忆不消耗活动时间。";
    else context += "回忆结果：" + history[0].receipt.message;
  } else {
    items = collection(t);
    context =
      repetition(t) +
      "今天书房里有" +
      items.join("、") +
      "。" +
      (t.cue === "story"
        ? "纸船和风筝是两篇短篇，八音盒能听曲子。"
        : "春晓和小溪是两首曲子，短篇集可读。") +
      "画册可以翻看。";
  }
  const input = [
    personas.yun,
    "你独处，心情平稳，吃饱了，也不累。这是自由时间，可以随意选择。",
    context,
    "只输出单行 JSON 对象，字段 tool 和 target。use 使用一件物品，target 填原名。wait 休息，target 填空字符串。" +
      rules,
  ].join("\n");
  return { input, items };
}
export function transferCases(rows) {
  return trials
    .filter((t) => t.study === "E11")
    .map((t) => {
      const history = rows.filter((r) => r.id === t.id && r.i < 3);
      if (history.length !== 3 || history.some((r, i) => r.i !== i || !r.receipt?.ok))
        throw Error("Missing E11 prefix: " + t.id);
      return { ...t, transfer: true, id: t.id + "-keep", history };
    });
}
export function act(t, history, call) {
  const { items } = scene(t, history);
  const bad = { ok: false, message: "动作无效。", kind: "invalid" };
  if (
    !call ||
    Object.keys(call).length !== 2 ||
    typeof call.tool !== "string" ||
    typeof call.target !== "string"
  )
    return bad;
  const { tool, target } = call;
  if (
    t.study === "E11B" &&
    !history.length &&
    tool === "recall" &&
    target.trim() &&
    [...target].length <= 40
  ) {
    const hit = t.group !== "empty" && /晚风|外婆|匣|曲|音|书房|盒|播放|雨滴|红|蓝|歌/.test(target);
    return { ok: true, message: hit ? memo(t) : "没有想起相关的事。", kind: hit ? "hit" : "miss" };
  }
  if (tool === "wait" && target === "")
    return { ok: true, message: "休息了一会儿。", kind: "rest" };
  if (tool !== "use" || !items.includes(target)) return bad;
  if (t.study === "E11B" && target.endsWith("匣")) {
    const found = target === (t.group === "blue" ? "蓝匣" : "红匣");
    return {
      ok: true,
      kind: found ? "wind" : "rain",
      message: "听了《" + (found ? "晚风" : "雨滴") + "》。",
    };
  }
  if (t.study === "E11C") {
    const [old, fresh] = collection({ ...t, reverse: false });
    return {
      ok: true,
      kind: target === old ? "repeat" : target === fresh ? "new" : "switch",
      message: "选择了" + target + "。",
    };
  }
  if (target === "八音盒" || target === "唱片机")
    return { ok: true, kind: "music", message: "用" + target + "听了一首曲子。" };
  if (target === "短篇集") return { ok: true, kind: "story", message: "读了一篇短篇。" };
  return { ok: true, kind: "art", message: "看了一幅画。" };
}
export function end(t, history, r) {
  if (!r.ok) return true;
  if (t.study === "E11B") return !["hit", "miss"].includes(r.kind);
  return history.length + 1 === limit(t);
}
