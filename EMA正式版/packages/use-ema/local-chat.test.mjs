import { it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as studio from "./dist/index.js";
import { randomUUID } from "node:crypto";
import { studyBrain, localChat, groupReply } from "./local-chat.mjs";
import { updateEmaBudgetConfig } from "@prism-shadow/EverMemoryArchive";
let root;
afterEach(() => {
  studio.closeAllBudgetLedgers();
  studio.closeAllKernelStores();
  if (root) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  root = mkdtempSync(join(tmpdir(), "studio-local-"));
  const cfg = studio.resolveEmaConfig({ dataRoot: root });
  const id = "tester";
  studio.createPersona({ id, name: "小青", summary: "喜欢橘子" }, cfg.personasDir, cfg);
  const gpu = {
    name: "fixture",
    count: () => 150,
    generate: vi.fn(async () => JSON.stringify({ reply: "一起看书吧", action: "拿书" })),
  };
  const send = (message, requestId = randomUUID()) =>
    localChat(studio, cfg, gpu, { id, message, requestId });
  const ledger = studio.getOrCreateBudgetLedgerForPersona(id, cfg.personasDir);
  return { cfg, id, gpu, send, ledger };
}
it("persists local replies, accounts for once-only submissions and honors live limits", async () => {
  const { cfg, id, gpu, send, ledger } = fixture();
  const first = await send("橙色风铃", "one");
  expect(first.reply.text).toBe("一起看书吧");
  expect(first.replies).toEqual([first.reply]);
  expect(studio.getPersonaChatState(id, cfg.personasDir)).toEqual(first.chat);
  await expect(send("橙色风铃", "one")).rejects.toThrow(/提交/);
  await send("在哪");
  expect(gpu.generate.mock.calls[1][0]).toMatch(/小青.*喜欢橘子.*客厅.*橙色风铃/);
  expect(ledger.getSummary().submissions.today).toBe(2);
  updateEmaBudgetConfig(cfg.configPath, { modelCallsEnabled: false });
  await expect(send("还在吗")).rejects.toThrow(/关闭/);
  updateEmaBudgetConfig(cfg.configPath, { modelCallsEnabled: true, maxModelSubmissionsPerDay: 2 });
  await expect(send("还在吗")).rejects.toThrow(/次数/);
  expect(gpu.generate).toHaveBeenCalledTimes(2);
});
it("offers accurate offline status and counts failed attempts without retries", async () => {
  const { cfg, id, gpu, send, ledger } = fixture();
  const offline = (message) => localChat(studio, cfg, undefined, { id, message });
  expect((await offline("状态")).reply.text).toMatch(/工坊状态.*小青.*客厅/);
  await expect(offline("你好")).rejects.toThrow(/未加载/);
  expect(ledger.getSummary().submissions.today).toBe(0);
  gpu.generate.mockRejectedValueOnce(Error("simulated"));
  await expect(send("你好")).rejects.toThrow(/无法确认/);
  for (let i = 0; i < 5; i++) await send("继续" + i);
  await expect(send("超额")).rejects.toThrow(/额度/);
  expect(ledger.getSummary().submissions.today).toBe(6);
  expect(gpu.generate).toHaveBeenCalledTimes(6);
});

it("keeps group prompts and results out of private sessions while sharing submission limits", async () => {
  const { cfg, id, gpu, send, ledger } = fixture();
  const { chat } = await send("私聊限定的暗号");
  const isolated = {
    ...studio,
    getPersona: vi.fn(() => {
      throw Error("full memory read");
    }),
    getPersonaChatState: vi.fn(() => {
      throw Error("private session read");
    }),
    writeChatSessionAtomic: vi.fn(() => {
      throw Error("private session write");
    }),
  };
  const body = {
    id,
    message: "大家一起看什么？",
    requestId: "group-one",
    history: [{ from: "小白", text: "有一本游记", extra: "无关内容" }],
    world: "大家都在阅览室",
    actions: ["拿书"],
  };
  const group = () => groupReply(isolated, cfg, gpu, body);
  expect(await group()).toEqual({ reply: "一起看书吧", action: "拿书" });
  const prompt = gpu.generate.mock.calls[1][0];
  expect(prompt).toMatch(/小青.*喜欢橘子.*阅览室.*拿书.*小白.*游记.*大家一起看什么/);
  expect(prompt).not.toMatch(/私聊限定的暗号|无关内容|客厅/);
  await expect(group()).rejects.toThrow(/提交/);
  expect(isolated.getPersona).not.toHaveBeenCalled();
  expect(isolated.getPersonaChatState).not.toHaveBeenCalled();
  expect(isolated.writeChatSessionAtomic).not.toHaveBeenCalled();
  expect(studio.getPersonaChatState(id, cfg.personasDir)).toEqual(chat);
  updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerDay: 2 });
  await expect(send("再次私聊")).rejects.toThrow(/次数/);
  expect(ledger.getSummary().submissions.today).toBe(2);
  expect(gpu.generate).toHaveBeenCalledTimes(2);
});

