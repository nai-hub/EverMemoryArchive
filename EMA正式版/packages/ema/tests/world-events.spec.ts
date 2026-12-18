import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DAILY_WORLD_EVENT_CAP,
  EmaBetaWorldKernelStore,
  KILL_SWITCH_KEYS,
  MAX_WORLD_EVENT_DURATION_MS,
  TASK_BUDGET_CAPS,
  WORLD_EVENT_DRIFT_COOLDOWN_MS,
  WORLD_EVENT_GLOBAL_COOLDOWN_MS,
  WORLD_EVENT_PLACE_COOLDOWN_MS,
  computeChanceWindowRoll,
  evaluateWorldWeather,
  getOfferingBySourceId,
} from "../src/index.js";

const A = "atori";
const B = "sora";
const HOUR = 3600_000;
// 2026-06-15 10:00:00 Asia/Shanghai (UTC+8 => 02:00 UTC)
const T0 = Date.UTC(2026, 5, 15, 2, 0, 0);

let dir: string;
let store: EmaBetaWorldKernelStore;
let db: DatabaseSync;

function submitActorIntent(
  personaId: string,
  extra: Omit<Parameters<EmaBetaWorldKernelStore["submitIntent"]>[0], "personaId" | "expectedFactToken"> & {
    expectedFactToken?: string;
  },
) {
  const factToken = extra.expectedFactToken ?? store.ensurePresence(personaId).factToken;
  return store.submitIntent({
    personaId,
    expectedFactToken: factToken,
    ...extra,
  });
}

function openStore() {
  store = new EmaBetaWorldKernelStore(path.join(dir, "world-kernel.sqlite"));
  db = new DatabaseSync(store.dbPath);
}

function closeStore() {
  db.close();
  store.close();
}

function enableS5() {
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_commitment_admission", false);
  store.setKillSwitch("autonomous_cycle", false);
}

function installAbundance() {
  enableS5();
  const res = store.installAbundanceBatch1({ personaId: A, dryRun: false, nowMs: T0 });
  expect(res.applied).toBe(true);
}

