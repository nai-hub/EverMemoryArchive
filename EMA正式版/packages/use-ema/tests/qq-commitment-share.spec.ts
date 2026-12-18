import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  EmaActivityStore,
  SimpleEmaRouter,
  SqliteWorldStore,
  ensureEmaGlobalConfig,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import { closeAllKernelStores, getOrCreateKernelStore } from "../src/routes/kernel-world.js";
import { triggerProactiveWorldShare } from "../src/services/autonomous-life.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { createPersona } from "../src/services/persona-store.js";
import type { UseEmaRuntimeOptions, WorkbenchHost } from "../src/shared.js";
import { bindBudgetFixture } from "./budget-fixture.js";

const A = "qqbot:c2c:USER_A";
const B = "qqbot:c2c:USER_B";
const nowMs = Date.parse("2026-12-14T10:30:00+08:00");
const commitmentContext = { loopId: "a", title: "不可信标题", fulfilledSummary: "不可信内容" };

function fixture(onDraft?: () => void) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-qq-commit-"));
  const globalCfg = ensureEmaGlobalConfig({ dataRoot });
  const qq = globalCfg.world.qqbot!;
  qq.appId = "10001";
  qq.defaultPersona = "atori";
  createPersona({ id: "atori", name: "亚托莉", owner: "测试" }, globalCfg.personasDir, globalCfg);
  const db = SqliteWorldStore.open(qq.dbPath, "qqbot");
  db.upsertChannel({ channelId: A, kind: "c2c", updatedAt: 1 });
  db.upsertChannel({ channelId: B, kind: "c2c", updatedAt: 2 });
  db.close();
  const store = new EmaActivityStore(path.join(globalCfg.personasDir, "atori", "activities.sqlite"));
  onTestFinished(() => {
    store.dispose();
    closeAllKernelStores();
    closeAllBudgetLedgers();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  function fulfill(id: string, channelId: string, scope = channelId, world = "qqbot", notify = true) {
    store.upsertOpenLoop({
      id, title: `约定-${id}`, summary: `内容-${id}`, world, channelId, scope,
      sourceRef: `turn-${id}`, loopKind: "action_commitment", notifyOnComplete: notify,
    });
    expect(store.markCommitmentFulfilled(id, {
      eventId: `evt_${id}`, summary: `履约-${id}`, nowMs: nowMs - 1000,
    })).toBe(true);
  }
  const posts: string[] = [];
  const prompts: string[] = [];
  const router = new SimpleEmaRouter();
  router.serve("/world/qqbot/actions/message.post", async ({ body }) => {
    posts.push((body as { channelId: string }).channelId);
    return { ok: true, id: "test_post" };
  });
  const worldHub = { router } as unknown as SharedWorldHub;
  const host: WorkbenchHost = {
    createSession: async () => ({ sessionId: "test" }),
    run: async (_, inputs) => {
      prompts.push(inputs[0]!.text!);
      onDraft?.();
      return { sessionId: "test", queued: true };
    },
    sessionResult: async () => ({ status: "completed", text: "想跟你分享今天的小事。", error: null }),
  };
  bindBudgetFixture(host.run!);
  const options = { globalCfg, worldHub, host, nowMs, force: true };
  return { options, fulfill, posts, prompts, qq, store };
}

describe("QQ commitment delivery is bound to the originating private conversation", () => {
  it("targets A despite B being latest, uses persisted text and settles just the requested loop", async () => {
    const { options, fulfill, posts, prompts, store } = fixture();
    fulfill("b", B);
    fulfill("other", A);
    fulfill("a", A);
    const result = await triggerProactiveWorldShare("atori", { ...options, commitmentContext });
    expect(result.status).toBe("delivered");
    expect(posts).toEqual([A]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("约定「约定-a」：履约-a");
    expect(prompts[0]).not.toMatch(/不可信|约定-(b|other)|履约-(b|other)/);
    expect(store.getOpenLoop("a")?.status).toBe("resolved");
    for (const id of ["other", "b"]) expect(store.getOpenLoop(id)?.status).toBe("followed_up");
    await triggerProactiveWorldShare("atori", { ...options, commitmentContext });
    expect(posts).toEqual([A]);
    expect(prompts).toHaveLength(1);
  });

  it("does not attach commitments to an ordinary share or settle them", async () => {
    const { options, fulfill, posts, prompts, store } = fixture();
    fulfill("a", A);
    fulfill("b", B);
    const kernel = getOrCreateKernelStore(options.globalCfg);
    kernel.recordActorExperience({
      personaId: "atori", kind: "highlight", summary: "履约-a的私聊经历", sourceEventId: "evt_a", occurredAt: nowMs,
    });
    await triggerProactiveWorldShare("atori", options);
    expect(posts).toEqual([B]);
    expect(prompts[0]).not.toMatch(/刚刚兑现的约定|约定-[ab]|履约-[ab]/);
    for (const id of ["a", "b"]) expect(store.getOpenLoop(id)?.status).toBe("followed_up");
  });

  it("rejects missing, mismatched, opted-out or unowned routes before drafting", async () => {
    const { options, fulfill, posts, prompts, qq } = fixture();
    fulfill("a", A);
    fulfill("scope", A, B);
    fulfill("world", A, A, "web");
    fulfill("unknown", "qqbot:c2c:MISSING");
    fulfill("no-notify", A, A, "qqbot", false);
    for (const loopId of ["missing", "scope", "world", "unknown", "no-notify"]) {
      await triggerProactiveWorldShare("atori", { ...options, commitmentContext: { ...commitmentContext, loopId } });
    }
    await triggerProactiveWorldShare("atori", { ...options, commitmentContext, channelId: B });
    qq.personaByOpenId = { USER_A: "other" };
    await triggerProactiveWorldShare("atori", { ...options, commitmentContext });
    delete qq.personaByOpenId;
    delete qq.defaultPersona;
    await triggerProactiveWorldShare("atori", { ...options, commitmentContext });
    expect(prompts).toEqual([]);
    expect(posts).toEqual([]);
  });

  it("resumes a quiet-hours receipt for A, not the latest B or another unrequested loop", async () => {
    const { options, fulfill, posts, prompts, store } = fixture();
    fulfill("a", A);
    fulfill("b", B);
    const quiet = await triggerProactiveWorldShare("atori", { ...options, commitmentContext, isQuietHours: true });
    expect(quiet.reason).toBe("QUIET_HOURS_ACTIVE");
    expect(prompts).toEqual([]);
    const wake = await triggerProactiveWorldShare("atori", { ...options, force: false });
    expect(wake.status).toBe("delivered");
    expect(posts).toEqual([A]);
    expect(prompts[0]).toContain("履约-a");
    expect(prompts[0]).not.toContain("履约-b");
    expect(store.getOpenLoop("a")?.status).toBe("resolved");
    expect(store.getOpenLoop("b")?.status).toBe("followed_up");
  });

  it("does not transfer a deferred receipt across account versions even on explicit retry", async () => {
    const { options, fulfill, posts, prompts, qq, store } = fixture();
    fulfill("a", A);
    await triggerProactiveWorldShare("atori", { ...options, commitmentContext, isQuietHours: true });
    qq.appId = "10002";
    for (const attempt of [{ ...options, force: false }, { ...options, commitmentContext }]) {
      const result = await triggerProactiveWorldShare("atori", attempt);
      expect(result.reason).toBe("COMMITMENT_ROUTE_UNVERIFIED");
    }
    expect(prompts).toEqual([]);
    expect(posts).toEqual([]);
    expect(store.getOpenLoop("a")?.status).toBe("followed_up");
  });

  it("fails closed if ownership is revoked during session setup", async () => {
    const { options, fulfill, posts, prompts, qq, store } = fixture();
    fulfill("a", A);
    options.host.createSession = async () => {
      qq.defaultPersona = "someone-else";
      return { sessionId: "revoked" };
    };
    const result = await triggerProactiveWorldShare("atori", { ...options, commitmentContext });
    expect(result.reason).toBe("QQ_BINDING_CHANGED");
    expect(prompts).toEqual([]);
    expect(posts).toEqual([]);
    expect(store.getOpenLoop("a")?.status).toBe("followed_up");
  });

  it("rechecks the account after drafting, even if the hub is reused", async () => {
    const { options, fulfill, posts, prompts, qq, store } = fixture(() => { qq.appId = "10002"; });
    fulfill("a", A);
    const runtime = { personaWorlds: {
      qqRoute: () => ({ hub: options.worldHub, cfg: options.globalCfg }),
    } } as unknown as UseEmaRuntimeOptions;
    await triggerProactiveWorldShare("atori", { ...options, runtime, commitmentContext });
    expect(prompts).toHaveLength(1);
    expect(posts).toEqual([]);
    expect(store.getOpenLoop("a")?.status).toBe("followed_up");
  });
});
