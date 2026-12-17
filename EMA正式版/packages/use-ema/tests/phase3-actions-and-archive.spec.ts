import { bindBudgetFixture } from "./budget-fixture.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureEmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  DEFAULT_HOT_CHAT_LIMIT,
  EmaFormalPlugin,
  closeAllKernelStores,
  compileAndSyncPersona,
  countArchivedChatMessages,
  createUseEmaRoutes,
  getOrCreateKernelStore,
  getPersonaChatState,
  readArchivedChatMessages,
  resetPersonaChatState,
  setDataRootOverride,
  setPersonasDirOverride,
  writeChatSessionAtomic,
  type PersonaChatMessage,
} from "../src/index.js";
import { getAgentStateDir } from "../src/shared.js";

function makeMsg(idx: number): PersonaChatMessage {
  return {
    id: `m_${idx}`,
    role: idx % 2 === 1 ? "user" : "companion",
    speaker: idx % 2 === 1 ? "主人" : "alpha",
    text: `第 ${idx} 条消息内容`,
    at: new Date(1_760_000_000_000 + idx * 1000).toISOString(),
  };
}

describe("Phase 3: /world/kernel/* 受控行动, chat-archive.sqlite 热冷归档与 AGENTS.md Section 7 稳定性", () => {
  let tmpRoot = "";

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-formal-phase3-"));
    setDataRootOverride(tmpRoot);
  });

  afterAll(() => {
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("enforces /world/kernel/status, multi-hop move, interact, sleeping/disabled locks, and private place isolation", async () => {
    const plugRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-formal-phase3-hub-"));
    setDataRootOverride(plugRoot);
    const disposers: Array<() => void | Promise<void>> = [];

    try {
      ensureEmaGlobalConfig({ dataRoot: plugRoot });
      const plugin = new EmaFormalPlugin();
      (plugin as any).paths = { root: plugRoot };
      (plugin as any).appData = {
        dataPaths: async (projectId: string, appId: string) => {
          const dataDir = path.join(
            plugRoot,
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
            cacheDir: path.join(plugRoot, "cache"),
            stateDir: path.join(plugRoot, "state"),
          };
        },
      };

      await plugin.setup({
        contributions: { personas: [], worlds: [] },
        effect: (fn: () => void | Promise<void>) => {
          disposers.push(fn);
        },
      } as any);

      // Create two personas: alpha & beta (so residence-beta belongs to beta)
      const createAlpha = await plugin.routes.request("/api/plugins/@local/ema-formal/persona/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "alpha", name: "阿尔法", owner: "主人" }),
      });
      expect(createAlpha.status).toBe(200);

      const createBeta = await plugin.routes.request("/api/plugins/@local/ema-formal/persona/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "beta", name: "贝塔", owner: "主人" }),
      });
      expect(createBeta.status).toBe(200);

      const cfg = ensureEmaGlobalConfig({ dataRoot: plugRoot });
      const kStore = getOrCreateKernelStore(cfg);
      kStore.ensurePresence("alpha");
      kStore.ensurePresence("beta");

      // 1. GET /world/kernel/status hides private-storage and residence-beta
      const statusRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/status?persona=alpha"),
      );
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as any;
      expect(statusJson.ok).toBe(true);
      expect(statusJson.personaId).toBe("alpha");
      expect(statusJson.currentLocationId).toBe("residence-alpha");
      const visibleIds = (statusJson.visiblePlaces as Array<{ placeId: string }>).map((p) => p.placeId);
      expect(visibleIds).toContain("residence-alpha");
      expect(visibleIds).toContain("bookshop");
      expect(visibleIds).not.toContain("private-storage");
      expect(visibleIds).not.toContain("residence-beta");

      // 1b. Also accepts companion agentId (ema_formal_alpha) as sent by ema world kernel CLI
      const agentAliasRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/status?persona=ema_formal_alpha"),
      );
      expect(agentAliasRes.status).toBe(200);
      expect(((await agentAliasRes.json()) as any).personaId).toBe("alpha");

      // 2. Forbidden / unknown targets blocked with 403 / 404
      const privMoveRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "private-storage" }),
        }),
      );
      expect(privMoveRes.status).toBe(403);
      expect(((await privMoveRes.json()) as any).error).toBe("FORBIDDEN_PRIVATE_PLACE");

      const otherResMove = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "residence-beta" }),
        }),
      );
      expect(otherResMove.status).toBe(403);
      expect(((await otherResMove.json()) as any).error).toBe("FORBIDDEN_PRIVATE_PLACE");

      const unknownMoveRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "atlantis-void" }),
        }),
      );
      expect(unknownMoveRes.status).toBe(404);
      expect(((await unknownMoveRes.json()) as any).error).toBe("UNKNOWN_PLACE");

      // 3a. Multi-hop move along public shortest path: residence-alpha -> lighthouse-square -> home-living-room -> study-desk
      const toDeskRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "study-desk" }),
        }),
      );
      expect(toDeskRes.status).toBe(200);
      const toDeskJson = (await toDeskRes.json()) as any;
      expect(toDeskJson.ok).toBe(true);
      expect(toDeskJson.currentLocationId).toBe("study-desk");
      expect(toDeskJson.path).toEqual(["lighthouse-square", "home-living-room", "study-desk"]);

      // 3b. Unlock a preset overworld place (slot:coast-pier -> seaside-pier) and multi-hop move to it
      const expandRes = await plugin.routes.request("/api/plugins/@local/ema-formal/kernel/places/expand", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "alpha",
          slotId: "slot:coast-pier",
          mode: "preset",
          idempotencyKey: "phase3-expand-pier-1",
        }),
      });
      expect(expandRes.status).toBe(200);

      const toPierRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "seaside-pier" }),
        }),
      );
      expect(toPierRes.status).toBe(200);
      const toPierJson = (await toPierRes.json()) as any;
      expect(toPierJson.ok).toBe(true);
      expect(toPierJson.currentLocationId).toBe("seaside-pier");
      expect(toPierJson.path).toEqual(["home-living-room", "lighthouse-square", "seaside-pier"]);

      // 3c. Move from seaside-pier -> lighthouse-square -> bookshop
      const moveRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "bookshop" }),
        }),
      );
      expect(moveRes.status).toBe(200);
      const moveJson = (await moveRes.json()) as any;
      expect(moveJson.ok).toBe(true);
      expect(moveJson.currentLocationId).toBe("bookshop");
      expect(moveJson.path).toEqual(["lighthouse-square", "bookshop"]);
      expect(moveJson.factToken).toBeTruthy();
      expect(
        (moveJson.objects as Array<{ objectId: string }>).some(
          (o) => o.objectId === "obj:new-books-shelf",
        ),
      ).toBe(true);

      // 4. Interact with object in other place -> 409; private object -> 403; current public object -> 200
      const wrongLocInteract = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", objectId: "obj:window-plant" }),
        }),
      );
      expect(wrongLocInteract.status).toBe(409);
      expect(((await wrongLocInteract.json()) as any).error).toBe("OBJECT_NOT_IN_CURRENT_LOCATION");

      const privInteract = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", objectId: "obj:private-box" }),
        }),
      );
      expect(privInteract.status).toBe(403);
      expect(((await privInteract.json()) as any).error).toBe("FORBIDDEN_PRIVATE_PLACE");

      const okInteract = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            personaId: "alpha",
            objectId: "obj:new-books-shelf",
            note: "翻看了新上架的海洋图鉴",
          }),
        }),
      );
      expect(okInteract.status).toBe(200);
      const interactJson = (await okInteract.json()) as any;
      expect(interactJson.ok).toBe(true);
      expect(interactJson.object.objectId).toBe("obj:new-books-shelf");
      expect(interactJson.object.stateText).toContain("翻看了新上架的海洋图鉴");
      expect(interactJson.object.interactionCount).toBe(1);
      expect(interactJson.factToken).not.toBe(moveJson.factToken);

      // 5. Move home to study-desk, enter sleep, and verify sleeping actor locked -> 409 ACTOR_SLEEPING_LOCKED
      const backHomeRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "study-desk" }),
        }),
      );
      expect(backHomeRes.status).toBe(200);
      const snapBeforeSleep = kStore.getSnapshot("alpha");
      const sleepRes = kStore.submitIntent({
        personaId: "alpha",
        actionId: "action:sleep",
        idempotencyKey: "phase3-sleep-lock-1",
        expectedFactToken: snapBeforeSleep.presence.factToken,
      });
      expect(sleepRes.accepted).toBe(true);

      const moveWhileSleep = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "lighthouse-square" }),
        }),
      );
      expect(moveWhileSleep.status).toBe(409);
      expect(((await moveWhileSleep.json()) as any).error).toBe("ACTOR_SLEEPING_LOCKED");

      const interactWhileSleep = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/interact", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", objectId: "obj:short-story-book" }),
        }),
      );
      expect(interactWhileSleep.status).toBe(409);
      expect(((await interactWhileSleep.json()) as any).error).toBe("ACTOR_SLEEPING_LOCKED");

      // Wake back up, then disable actor -> 409 ACTOR_DISABLED_FAIL_CLOSED (via .ema_disabled or presence.enabled)
      const wakeRes = kStore.submitIntent({
        personaId: "alpha",
        actionId: "action:wake_up",
        idempotencyKey: "phase3-wake-1",
        expectedFactToken: sleepRes.factToken,
      });
      expect(wakeRes.accepted).toBe(true);

      await plugin.routes.request("/api/plugins/@local/ema-formal/kernel/actor-enabled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "alpha", enabled: false }),
      });
      expect(fs.existsSync(path.join(getAgentStateDir("alpha", cfg), ".ema_disabled"))).toBe(true);

      const moveWhileDisabled = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/kernel/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "alpha", placeId: "lighthouse-square" }),
        }),
      );
      expect(moveWhileDisabled.status).toBe(409);
      expect(((await moveWhileDisabled.json()) as any).error).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      for (const d of disposers) {
        await d();
      }
      closeAllKernelStores();
      setDataRootOverride(tmpRoot);
      fs.rmSync(plugRoot, { recursive: true, force: true });
    }
  });

  it("archives overflow chat messages atomically to chat-archive.sqlite and supports lossless paginated retrieval", async () => {
    expect(DEFAULT_HOT_CHAT_LIMIT).toBe(200);
    const app = createUseEmaRoutes({ dataRoot: tmpRoot });
    const prefix = "/api/plugins/@local/ema-formal";

    const createRes = await app.request(`${prefix}/persona/create`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "archiver", name: "归档测", owner: "主人" }),
    });
    expect(createRes.status).toBe(200);

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const personaPath = path.join(cfg.personasDir, "archiver");

    // Empty archive initially
    expect(countArchivedChatMessages(personaPath)).toBe(0);
    expect(readArchivedChatMessages(personaPath)).toEqual([]);

    // Batch 1: write 8 messages with hotWindowLimit = 5 -> 3 archived, 5 hot
    const chat = getPersonaChatState("archiver", cfg.personasDir);
    chat.messages = Array.from({ length: 8 }, (_, i) => makeMsg(i + 1));
    writeChatSessionAtomic(personaPath, chat, { hotWindowLimit: 5 });

    expect(chat.messages.map((m) => m.id)).toEqual(["m_4", "m_5", "m_6", "m_7", "m_8"]);
    expect(countArchivedChatMessages(personaPath)).toBe(3);

    // Batch 2: append 4 more messages (total 9 in chat) -> 4 more archived (total 7), 5 hot
    chat.messages.push(makeMsg(9), makeMsg(10), makeMsg(11), makeMsg(12));
    writeChatSessionAtomic(personaPath, chat, { hotWindowLimit: 5 });

    expect(chat.messages.map((m) => m.id)).toEqual(["m_8", "m_9", "m_10", "m_11", "m_12"]);
    expect(countArchivedChatMessages(personaPath)).toBe(7);

    // Verify GET /persona/chat reports archivedCount & hasMoreHistory
    const liveChatRes = await app.request(`${prefix}/persona/chat?id=archiver`);
    expect(liveChatRes.status).toBe(200);
    const liveChatJson = (await liveChatRes.json()) as any;
    expect(liveChatJson.archivedCount).toBe(7);
    expect(liveChatJson.hasMoreHistory).toBe(true);
    expect(liveChatJson.chat.messages.map((m: PersonaChatMessage) => m.id)).toEqual([
      "m_8",
      "m_9",
      "m_10",
      "m_11",
      "m_12",
    ]);

    // Verify GET /persona/chat/history pagination (offset=0, limit=4 -> m_4..m_7; offset=4, limit=4 -> m_1..m_3)
    const page1Res = await app.request(`${prefix}/persona/chat/history?id=archiver&limit=4&offset=0`);
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as any;
    expect(page1.ok).toBe(true);
    expect(page1.personaId).toBe("archiver");
    expect(page1.archivedCount).toBe(7);
    expect(page1.hasMore).toBe(true);
    expect(page1.messages.map((m: PersonaChatMessage) => m.id)).toEqual(["m_4", "m_5", "m_6", "m_7"]);

    const page2Res = await app.request(`${prefix}/persona/chat/history?id=archiver&limit=4&offset=4`);
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as any;
    expect(page2.ok).toBe(true);
    expect(page2.archivedCount).toBe(7);
    expect(page2.hasMore).toBe(false);
    expect(page2.messages.map((m: PersonaChatMessage) => m.id)).toEqual(["m_1", "m_2", "m_3"]);

    // Stitch all pages + hot window -> lossless 12 messages in exact chronological order
    const stitchedIds = [
      ...page2.messages.map((m: PersonaChatMessage) => m.id),
      ...page1.messages.map((m: PersonaChatMessage) => m.id),
      ...liveChatJson.chat.messages.map((m: PersonaChatMessage) => m.id),
    ];
    expect(stitchedIds).toEqual(Array.from({ length: 12 }, (_, i) => `m_${i + 1}`));

    // Default 200 threshold test: 205 messages -> 5 archived, 200 hot
    const bigChat = getPersonaChatState("archiver", cfg.personasDir);
    bigChat.messages = Array.from({ length: 205 }, (_, i) => makeMsg(100 + i));
    writeChatSessionAtomic(personaPath, bigChat);
    expect(bigChat.messages.length).toBe(200);
    expect(countArchivedChatMessages(personaPath)).toBe(7 + 5);

    // POST /persona/chat returns updated archivedCount & hasMoreHistory (P1 regression)
    const hostStub = {
      createSession: async () => ({ sessionId: "host_sess_p1" }),
      run: async () => ({ sessionId: "host_sess_p1", queued: true }),
      sessionResult: async () => ({
        status: "completed" as const,
        text: "<OS>好呀</OS><Action>收到啦</Action>",
        error: null,
      }),
    };
    bindBudgetFixture(hostStub.run);
    const appWithHost = createUseEmaRoutes({ dataRoot: tmpRoot, host: hostStub });
    const postChatRes = await appWithHost.request(`${prefix}/persona/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "archiver", message: "测试保留归档计数" }),
    });
    expect(postChatRes.status).toBe(200);
    const postChatJson = (await postChatRes.json()) as any;
    expect(postChatJson.archivedCount).toBe(14);
    expect(postChatJson.hasMoreHistory).toBe(true);

    // beforeId cursor lookup avoids skip even if hot window overflows & returns accurate remainingCount/hasMore
    const cursorPageRes = await app.request(
      `${prefix}/persona/chat/history?id=archiver&limit=2&beforeId=m_103`,
    );
    const cursorPageJson = (await cursorPageRes.json()) as any;
    expect(cursorPageJson.ok).toBe(true);
    expect(cursorPageJson.messages.map((m: PersonaChatMessage) => m.id)).toEqual(["m_101", "m_102"]);
    expect(cursorPageJson.remainingCount).toBe(8);
    expect(cursorPageJson.hasMore).toBe(true);

    const exhaustBeforeRes = await app.request(
      `${prefix}/persona/chat/history?id=archiver&limit=10&beforeId=m_101`,
    );
    const exhaustBeforeJson = (await exhaustBeforeRes.json()) as any;
    expect(exhaustBeforeJson.ok).toBe(true);
    expect(exhaustBeforeJson.remainingCount).toBe(0);
    expect(exhaustBeforeJson.hasMore).toBe(false);

    // POST /persona/chat reset returns archivedCount: 0 & hasMoreHistory: false
    const resetRes = await appWithHost.request(`${prefix}/persona/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "archiver", reset: true }),
    });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as any;
    expect(resetJson.archivedCount).toBe(0);
    expect(resetJson.hasMoreHistory).toBe(false);

    // Reset cleans up chat-archive.sqlite
    resetPersonaChatState("archiver", cfg.personasDir);
    expect(countArchivedChatMessages(personaPath)).toBe(0);
    expect(fs.existsSync(path.join(personaPath, "chat-archive.sqlite"))).toBe(false);
  });

  it("caps AGENTS.md Section 7 L0 entries at 12 by default during compileAndSyncPersona", async () => {
    const app = createUseEmaRoutes({ dataRoot: tmpRoot });
    const prefix = "/api/plugins/@local/ema-formal";
    const res = await app.request(`${prefix}/persona/create`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "l0cap", name: "记忆定长", owner: "主人" }),
    });
    expect(res.status).toBe(200);

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const cogPath = path.join(cfg.personasDir, "l0cap", "cognitive-state.json");
    const cog = {
      memoryIndex: Array.from({ length: 18 }, (_, i) => ({
        sceneId: `sc_${i + 1}`,
        title: `第${i + 1}幕`,
        summary: `记忆摘要内容 ${i + 1}`,
      })),
    };
    fs.writeFileSync(cogPath, JSON.stringify(cog, null, 2), "utf8");

    const synced = compileAndSyncPersona("l0cap", cfg.personasDir, cfg);
    const md = fs.readFileSync(synced.syncedAgentPath!, "utf8");
    expect(md).not.toContain("[sc_1]");
    expect(md).not.toContain("[sc_6]");
    expect(md).toContain("[sc_7]");
    expect(md).toContain("[sc_18]");
  });
});
