import { afterEach, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StudyWorld } from "../src/m1/index.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});
const take = { actor: "lu", tool: "take", target: "book", actionId: "prior", expected: 0 } as const;
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "m5-upgrade-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "study.sqlite");
  const w = new StudyWorld(path);
  const receipt = w.submit(take);
  const state = w.snapshot();
  w.drain("view", () => {});
  w.close();
  const db = new DatabaseSync(path);
  cleanup.push(() => db.close());
  return { db, path, receipt, state };
}

it.each([1, 2])(
  "rolls back failed v%i upgrade, then preserves owner, receipts and cursor across retries",
  (version) => {
    const { db, path, state, receipt } = fixture();
    const entities = structuredClone(state.entities);
    if (version === 1) delete entities.find((e) => e.kind === "device")!.on;
    db.exec("ALTER TABLE m1_state DROP COLUMN life");
    db.prepare("UPDATE m1_state SET version=?,entities=?").run(version, JSON.stringify(entities));
    db.exec(
      "CREATE TRIGGER fault BEFORE UPDATE ON m1_state BEGIN SELECT RAISE(ABORT,'upgrade fault'); END",
    );
    const prior = db.prepare("SELECT * FROM m1_state").get();
    expect(() => new StudyWorld(path)).toThrow(/upgrade fault/);
    expect(db.prepare("SELECT * FROM m1_state").get()).toEqual(prior);
    db.exec("DROP TRIGGER fault");
    for (let i = 0; i < 2; i++) {
      const w = new StudyWorld(path);
      try {
        expect(w.submit(take)).toEqual(receipt);
        expect(w.snapshot()).toEqual(state);
        expect(w.life().social.log).toEqual([]);
        w.drain("view", () => {
          throw Error("duplicate projection");
        });
        expect(w.replayAll()).toEqual({ state, life: w.life() });
      } finally {
        w.close();
      }
    }
  },
);

it("loads a pre-social v3 bookmark and finishes only its remaining minutes", () => {
  const { path, db } = fixture();
  const w = new StudyWorld(path);
  expect(
    w.submit({ ...take, actionId: "read", expected: 1, tool: "start", target: "read" }).ok,
  ).toBe(true);
  w.advanceTo(10, "pause-point");
  w.close();
  db.exec(
    "UPDATE m1_state SET life=json_remove(life,'$.social'); UPDATE m1_events SET fact=json_remove(fact,'$.life.social')",
  );
  const restored = new StudyWorld(path);
  try {
    expect(restored.replayAll()).toEqual({ state: restored.snapshot(), life: restored.life() });
    restored.advanceTo(29, "almost");
    expect(restored.life().actors.lu.activity?.progress).toBe(29);
    restored.advanceTo(30, "finish");
    expect(restored.life().actors.lu.chapters).toBe(1);
    expect(restored.replayAll().life).toEqual(restored.life());
  } finally {
    restored.close();
  }
});

it.each([
  ["UPDATE m1_state SET version=99", /Unsupported/],
  ["DELETE FROM m1_state WHERE id=1", /Missing study checkpoint/],
  ["UPDATE m1_state SET seq=0", /checkpoint mismatch/],
  ["UPDATE m1_state SET life=json_set(life,'$.social.disabledUntil',-1)", /deadline/],
] as const)("refuses damaged or future saves byte-for-byte intact (%s)", (sql, reason) => {
  const { path, db } = fixture();
  db.exec(sql);
  const before = readFileSync(path);
  expect(() => new StudyWorld(path)).toThrow(reason);
  expect(readFileSync(path).equals(before)).toBe(true);
});
