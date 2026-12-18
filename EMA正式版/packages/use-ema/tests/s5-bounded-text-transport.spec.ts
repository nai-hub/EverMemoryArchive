import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateEmaBudgetConfig } from "@prism-shadow/EverMemoryArchive";
import {
  createBoundedTextHost, type BoundedTextEndpoint, type BoundedTextReceipt, type BoundedTextRequest,
} from "../src/services/bounded-text-transport.js";
import {
  autonomousTextRoute, closeAllBudgetLedgers, getOrCreateBudgetLedgerForPersona,
} from "../src/services/budget-ledger.js";
import { runAutonomousWorldCycle } from "../src/services/autonomous-life.js";
import { createPersona, setPersonaModelConfig } from "../src/services/persona-store.js";
import { closeAllKernelStores, getOrCreateKernelStore } from "../src/routes/kernel-world.js";
import { resolveEmaConfig, setDataRootOverride, setPersonasDirOverride, toAgentId } from "../src/shared.js";

const personaId = "bounded";
const actor = { agentId: toAgentId(personaId) };
const limits = {
  provider: "penguin-go", modelId: "gemini-3.8-flash", maxAttempts: 1, maxInputTokens: 8000, maxOutputTokens: 1024,
} as const;
const input = [{ text: "合成提示" }];
function receipt(r: BoundedTextRequest): BoundedTextReceipt {
  return { requestId: r.requestId, provider: r.provider, modelId: r.modelId, attempts: 1,
    inputTokens: r.inputTokens, outputTokens: 1024, text: "不选" };
}

