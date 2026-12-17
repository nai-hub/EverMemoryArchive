import { afterEach, describe, expect, it } from "vitest";
import { fork } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  StudyWorld,
  type StudyActor,
  type StudyEntity,
  type StudySnapshot,
} from "../src/m1/index.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});
function disk() {
  const dir = mkdtempSync(join(tmpdir(), "m1-study-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "study.sqlite");
}
function open(path: string) {
  const world = new StudyWorld(path);
  cleanup.push(() => world.close());
  return world;
}
function book(state: StudySnapshot) {
  return state.entities.find((e) => e.id === "book");
}
function driver(world: StudyWorld) {
  let n = 0;
  return (tool: string, target: string, to?: string, actor: StudyActor = "yun") =>
    world.submit({
      actor,
      tool,
      target,
      to,
      actionId: String(++n),
      expected: world.observe(actor).seq,
    });
}
const item = (n: number): StudyEntity => ({
  id: "item-" + n,
  name: "纸片",
  kind: "item",
  revision: 1,
  parentId: "desk",
});

it("W01 installs 10,000 explicit IDs and refuses duplicate IDs, self-containment and cycles", () => {
  const world = open(disk());
  const box: StudyEntity = { ...item(0), id: "box", kind: "container", open: true };
  world.install([box, ...Array.from({ length: 10000 }, (_, i) => item(i + 1))]);
  const go = driver(world);
  expect(go("take", "item-1296").ok).toBe(true);
  expect(go("put", "item-1296", "box").ok).toBe(true);
  expect(go("take", "box").ok).toBe(true);
  const state = world.snapshot();
  const ids = state.entities.filter((e) => e.name === "纸片" && e.kind === "item").map((e) => e.id);
  expect(new Set(ids).size).toBe(10000);
  expect(state.entities.filter((e) => e.id === "item-1296")).toEqual([
    { ...item(1296), parentId: "box", revision: 3 },
  ]);
  expect(() => world.install([item(1296)])).toThrow(/Duplicate/);
  expect(() =>
    world.install([
      { ...box, id: "a", parentId: "b" },
      { ...box, id: "b", parentId: "a" },
    ]),
  ).toThrow(/cycle/);
  expect(go("put", "box", "box").ok).toBe(false);
  expect(world.snapshot()).toEqual(state);
  expect(world.events()).toHaveLength(4);
});

describe.each(["memory", "disk"])("%s", (storage) => {
  const fixture = () => open(storage === "memory" ? ":memory:" : disk());
  it("W02 enforces adjacent movement, local keys and separate unlock and open operations", () => {
    const world = fixture();
    const go = driver(world);
    expect(go("move", "cafe").code).toBe("BLOCKED");
    expect(go("unlock", "door", "key").code).toBe("NOT_AVAILABLE");
    expect(go("move", "hall").ok).toBe(true);
    expect(go("move", "cafe").code).toBe("BLOCKED");
    expect(go("unlock", "door", "wrong-key").code).toBe("BLOCKED");
    expect(go("open", "door").code).toBe("BLOCKED");
    expect(go("unlock", "door", "key").ok).toBe(true);
    expect(go("move", "cafe").code).toBe("BLOCKED");
    expect(go("open", "door").ok).toBe(true);
    expect(go("move", "cafe").ok).toBe(true);
    expect(
      world
        .observe("yun")
        .entities.map((e) => e.id)
        .sort(),
    ).toEqual(["cafe", "door", "key", "wrong-key", "yun"]);
    expect(world.events().map((e) => e.tool)).toEqual(["move", "unlock", "open", "move"]);
    expect(go("take", "book").code).toBe("NOT_AVAILABLE");
  });
  it("hides inventory and closed contents, rejects unknown actors and leaves no side effects on failure", () => {
    const world = fixture();
    const go = driver(world);
    expect(() => world.observe("guest" as StudyActor)).toThrow();
    expect(go("take", "book").ok).toBe(true);
    expect(book(world.observe("lu"))).toBeUndefined();
    expect(go("put", "book", "drawer").ok).toBe(false);
    expect(go("open", "drawer").ok).toBe(true);
    expect(go("put", "book", "drawer").ok).toBe(true);
    expect(go("close", "drawer").ok).toBe(true);
    const hidden = world.observe("lu");
    expect(book(hidden)).toBeUndefined();
    expect(go("take", "book", undefined, "lu")).toEqual(go("take", "unknown", undefined, "lu"));
    expect(world.observe("lu")).toEqual(hidden);
    expect(world.events()).toHaveLength(4);
    expect(go("open", "drawer", undefined, "lu").ok).toBe(true);
    expect(go("take", "book", undefined, "lu").ok).toBe(true);
    expect(go("put", "book", "desk", "lu").ok).toBe(true);
    expect(book(world.observe("yun"))?.parentId).toBe("desk");
  });
  it("keeps the cursor on errors and delivers the latest committed snapshot once per consumer", () => {
    const world = fixture();
    const views: StudySnapshot[] = [];
    const apply = (s: StudySnapshot) => {
      views.push(s);
    };
    world.drain("a", apply);
    driver(world)("take", "book");
    expect(() =>
      world.drain("a", () => {
        throw Error("stop");
      }),
    ).toThrow("stop");
    world.drain("a", apply);
    world.drain("a", apply);
    world.drain("b", apply);
    expect(views.map((v) => book(v)?.parentId)).toEqual(["desk", "yun", "yun"]);
  });
});

async function worker(path: string, actor: StudyActor, mode = "race") {
  const child = fork(new URL("./m1-worker.mjs", import.meta.url), [path, actor, mode], {
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  cleanup.push(() => {
    if (child.connected) child.disconnect();
  });
  const [seen] = await once(child, "message");
  return {
    seen,
    run: async () => {
      const exit = once(child, "exit");
      const result = mode === "before" || mode === "after" ? undefined : once(child, "message");
      child.send("take");
      const [status] = await exit;
      expect(status).toBe(result ? 0 : 45);
      return result ? (await result)[0] : undefined;
    },
  };
}
it.each(["race", "yun", "lu"])(
  "W03 independent workers see revision 7 and only the first committer wins (%s)",
  async (mode) => {
    const path = disk();
    const world = open(path);
    const [yun, lu] = await Promise.all([worker(path, "yun"), worker(path, "lu")]);
    expect(yun.seen).toEqual({ owner: "desk", seq: 0, revision: 7 });
    expect(lu.seen).toEqual(yun.seen);
    const [a, b] =
      mode === "race"
        ? await Promise.all([yun.run(), lu.run()])
        : mode === "yun"
          ? [await yun.run(), await lu.run()]
          : [await lu.run(), await yun.run()];
    const [winner, loser] = a.receipt.ok ? [a, b] : [b, a];
    expect(winner.receipt).toEqual({ ok: true, code: "OK", seq: 1 });
    expect(loser.receipt).toEqual({ ok: false, code: "STALE", seq: 1 });
    if (mode !== "race") expect(winner.action.actor).toBe(mode);
    expect(world.submit(winner.action)).toEqual(winner.receipt);
    expect(world.submit(loser.action)).toEqual(loser.receipt);
    expect(world.submit({ ...winner.action, target: "key" }).code).toBe("CONFLICT");
    expect(world.events()).toHaveLength(1);
    expect(book(world.snapshot())).toMatchObject({ revision: 8, parentId: winner.action.actor });
    console.log(
      "W03",
      JSON.stringify({
        mode,
        winner,
        loser,
        book: book(world.snapshot()),
        events: world.events().length,
      }),
    );
  },
);
it.each(["before", "after"])(
  "W04 recovers from exit %s commit, without double delivery",
  async (mode) => {
    const path = disk();
    const interrupted = await worker(path, "yun", mode);
    await interrupted.run();
    const resumed = await worker(path, "yun", "restore");
    expect(resumed.seen).toEqual(
      mode === "before"
        ? { owner: "desk", seq: 0, revision: 7 }
        : { owner: "yun", seq: 1, revision: 8 },
    );
    const report = await resumed.run();
    expect(report).toMatchObject({ owner: "yun", events: 1, receipt: { ok: true, seq: 1 } });
    const world = open(path);
    world.drain("study", () => {
      throw Error("duplicate");
    });
    expect(book(world.observe("yun"))).toEqual(book(world.snapshot()));
    expect(book(world.observe("lu"))).toBeUndefined();
    console.log("W04", JSON.stringify({ mode, restored: resumed.seen, report }));
  },
);

it("W05 upgrades v1 twice without mutating unrelated state, then rejects a future save intact", () => {
  const path = disk();
  const first = new StudyWorld(path);
  first.install([item(1)]);
  const expected = first.snapshot();
  first.close();
  const legacy = structuredClone(expected);
  delete legacy.entities.find((e) => e.kind === "device")!.on;
  const db = new DatabaseSync(path);
  cleanup.push(() => db.close());
  db.prepare("UPDATE m1_state SET version=1,entities=?").run(JSON.stringify(legacy.entities));
  for (let i = 0; i < 2; i++) {
    const world = new StudyWorld(path);
    expect(world.snapshot()).toEqual(expected);
    world.close();
  }
  const current = new StudyWorld(path);
  current.install([item(2)]);
  expect(current.snapshot().entities).toEqual([...expected.entities, item(2)]);
  current.close();
  db.exec("UPDATE m1_state SET version=99");
  const before = db.prepare("SELECT * FROM m1_state").get();
  expect(() => new StudyWorld(path)).toThrow(/Unsupported/);
  expect(db.prepare("SELECT * FROM m1_state").get()).toEqual(before);
});

it("replays committed facts after restart, excluding duplicate receipts and rejected commands", () => {
  const path = disk();
  const world = new StudyWorld(path);
  world.install([item(13)]);
  const go = driver(world);
  go("take", "book");
  go("put", "book", "drawer");
  go("open", "drawer");
  go("put", "book", "drawer");
  go("close", "drawer");
  go("move", "hall");
  const state = world.snapshot();
  world.close();
  const restored = open(path);
  expect(restored.replay()).toEqual(state);
  expect(restored.events()).toHaveLength(6);
  expect(
    restored.submit({ actor: "yun", actionId: "1", expected: 1, tool: "take", target: "book" }),
  ).toEqual({ ok: true, code: "OK", seq: 2 });
  expect(restored.replay()).toEqual(state);
});
