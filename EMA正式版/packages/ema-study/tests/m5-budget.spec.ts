import { afterEach, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { Brain } from "../src/agent.js";
import { session, type Room } from "../src/chat.js";

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const root of dirs.splice(0)) rmSync(root, { recursive: true, force: true });
});

const answer = (action = "none", recall = "") =>
  JSON.stringify({ reply: "你好", intent: "看看", action, recall });

function fixture() {
  // Keep the same Shanghai day even when CI straddles midnight.
  vi.setSystemTime(new Date("2026-12-17T04:00:00Z"));
  const root = mkdtempSync(join(tmpdir(), "m5-budget-"));
  dirs.push(root);
  const dir = join(root, createHash("sha256").update("fixture").digest("hex"));
  const generate = vi.fn<Brain["generate"]>(async () => answer());
  const brain = { name: "fixture", count: () => 200, generate };
  const send = (id: string, room: Room = "yun") =>
    session(root, "fixture", room, { id, expected: 0, text: "你好", ai: true }, false, brain);
  function rows(sql: string, file = "execution.sqlite") {
    const db = new DatabaseSync(join(dir, file), { readOnly: true });
    try {
      return db.prepare(sql).all();
    } finally {
      db.close();
    }
  }
  return { root, send, generate, rows, brain };
}

it("times out a non-cooperative generation, quarantines it and ignores late tools", async () => {
  vi.useFakeTimers();
  const { root, send, generate, rows } = fixture();
  let finish!: (value: string) => void;
  generate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = send("blocked");
  const signal = generate.mock.calls[0][1];
  await expect(send("blocked")).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(24_999);
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect((await pending).seq).toBe(0);
  expect(signal.aborted).toBe(true);
  expect(rows("SELECT status FROM execution_guard")).toEqual([{ status: "delivery_unknown" }]);
  expect(rows("SELECT status FROM decisions", "chat.sqlite")).toEqual([
    { status: "needs-attention" },
  ]);
  await vi.advanceTimersByTimeAsync(120_000);
  finish(answer("拿书"));
  await vi.advanceTimersByTimeAsync(0);
  expect((await session(root, "fixture", "yun")).seq).toBe(0);
  expect(rows("SELECT * FROM wishes", "chat.sqlite")).toEqual([]);
  await send("blocked");
  expect(generate).toHaveBeenCalledTimes(1);
  await send("next");
  expect(generate).toHaveBeenCalledTimes(2);
});

it("rejects a result when the event loop delays the timeout callback", async () => {
  const { send, generate } = fixture();
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  generate.mockImplementationOnce(async () => {
    now.mockReturnValue(25_001);
    return answer("拿书");
  });
  expect((await send("late")).seq).toBe(0);
  expect(generate).toHaveBeenCalledTimes(1);
});

it("fences tools at Shanghai midnight and only resets the daily allowance", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { send, generate, rows } = fixture();
  vi.setSystemTime(new Date("2026-12-17T15:59:59Z"));
  for (let i = 0; i < 5; i++) await send("before" + i);
  generate.mockImplementationOnce(async () => {
    vi.setSystemTime(new Date("2026-12-17T16:00:00Z"));
    return answer("拿书");
  });
  expect((await send("midnight")).seq).toBe(0);
  await send("midnight");
  expect(generate).toHaveBeenCalledTimes(6);
  for (let i = 0; i < 7; i++) await send("after" + i);
  expect(generate).toHaveBeenCalledTimes(12);
  expect(
    rows(
      "SELECT day_date, text_attempts FROM daily_budget_totals WHERE scope_key='world' ORDER BY day_date",
    ),
  ).toEqual([
    { day_date: "2026-12-17", text_attempts: 6 },
    { day_date: "2026-12-18", text_attempts: 6 },
  ]);
});

it("counts failures and recall, caps each wake at two and both actors at twelve", async () => {
  const { send, generate, rows, brain } = fixture();
  brain.count = () => 3073;
  await send("invalid-input");
  expect(generate).not.toHaveBeenCalled();
  brain.count = () => 3072;
  generate.mockRejectedValueOnce(Error("fixture failure")).mockResolvedValueOnce("invalid JSON");
  for (const id of ["failed", "malformed"]) {
    await send(id);
    await send(id);
  }
  expect(generate).toHaveBeenCalledTimes(2);
  generate.mockResolvedValue(answer("none", "往事"));
  await send("recall");
  expect(generate).toHaveBeenCalledTimes(4);
  for (const actor of ["yun", "lu"] as const)
    for (let n = 0; n < 5; n++) await send(actor + n, actor);
  expect(generate).toHaveBeenCalledTimes(12);
  expect(
    rows(
      "SELECT scope_key,text_attempts,embedding_attempts FROM daily_budget_totals ORDER BY scope_key",
    ),
  ).toEqual([
    { scope_key: "actor:lu", text_attempts: 6, embedding_attempts: 0 },
    { scope_key: "actor:yun", text_attempts: 6, embedding_attempts: 0 },
    { scope_key: "world", text_attempts: 12, embedding_attempts: 0 },
  ]);
  expect(rows("SELECT DISTINCT attempt_number,maximum_attempts FROM execution_guard")).toEqual([
    { attempt_number: 1, maximum_attempts: 1 },
  ]);
});

// Node 24 strips TS types. Resolve the study's relative .js imports to source
// so a stale bundle cannot mask failures in either child process.
const worker = `
  import { registerHooks } from 'node:module';
  import { existsSync, writeFileSync } from 'node:fs';
  import { join } from 'node:path';
  import { setTimeout as wait } from 'node:timers/promises';
  registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('.ts') && specifier.startsWith('./') && specifier.endsWith('.js'))
        specifier = specifier.slice(0, -3) + '.ts';
      return next(specifier, context);
    }
  });
  const { session } = await import('./src/chat.ts');
  Date.now = () => Date.parse('2026-12-17T04:00:00Z');
  const [, root, name, peer] = process.argv;
  let calls = 0;
  const brain = {
    name, count: () => 200,
    async generate() {
      if (++calls === 1) {
        writeFileSync(join(root, name), '');
        while (!existsSync(join(root, peer))) await wait(10);
      }
      return ${JSON.stringify(answer())};
    }
  };
  const group = name === 'right';
  for (let i = 0; i < 7; i++) {
    await session(root, 'fixture', group ? 'group' : 'yun', {
      id: name + i, expected: 0, text: group ? '@小云 你好' : '你好', ai: true
    }, false, brain);
  }
  console.log(calls);
`;

it("shares the same six attempts across overlapping processes and a reopened session", async () => {
  const { root, send, rows, generate } = fixture();
  await session(root, "fixture", "yun");
  const run = (name: string, peer: string) =>
    promisify(execFile)(process.execPath, ["--input-type=module", "-e", worker, root, name, peer], {
      cwd: new URL("../", import.meta.url),
      timeout: 10_000,
    });
  const results = await Promise.allSettled([run("left", "right"), run("right", "left")]);
  const calls = results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return Number(result.value.stdout);
  });
  expect(Math.min(...calls)).toBeGreaterThan(0);
  expect(calls[0] + calls[1]).toBe(6);
  await send("reopened");
  expect(generate).not.toHaveBeenCalled();
  expect(rows("SELECT text_attempts FROM daily_budget_totals WHERE scope_key='actor:yun'")).toEqual(
    [{ text_attempts: 6 }],
  );
  expect(rows("SELECT COUNT(*) n FROM execution_guard WHERE status='completed'")).toEqual([
    { n: 6 },
  ]);
}, 15_000);
