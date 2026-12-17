import { describe, expect, it } from "vitest";
import { EmaBetaWorldKernelStore } from "../src/kernel/world-kernel.js";

describe("S5 shared actor and world budget", () => {
  it("does not reuse a natural key across actors or task types, or charge fractional attempts", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const request = { naturalKey: "one", personaId: "reader", taskType: "daily_journal" as const, delta: {textAttempts: 1} };
      expect(store.tryConsumeTaskBudget(request).allowed).toBe(true);
      for (const change of [{ personaId: "neighbor" }, {taskType: "autonomous_life" as const}]) {
        expect(store.tryConsumeTaskBudget({...request, ...change}).reasonCode).toBe("TASK_BUDGET_SCOPE_MISMATCH");
      }
      expect(store.tryConsumeTaskBudget({...request, delta: {textAttempts: 0.1}}).allowed).toBe(false);
      expect(store.tryConsumeTaskBudget({...request, activeActorsCount: NaN}).allowed).toBe(false);
      expect(store.getTaskBudgetLedger("one")?.textAttempts).toBe(1);
    } finally { store.close(); }
  });
  it("does not grant journals an extra attempt or retry when other tasks filled the day", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const base = { personaId: "reader", dayDate: "2026-12-15", delta: { textAttempts: 1 } };
      for (let i = 0; i < 6; i++) {
        expect(store.tryConsumeTaskBudget({ ...base, naturalKey: `read:${i}`, taskType: "autonomous_life" }).allowed).toBe(true);
      }
      for (const naturalKey of ["journal", "journal", "new-key"]) {
        expect(store.tryConsumeTaskBudget({ ...base, naturalKey, taskType: "daily_journal" })).toMatchObject({
          allowed: false, reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts", actorDaily: { textAttempts: 6 },
        });
        expect(store.getTaskBudgetLedger(naturalKey)?.textAttempts ?? 0).toBe(0);
      }
      expect(store.tryConsumeTaskBudget({ ...base, dayDate: "2026-12-16", naturalKey: "next", taskType: "daily_journal" }))
        .toMatchObject({ allowed: true, actorDaily: { textAttempts: 1 }, worldDaily: { textAttempts: 1 } });
    } finally { store.close(); }
  });
  it("applies the same 20-attempt world limit to five actors, including journals", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const actors = ["alpha", "beta", "gamma", "delta", "epsilon"];
      for (const actor of actors) store.ensurePresence(actor);
      for (const personaId of actors) for (let i = 0; i < 4; i++) {
        expect(store.tryConsumeTaskBudget({ naturalKey: `${personaId}:${i}`, personaId,
          taskType: i === 0 ? "daily_journal" : "autonomous_life", delta: { textAttempts: 1 } }).allowed).toBe(true);
      }
      for (const personaId of actors) for (const taskType of ["daily_journal", "autonomous_life"] as const) {
        expect(store.tryConsumeTaskBudget({ naturalKey: `${personaId}:${taskType}`, personaId, taskType,
          delta: { textAttempts: 1 } })).toMatchObject({ allowed: false, reasonCode: "WORLD_DAILY_BUDGET_EXCEEDED:textAttempts",
          actorDaily: { textAttempts: 4 }, worldDaily: { textAttempts: 20 } });
      }
    } finally { store.close(); }
  });
});
