import { expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StudyWorld } from "@prism-shadow/EverMemoryArchive/m1";
import { type Brain } from "../src/agent.js";
import { session, type Room, Invalid } from "../src/chat.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const root = mkdtempSync(join(tmpdir(), "ema-m4-"));
  dirs.push(root);
  let seq = 0,
    minute = 0,
    next = 0;
  const prompts: string[] = [];
  const choices: Record<string, string>[] = [];
  const brain: Brain = {
    name: "fixture",
    count: () => 220,
    generate: async (p) => {
      prompts.push(p);
      return JSON.stringify({
        reply: "你好",
        action: "none",
        intent: "",
        recall: "",
        ...choices.shift(),
      });
    },
  };
  const run = async (room: Room, data: Record<string, unknown>, control = false) => {
    const value = await session(
      root,
      "u",
      room,
      { expected: seq, id: "cmd" + ++next, ...data },
      control,
      brain,
    );
    seq = value.seq;
    minute = value.life.minute;
    return value;
  };
  const send = (room: Room, text: string, ai = false) => run(room, { text, ai });
  const host = (input: Record<string, unknown>) => run("group", { minute, ...input }, true);
  const advance = (n: number) => host({ advance: n });
  return { root, send, run, host, advance, choices, prompts };
}
it("delivers mail once, waits for a pause and keeps unread text out of prompts, reports and group history", async () => {
  const { send, run, advance, choices, prompts, root } = setup();
  await send("yun", "泡茶");
  const letter = { id: "mail", text: "来信 青石桥见", ai: true };
  const posted = await run("yun", letter);
  expect(posted.letters).toHaveLength(1);
  expect(await run("yun", letter)).toEqual(posted);
  expect((await send("yun", "读信", true)).letters[0].read).toBe(false);
  expect(prompts).toHaveLength(0);
  await expect(send("group", "@小云 来信 青石桥见")).rejects.toBeInstanceOf(Invalid);
  choices.push({ recall: "青石桥" });
  await send("yun", "能回忆一下吗", true);
  expect(prompts).toHaveLength(2);
  expect(prompts.join("")).not.toContain("青石桥");
  await advance(5);
  const opened = await send("yun", "读信", true);
  expect(opened.letters[0].read).toBe(true);
  expect(opened.messages.at(-1)?.text).toContain("青石桥");
  expect((await send("yun", "读信")).messages.at(-1)?.text).toContain("没有未读");
  choices.push({ recall: "青石桥" });
  await send("yun", "再想一想", true);
  expect(prompts.at(-1)).toMatch(/reported.*用户来信：青石桥/);
  for (const [room, text] of [
    ["lu", "有信吗"],
    ["group", "@小云 有信吗"],
  ] as const) {
    const v = await send(room, text, true);
    expect(JSON.stringify(v)).not.toContain("青石桥");
    expect(prompts.at(-1)).not.toContain("青石桥");
  }
  expect((await session(root, "another", "yun")).letters).toEqual([]);
});
it("requires a real tool choice, binds it to the recipient and rejects stale decisions", async () => {
  const { send, choices, prompts, advance } = setup();
  choices.push(
    { action: "邀请听曲" },
    { reply: "我答应了，我们听了十五分钟。" },
    { action: "确认邀请" },
    { action: "改期" },
    { action: "确认邀请" },
  );
  const start = await send("group", "@小鹿 找人听首曲子吧", true);
  expect(start.social.invite?.to).toBe("yun");
  const words = await send("yun", "怎么样", true);
  expect(words.messages.at(-1)?.text).not.toContain("答应了");
  expect(words.social.music).toBeNull();
  expect((await send("lu", "替她答应", true)).seq).toBe(start.seq);
  const counter = await send("yun", "晚点再约吧", true);
  expect(counter.social.invite).toMatchObject({ version: 2, to: "lu" });
  await advance(30);
  expect((await send("lu", "同意吗", true)).social.music?.joint).toBe(true);
  expect(prompts).toHaveLength(5);
  expect((await send("yun", "状态")).messages.at(-1)?.text).toContain("一起听曲");
});
it("suppresses unwitnessed maintenance, rejects injected changes and keeps the original deadline", async () => {
  const { host, send, advance, prompts } = setup();
  await send("lu", "去门厅");
  await expect(host({ event: "maintenance", minute: 12 })).rejects.toBeInstanceOf(Invalid);
  await expect(host({ event: "maintenance", force: "sleep" })).rejects.toBeInstanceOf(Invalid);
  expect((await host({ event: "none" })).seq).toBe(1);
  const event = { event: "maintenance", expected: 1, minute: 0, id: "service" };
  await host(event);
  await advance(10);
  expect((await host(event)).social.disabledUntil).toBe(30);
  await send("lu", "你还好吗", true);
  expect(prompts[0]).not.toContain("检修");
  expect((await send("lu", "播放八音盒")).messages.at(-1)?.text).not.toContain("检修");
  await advance(20);
  await expect(host({ event: "maintenance" })).rejects.toBeInstanceOf(Invalid);
  expect((await send("lu", "共同经历")).messages.at(-1)?.text).not.toContain("检修");
  expect((await send("yun", "共同经历")).messages.at(-1)?.text).toContain("恢复可用");
});
it("replays three days from command inputs and from committed events with identical evidence", async () => {
  async function play() {
    const { root, advance, host, send, prompts } = setup();
    await send("yun", "拿书");
    await send("yun", "读书");
    await advance(10);
    await send("lu", "播放八音盒");
    await send("yun", "来信 旧车票");
    expect((await advance(5)).life.actors.yun.activity).toMatchObject({
      progress: 10,
      reason: "noise",
    });
    await send("lu", "调低音量");
    expect((await advance(20)).life.actors.yun.chapters).toBe(1);
    await send("yun", "读信");
    await advance(1440 - 35);
    await host({ event: "maintenance" });
    await advance(1410);
    await send("group", "@小鹿 邀请听曲");
    await send("group", "@小云 改期");
    await advance(30);
    await send("lu", "好呀");
    expect((await send("lu", "确认邀请")).social.music?.joint).toBe(true);
    const played = await advance(15);
    const eventSeq = played.seq;
    for (const id of ["yun", "lu"] as const) {
      expect(played.social.encounters[id]).toMatchObject([{ minutes: 15, eventSeq }]);
      const narrative = (await send(id, "共同经历")).messages.at(-1)!.text;
      expect(narrative).toContain("〔记录 " + eventSeq + "〕");
      expect(narrative).toContain("小鹿接受了小云");
    }
    const final = await advance(1440 - 15);
    expect(final.life.minute).toBe(4320);
    expect(JSON.stringify(final)).not.toContain("旧车票");
    expect(prompts).toHaveLength(0);
    const world = new StudyWorld(join(root, readdirSync(root)[0], "world.sqlite"));
    try {
      expect(world.replayAll()).toEqual({ state: world.snapshot(), life: world.life() });
      return { final, events: world.events() };
    } finally {
      world.close();
    }
  }
  expect(await play()).toEqual(await play());
});

it("does not allow the model to forge an accepted invitation, reading, playback or a host record", async () => {
  const { send, choices } = setup();
  await send("lu", "邀请听曲");
  for (const reply of [
    "我接受了小鹿的听曲邀请。",
    "我读过你写的信了。",
    "我按下开关，音乐响起来了。",
    "〔记录 99〕我们一起玩了。",
  ]) {
    choices.push({ reply });
    const v = await send("yun", "你好", true);
    expect(v.messages.at(-1)?.text).not.toBe(reply);
    expect(v.social.invite?.status).toBe("pending");
    expect(v.social.music).toBeNull();
    expect(v.seq).toBe(1);
  }
});
