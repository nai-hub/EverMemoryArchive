import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  let rejectThinkingPatch = false;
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
                    { provider: "local", modelId: "retired-chat", displayName: "Legacy" },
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
          if (rejectThinkingPatch && parsed.thinkingLevel) {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "unsupported thinking level" }));
            return;
          }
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
    rejectThinkingPatch = false;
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

  it("exposes only Penguin models and does not fabricate a fallback for an empty catalog", async () => {
    const dataRoot = fs.mkdtempSync(path.join(tmpRoot, "case-models-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    setPersonasDirOverride(cfg.personasDir);
    const app = createEmaFormalRoutes({
      dataRoot,
      configPath: cfg.configPath,
      personasDir: cfg.personasDir,
    });

    const res1 = await app.request("/api/plugins/@local/ema-formal/models");
    expect(res1.status).toBe(200);
    const data1 = (await res1.json()) as any;
    expect(data1.studioModel).toBeUndefined();
    expect(data1.recommended?.modelId).toBe("gemini-4-neon");
    expect(data1.models.some((m: any) => m.provider === "local")).toBe(false);

    cloudModelsEnabled = false;
    const res2 = await app.request("/api/plugins/@local/ema-formal/models");
    expect(res2.status).toBe(200);
    const data2 = (await res2.json()) as any;
    expect(data2.studioModel).toBeUndefined();
    expect(data2.models).toEqual([]);
    expect(data2.recommended).toBeNull();
  });

  it("honors saved Penguin settings, keeps commands free and requires explicit migration of retired routes", async () => {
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

    const app = createEmaFormalRoutes({
      dataRoot,
      configPath: cfg.configPath,
      personasDir: cfg.personasDir,
    });

    // 1. Send through the saved Penguin session.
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
        modelId: "legacy",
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
    expect(capturedTasks).toHaveLength(3);
    expect(fs.existsSync(path.join(cfg.personasDir, "atori_route", "budget.sqlite"))).toBe(true);

    // 3. Built-in commands must remain free without any inference bridge.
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
    expect(capturedTasks).toHaveLength(3);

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

    const post = (endpoint: string, body: Record<string, unknown>) =>
      app.request(`/api/plugins/@local/ema-formal/persona/${endpoint}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
    const id = "atori_route";
    const penguin = { provider: "penguin-go", modelId: "gemini-4-hydrogen" };
    const retired = { provider: "local", modelId: "legacy" };
    const modelFile = path.join(cfg.personasDir, id, "model-config.json");
    const before = fs.readFileSync(modelFile, "utf8");
    expect((await post("model", { id, ...retired })).status).toBe(400);
    expect((await post("model", { id, ...penguin, lightProvider: " LOCAL ", lightModelId: "legacy" })).status).toBe(400);
    expect((await post("create", { id: "invalid_legacy", name: "旧配置", ...retired })).status).toBe(400);
    expect(() => createPersona({ id: "invalid_legacy", ...retired }, cfg.personasDir, cfg)).toThrow(/Penguin/);
    expect(fs.existsSync(path.join(cfg.personasDir, "invalid_legacy"))).toBe(false);
    expect(fs.readFileSync(modelFile, "utf8")).toBe(before);
    expect(switchedSessions).toHaveLength(0);

    // Old files are read-only until the user explicitly saves a replacement.
    const light = { lightProvider: "penguin-go", lightModelId: "gemini-4-neon" };
    const legacy = JSON.stringify({ ...retired, ...light, thinkingLevel: "high" });
    const read = async () => (await app.request(`/api/plugins/@local/ema-formal/persona/model?id=${id}`)).json() as Promise<any>;
    for (const modelId of ["", undefined]) {
      fs.writeFileSync(modelFile, JSON.stringify({ provider: "local", modelId }));
      expect(await read()).toMatchObject({ model: null, requiresModelSelection: true });
      expect((await post("chat", { id, ...penguin, message: "配置异常" })).status).toBe(409);
    }
    fs.writeFileSync(modelFile, legacy);
    const current = await read();
    expect(current).toMatchObject({ model: null, requiresModelSelection: true, thinkingLevel: "high" });
    expect(current.available.models.some((m: any) => m.provider === "local")).toBe(false);
    expect((await post("model", { id, thinkingLevel: "low" })).status).toBe(409);
    expect((await post("chat", { id, ...penguin, message: "不应切换模型" })).status).toBe(409);
    expect(capturedTasks).toHaveLength(3);
    expect(fs.readFileSync(modelFile, "utf8")).toBe(legacy);
    expect((await post("model", { id, ...penguin })).status).toBe(200);
    expect(getPersonaModelConfig(id, cfg.personasDir)).toMatchObject({ ...penguin, ...light, thinkingLevel: "high" });
    expect((await post("chat", { id, message: "重新选择后", requestId: "req-reselected" })).status).toBe(200);
    expect(capturedTasks).toHaveLength(4);
    // A rejected effort on a reused session must not submit a billable turn at stale effort.
    rejectThinkingPatch = true;
    expect((await post("chat", { id, message: "不支持的强度", requestId: "req-bad-patch" })).status).toBeGreaterThanOrEqual(400);
    expect(capturedTasks).toHaveLength(4);
    rejectThinkingPatch = false;

    fs.writeFileSync(modelFile, JSON.stringify({ ...penguin, lightProvider: "local", lightModelId: "legacy" }));
    expect(await read()).toMatchObject({ lightModel: null, requiresLightModelSelection: true });
    expect((await post("model", { id, ...penguin })).status).toBe(409);
    expect((await post("model", { id, lightMode: "auto" })).status).toBe(200);
    expect(getPersonaModelConfig(id, cfg.personasDir)?.lightProvider).toBeUndefined();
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

      const app = createEmaFormalRoutes({
        dataRoot,
        configPath: cfg.configPath,
        personasDir: cfg.personasDir,
      });

      const modelsRes = await app.request("/api/plugins/@local/ema-formal/models");
      expect(modelsRes.status).toBe(200);
      const modelsData = (await modelsRes.json()) as any;
      const ids = (modelsData.models as Array<{ provider: string; modelId: string }>).map(
        (m) => `${m.provider}/${m.modelId}`,
      );
      expect(ids).toContain("penguin-go/gemini-4-hydrogen");
      expect(ids).toContain("penguin-go/gemini-4-neon");
      expect(ids.some(id => id.startsWith("local/"))).toBe(false);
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
      { provider: "penguin-go", modelId: "gemini-4-hydrogen", thinkingLevel: "xhigh" },
      cfg.personasDir,
    );
    setPersonaModelConfig(
      "atori_g2",
      { provider: "penguin-go", modelId: "gemini-4-neon" },
      cfg.personasDir,
    );
    fs.writeFileSync(path.join(cfg.personasDir, "local_g3", "model-config.json"),
      JSON.stringify({ provider: "local", modelId: "legacy" }));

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
      });

      const postGroupRes = await plugin.routes.fetch(
        new Request("http://localhost/api/plugins/@local/ema-formal/group", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "grp-multi-1",
            text: "@sakana_g1 @atori_g2 大家晚上好",
            targets: ["sakana_g1", "atori_g2", "local_g3"],
          }),
        }),
      );
      expect(postGroupRes.status).toBe(200);
      const postGroupData = (await postGroupRes.json()) as any;
      expect(postGroupData.messages).toEqual([
        { from: "me", text: "@sakana_g1 @atori_g2 大家晚上好" },
        { from: "sakana_g1", text: "云端群聊收到，我现在状态不错！" },
        { from: "atori_g2", text: "云端群聊收到，我现在状态不错！" },
        { from: "local_g3", text: expect.stringContaining("Penguin") },
      ]);
      expect(postGroupData.personaModels).toEqual(getGroupData.personaModels);

      const hydrogenSession = createdSessions.find((s) => s.modelId === "gemini-4-hydrogen");
      const neonSession = createdSessions.find((s) => s.modelId === "gemini-4-neon");
      expect(hydrogenSession).toBeDefined();
      expect(neonSession).toBeDefined();
      expect(hydrogenSession?.sessionId).not.toBe(neonSession?.sessionId);
      expect(patchedSessions.find(p => p.sessionId === hydrogenSession?.sessionId)?.body.thinkingLevel).toBe("xhigh");
      expect(patchedSessions.find(p => p.sessionId === neonSession?.sessionId)?.body.thinkingLevel).toBe("low");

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
      expect(capturedTasks).toHaveLength(2);
      expect(getOrCreateBudgetLedgerForPersona("local_g3", cfg.personasDir)!.getSummary(cfg.budget).submissions.today).toBe(0);
    } finally {
      for (const fn of effects.splice(0).reverse()) {
        await fn();
      }
    }
  });
});
