import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SimpleEmaInputBatcher,
  SimpleEmaRouter,
  SqliteWorldStore,
  ensureEmaGlobalConfig,
  updateEmaWorldConfig,
  validateOutboundRealityClaims,
  type EmaCtx,
  type EmaTtsSynthesizer,
  type WebOutboundEvent,
} from "@prism-shadow/EverMemoryArchive";
import {
  QQBotOutboundClaimBlockedError,
  createQQBotRestClient,
  createQQBotTokenManager,
  createQQBotWorld,
} from "@local/ema-formal-world-qqbot";
import {
  EmaFormalPlugin,
  closeAllKernelStores,
  getOrCreateKernelStore,
  setDataRootOverride,
  setPersonasDirOverride,
} from "../src/index.js";

const BASE_SNAPSHOT = {
  places: [
    { placeId: "home-living-room", name: "客厅", isPrivate: false },
    { placeId: "study-desk", name: "书房与书桌", isPrivate: false },
    { placeId: "balcony", name: "阳台", isPrivate: false },
  ],
  currentLocation: { placeId: "home-living-room", name: "客厅" },
  currentLocationId: "home-living-room",
  objects: [{ objectId: "obj:window-plant", name: "窗台绿植", placeId: "home-living-room" }],
  allPublicObjects: [
    { objectId: "obj:window-plant", name: "窗台绿植", placeId: "home-living-room" },
    { objectId: "obj:short-story-book", name: "短篇书", placeId: "study-desk" },
  ],
  todayEvents: [],
  recentEvents: [],
};

