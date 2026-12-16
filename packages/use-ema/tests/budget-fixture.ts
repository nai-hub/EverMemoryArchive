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
