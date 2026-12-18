import { randomUUID } from "node:crypto";
import { SAFE_SEGMENT_RE, toAgentId, type WorkbenchHost } from "../shared.js";
import { autonomousTextRoute, resolveTrackedModelPricing, type AutonomousTextLimits } from "./budget-ledger.js";

type Terms = Readonly<AutonomousTextLimits & { personaId: string; maxCostMicros: number }>;
export type BoundedTextRequest = Terms & Readonly<{ requestId: string; prompt: string; inputTokens: number }>;
export interface BoundedTextReceipt {
  requestId: string;
  provider: string;
  modelId: string;
  attempts: 1;
  inputTokens: number;
  outputTokens: number; // total, including all reasoning
  text: string;
}

/**
 * Trusted, host-issued capability, NOT a descriptor from a request or a wrapper
 * for a session runner. No current Penguin API is assumed to implement v1.
 * Before issuing it the host must independently verify the entire path:
 * - authorize is a synchronous, local check of this persona's live opt-in,
 *   configured route, price (all fees included) and ability to enforce the caps.
 * - countTotalInputTokens is the exact local tokenizer including framing/cache,
 *   not an estimate or a second provider call. No implicit prompt or history.
 * - submitOnce starts synchronously, rechecks authorization and the complete
 *   input BEFORE billing, and hard-limits total output including reasoning.
 *   One plain text answer; no tools, redirects, retries, fallback, continuations
 *   or replay at any layer. Reject if the pinned model or USD cap cannot hold.
 * A receipt is a consistency check, NOT proof of these pre-dispatch properties.
 * Credentials, project configuration and the network boundary stay in the host.
 */
export interface BoundedTextEndpoint extends AutonomousTextLimits {
  protocol: "ema.bounded-text/v1";
  authorize: (terms: Terms) => boolean;
  countTotalInputTokens: (prompt: string) => number;
  submitOnce: (request: BoundedTextRequest, signal: AbortSignal) => Promise<BoundedTextReceipt>;
}

type TextHost = Required<Pick<WorkbenchHost, "createSession" | "sessionResult">> & {
  run: (id: string, inputs: Array<{ text: string }>, beforeDispatch?: () => void) =>
    Promise<{ sessionId: string; queued: boolean }>;
};

// Only plain, closed records. Do not accept connection options, accessors or
// extra input parts, and never spread untrusted fields into a request/result.
function exact(value: unknown, keys: readonly string[]): boolean {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => Object.getOwnPropertyDescriptor(value, key)?.hasOwnProperty("value"));
}

/** Create ONE local host per prepareActorText, never a shared chat host. Pass
 * the unmodified host to the existing route -> budget -> gate.submit(run)
 * path only. No probing, registration, model resolution or fallback here. */
