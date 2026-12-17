import { registerHooks } from "node:module";
import { join } from "node:path";

// Load this checkout (including unpublished S5 modules) without starting the plugin.
const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL?.includes("/packages/ema/src/") && id.startsWith(".") && id.endsWith(".js"))
      return next(id.slice(0, -3) + ".ts", ctx);
    return next(id, ctx);
  },
});
const { EmaBetaWorldKernelStore } =
  await import("../../EMA正式版/packages/ema/src/kernel/world-kernel.ts").finally(() => hook.deregister());

export const MAX_STEPS = 6,
  MAX_INPUT = 3072,
  MAX_OUTPUT = 96;

export function openGate(dir, { outputReservation = MAX_OUTPUT } = {}) {
  const store = new EmaBetaWorldKernelStore(join(dir, "lab.sqlite"));
  return {
    close: () => store.close(),
    async step(personaId, index, generate, apply) {
      if (!Number.isInteger(index) || index < 0 || index >= MAX_STEPS) throw Error("Step limit");
      const actor = store.ensurePresence(personaId);
      const naturalKey = "micro:" + personaId + ":" + index;
      const lease = store.tryAcquireExecution(naturalKey, 1, 120000);
      if (!lease.admitted) throw Error(lease.reasonCode);
      let status = "failed";
      try {
        const budget = store.tryConsumeTaskBudget({
          naturalKey,
          personaId,
          taskType: "autonomous_life",
          delta: {
            textAttempts: 1,
            inputTokens: MAX_INPUT,
            outputTokens: outputReservation,
            contextItems: 1,
          },
        });
        if (!budget.allowed) throw Error(budget.reasonCode);
        const spendDayStartMs = Date.parse(budget.actorDaily.dayDate + "T00:00:00+08:00");
        const fence = {
          naturalKey,
          actor,
          budget,
          tokenId: lease.tokenId,
          attemptNumber: lease.attemptNumber,
          switches: [],
          spendDayStartMs,
          spendDayEndMs: spendDayStartMs + 86400000,
        };
        status = "delivery_unknown";
        const output = await store.withAutonomousTextSubmission(fence, generate);
        const record = store.withAutonomousTextSubmission(fence, () => apply(output));
        status = "completed";
        return record;
      } finally {
        if (!store.settleExecution(lease.tokenId, status)) throw Error("Lost lease");
      }
    },
  };
}