// Scripted counts and receipt. This is not evidence for any real provider.
function fixture() {
  return {
    ...limits, protocol: "ema.bounded-text/v1" as const,
    authorize: vi.fn<BoundedTextEndpoint["authorize"]>(() => true),
    countTotalInputTokens: vi.fn(() => 8000),
    submitOnce: vi.fn<BoundedTextEndpoint["submitOnce"]>(async r => receipt(r)),
  };
}
function prepare(endpoint: BoundedTextEndpoint) {
  return createBoundedTextHost({ enabled: true, personaId, endpoint })!;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("S5 single-use endpoint capability (synthetic only)", () => {
  it("is inert by default and rejects connection settings or a legacy runner", () => {
    const endpoint = fixture();
    expect(createBoundedTextHost()).toBeUndefined();
    expect(createBoundedTextHost({ personaId, endpoint })).toBeUndefined();
    expect(createBoundedTextHost({ enabled: false, personaId, endpoint })).toBeUndefined();
    for (const invalid of [{ ...endpoint, url: "https://invalid.example" }, { ...endpoint, apiKey: "fixture" },
      { ...endpoint, protocol: "legacy" }, { ...endpoint, countTotalInputTokens: undefined },
      { ...limits, run: endpoint.submitOnce }]) {
      expect(() => prepare(invalid as BoundedTextEndpoint)).toThrow("INVALID_CAPABILITY");
    }
    expect(endpoint.authorize).not.toHaveBeenCalled();
    expect(endpoint.submitOnce).not.toHaveBeenCalled();
  });

  it("advertises nothing for an unknown price, alias, unsafe ceiling or missing consent", () => {
    const endpoint = fixture();
    for (const diff of [{ provider: "other" }, { modelId: "unpriced" }, { modelId: `google/${limits.modelId}` },
      { maxAttempts: 2 }, { maxInputTokens: 8001 }, { maxInputTokens: NaN }, { maxOutputTokens: 1025 },
      { maxOutputTokens: 0 }, { maxOutputTokens: 2.5 }]) {
      expect(() => prepare({ ...endpoint, ...diff } as BoundedTextEndpoint)).toThrow(/BUDGET_/);
    }
    expect(endpoint.authorize).not.toHaveBeenCalled();
    endpoint.authorize.mockReturnValue(false);
    expect(() => prepare(endpoint)).toThrow("NOT_AUTHORIZED");
    expect(endpoint.submitOnce).not.toHaveBeenCalled();
  });

  it("pins the exact function and route, submits immediately and consumes the result once", async () => {
    const endpoint = fixture();
    const host = prepare(endpoint);
    expect(Object.isFrozen(host)).toBe(true);
    expect(Object.isFrozen(host.run)).toBe(true);
    const routes = Object.getOwnPropertyDescriptor(host.run, "autonomousTextLimits")!.value;
    expect(routes).toEqual([limits]);
    expect(Object.isFrozen(routes) && Object.isFrozen(routes[0])).toBe(true);
    expect(autonomousTextRoute(host.run, undefined, undefined, true)).toMatchObject({
      provider: limits.provider, modelId: limits.modelId, maxInputTokens: 8000, maxOutputTokens: 1024,
    });
    expect(() => autonomousTextRoute(host.run, "google", limits.modelId, true)).toThrow(/BUDGET_/);
    await expect(host.createSession({ agentId: "other" })).rejects.toThrow("INVALID_SESSION");
    const { sessionId } = await host.createSession(actor);
    await expect(host.createSession(actor)).rejects.toThrow("INVALID_SESSION");
    await expect(host.run("foreign", input)).rejects.toThrow("INVALID_SESSION");
    expect(endpoint.submitOnce).not.toHaveBeenCalled();
    const submit = endpoint.submitOnce;
    endpoint.submitOnce = vi.fn(); // replacing the source method cannot swap the admitted transport
    const pending = host.run(sessionId, input);
    expect(submit).toHaveBeenCalledOnce();
    const [request] = submit.mock.calls[0]!;
    expect(Object.isFrozen(request)).toBe(true);
    expect(request).toEqual({ ...limits, personaId, maxCostMicros: 9840, requestId: sessionId,
      prompt: input[0]!.text, inputTokens: 8000 });
    await expect(host.run(sessionId, input)).rejects.toThrow("INVALID_SESSION");
    await pending;
    await expect(host.sessionResult(sessionId)).resolves.toEqual({
      status: "completed", error: null, text: "不选", provider: limits.provider, modelId: limits.modelId,
    });
    await expect(host.sessionResult(sessionId)).rejects.toThrow("INVALID_SESSION");
    expect(submit).toHaveBeenCalledOnce();
    expect(endpoint.submitOnce).not.toHaveBeenCalled();
  });

  it("rejects extra parts, bad total counts and revocation before dispatch", async () => {
    const endpoint = fixture();
    for (const inputs of [[], [...input, ...input], [{ text: " " }], [{ text: "a", tools: [] }]]) {
      const host = prepare(endpoint);
      await expect(host.run((await host.createSession(actor)).sessionId, inputs)).rejects.toThrow("INVALID_INPUT");
    }
    for (const count of [8001, -1, 0, NaN, 1.2]) {
      endpoint.countTotalInputTokens.mockReturnValueOnce(count);
      const host = prepare(endpoint);
      await expect(host.run((await host.createSession(actor)).sessionId, input)).rejects.toThrow("INVALID_INPUT");
    }
    const host = prepare(endpoint);
    const { sessionId } = await host.createSession(actor);
    endpoint.authorize.mockReturnValue(false);
    await expect(host.run(sessionId, input)).rejects.toThrow("NOT_AUTHORIZED");
    expect(endpoint.submitOnce).not.toHaveBeenCalled();
  });

  it("rejects inconsistent or augmented receipts without a second submission or a refund", async () => {
    for (const diff of [{ requestId: "stale" }, { attempts: 2 }, { provider: "other" }, { modelId: "fallback" },
      { inputTokens: 7999 }, { outputTokens: 1025 }, { outputTokens: 0 }, { outputTokens: NaN },
      { toolCalls: [] }, { redirected: true }, { finalUsage: { costUsd: 0.0001 } }]) {
      const endpoint = fixture();
      endpoint.submitOnce.mockImplementationOnce(async r => ({ ...receipt(r), ...diff } as BoundedTextReceipt));
      const host = prepare(endpoint);
      const { sessionId } = await host.createSession(actor);
      await expect(host.run(sessionId, input)).rejects.toThrow("INVALID_RECEIPT");
      await expect(host.sessionResult(sessionId)).rejects.toThrow("INVALID_SESSION");
      await expect(host.run(sessionId, input)).rejects.toThrow("INVALID_SESSION");
      expect(endpoint.submitOnce).toHaveBeenCalledOnce();
    }
  });

  it.each(["timeout", "reject", "throw"])("burns %s without leaking details, retries or fallback", async mode => {
    vi.useFakeTimers();
    const endpoint = fixture();
    endpoint.submitOnce.mockImplementationOnce(() => {
      if (mode === "timeout") return new Promise(() => {});
      if (mode === "throw") throw new Error("private detail");
      return Promise.reject(new Error("private detail"));
    });
    const host = prepare(endpoint);
    const { sessionId } = await host.createSession(actor);
    const failed = expect(host.run(sessionId, input)).rejects.toThrow(/^BOUNDED_TEXT_SUBMISSION_FAILED$/);
    await vi.advanceTimersByTimeAsync(90_001);
    await failed;
    if (mode === "timeout") expect(endpoint.submitOnce.mock.calls[0]![1].aborted).toBe(true);
    await expect(host.run(sessionId, input)).rejects.toThrow("INVALID_SESSION");
    expect(endpoint.submitOnce).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("uses the real autonomous task, money and final submission gates with only a synthetic endpoint", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00+08:00"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bounded-"));
  try {
    setDataRootOverride(root);
    const globalCfg = resolveEmaConfig({ dataRoot: root });
    const { personasDir } = globalCfg;
    createPersona({ id: personaId, name: "合成角色", owner: "测试" }, personasDir, globalCfg);
    setPersonaModelConfig(personaId, { lightProvider: limits.provider, lightModelId: limits.modelId }, personasDir);
    updateEmaBudgetConfig(globalCfg.configPath, { leisureDailyCapUsd: 0.01 });
    const store = getOrCreateKernelStore(globalCfg);
    const ledger = getOrCreateBudgetLedgerForPersona(personaId, personasDir)!;
    const endpoint = fixture();
    let submitting = false;
    const fenced = store.withAutonomousTextSubmission.bind(store);
    vi.spyOn(store, "withAutonomousTextSubmission").mockImplementation((fence, send) => fenced(fence, () => {
      submitting = true;
      try { return send(); } finally { submitting = false; }
    }));
    const observations: unknown[] = [];
    endpoint.submitOnce.mockImplementation(async r => {
      observations.push({ submitting, task: store.getTaskBudgetLedger(`auto-cycle:${personaId}:first`),
        reserved: ledger.listRecentEntries() });
      return receipt(r);
    });
    const cycle = (cycleKey: string) => runAutonomousWorldCycle(personaId, {
      globalCfg, cycleKey, runtime: { dataRoot: root, boundedText: { enabled: true, endpoint } },
    });
    await cycle("first");
    expect(observations).toMatchObject([{ submitting: true, task: { textAttempts: 1, inputTokens: 8000, outputTokens: 1024 },
      reserved: [{ track: "leisure", costUsd: 0.00984 }] }]);
    await expect(cycle("second")).rejects.toThrow("leisure_daily_cap");
    expect(endpoint.submitOnce).toHaveBeenCalledOnce();
    expect(ledger.listRecentEntries()).toMatchObject([{ costUsd: 0.00984 }]);
  } finally {
    closeAllKernelStores();
    closeAllBudgetLedgers();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it.each(["valid", "rejected", "timeout", "budget", "denied", "midnight"])("one fenced morning attempt: %s", async mode => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(mode === "midnight" ? "2026-12-15T23:59:40+08:00" : "2026-12-15T09:00:00+08:00"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-morning-"));
  try {
    const { generateDailyWorldPlan } = await import("../src/services/autonomous-life.js");
    setDataRootOverride(root);
    const globalCfg = resolveEmaConfig({ dataRoot: root });
    const { personasDir } = globalCfg;
    createPersona({ id: personaId, name: "合成角色", owner: "测试" }, personasDir, globalCfg);
    setPersonaModelConfig(personaId, { lightProvider: limits.provider, lightModelId: limits.modelId }, personasDir);
    updateEmaBudgetConfig(globalCfg.configPath, { leisureDailyCapUsd: mode === "budget" ? 0.001 : 0.1 });
    const store = getOrCreateKernelStore(globalCfg);
    const endpoint = fixture();
    if (mode === "denied") endpoint.authorize.mockReturnValue(false);
    endpoint.submitOnce.mockImplementation(async request => {
      if (mode === "timeout") return new Promise(() => {});
      if (mode === "midnight") await new Promise(resolve => setTimeout(resolve, 30_000));
      return { ...receipt(request), text: JSON.stringify({ plan: Array.from({ length: 8 }, (_, i) => ({
        placeId: mode === "rejected" ? "forbidden" : "lighthouse-square", actionId: "action:stroll_square",
        scheduledMinute: 600 + i * 40, note: "散步",
      })) }) };
    });
    const plan = () => generateDailyWorldPlan(personaId, {
      globalCfg, personasDir, hasAvailableModel: true, runtime: { dataRoot: root, boundedText: { enabled: true, endpoint } },
    });
    const flight = Promise.all(Array.from({ length: 105 }, plan));
    await vi.advanceTimersByTimeAsync(90_001);
    const results = await flight;
    const attempted = mode !== "budget" && mode !== "denied";
    expect(results.filter(r => r.usedModel)).toHaveLength(attempted ? 1 : 0);
    expect(endpoint.submitOnce).toHaveBeenCalledTimes(attempted ? 1 : 0);
    if (mode === "midnight") {
      expect(store.getDailyPlan(personaId, "2026-12-15")).toBeNull();
      expect(store.getDailyPlan(personaId, "2026-12-16")).toBeNull();
    } else {
      const saved = store.getDailyPlan(personaId, "2026-12-15");
      expect(saved?.source).toBe(mode === "valid" ? "llm" : "fallback");
      expect(saved?.items).toHaveLength(mode === "valid" ? 4 : 0);
      if (mode === "timeout") expect(endpoint.submitOnce.mock.calls[0]![1].aborted).toBe(true);
      for (let i = 0; i < 3; i++) {
        closeAllKernelStores();
        expect((await plan()).plan).toEqual(saved);
      }
      expect(endpoint.submitOnce).toHaveBeenCalledTimes(attempted ? 1 : 0);
    }
  } finally {
    closeAllKernelStores();
    closeAllBudgetLedgers();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
