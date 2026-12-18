import * as fs from "node:fs";
import * as path from "node:path";
import {
  ensureEmaGlobalConfig,
  type EmaGlobalConfig,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import type { BuiltinPersonaEntry } from "./persona-contract.js";
import type { EmaWorldContribution } from "./world-contract.js";

export const USE_EMA_SERVICE = "@local/ema-formal";
export const USE_EMA_VERSION = "0.16.1";

export interface WorkbenchHost {
  listAgents?: () => Array<{ agentId: string }>;
  createSession?: (options?: { agentId?: string }) => Promise<{ sessionId: string }>;
  run?: (
    sessionId: string,
    inputs: Array<{ text: string }>,
  ) => Promise<{ sessionId: string; queued: boolean }>;
  sessionStatus?: (sessionId: string) => string;
  sessionTitle?: (sessionId: string) => null | string;
  sessionResult?: (
    sessionId: string,
  ) => Promise<{ status: "running" | "completed" | "failed"; text: string; error: null | string }>;
  subscribe?: (sessionId: string, listener: (record: unknown) => void) => () => void;
  getState?: () => unknown;
  setState?: (state: unknown) => Promise<void>;
  log?: (text: string) => void;
}

export interface WorkbenchRequest {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  bytes?: Uint8Array;
}

export interface WorkbenchResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  bytes?: Uint8Array;
}

export interface UseEmaRuntimeOptions {
  /** Trusted embedding host only. Never populate from HTTP or persisted persona data. */
  boundedText?: { enabled: boolean; endpoint: import("./services/bounded-text-transport.js").BoundedTextEndpoint };
  /** Local embedding hook; never read from request fields. Resolve the route for the target actor only. */
  lifeTextFor?: (personaId: string) => UseEmaRuntimeOptions["boundedText"];
  /** Penguin server data root (e.g. Paths.root). */
  dataRoot?: string;
  /** Explicit path to global EMA config.toml. */
  configPath?: string;
  /** Explicit personas directory override. */
  personasDir?: string;
  /** Explicit Penguin project app data dir override. */
  appDataDir?: string;
  /** Built-in persona cards contributed via `EmaFormalPlugin.personas`. */
  builtinPersonas?: readonly BuiltinPersonaEntry[];
  /** Horizontal world plugins contributed via `EmaFormalPlugin.worlds`. */
  worldPlugins?: readonly EmaWorldContribution[];
  /** In-process `SharedWorldHub` hosted by `EmaFormalPlugin`. */
  worldHub?: SharedWorldHub;
  personaWorlds?: import("./services/persona-worlds.js").PersonaWorlds;
}

export const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const EMA_WORLD_SKILL_NAME = "ema-formal-world";

let personasDirOverride: string | null = null;
let dataRootOverride: string | null = null;

export function setPersonasDirOverride(dir: string | null): void {
  personasDirOverride = dir ? path.resolve(dir) : null;
}

export function setDataRootOverride(dir: string | null): void {
  dataRootOverride = dir ? path.resolve(dir) : null;
}

export function getDataRootOverride(): string | null {
  return dataRootOverride;
}

export function assertSafeId(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_SEGMENT_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: '${value}'`);
  }
  return trimmed;
}

export function resolveEmaConfig(runtime?: UseEmaRuntimeOptions): EmaGlobalConfig {
  const cfg = ensureEmaGlobalConfig({
    dataRoot: runtime?.dataRoot ?? dataRootOverride ?? undefined,
    configPath: runtime?.configPath,
    appDataDir: runtime?.appDataDir,
    personasDir: runtime?.personasDir ?? personasDirOverride ?? undefined,
  });
  if (runtime?.personasDir || personasDirOverride) {
    const dir = path.resolve(runtime?.personasDir ?? personasDirOverride!);
    fs.mkdirSync(dir, { recursive: true });
    return { ...cfg, personasDir: dir };
  }
  return cfg;
}

export function getPersonasDir(runtime?: UseEmaRuntimeOptions): string {
  if (runtime?.personasDir) {
    const dir = path.resolve(runtime.personasDir);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  if (personasDirOverride) {
    fs.mkdirSync(personasDirOverride, { recursive: true });
    return personasDirOverride;
  }
  return resolveEmaConfig(runtime).personasDir;
}

export function toAgentId(personaId: string): string {
  const normalized = personaId.replace(/-/g, "_");
  return normalized.startsWith("ema_formal_") ? normalized : `ema_formal_${normalized}`;
}

export function getAgentStateDir(personaId: string, cfg: EmaGlobalConfig): string {
  return path.join(cfg.appDataDir, "agents", toAgentId(personaId), "agent_state");
}

export function splitList(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  if (typeof val === "string") {
    return val
      .split(/[,，\n\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return [];
}

export function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function getErrorCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function warnNonFatal(scope: string, err: unknown): void {
  if (process.env.EMA_DEBUG_NONFATAL === "1") {
    console.warn(`[use-ema:${scope}] ${toErrorMessage(err)}`);
  }
}

const communicationWindowLockCounts = new Map<string, number>();

export async function withCommunicationWindowLock<T>(
  personaId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const safeId = assertSafeId(personaId, "persona id");
  communicationWindowLockCounts.set(safeId, (communicationWindowLockCounts.get(safeId) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const next = (communicationWindowLockCounts.get(safeId) ?? 1) - 1;
    if (next <= 0) {
      communicationWindowLockCounts.delete(safeId);
    } else {
      communicationWindowLockCounts.set(safeId, next);
    }
  }
}

export function isPersonaInCommunicationWindow(personaId: string): boolean {
  try {
    const safeId = assertSafeId(personaId, "persona id");
    return (communicationWindowLockCounts.get(safeId) ?? 0) > 0;
  } catch {
    return false;
  }
}
