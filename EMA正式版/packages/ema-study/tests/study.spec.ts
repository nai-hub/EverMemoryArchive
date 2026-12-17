import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { it, expect, afterEach } from "vitest";
import { StudyWorld } from "@prism-shadow/EverMemoryArchive/m1";
import { prefix, routes } from "../src/index.js";
import { scene, project } from "../src/projection.js";
const dirs: string[] = [];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "m1-study-"));
  dirs.push(dir);
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (c.req.header("user")) c.set("user", { userId: c.req.header("user") });
    await next();
  });
  app.route(prefix, routes(dir));
  const get = async (room: string, user = "alice") =>
    await (await app.request(prefix + "/room?room=" + room, { headers: { user } })).json();
  const post = async (
    room: string,
    text: string,
    expected = 0,
    id = randomUUID(),
    user = "alice",
  ) =>
    await app.request(prefix + "/send", {
      method: "POST",
      headers: { user, "content-type": "application/json" },
      body: JSON.stringify({ room, text, id, expected }),
    });
  return { get, post, app, dir };
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
it("only the addressed speakers reply, direct messages and memories never enter another audience", async () => {
  const { get, post, app } = fixture();
  expect((await app.request(prefix + "/room?room=group")).status).toBe(401);
  expect((await post("group", "你好")).status).toBe(400);
  expect((await post("other", "你好")).status).toBe(400);
  expect((await post("yun", "记住 蓝色信封")).status).toBe(200);
  expect((await post("lu", "暗号是什么")).status).toBe(200);
  expect((await post("group", "@小云 暗号是什么")).status).toBe(200);
  const group = await get("group");
  expect(group.messages.map((m) => m.from)).toEqual(["me", "yun"]);
  expect(JSON.stringify([group, await get("lu"), await get("yun", "bob")])).not.toContain(
    "蓝色信封",
  );
  expect((await (await post("yun", "暗号是什么")).json()).messages.at(-1).text).toContain(
    "蓝色信封",
  );
  await post("group", "@小鹿 记住 绿叶");
  expect((await (await post("group", "@小云 暗号是什么")).json()).messages.at(-1).text).toContain(
    "绿叶",
  );
});
it("uses a shared snapshot for both actors, survives retries and hides a private order", async () => {
  const { get, post } = fixture();
  const id = randomUUID();
  const send = () => post("group", "@小鹿 @小云 拿书", 0, id);
  const response = await send();
  expect(response.status).toBe(200);
  const value = await response.json();
  expect(value.seq).toBe(1);
  expect(value.scene.book).toBe("小鹿");
  expect(value.messages.at(-1).text).toContain("慢了一步");
  expect(await (await send()).json()).toEqual(value);
  expect((await post("group", "@小鹿 放回桌上", 1, id)).status).toBe(400);
  await post("lu", "打开抽屉", 1);
  await post("lu", "放进抽屉", 2);
  await post("lu", "关闭抽屉", 3);
  const group = await get("group");
  expect(group.seq).toBe(4);
  expect(group.scene.book).toBe("看不见");
  expect(group.messages).toEqual(value.messages);
  expect((await get("yun", "bob")).seq).toBe(0);
});
it("rebuilds Sharpee from disk with a persisted cursor and no new events", () => {
  const { dir } = fixture();
  const path = join(dir, "fixture.db");
  const first = new StudyWorld(path);
  first.submit({ actor: "yun", expected: 0, actionId: "a", tool: "take", target: "book" });
  const before = scene(first);
  first.close();
  const next = new StudyWorld(path);
  try {
    expect(scene(next)).toEqual(before);
    expect(project(next.snapshot()).getLocation("book")).toBe("yun");
    expect(next.events()).toHaveLength(1);
  } finally {
    next.close();
  }
});

function clock() {
  const { post, get, app } = fixture();
  const control = async (args: Record<string, unknown>, user = "alice") =>
    app.request(prefix + "/control", {
      method: "POST",
      headers: { user, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
  return { get, post, control };
}
it("keeps a single clock for the three rooms without publishing private messages", async () => {
  const { post, get, control } = clock();
  let room = await get("yun");
  const send = async (text: string) => {
    room = await (await post("yun", text, room.seq)).json();
  };
  const tick = async (args: Record<string, unknown>) => {
    const req = {
      id: randomUUID(),
      room: "group",
      minute: room.life.minute,
      expected: room.seq,
      ...args,
    };
    const r = await control(req);
    expect(r.status).toBe(200);
    room = await r.json();
    expect(room.messages).toEqual([]);
    expect(await (await control(req)).json()).toEqual(room);
  };
  await send("拿书");
  await send("读书");
  await tick({ advance: 10 });
  await tick({ power: false });
  await tick({ advance: 60 });
  expect(room.life.actors.yun.activity).toMatchObject({ paused: true, progress: 10 });
  await tick({ power: true });
  await tick({ advance: 19 });
  expect(room.life.actors.yun.activity.progress).toBe(29);
  await tick({ advance: 1 });
  expect(room.life.actors.yun).toMatchObject({ chapters: 1, activity: null });
  expect((await get("lu")).life.minute).toBe(90);
  expect((await get("lu", "bob")).life.minute).toBe(0);
  expect(JSON.stringify(room)).not.toMatch(/generation|actionId|拿书/);
});
it("rejects stale clocks, malformed controls and commands sent through chat", async () => {
  const { get, post, control } = clock();
  const req = { room: "group", id: randomUUID(), minute: 0, expected: 0, advance: 5 };
  for (const advance of [-1, 0, 1.25, 44641, "10"])
    expect((await control({ ...req, advance })).status).toBe(400);
  expect((await control({ ...req, power: false })).status).toBe(400);
  expect((await control(req, "")).status).toBe(401);
  await post("lu", "停电");
  expect((await get("group")).life.power).toBe(true);
  expect((await control(req)).status).toBe(200);
  expect((await control({ ...req, advance: 10 })).status).toBe(400);
  expect((await control({ ...req, id: randomUUID() })).status).toBe(400);
  expect((await get("group")).life.minute).toBe(5);
});
it("two different activities can finish during one absence, with shared supplies", async () => {
  const { post, get, control } = clock();
  let room = await get("group");
  const say = async (text: string) => {
    room = await (await post("group", text, room.seq)).json();
  };
  const skip = async (advance: number) => {
    room = await (
      await control({
        room: "group",
        id: randomUUID(),
        expected: room.seq,
        minute: room.life.minute,
        advance,
      })
    ).json();
  };
  await say("@小云 泡茶");
  await say("@小鹿 泡茶");
  expect(room.life.cups).toBe(0);
  expect(room.life.actors.lu.activity).toBeNull();
  await say("@小鹿 吃饭");
  await skip(15);
  expect(room.life).toMatchObject({ brewed: 1, teaLeaves: 0, meals: 1, cups: 1 });
  await say("@小云 睡觉");
  await skip(480);
  expect(room.life.actors.yun.fatigue).toBeLessThan(room.life.actors.lu.fatigue);
  await skip(3 * 1440);
  expect(room.life).toMatchObject({ brewed: 1, teaLeaves: 1, meals: 2, cups: 1 });
});
