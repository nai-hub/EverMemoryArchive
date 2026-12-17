import { handleMoments } from "./services/moments.js";
import {
  checkRequest,
  contextFor,
  lifeView,
  groupChat,
  LivingError,
  type LivingChat,
} from "./services/living.js";
/**
 * Hono HTTP router mounting the EMA Companion Studio API under
 * `/api/plugins/@local/ema-formal`.
 */

import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import {
  EMA_ROUTER_MAX_BODY_BYTES,
  PayloadTooLargeError,
  readRequestBytesBounded,
  type KernelInvalidationHint,
} from "@prism-shadow/EverMemoryArchive";
import {
  getOrCreateKernelStore,
  getPersonaModelConfig,
  handleWorkbenchRequest,
  listAvailableChatModels,
  resolveEmaConfig,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "./module.js";
import { resolveWorldAssetsRoot } from "./routes/kernel-world.js";
import { resolveTargetPersonaId } from "./services/persona-store.js";
import { resolveCustomAssetsRoot } from "./services/world-asset-gen.js";

export interface EmaFormalRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
  chat?: LivingChat;
  onRosterChange?: () => void;
}

const ASSET_CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const LOCAL_CHAT_MODEL = {
  provider: "local",
  modelId: "qwen3-4b-instruct-q4_k_m",
  displayName: "本地 Qwen3-4B · CUDA",
  configured: true,
} as const;

const LOCAL_SHORTCUT_RE = /^(?:\/?(?:状态|帮助)$|(?:请)?记住(?!了?[吗么])[：:，,\s]*.+$)/u;

const BILIBILI_WRITE_ACTION_RE =
  /^\/world\/bilibili\/actions\/(?:comment|dynamic|dm|post|reply|like|danmaku)(?:$|[./])/i;

