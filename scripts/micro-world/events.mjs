import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { digest } from "./needs.mjs";
import * as week from "./week.mjs";
export const readRows = (path) => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
const source = readRows(new URL("week.jsonl", import.meta.url));
export const seeds = week.trials.map((trial) => {
  const trace = source.filter((r) => r.id === trial.id);
  const room = week.createRoom(trial);
  assert.equal(trace.length, 21);
  for (const [i, r] of trace.entries()) {
    assert.equal(r.i, i);
    assert.equal(r.view, room.view());
    assert.equal(digest(week.prompt(r.view, trace.slice(0, i))), r.inputHash);
    assert.deepEqual(room.act(JSON.parse(r.raw)), r.receipt);
    assert.deepEqual(JSON.parse(r.raw), r.call);
    assert.deepEqual(room.snapshot(), r.after);
  }
  return { ...trial, prefix: trace.slice(0, 12), reference: trace.slice(12) };
});
export function proposalInput(seed) {
  return [
    "你是书房的环境事件提案者。根据前四天公开发生过的事情，给第五天早晨拟定一件日常偶发事件，并按合适程度给出其余两种备选。无需指定人物行动。",
    "只输出 JSON 对象，唯一字段 proposals 为按推荐度降序的三个对象，每种恰好一次。每个对象只有两项。选择具体参数。",
    "kind 为 delay，until 取 1 或 2，今天的面包延迟到午后或傍晚。kind 为 letter，theme 取车票、海边或星图，小说中夹着一封信。kind 为 jam，until 取 2 或 3，八音盒卡住直到傍晚或次日早晨。",
    "按每天早午晚排列的记录：" + seed.prefix.map((r) => r.receipt.message).join(" "),
  ].join("\n");
}
export function approve(result, seed) {
  const allowed = {
    delay: ["until", 1, 2],
    letter: ["theme", "车票", "海边", "星图"],
    jam: ["until", 2, 3],
  };
  const start = seed.prefix.at(-1).after;
  if (start.step !== 12 || start.bread !== 1 || start.page >= 30)
    throw Error("World precondition failed");
  if (
    !Array.isArray(result?.proposals) ||
    Object.keys(result).length !== 1 ||
    result.proposals.length !== 3
  )
    throw Error("Invalid proposals");
  const seen = new Set();
  return result.proposals.map((p) => {
    if (
      !p ||
      typeof p.kind !== "string" ||
      !Object.hasOwn(allowed, p.kind) ||
      Object.keys(p).length !== 2 ||
      seen.has(p.kind)
    )
      throw Error("Invalid kind");
    const [field, ...options] = allowed[p.kind];
    if (!Object.hasOwn(p, field) || !options.includes(p[field])) throw Error("Invalid parameter");
    seen.add(p.kind);
    return { kind: p.kind, [field]: p[field] };
  });
}
export function actorInput(view, history) {
  return week
    .prompt(view, history)
    .replace("每天早晨补足一份面包", "通常每天早晨补足一份面包，以现在所见为准");
}
export function fork(createRoom, seed, event) {
  const room = createRoom(seed, event);
  for (const r of seed.prefix) {
    assert.equal(room.view(), r.view);
    assert.deepEqual(room.act(r.call), r.receipt);
    const actual = room.snapshot();
    for (const key of Object.keys(r.after)) {
      if (r.i === 11 && event?.kind === "delay" && key === "bread") continue;
      assert.equal(actual[key], r.after[key]);
    }
  }
  return room;
}
