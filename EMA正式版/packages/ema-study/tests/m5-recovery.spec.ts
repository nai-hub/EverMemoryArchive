import { it, expect } from "vitest";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { session } from "../src/chat.js";
it("bounds every recovery pass and never reissues uncertain attempts after restarts", async () => {
  const root = mkdtempSync(join(tmpdir(), "ema-recovery-"));
  let attempts = 0;
  const brain = {
    name: "mock",
    count: () => 10,
    generate: async () => {
      attempts++;
      throw Error("no replay");
    },
  };
  const read = () => session(root, "demo", "yun", undefined, false, brain);
  try {
    await read();
    const path = join(root, readdirSync(root)[0], "chat.sqlite");
    const db = new DatabaseSync(path);
    try {
      db.exec("BEGIN");
      for (let i = 0; i < 137; i++)
        db.prepare("INSERT INTO decisions VALUES(?,?,?,?)").run(
          "test" + i,
          "pending-test",
          "pending",
          0,
        );
      db.prepare("INSERT INTO decisions VALUES(?,?,?,?)").run(
        "fresh",
        "live",
        "pending",
        Date.now(),
      );
      db.exec("COMMIT");
      for (let i = 1; i <= 12; i++) {
        expect((await read()).seq).toBe(0);
        expect(
          db.prepare("SELECT count(*) n FROM decisions WHERE status='needs-attention'").get()?.n,
        ).toBe(Math.min(i * 16, 137));
      }
      await expect(
        session(
          root,
          "demo",
          "yun",
          { id: "test1", expected: 0, ai: true, text: "拿书" },
          false,
          brain,
        ),
      ).rejects.toThrow();
      expect(attempts).toBe(0);
      expect(db.prepare("SELECT status FROM decisions WHERE id='fresh'").get()?.status).toBe(
        "pending",
      );
      db.exec("PRAGMA user_version=99");
      await expect(read()).rejects.toThrow("Unsupported chat schema");
    } finally {
      db.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("redelivers a lost response once across two consumers without repeating a tool or a private turn", async () => {
  const root = mkdtempSync(join(tmpdir(), "ema-ack-"));
  try {
    const a = { expected: 0, id: "tea", text: "泡茶" };
    const first = await session(root, "demo", "yun", a);
    expect(first.life.cups).toBe(0);
    await session(root, "demo", "group", { expected: 1, id: "tick", advance: 5, minute: 0 }, true);
    const pair = await Promise.all([
      session(root, "demo", "yun", a),
      session(root, "demo", "yun", a),
    ]);
    expect(pair[0]).toEqual(pair[1]);
    expect(pair[0].messages).toHaveLength(2);
    expect(pair[0].life).toMatchObject({ cups: 1, brewed: 1, teaLeaves: 0 });
    expect((await session(root, "demo", "lu")).messages).toHaveLength(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
