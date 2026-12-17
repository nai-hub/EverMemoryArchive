import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { perceive, StudyWorld, type StudyActor } from "../src/m1/index.js";

const a = { id: "p_a", name: "甲" };
const b = { id: "p_b", name: "乙" };
const c = { id: "p_c", name: "丙" };
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

function file() {
  const dir = mkdtempSync(join(tmpdir(), "ema-m6-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "study.sqlite");
}
function open(path: string, roster?: (typeof a)[]) {
  const world = new StudyWorld(path, roster);
  cleanup.push(() => world.close());
  const act = (member: typeof a, tool: string, target = "music", to?: string) => {
    const expected = world.snapshot().seq;
    return world.submit({
      actor: member.id as StudyActor,
      expected,
      actionId: [member.id, tool, target, to, expected].join("/"),
      tool,
      target,
      to,
    });
  };
  return { world, act };
}

it("replays a one-person origin, growth and rename while retaining inventory and a running task", () => {
  const path = file();
  const first = open(path, [a]);
  expect(Object.keys(first.world.life().actors)).toEqual([a.id]);
  expect(first.act(a, "invite").ok).toBe(false);
  expect(first.act(a, "take", "book").ok).toBe(true);
  expect(first.act(a, "start", "read").ok).toBe(true);
  first.world.advanceTo(7, "tick");
  const prior = first.world.life().actors[a.id];
  const renamed = { ...a, name: "新甲" };
  const { world, act } = open(path, [b, renamed]);
  expect(world.life().actors[a.id]).toEqual(prior);
  expect(world.observe(a.id as StudyActor).entities.find((e) => e.id === a.id)?.name).toBe("新甲");
  expect(perceive(world, b.id as StudyActor).visible.map((e) => e.id)).not.toContain("book");
  expect(first.world.finish(a.id as StudyActor, prior.activity!.id, 1, 30, "read-end").ok).toBe(
    true,
  );
  expect(world.life().actors[a.id].chapters).toBe(1);
  expect(act(b, "invite", "music", a.id).ok).toBe(true);
  const seq = world.snapshot().seq;
  const next = open(path, [renamed, b]).world;
  expect(next.snapshot().seq).toBe(seq);
  expect(open(path).world.replayAll()).toEqual({ state: world.snapshot(), life: world.life() });
  expect(open(":memory:", [a, b]).world.life().actors[a.id].chapters).toBe(0);
});

it("keeps consent, activity locks, departure and encounters scoped to the pair after a counteroffer", () => {
  const path = file();
  const initial = open(path, [a, b, c]);
  expect(initial.act(c, "invite").ok).toBe(false);
  expect(initial.act(c, "invite", "music", c.id).ok).toBe(false);
  expect(initial.act(c, "invite", "music", b.id).ok).toBe(true);
  const id = initial.world.social().invite!.id;
  expect(initial.act(a, "accept", id, "1").code).toBe("BLOCKED");
  expect(initial.act(b, "reschedule", id, "1").ok).toBe(true);
  const { world, act } = open(path);
  expect(world.social().invite).toMatchObject({ from: b.id, to: c.id, version: 2 });
  world.advanceTo(30, "wait");
  expect(act(a, "start", "eat").ok).toBe(true);
  expect(act(c, "accept", id, "2").ok).toBe(true);
  expect(act(b, "start", "tea").code).toBe("BUSY");
  expect(act(a, "cancel", "activity").ok).toBe(true);
  expect(act(a, "start", "tea").ok).toBe(true);
  world.advanceTo(35, "tea");
  expect(world.life().brewed).toBe(1);
  expect(act(a, "move", "hall").ok).toBe(true);
  expect(world.social().music?.joint).toBe(true);
  expect(act(b, "move", "hall").ok).toBe(true);
  expect(world.social().music).toBeNull();
  const { encounters, log } = world.social();
  expect(encounters[a.id]).toEqual([]);
  expect(encounters[b.id]).toMatchObject([{ peer: c.id, minutes: 5 }]);
  expect(encounters[c.id]).toMatchObject([{ peer: b.id, minutes: 5 }]);
  expect(log.at(-1)!.seenBy).not.toContain(a.id);
  expect(log.at(-1)!.text).toContain("乙离开");
  expect(world.replayAll()).toEqual({ state: world.snapshot(), life: world.life() });
});

it("rejects unknown observers and rolls back roster changes that collide with fixtures", () => {
  const path = file();
  const { world, act } = open(path, [a]);
  for (const id of ["constructor", "__proto__", "host", "book", "desk", "toString"]) {
    expect(() => new StudyWorld(path, [b, { id, name: "冲突" }])).toThrow();
    expect(() => world.observe(id as StudyActor)).toThrow();
    expect(act({ id, name: "未知" }, "take", "book").code).toBe("INVALID");
  }
  expect(() => new StudyWorld(path, [a, a])).toThrow();
  expect(() => new StudyWorld(path, [])).toThrow();
  expect(world.events()).toEqual([]);
  expect(Object.keys(world.life().actors)).toEqual([a.id]);
  expect(world.replayAll()).toEqual({ state: world.snapshot(), life: world.life() });
});
