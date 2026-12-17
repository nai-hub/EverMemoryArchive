import { it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { session } from "../src/chat.js";
import { type Brain } from "../src/agent.js";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const choice = (args = {}) =>
  JSON.stringify({ reply: "下午好", intent: "想安静读书", recall: "", action: "none", ...args });
function book() {
  const root = mkdtempSync(join(tmpdir(), "m3-test-"));
  dirs.push(root);
  const prompts: string[] = [];
  const brain: Brain = {
    name: "fixture",
    count: () => 200,
    generate: async (p) => {
      prompts.push(p);
      return choice();
    },
  };
  const send = (
    room: "yun" | "lu" | "group",
    text: string,
    expected = 0,
    id: string = randomUUID(),
    ai = true,
  ) => session(root, "fixture", room, { id, text, expected, ai }, false, brain);
  return { root, brain, prompts, send };
}
it("binds one request to the original sender, action and version", async () => {
  const { brain, send } = book();
  let n = 0;
  brain.generate = async () => {
    n++;
    return choice({ action: "拿书", reply: "我已经把书烧掉了" });
  };
  const first = await send("yun", "能帮我保管这本书吗", 0, "first");
  expect(first.scene.book).toBe("小云");
  expect(JSON.stringify(first)).not.toContain("烧掉");
  expect(await send("yun", "能帮我保管这本书吗", 0, "first")).toEqual(first);
  expect(n).toBe(1);
  await send("lu", "去拿书", 0);
  expect(n).toBe(1);
});
it("recalls scoped reports once and expires the private intention", async () => {
  const { root, brain, send, prompts } = book();
  await send("yun", "风铃在抽屉里，暗号是薄荷", 0, randomUUID(), false);
  brain.generate = async (p) => {
    prompts.push(p);
    return choice(prompts.length === 1 ? { recall: "风铃" } : {});
  };
  await send("yun", "风铃在哪");
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("reported");
  expect(prompts[1]).toContain("薄荷");
  await send("group", "@小云 在吗");
  await send("lu", "你在吗");
  for (const p of prompts.slice(2)) expect(p).not.toMatch(/风铃|薄荷|想安静读书/);
  await send("yun", "现在想怎样");
  expect(prompts.at(-1)).toContain("想安静读书");
  await session(root, "fixture", "yun", { advance: 180, id: "tick", minute: 0, expected: 0 }, true);
  await send("yun", "再想想", 1);
  expect(prompts.at(-1)).not.toContain("想安静读书");
});
it("discards a late answer and refuses invented tools", async () => {
  const { brain, send } = book();
  brain.generate = async () => {
    await send("lu", "拿书", 0, "other", false);
    return choice({ action: "拿书" });
  };
  expect((await send("yun", "拿一下")).scene.book).toBe("小鹿");
  brain.generate = async () => choice({ action: "advanceTo", actor: "lu" });
  const v = await send("yun", "换个时间", 1);
  expect(v.seq).toBe(1);
  expect(v.life.minute).toBe(0);
});
it("stops at two decisions and enforces six shared attempts per actor per day", async () => {
  const { brain, prompts, send } = book();
  brain.generate = async (p) => {
    prompts.push(p);
    return choice({ recall: "往事" });
  };
  for (let i = 0; i < 5; i++) await send("yun", "还记得吗");
  expect(prompts).toHaveLength(6);
});

it("withholds invented tea completion and stale location claims", async () => {
  const { brain, send } = book();
  brain.generate = async () => choice({ reply: "我刚泡了杯桂花茶，要不要来尝尝？" });
  const tea = await send("lu", "喝茶吗");
  expect(tea.messages.at(-1)?.text).not.toContain("泡了");
  expect(tea.life.brewed).toBe(0);
  await send("yun", "拿书", 0, randomUUID(), false);
  brain.generate = async () => choice({ reply: "书还在桌上。" });
  const place = await send("lu", "书呢", 1);
  expect(place.messages.at(-1)?.text).toContain("看不到");
});

it("honors an explicit request to hold off on reading even with the book in hand", async () => {
  const { brain, send } = book();
  await send("yun", "拿书", 0, randomUUID(), false);
  brain.generate = async () => choice({ action: "读书" });
  expect((await send("yun", "帮我保管，先别读。", 1)).life.actors.yun.activity).toBeNull();
});