export function createBoundedTextHost(options?: {
  enabled?: boolean;
  personaId: string;
  endpoint: BoundedTextEndpoint;
}): TextHost | undefined {
  if (!options || !Object.hasOwn(options, "enabled") || options.enabled !== true) return undefined;
  if (!exact(options, ["enabled", "personaId", "endpoint"]) ||
      typeof options.personaId !== "string" || !SAFE_SEGMENT_RE.test(options.personaId) ||
      !exact(options.endpoint, ["protocol", "provider", "modelId", "maxAttempts", "maxInputTokens",
        "maxOutputTokens", "authorize", "countTotalInputTokens", "submitOnce"])) {
    throw new Error("BOUNDED_TEXT_INVALID_CAPABILITY");
  }
  const { personaId, endpoint } = options;
  const { protocol, provider, modelId, maxAttempts, maxInputTokens, maxOutputTokens,
    authorize, countTotalInputTokens, submitOnce } = endpoint;
  if (protocol !== "ema.bounded-text/v1" || typeof authorize !== "function" ||
      typeof countTotalInputTokens !== "function" || typeof submitOnce !== "function") {
    throw new Error("BOUNDED_TEXT_INVALID_CAPABILITY");
  }
  if (typeof modelId !== "string" || resolveTrackedModelPricing(modelId).modelId !== modelId) {
    throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
  }
  const limits = Object.freeze({ provider, modelId, maxAttempts, maxInputTokens, maxOutputTokens });
  const run = Object.freeze(Object.assign(runOnce, { autonomousTextLimits: Object.freeze([limits]) }));
  const route = autonomousTextRoute(run, provider, modelId, true);
  const maxCostMicros = route.costMicros(maxInputTokens, maxOutputTokens);
  const terms = Object.freeze({ ...limits, personaId, maxCostMicros });
  function checkGrant(): void {
    try {
      if (Number.isSafeInteger(maxCostMicros) && maxCostMicros > 0 &&
          route.costMicros(maxInputTokens, maxOutputTokens) === maxCostMicros && authorize(terms) === true) return;
    } catch { /* Never surface host errors or connection details. */ }
    throw new Error("BOUNDED_TEXT_NOT_AUTHORIZED");
  }
  checkGrant();

  let sessionId: string | undefined;
  let consumed = false;
  let answer: string | undefined;
  async function runOnce(id: string, inputs: Array<{ text: string }>, beforeDispatch?: () => void) {
    if (!sessionId || id !== sessionId || consumed) throw new Error("BOUNDED_TEXT_INVALID_SESSION");
    consumed = true; // burn before any callback/await, even on ambiguous failure
    if (!Array.isArray(inputs) || inputs.length !== 1 || !exact(inputs[0], ["text"]) ||
        typeof inputs[0].text !== "string" || !inputs[0].text.trim()) {
      throw new Error("BOUNDED_TEXT_INVALID_INPUT");
    }
    const prompt = inputs[0].text;
    let inputTokens: number;
    try { inputTokens = countTotalInputTokens(prompt); }
    catch { throw new Error("BOUNDED_TEXT_INVALID_INPUT"); }
    if (!Number.isSafeInteger(inputTokens) || inputTokens <= 0 || inputTokens > maxInputTokens) {
      throw new Error("BOUNDED_TEXT_INVALID_INPUT");
    }
    const request = Object.freeze({ ...terms, requestId: id, prompt, inputTokens });
    checkGrant();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(); controller.abort(); }, 90_000);
    });
    let receipt: BoundedTextReceipt;
    try {
      // Synchronous, inside the kernel write fence. Only actual dispatches count;
      // a tokenizer, authorization or final context rejection is not a network attempt.
      beforeDispatch?.();
      try {
        receipt = await Promise.race([submitOnce(request, controller.signal), timeout]);
      } catch {
        throw new Error("BOUNDED_TEXT_SUBMISSION_FAILED");
      }
    } finally {
      clearTimeout(timer!);
    }
    if (!exact(receipt, ["requestId", "provider", "modelId", "attempts", "inputTokens", "outputTokens", "text"]) ||
        receipt.requestId !== id || receipt.provider !== provider || receipt.modelId !== modelId ||
        receipt.attempts !== 1 || receipt.inputTokens !== inputTokens || typeof receipt.text !== "string" ||
        !Number.isSafeInteger(receipt.outputTokens) || receipt.outputTokens < 0 || receipt.outputTokens > maxOutputTokens ||
        (receipt.outputTokens === 0 && receipt.text !== "")) {
      throw new Error("BOUNDED_TEXT_INVALID_RECEIPT");
    }
    answer = receipt.text;
    return { sessionId: id, queued: false };
  }

  return Object.freeze({
    createSession: async (args?: { agentId?: string }) => {
      if (sessionId || args?.agentId !== toAgentId(personaId)) throw new Error("BOUNDED_TEXT_INVALID_SESSION");
      sessionId = randomUUID(); // local correlation only, never create a Penguin session
      return { sessionId };
    },
    run,
    sessionResult: async (id: string) => {
      if (id !== sessionId || answer === undefined) throw new Error("BOUNDED_TEXT_INVALID_SESSION");
      const text = answer;
      answer = undefined;
      // No certified final bill in v1: leave the full ledger reservation intact.
      return { status: "completed" as const, text, error: null, provider, modelId };
    },
  });
}