describe("S5-A Package A Wave 2: 渠道 / WebWorld / WorldHub 路由出口守卫 (P1-2 & S5-AS-007)", () => {
  const cleanupDirs: string[] = [];
  const cleanupStores: SqliteWorldStore[] = [];

  afterEach(() => {
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    while (cleanupStores.length > 0) {
      try {
        cleanupStores.pop()!.close();
      } catch {
        // ignore
      }
    }
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop()!;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  function createMockRestAndCounters() {
    let restSendCalls = 0;
    let restUploadCalls = 0;
    let ttsSynthesizeCalls = 0;

    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("getAppAccessToken")) {
        return new Response(JSON.stringify({ access_token: "tok-mock", expires_in: 7200 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (u.endsWith("/files")) {
        restUploadCalls += 1;
        return new Response(JSON.stringify({ file_info: `file-info-${restUploadCalls}` }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      restSendCalls += 1;
      return new Response(
        JSON.stringify({ id: `qq_out_${restSendCalls}`, timestamp: Date.now() }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const auth = createQQBotTokenManager({
      appId: "1020001",
      appSecret: "mock-secret-value",
      fetchImpl: mockFetch,
    });
    const rest = createQQBotRestClient({ auth, fetchImpl: mockFetch });

    const ttsSynthesizer: EmaTtsSynthesizer = {
      isConfigured: true,
      getPublicStatus: () => ({
        enabled: true,
        configured: true,
        provider: "minimax",
        model: "speech-mock",
        voiceId: "voice-mock",
        allowOfficialTags: false,
        maxChars: 300,
      }),
      synthesize: async ({ text }) => {
        ttsSynthesizeCalls += 1;
        return {
          bytes: Buffer.from("SILK_MOCK_AUDIO"),
          mimeType: "audio/silk",
          fileName: "reply.silk",
          durationMs: 1200,
          sanitizedText: text,
          provider: "minimax",
        };
      },
    };

    return {
      rest,
      ttsSynthesizer,
      getRestSendCalls: () => restSendCalls,
      getRestUploadCalls: () => restUploadCalls,
      getTtsSynthesizeCalls: () => ttsSynthesizeCalls,
    };
  }

  it("blocks ungrounded claims in QQBotWorld replyToChannel (text, voiceText, attachment caption/description) and interact() with 0 TTS, 0 REST, 0 quota consumption, and keeps non-EMA QQBot zero-regression", async () => {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    cleanupStores.push(store);
    const mocks = createMockRestAndCounters();
    const nowMs = 1_760_000_000_000;
    const channelId = "qqbot:c2c:user_001";

    // Seed passive reply window so any send attempt would normally consume it
    store.recordReplyWindow(channelId, "inbound_msg_1", nowMs, 60 * 60 * 1000);

    const qqWorld = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1020001",
        appSecret: "mock-secret-value",
        transport: "passive",
        sandbox: false,
        defaultPersona: "atori",
        proactiveDailyLimit: 1,
      },
      store,
      rest: mocks.rest,
      ttsSynthesizer: mocks.ttsSynthesizer,
      now: () => nowMs,
      importedPersonas: ["atori"],
      outboundClaimValidator: (req) => {
        if (!req.targetPersona) return null;
        return validateOutboundRealityClaims({
          text: req.text,
          mode: req.mode,
          snapshot: BASE_SNAPSHOT,
        });
      },
    });

    // 1. Text claim rejected BEFORE quota/window/REST
    await expect(
      qqWorld.replyToChannel(channelId, "我已经到菜市场买回新鲜三文鱼啦！"),
    ).rejects.toThrowError(QQBotOutboundClaimBlockedError);
    expect(mocks.getRestSendCalls()).toBe(0);
    expect(mocks.getTtsSynthesizeCalls()).toBe(0);
    expect(store.readRecent(channelId, 20)).toHaveLength(0);
    expect(store.getActiveReplyWindow(channelId, nowMs)?.msgId).toBe("inbound_msg_1");

    // 2. VoiceText claim rejected BEFORE TTS & passive window consumption
    await expect(
      qqWorld.replyToChannel(channelId, "", {
        voiceText: "厨房里有新鲜三文鱼，我已经买好啦。",
      }),
    ).rejects.toThrowError(QQBotOutboundClaimBlockedError);
    expect(mocks.getTtsSynthesizeCalls()).toBe(0);
    expect(mocks.getRestSendCalls()).toBe(0);
    expect(store.readRecent(channelId, 20)).toHaveLength(0);
    expect(store.getActiveReplyWindow(channelId, nowMs)?.msgId).toBe("inbound_msg_1");

    // 3. Attachment caption / description claim rejected BEFORE media upload & REST
    await expect(
      qqWorld.replyToChannel(channelId, "看我拍的照片", {
        attachment: {
          kind: "image",
          url: "https://example.com/salmon.jpg",
          caption: "刚在海鲜市场买到的三文鱼",
        } as any,
      }),
    ).rejects.toThrowError(QQBotOutboundClaimBlockedError);
    expect(mocks.getRestUploadCalls()).toBe(0);
    expect(mocks.getRestSendCalls()).toBe(0);
    expect(store.readRecent(channelId, 20)).toHaveLength(0);

    // 4. Proactive text claim rejected BEFORE reserveDailyQuota
    const nonPassiveChannel = "qqbot:c2c:user_proactive";
    await expect(
      qqWorld.replyToChannel(nonPassiveChannel, "我已经到海鲜市场买回三文鱼了！", {
        proactive: true,
      }),
    ).rejects.toThrowError(QQBotOutboundClaimBlockedError);
    expect(mocks.getRestSendCalls()).toBe(0);
    // Verify proactive daily quota (limit=1) was NOT consumed by the blocked call:
    // an allowed proactive wish still succeeds, and only a subsequent proactive send hits the daily limit.
    const allowedProactiveRes = await qqWorld.replyToChannel(
      nonPassiveChannel,
      "好想吃三文鱼啊，可惜不知道哪里能买。",
      { proactive: true },
    );
    expect(allowedProactiveRes.mode).toBe("proactive");
    expect(mocks.getRestSendCalls()).toBe(1);
    await expect(
      qqWorld.replyToChannel(nonPassiveChannel, "今天天气真好呀。", { proactive: true }),
    ).rejects.toThrow(/Proactive daily quota/);
    expect(mocks.getRestSendCalls()).toBe(1);

    // 5. interact() synchronously rejects ungrounded claims before invoking replyToChannel
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const ctx: EmaCtx = {
      router,
      inputBatcher: batcher,
      registry: { register: () => ({ dispose: () => {} }), get: () => undefined, list: () => [] },
    };
    expect(() =>
      qqWorld.interact(
        ctx,
        { id: "actor:atori", name: "亚托莉", session: "s-1", agentId: "atori" },
        "message.post",
        {
          channelId,
          message: "我已经把短篇书放到阳台了。",
        },
      ),
    ).toThrowError(QQBotOutboundClaimBlockedError);
    expect(mocks.getRestSendCalls()).toBe(1);
    expect(store.readRecent(channelId, 20)).toHaveLength(0);

    // 6. Subjective wish on EMA-bound session passes and consumes passive window normally
    const okRes = await qqWorld.replyToChannel(
      channelId,
      "好想吃三文鱼啊，可惜不知道哪里能买。",
    );
    expect(okRes.mode).toBe("passive");
    expect(mocks.getRestSendCalls()).toBe(2);
    expect(store.readRecent(channelId, 20)).toHaveLength(1);

    // 7. Standalone non-EMA QQBotWorld (no validator / unbound) preserves zero-regression behavior
    const standaloneStore = SqliteWorldStore.open(":memory:", "qqbot");
    cleanupStores.push(standaloneStore);
    const standaloneMocks = createMockRestAndCounters();
    standaloneStore.recordReplyWindow("qqbot:c2c:standalone", "m_standalone", nowMs, 60 * 60 * 1000);
    const standaloneWorld = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1020001",
        appSecret: "mock-secret-value",
        transport: "passive",
        sandbox: false,
      },
      store: standaloneStore,
      rest: standaloneMocks.rest,
      now: () => nowMs,
    });
    const standaloneRes = await standaloneWorld.replyToChannel(
      "qqbot:c2c:standalone",
      "我已经到菜市场买回三文鱼啦！",
    );
    expect(standaloneRes.mode).toBe("passive");
    expect(standaloneMocks.getRestSendCalls()).toBe(1);
    batcher.dispose();
  });

  it("enforces WorldHub exit guard across /world/qqbot/actions/message.post, /world/web/actions/message.post, WebWorld SSE, and /world/kernel/*", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-formal-s5-exit-gate-"));
    cleanupDirs.push(tmpRoot);
    setDataRootOverride(tmpRoot);

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    updateEmaWorldConfig(cfg.configPath, (world) => {
      world.installed = ["qqbot"];
      world.bindings = { qqbot: "atori", web: "atori" };
      world.qqbot = {
        dbPath: path.join(cfg.world.dataDir, "qqbot-world.sqlite"),
        appId: "1020001",
        appSecret: "mock-secret-value",
        transport: "passive",
        sandbox: false,
        defaultPersona: "atori",
        proactiveDailyLimit: 4,
      };
    });

    const plugin = new EmaFormalPlugin();
    (plugin as any).paths = { root: tmpRoot };
    (plugin as any).appData = {
      dataPaths: async (projectId: string, appId: string) => {
        const dataDir = path.join(
          tmpRoot,
          "projects",
          projectId,
          "agents",
          "system_agent",
          "app",
          "data",
          appId,
        );
        fs.mkdirSync(dataDir, { recursive: true });
        return {
          dataDir,
          cacheDir: path.join(tmpRoot, "cache"),
          stateDir: path.join(tmpRoot, "state"),
        };
      },
    };

    const disposers: Array<() => void | Promise<void>> = [];
    await plugin.setup({
      contributions: { personas: [], worlds: [] },
      effect: (fn: () => void | Promise<void>) => {
        disposers.push(fn);
      },
    } as any);

    try {
      // Create primary companion persona "atori" and second persona "beta" (for private residence isolation check)
      const createAtori = await plugin.routes.request("/api/plugins/@local/ema-formal/persona/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "atori", name: "亚托莉", owner: "夏生" }),
      });
      expect(createAtori.status).toBe(200);

      const createBeta = await plugin.routes.request("/api/plugins/@local/ema-formal/persona/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "beta", name: "贝塔", owner: "夏生" }),
      });
      expect(createBeta.status).toBe(200);

      // Attach mock zero-network REST client to mounted qqbot world so allowed sends succeed without hitting network
      const qqWorld = plugin.worldHub.registry.get("qqbot") as any;
      expect(qqWorld).toBeDefined();
      const mocks = createMockRestAndCounters();
      qqWorld.rest = mocks.rest;

      // 1. CLI `ema world post /world/qqbot/actions/message.post` hits router -> blocks ungrounded salmon claim (409)
      const qqBlockedRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/qqbot/actions/message.post", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: "qqbot:c2c:owner_1",
            message: "我已经到菜市场买回新鲜三文鱼啦！",
            proactive: true,
          }),
        }),
      );
      expect(qqBlockedRes.status).toBe(409);
      const qqBlockedJson = (await qqBlockedRes.json()) as any;
      expect(qqBlockedJson.ok).toBe(false);
      expect(qqBlockedJson.blocked).toBe(true);
      expect(qqBlockedJson.reasonCode).toBe("CLAIM_UNGROUNDED_PLACE_OR_ITEM");
      expect(mocks.getRestSendCalls()).toBe(0);
      expect(qqWorld.store.readRecent("qqbot:c2c:owner_1", 20)).toHaveLength(0);

      // Also verify hub.router.read (used by deliverProactiveIntentToWorld / CLI) throws on 409
      await expect(
        plugin.worldHub.router.read("/world/qqbot/actions/message.post", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: "qqbot:c2c:owner_1",
            message: "我已经到菜市场买回新鲜三文鱼啦！",
            proactive: true,
          }),
        }),
      ).rejects.toThrow(/409/);
      expect(mocks.getRestSendCalls()).toBe(0);

      // 2. Subjective wish on /world/qqbot/actions/message.post passes exit guard & delivers via mock REST
      const qqWishRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/qqbot/actions/message.post", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: "qqbot:c2c:owner_1",
            message: "好想吃三文鱼啊，可惜不知道哪里能买。",
            proactive: true,
          }),
        }),
      );
      expect(qqWishRes.status).toBe(200);
      expect(mocks.getRestSendCalls()).toBe(1);
      expect(qqWorld.store.readRecent("qqbot:c2c:owner_1", 20)).toHaveLength(1);

      // 3. Mounted WebWorld (/world/web/actions/message.post & SSE stream) blocks ungrounded claims before first visible byte
      const webBlockedRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/web/actions/message.post", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: "web:chatroom:atori",
            message: "我已经到菜市场买回三文鱼啦！",
          }),
        }),
      );
      expect(webBlockedRes.status).toBe(409);
      const webBlockedJson = (await webBlockedRes.json()) as any;
      expect(webBlockedJson.ok).toBe(false);
      expect(webBlockedJson.blocked).toBe(true);
      expect(webBlockedJson.reasonCode).toBe("CLAIM_UNGROUNDED_PLACE_OR_ITEM");
      expect(plugin.worldHub.webWorld.listSocialItems("web:chatroom:atori")).toHaveLength(0);
      expect(plugin.worldHub.webWorld.getEventBuffer("atori")).toHaveLength(0);

      // Streaming through mounted WebWorld blocks before first visible byte
      const sseEvents: WebOutboundEvent[] = [];
      const sseSub = plugin.worldHub.webWorld.subscribeSession("atori", (ev) => sseEvents.push(ev));
      const webActor = {
        id: "actor:atori",
        name: "亚托莉",
        session: "session-web-atori",
        agentId: "atori",
      };
      const webCtx: EmaCtx = {
        router: plugin.worldHub.router,
        inputBatcher: new SimpleEmaInputBatcher({ dbPath: ":memory:" }),
        registry: plugin.worldHub.registry,
      };
      plugin.worldHub.webWorld.interact(webCtx, webActor, "atori", "stream_start");
      plugin.worldHub.webWorld.interact(webCtx, webActor, "atori", "token", "刚刚去了阳台，");
      plugin.worldHub.webWorld.interact(
        webCtx,
        webActor,
        "atori",
        "token",
        "我已经把短篇书放到阳台了。",
      );
      expect(sseEvents).toHaveLength(0);
      expect(() =>
        plugin.worldHub.webWorld.interact(
          webCtx,
          webActor,
          "atori",
          "stream_end",
          "刚刚去了阳台，我已经把短篇书放到阳台了。",
        ),
      ).toThrow(/CLAIM_UNGROUNDED/);
      expect(sseEvents).toHaveLength(0);
      expect(plugin.worldHub.webWorld.getEventBuffer("atori")).toHaveLength(0);

      // 4. /world/kernel/move & /world/kernel/interact: deterministic cli-kernel-* keys (no random UUIDs),
      // no overwriting old obligations, explicit idempotencyKey passthrough, and strict locks
      const move1Res = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "atori", placeId: "balcony" }),
        }),
      );
      expect(move1Res.status).toBe(200);
      const move1Json = (await move1Res.json()) as any;
      expect(move1Json.currentLocationId).toBe("balcony");
      expect(move1Json.receipts[0].idempotencyKey).toMatch(/^cli-kernel-move:atori:/);

      // Move back to home-living-room without explicit idempotencyKey -> MUST NOT overwrite move1 obligation
      const move2Res = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "atori", placeId: "home-living-room" }),
        }),
      );
      expect(move2Res.status).toBe(200);
      const move2Json = (await move2Res.json()) as any;
      expect(move2Json.currentLocationId).toBe("home-living-room");
      expect(move2Json.receipts[0].replayed).toBe(false);
      expect(move2Json.receipts[0].idempotencyKey).toMatch(/^cli-kernel-move:atori:/);
      expect(move2Json.receipts[0].idempotencyKey).not.toBe(move1Json.receipts[0].idempotencyKey);

      // Explicit idempotencyKey passthrough in /world/kernel/interact replays cleanly
      const int1Res = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            personaId: "atori",
            objectId: "obj:window-plant",
            note: "给窗台绿植浇了水",
            idempotencyKey: "explicit-interact-key-1",
          }),
        }),
      );
      expect(int1Res.status).toBe(200);
      const int1Json = (await int1Res.json()) as any;
      expect(int1Json.receipt.idempotencyKey).toBe("explicit-interact-key-1");

      const intReplayRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            personaId: "atori",
            objectId: "obj:window-plant",
            note: "给窗台绿植浇了水",
            idempotencyKey: "explicit-interact-key-1",
          }),
        }),
      );
      expect(intReplayRes.status).toBe(200);
      expect(((await intReplayRes.json()) as any).receipt.replayed).toBe(true);

      // Default /world/kernel/interact uses deterministic cli-kernel-interact:* key and doesn't collide across sequential turns
      const intDefaultRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            personaId: "atori",
            objectId: "obj:window-plant",
            note: "又看了一眼绿植",
          }),
        }),
      );
      expect(intDefaultRes.status).toBe(200);
      const intDefaultJson = (await intDefaultRes.json()) as any;
      expect(intDefaultJson.receipt.idempotencyKey).toMatch(/^cli-kernel-interact:atori:/);
      expect(intDefaultJson.receipt.replayed).toBe(false);

      // Now that atori genuinely moved to balcony today, "刚才去了阳台" is grounded and ALLOWED,
      // while "我已经把短篇书放到阳台了" is STILL BLOCKED because no book placement evidence exists!
      const groundedMoveWeb = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/web/actions/message.post", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: "web:chatroom:atori",
            message: "刚才去了阳台吹风，好想吃三文鱼啊。",
          }),
        }),
      );
      expect(groundedMoveWeb.status).toBe(200);

      const ungroundedBookWeb = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/web/actions/message.post", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: "web:chatroom:atori",
            message: "我已经把短篇书放到阳台了。",
          }),
        }),
      );
      expect(ungroundedBookWeb.status).toBe(409);

      // Private place & sleeping lock checks on /world/kernel/move
      const privRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "atori", placeId: "residence-beta" }),
        }),
      );
      expect(privRes.status).toBe(403);
      expect(((await privRes.json()) as any).reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

      const moveToDeskRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "atori", placeId: "study-desk" }),
        }),
      );
      expect(moveToDeskRes.status).toBe(200);

      const kStore = getOrCreateKernelStore(ensureEmaGlobalConfig({ dataRoot: tmpRoot }));
      const sleepReceipt = kStore.submitIntent({
        personaId: "atori",
        actionId: "action:sleep",
        idempotencyKey: "s5-gate-sleep-1",
        expectedFactToken: kStore.getSnapshot("atori").presence.factToken,
      });
      expect(sleepReceipt.accepted).toBe(true);

      const sleepMoveRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "atori", placeId: "balcony" }),
        }),
      );
      expect(sleepMoveRes.status).toBe(409);
      expect(((await sleepMoveRes.json()) as any).reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

      sseSub.dispose();
      (webCtx.inputBatcher as SimpleEmaInputBatcher).dispose();
    } finally {
      for (const d of disposers) {
        await d();
      }
    }
  });
});