describe("World Agent Phase A: World Events, Chance Gate & Local Projection", () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-world-events-"));
    openStore();
  });

  afterEach(() => {
    closeStore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("registers world_chance_events kill switch (default enabled) and world_event budget caps", () => {
    expect(KILL_SWITCH_KEYS).toContain("world_chance_events");
    const switches = store.getKillSwitches();
    expect(switches.world_chance_events).toBe(false);
    expect(store.isKillSwitchDisabled("world_chance_events")).toBe(false);

    expect(TASK_BUDGET_CAPS.world_event).toEqual({
      textAttempts: 2,
      embeddingAttempts: 0,
      inputTokens: 16000,
      outputTokens: 2000,
      retrievalTokens: 0,
      contextItems: 32,
    });

    const budgetOk = store.tryConsumeTaskBudget({
      naturalKey: "world_event:2026-06-15:slot-2",
      taskType: "world_event",
      personaId: "world_agent",
      dayDate: "2026-06-15",
      delta: { textAttempts: 1, inputTokens: 4000, outputTokens: 500, contextItems: 12 },
    });
    expect(budgetOk.allowed).toBe(true);

    const budgetOver = store.tryConsumeTaskBudget({
      naturalKey: "world_event:2026-06-15:slot-2-over",
      taskType: "world_event",
      personaId: "world_agent",
      dayDate: "2026-06-15",
      delta: { textAttempts: 3 },
    });
    expect(budgetOver.allowed).toBe(false);
  });

  it("handles none proposals cleanly and validates all 5 whitelisted event kinds", () => {
    installAbundance();

    // 0. none -> quiet skip, zero DB writes
    const noneRes = store.proposeWorldEvent({ eventKind: "none" });
    expect(noneRes).toEqual({
      accepted: true,
      skippedNone: true,
      reasonCode: "WORLD_EVENT_QUIET_NONE",
    });
    expect(store.listWorldEvents()).toHaveLength(0);

    // Unknown eventKind rejected
    const badKind = store.proposeWorldEvent({
      naturalKey: "bad-kind",
      eventKind: "meteor_strike" as never,
      placeId: "lighthouse-square",
      title: "X",
      description: "Y",
      provenanceKind: "town_notice",
      provenanceRef: "ref:1",
      nowMs: T0,
      expiresAt: T0 + HOUR,
    });
    expect(badKind.accepted).toBe(false);
    expect(badKind.reasonCode).toBe("INVALID_EVENT_KIND");

    // 1. supply_shift
    const beforeSource = getOfferingBySourceId(db, "src:bakery:croissant")!;
    expect(beforeSource.opensHour).toBe(18);
    const supplyRes = store.proposeWorldEvent({
      naturalKey: "evt-supply-1",
      eventKind: "supply_shift",
      scope: "shared_town",
      placeId: "midnight-bakery",
      targetRef: "src:bakery:croissant",
      title: "黄油配送延迟",
      description: "今晚的牛角包出炉推迟一小时。",
      provenanceKind: "supply_delay",
      provenanceRef: "source:src:bakery:croissant",
      delayHours: 1,
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(supplyRes.accepted).toBe(true);
    expect(supplyRes.event?.eventKind).toBe("supply_shift");
    expect(getOfferingBySourceId(db, "src:bakery:croissant")!.opensHour).toBe(19);
    const socialRows = db
      .prepare("SELECT * FROM world_social_events WHERE place_id = 'midnight-bakery'")
      .all() as Array<Record<string, unknown>>;
    expect(socialRows.length).toBe(1);

    // 2. facility_pause
    const pauseRes = store.proposeWorldEvent({
      naturalKey: "evt-pause-1",
      eventKind: "facility_pause",
      scope: "public",
      placeId: "lighthouse-square",
      targetRef: "obj:square-bench",
      title: "木漆维护",
      description: "长椅刚刷了护木油，暂不能坐。",
      provenanceKind: "facility_maintenance",
      provenanceRef: "maintenance:square-bench",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(pauseRes.accepted).toBe(true);
    const benchRow = db
      .prepare("SELECT state_text FROM world_objects WHERE object_id = 'obj:square-bench'")
      .get() as { state_text: string };
    expect(benchRow.state_text).toBe("暂停使用（木漆维护）");

    // 3. weather_gust
    const weatherRes = store.proposeWorldEvent({
      naturalKey: "evt-weather-1",
      eventKind: "weather_gust",
      scope: "public",
      placeId: "lighthouse-square",
      title: "骤起海雨",
      description: "南岸飘来一阵急雨，空气转凉。",
      provenanceKind: "weather_shift",
      provenanceRef: "weather:coastal-squall",
      weatherCondition: "rainy",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(weatherRes.accepted).toBe(true);
    const weatherNow = evaluateWorldWeather(T0, { db });
    expect(weatherNow.isRainy).toBe(true);

    // 4. town_board_notice
    const noticeRes = store.proposeWorldEvent({
      naturalKey: "evt-notice-1",
      eventKind: "town_board_notice",
      scope: "shared_town",
      placeId: "bookshop",
      title: "旧书交换角",
      description: "本周末书店门口摆出了居民旧书交换篮。",
      provenanceKind: "town_notice",
      provenanceRef: "board:bookshop:1",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 3 * HOUR,
      bypassCooldown: true,
    });
    expect(noticeRes.accepted).toBe(true);

    // 5. lost_or_washed_ashore
    const driftRes = store.proposeWorldEvent({
      naturalKey: "evt-drift-1",
      eventKind: "lost_or_washed_ashore",
      scope: "public",
      placeId: "town-park",
      title: "彩绘玻璃漂流瓶",
      description: "公园长椅边留着一只被海风吹来的蓝色小玻璃瓶。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:town-park:1",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 3 * HOUR,
      bypassCooldown: true,
    });
    expect(driftRes.accepted).toBe(true);
    const driftItemId = String(driftRes.event?.payload.driftItemId);
    expect(driftItemId).toBe(`drift:${driftRes.event!.eventId}`);
    const itemProj = store.getItemProjection(driftItemId);
    expect(itemProj).not.toBeNull();
    expect(itemProj?.placeId).toBe("town-park");
    expect(itemProj?.allowedUses).toContain("use:inspect");
    expect(itemProj?.meta.portable).toBe(true);

    // Disallowed place for lost_or_washed_ashore (bookshop is indoor)
    const badDrift = store.proposeWorldEvent({
      naturalKey: "evt-drift-bad-place",
      eventKind: "lost_or_washed_ashore",
      placeId: "bookshop",
      title: "不该出现的漂流物",
      description: "室内不该冲上漂流物。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:bad",
      nowMs: T0,
      expiresAt: T0 + HOUR,
      bypassCooldown: true,
    });
    expect(badDrift.accepted).toBe(false);
    expect(badDrift.reasonCode).toBe("INVALID_EVENT_TARGET");

    // Verify isolation: actor_presence, actor_needs, daily_plans, actor_experiences untouched
    expect(db.prepare("SELECT COUNT(*) AS cnt FROM actor_presence").get()).toEqual({ cnt: 0 });
    expect(db.prepare("SELECT COUNT(*) AS cnt FROM actor_needs").get()).toEqual({ cnt: 0 });
    expect(db.prepare("SELECT COUNT(*) AS cnt FROM daily_plans").get()).toEqual({ cnt: 0 });
    expect(db.prepare("SELECT COUNT(*) AS cnt FROM actor_experiences").get()).toEqual({ cnt: 0 });
  });

  it("fails closed on kill switch, private places, missing provenance, and invalid durations", () => {
    store.upsertPlace({
      placeId: "residence-atori",
      name: "亚托莉的小屋",
      kind: "home",
      description: "私人住处",
      isPrivate: false,
      connections: ["lighthouse-square"],
      scope: "residence",
      ownerPersonaId: A,
    });

    // Private / residence places rejected
    for (const badPlaceId of ["private-storage", "home-living-room", "residence-atori", "nonexistent-place"]) {
      const res = store.proposeWorldEvent({
        naturalKey: `priv-${badPlaceId}`,
        eventKind: "town_board_notice",
        placeId: badPlaceId,
        title: "测试公告",
        description: "不应落到私密地点",
        provenanceKind: "town_notice",
        provenanceRef: "board:1",
        nowMs: T0,
        expiresAt: T0 + HOUR,
      });
      expect(res.accepted).toBe(false);
      expect(res.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");
    }

    // Missing or mismatched provenance
    const noProv = store.proposeWorldEvent({
      naturalKey: "missing-prov",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "缺少来源",
      description: "没有 provenanceRef",
      provenanceKind: "town_notice",
      provenanceRef: "",
      nowMs: T0,
      expiresAt: T0 + HOUR,
    });
    expect(noProv.accepted).toBe(false);
    expect(noProv.reasonCode).toBe("MISSING_PROVENANCE");

    const wrongProv = store.proposeWorldEvent({
      naturalKey: "wrong-prov",
      eventKind: "weather_gust",
      placeId: "lighthouse-square",
      title: "错误来源",
      description: "来源类型不匹配",
      provenanceKind: "town_notice",
      provenanceRef: "board:1",
      weatherCondition: "breezy",
      nowMs: T0,
      expiresAt: T0 + HOUR,
    });
    expect(wrongProv.accepted).toBe(false);
    expect(wrongProv.reasonCode).toBe("MISSING_PROVENANCE");

    // Invalid durations (> 6h, <= 0)
    const tooLong = store.proposeWorldEvent({
      naturalKey: "too-long",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "超时事件",
      description: "超过 6 小时上限",
      provenanceKind: "town_notice",
      provenanceRef: "board:long",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + MAX_WORLD_EVENT_DURATION_MS + 1,
    });
    expect(tooLong.accepted).toBe(false);
    expect(tooLong.reasonCode).toBe("INVALID_EVENT_DURATION");

    const inverted = store.proposeWorldEvent({
      naturalKey: "inverted",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "倒置时间",
      description: "expiresAt <= startsAt",
      provenanceKind: "town_notice",
      provenanceRef: "board:inv",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0,
    });
    expect(inverted.accepted).toBe(false);
    expect(inverted.reasonCode).toBe("INVALID_EVENT_DURATION");

    // Kill switch blocks proposal
    store.setKillSwitch("world_chance_events", true);
    const ksRes = store.proposeWorldEvent({
      naturalKey: "ks-blocked",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "开关关闭",
      description: "应被拦截",
      provenanceKind: "town_notice",
      provenanceRef: "board:ks",
      nowMs: T0,
      expiresAt: T0 + HOUR,
    });
    expect(ksRes.accepted).toBe(false);
    expect(ksRes.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_chance_events");
  });

  it("supports idempotent naturalKey replay and rejects conflicting payloads", () => {
    const baseInput = {
      naturalKey: "nk-idempotent-1",
      eventKind: "town_board_notice" as const,
      placeId: "lighthouse-square",
      title: "灯塔维修通知",
      description: "今晚广场旁将展示老照片。",
      provenanceKind: "town_notice" as const,
      provenanceRef: "board:lighthouse:photo",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 2 * HOUR,
    };

    const first = store.proposeWorldEvent(baseInput);
    expect(first.accepted).toBe(true);
    expect(first.replayed).toBe(false);

    // Identical replay succeeds even immediately inside global cooldown
    const replay = store.proposeWorldEvent(baseInput);
    expect(replay.accepted).toBe(true);
    expect(replay.replayed).toBe(true);
    expect(replay.event?.eventId).toBe(first.event?.eventId);

    // Modified content with same naturalKey is rejected as conflict
    const conflict = store.proposeWorldEvent({
      ...baseInput,
      description: "内容被悄悄改写了。",
    });
    expect(conflict.accepted).toBe(false);
    expect(conflict.reasonCode).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("enforces daily cap (2), global cooldown (4h), place cooldown (12h), and drift cooldown (48h)", () => {
    installAbundance();

    // Event 1 at T0 at town-park (drift)
    const e1 = store.proposeWorldEvent({
      naturalKey: "cd-1",
      eventKind: "lost_or_washed_ashore",
      placeId: "town-park",
      title: "贝壳风铃碎片",
      description: "落了一枚漂亮的小贝壳。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:1",
      nowMs: T0,
      expiresAt: T0 + 2 * HOUR,
    });
    expect(e1.accepted).toBe(true);

    // 2h later (< 4h global cooldown) at different place -> WORLD_EVENT_COOLDOWN_ACTIVE
    const tooSoonGlobal = store.proposeWorldEvent({
      naturalKey: "cd-global-fail",
      eventKind: "town_board_notice",
      placeId: "bookshop",
      title: "读书会",
      description: "下午有小型读书会。",
      provenanceKind: "town_notice",
      provenanceRef: "board:bookshop",
      nowMs: T0 + 2 * HOUR,
      expiresAt: T0 + 4 * HOUR,
    });
    expect(tooSoonGlobal.accepted).toBe(false);
    expect(tooSoonGlobal.reasonCode).toBe("WORLD_EVENT_COOLDOWN_ACTIVE");

    // 5h later (> 4h global cooldown) at SAME place (town-park < 12h) -> PLACE_EVENT_COOLDOWN_ACTIVE
    const tooSoonPlace = store.proposeWorldEvent({
      naturalKey: "cd-place-fail",
      eventKind: "town_board_notice",
      placeId: "town-park",
      title: "公园通知",
      description: "公园草坪养护中。",
      provenanceKind: "town_notice",
      provenanceRef: "board:park",
      nowMs: T0 + WORLD_EVENT_GLOBAL_COOLDOWN_MS + HOUR,
      expiresAt: T0 + WORLD_EVENT_GLOBAL_COOLDOWN_MS + 3 * HOUR,
    });
    expect(tooSoonPlace.accepted).toBe(false);
    expect(tooSoonPlace.reasonCode).toBe("PLACE_EVENT_COOLDOWN_ACTIVE");

    // 5h later at DIFFERENT place (lighthouse-square), drift kind (< 48h) -> DRIFT_EVENT_COOLDOWN_ACTIVE
    const tooSoonDrift = store.proposeWorldEvent({
      naturalKey: "cd-drift-fail",
      eventKind: "lost_or_washed_ashore",
      placeId: "lighthouse-square",
      title: "海玻璃",
      description: "海边捡到一块海玻璃。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:2",
      nowMs: T0 + WORLD_EVENT_GLOBAL_COOLDOWN_MS + HOUR,
      expiresAt: T0 + WORLD_EVENT_GLOBAL_COOLDOWN_MS + 3 * HOUR,
    });
    expect(tooSoonDrift.accepted).toBe(false);
    expect(tooSoonDrift.reasonCode).toBe("DRIFT_EVENT_COOLDOWN_ACTIVE");

    // 5h later at DIFFERENT place (bookshop) with town_board_notice -> accepted (2nd event today)
    const e2 = store.proposeWorldEvent({
      naturalKey: "cd-2",
      eventKind: "town_board_notice",
      placeId: "bookshop",
      title: "新书到店",
      description: "书店今天上架了几本散文集。",
      provenanceKind: "town_notice",
      provenanceRef: "board:bookshop:2",
      nowMs: T0 + WORLD_EVENT_GLOBAL_COOLDOWN_MS + HOUR,
      expiresAt: T0 + WORLD_EVENT_GLOBAL_COOLDOWN_MS + 3 * HOUR,
    });
    expect(e2.accepted).toBe(true);

    // 10h later (same Shanghai day, >= 4h since e2, different place) -> DAILY_WORLD_EVENT_CAP_REACHED
    const dailyCapFail = store.proposeWorldEvent({
      naturalKey: "cd-daily-fail",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "第三次事件",
      description: "今日已达 2 次上限。",
      provenanceKind: "town_notice",
      provenanceRef: "board:cap",
      nowMs: T0 + 10 * HOUR,
      expiresAt: T0 + 12 * HOUR,
    });
    expect(dailyCapFail.accepted).toBe(false);
    expect(dailyCapFail.reasonCode).toBe("DAILY_WORLD_EVENT_CAP_REACHED");
    expect(DAILY_WORLD_EVENT_CAP).toBe(2);

    // Next Shanghai day (+24h) -> allowed after place cooldown (12h) passes; drift still blocked until 48h
    const nextDay = T0 + 24 * HOUR;
    const e3 = store.proposeWorldEvent({
      naturalKey: "cd-next-day",
      eventKind: "town_board_notice",
      placeId: "town-park",
      title: "次日公告",
      description: "新的一天。",
      provenanceKind: "town_notice",
      provenanceRef: "board:next",
      nowMs: nextDay,
      expiresAt: nextDay + 2 * HOUR,
    });
    expect(e3.accepted).toBe(true);

    // After 48h, drift is allowed again
    const after48h = T0 + WORLD_EVENT_DRIFT_COOLDOWN_MS + HOUR;
    const e4 = store.proposeWorldEvent({
      naturalKey: "cd-drift-ok",
      eventKind: "lost_or_washed_ashore",
      placeId: "lighthouse-square",
      title: "光滑海螺",
      description: "涨潮后留下的小小海螺。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:48h",
      nowMs: after48h,
      expiresAt: after48h + 2 * HOUR,
    });
    expect(e4.accepted).toBe(true);
    expect(WORLD_EVENT_PLACE_COOLDOWN_MS).toBe(12 * HOUR);
  });

  it("blocks interact during facility_pause with FACILITY_PAUSED and restores state_text on expiry", () => {
    store.ensurePresence(A);
    // Move actor A to lighthouse-square
    const moveRes = submitActorIntent(A, {
      idempotencyKey: "move-sq-1",
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      nowMs: T0,
    });
    expect(moveRes.accepted).toBe(true);

    const beforeObj = store.listObjects("lighthouse-square").find((o) => o.objectId === "obj:square-bench")!;
    const originalStateText = beforeObj.stateText;

    const pauseRes = store.proposeWorldEvent({
      naturalKey: "pause-bench-1",
      eventKind: "facility_pause",
      placeId: "lighthouse-square",
      targetRef: "obj:square-bench",
      title: "长椅刷漆中",
      description: "广场长椅正在重新刷漆维护。",
      provenanceKind: "facility_maintenance",
      provenanceRef: "maint:bench",
      nowMs: T0,
      startsAt: T0,
      expiresAt: T0 + 2 * HOUR,
    });
    expect(pauseRes.accepted).toBe(true);

    // Interact during pause is blocked with FACILITY_PAUSED
    const blockedInteract = submitActorIntent(A, {
      idempotencyKey: "interact-paused-1",
      actionId: "interact:obj:square-bench",
      targetObjectId: "obj:square-bench",
      nowMs: T0 + 30 * 60_000,
    });
    expect(blockedInteract.accepted).toBe(false);
    expect(blockedInteract.reasonCode).toBe("FACILITY_PAUSED");

    // Expire due events at T0 + 2h
    const expRes = store.expireDueWorldEvents(T0 + 2 * HOUR);
    expect(expRes.expiredCount).toBe(1);
    expect(expRes.resolvedCount).toBe(0);

    // Idempotent second call does nothing
    const expAgain = store.expireDueWorldEvents(T0 + 2 * HOUR);
    expect(expAgain).toEqual({ expiredCount: 0, resolvedCount: 0, eventIds: [] });

    // State text restored & interact works again
    const restoredObj = store.listObjects("lighthouse-square").find((o) => o.objectId === "obj:square-bench")!;
    expect(restoredObj.stateText).toBe(originalStateText);

    const okInteract = submitActorIntent(A, {
      idempotencyKey: "interact-resumed-1",
      actionId: "interact:obj:square-bench",
      targetObjectId: "obj:square-bench",
      nowMs: T0 + 2 * HOUR + 1000,
    });
    expect(okInteract.accepted).toBe(true);
  });

  it("restores supply_shift, weather_gust, and handles lost_or_washed_ashore expiry vs pickup", () => {
    installAbundance();
    enableS5();

    // Set a prior weather override to confirm weather_gust restores it rather than wiping it
    store.setWeatherOverride({ condition: "cloudy", temperature: "mild", summary: "微阴温和" });

    const supplyRes = store.proposeWorldEvent({
      naturalKey: "exp-supply",
      eventKind: "supply_shift",
      placeId: "midnight-bakery",
      targetRef: "src:bakery:croissant",
      title: "面粉晚到",
      description: "今晚延后 2 小时出炉。",
      provenanceKind: "supply_delay",
      provenanceRef: "source:src:bakery:croissant",
      delayHours: 2,
      nowMs: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(supplyRes.accepted).toBe(true);
    expect(getOfferingBySourceId(db, "src:bakery:croissant")!.opensHour).toBe(20);

    const weatherRes = store.proposeWorldEvent({
      naturalKey: "exp-weather",
      eventKind: "weather_gust",
      placeId: "lighthouse-square",
      title: "傍晚阵风",
      description: "海边风力增大。",
      provenanceKind: "weather_shift",
      provenanceRef: "weather:gust",
      weatherCondition: "breezy",
      nowMs: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(weatherRes.accepted).toBe(true);
    expect(evaluateWorldWeather(T0, { db }).condition).toBe("windy");

    // Drift 1: untouched -> archived & expired
    const driftUntouched = store.proposeWorldEvent({
      naturalKey: "exp-drift-untouched",
      eventKind: "lost_or_washed_ashore",
      placeId: "town-park",
      title: "遗落的小羽毛",
      description: "草地上留着一根白羽毛。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:untouched",
      nowMs: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(driftUntouched.accepted).toBe(true);
    const untouchedItemId = String(driftUntouched.event!.payload.driftItemId);

    // Drift 2: picked up by actor A & placed at home -> preserved & resolved
    const driftTaken = store.proposeWorldEvent({
      naturalKey: "exp-drift-taken",
      eventKind: "lost_or_washed_ashore",
      placeId: "lighthouse-square",
      title: "发光海玻璃",
      description: "一块圆润的浅绿海玻璃。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:taken",
      nowMs: T0,
      expiresAt: T0 + 2 * HOUR,
      bypassCooldown: true,
    });
    expect(driftTaken.accepted).toBe(true);
    const takenItemId = String(driftTaken.event!.payload.driftItemId);

    store.ensurePresence(A);
    expect(
      submitActorIntent(A, {
        idempotencyKey: "move-for-drift",
        actionId: "move:lighthouse-square",
        targetLocationId: "lighthouse-square",
        nowMs: T0 + 1000,
      }).accepted,
    ).toBe(true);
    const oppTake = store.computeDecisionOpportunity(A);
    const takeOption = oppTake.allowedTransitions.find((t) => t.actionId === `take:${takenItemId}`)!;
    expect(takeOption).toBeDefined();
    const takeReceipt = submitActorIntent(A, {
      idempotencyKey: "take-drift-1",
      opportunityId: oppTake.opportunityId,
      expectedGeneration: oppTake.runtimeGeneration,
      expectedFactToken: oppTake.factToken,
      actionId: takeOption.actionId,
      targetLocationId: takeOption.targetLocationId,
      targetItemId: takeOption.targetItemId,
      expectedItemRevision: takeOption.itemRevision,
      expectedPlacementRevision: takeOption.placementRevision,
      nowMs: T0 + 2000,
    });
    expect(takeReceipt.accepted).toBe(true);
    expect(
      submitActorIntent(A, {
        idempotencyKey: "move-home-for-drift",
        actionId: "move:home-living-room",
        targetLocationId: "home-living-room",
        nowMs: T0 + 3000,
      }).accepted,
    ).toBe(true);
    const oppPlace = store.computeDecisionOpportunity(A);
    const placeOption = oppPlace.allowedTransitions.find(
      (t) => t.actionId === `place:${takenItemId}` && t.targetContainerId === "slot:home-living-room:surface",
    )!;
    expect(placeOption).toBeDefined();
    expect(
      submitActorIntent(A, {
        idempotencyKey: "place-home-for-drift",
        opportunityId: oppPlace.opportunityId,
        expectedGeneration: oppPlace.runtimeGeneration,
        expectedFactToken: oppPlace.factToken,
        actionId: placeOption.actionId,
        targetLocationId: placeOption.targetLocationId,
        targetItemId: placeOption.targetItemId,
        targetContainerId: placeOption.targetContainerId,
        expectedItemRevision: placeOption.itemRevision,
        expectedPlacementRevision: placeOption.placementRevision,
        expectedContainerRevision: placeOption.containerRevision,
        nowMs: T0 + 4000,
      }).accepted,
    ).toBe(true);

    // Expire all 4 events
    const exp = store.expireDueWorldEvents(T0 + 2 * HOUR);
    expect(exp.expiredCount).toBe(3); // supply_shift, weather_gust, untouched drift
    expect(exp.resolvedCount).toBe(1); // taken drift

    // Verify restorations
    expect(getOfferingBySourceId(db, "src:bakery:croissant")!.opensHour).toBe(18);
    expect(evaluateWorldWeather(T0 + 2 * HOUR, { db }).summary).toBe("微阴温和");

    // Untouched drift item archived and placement cleared
    const untouchedRow = db
      .prepare("SELECT lifecycle FROM world_items WHERE item_id = ?")
      .get(untouchedItemId) as { lifecycle: string };
    expect(untouchedRow.lifecycle).toBe("archived");
    expect(store.getItemProjection(untouchedItemId)).toBeNull();

    // Taken & placed-at-home drift item stays active at home-living-room and event is resolved
    const takenProjAfter = store.getItemProjection(takenItemId);
    expect(takenProjAfter).not.toBeNull();
    expect(takenProjAfter?.lifecycle).toBe("active");
    expect(takenProjAfter?.placeId).toBe("home-living-room");
    const resolvedEvt = store.listWorldEvents({ status: "resolved" }).find((e) => e.eventId === driftTaken.event!.eventId);
    expect(resolvedEvt?.status).toBe("resolved");
  });

  it("enforces local perception isolation in getSnapshot, buildContextManifestXml, and listWorldEvents", () => {
    installAbundance();
    enableS5();

    const notice = store.proposeWorldEvent({
      naturalKey: "loc-notice",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "海湾市集预告",
      description: "今晚广场有小型灯笼展。",
      provenanceKind: "town_notice",
      provenanceRef: "board:market",
      nowMs: T0,
      expiresAt: T0 + 3 * HOUR,
      bypassCooldown: true,
    });
    const drift = store.proposeWorldEvent({
      naturalKey: "loc-drift",
      eventKind: "lost_or_washed_ashore",
      placeId: "lighthouse-square",
      title: "海潮木牌",
      description: "浪花冲上一块刻着星星的小木牌。",
      provenanceKind: "public_drift",
      provenanceRef: "drift:wood",
      nowMs: T0,
      expiresAt: T0 + 3 * HOUR,
      bypassCooldown: true,
    });
    const gust = store.proposeWorldEvent({
      naturalKey: "loc-gust",
      eventKind: "weather_gust",
      placeId: "town-park",
      title: "细雨微凉",
      description: "全镇下起一阵清凉的微雨。",
      provenanceKind: "weather_shift",
      provenanceRef: "weather:drizzle",
      weatherCondition: "rainy",
      nowMs: T0,
      expiresAt: T0 + 3 * HOUR,
      bypassCooldown: true,
    });
    expect(notice.accepted && drift.accepted && gust.accepted).toBe(true);

    // Actor A is at home-living-room
    store.ensurePresence(A);
    const homeSnap = store.getSnapshot(A, { nowMs: T0 + 1000 });
    expect(homeSnap.presence.currentLocationId).toBe("home-living-room");
    // Only town-wide weather_gust is visible at home; square notice & drift are NOT leaked!
    expect(homeSnap.activeWorldEvents?.map((e) => e.eventKind)).toEqual(["weather_gust"]);
    expect(homeSnap.placeItems?.some((it) => it.itemId.startsWith("drift:"))).toBe(false);

    const homeXml = store.buildContextManifestXml(A, { nowMs: T0 + 1000 });
    expect(homeXml).toContain("<ActiveWorldEvents>");
    expect(homeXml).toContain("细雨微凉");
    expect(homeXml).not.toContain("海湾市集预告");
    expect(homeXml).not.toContain("海潮木牌");

    // Move Actor A to lighthouse-square -> now square notice, drift, and weather_gust are all visible!
    expect(
      submitActorIntent(A, {
        idempotencyKey: "move-sq-local",
        actionId: "move:lighthouse-square",
        targetLocationId: "lighthouse-square",
        nowMs: T0 + 2000,
      }).accepted,
    ).toBe(true);

    const squareSnap = store.getSnapshot(A, { nowMs: T0 + 3000 });
    const visibleIds = new Set(squareSnap.activeWorldEvents?.map((e) => e.eventId));
    expect(visibleIds.has(notice.event!.eventId)).toBe(true);
    expect(visibleIds.has(drift.event!.eventId)).toBe(true);
    expect(visibleIds.has(gust.event!.eventId)).toBe(true);
    expect(squareSnap.placeItems?.some((it) => it.itemId === drift.event!.payload.driftItemId)).toBe(true);

    const squareXml = store.buildContextManifestXml(A, { nowMs: T0 + 3000 });
    expect(squareXml).toContain("海湾市集预告");
    expect(squareXml).toContain("海潮木牌");

    // listWorldEvents query
    expect(store.listWorldEvents({ status: "active", limit: 2 })).toHaveLength(2);
    expect(store.listWorldEvents({ status: "active" })).toHaveLength(3);
  });

  it("evaluates Chance Gate rules and guarantees zero privacy leakage in buildWorldAgentPublicContext", () => {
    installAbundance();

    // Outside active hours (03:00 Asia/Shanghai = 19:00 UTC previous day)
    const nightMs = Date.UTC(2026, 5, 14, 19, 0, 0);
    const nightGate = store.evaluateWorldChanceOpportunity(nightMs);
    expect(nightGate.eligible).toBe(false);
    expect(nightGate.reason).toBe("OUTSIDE_ACTIVE_HOURS");

    // Find a day whose slot-2 (10:00 Shanghai) deterministically falls into QUIET_WINDOW_SKIP (< 0.45)
    let quietDayMs = T0;
    for (let d = 1; d <= 25; d++) {
      const candidateMs = Date.UTC(2026, 5, d, 2, 0, 0);
      const dayStr = `2026-06-${String(d).padStart(2, "0")}`;
      if (computeChanceWindowRoll(dayStr, 10).roll < 0.45) {
        quietDayMs = candidateMs;
        break;
      }
    }
    const quietSkip = store.evaluateWorldChanceOpportunity(quietDayMs);
    expect(quietSkip.eligible).toBe(false);
    expect(quietSkip.reason).toBe("QUIET_WINDOW_SKIP");

    // forceRollEligible skips the probability dice
    const forced = store.evaluateWorldChanceOpportunity(quietDayMs, { forceRollEligible: true });
    expect(forced.eligible).toBe(true);
    expect(forced.candidates?.places.length).toBeGreaterThan(0);
    expect(forced.candidates?.sources.length).toBeGreaterThan(0);
    expect(forced.candidates?.objects.length).toBeGreaterThan(0);
    expect(forced.candidates?.weatherGustEligible).toBe(true);
    expect(forced.candidates?.driftEligible).toBe(true);

    // Seed sensitive private secrets across ALL private/personal tables & places
    const SECRET_CHAT = "SECRET_CHAT_TOKEN_9911";
    const SECRET_EXP = "SECRET_EXPERIENCE_TOKEN_8822";
    const SECRET_PLAN = "SECRET_DAILY_PLAN_TOKEN_7733";
    const SECRET_KNOWLEDGE = "SECRET_KNOWLEDGE_TOKEN_6644";
    const SECRET_STORAGE = "SECRET_PRIVATE_STORAGE_TOKEN_5555";
    const SECRET_RESIDENCE = "SECRET_RESIDENCE_TOKEN_4466";

    store.ensurePresence(A);
    store.ensurePresence(B);
    store.upsertPlace({
      placeId: "residence-sora",
      name: `空的小屋-${SECRET_RESIDENCE}`,
      kind: "home",
      description: `秘密住处 ${SECRET_RESIDENCE}`,
      isPrivate: false,
      connections: ["lighthouse-square"],
      scope: "residence",
      ownerPersonaId: B,
    });
    db.prepare(
      `INSERT INTO world_objects (object_id, place_id, name, description, state_text, interaction_count)
       VALUES (?, 'private-storage', ?, ?, ?, 0)`,
    ).run("obj:private-diary-box", `私密盒-${SECRET_STORAGE}`, `绝不泄露-${SECRET_STORAGE}`, SECRET_STORAGE);
    store.recordActorExperience({
      personaId: A,
      kind: "thought",
      summary: `内心想法 ${SECRET_EXP}`,
      subjectiveNote: SECRET_CHAT,
      occurredAt: quietDayMs,
    });
    db.prepare(
      `INSERT INTO daily_plans (plan_id, persona_id, day_date, items_json, model, source, revision, created_at, updated_at)
       VALUES ('plan-1', ?, '2026-06-15', ?, 'mock', 'llm', 1, ?, ?)`,
    ).run(A, JSON.stringify([{ title: SECRET_PLAN }]), quietDayMs, quietDayMs);
    db.prepare(
      `INSERT INTO actor_knowledge (persona_id, topic_key, statement, epistemic_status, evidence_id, updated_at)
       VALUES (?, 'secret:chat', ?, 'reported', 'ev-1', ?)`,
    ).run(A, `${SECRET_KNOWLEDGE}:${SECRET_CHAT}`, quietDayMs);

    const ctx = store.evaluateWorldChanceOpportunity(quietDayMs, { forceRollEligible: true }).publicContext!;
    const serialized = JSON.stringify(ctx);
    expect(serialized).not.toContain(SECRET_CHAT);
    expect(serialized).not.toContain(SECRET_EXP);
    expect(serialized).not.toContain(SECRET_PLAN);
    expect(serialized).not.toContain(SECRET_KNOWLEDGE);
    expect(serialized).not.toContain(SECRET_STORAGE);
    expect(serialized).not.toContain(SECRET_RESIDENCE);
    expect(serialized).not.toContain("private-storage");
    expect(serialized).not.toContain("residence-sora");
    expect(serialized).not.toContain("home-living-room");
    expect(ctx.awakeResidentCount).toBe(2);

    // If every public place is on 12h cooldown (via bypassCooldown events), candidates become empty -> NO_ELIGIBLE_CANDIDATES
    const allPublicPlaces = ctx.publicPlaces.map((p) => p.placeId);
    for (const pid of allPublicPlaces) {
      store.proposeWorldEvent({
        naturalKey: `fill-cd-${pid}`,
        eventKind: "town_board_notice",
        placeId: pid,
        title: "占位公告",
        description: "测试全地冷却。",
        provenanceKind: "town_notice",
        provenanceRef: `board:${pid}`,
        nowMs: quietDayMs - 5 * HOUR, // outside 4h global cooldown, inside 12h place cooldown
        expiresAt: quietDayMs - 4 * HOUR,
        bypassCooldown: true,
      });
    }
    // Clear global cooldown check by ensuring only 1 event today or advancing to next day while still within 12h of place events
    // Actually those events were at quietDayMs - 5h (same Shanghai day if hour >= 5; here quietDayMs is 10:00, so -5h is 05:00 same day -> daily cap >= 2!).
    // Use yesterday 23:00 Shanghai (-11h from 10:00 Shanghai) so daily cap for today is 0, global cooldown (>4h) is clear, and place cooldown (<12h) is active!
    db.prepare("DELETE FROM world_events").run();
    for (const pid of allPublicPlaces) {
      store.proposeWorldEvent({
        naturalKey: `fill-yest-${pid}`,
        eventKind: "town_board_notice",
        placeId: pid,
        title: "昨夜公告",
        description: "测试全地 12h 冷却。",
        provenanceKind: "town_notice",
        provenanceRef: `board:yest:${pid}`,
        nowMs: quietDayMs - 11 * HOUR,
        expiresAt: quietDayMs - 10 * HOUR,
        bypassCooldown: true,
      });
    }
    const noCandGate = store.evaluateWorldChanceOpportunity(quietDayMs, { forceRollEligible: true });
    expect(noCandGate.eligible).toBe(false);
    expect(noCandGate.reason).toBe("NO_ELIGIBLE_CANDIDATES");
  });

  it("forbids overlapping weather_gust (WEATHER_GUST_ALREADY_ACTIVE), hides weatherGust candidates, and restores weather_override cleanly on expiry", () => {
    installAbundance();
    expect(store.getMeta("weather_override")).toBeNull();

    // 1. 10:00-16:00 active weather_gust at lighthouse-square
    const firstGust = store.proposeWorldEvent({
      naturalKey: "gust-1000",
      eventKind: "weather_gust",
      placeId: "lighthouse-square",
      title: "上午海湾骤雨",
      description: "海面上飘来一阵短时阵雨。",
      provenanceKind: "weather_shift",
      provenanceRef: "weather:rainy:lighthouse-square",
      weatherCondition: "rainy",
      startsAt: T0,
      expiresAt: T0 + 6 * HOUR,
      nowMs: T0,
      bypassCooldown: false,
    });
    expect(firstGust.accepted).toBe(true);
    expect(evaluateWorldWeather(T0, { db }).isRainy).toBe(true);
    expect(store.getMeta("weather_override")).not.toBeNull();

    // 2. At 14:30 (+4.5h, past 4h global cooldown), at a different outdoor place (town-park):
    //    collectPublicChanceCandidates must NOT offer weather_gust candidates
    const t1430 = T0 + 4.5 * HOUR;
    const opp1430 = store.evaluateWorldChanceOpportunity(t1430, { forceRollEligible: true });
    expect(opp1430.eligible).toBe(true);
    expect(opp1430.candidates?.places.some((p) => p.placeId === "town-park")).toBe(true);
    expect(opp1430.candidates?.weatherGustEligible).toBe(false);
    expect(opp1430.candidates?.weatherGustPlaceIds).toEqual([]);

    // 3. Proposing a second overlapping weather_gust at 14:30 at town-park fails closed
    const secondGust = store.proposeWorldEvent({
      naturalKey: "gust-1430",
      eventKind: "weather_gust",
      placeId: "town-park",
      title: "午后凉风",
      description: "不应覆盖仍在生效的阵雨。",
      provenanceKind: "weather_shift",
      provenanceRef: "weather:chilly:town-park",
      weatherCondition: "chilly",
      startsAt: t1430,
      expiresAt: t1430 + 2 * HOUR,
      nowMs: t1430,
      bypassCooldown: false,
    });
    expect(secondGust.accepted).toBe(false);
    expect(secondGust.reasonCode).toBe("WEATHER_GUST_ALREADY_ACTIVE");
    // Original rainy override remains intact
    expect(evaluateWorldWeather(t1430, { db }).isRainy).toBe(true);

    // 4. At 16:00 expiry, weather_override is cleanly removed/restored with zero residue
    const t1600 = T0 + 6 * HOUR;
    const expired = store.expireDueWorldEvents(t1600);
    expect(expired.expiredCount).toBe(1);
    expect(store.getMeta("weather_override")).toBeNull();
    expect(store.listWorldEvents({ status: "active", activeAtMs: t1600 })).toHaveLength(0);

    // Next day (or once daily cap allows), weatherGustEligible becomes true again
    const nextDay = T0 + 24 * HOUR;
    const oppNext = store.evaluateWorldChanceOpportunity(nextDay, { forceRollEligible: true });
    expect(oppNext.candidates?.weatherGustEligible).toBe(true);
    expect(oppNext.candidates?.weatherGustPlaceIds.length).toBeGreaterThan(0);
  });
});