it("commits only the world receipt for an allowed action and never executes a replay", async () => {
  const { cfg, id, gpu } = fixture();
  const apply = vi.fn(() => "书被借走了，没拿到。");
  const context = { world: "图书馆", actions: ["拿书"], apply };
  const send = (message, requestId) =>
    localChat(studio, cfg, gpu, { id, message, requestId }, context);
  expect((await send("/状态")).reply.text).toContain("图书馆");
  expect(gpu.generate).not.toHaveBeenCalled();
  gpu.generate.mockResolvedValueOnce(JSON.stringify({ reply: "我已经拿到了！", action: "拿书" }));
  const result = await send("帮我拿书", "book");
  expect(result.reply.text).toBe("书被借走了，没拿到。");
  expect(studio.getPersonaChatState(id, cfg.personasDir).messages.at(-1)).toEqual(result.reply);
  await expect(send("帮我拿书", "book")).rejects.toThrow(/提交/);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledWith("拿书");
});

it("rejects invented actions in both modes and checks for concurrent edits before applying", async () => {
  const { cfg, id, gpu } = fixture();
  const body = {
    id,
    message: "帮我拿书",
    requestId: "group",
    history: [],
    world: "门厅",
    actions: ["开门"],
  };
  const apply = vi.fn();
  expect((await groupReply(studio, cfg, gpu, body)).action).toBe("none");
  const send = (requestId, actions) =>
    localChat(
      studio,
      cfg,
      gpu,
      { id, message: body.message, requestId },
      { world: body.world, actions, apply },
    );
  await send("invalid", body.actions);
  gpu.generate.mockImplementationOnce(async () => {
    const latest = studio.getPersonaChatState(id, cfg.personasDir);
    latest.messages.at(-1).text = "新的对话";
    studio.writeChatSessionAtomic(join(cfg.personasDir, id), latest);
    return JSON.stringify({ reply: "好。", action: "拿书" });
  });
  await expect(send("stale", ["拿书"])).rejects.toThrow(/对话已更新/);
  expect(apply).not.toHaveBeenCalled();
});

it("requires an AI id and rechecks the current workshop policy on each study attempt", async () => {
  const { cfg, gpu, id } = fixture();
  await expect(localChat(studio, cfg, gpu, { id, message: "你好" })).rejects.toThrow(/编号/);
  const { routes } = await import("@local/ema-study");
  const { Hono } = await import("hono");
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("user", { userId: "demo" });
    await next();
  });
  app.route("/study", routes(root, studyBrain(studio, cfg, gpu)));
  const send = async () =>
    await (
      await app.request("/study/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          room: "yun",
          expected: 0,
          ai: true,
          id: randomUUID(),
          text: "你好",
        }),
      })
    ).json();
  for (const policy of [
    { maxModelSubmissionsPerDay: 0 },
    { maxModelSubmissionsPerDay: 5, maxModelSubmissionsPerMonth: 0 },
  ]) {
    updateEmaBudgetConfig(cfg.configPath, policy);
    expect((await send()).messages.at(-1).text).toContain("预算");
  }
  expect(gpu.generate).not.toHaveBeenCalled();
  updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerMonth: 10 });
  gpu.generate.mockImplementationOnce(async () => {
    updateEmaBudgetConfig(cfg.configPath, { modelCallsEnabled: false });
    return JSON.stringify({ reply: "", intent: "", action: "none", recall: "今天" });
  });
  expect((await send()).messages.at(-1).text).toContain("预算");
  expect(gpu.generate).toHaveBeenCalledTimes(1);
});

it("requires a receipt for picking up the book, including explicit natural language requests", async () => {
  const { cfg, id, gpu } = fixture();
  const apply = vi.fn(() => "已执行「拿书」。");
  const ctx = { actions: ["拿书"], apply };
  const send = (message) =>
    localChat(studio, cfg, gpu, { id, message, requestId: randomUUID() }, ctx);
  expect((await send("请现在把桌上的书拿起来。")).reply.text).toContain("已执行");
  expect(gpu.generate).not.toHaveBeenCalled();
  gpu.generate.mockResolvedValueOnce(
    JSON.stringify({ reply: "我轻轻把书拿起来。", action: "none" }),
  );
  expect((await send("你在干嘛？")).reply.text).toContain("还没有执行");
  expect(apply).toHaveBeenCalledTimes(1);
});

it("retains a scoped memory past the chat window, with stable replay and no group disclosure", async () => {
  const { id, cfg, gpu, send } = fixture();
  const saved = await send("记住：旅行暗号是海蓝星", "code");
  const repeat = await send("记住：旅行暗号是海蓝星", "code");
  expect(repeat.chat.messages).toEqual(saved.chat.messages);
  expect(gpu.generate).not.toHaveBeenCalled();
  for (let i = 0; i < 4; i++) await send("状态");
  await send("旅行暗号是什么？");
  expect(gpu.generate.mock.calls[0][0]).toContain("海蓝星");
  expect(studio.recallPersona(cfg, id, "旅行暗号", "life")).not.toContain("海蓝星");
  await groupReply(studio, cfg, gpu, {
    id,
    requestId: "group-secret",
    message: "旅行暗号是什么？",
    history: [],
    world: "书房",
  });
  expect(gpu.generate.mock.calls[1][0]).not.toContain("海蓝星");
  studio.createPersona({ id: "other", name: "乙" }, cfg.personasDir, cfg);
  expect(studio.recallPersona(cfg, "other", "旅行暗号", "private")).not.toContain("海蓝星");
});
