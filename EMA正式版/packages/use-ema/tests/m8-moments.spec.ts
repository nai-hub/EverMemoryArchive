import {
  loadEmaGlobalConfig,
  updateEmaBudgetConfig,
  validateBudgetPolicyConfig,
} from "@prism-shadow/EverMemoryArchive";
import { afterEach, it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveEmaConfig,
  createPersona,
  closeAllKernelStores,
  closeAllBudgetLedgers,
  getOrCreateKernelStore,
  getOrCreateBudgetLedgerForPersona,
} from "../src/module.js";
import { createEmaFormalRoutes } from "../src/routes.js";
import { runMomentTick } from "../src/services/moments.js";
import {
  projectImageBinding,
  reserveImage,
  setWorldAssetImageGenRunnerForTests,
  sumUsageTokens,
} from "../src/services/world-asset-gen.js";
let root: string;
function setup() {
  root = mkdtempSync(join(tmpdir(), "moments-"));
  const cfg = resolveEmaConfig({ dataRoot: root });
  for (const id of ["first", "second"])
    createPersona({ id, name: id, summary: "私聊内容不能外发" }, cfg.personasDir, cfg);
  const render = vi.fn(async (input: any) => ({
    provider: input.provider,
    model: input.model,
    pngBytes: readFileSync("icon.png"),
    costUsd: 0.02,
  }));
  setWorldAssetImageGenRunnerForTests(render);
  const app = createEmaFormalRoutes({ dataRoot: root });
  const request = (body?: object) =>
    app.request("/moments", body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  return { cfg, render, app, request };
}
afterEach(() => {
  setWorldAssetImageGenRunnerForTests(null);
  closeAllKernelStores();
  closeAllBudgetLedgers();
  rmSync(root, { recursive: true, force: true });
});
it("keeps the two feeds separate from QQ and debits each publishing actor only once across overlaps", async () => {
  const { cfg, render, app, request } = setup();
  await runMomentTick(cfg);
  expect(render).not.toHaveBeenCalled();
  expect((await request({ personaId: "first", enabled: true, time: "00:00" })).status).toBe(200);
  await Promise.all([
    runMomentTick(cfg),
    runMomentTick(cfg),
    request({ action: "publish", personaId: "first" }),
  ]);
  const feed: any = await (await request()).json();
  expect(render).toHaveBeenCalledTimes(1);
  expect(render.mock.calls[0][0].prompt).not.toContain("私聊内容");
  expect(feed.posts).toHaveLength(1);
  expect(feed.posts[0].personaId).toBe("first");
  expect((await app.request("/" + feed.posts[0].imageUrl)).headers.get("content-type")).toBe(
    "image/png",
  );
  expect((await app.request("/" + feed.posts[0].imageUrl.replace("first", "second"))).status).toBe(
    404,
  );
  expect(
    getOrCreateBudgetLedgerForPersona("first", cfg.personasDir)?.getSummary().imageGen.countToday,
  ).toBe(1);
  expect((await request({ action: "publish", personaId: "second" })).status).toBe(200);
  expect(render).toHaveBeenCalledTimes(2);
  expect(render.mock.calls[0][0].kind).toBe("moment");
  const db = new DatabaseSync(join(cfg.world.dataDir, "world-kernel.sqlite"), { readOnly: true });
  try {
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='daily_journals'").get()).toBeUndefined();
    expect(db.prepare("SELECT task_type FROM task_budget_ledger WHERE natural_key LIKE 'moments:%'").all())
      .toEqual([{ task_type: "daily_moment" }, { task_type: "daily_moment" }]);
  } finally { db.close(); }
});
it("rejects invalid settings, stops on disabled image_gen and suppresses a late response", async () => {
  const { cfg, render, request } = setup();
  expect((await request({ personaId: "first", enabled: true, time: "25:30" })).status).toBe(400);
  expect((await request({ personaId: "../second", action: "publish" })).status).toBe(400);
  const store = getOrCreateKernelStore(cfg);
  store.setKillSwitch("image_gen", true);
  expect((await request({ action: "publish", personaId: "first" })).status).toBe(409);
  expect(render).not.toHaveBeenCalled();
  store.setKillSwitch("image_gen", false);
  await request({ personaId: "first", enabled: true, time: "00:00" });
  render.mockImplementationOnce(async (input: any) => {
    await request({ personaId: "first", enabled: false, time: "19:20" });
    return {
      provider: input.provider,
      model: input.model,
      pngBytes: readFileSync("icon.png"),
      costUsd: 0.02,
    };
  });
  await runMomentTick(cfg);
  expect(render).toHaveBeenCalledTimes(1);
  expect(((await (await request()).json()) as any).posts).toEqual([]);
});

it("honors the image spending cap and doesn't retry after a restart", async () => {
  const { cfg, render, request } = setup();
  updateEmaBudgetConfig(cfg.configPath, { imageGenDailyCapUsd: 0.001 });
  await request({ personaId: "first", enabled: true, time: "00:00" });
  await runMomentTick(cfg);
  await runMomentTick(cfg);
  expect(render).not.toHaveBeenCalled();
  expect(((await (await request()).json()) as any).posts).toEqual([]);
});

it("uses the Penguin project binding and rejects unknown prices before submission", () => {
  setup();
  const tools = (modelId: string) => JSON.stringify([{operation:"t2i",model:{provider:"penguin-go",modelId}}]);
  expect(projectImageBinding(tools("gemini-nano-banana-3")).imageGenModel).toBe("gemini-nano-banana-3");
  expect(() => projectImageBinding(tools("unknown"))).toThrow("BUDGET_PRICE_UNKNOWN");
  expect(() => projectImageBinding("[]")).toThrow("BUDGET_PRICE_UNKNOWN");
});

it("publishes moments end-to-end via penguin CLI with gemini-nano-banana-3, $0.04 budget and modality token totals", async () => {
  root = mkdtempSync(join(tmpdir(), "moments-e2e-"));
  const cfg = resolveEmaConfig({ dataRoot: root });
  expect(readFileSync(cfg.configPath, "utf8")).not.toContain("[budget]");
  createPersona({ id: "first", name: "first", summary: "私聊内容不能外发" }, cfg.personasDir, cfg);

  const binDir = join(root, "bin");
  mkdirSync(binDir, { recursive: true });
  const pngB64 = readFileSync("icon.png").toString("base64");
  const cliPath = join(binDir, "penguin");
  writeFileSync(
    cliPath,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.env.PENGUIN_SESSION_ID !== undefined) {
  console.error("PENGUIN_SESSION_ID leaked into child env");
  process.exit(2);
}
const args = process.argv.slice(2);
if (args[0] === "tools" && args[1] === "list" && args.includes("--json")) {
  console.log(JSON.stringify([{ operation: "t2i", model: { provider: "penguin-go", modelId: "gemini-nano-banana-3" } }]));
  process.exit(0);
}
if (args[0] === "tools" && args[1] === "t2i") {
  const dashIdx = args.indexOf("--");
  if (dashIdx < 2 || !args[dashIdx + 1]) {
    console.error("Missing -- before prompt");
    process.exit(3);
  }
  const outIdx = args.indexOf("--out");
  if (outIdx < 0 || outIdx >= dashIdx || !args[outIdx + 1]) {
    console.error("Missing --out before --");
    process.exit(4);
  }
  const outDir = args[outIdx + 1];
  fs.writeFileSync(path.join(outDir, "moment.png"), Buffer.from(${JSON.stringify(pngB64)}, "base64"));
  console.log("[penguin] rendering t2i...");
  console.log(JSON.stringify({
    status: "ok",
    model: { provider: "penguin-go", modelId: "gemini-nano-banana-3" },
    usage: {
      prompt_tokens: { text: 35, image: 0 },
      response_tokens: { text: 0, image: 1120 },
    },
  }));
  process.exit(0);
}
process.exit(1);
`,
    "utf8",
  );
  chmodSync(cliPath, 0o755);

  const prevSessionId = process.env.PENGUIN_SESSION_ID;
  process.env.PENGUIN_SESSION_ID = "stale-session-id";
  try {
    const app = createEmaFormalRoutes({ dataRoot: root });
    const res = await app.request("/moments", {
      method: "POST",
      body: JSON.stringify({ action: "publish", personaId: "first" }),
    });
    expect(res.status).toBe(200);
    const feed: any = await res.json();
    expect(feed.posts).toHaveLength(1);
    expect(feed.posts[0].personaId).toBe("first");

    const imgRes = await app.request("/" + feed.posts[0].imageUrl);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/png");
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    expect(imgBuf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");

    const ledger = getOrCreateBudgetLedgerForPersona("first", cfg.personasDir);
    expect(ledger?.getSummary().imageGen.countToday).toBe(1);
    const entry = ledger?.listRecentEntries(10).find((e) => e.track === "image_gen");
    expect(entry).toMatchObject({
      track: "image_gen",
      provider: "penguin-go",
      model: "gemini-nano-banana-3",
      costUsd: 0.04,
      promptTokens: 35,
      responseTokens: 1120,
    });
  } finally {
    if (prevSessionId === undefined) delete process.env.PENGUIN_SESSION_ID;
    else process.env.PENGUIN_SESSION_ID = prevSessionId;
  }
});

it("still blocks concurrent config.toml budget changes with policy_changed and normalizes provider/tokens", () => {
  root = mkdtempSync(join(tmpdir(), "moments-policy-"));
  const cfg = resolveEmaConfig({ dataRoot: root });
  createPersona({ id: "first", name: "first", summary: "私聊内容不能外发" }, cfg.personasDir, cfg);
  const ledger = getOrCreateBudgetLedgerForPersona("first", cfg.personasDir)!;
  const latestCfg = loadEmaGlobalConfig(cfg.configPath);
  const binding = projectImageBinding(
    JSON.stringify([{ operation: "t2i", model: { provider: "Penguin-Go", modelId: "gemini-nano-banana-3" } }]),
  );
  expect(binding).toEqual({ imageGenProvider: "Penguin-Go", imageGenModel: "gemini-nano-banana-3" });
  expect(sumUsageTokens(42)).toBe(42);
  expect(sumUsageTokens({ text: 35, image: 0, thoughts: 7 })).toBe(42);
  expect(sumUsageTokens(undefined)).toBe(0);

  const policy = { ...validateBudgetPolicyConfig(latestCfg.budget), ...binding };
  updateEmaBudgetConfig(cfg.configPath, { imageGenEnabled: false });
  const reservation = reserveImage(
    ledger,
    latestCfg.budget,
    policy,
    cfg.configPath,
    {
      category: "image_gen_moment",
      world: "moments",
      itemId: "moments:2026-12-17",
      trigger: "manual_test",
      attribution: { scope: "persona", personaId: "first" },
    },
    binding,
  );
  expect(reservation.decision.allow).toBe(false);
  expect(reservation.decision.reason).toBe("policy_changed");
});

it("exposes settings state, reason, imageGen summary and history for done/blocked/expired entries while keeping posts done-only", async () => {
  const { cfg, render, request } = setup();
  await request({ personaId: "first", enabled: true, time: "00:00" });

  const initialFeed: any = await (await request()).json();
  const initialFirst = initialFeed.settings.find((s: any) => s.personaId === "first");
  const initialSecond = initialFeed.settings.find((s: any) => s.personaId === "second");
  expect(initialFirst).toMatchObject({
    personaId: "first",
    enabled: true,
    time: "00:00",
    state: "waiting",
    reason: null,
    updatedAt: null,
    imageGen: {
      enabled: true,
      todayUsd: 0,
      countToday: 0,
    },
  });
  expect(initialFirst.todayDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(initialFirst.imageGen.dailyCapUsd).toBeGreaterThan(0);
  expect(initialFirst.imageGen.maxPerDay).toBeGreaterThan(0);
  expect(initialSecond).toMatchObject({
    personaId: "second",
    enabled: false,
    state: "off",
    reason: null,
    updatedAt: null,
  });
  expect(initialFeed.posts).toEqual([]);
  expect(initialFeed.history).toEqual([]);

  // Block first via daily spending cap -> blocked entry with image_gen_daily_cap_reached:... in history & settings
  updateEmaBudgetConfig(cfg.configPath, { imageGenDailyCapUsd: 0.001 });
  await runMomentTick(cfg);
  expect(render).not.toHaveBeenCalled();

  const blockedFeed: any = await (await request()).json();
  expect(blockedFeed.posts).toEqual([]);
  const blockedFirst = blockedFeed.settings.find((s: any) => s.personaId === "first");
  expect(blockedFirst.state).toBe("blocked");
  expect(blockedFirst.reason).toMatch(/^image_gen_daily_cap_reached:/);
  expect(typeof blockedFirst.updatedAt).toBe("number");
  expect(blockedFirst.imageGen.dailyCapUsd).toBe(0.001);
  expect(blockedFeed.history).toHaveLength(1);
  expect(blockedFeed.history[0]).toMatchObject({
    personaId: "first",
    dayDate: blockedFirst.todayDate,
    state: "blocked",
    status: "请检查生图开关和预算",
    text: null,
    imageUrl: null,
  });
  expect(blockedFeed.history[0].reason).toMatch(/^image_gen_daily_cap_reached:/);

  // Restore budget cap and publish second -> posts has only done, history has both done and blocked
  updateEmaBudgetConfig(cfg.configPath, { imageGenDailyCapUsd: 1 });
  expect((await request({ action: "publish", personaId: "second" })).status).toBe(200);

  const mixedFeed: any = await (await request()).json();
  expect(mixedFeed.posts).toHaveLength(1);
  expect(mixedFeed.posts[0].personaId).toBe("second");

  const doneSecond = mixedFeed.settings.find((s: any) => s.personaId === "second");
  expect(doneSecond).toMatchObject({
    personaId: "second",
    state: "done",
    reason: null,
    imageGen: {
      enabled: true,
      countToday: 1,
    },
  });
  expect(doneSecond.imageGen.todayUsd).toBeGreaterThan(0);

  expect(mixedFeed.history).toHaveLength(2);
  const histSecond = mixedFeed.history.find((h: any) => h.personaId === "second");
  const histFirst = mixedFeed.history.find((h: any) => h.personaId === "first");
  expect(histSecond).toMatchObject({
    personaId: "second",
    state: "done",
    status: "今日已发布",
    reason: null,
    imageUrl: "moments/image?personaId=second&day=" + doneSecond.todayDate,
  });
  expect(typeof histSecond.text).toBe("string");
  expect(histFirst.state).toBe("blocked");
  expect(histFirst.imageUrl).toBeNull();

  // imageGen.enabled reflects kill switch and imageGenEnabled config
  const store = getOrCreateKernelStore(cfg);
  store.setKillSwitch("image_gen", true);
  const killedFeed: any = await (await request()).json();
  expect(killedFeed.settings.find((s: any) => s.personaId === "first").imageGen.enabled).toBe(false);
  store.setKillSwitch("image_gen", false);

  // Verify stale working entry maps to expired in history and settings, and image_gen_disabled reason surfaces
  const db = new DatabaseSync(join(cfg.world.dataDir, "moments.sqlite"));
  try {
    db.prepare(
      "INSERT INTO entries(actor,day,status,created,text,reason) VALUES(?,?,?,?,?,?)",
    ).run("first", "2020-01-02", "working", Date.now() - 200000, null, null);
    db.prepare(
      "INSERT INTO entries(actor,day,status,created,text,reason) VALUES(?,?,?,?,?,?)",
    ).run("second", "2020-01-01", "blocked", Date.now() - 300000, null, "image_gen_disabled");
  } finally {
    db.close();
  }
  const historyFeed: any = await (await request()).json();
  expect(historyFeed.posts).toHaveLength(1);
  const expiredItem = historyFeed.history.find((h: any) => h.id === "first_2020-01-02");
  expect(expiredItem).toMatchObject({
    personaId: "first",
    dayDate: "2020-01-02",
    state: "expired",
    status: "上次生成未确认，今日不再自动尝试",
    reason: null,
    imageUrl: null,
  });
  const disabledItem = historyFeed.history.find((h: any) => h.id === "second_2020-01-01");
  expect(disabledItem).toMatchObject({
    personaId: "second",
    dayDate: "2020-01-01",
    state: "blocked",
    reason: "image_gen_disabled",
    imageUrl: null,
  });
});

it("migrates legacy moments.sqlite without reason column automatically", async () => {
  const { cfg, request } = setup();
  const dbPath = join(cfg.world.dataDir, "moments.sqlite");
  mkdirSync(cfg.world.dataDir, { recursive: true });
  const legacyDb = new DatabaseSync(dbPath);
  try {
    legacyDb.exec(
      "CREATE TABLE schedules(actor TEXT PRIMARY KEY,enabled INTEGER NOT NULL,time TEXT NOT NULL,revision INTEGER NOT NULL);" +
        "CREATE TABLE entries(actor TEXT NOT NULL,day TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,text TEXT,PRIMARY KEY(actor,day));",
    );
    legacyDb
      .prepare("INSERT INTO entries(actor,day,status,created,text) VALUES(?,?,?,?,?)")
      .run("first", "2026-12-15", "done", 1700000000000, "旧记录手账");
    legacyDb
      .prepare("INSERT INTO entries(actor,day,status,created,text) VALUES(?,?,?,?,?)")
      .run("second", "2026-12-15", "blocked", 1700000001000, null);
  } finally {
    legacyDb.close();
  }

  const res = await request();
  expect(res.status).toBe(200);
  const feed: any = await res.json();
  expect(feed.posts).toHaveLength(1);
  expect(feed.posts[0].id).toBe("first_2026-12-15");
  expect(feed.history).toHaveLength(2);
  expect(feed.history.find((h: any) => h.id === "first_2026-12-15")).toMatchObject({
    state: "done",
    reason: null,
    text: "旧记录手账",
  });
  expect(feed.history.find((h: any) => h.id === "second_2026-12-15")).toMatchObject({
    state: "blocked",
    reason: null,
    imageUrl: null,
  });

  const migratedDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const cols = migratedDb.prepare("PRAGMA table_info(entries)").all() as Array<{ name?: string }>;
    expect(cols.some((c) => c.name === "reason")).toBe(true);
  } finally {
    migratedDb.close();
  }

  // Subsequent blocked publish writes reason to migrated table cleanly
  updateEmaBudgetConfig(cfg.configPath, { imageGenDailyCapUsd: 0.001 });
  expect((await request({ action: "publish", personaId: "first" })).status).toBe(409);
  const afterFeed: any = await (await request()).json();
  const todayFirst = afterFeed.settings.find((s: any) => s.personaId === "first");
  expect(todayFirst.state).toBe("blocked");
  expect(todayFirst.reason).toMatch(/^image_gen_daily_cap_reached:/);
});


it("checks the formal disable marker and keeps upstream error text out of persisted/public reasons", async () => {
  const { cfg, render, request } = setup();
  const { getAgentStateDir } = await import("../src/shared.js");
  for (const personaId of ["first", "second"]) await request({ personaId, enabled: true, time: "00:00" });
  const dir = getAgentStateDir("first", cfg);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".ema_disabled"), "");
  render.mockRejectedValueOnce(new Error("synthetic_private_diagnostic"));
  await runMomentTick(cfg);
  expect(render).toHaveBeenCalledTimes(1);
  expect((await request({ personaId: "first", action: "publish" })).status).toBe(409);
  expect(await (await request()).text()).not.toContain("synthetic_private_diagnostic");
  const db = new DatabaseSync(join(cfg.world.dataDir, "moments.sqlite"), { readOnly: true });
  try {
    expect(db.prepare("SELECT actor,reason FROM entries").all()).toEqual([{ actor: "second", reason: "t2i_error" }]);
  } finally { db.close(); }
});