export function createEmaFormalRoutes(deps: EmaFormalRoutesDeps = {}): Hono {
  const app = new Hono();
  app.all("*", async (c) => {
    const reqUrl = new URL(c.req.url);
    const prefix = "/api/plugins/@local/ema-formal";
    const rawSubPath = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length) || "/"
      : c.req.path || "/";
    let subPath = rawSubPath;
    try {
      subPath = decodeURIComponent(rawSubPath).replace(/\/+/g, "/");
    } catch {
      return c.json({ error: "Malformed request path encoding." }, 400);
    }

    // Static world-assets serving with strict traversal & symlink confinement
    if (c.req.method === "GET" && subPath.startsWith("/assets/")) {
      const rawRel = rawSubPath.startsWith("/assets/") ? rawSubPath.slice("/assets/".length) : "";
      const rel = subPath.slice("/assets/".length);
      if (
        !rel ||
        rawRel.startsWith("/") ||
        rel.startsWith("/") ||
        rel.includes("\\") ||
        rel.includes("\0")
      ) {
        return c.json({ error: "Invalid asset path." }, 400);
      }
      const segments = rel.split("/");
      if (segments.some((seg) => seg === "." || seg === ".." || seg === "")) {
        return c.json({ error: "Forbidden asset path." }, 403);
      }
      const rootsToTry: Array<{ dir: string; custom: boolean }> = [];
      try {
        const cfg = resolveEmaConfig(deps);
        const customRoot = resolveCustomAssetsRoot(cfg);
        if (fs.existsSync(customRoot)) {
          rootsToTry.push({ dir: customRoot, custom: true });
        }
      } catch {
        // fallback cleanly to built-in assetsRoot
      }
      const assetsRoot = resolveWorldAssetsRoot();
      if (assetsRoot) {
        rootsToTry.push({ dir: assetsRoot, custom: false });
      }
      if (rootsToTry.length === 0) {
        return c.json({ error: "World assets directory not found." }, 404);
      }

      for (const entry of rootsToTry) {
        let realRoot: string;
        try {
          realRoot = fs.realpathSync(entry.dir);
        } catch {
          continue;
        }
        const candidate = path.resolve(realRoot, rel);
        let stat: fs.Stats;
        let realCandidate: string;
        try {
          stat = fs.statSync(candidate);
          realCandidate = fs.realpathSync(candidate);
        } catch {
          continue;
        }
        if (!realCandidate.startsWith(realRoot + path.sep)) {
          return c.json({ error: "Forbidden asset path." }, 403);
        }
        if (!stat.isFile()) {
          continue;
        }
        const ext = path.extname(realCandidate).toLowerCase();
        const contentType = ASSET_CONTENT_TYPES[ext] ?? "application/octet-stream";
        const bytes = fs.readFileSync(realCandidate);
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            "content-type": contentType,
            "cache-control": entry.custom ? "no-cache" : "public, max-age=3600",
          },
        });
      }
      return c.json({ error: "Asset not found." }, 404);
    }

    // S3-PK-6 Invalidation-only SSE stream (ZERO private memory/message text!)
    if (c.req.method === "GET" && subPath === "/kernel/stream") {
      const effectiveCfg = resolveEmaConfig(deps);
      const kernelStore = getOrCreateKernelStore(effectiveCfg);
      if (kernelStore.isKillSwitchDisabled("sse")) {
        return c.json({ ok: false, error: "KILL_SWITCH_ACTIVE:sse" }, 503);
      }

      const encoder = new TextEncoder();
      let closed = false;
      let unsubscribe: (() => void) | null = null;
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (unsubscribe) {
          try {
            unsubscribe();
          } catch {
            // ignore
          }
          unsubscribe = null;
        }
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
      };

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const safeEnqueue = (chunk: string) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(chunk));
            } catch {
              cleanup();
            }
          };

          safeEnqueue("retry: 3000\n\n");

          unsubscribe = kernelStore.onInvalidate((hint: KernelInvalidationHint) => {
            const payload = {
              personaId: hint.personaId,
              revision: hint.revision,
              factToken: hint.factToken,
              reason: hint.reason,
            };
            safeEnqueue(`event: invalidate\ndata: ${JSON.stringify(payload)}\n\n`);
          });

          keepaliveTimer = setInterval(() => {
            safeEnqueue(": keepalive\n\n");
          }, 15_000);
          if (typeof (keepaliveTimer as { unref?: () => void }).unref === "function") {
            (keepaliveTimer as { unref: () => void }).unref();
          }

          const abortSignal = c.req.raw?.signal;
          if (abortSignal) {
            if (abortSignal.aborted) {
              cleanup();
              try {
                controller.close();
              } catch {
                // ignore
              }
            } else {
              abortSignal.addEventListener(
                "abort",
                () => {
                  cleanup();
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                },
                { once: true },
              );
            }
          }
        },
        cancel() {
          cleanup();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        },
      });
    }

    // S3-PK-6 / S4-A Fail-closed HTTP edge guard for Bilibili write endpoints
    if (
      c.req.method !== "GET" &&
      c.req.method !== "HEAD" &&
      BILIBILI_WRITE_ACTION_RE.test(subPath)
    ) {
      const effectiveCfg = resolveEmaConfig(deps);
      const kernelStore = getOrCreateKernelStore(effectiveCfg);
      if (kernelStore.isKillSwitchDisabled("bilibili_write")) {
        return c.json({ ok: false, error: "KILL_SWITCH_ACTIVE:bilibili_write" }, 403);
      }
    }

    // Pass /world/* requests directly to the in-process SharedWorldHub Hono app so
    // exact raw body bytes, signature headers (e.g. X-Signature-Ed25519), and streaming
    // responses are preserved without JSON re-serialization.
    if (deps.worldHub && (subPath === "/world" || subPath.startsWith("/world/"))) {
      const targetUrl = new URL(`${subPath}${reqUrl.search}`, reqUrl.origin);
      let targetHub = deps.worldHub;
      const actor = reqUrl.searchParams.get("personaId");
      const wid = subPath.split("/")[2];
      if (deps.personaWorlds && /^\/world\/qqbot\/actions\/(probe|reconfigure)/i.test(subPath))
        return c.json({ error: "请在角色的外部世界设置中配置机器人" }, 403);
      if (actor !== null && ["web", "channel", "qqbot", "bilibili"].includes(wid)) {
        if (
          reqUrl.searchParams.getAll("personaId").length !== 1 ||
          !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(actor)
        )
          return c.json({ error: "角色无效" }, 400);
        if (/^\/world\/qqbot\/actions\/(probe|reconfigure)/i.test(subPath))
          return c.json({ error: "请在外部世界设置中配置机器人" }, 403);
        const scoped = await deps.personaWorlds?.hubFor(actor, wid);
        if (!scoped) return c.json({ error: "该角色尚未连接此外部世界" }, 404);
        targetHub = scoped;
        targetUrl.searchParams.delete("personaId");
      }
      const rawReq = c.req.raw;
      const hasBody = rawReq.method !== "GET" && rawReq.method !== "HEAD";
      let bodyBytes: Uint8Array | undefined;
      if (hasBody) {
        try {
          bodyBytes = await readRequestBytesBounded(rawReq, EMA_ROUTER_MAX_BODY_BYTES);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            return c.json({ error: "Payload too large." }, 413);
          }
          throw err;
        }
      }
      const forwarded = new Request(targetUrl.toString(), {
        method: rawReq.method,
        headers: rawReq.headers,
        body: bodyBytes ? Buffer.from(bodyBytes) : undefined,
      });
      return await targetHub.router.app.fetch(forwarded);
    }

    const query: Record<string, string> = {};
    for (const [k, v] of reqUrl.searchParams.entries()) {
      query[k] = v;
    }

    // A path-bound request can never fall through to the shared legacy config,
    // even if an embedding host removes query parameters.
    const bound = /^\/personas\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})\/world-config$/.exec(subPath);
    if (bound || subPath === "/world-config") {
      c.header("Cache-Control", "private, no-store");
      if (reqUrl.searchParams.getAll("personaId").length > 1 ||
          (bound && query.personaId !== undefined && query.personaId !== bound[1]))
        return c.json({ error: "角色与渠道不匹配。" }, 400);
      if (bound) {
        query.personaId = bound[1];
        subPath = "/world-config";
      }
    }

    let body: unknown = undefined;
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      let bodyBytes: Uint8Array;
      try {
        bodyBytes = await readRequestBytesBounded(c.req.raw, EMA_ROUTER_MAX_BODY_BYTES);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          return c.json({ error: "Payload too large." }, 413);
        }
        throw err;
      }
      const raw = Buffer.from(bodyBytes).toString("utf8");
      if (raw.trim().length > 0) {
        try {
          body = JSON.parse(raw);
        } catch {
          return c.json({ error: "Request body must be valid JSON." }, 400);
        }
      }
    }

    let forwardBody: unknown = body;
    try {
      if (subPath === "/moments" || subPath === "/moments/image") {
        return await handleMoments(
          resolveEmaConfig(deps),
          subPath,
          c.req.method,
          query,
          body,
          deps,
        );
      }
      if (subPath === "/life" || subPath === "/group") {
        if (!["GET", "POST"].includes(c.req.method))
          return c.json({ error: "请求方法无效。" }, 405);
        if (c.req.method === "POST") checkRequest(body);
        const cfg = resolveEmaConfig(deps);
        c.header("Cache-Control", "no-store");
        return c.json(
          subPath === "/life"
            ? lifeView(cfg, body)
            : await groupChat(cfg, deps.chat ?? {}, body, deps),
        );
      }
      const input = body as any;
      if (
        subPath === "/persona/chat" &&
        c.req.method === "POST" &&
        !input?.reset &&
        input?.action !== "reset"
      ) {
        const cfg = resolveEmaConfig(deps);
        const rawMsg =
          typeof input?.message === "string"
            ? input.message
            : typeof input?.text === "string"
              ? input.text
              : "";
        const msg = rawMsg.trim();
        const requestedProvider =
          typeof input?.provider === "string" ? input.provider.trim() : "";
        let configuredProvider = "";
        let resolvedTargetId: string | null = null;
        try {
          resolvedTargetId = resolveTargetPersonaId(
            typeof input?.id === "string" ? input.id : undefined,
            cfg.personasDir,
          );
          const targetId = resolvedTargetId;
          if (targetId) {
            configuredProvider =
              getPersonaModelConfig(targetId, cfg.personasDir)?.provider?.trim() || "";
          }
        } catch {
          configuredProvider = "";
        }

        let useLocalPrivate = false;
        if (deps.chat?.private) {
          if (LOCAL_SHORTCUT_RE.test(msg)) {
            useLocalPrivate = true;
          } else if (configuredProvider === LOCAL_CHAT_MODEL.provider) {
            useLocalPrivate = true;
          } else if (configuredProvider) {
            useLocalPrivate = false;
          } else if (requestedProvider === LOCAL_CHAT_MODEL.provider) {
            useLocalPrivate = true;
          } else {
            const projectId =
              (typeof input?.projectId === "string" ? input.projectId.trim() : "") ||
              "default_project";
            const available = await listAvailableChatModels(deps, projectId);
            if (available.models.length === 0) {
              useLocalPrivate = true;
            }
          }
        }

        if (useLocalPrivate && deps.chat?.private) {
          const localInput = {
            ...input,
            ...(resolvedTargetId && !input?.id ? { id: resolvedTargetId } : {}),
            ...(msg && typeof input?.message !== "string" ? { message: msg } : {}),
          };
          checkRequest(localInput);
          const context = contextFor(cfg, localInput.id, localInput.requestId);
          return c.json((await deps.chat.private(localInput, context)) as object);
        }

        if (
          configuredProvider &&
          configuredProvider !== LOCAL_CHAT_MODEL.provider &&
          input &&
          typeof input === "object" &&
          !Array.isArray(input)
        ) {
          const { provider: _p, modelId: _m, ...rest } = input as Record<string, unknown>;
          forwardBody = rest;
        }
      }
    } catch (e) {
      return c.json(
        {
          error:
            e instanceof LivingError || (e instanceof Error && e.constructor.name === "ChatError")
              ? e.message
              : "暂时无法读取角色或本地模型。",
        },
        400,
      );
    }
    const res = await handleWorkbenchRequest(
      {
        method: c.req.method,
        path: subPath,
        query,
        body: forwardBody,
      },
      deps.host,
      deps,
    );

    const status = (res.status ?? 200) as 200;
    if (
      deps.chat?.private &&
      status === 200 &&
      c.req.method === "GET" &&
      res.body &&
      typeof res.body === "object"
    ) {
      if (subPath === "/models") {
        const bodyObj = res.body as {
          models?: Array<{ provider?: string; modelId?: string; displayName?: string; configured?: boolean }>;
          recommended?: unknown;
          [k: string]: unknown;
        };
        const existingModels = Array.isArray(bodyObj.models) ? [...bodyObj.models] : [];
        const hasLocal = existingModels.some(
          (m) =>
            m?.provider === LOCAL_CHAT_MODEL.provider &&
            m?.modelId === LOCAL_CHAT_MODEL.modelId,
        );
        const nextModels = hasLocal
          ? existingModels
          : [...existingModels, { ...LOCAL_CHAT_MODEL }];
        const nextRecommended =
          existingModels.length === 0 && !bodyObj.recommended
            ? { ...LOCAL_CHAT_MODEL }
            : bodyObj.recommended;
        return c.json({
          ...bodyObj,
          models: nextModels,
          recommended: nextRecommended,
        });
      }
      if (subPath === "/persona/model") {
        const bodyObj = res.body as {
          personaId?: string;
          model?: { provider?: string; modelId?: string; source?: string };
          available?: {
            models?: Array<{ provider?: string; modelId?: string; displayName?: string; configured?: boolean }>;
            recommended?: unknown;
            [k: string]: unknown;
          };
          [k: string]: unknown;
        };
        const available =
          bodyObj.available && typeof bodyObj.available === "object"
            ? { ...bodyObj.available }
            : {};
        const existingModels = Array.isArray(available.models) ? [...available.models] : [];
        const hasLocal = existingModels.some(
          (m) =>
            m?.provider === LOCAL_CHAT_MODEL.provider &&
            m?.modelId === LOCAL_CHAT_MODEL.modelId,
        );
        available.models = hasLocal
          ? existingModels
          : [...existingModels, { ...LOCAL_CHAT_MODEL }];
        if (existingModels.length === 0 && !available.recommended) {
          available.recommended = { ...LOCAL_CHAT_MODEL };
        }
        let nextModel = bodyObj.model;
        if (typeof bodyObj.personaId === "string" && bodyObj.personaId.trim()) {
          try {
            const cfg = resolveEmaConfig(deps);
            const configured = getPersonaModelConfig(bodyObj.personaId, cfg.personasDir);
            if (configured?.provider === LOCAL_CHAT_MODEL.provider && configured.modelId) {
              nextModel = {
                provider: LOCAL_CHAT_MODEL.provider,
                modelId: configured.modelId,
                source: "configured",
              };
            }
          } catch {
            // ignore
          }
        }
        return c.json({
          ...bodyObj,
          model: nextModel,
          available,
        });
      }
    }
    if (
      status < 300 &&
      c.req.method === "POST" &&
      [
        "/persona/create",
        "/persona/import",
        "/kernel/actor-enabled",
        "/kernel/life-rhythm",
      ].includes(subPath)
    )
      deps.onRosterChange?.();
    if (res.bytes !== undefined) {
      return new Response(new Uint8Array(res.bytes), {
        status,
        headers: res.headers,
      });
    }
    if (res.headers) {
      for (const [k, v] of Object.entries(res.headers)) {
        c.header(k, v);
      }
    }
    return c.json(res.body ?? {}, status);
  });

  return app;
}

export const createUseEmaRoutes = createEmaFormalRoutes;
export type UseEmaRoutesDeps = EmaFormalRoutesDeps;
