import { expect, it, afterEach } from "vitest";
import { StudyWorld, type StudyActor, perceive } from "../src/m1/index.js";
import { mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});
function temporary() {
  const d = mkdtempSync(join(tmpdir(), "m4-"));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
}
function fixture(path = ":memory:") {
  const w = new StudyWorld(path);
  cleanup.push(() => w.close());
  const act = (actor: StudyActor, tool: string, target = "music", to?: string) =>
    w.submit({
      actor,
      tool,
      target,
      to,
      actionId: [actor, tool, w.snapshot().seq, target, to].join("/"),
      expected: w.snapshot().seq,
    });
  const respond = (actor: StudyActor, tool: string, version = 1) =>
    act(actor, tool, w.social().invite!.id, String(version));
  return { w, act, respond };
}
it("W11 restores an invitation and branches without silent consent", () => {
  const d = temporary();
  const src = join(d, "pending");
  const first = new StudyWorld(src);
  first.submit({ actor: "lu", tool: "invite", target: "music", actionId: "last", expected: 0 });
  first.close();
  for (const option of ["say", "accept", "decline", "expire"]) {
    const path = join(d, option);
    copyFileSync(src, path);
    const { w, respond } = fixture(path);
    expect(w.social().invite?.status).toBe("pending");
    expect(respond("lu", "accept").ok).toBe(false);
    if (option === "expire") w.advanceTo(60, "late");
    const receipt = respond("yun", option === "expire" ? "accept" : option);
    if (option === "accept") {
      expect(receipt.ok).toBe(true);
      expect(respond("yun", "accept").ok).toBe(false);
      w.advanceTo(15, "song");
      const { yun, lu } = w.social().encounters;
      expect(yun).toEqual([{ peer: "lu", eventSeq: w.snapshot().seq, minutes: 15 }]);
      expect(lu).toEqual([{ peer: "yun", eventSeq: yun[0].eventSeq, minutes: 15 }]);
    } else {
      expect(w.social().music).toBeNull();
      expect(w.social().encounters.lu).toHaveLength(0);
      expect(w.social().invite?.status).toBe(
        option === "say" ? "pending" : option === "expire" ? "expired" : "declined",
      );
    }
    expect(w.replayAll().life).toEqual(w.life());
  }
});
it("requires new consent after a counteroffer and records early departure", () => {
  const { w, act, respond } = fixture();
  act("lu", "invite");
  respond("yun", "reschedule");
  expect(respond("lu", "accept", 2).code).toBe("BLOCKED");
  w.advanceTo(30, "time");
  expect(respond("yun", "accept", 1).code).toBe("STALE");
  expect(respond("lu", "accept", 2).ok).toBe(true);
  w.advanceTo(34, "listen");
  expect(act("lu", "move", "hall").ok).toBe(true);
  expect(w.social().encounters.yun[0].minutes).toBe(4);
  expect(w.social().music).toBeNull();
  expect(w.replayAll()).toEqual({ state: w.snapshot(), life: w.life() });
});
it("noise interrupts reading without bypassing another blocker", () => {
  const { w, act } = fixture();
  act("yun", "take", "book");
  act("yun", "start", "read");
  w.advanceTo(10, "before");
  act("lu", "play");
  w.advanceTo(18, "loud");
  expect(w.life().actors.yun.activity).toMatchObject({ progress: 10, reason: "noise" });
  w.power(false, "off");
  act("lu", "lower");
  expect(w.life().actors.yun.activity?.reason).toBe("power");
  w.power(true, "on");
  w.advanceTo(37, "almost");
  expect(w.life().actors.yun.activity?.progress).toBe(29);
  w.advanceTo(38, "end");
  expect(w.life().actors.yun.chapters).toBe(1);
});
it("W12 admits only sourced finite proposals and restores once over three days", () => {
  const { w, act } = fixture();
  const valid = { kind: "disable", target: "music", source: "maintenance", duration: 30 };
  expect(w.propose({ kind: "none" }, "nothing", 0).ok).toBe(true);
  expect(w.propose({ kind: "create", target: "shell" }, "add", 0).ok).toBe(false);
  expect(w.propose({ ...valid, force: "read" }, "force", 0).ok).toBe(false);
  expect(w.events()).toHaveLength(0);
  act("lu", "move", "hall");
  const start = w.propose(valid, "maint", 1);
  expect(start.ok).toBe(true);
  expect(w.social().log[0].seenBy).toEqual(["yun"]);
  expect(perceive(w, "lu").facts.join("")).not.toContain("八音盒");
  expect(act("yun", "play").ok).toBe(false);
  w.advanceTo(15, "wait");
  expect(w.propose(valid, "maint", 1)).toEqual(start);
  expect(w.social().disabledUntil).toBe(30);
  w.advanceTo(30, "due");
  expect(act("yun", "play").ok).toBe(true);
  expect(w.propose(valid, "double", w.snapshot().seq).ok).toBe(false);
  w.advanceTo(4320, "three-days");
  expect(w.social().log.filter((row) => row.text.includes("恢复可用"))).toHaveLength(1);
  expect(w.replayAll().life).toEqual(w.life());
});
