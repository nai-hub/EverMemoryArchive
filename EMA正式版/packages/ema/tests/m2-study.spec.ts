import { afterEach, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyWorld, type StudyActor } from "../src/m1/index.js";
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
function disk() {
  const dir = mkdtempSync(join(tmpdir(), "m2-study-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "test.sqlite");
}
function open(path = ":memory:") {
  const world = new StudyWorld(path);
  cleanups.push(() => world.close());
  return world;
}
let n = 0;
function send(
  world: StudyWorld,
  tool: string,
  target = "activity",
  actor: StudyActor = "yun",
  actionId = "op-" + ++n,
) {
  return world.submit({ actor, tool, target, expected: world.observe(actor).seq, actionId });
}
function effects(world: StudyWorld) {
  return world.events().flatMap((e) => e.effects ?? []);
}
it("W06 counts only lit minutes and resumes exactly once across a restart", () => {
  const path = disk();
  const first = new StudyWorld(path);
  expect(send(first, "start", "read").code).toBe("NOT_AVAILABLE");
  send(first, "take", "book");
  expect(send(first, "start", "read", "yun", "read-1").ok).toBe(true);
  expect(send(first, "move", "hall").code).toBe("BUSY");
  first.advanceTo(10, "lit");
  first.power(false, "blackout");
  first.advanceTo(70, "dark");
  expect(first.life().actors.yun.activity).toMatchObject({
    progress: 10,
    paused: true,
    due: null,
    reason: "power",
  });
  first.close();
  const world = open(path);
  expect(world.finish("yun", "read-1", 1, 30, "expired").code).toBe("STALE");
  expect(send(world, "resume").code).toBe("BLOCKED");
  world.power(true, "restore");
  expect(world.life().actors.yun.activity).toMatchObject({ due: 90, progress: 10, generation: 3 });
  world.advanceTo(89, "almost");
  expect(world.life().actors.yun.chapters).toBe(0);
  const final = world.advanceTo(90, "done");
  expect(world.advanceTo(90, "done")).toEqual(final);
  expect(world.life().actors.yun).toMatchObject({ chapters: 1, activity: null });
  expect(effects(world)).toEqual([
    {
      type: "completed",
      minute: 90,
      actor: "yun",
      activityId: "read-1",
      generation: 3,
      kind: "read",
    },
  ]);
  expect(world.replayAll()).toEqual({ life: world.life(), state: world.snapshot() });
});
it("manual pauses survive an outage and cancelled reading leaves no completion", () => {
  const world = open();
  send(world, "take", "book");
  send(world, "start", "read");
  send(world, "pause");
  world.power(false, "off");
  world.power(true, "on");
  // At minute 560 hunger reaches its limit. This case isolates manual pause.
  world.advanceTo(540, "long");
  expect(world.life().actors.yun.activity).toMatchObject({ progress: 0, reason: "manual" });
  expect(send(world, "resume").ok).toBe(true);
  expect(send(world, "cancel").ok).toBe(true);
  world.advanceTo(1440, "day");
  expect(world.life().actors.yun.chapters).toBe(0);
});
it("W07 fences timer owner, deadline, generation and replay across independent connections", () => {
  const path = disk(),
    a = open(path),
    b = open(path);
  expect(send(a, "start", "tea", "yun", "brew").ok).toBe(true);
  expect(send(b, "start", "tea", "lu").code).toBe("BUSY");
  expect(a.life()).toMatchObject({ teaLeaves: 1, brewed: 0, cups: 0 });
  a.advanceTo(2, "wait");
  send(b, "pause");
  expect(a.finish("yun", "brew", 1, 5, "paused").code).toBe("STALE");
  b.advanceTo(10, "idle");
  send(a, "resume");
  for (const [i, actor, id, gen, due] of [
    [1, "lu", "brew", 3, 13],
    [2, "yun", "brew", 1, 5],
    [3, "yun", "wrong", 3, 13],
    [4, "yun", "brew", 3, 12],
    [5, "yun", "brew", 3, 14],
  ] as const)
    expect(a.finish(actor, id, gen, due, "stale" + i).code).toBe("STALE");
  expect(a.life()).toMatchObject({ minute: 10, teaLeaves: 1, brewed: 0, cups: 0 });
  const finish = b.finish("yun", "brew", 3, 13, "finish");
  expect(finish.ok).toBe(true);
  expect(a.finish("yun", "brew", 3, 13, "finish")).toEqual(finish);
  expect(a.finish("yun", "brew", 3, 13, "finish2").code).toBe("STALE");
  expect(a.finish("yun", "brew", 3, 14, "finish").code).toBe("CONFLICT");
  expect(a.life()).toMatchObject({ teaLeaves: 0, brewed: 1, cups: 1 });
  expect(send(b, "start", "tea", "lu").code).toBe("NOT_AVAILABLE");
  expect(effects(a)).toHaveLength(1);
});
it("an old callback cannot release a replacement reservation or take a meal", () => {
  const world = open();
  send(world, "start", "tea", "yun", "a");
  send(world, "cancel");
  send(world, "start", "tea", "lu", "b");
  expect(world.finish("yun", "a", 1, 5, "late").code).toBe("STALE");
  expect(world.life()).toMatchObject({ teaLeaves: 1, cups: 0, brewed: 0 });
  send(world, "start", "eat");
  send(world, "cancel");
  world.advanceTo(15, "t");
  expect(world.life()).toMatchObject({ meals: 2, cups: 1, brewed: 1 });
});
it("W08 catches up 31 days once, matching segmented replay and restart on day 15", () => {
  const path = disk();
  const once = open();
  const start = new StudyWorld(path);
  for (const w of [start, once]) {
    send(w, "start", "eat", "yun", "meal");
    send(w, "start", "sleep", "lu", "nap");
  }
  once.advanceTo(31 * 1440, "offline");
  for (let d = 1; d <= 15; d++) {
    start.advanceTo(d * 1440 - 1, "before" + d);
    start.advanceTo(d * 1440, "day" + d);
  }
  start.close();
  const resumed = open(path);
  const checkpoint = resumed.life();
  expect(resumed.advanceTo(15 * 1440, "day15").ok).toBe(true);
  expect(resumed.advanceTo(15 * 1440, "repeat").ok).toBe(true);
  expect(resumed.life()).toEqual(checkpoint);
  for (let d = 16; d <= 31; d++) resumed.advanceTo(d * 1440, "day" + d);
  expect(effects(resumed)).toEqual(effects(once));
  expect(effects(resumed).filter((e) => e.type === "midnight")).toHaveLength(31);
  expect(resumed.life()).toEqual(once.life());
  expect(resumed.replayAll().life).toEqual(once.life());
  expect(resumed.advanceTo(1, "back").code).toBe("STALE");
  expect(resumed.advanceTo(63 * 1440, "huge").code).toBe("INVALID");
});
it("three days with meals, a cancelled nap and a midnight brew match irregular stepping", () => {
  const both = [open(), open()];
  for (const [i, w] of both.entries()) {
    function to(end: number) {
      if (i) for (let j = w.life().minute + 7; j < end; j += 13) w.advanceTo(j, "small" + j);
      w.advanceTo(end, "to" + end);
    }
    send(w, "start", "eat", "yun", "breakfast");
    send(w, "start", "sleep", "lu", "nap");
    to(15);
    expect(w.life().meals).toBe(1);
    expect(w.life().actors.yun.hunger).toBe(0);
    expect(w.life().actors.lu.fatigue).toBeLessThan(20);
    send(w, "cancel", "activity", "lu");
    expect(w.life().meals).toBe(1);
    to(1435);
    send(w, "start", "tea", "yun", "evening");
    to(1440);
    expect(w.life()).toMatchObject({ teaLeaves: 1, meals: 2, brewed: 1 });
    to(4320);
  }
  expect(both[0].life()).toEqual(both[1].life());
  expect(effects(both[0])).toEqual(effects(both[1]));
});
it("upgrades a v2 study without losing its book, event, or receipt", () => {
  const path = disk();
  const prior = new StudyWorld(path);
  const receipt = send(prior, "take", "book", "lu", "book");
  const state = prior.snapshot();
  prior.close();
  const db = new DatabaseSync(path);
  db.exec("ALTER TABLE m1_state DROP COLUMN life; UPDATE m1_state SET version=2");
  db.close();
  const w = open(path);
  expect(w.life().minute).toBe(0);
  expect(w.snapshot()).toEqual(state);
  expect(
    w.submit({ actor: "lu", tool: "take", target: "book", expected: 0, actionId: "book" }),
  ).toEqual(receipt);
  expect(send(w, "start", "read", "lu").ok).toBe(true);
  expect(w.replayAll()).toEqual({ life: w.life(), state: w.snapshot() });
});

it("W07 lets two processes contend for one cup from a shared observation", async () => {
  const { fork } = await import("node:child_process");
  const { once } = await import("node:events");
  const path = disk();
  const w = open(path);
  const clients = await Promise.all(
    ["lu", "yun"].map(async (actor) => {
      const child = fork(new URL("./m2-worker.mjs", import.meta.url), [path, actor], {
        execArgv: [],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      cleanups.push(() => {
        if (child.connected) child.disconnect();
      });
      const [ready] = await once(child, "message");
      expect(ready.expected).toBe(0);
      return async () => {
        const result = once(child, "message"),
          exit = once(child, "exit");
        child.send("start");
        const [status] = await exit;
        expect(status).toBe(0);
        return (await result)[0];
      };
    }),
  );
  const results = await Promise.all(clients.map((run) => run()));
  expect(results.map((result) => result.receipt.code).sort()).toEqual(["OK", "STALE"]);
  const winner = results.find((result) => result.receipt.ok)!.actor;
  expect(w.life().cups).toBe(0);
  expect(w.finish(winner, "brew/" + winner, 1, 5, "complete").ok).toBe(true);
  expect(w.life()).toMatchObject({ cups: 1, teaLeaves: 0, brewed: 1 });
  expect(effects(w)).toHaveLength(1);
});

it("replays a host control even when the requester crashed before receiving the result", () => {
  const path = disk();
  const w = new StudyWorld(path);
  const receipt = w.control("control1", 0, 0, { advance: 10 });
  expect(receipt.ok).toBe(true);
  w.close();
  const other = open(path);
  expect(other.control("control1", 0, 0, { advance: 10 })).toEqual(receipt);
  expect(other.control("control1", 0, 0, { advance: 15 }).code).toBe("CONFLICT");
  expect(other.control("control2", 0, 0, { advance: 10 }).code).toBe("STALE");
  expect(other.life().minute).toBe(10);
  expect(other.events()).toHaveLength(1);
});
it("prevents reading through exhaustion, including after a long power cut", () => {
  for (const dark of [true, false]) {
    const w = open();
    send(w, "take", "book");
    w.advanceTo(550, "wait");
    send(w, "start", "read");
    if (dark) w.power(false, "off");
    w.advanceTo(1300, "advance");
    if (dark) w.power(true, "on");
    expect(w.life().actors.yun.activity).toMatchObject({ paused: true, progress: dark ? 0 : 10 });
    expect(send(w, "resume").code).toBe("BLOCKED");
    send(w, "cancel");
    expect(send(w, "start", "read").code).toBe("BLOCKED");
    expect(w.life().actors.yun.chapters).toBe(0);
  }
});

it("W08 reproduces each day's state and event digest after replacing the process on day 15", async () => {
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const run = (path: string, a: number, b: number) =>
    execFileSync(
      process.execPath,
      [
        "--experimental-strip-types",
        fileURLToPath(new URL("./m2-days.mjs", import.meta.url)),
        path,
        String(a),
        String(b),
      ],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n");
  const path = disk();
  const baseline = run(disk(), 0, 31);
  const restarted = [...run(path, 0, 15), ...run(path, 15, 31)];
  expect(baseline).toHaveLength(31);
  expect(restarted).toEqual(baseline);
}, 15000);
