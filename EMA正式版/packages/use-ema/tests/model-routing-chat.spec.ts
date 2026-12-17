import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureEmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  EmaFormalPlugin,
  closeAllBudgetLedgers,
  closeAllKernelStores,
  createEmaFormalRoutes,
  createPersona,
  getOrCreateBudgetLedgerForPersona,
  getPersonaChatState,
  getPersonaModelConfig,
  resolvePenguinServerConnection,
  setDataRootOverride,
  setPersonaModelConfig,
  setPersonasDirOverride,
} from "../src/index.js";

describe("Model routing for studio chat, persona/model, and group chat", () => {
  let tmpRoot = "";
  let server: http.Server | null = null;
  let prevApiUrl: string | undefined;
  let prevApiToken: string | undefined;

  let cloudModelsEnabled = true;
  let expectedApiToken: string | null = null;
  let sessionSeq = 0;
  const createdSessions: Array<{
    sessionId: string;
    agentId: string;
    provider?: string;
    modelId?: string;
    approvalMode?: string;
  }> = [];
  const patchedSessions: Array<{ sessionId: string; body: Record<string, unknown> }> = [];
  const switchedSessions: Array<{ sessionId: string; provider?: string; modelId?: string }> = [];
  const capturedTasks: Array<{ sessionId: string; prompt: string }> = [];
  const sessionModels = new Map<string, { provider: string; modelId: string }>();

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-model-routing-"));
    setDataRootOverride(tmpRoot);
    prevApiUrl = process.env.PENGUIN_API_URL;
    prevApiToken = process.env.PENGUIN_API_TOKEN;

    const streams = new Map<string, http.ServerResponse>();
    server = http.createServer((req, res) => {
      const url = (req.url || "/").split("?")[0];
      let rawBody = "";
      req.on("data", (chunk) => {
        rawBody += chunk;
      });
      req.on("end", () => {
        if (
          req.method === "GET" &&
          (url === "/api/models" || /^\/api\/projects\/[^/]+\/models$/.test(url))
        ) {
          if (expectedApiToken && req.headers.authorization !== `Bearer ${expectedApiToken}`) {
            res.writeHead(401, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "Unauthorized" }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              providers: cloudModelsEnabled
                ? { "penguin-go": { apiKeyMasked: "pg-***" } }
                : {},
              models: cloudModelsEnabled
                ? [
                    {
                      provider: "penguin-go",
                      modelId: "gemini-4-neon",
                      displayName: "Gemini 4 Neon",
                    },
                    {
                      provider: "penguin-go",
                      modelId: "gemini-4-hydrogen",
                      displayName: "Gemini 4 Hydrogen",
                    },
                  ]
                : [],
            }),
          );
          return;
        }
        if (req.method === "POST" && /^\/api\/projects\/[^/]+\/agents$/.test(url)) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        const createSessMatch = /^\/api\/projects\/[^/]+\/agents\/([^/]+)\/sessions$/.exec(url);
        if (req.method === "POST" && createSessMatch) {
          sessionSeq += 1;
          const sessionId = `sess-route-${sessionSeq}`;
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          const provider = parsed.provider || "penguin-go";
          const modelId = parsed.modelId || "gemini-4-neon";
          sessionModels.set(sessionId, { provider, modelId });
          createdSessions.push({
            sessionId,
            agentId: decodeURIComponent(createSessMatch[1]),
            provider,
            modelId,
            approvalMode: parsed.approvalMode,
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              session: { sessionId, provider, modelId },
            }),
          );
          return;
        }
        const getSessMatch = /^\/api\/sessions\/([^/]+)$/.exec(url);
        if (req.method === "GET" && getSessMatch) {
          const sid = decodeURIComponent(getSessMatch[1]);
          const meta = sessionModels.get(sid);
          if (meta) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                session: {
                  sessionId: sid,
                  provider: meta.provider,
                  modelId: meta.modelId,
                  status: "idle",
                },
              }),
            );
          } else {
            res.writeHead(404, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "Not found" }));
          }
          return;
        }
        const switchMatch = /^\/api\/sessions\/([^/]+)\/switch-model$/.exec(url);
        if (req.method === "POST" && switchMatch) {
          const sid = decodeURIComponent(switchMatch[1]);
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          switchedSessions.push({
            sessionId: sid,
            provider: parsed.provider,
            modelId: parsed.modelId,
          });
          if (parsed.provider && parsed.modelId) {
            sessionModels.set(sid, { provider: parsed.provider, modelId: parsed.modelId });
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              sessionId: sid,
              switched: true,
              provider: parsed.provider || "penguin-go",
              modelId: parsed.modelId || "gemini-4-hydrogen",
            }),
          );
          return;
        }
        const patchMatch = /^\/api\/sessions\/([^/]+)$/.exec(url);
        if (req.method === "PATCH" && patchMatch) {
          const sid = decodeURIComponent(patchMatch[1]);
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          patchedSessions.push({ sessionId: sid, body: parsed });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        const streamMatch = /^\/api\/sessions\/([^/]+)\/stream$/.exec(url);
        if (req.method === "GET" && streamMatch) {
          const sid = decodeURIComponent(streamMatch[1]);
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache",
          });
          res.write('event: server_event\ndata: {"type":"task_state","state":"idle"}\n\n');
          streams.set(sid, res);
          return;
        }
        const taskMatch = /^\/api\/sessions\/([^/]+)\/tasks$/.exec(url);
        if (req.method === "POST" && taskMatch) {
          const sid = decodeURIComponent(taskMatch[1]);
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          const promptText = Array.isArray(parsed?.input)
            ? parsed.input
                .filter((x: any) => x?.type === "text" && typeof x.text === "string")
                .map((x: any) => x.text)
                .join("\n")
            : "";
          capturedTasks.push({ sessionId: sid, prompt: promptText });
          const sRes = streams.get(sid);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));

          setTimeout(() => {
            sRes?.write('event: server_event\ndata: {"type":"task_state","state":"running"}\n\n');
            const isGroupPrompt = promptText.includes("你在群聊中，只代表自己说话，不提及私聊。");
            const replyPayload = isGroupPrompt
              ? JSON.stringify({
                  reply: "云端群聊收到，我现在状态不错！",
                  action: "none",
                  intent: "",
                  recall: "",
                })
              : "<OS>用选定的云端模型认真回答</OS><Action>云端模型回复成功</Action>";
            sRes?.write(
              `data: ${JSON.stringify({
                origin: [],
                payload: {
                  type: "text",
                  role: "assistant",
                  text: replyPayload,
                },
              })}\n\n`,
            );
            sRes?.write(
              `data: ${JSON.stringify({
                origin: [],
                payload: {
                  type: "usage",
                  promptTokens: 120,
                  responseTokens: 24,
                  costUsd: 0.0002,
                },
              })}\n\n`,
            );
            sRes?.write('event: server_event\ndata: {"type":"task_state","state":"idle"}\n\n');
            sRes?.end();
          }, 10);
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
      });
    });

    await new Promise<void>((resolve) => {
      server!.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as { port: number };
    process.env.PENGUIN_API_URL = `http://127.0.0.1:${addr.port}`;
    process.env.PENGUIN_API_TOKEN = "mock-token";
  });

  beforeEach(() => {
    cloudModelsEnabled = true;
    expectedApiToken = null;
    createdSessions.length = 0;
    patchedSessions.length = 0;
    switchedSessions.length = 0;
    capturedTasks.length = 0;
    sessionModels.clear();
  });

  afterAll(async () => {
    closeAllKernelStores();
    closeAllBudgetLedgers();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    if (prevApiUrl === undefined) delete process.env.PENGUIN_API_URL;
    else process.env.PENGUIN_API_URL = prevApiUrl;
    if (prevApiToken === undefined) delete process.env.PENGUIN_API_TOKEN;
    else process.env.PENGUIN_API_TOKEN = prevApiToken;
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("exposes local option in GET /models without studioModel lock and sets recommended when cloud is empty", async () => {
    const dataRoot = fs.mkdtempSync(path.join(tmpRoot, "case-models-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    setPersonasDirOverride(cfg.personasDir);
    const localPrivate = vi.fn(async () => ({ success: true, reply: { text: "local" } }));

    const app = createEmaFormalRoutes({
      dataRoot,
      configPath: cfg.configPath,
      personasDir: cfg.personasDir,
      chat: { private: localPrivate },
    });

    const res1 = await app.request("/api/plugins/@local/ema-formal/models");
    expect(res1.status).toBe(200);
    const data1 = (await res1.json()) as any;
    expect(data1.studioModel).toBeUndefined();
    expect(data1.recommended?.modelId).toBe("gemini-4-neon");
    const localEntries = (data1.models as any[]).filter((m) => m.provider === "local");
    expect(localEntries).toHaveLength(1);
    expect(localEntries[0]).toMatchObject({
      provider: "local",
      modelId: "qwen3-4b-instruct-q4_k_m",
      displayName: "本地 Qwen3-4B · CUDA",
    });

    cloudModelsEnabled = false;
    const res2 = await app.request("/api/plugins/@local/ema-formal/models");
    expect(res2.status).toBe(200);
    const data2 = (await res2.json()) as any;
    expect(data2.studioModel).toBeUndefined();
    expect(data2.models).toHaveLength(1);
    expect(data2.recommended).toMatchObject({
      provider: "local",
      modelId: "qwen3-4b-instruct-q4_k_m",
      displayName: "本地 Qwen3-4B · CUDA",
    });
  });

  it("routes POST /persona/chat strictly by model-config.json (gemini-4-hydrogen), ignores stale local param, and only routes to local when switched or shortcut", async () => {
    const dataRoot = fs.mkdtempSync(path.join(tmpRoot, "case-routing-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    setPersonasDirOverride(cfg.personasDir);
    createPersona(
      { id: "atori_route", name: "Atori", summary: "温柔的机器人同伴" },
      cfg.personasDir,
      cfg,
    );
    setPersonaModelConfig(
      "atori_route",
      { provider: "penguin-go", modelId: "gemini-4-hydrogen" },
      cfg.personasDir,
    );

    const localPrivate = vi.fn(async (input: any) => ({
      success: true,
      reply: {
        id: "local-1",
        role: "companion",
        speaker: input.id,
        text: `LOCAL:${input.message}`,
        at: new Date().toISOString(),
      },
      replies: [],
    }));

    const app = createEmaFormalRoutes({
      dataRoot,
      configPath: cfg.configPath,
      personasDir: cfg.personasDir,
      chat: { private: localPrivate },
    });

    // 1. Configured penguin-go / gemini-4-hydrogen -> must call sendPersonaChatMessage, NOT localPrivate
    const cloudRes = await app.request("/api/plugins/@local/ema-formal/persona/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        message: "今天天气真好，想聊聊星星",
        requestId: "req-cloud-1",
      }),
    });
    expect(cloudRes.status).toBe(200);
    const cloudData = (await cloudRes.json()) as any;
    expect(cloudData.success).toBe(true);
    expect(cloudData.reply?.text).toBe("云端模型回复成功");
    expect(cloudData.model).toEqual({
      provider: "penguin-go",
      modelId: "gemini-4-hydrogen",
    });
    expect(localPrivate).not.toHaveBeenCalled();
    expect(createdSessions).toHaveLength(1);
    expect(createdSessions[0]).toMatchObject({
      provider: "penguin-go",
      modelId: "gemini-4-hydrogen",
    });
    expect(capturedTasks).toHaveLength(1);
    const routeSessionId = getPersonaChatState("atori_route", cfg.personasDir).worldRouteSessionId;
    expect(routeSessionId).toBe(createdSessions[0].sessionId);

    // 2. Stale frontend/request provider: "local" must NOT bypass configured cloud model-config.json
    const staleLocalRes = await app.request("/api/plugins/@local/ema-formal/persona/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        message: "用星光的话题聊聊",
        provider: "local",
        modelId: "qwen3-4b-instruct-q4_k_m",
        requestId: "req-stale-local",
      }),
    });
    expect(staleLocalRes.status).toBe(200);
    const staleLocalData = (await staleLocalRes.json()) as any;
    expect(staleLocalData.success).toBe(true);
    expect(staleLocalData.reply?.text).toBe("云端模型回复成功");
    expect(staleLocalData.model).toEqual({
      provider: "penguin-go",
      modelId: "gemini-4-hydrogen",
    });
    expect(localPrivate).not.toHaveBeenCalled();
    expect(capturedTasks).toHaveLength(2);

    // 2b. "记住了吗" must NOT be misclassified as local "记住：" shortcut
    const askRememberedRes = await app.request("/api/plugins/@local/ema-formal/persona/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        message: "记住了吗",
        requestId: "req-ask-remembered",
      }),
    });
    expect(askRememberedRes.status).toBe(200);
    const askRememberedData = (await askRememberedRes.json()) as any;
    expect(askRememberedData.reply?.text).toBe("云端模型回复成功");
    expect(localPrivate).not.toHaveBeenCalled();
    expect(capturedTasks).toHaveLength(3);
    expect(fs.existsSync(path.join(cfg.personasDir, "atori_route", "budget.sqlite"))).toBe(true);

    // 3. Zero-cost local shortcuts "/状态", "/帮助", "记住：..." -> route to localPrivate even when configured for cloud
    for (const [idx, shortcutMsg] of ["/状态", "/帮助", "记住：明天想喝乌龙茶"].entries()) {
      const shortcutRes = await app.request("/api/plugins/@local/ema-formal/persona/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "atori_route",
          message: shortcutMsg,
          requestId: `req-shortcut-${idx}`,
        }),
      });
      expect(shortcutRes.status).toBe(200);
    }
    expect(localPrivate).toHaveBeenCalledTimes(3);

    // 4. POST /persona/model rejects invalid models with 400 (strict validation preserved)
    const badCloudRes = await app.request("/api/plugins/@local/ema-formal/persona/model", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        provider: "penguin-go",
        modelId: "not-in-catalog",
      }),
    });
    expect(badCloudRes.status).toBe(400);

    const badLocalRes = await app.request("/api/plugins/@local/ema-formal/persona/model", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        provider: "local",
        modelId: "not-a-valid-local-gguf",
      }),
    });
    expect(badLocalRes.status).toBe(400);

    // 5. POST /persona/model switching to local skips Penguin switch-model & saves model-config.json
    const switchLocalRes = await app.request("/api/plugins/@local/ema-formal/persona/model", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        provider: "local",
        modelId: "qwen3-4b-instruct-q4_k_m",
      }),
    });
    expect(switchLocalRes.status).toBe(200);
    const switchLocalData = (await switchLocalRes.json()) as any;
    expect(switchLocalData.switchedSession).toBe(false);
    expect(switchLocalData.model).toEqual({
      provider: "local",
      modelId: "qwen3-4b-instruct-q4_k_m",
      source: "configured",
    });
    expect(switchedSessions).toHaveLength(0);
    expect(getPersonaModelConfig("atori_route", cfg.personasDir)).toMatchObject({
      provider: "local",
      modelId: "qwen3-4b-instruct-q4_k_m",
    });

    // GET /persona/model includes local in available.models and reflects configured local model
    const getModelRes = await app.request(
      "/api/plugins/@local/ema-formal/persona/model?id=atori_route",
    );
    expect(getModelRes.status).toBe(200);
    const getModelData = (await getModelRes.json()) as any;
    expect(getModelData.model).toEqual({
      provider: "local",
      modelId: "qwen3-4b-instruct-q4_k_m",
      source: "configured",
    });
    expect(
      (getModelData.available.models as any[]).some(
        (m) => m.provider === "local" && m.modelId === "qwen3-4b-instruct-q4_k_m",
      ),
    ).toBe(true);

    // 6. Now POST /persona/chat routes to localPrivate (even if stale cloud provider param is sent)
    const afterSwitchRes = await app.request("/api/plugins/@local/ema-formal/persona/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "atori_route",
        message: "切换本地后的第一句话",
        provider: "penguin-go",
        modelId: "gemini-4-hydrogen",
        requestId: "req-after-local-switch",
      }),
    });
    expect(afterSwitchRes.status).toBe(200);
    expect(localPrivate).toHaveBeenCalledTimes(4);
    expect(capturedTasks).toHaveLength(3);
  });

  it("routes EmaFormalPlugin chat.group to configured cloud model (gemini-4-hydrogen) with deny-all and public context", async () => {
    const dataRoot = fs.mkdtempSync(path.join(tmpRoot, "case-group-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    setPersonasDirOverride(cfg.personasDir);
    createPersona(
      { id: "sakana_group", name: "Sakana", summary: "喜欢观察海风的同伴" },
      cfg.personasDir,
      cfg,
    );
    setPersonaModelConfig(
      "sakana_group",
      { provider: "penguin-go", modelId: "gemini-4-hydrogen" },
      cfg.personasDir,
    );
    // Write private studio message to verify it never leaks into group prompt
    const chatStatePath = path.join(cfg.personasDir, "sakana_group", "chat-session.json");
    const chatState = getPersonaChatState("sakana_group", cfg.personasDir);
    chatState.messages.push({
      id: "priv-secret-1",
      role: "user",
      speaker: "player",
      text: "PRIVATE_STUDIO_SECRET_XYZ",
      at: new Date().toISOString(),
      world: "studio",
    });
    fs.writeFileSync(chatStatePath, JSON.stringify(chatState, null, 2));

    const effects: Array<() => void | Promise<void>> = [];
    const plugin = new EmaFormalPlugin();
    Object.assign(plugin, { paths: { root: dataRoot } });
    await plugin.setup({
      contributions: { personas: [], worlds: [] },
      effect: (fn: () => void | Promise<void>) => {
        effects.push(fn);
      },
    } as any);

    try {
      const groupRes = await plugin.routes.fetch(
        new Request("http://localhost/api/plugins/@local/ema-formal/group", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "grp-turn-1",
            text: "@sakana_group 晚上好呀",
            targets: ["sakana_group"],
          }),
        }),
      );
      expect(groupRes.status).toBe(200);
      const groupData = (await groupRes.json()) as any;
      expect(groupData.messages).toEqual([
        { from: "me", text: "@sakana_group 晚上好呀" },
        { from: "sakana_group", text: "云端群聊收到，我现在状态不错！" },
      ]);
      const groupSession = createdSessions.find((s) => s.modelId === "gemini-4-hydrogen");
      expect(groupSession).toBeDefined();
      expect(groupSession?.approvalMode).toBe("deny-all");
      expect(
        patchedSessions.some(
          (p) => p.sessionId === groupSession?.sessionId && p.body.approvalMode === "deny-all",
        ),
      ).toBe(true);
      const groupTask = capturedTasks.find((t) => t.sessionId === groupSession?.sessionId);
      expect(groupTask?.prompt).toContain("你在群聊中，只代表自己说话，不提及私聊。");
      expect(groupTask?.prompt).not.toContain("PRIVATE_STUDIO_SECRET_XYZ");
    } finally {
      for (const fn of effects.splice(0).reverse()) {
        await fn();
      }
    }
  });

  it("prefers fresh dataRoot/api-token over stale PENGUIN_API_TOKEN for loopback URLs so GET /models returns cloud models", async () => {
    const dataRoot = fs.mkdtempSync(path.join(tmpRoot, "case-fresh-token-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    setPersonasDirOverride(cfg.personasDir);
    fs.writeFileSync(path.join(dataRoot, "api-token"), "fresh-disk-token\n", "utf8");

    const savedToken = process.env.PENGUIN_API_TOKEN;
    const savedUrl = process.env.PENGUIN_API_URL;
    process.env.PENGUIN_API_TOKEN = "stale-env-token";
    expectedApiToken = "fresh-disk-token";

    try {
      // Loopback PENGUIN_API_URL (set by beforeAll) -> must override stale env token with disk api-token
      const conn = resolvePenguinServerConnection(dataRoot);
      expect(conn.token).toBe("fresh-disk-token");

      // Also verify loopback default fallback when PENGUIN_API_URL is unset
      delete process.env.PENGUIN_API_URL;
      const defaultConn = resolvePenguinServerConnection(dataRoot);
      expect(defaultConn.token).toBe("fresh-disk-token");
      process.env.PENGUIN_API_URL = savedUrl;

      const localPrivate = vi.fn(async () => ({ success: true, reply: { text: "local" } }));
      const app = createEmaFormalRoutes({
        dataRoot,
        configPath: cfg.configPath,
        personasDir: cfg.personasDir,
        chat: { private: localPrivate },
      });

      const modelsRes = await app.request("/api/plugins/@local/ema-formal/models");
      expect(modelsRes.status).toBe(200);
      const modelsData = (await modelsRes.json()) as any;
      const ids = (modelsData.models as Array<{ provider: string; modelId: string }>).map(
        (m) => `${m.provider}/${m.modelId}`,
      );
      expect(ids).toContain("penguin-go/gemini-4-hydrogen");
      expect(ids).toContain("penguin-go/gemini-4-neon");
      expect(ids[ids.length - 1]).toBe("local/qwen3-4b-instruct-q4_k_m");
    } finally {
      if (savedToken === undefined) delete process.env.PENGUIN_API_TOKEN;
      else process.env.PENGUIN_API_TOKEN = savedToken;
      if (savedUrl === undefined) delete process.env.PENGUIN_API_URL;
      else process.env.PENGUIN_API_URL = savedUrl;
    }
  });

  it("returns per-persona personaModels on GET /group & POST /group and routes/bills each persona independently", async () => {
    const dataRoot = fs.mkdtempSync(path.join(tmpRoot, "case-group-multi-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    setPersonasDirOverride(cfg.personasDir);
    createPersona(
      { id: "sakana_g1", name: "Sakana", summary: "喜欢海风" },
      cfg.personasDir,
      cfg,
    );
    createPersona(
      { id: "atori_g2", name: "Atori", summary: "温柔的机器人" },
      cfg.personasDir,
      cfg,
    );
    createPersona(
      { id: "local_g3", name: "LocalBot", summary: "本地陪伴" },
      cfg.personasDir,
      cfg,
    );
    setPersonaModelConfig(
      "sakana_g1",
      { provider: "penguin-go", modelId: "gemini-4-hydrogen" },
      cfg.personasDir,
    );
    setPersonaModelConfig(
      "atori_g2",
      { provider: "penguin-go", modelId: "gemini-4-neon" },
      cfg.personasDir,
    );
    setPersonaModelConfig(
      "local_g3",
      { provider: "local", modelId: "qwen3-4b-instruct-q4_k_m" },
      cfg.personasDir,
    );

    const effects: Array<() => void | Promise<void>> = [];
    const plugin = new EmaFormalPlugin();
    Object.assign(plugin, { paths: { root: dataRoot } });
    await plugin.setup({
      contributions: { personas: [], worlds: [] },
      effect: (fn: () => void | Promise<void>) => {
        effects.push(fn);
      },
    } as any);

    try {
      const getGroupRes = await plugin.routes.fetch(
        new Request("http://localhost/api/plugins/@local/ema-formal/group"),
      );
      expect(getGroupRes.status).toBe(200);
      const getGroupData = (await getGroupRes.json()) as any;
      expect(getGroupData.personaModels).toEqual({
        sakana_g1: {
          provider: "penguin-go",
          modelId: "gemini-4-hydrogen",
          displayName: "Gemini 4 Hydrogen",
          source: "configured",
        },
        atori_g2: {
          provider: "penguin-go",
          modelId: "gemini-4-neon",
          displayName: "Gemini 4 Neon",
          source: "configured",
        },
        local_g3: {
          provider: "local",
          modelId: "qwen3-4b-instruct-q4_k_m",
          displayName: "本地 Qwen3-4B · CUDA",
          source: "configured",
        },
      });

      const postGroupRes = await plugin.routes.fetch(
        new Request("http://localhost/api/plugins/@local/ema-formal/group", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "grp-multi-1",
            text: "@sakana_g1 @atori_g2 大家晚上好",
            targets: ["sakana_g1", "atori_g2"],
          }),
        }),
      );
      expect(postGroupRes.status).toBe(200);
      const postGroupData = (await postGroupRes.json()) as any;
      expect(postGroupData.messages).toEqual([
        { from: "me", text: "@sakana_g1 @atori_g2 大家晚上好" },
        { from: "sakana_g1", text: "云端群聊收到，我现在状态不错！" },
        { from: "atori_g2", text: "云端群聊收到，我现在状态不错！" },
      ]);
      expect(postGroupData.personaModels).toEqual(getGroupData.personaModels);

      const hydrogenSession = createdSessions.find((s) => s.modelId === "gemini-4-hydrogen");
      const neonSession = createdSessions.find((s) => s.modelId === "gemini-4-neon");
      expect(hydrogenSession).toBeDefined();
      expect(neonSession).toBeDefined();
      expect(hydrogenSession?.sessionId).not.toBe(neonSession?.sessionId);

      // Each persona has its own budget.sqlite ledger recording its own group submission
      const g1BudgetPath = path.join(cfg.personasDir, "sakana_g1", "budget.sqlite");
      const g2BudgetPath = path.join(cfg.personasDir, "atori_g2", "budget.sqlite");
      expect(fs.existsSync(g1BudgetPath)).toBe(true);
      expect(fs.existsSync(g2BudgetPath)).toBe(true);
      const g1Summary = getOrCreateBudgetLedgerForPersona("sakana_g1", cfg.personasDir)!.getSummary(
        cfg.budget,
      );
      const g2Summary = getOrCreateBudgetLedgerForPersona("atori_g2", cfg.personasDir)!.getSummary(
        cfg.budget,
      );
      expect(g1Summary.submissions.today).toBe(1);
      expect(g2Summary.submissions.today).toBe(1);
    } finally {
      for (const fn of effects.splice(0).reverse()) {
        await fn();
      }
    }
  });
});
