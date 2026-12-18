import { PenguinServerLLMClient } from "@prism-shadow/EverMemoryArchive";
import { onTestFinished, vi } from "vitest";
import type { AutonomousTextLimits } from "../src/services/budget-ledger.js";

// Fixture only: deterministic, one scripted completion, no upstream provider.
export function bindBudgetFixture(run: object, models = ["gemini-3.8-flash"]) {
  const autonomousTextLimits: AutonomousTextLimits[] = models.map(modelId => ({
    provider: "penguin-go", modelId, maxAttempts: 1, maxInputTokens: 4096, maxOutputTokens: 512,
  }));
  Object.assign(run, { autonomousTextLimits });
}

export function mockBoundedPenguin(...models: string[]) {
  const run = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession");
  bindBudgetFixture(run, models);
  onTestFinished(() => { run.mockRestore(); });
}

/** Adapt ONLY synthetic, in-memory test responders to the single-use protocol. */
export function scriptedLifeText(host: import("../src/shared.js").WorkbenchHost): NonNullable<import("../src/shared.js").UseEmaRuntimeOptions["boundedText"]> {
  return { enabled: true, endpoint: {
    protocol: "ema.bounded-text/v1", provider: "penguin-go", modelId: "gemini-3.8-flash",
    maxAttempts: 1, maxInputTokens: 8000, maxOutputTokens: 1024,
    authorize: () => true, countTotalInputTokens: () => 8000,
    submitOnce: async r => {
      const { sessionId } = await host.createSession!({ agentId: `ema_formal_${r.personaId.replace(/-/g, "_")}` });
      await host.run!(sessionId, [{ text: r.prompt }]);
      const result = await host.sessionResult!(sessionId);
      if (result.status !== "completed") throw new Error("fixture not completed");
      return { requestId: r.requestId, provider: r.provider, modelId: r.modelId,
        attempts: 1, inputTokens: r.inputTokens, outputTokens: 1024, text: result.text };
    },
  } };
}
