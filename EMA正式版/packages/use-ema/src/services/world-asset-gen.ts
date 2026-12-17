import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  EmaBudgetLedger,
  type EmaBudgetPolicyConfig,
  loadEmaGlobalConfig,
  validateBudgetPolicyConfig,
  type BudgetAuthorizationDecision,
  type EmaBudgetCategory,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, getDataRootOverride, warnNonFatal, type UseEmaRuntimeOptions } from "../shared.js";
import {
  closeAllBudgetLedgers,
  getOrCreateBudgetLedgerForPersona,
  getOrCreateSystemImageBudgetLedger,
  listPersonaBudgetIds,
} from "./budget-ledger.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";

const execFileAsync = promisify(execFile);

export interface CustomPlaceAssetRecord {
  placeId: string;
  mapId: string;
  kind?: string;
  regionId?: string;
  slotId?: string;
  label: string;
  shortLabel: string;
  icon: string;
  bgFile: string;
  thumbFile?: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface CustomObjectAssetRecord {
  objectId: string;
  placeId: string;
  mapId: string;
  furnitureId: string;
  name: string;
  spriteFile: string;
  rect: [number, number, number, number];
  z: number;
  createdAt: number;
}

export interface CustomActionAssetRecord {
  actionId: string;
  animId: string;
  title: string;
  posture: string;
  spriteFile: string;
  assetKey: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface CustomWorldAssetsManifest {
  version: 1;
  places: Record<string, CustomPlaceAssetRecord>;
  objects: Record<string, CustomObjectAssetRecord>;
  actions: Record<string, CustomActionAssetRecord>;
}

export interface ImageGenRunInput {
  kind: "place" | "object" | "action" | "journal";
  prompt: string;
  aspectRatio: "1:1" | "16:9";
  provider?: string;
  model?: string;
  dataRoot?: string;
}

export interface ImageGenRunResult {
  pngBytes: Buffer;
  provider: string;
  model: string;
  promptTokens?: number;
  responseTokens?: number;
  costUsd?: number;
}

export const KNOWN_IMAGE_GEN_PROVIDERS = new Set(["penguin-go", "google"]);

export const KNOWN_IMAGE_MODEL_PRICING: Record<
  string,
  { unitCostUsd: number; maxUnitCostUsd: number }
> = {
  // Budget estimate for one 1K run. Use the higher existing 1K allowance
  // for Banana 3 and settle against the cost Penguin reports.
  "gemini-nano-banana-3": { unitCostUsd: 0.04, maxUnitCostUsd: 0.04 },
  "gemini-nano-banana-2.1": { unitCostUsd: 0.02, maxUnitCostUsd: 0.02 },
  "gemini-nano-banana-2": { unitCostUsd: 0.02, maxUnitCostUsd: 0.02 },
  "gemini-nano-banana-pro": { unitCostUsd: 0.04, maxUnitCostUsd: 0.04 },
  "imagen-3": { unitCostUsd: 0.04, maxUnitCostUsd: 0.04 },
  "imagen-4": { unitCostUsd: 0.04, maxUnitCostUsd: 0.04 },
};

const MAX_KNOWN_IMAGE_UNIT_COST_USD = Math.max(
  ...Object.values(KNOWN_IMAGE_MODEL_PRICING).map((p) => p.maxUnitCostUsd),
);

export function normalizeImageModelId(modelId?: string): string {
  return (modelId || "")
    .trim()
    .toLowerCase()
    .replace(/^(?:google|penguin-go)\//, "");
}

type ImageBudgetPolicyWithMax = Partial<EmaBudgetPolicyConfig> & {
  imageGenMaxCostUsd?: number;
};

function resolveImageBudgetRouteAndCost(
  rawBudget: ImageBudgetPolicyWithMax | undefined,
  policy: EmaBudgetPolicyConfig,
): { provider: string; model: string; cleanModel: string; reservedUnitCostUsd: number } {
  if (rawBudget) {
    if (rawBudget.imageGenProvider !== undefined && !String(rawBudget.imageGenProvider).trim()) {
      throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    }
    if (rawBudget.imageGenModel !== undefined && !String(rawBudget.imageGenModel).trim()) {
      throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    }
    if (
      rawBudget.imageGenUnitCostUsd !== undefined &&
      !(
        typeof rawBudget.imageGenUnitCostUsd === "number" &&
        Number.isFinite(rawBudget.imageGenUnitCostUsd) &&
        rawBudget.imageGenUnitCostUsd > 0
      )
    ) {
      throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    }
    if (
      rawBudget.imageGenMaxCostUsd !== undefined &&
      !(
        typeof rawBudget.imageGenMaxCostUsd === "number" &&
        Number.isFinite(rawBudget.imageGenMaxCostUsd) &&
        rawBudget.imageGenMaxCostUsd > 0
      )
    ) {
      throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    }
  }

  const provider = (policy.imageGenProvider || "").trim();
  const model = (policy.imageGenModel || "").trim();
  const cleanModel = normalizeImageModelId(model);
  const knownPricing = KNOWN_IMAGE_MODEL_PRICING[cleanModel];
  if (
    !provider ||
    !KNOWN_IMAGE_GEN_PROVIDERS.has(provider.toLowerCase()) ||
    !cleanModel ||
    !knownPricing ||
    !(Number.isFinite(policy.imageGenUnitCostUsd) && policy.imageGenUnitCostUsd > 0)
  ) {
    throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
  }

  const policyMax = (policy as ImageBudgetPolicyWithMax).imageGenMaxCostUsd;
  const maxConfiguredCost =
    rawBudget?.imageGenMaxCostUsd && rawBudget.imageGenMaxCostUsd > 0
      ? rawBudget.imageGenMaxCostUsd
      : typeof policyMax === "number" && Number.isFinite(policyMax) && policyMax > 0
        ? policyMax
        : 0;

  const reservedUnitCostUsd = Number(
    Math.max(policy.imageGenUnitCostUsd, knownPricing.maxUnitCostUsd, maxConfiguredCost).toFixed(6),
  );
  return { provider, model, cleanModel, reservedUnitCostUsd };
}

function resolveAssetBudgetTarget(input: {
  personaId?: string;
  personasDir: string;
  latestCfg: EmaGlobalConfig;
}): { ledger: EmaBudgetLedger; scope: "persona" | "system"; personaId?: string } {
  if (input.personaId !== undefined) {
    const trimmed = input.personaId.trim();
    if (!trimmed) {
      throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
    }
    const ledger = getOrCreateBudgetLedgerForPersona(trimmed, input.personasDir);
    if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
    return { ledger, scope: "persona", personaId: trimmed };
  }

  const defaultPersona = input.latestCfg.world.qqbot?.defaultPersona?.trim();
  if (defaultPersona) {
    const ledger = getOrCreateBudgetLedgerForPersona(defaultPersona, input.personasDir);
    if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
    return { ledger, scope: "persona", personaId: defaultPersona };
  }

  const boundPersonas = [
    ...new Set(
      Object.values(input.latestCfg.world.bindings ?? {})
        .map((v) => String(v || "").trim())
        .filter(Boolean),
    ),
  ];
  if (boundPersonas.length === 1) {
    const ledger = getOrCreateBudgetLedgerForPersona(boundPersonas[0]!, input.personasDir);
    if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
    return { ledger, scope: "persona", personaId: boundPersonas[0]! };
  }
  if (boundPersonas.length > 1) {
    throw new Error("BUDGET_PERSONA_AMBIGUOUS_FAIL_CLOSED");
  }

  const existingPersonas = listPersonaBudgetIds(input.personasDir);
  if (existingPersonas.length === 1) {
    const ledger = getOrCreateBudgetLedgerForPersona(existingPersonas[0]!, input.personasDir);
    if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
    return { ledger, scope: "persona", personaId: existingPersonas[0]! };
  }
  if (existingPersonas.length > 1) {
    throw new Error("BUDGET_PERSONA_AMBIGUOUS_FAIL_CLOSED");
  }

  return {
    ledger: getOrCreateSystemImageBudgetLedger(input.latestCfg),
    scope: "system",
  };
}

export function reserveImage(
  ledger: EmaBudgetLedger,
  rawBudget: ImageBudgetPolicyWithMax | undefined,
  policy: EmaBudgetPolicyConfig,
  configPath: string,
  request: {
    category: EmaBudgetCategory;
    world: string;
    itemId: string;
    executionAttempt?: number;
    trigger: "user_request" | "idle_wakeup" | "manual_test" | "background_dream";
    attribution: { scope: "persona" | "system"; personaId?: string };
  },
  binding?: Partial<EmaBudgetPolicyConfig>,
) {
  const route = resolveImageBudgetRouteAndCost(rawBudget, policy);
  const scopeTag =
    request.attribution.scope === "persona" && request.attribution.personaId
      ? `persona:${request.attribution.personaId}`
      : "system";
  const decision = ledger.reserveProviderSubmission({
    readPolicy: () => {
      const latest = loadEmaGlobalConfig(configPath);
      const nextPolicy = validateBudgetPolicyConfig({ ...latest.budget, ...binding });
      resolveImageBudgetRouteAndCost(latest.budget as ImageBudgetPolicyWithMax | undefined, nextPolicy);
      return nextPolicy;
    },
    category: request.category,
    world: request.world,
    itemId: request.itemId,
    trigger: request.trigger,
    track: "image_gen",
    provider: route.provider,
    model: route.model,
    // Manual redraws are separate requests; automatic retries must use a new kernel lease.
    attemptKey:
      request.category === "image_gen_journal" && request.trigger === "idle_wakeup"
        ? `image:${request.itemId}:${request.executionAttempt ?? 1}`
        : `image:${crypto.randomUUID()}`,
    maxCostMicros: Math.ceil(route.reservedUnitCostUsd * 1e6),
    policy,
    summary: `图像生成[${scopeTag}]（${request.itemId}，预留上限）`,
  });
  return {
    decision,
    reservedUnitCostUsd: route.reservedUnitCostUsd,
    expectedProvider: route.provider,
    expectedModel: route.model,
  };
}

function settleImage(
  ledger: EmaBudgetLedger,
  id: string,
  result: ImageGenRunResult,
  reservedEstimateUsd: number,
  expected: { provider: string; model: string },
) {
  const reportedCost =
    typeof result.costUsd === "number" && Number.isFinite(result.costUsd) && result.costUsd > 0
      ? result.costUsd
      : 0;
  const actualCleanModel = normalizeImageModelId(result.model);
  const actualKnownPricing = KNOWN_IMAGE_MODEL_PRICING[actualCleanModel];
  const expectedCleanModel = normalizeImageModelId(expected.model);
  const actualProvider = (result.provider || "").trim();
  const routeMismatch =
    (Boolean(actualProvider) && actualProvider.toLowerCase() !== expected.provider.trim().toLowerCase()) ||
    (Boolean(actualCleanModel) && actualCleanModel !== expectedCleanModel);

  let cost: number;
  if (reportedCost > 0) {
    cost = reportedCost;
  } else if (actualKnownPricing) {
    cost = Math.max(reservedEstimateUsd, actualKnownPricing.maxUnitCostUsd);
  } else {
    cost = Math.max(reservedEstimateUsd, MAX_KNOWN_IMAGE_UNIT_COST_USD);
  }

  if (routeMismatch || cost > reservedEstimateUsd + 1e-9) {
    warnNonFatal(
      "world-asset-gen:settle-variance",
      `expected=${expected.provider}/${expected.model} actual=${result.provider}/${result.model} reserved=${reservedEstimateUsd} settled=${cost}`,
    );
  }

  ledger.settleProviderSubmission(id, {
    costMicros: Math.max(1, Math.ceil(cost * 1e6)),
    promptTokens: Math.max(0, Math.round(result.promptTokens ?? 0)),
    responseTokens: Math.max(0, Math.round(result.responseTokens ?? 0)),
  });
  return Number(cost.toFixed(6));
}

export type ImageGenRunner = (input: ImageGenRunInput) => Promise<ImageGenRunResult>;

let globalImageGenRunnerOverride: ImageGenRunner | null = null;
const assetGenLocks = new Map<string, Promise<void>>();

async function withAssetGenLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = assetGenLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  assetGenLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (assetGenLocks.get(key) === chained) {
      assetGenLocks.delete(key);
    }
  }
}

export function closeSystemImageBudgetLedgers(): void {
  closeAllBudgetLedgers();
}

export function setWorldAssetImageGenRunnerForTests(runner: ImageGenRunner | null): void {
  globalImageGenRunnerOverride = runner;
}

export function resolveCustomAssetsRoot(globalCfg: EmaGlobalConfig): string {
  return path.resolve(path.join(globalCfg.world.dataDir, "world-assets-custom"));
}

export function loadCustomWorldManifest(customRoot: string): CustomWorldAssetsManifest {
  const manifestPath = path.join(customRoot, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return { version: 1, places: {}, objects: {}, actions: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Partial<CustomWorldAssetsManifest>;
    return {
      version: 1,
      places: parsed.places && typeof parsed.places === "object" ? parsed.places : {},
      objects: parsed.objects && typeof parsed.objects === "object" ? parsed.objects : {},
      actions: parsed.actions && typeof parsed.actions === "object" ? parsed.actions : {},
    };
  } catch {
    return { version: 1, places: {}, objects: {}, actions: {} };
  }
}

export function saveCustomWorldManifest(customRoot: string, manifest: CustomWorldAssetsManifest): void {
  fs.mkdirSync(customRoot, { recursive: true });
  const manifestPath = path.join(customRoot, "manifest.json");
  const tmpPath = `${manifestPath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, manifestPath);
}

export function slugifyAssetId(raw: string, prefix: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return cleaned || `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

function resolvePenguinCliBin(dataRoot?: string): string {
  if (dataRoot) {
    const binInRoot = path.join(dataRoot, "bin", "penguin");
    if (fs.existsSync(binInRoot)) return binInRoot;
  }
  const homeBin = path.join(os.homedir(), ".penguin", "bin", "penguin");
  if (fs.existsSync(homeBin)) return homeBin;
  return "penguin";
}

// Penguin chooses its image model at project level. Resolve it before
// reserving the budget, using the same CLI and project as the submission.
function penguinImageCommand(root?: string) {
  const dataRoot = root ?? getDataRootOverride() ?? process.env.PENGUIN_HOME;
  const conn = resolvePenguinServerConnection(dataRoot);
  const cli = resolvePenguinCliBin(dataRoot);
  const env = { ...process.env };
  delete env.PENGUIN_SESSION_ID;
  if (conn.baseUrl) env.PENGUIN_API_URL = conn.baseUrl;
  if (conn.token) env.PENGUIN_API_TOKEN = conn.token;
  if (dataRoot) env.PENGUIN_HOME = dataRoot;
  return { env, cli };
}

export function projectImageBinding(raw: string) {
  const binding = JSON.parse(raw).find((tool: { operation: string }) => tool.operation === "t2i")?.model;
  const provider = String(binding?.provider ?? "").trim();
  const model = String(binding?.modelId ?? "").trim();
  if (!KNOWN_IMAGE_GEN_PROVIDERS.has(provider.toLowerCase()) ||
      !Object.hasOwn(KNOWN_IMAGE_MODEL_PRICING, normalizeImageModelId(model)))
    throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
  return { imageGenProvider: provider, imageGenModel: model };
}

export function sumUsageTokens(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  if (typeof val === "string") {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  if (val && typeof val === "object" && !Array.isArray(val)) {
    let sum = 0;
    for (const v of Object.values(val as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        sum += v;
      } else if (typeof v === "string") {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) sum += n;
      }
    }
    return Math.round(sum);
  }
  return 0;
}

async function readProjectImageBinding(root?: string) {
  const { cli, env } = penguinImageCommand(root);
  const { stdout } = await execFileAsync(cli, ["tools", "list", "--json"], { env, timeout: 8000 });
  return projectImageBinding(stdout);
}

export async function runPenguinT2iImageGen(input: ImageGenRunInput): Promise<ImageGenRunResult> {
  const { cli, env } = penguinImageCommand(input.dataRoot);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-t2i-"));
  try {
    const { stdout } = await execFileAsync(
      cli,
      [
        "tools",
        "t2i",
        "--aspect-ratio",
        input.aspectRatio,
        "--resolution",
        "1K",
        "--out",
        tmpDir,
        "--json",
        "--",
        input.prompt,
      ],
      { env, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );

    let parsed: {
      status?: string;
      error?: string;
      costUsd?: number;
      cost_usd?: number;
      model?: { provider?: string; modelId?: string };
      usage?: {
        prompt_tokens?: number | Record<string, number>;
        response_tokens?: number | Record<string, number>;
        thoughts_tokens?: number | Record<string, number>;
        costUsd?: number;
        cost_usd?: number;
        total_cost_usd?: number;
      };
      files?: Array<{ name?: string }>;
    } | null = null;
    const trimmedStdout = stdout.trim();
    if (trimmedStdout.startsWith("{") && trimmedStdout.endsWith("}")) {
      try {
        const candidate = JSON.parse(trimmedStdout);
        if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
          parsed = candidate;
        }
      } catch {
        // fall through to line-by-line extraction
      }
    }
    if (!parsed) {
      const lines = stdout.split(/\r?\n/).map((l) => l.trim());
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]!;
        if (!line.startsWith("{") || !line.endsWith("}")) continue;
        try {
          const candidate = JSON.parse(line);
          if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
            parsed = candidate;
            break;
          }
        } catch {
          // try earlier line
        }
      }
    }
    if (!parsed) {
      const startIdx = trimmedStdout.indexOf("{");
      const endIdx = trimmedStdout.lastIndexOf("}");
      if (startIdx >= 0 && endIdx > startIdx) {
        try {
          const candidate = JSON.parse(trimmedStdout.slice(startIdx, endIdx + 1));
          if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
            parsed = candidate;
          }
        } catch {
          // ignore json parse failure; inspect tmpDir directly
        }
      }
    }

