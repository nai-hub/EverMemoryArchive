import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EmaBudgetLedger } from "../src/budget/index.js";

const request = {
  attemptKey: "decision:1", provider: "penguin-go", model: "gemini-3.8-flash", world: "web",
  maxCostMicros: 5000, summary: "decision", policy: { leisureDailyCapUsd: 0.005 },
};

describe("autonomous text spend reservations", () => {
  it("counts the hold once, settles only once on the original day and respects both caps", () => {
    let now = Date.UTC(2026, 11, 10, 2);
    const ledger = new EmaBudgetLedger(":memory:", { now: () => now });
    try {
      const { reservationId } = ledger.reserveAutonomousText(request);
      expect(reservationId).toBeTruthy();
      expect(ledger.reserveAutonomousText({ ...request, attemptKey: "2" }).allow).toBe(false);
      const bill = { costMicros: 1300, promptTokens: 500, responseTokens: 100 };
      expect(ledger.settleAutonomousText(reservationId!, { ...bill, costMicros: 0 })).toBe(false);
      now += 86_400_000;
      expect(ledger.settleAutonomousText(reservationId!, bill)).toBe(true);
      expect(ledger.settleAutonomousText(reservationId!, { ...bill, costMicros: 1 })).toBe(false);
      expect(ledger.reserveAutonomousText(request)).toMatchObject({ allow: false, reason: "attempt_already_reserved" });
      expect(ledger.listRecentEntries()).toMatchObject([{ costUsd: 0.0013, promptTokens: 500, responseTokens: 100 }]);
      expect(ledger.getSummary().leisure).toMatchObject({ todayUsd: 0, monthUsd: 0.0013 });
      expect(ledger.reserveAutonomousText({ ...request, attemptKey: "2", policy: { leisureMonthlyCapUsd: 0.0062 } }))
        .toMatchObject({ allow: false, reason: expect.stringContaining("monthly_cap") });
      expect(ledger.reserveAutonomousText({ ...request, attemptKey: "2" }).allow).toBe(true);
    } finally { ledger.close(); }
  });

  it("serializes two processes racing for the last allowance; survives exit without settlement", async () => {
    const root = mkdtempSync(join(tmpdir(), "ema-budget-race-"));
    const file = join(root, "budget.sqlite");
    new EmaBudgetLedger(file).close();
    // Same source as Vitest, without a dist build. Each process opens its own connection.
    const code = `
      import { registerHooks } from 'node:module';
      registerHooks({ resolve(specifier, context, next) {
        return next(specifier.startsWith('.') && specifier.endsWith('.js')
          ? specifier.slice(0, -3) + '.ts' : specifier, context);
      }});
      const { EmaBudgetLedger } = await import(${JSON.stringify(new URL("../src/budget/index.ts", import.meta.url).href)});
      const ledger = new EmaBudgetLedger(process.argv[1]);
      process.once('message', req => {
        process.send(ledger.reserveAutonomousText(req).allow);
        process.disconnect();
      });
      process.send('ready');`;
    const children = [0, 1].map(() => spawn(process.execPath, ["--experimental-transform-types", "--input-type=module", "-e", code, file], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    }));
    try {
      const exited = children.map(child => once(child, "exit"));
      await Promise.all(children.map(child => once(child, "message")));
      const results = children.map(child => once(child, "message"));
      children.forEach((child, i) => child.send({ ...request, attemptKey: `race:${i}` }));
      expect((await Promise.all(results)).map(([allow]) => allow).sort()).toEqual([false, true]);
      expect(await Promise.all(exited)).toEqual([[0, null], [0, null]]);
      const reopened = new EmaBudgetLedger(file);
      try {
        expect(reopened.listRecentEntries()).toMatchObject([{ track: "leisure", costUsd: 0.005 }]);
        expect(reopened.reserveAutonomousText(request).allow).toBe(false);
      } finally { reopened.close(); }
    } finally {
      for (const child of children) if (child.connected) child.disconnect();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
