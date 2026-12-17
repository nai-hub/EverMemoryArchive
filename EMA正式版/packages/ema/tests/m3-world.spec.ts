import { afterEach, expect, it } from "vitest";
import { perceive, StudyWorld, type StudyActor, type StudyEntity } from "../src/m1/index.js";

const opened: StudyWorld[] = [];
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

function fixture(items: StudyEntity[]) {
  const world = new StudyWorld(":memory:");
  opened.push(world);
  if (items.length) world.install(items);
  let command = 0;
  return {
    world,
    act: (actor: StudyActor, tool: string, target: string, to?: string) =>
      world.submit({
        actor,
        tool,
        target,
        to,
        actionId: "m3/" + ++command,
        expected: world.observe(actor).seq,
      }),
  };
}

it("W09 denies concealed descendants and never includes their names, IDs or location in character input", () => {
  const { world, act } = fixture([
    { id: "fridge", name: "冰箱", kind: "container", open: true, parentId: "study", revision: 1 },
    { id: "opaque", name: "保鲜盒", kind: "container", open: true, parentId: "desk", revision: 1 },
    { id: "fruit", name: "青梅", kind: "item", parentId: "desk", revision: 1 },
  ]);
  expect(act("yun", "take", "fruit").ok).toBe(true);
  expect(act("yun", "put", "fruit", "opaque").ok).toBe(true);
  expect(act("yun", "take", "opaque").ok).toBe(true);
  expect(act("yun", "put", "opaque", "fridge").ok).toBe(true);
  expect(act("yun", "close", "fridge").ok).toBe(true);
  const hidden = (outer: boolean) => {
    const before = world.snapshot();
    const count = world.events().length;
    for (const actor of ["yun", "lu"] as const) {
      const view = JSON.stringify(perceive(world, actor));
      expect(view).not.toMatch(/fruit|青梅|是空的/);
      if (outer) expect(view).not.toMatch(/opaque|保鲜盒/);
      const rejection = act(actor, "take", "fruit");
      expect(rejection.code).toBe("NOT_AVAILABLE");
      expect(rejection).toEqual(act(actor, "take", "missing"));
    }
    expect(world.snapshot()).toEqual(before);
    expect(world.events()).toHaveLength(count);
  };
  hidden(true);
  expect(act("lu", "open", "opaque").code).toBe("NOT_AVAILABLE");
  expect(act("lu", "open", "fridge").ok).toBe(true);
  expect(act("yun", "close", "opaque").ok).toBe(true);
  hidden(false);
  expect(act("lu", "open", "opaque").ok).toBe(true);
  for (const actor of ["yun", "lu"] as const) {
    expect(perceive(world, actor).facts).toContain("青梅在保鲜盒。");
    expect(act(actor, "take", "fruit").ok).toBe(true);
    expect(perceive(world, actor).facts).toContain("青梅在我手里。");
    expect(act(actor, "put", "fruit", "opaque").ok).toBe(true);
  }
  expect(world.replay()).toEqual(world.snapshot());
});

it("W10 separates missing visual evidence, a report, and a directly inspected empty drawer", () => {
  const { world, act } = fixture([
    { id: "chime", name: "风铃", kind: "item", parentId: "desk", revision: 1 },
  ]);
  expect(perceive(world, "yun").facts).toContain("风铃在书桌。");
  expect(act("yun", "move", "hall").ok).toBe(true);
  expect(act("lu", "take", "chime").ok).toBe(true);
  expect(JSON.stringify(perceive(world, "yun"))).not.toMatch(/小鹿|chime|风铃|抽屉/);
  expect(act("yun", "move", "study").ok).toBe(true);
  const unseen = perceive(world, "yun");
  expect(JSON.stringify(unseen)).not.toMatch(/chime|风铃|是空的/);
  expect(unseen.facts).toContain("抽屉已关闭。");
  expect(perceive(world, "lu").facts).toContain("风铃在我手里。");
  // The world only accepts physical commands. A reported location cannot move the item.
  expect(act("yun", "report", "chime", "drawer").ok).toBe(false);
  expect(perceive(world, "yun")).toEqual(unseen);
  expect(act("yun", "open", "drawer").ok).toBe(true);
  const inspected = perceive(world, "yun");
  expect(inspected.facts).toContain("抽屉已打开，里面是空的。");
  expect(inspected.seq).toBeGreaterThan(unseen.seq);
  expect(JSON.stringify(inspected)).not.toMatch(/chime|风铃/);
  expect(world.snapshot().entities.find((e) => e.id === "chime")?.parentId).toBe("lu");
});

it("does not disclose a doorway's remote parent or accept an invented observer", () => {
  const { world, act } = fixture([]);
  for (const [tool, target, to] of [
    ["move", "hall"],
    ["unlock", "door", "key"],
    ["open", "door"],
    ["move", "cafe"],
  ]) {
    expect(act("yun", tool, target, to).ok).toBe(true);
  }
  const view = perceive(world, "yun");
  expect(view.visible.find((e) => e.id === "door")?.parentId).toBeNull();
  expect(JSON.stringify(view)).not.toMatch(/hall|门厅|小鹿|书房/);
  expect(() => perceive(world, "guest" as StudyActor)).toThrow();
});