    const files = fs.readdirSync(tmpDir).filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f));
    if (files.length === 0) {
      throw new Error(parsed?.error || "Penguin t2i did not produce an image file.");
    }
    const pngBytes = fs.readFileSync(path.join(tmpDir, files[0]!));
    const actualProvider = (parsed?.model?.provider || input.provider || "").trim();
    const actualModel = (parsed?.model?.modelId || input.model || "").trim();
    if (!actualProvider || !actualModel) {
      throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    }
    if (
      (input.provider && actualProvider.toLowerCase() !== input.provider.trim().toLowerCase()) ||
      (input.model && normalizeImageModelId(actualModel) !== normalizeImageModelId(input.model))
    ) {
      warnNonFatal(
        "world-asset-gen:t2i-route-mismatch",
        `configured=${input.provider}/${input.model} actual=${actualProvider}/${actualModel}`,
      );
    }
    const rawCostUsd =
      parsed?.costUsd ??
      parsed?.cost_usd ??
      parsed?.usage?.costUsd ??
      parsed?.usage?.cost_usd ??
      parsed?.usage?.total_cost_usd;
    const costUsd =
      typeof rawCostUsd === "number" && Number.isFinite(rawCostUsd) && rawCostUsd > 0
        ? rawCostUsd
        : undefined;
    return {
      pngBytes,
      provider: actualProvider,
      model: actualModel,
      promptTokens: sumUsageTokens(parsed?.usage?.prompt_tokens),
      responseTokens: sumUsageTokens(parsed?.usage?.response_tokens),
      ...(costUsd !== undefined ? { costUsd } : {}),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function postProcessGeneratedPng(
  rawPng: Buffer,
  kind: "place" | "object" | "action",
  destPath: string,
  thumbDestPath?: string,
): Promise<{ width: number; height: number }> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpIn = `${destPath}.raw.${crypto.randomUUID()}.png`;
  fs.writeFileSync(tmpIn, rawPng);

  const pyScript = `
import sys
from collections import deque
from PIL import Image

src, dst, kind = sys.argv[1], sys.argv[2], sys.argv[3]
im = Image.open(src).convert("RGBA")

if kind == "place":
    im = im.resize((1000, 563), Image.Resampling.LANCZOS)
    q = im.convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    q.save(dst, optimize=True)
    if len(sys.argv) > 4 and sys.argv[4]:
        th = im.resize((200, 113), Image.Resampling.LANCZOS).convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        th.save(sys.argv[4], optimize=True)
    print(f"{im.size[0]}x{im.size[1]}")
    sys.exit(0)

w, h = im.size
px = im.load()
corners = [px[0,0][:3], px[w-1,0][:3], px[0,h-1][:3], px[w-1,h-1][:3]]
bg = tuple(sum(c[i] for c in corners)//4 for i in range(3))

def is_bg(r, g, b):
    return max(abs(r-bg[0]), abs(g-bg[1]), abs(b-bg[2])) <= 28 or (r >= 242 and g >= 242 and b >= 242)

visited = bytearray(w * h)
q = deque()
for x in range(w):
    for y in (0, h-1):
        if is_bg(*px[x,y][:3]):
            visited[y*w + x] = 1
            q.append((x, y))
for y in range(h):
    for x in (0, w-1):
        idx = y*w + x
        if not visited[idx] and is_bg(*px[x,y][:3]):
            visited[idx] = 1
            q.append((x, y))
while q:
    cx, cy = q.popleft()
    px[cx, cy] = (0, 0, 0, 0)
    for nx, ny in ((cx+1,cy),(cx-1,cy),(cx,cy+1),(cx,cy-1)):
        if 0 <= nx < w and 0 <= ny < h:
            idx = ny*w + nx
            if not visited[idx] and is_bg(*px[nx,ny][:3]):
                visited[idx] = 1
                q.append((nx, ny))

bbox = im.getbbox()
if bbox:
    im = im.crop(bbox)
cw, ch = im.size
if kind == "action":
    tw, th = 320, 360
    scale = min(276 / max(1, cw), 316 / max(1, ch))
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    canvas.paste(resized, ((tw - nw) // 2, 346 - nh), resized)
else:
    tw, th = 180, 180
    scale = min(160 / max(1, cw), 160 / max(1, ch))
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    canvas.paste(resized, ((tw - nw) // 2, th - 10 - nh), resized)

qimg = canvas.quantize(colors=255, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
qimg.save(dst, optimize=True)
print(f"{tw}x{th}")
`;

  try {
    const pyArgs = ["-c", pyScript, tmpIn, destPath, kind, ...(thumbDestPath ? [thumbDestPath] : [])];
    const { stdout } = await execFileAsync("python3", pyArgs, {
      timeout: 30_000,
    });
    const m = stdout.trim().match(/^(\d+)x(\d+)$/);
    if (m) {
      return { width: Number(m[1]), height: Number(m[2]) };
    }
  } catch (err) {
    warnNonFatal("world-asset-gen:pil-fallback", err);
  } finally {
    fs.rmSync(tmpIn, { force: true });
  }

  // Pure-Node fallback if Python/PIL unavailable: write PNG and read real IHDR dimensions
  fs.writeFileSync(destPath, rawPng);
  if (rawPng.length >= 24 && rawPng.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    const w = rawPng.readUInt32BE(16);
    const h = rawPng.readUInt32BE(20);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  return kind === "place"
    ? { width: 1000, height: 563 }
    : kind === "action"
      ? { width: 320, height: 360 }
      : { width: 180, height: 180 };
}

export interface AutoGenerateWorldAssetInput {
  kind: "place" | "object" | "action";
  entityId: string;
  title: string;
  description?: string;
  placeId?: string;
  mapId?: string;
  placeKind?: string;
  regionId?: string;
  slotId?: string;
  regionStylePrefix?: string;
  posture?: string;
  personaId?: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}

export interface AssetBudgetAttribution {
  scope: "persona" | "system";
  personaId?: string;
  dbPath: string;
}

export interface AutoGenerateWorldAssetResult {
  generated: boolean;
  assetFile?: string;
  assetUrl?: string;
  width?: number;
  height?: number;
  costUsd: number;
  provider?: string;
  model?: string;
  skippedReason?: string;
  budgetDecision?: BudgetAuthorizationDecision;
  budgetAttribution?: AssetBudgetAttribution;
  manifest?: CustomWorldAssetsManifest;
}

export function buildImagePromptForEntity(input: AutoGenerateWorldAssetInput): {
  prompt: string;
  aspectRatio: "1:1" | "16:9";
} {
  if (input.kind === "place") {
    const prefix = input.regionStylePrefix?.trim();
    const basePrompt = `Warm cozy isometric pixel-art storybook game interior or town scene background, soft hand-painted details, clean warm palette, NO characters, NO people, NO UI text. Scene: ${input.title}. ${input.description || ""}`.trim();
    return {
      aspectRatio: "16:9",
      prompt: prefix ? `${prefix}. ${basePrompt}` : basePrompt,
    };
  }
  if (input.kind === "object") {
    return {
      aspectRatio: "1:1",
      prompt: `Single isolated cute cozy isometric pixel-art storybook game furniture or prop item, clean dark-brown outline, centered with wide empty margin on solid flat pure white #FFFFFF background, NO characters, NO floor shadow, NO text. Item: ${input.title}. ${input.description || ""}`.trim(),
    };
  }
  return {
    aspectRatio: "1:1",
    prompt: `Cute cozy chibi anime pixel-art game character sprite, warm hand-painted storybook RPG style, clean dark-brown outline, single full-body character centered with wide empty margin on solid flat pure white #FFFFFF background, NO furniture, NO floor shadow, NO text. Character: Atori, a cute anime girl with chestnut-brown shoulder-length hair, small red side ribbon, warm reddish-amber eyes, white sailor-collar blouse with red bow tie, navy pleated skirt, white knee socks, brown loafers. Pose/action: ${input.title}. ${input.description || ""}`.trim(),
  };
}

export async function registerCustomPlaceInManifest(input: {
  placeId: string;
  mapId: string;
  kind?: string;
  regionId?: string;
  slotId?: string;
  label: string;
  globalCfg: EmaGlobalConfig;
  bgFile?: string;
  width?: number;
  height?: number;
}): Promise<CustomWorldAssetsManifest> {
  const customRoot = resolveCustomAssetsRoot(input.globalCfg);
  return withAssetGenLock(customRoot, async () => {
    const manifest = loadCustomWorldManifest(customRoot);
    const existing = manifest.places[input.placeId];
    const regionId = input.regionId ?? existing?.regionId;
    const slotId = input.slotId ?? existing?.slotId;
    manifest.places[input.placeId] = {
      placeId: input.placeId,
      mapId: input.mapId,
      kind: input.kind || existing?.kind || "outdoor",
      ...(regionId ? { regionId } : {}),
      ...(slotId ? { slotId } : {}),
      label: input.label,
      shortLabel: input.label.slice(0, 12),
      icon: "🗺️",
      bgFile: input.bgFile ?? existing?.bgFile ?? "",
      ...(existing?.thumbFile ? { thumbFile: existing.thumbFile } : {}),
      width: input.width ?? existing?.width ?? 1000,
      height: input.height ?? existing?.height ?? 563,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    saveCustomWorldManifest(customRoot, manifest);
    return manifest;
  });
}

export async function generateAndRegisterWorldAsset(
  input: AutoGenerateWorldAssetInput,
): Promise<AutoGenerateWorldAssetResult> {
  const customRoot = resolveCustomAssetsRoot(input.globalCfg);
  return withAssetGenLock(customRoot, async () => {
    const latestCfg = loadEmaGlobalConfig(input.globalCfg.configPath);
    const policy = validateBudgetPolicyConfig(latestCfg.budget);

    const target = resolveAssetBudgetTarget({
      personaId: input.personaId,
      personasDir: input.personasDir,
      latestCfg,
    });
    const ledger = target.ledger;
    const budgetAttribution: AssetBudgetAttribution = {
      scope: target.scope,
      ...(target.personaId ? { personaId: target.personaId } : {}),
      dbPath: ledger.dbPath,
    };

    const category: EmaBudgetCategory =
      input.kind === "place"
        ? "image_gen_place"
        : input.kind === "object"
          ? "image_gen_object"
          : "image_gen_action";

    if (!policy.imageGenEnabled) {
      return {
        generated: false,
        costUsd: 0,
        skippedReason: "image_gen_disabled",
        budgetAttribution,
      };
    }

    const reservation = reserveImage(
      ledger,
      latestCfg.budget as ImageBudgetPolicyWithMax | undefined,
      policy,
      input.globalCfg.configPath,
      {
        category,
        world: "world_assets",
        itemId: input.entityId,
        trigger: "user_request",
        attribution: { scope: target.scope, personaId: target.personaId },
      },
    );
    const { decision, reservedUnitCostUsd, expectedProvider, expectedModel } = reservation;
    if (!decision.allow || !decision.reservationId) {
      return {
        generated: false,
        costUsd: 0,
        skippedReason: decision.reason,
        budgetDecision: decision,
        budgetAttribution,
      };
    }

    const runner: ImageGenRunner =
      globalImageGenRunnerOverride ??
      ((input.runtime as { imageGenRunner?: ImageGenRunner } | undefined)?.imageGenRunner) ??
      runPenguinT2iImageGen;

    const { prompt, aspectRatio } = buildImagePromptForEntity(input);
    let runOut: ImageGenRunResult;
    try {
      runOut = await runner({
        kind: input.kind,
        prompt,
        aspectRatio,
        provider: expectedProvider,
        model: expectedModel,
        dataRoot: input.runtime?.dataRoot,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnNonFatal("world-asset-gen:t2i-failed", err);
      return {
        generated: false,
        costUsd: 0,
        skippedReason: `t2i_error:${msg}`,
        budgetDecision: decision,
        budgetAttribution,
      };
    }

    const actualCostUsd = settleImage(
      ledger,
      decision.reservationId,
      runOut,
      reservedUnitCostUsd,
      { provider: expectedProvider, model: expectedModel },
    );
    // using locked customRoot
    const packOutDir = path.join(customRoot, "packs", "bigfish-adult");
    const slug = slugifyAssetId(input.entityId, input.kind);
    const fileName =
      input.kind === "place"
        ? `custom-place-${slug}.png`
        : input.kind === "object"
          ? `custom-obj-${slug}.png`
          : `custom-act-${slug}.png`;

    const thumbFileName = input.kind === "place" ? `custom-thumb-${slug}.png` : undefined;
    const thumbDestPath = thumbFileName ? path.join(packOutDir, thumbFileName) : undefined;
    const destPath = path.join(packOutDir, fileName);
    const dims = await postProcessGeneratedPng(runOut.pngBytes, input.kind, destPath, thumbDestPath);

    const manifest = loadCustomWorldManifest(customRoot);
    const now = Date.now();
    if (input.kind === "place") {
      const mapId = input.mapId || slug;
      const existingPlace = manifest.places[input.entityId];
      const regionId = input.regionId ?? existingPlace?.regionId;
      const slotId = input.slotId ?? existingPlace?.slotId;
      manifest.places[input.entityId] = {
        placeId: input.entityId,
        mapId,
        kind: input.placeKind || existingPlace?.kind || "outdoor",
        ...(regionId ? { regionId } : {}),
        ...(slotId ? { slotId } : {}),
        label: input.title,
        shortLabel: input.title.slice(0, 12),
        icon: "🗺️",
        bgFile: fileName,
        ...(thumbFileName && fs.existsSync(path.join(packOutDir, thumbFileName)) ? { thumbFile: thumbFileName } : {}),
        width: dims.width,
        height: dims.height,
        createdAt: now,
      };
    } else if (input.kind === "object") {
      const objCountInMap = Object.values(manifest.objects).filter(
        (o) => o.placeId === (input.placeId || ""),
      ).length;
      const x = 180 + (objCountInMap % 4) * 190;
      const y = 340 + Math.floor(objCountInMap / 4) * 100;
      manifest.objects[input.entityId] = {
        objectId: input.entityId,
        placeId: input.placeId || "home-living-room",
        mapId: input.mapId || "living",
        furnitureId: `custom_${slug.replace(/-/g, "_")}`,
        name: input.title,
        spriteFile: fileName,
        rect: [x, y, 140, 140],
        z: 95 + objCountInMap,
        createdAt: now,
      };
    } else {
      const cleanId = input.entityId.replace(/^action:/, "");
      const animId = slugifyAssetId(cleanId, "act").replace(/-/g, "_");
      manifest.actions[input.entityId] = {
        actionId: input.entityId.startsWith("action:") ? input.entityId : `action:${input.entityId}`,
        animId,
        title: input.title,
        posture: input.posture || "idle",
        spriteFile: fileName,
        assetKey: `customAct_${animId}`,
        width: dims.width,
        height: dims.height,
        createdAt: now,
      };
    }
    saveCustomWorldManifest(customRoot, manifest);

    return {
      generated: true,
      assetFile: fileName,
      assetUrl: `/api/plugins/@local/ema-formal/assets/packs/bigfish-adult/${encodeURIComponent(fileName)}`,
      width: dims.width,
      height: dims.height,
      costUsd: actualCostUsd,
      provider: runOut.provider,
      model: runOut.model,
      budgetDecision: decision,
      budgetAttribution,
      manifest,
    };
  });
}

export interface GenerateOverworldBaseAssetInput {
  styleHint?: string;
  personaId?: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}

export interface GenerateOverworldBaseAssetResult {
  generated: boolean;
  assetUrl: string;
  width?: number;
  height?: number;
  costUsd: number;
  provider?: string;
  model?: string;
  skippedReason?: string;
  budgetDecision?: BudgetAuthorizationDecision;
  budgetAttribution?: AssetBudgetAttribution;
}

async function postProcessOverworldBasePng(
  rawPng: Buffer,
  destPath: string,
): Promise<{ width: number; height: number }> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const suffix = crypto.randomUUID();
  const tmpIn = `${destPath}.raw.${suffix}.png`;
  const tmpOut = `${destPath}.tmp.${suffix}.png`;
  fs.writeFileSync(tmpIn, rawPng);

  const pyScript = `
import sys
from PIL import Image, ImageOps

src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
im = ImageOps.fit(im, (1280, 720), method=Image.Resampling.LANCZOS)
q = im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
q.save(dst, format="PNG", optimize=True)
print(f"{im.size[0]}x{im.size[1]}")
`;

  try {
    const { stdout } = await execFileAsync("python3", ["-c", pyScript, tmpIn, tmpOut], {
      timeout: 30_000,
    });
    const m = stdout.trim().match(/^(\d+)x(\d+)$/);
    if (m && fs.existsSync(tmpOut)) {
      fs.renameSync(tmpOut, destPath);
      return { width: Number(m[1]), height: Number(m[2]) };
    }
  } catch (err) {
    warnNonFatal("world-asset-gen:overworld-pil-fallback", err);
  } finally {
    fs.rmSync(tmpIn, { force: true });
    fs.rmSync(tmpOut, { force: true });
  }

  // Pure-Node fallback
  if (rawPng.length < 24 || rawPng.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("Generated overworld image is not a valid PNG payload.");
  }
  const w = rawPng.readUInt32BE(16);
  const h = rawPng.readUInt32BE(20);
  const fallbackTmp = `${destPath}.fallback.${crypto.randomUUID()}.png`;
  try {
    fs.writeFileSync(fallbackTmp, rawPng);
    fs.renameSync(fallbackTmp, destPath);
  } finally {
    fs.rmSync(fallbackTmp, { force: true });
  }
  return { width: w > 0 ? w : 1280, height: h > 0 ? h : 720 };
}

export async function generateOverworldBaseAsset(
  input: GenerateOverworldBaseAssetInput,
): Promise<GenerateOverworldBaseAssetResult> {
  const assetUrl = "/api/plugins/@local/ema-formal/assets/overworld/overworld-base.png";
  const customRoot = resolveCustomAssetsRoot(input.globalCfg);
  return withAssetGenLock(customRoot, async () => {
    const latestCfg = loadEmaGlobalConfig(input.globalCfg.configPath);
    const policy = validateBudgetPolicyConfig(latestCfg.budget);
    const target = resolveAssetBudgetTarget({
      personaId: input.personaId,
      personasDir: input.personasDir,
      latestCfg,
    });
    const ledger = target.ledger;
    const budgetAttribution: AssetBudgetAttribution = {
      scope: target.scope,
      ...(target.personaId ? { personaId: target.personaId } : {}),
      dbPath: ledger.dbPath,
    };

    if (!policy.imageGenEnabled) {
      return {
        generated: false,
        assetUrl,
        costUsd: 0,
        skippedReason: "image_gen_disabled",
        budgetAttribution,
      };
    }

    const reservation = reserveImage(
      ledger,
      latestCfg.budget as ImageBudgetPolicyWithMax | undefined,
      policy,
      input.globalCfg.configPath,
      {
        category: "image_gen_place",
        world: "world_assets",
        itemId: "overworld-base",
        trigger: "user_request",
        attribution: { scope: target.scope, personaId: target.personaId },
      },
    );
    const { decision, reservedUnitCostUsd, expectedProvider, expectedModel } = reservation;
    if (!decision.allow || !decision.reservationId) {
      return {
        generated: false,
        assetUrl,
        costUsd: 0,
        skippedReason: decision.reason,
        budgetDecision: decision,
        budgetAttribution,
      };
    }

    const runner: ImageGenRunner =
      globalImageGenRunnerOverride ??
      ((input.runtime as { imageGenRunner?: ImageGenRunner } | undefined)?.imageGenRunner) ??
      runPenguinT2iImageGen;

    const hint = input.styleHint?.trim();
    const prompt = [
      hint ? `${hint}.` : "",
      "Warm cozy hand-painted storybook RPG overhead overworld map illustration, bird's-eye scenic landscape connecting five regions: snowy alpine ridge in the north, sunlit wildflower meadow in the east, cozy coastal bay town in the center, calm southern ocean bay with piers, and quiet misty cedar forest valley in the west.",
      "Soft watercolor and pixel-storybook texture, clean natural pathways, NO text, NO labels, NO icons, NO UI elements, NO characters.",
    ]
      .filter(Boolean)
      .join(" ");

    let runOut: ImageGenRunResult;
    try {
      runOut = await runner({
        kind: "place",
        prompt,
        aspectRatio: "16:9",
        provider: expectedProvider,
        model: expectedModel,
        dataRoot: input.runtime?.dataRoot,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnNonFatal("world-asset-gen:overworld-t2i-failed", err);
      return {
        generated: false,
        assetUrl,
        costUsd: 0,
        skippedReason: `t2i_error:${msg}`,
        budgetDecision: decision,
        budgetAttribution,
      };
    }

    const destPath = path.join(customRoot, "overworld", "overworld-base.png");
    const actualCostUsd = settleImage(
      ledger,
      decision.reservationId,
      runOut,
      reservedUnitCostUsd,
      { provider: expectedProvider, model: expectedModel },
    );
    let dims: { width: number; height: number };
    try {
      dims = await postProcessOverworldBasePng(runOut.pngBytes, destPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        generated: false,
        assetUrl,
        costUsd: 0,
        skippedReason: `image_postprocess_error:${msg}`,
        budgetDecision: decision,
      };
    }

    return {
      generated: true,
      assetUrl,
      width: dims.width,
      height: dims.height,
      costUsd: actualCostUsd,
      provider: runOut.provider,
      model: runOut.model,
      budgetDecision: decision,
      budgetAttribution,
    };
  });
}

const JOURNAL_DAY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_QQ_IMAGE_BYTES = 4 * 1024 * 1024;

export interface GenerateJournalIllustrationInput {
  destination?: "moments";
  canSubmit?: () => boolean;
  /** Internal journal lease number; a second bounded delivery attempt is a separate charge. */
  executionAttempt?: number;
  personaId: string;
  dayDate: string;
  title: string;
  imagePrompt: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  trigger?: "idle_wakeup" | "manual_test";
  nowMs?: number;
}

export type GenerateJournalIllustrationResult =
  | {
      generated: true;
      fileName: string;
      filePath: string;
      width: number;
      height: number;
      sizeBytes: number;
      costUsd: number;
      provider: string;
      model: string;
      budgetDecision: BudgetAuthorizationDecision;
    }
  | {
      generated: false;
      costUsd: 0;
      skippedReason: string;
      budgetDecision?: BudgetAuthorizationDecision;
    };

async function postProcessJournalPng(
  rawPng: Buffer,
  destPath: string,
): Promise<{ width: number; height: number; sizeBytes: number }> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const suffix = crypto.randomUUID();
  const tmpIn = `${destPath}.raw.${suffix}.png`;
  const tmpOut = `${destPath}.tmp.${suffix}.png`;
  fs.writeFileSync(tmpIn, rawPng);

  const pyScript = `
import os, sys
from PIL import Image, ImageOps

src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
im = ImageOps.fit(im, (768, 768), method=Image.Resampling.LANCZOS)
im.save(dst, format="PNG", optimize=True)
if os.path.getsize(dst) >= 4 * 1024 * 1024:
    q = im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    q.save(dst, format="PNG", optimize=True)
if os.path.getsize(dst) >= 4 * 1024 * 1024:
    im_small = im.resize((512, 512), Image.Resampling.LANCZOS).quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    im_small.save(dst, format="PNG", optimize=True)
final_im = Image.open(dst)
print(f"{final_im.size[0]}x{final_im.size[1]}:{os.path.getsize(dst)}")
`;

  try {
    const { stdout } = await execFileAsync("python3", ["-c", pyScript, tmpIn, tmpOut], {
      timeout: 30_000,
    });
    const m = stdout.trim().match(/^(\d+)x(\d+):(\d+)$/);
    if (m && fs.existsSync(tmpOut)) {
      const sizeBytes = Number(m[3]);
      if (sizeBytes >= MAX_QQ_IMAGE_BYTES) {
        throw new Error("Generated journal PNG exceeds 4 MiB QQ upload limit.");
      }
      fs.renameSync(tmpOut, destPath);
      return { width: Number(m[1]), height: Number(m[2]), sizeBytes };
    }
  } catch (err) {
    warnNonFatal("world-asset-gen:journal-pil-fallback", err);
  } finally {
    fs.rmSync(tmpIn, { force: true });
    fs.rmSync(tmpOut, { force: true });
  }

  // Pure-Node fallback when python3/PIL is unavailable: verify strict PNG magic & atomic rename
  if (rawPng.length < 24 || rawPng.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("Generated journal image is not a valid PNG payload.");
  }
  if (rawPng.byteLength >= MAX_QQ_IMAGE_BYTES) {
    throw new Error("Generated journal PNG exceeds 4 MiB QQ upload limit without PIL compression.");
  }
  const w = rawPng.readUInt32BE(16);
  const h = rawPng.readUInt32BE(20);
  if (w <= 0 || h <= 0) {
    throw new Error("Generated journal PNG has invalid IHDR dimensions.");
  }
  const fallbackTmp = `${destPath}.fallback.${crypto.randomUUID()}.png`;
  try {
    fs.writeFileSync(fallbackTmp, rawPng);
    fs.renameSync(fallbackTmp, destPath);
  } finally {
    fs.rmSync(fallbackTmp, { force: true });
  }
  return { width: w, height: h, sizeBytes: rawPng.byteLength };
}

export async function generateJournalIllustration(
  input: GenerateJournalIllustrationInput,
): Promise<GenerateJournalIllustrationResult> {
  const safeId = assertSafeId(input.personaId, "personaId");
  const dayDate = input.dayDate.trim();
  if (!JOURNAL_DAY_DATE_RE.test(dayDate)) {
    throw new Error(`Invalid journal dayDate: '${input.dayDate}'`);
  }

  return withAssetGenLock(`journal-budget:${safeId}`, async () => {
    const runner: ImageGenRunner =
      globalImageGenRunnerOverride ??
      ((input.runtime as { imageGenRunner?: ImageGenRunner } | undefined)?.imageGenRunner) ??
      runPenguinT2iImageGen;

    let binding;
    if (runner === runPenguinT2iImageGen) {
      try {
        binding = await readProjectImageBinding(input.runtime?.dataRoot);
      } catch {
        return { generated: false, costUsd: 0, skippedReason: "unknown_binding" };
      }
    }
    const latestCfg = loadEmaGlobalConfig(input.globalCfg.configPath);
    const policy = { ...validateBudgetPolicyConfig(latestCfg.budget), ...binding };

    const ledger = getOrCreateBudgetLedgerForPersona(safeId, input.personasDir);
    if (!ledger) {
      return {
        generated: false,
        costUsd: 0,
        skippedReason: "persona_dir_not_found",
      };
    }

    if(input.canSubmit && !input.canSubmit())return {generated:false,costUsd:0,skippedReason:"cancelled"};
    const reservation = reserveImage(
      ledger,
      latestCfg.budget as ImageBudgetPolicyWithMax | undefined,
      policy,
      input.globalCfg.configPath,
      {
        executionAttempt: input.executionAttempt,
        category: "image_gen_journal",
        world: input.destination ?? "qqbot",
        itemId: (input.destination ?? "journal")+":"+dayDate,
        trigger: input.trigger ?? "idle_wakeup",
        attribution: { scope: "persona", personaId: safeId },
      },
      binding,
    );
    const { decision, reservedUnitCostUsd, expectedProvider, expectedModel } = reservation;
    if (!decision.allow || !decision.reservationId) {
      return {
        generated: false,
        costUsd: 0,
        skippedReason: decision.reason,
        budgetDecision: decision,
      };
    }

    const cleanPrompt = (input.imagePrompt || "").trim() || `Warm hand-painted Japanese storybook journal illustration: ${input.title}`;
    const finalPrompt = cleanPrompt.includes("NO text")
      ? cleanPrompt
      : `${cleanPrompt}. Warm hand-painted Japanese slice-of-life watercolor journal illustration, soft cozy lighting, NO text, NO watermark.`;

    let runOut: ImageGenRunResult;
    try {
      runOut = await runner({
        kind: "journal",
        prompt: finalPrompt,
        aspectRatio: "1:1",
        provider: expectedProvider,
        model: expectedModel,
        dataRoot: input.runtime?.dataRoot,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnNonFatal("world-asset-gen:journal-t2i-failed", "Penguin t2i failed");
      return {
        generated: false,
        costUsd: 0,
        skippedReason: `t2i_error:${msg}`,
        budgetDecision: decision,
      };
    }

    const actualCostUsd = settleImage(
      ledger,
      decision.reservationId,
      runOut,
      reservedUnitCostUsd,
      { provider: expectedProvider, model: expectedModel },
    );
    const journalsDir = path.resolve(input.personasDir, safeId, input.destination ?? "journals");
    if(input.destination && fs.existsSync(journalsDir)&&!fs.lstatSync(journalsDir).isDirectory()) throw Error("Unexpected moments directory");
    const fileName = `${dayDate}.png`;
    const destPath = path.resolve(journalsDir, fileName);
    if (!destPath.startsWith(journalsDir + path.sep)) {
      throw new Error("Invalid journal illustration destination path.");
    }

    let dims: { width: number; height: number; sizeBytes: number };
    try {
      dims = await postProcessJournalPng(runOut.pngBytes, destPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        generated: false,
        costUsd: 0,
        skippedReason: `image_postprocess_error:${msg}`,
        budgetDecision: decision,
      };
    }

    if (dims.sizeBytes >= MAX_QQ_IMAGE_BYTES) {
      fs.rmSync(destPath, { force: true });
      return {
        generated: false,
        costUsd: 0,
        skippedReason: "image_exceeds_qq_limit",
        budgetDecision: decision,
      };
    }

    return {
      generated: true,
      fileName,
      filePath: destPath,
      width: dims.width,
      height: dims.height,
      sizeBytes: dims.sizeBytes,
      costUsd: actualCostUsd,
      provider: runOut.provider,
      model: runOut.model,
      budgetDecision: decision,
    };
  });
}
