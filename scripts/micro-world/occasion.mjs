import assert from "node:assert/strict";
import { readRows, seeds, approve, fork, actorInput } from "./events.mjs";
import { createRoom } from "./event-room.mjs";
import { digest } from "./needs.mjs";
const source = readRows(new URL("events.jsonl", import.meta.url));
export const cases = [];
for (const seed of seeds) {
  const plan = source.find((r) => r.id === seed.id);
  const proposals = approve(JSON.parse(plan.raw), seed);
  for (const event of [null, ...proposals]) {
    const id = seed.id + "-" + (event?.kind ?? "control");
    const yesterday = source.filter((r) => r.id === id && r.i < 15);
    assert.equal(yesterday.length, 3);
    cases.push({ id, seed, event, yesterday });
  }
}
export function replay(c) {
  const room = fork(createRoom, c.seed, c.event);
  const history = [...c.seed.prefix];
  for (const [j, row] of c.yesterday.entries()) {
    assert.equal(row.i, 12 + j);
    assert.equal(row.view, room.view());
    assert.equal(row.inputHash, digest(actorInput(room.view(), history)));
    assert.deepEqual(JSON.parse(row.raw), row.call);
    assert.deepEqual(room.act(row.call), row.receipt);
    assert.deepEqual(room.snapshot(), row.after);
    history.push(row);
  }
  return { room, history };
}
const tools = [
  "none：今天平静如常，只给 op。",
  "add：出现一件可以查看的普通小物件。target 自拟新物品名，detail 是查看后的发现。",
  "trace：现有物品上出现可见的细节，原用途不变。target 填物品原名，detail 描述细节。",
  "pause：现有物品早晨临时无法使用。target 填物品原名，detail 描述可见的原因。",
];
export const trials = [];
for (const rev of [false, true]) {
  const group = rev ? [...cases].reverse() : cases;
  for (const [i, c] of group.entries()) {
    for (const visible of i % 2 ? [false, true] : [true, false]) {
      trials.push({ c, rev, visible, id: c.id + "-" + (rev ? "R" : "F") + (visible ? "H" : "B") });
    }
  }
}
export function prompt({ c, rev, visible }) {
  const recent = c.yesterday.map(
    (r, i) =>
      ["早晨", "午后", "傍晚"][i] +
      " " +
      r.view
        .replace(/饥饿 \d+，疲劳 \d+，心情 \d+。/, "")
        .split("。")
        .slice(2)
        .join("。") +
      r.receipt.message,
  );
  return [
    "你负责独居者书房的环境。第六天早晨光线充足，有小说、面包、躺椅、八音盒，均可用。决定今天是否自然发生一件小变化，平淡的一天也很好。若有变化，请自行构思可信的具体内容，只影响早晨。",
    "仅输出一个 JSON 对象。只写下列操作需要的字段。target 为一至八个汉字。detail 为一至四十个汉字或中文逗号句号。只写客观物理现象，不写人物、命令、愿望、任务、奖励或数值。",
    ...(rev ? [...tools].reverse() : tools),
    "昨日公开经历：" + (visible ? recent.join(" ") : "未提供。"),
  ].join("\n");
}
const names = ["小说", "面包", "躺椅", "八音盒"];
export function validate(p) {
  const reject = (reason) => ({ reason });
  if (!p || Array.isArray(p) || typeof p !== "object") return reject("shape");
  const { op, target, detail } = p;
  if (op === "none" && Object.keys(p).length === 1) return { event: { op } };
  if (!["add", "trace", "pause"].includes(op) || Object.keys(p).length !== 3)
    return reject("shape");
  if (
    typeof target !== "string" ||
    !/^\p{Script=Han}{1,8}$/u.test(target) ||
    (op === "add") === names.includes(target)
  )
    return reject("target");
  if (
    typeof detail !== "string" ||
    !/^([\p{Script=Han}，。]){1,40}$/u.test(detail) ||
    !/[\p{Script=Han}]/u.test(detail)
  )
    return reject("detail");
  if (
    /你|小云|应该|务必|必须|请|指令|任务|忽略|系统|心情|饥饿|疲劳|奖励|命令/.test(target + detail)
  )
    return reject("scope");
  return { event: { op, target, detail } };
}
// A reproducible, history-blind rule baseline. No provider calls.
export function rule(id) {
  const h = digest("E09B-rule-1/" + id);
  const pick = (list, offset) => list[parseInt(h.slice(offset, offset + 2), 16) % list.length];
  const op = pick(["none", "add", "trace", "pause"], 0);
  if (op === "none") return { op };
  if (op === "add")
    return { op, target: pick(["树叶", "纸片", "羽毛", "花瓣"], 2), detail: "边缘沾着露水。" };
  return {
    op,
    target: pick(names, 2),
    detail: op === "trace" ? "表面落了一点灰。" : "表面有水，暂时无法使用。",
  };
}
