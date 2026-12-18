import { scriptedLifeText } from "./budget-fixture.js";
import { bindBudgetFixture } from "./budget-fixture.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PRESET_UNLOCKABLE_PLACES,
  ensureEmaGlobalConfig,
  type WorldRegionId,
} from "@prism-shadow/EverMemoryArchive";
import { createEmaFormalRoutes } from "../src/routes.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import {
  closeAllKernelStores,
  getOrCreateKernelStore,
} from "../src/routes/kernel-world.js";
import {
  loadCustomWorldManifest,
  resolveCustomAssetsRoot,
  setWorldAssetImageGenRunnerForTests,
  type ImageGenRunInput,
} from "../src/services/world-asset-gen.js";
import {
  generateDailyWorldPlan,
  performDeterministicLifeStep,
  syncActorSleepScheduleTransition,
} from "../src/services/autonomous-life.js";
import { getAgentStateDir, type WorkbenchHost } from "../src/shared.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Overworld Skeleton, Region Slot Expansion & Preference Exploration (Phase 2+3)", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    setWorldAssetImageGenRunnerForTests(null);
    closeAllKernelStores();
    closeAllBudgetLedgers();
    for (const dir of tempRoots.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupApp() {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-overworld-"));
    tempRoots.push(dataRoot);
    const globalCfg = ensureEmaGlobalConfig({ dataRoot });
    const app = createEmaFormalRoutes({ dataRoot });
    const personasDir = globalCfg.personasDir;
    return { dataRoot, globalCfg, personasDir, app };
  }

  async function reqJson(
    app: ReturnType<typeof createEmaFormalRoutes>,
    method: string,
    subPath: string,
    body?: unknown,
  ) {
    const res = await app.request(`http://localhost/api/plugins/@local/ema-formal${subPath}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as Record<string, any>;
    return { status: res.status, data };
  }

  it("1) GET /kernel/overworld returns 5 regions, slots, resident locations, and does not activate disabled/uninitialized actors", async () => {
    const { globalCfg, personasDir, app } = setupApp();

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      summary: "喜欢海边灯塔与书店",
    });
    await reqJson(app, "POST", "/persona/create", {
      id: "mika",
      name: "米卡",
      displayName: "米卡",
      summary: "刚刚来到小镇的观察者",
    });

    // Disable mika before ever touching actor_presence via overworld
    await reqJson(app, "POST", "/kernel/actor-enabled", {
      id: "mika",
      enabled: false,
    });

    // Create a third uninitialized persona directly on disk without calling ensurePresence
    const uninitDir = path.join(personasDir, "uninit_char");
    fs.mkdirSync(uninitDir, { recursive: true });
    fs.writeFileSync(
      path.join(uninitDir, "package.json"),
      JSON.stringify({ name: "uninit_char", fullName: "未初始化" }),
      "utf8",
    );

    const ovRes = await reqJson(app, "GET", "/kernel/overworld?id=atori");
    expect(ovRes.status).toBe(200);
    expect(ovRes.data.ok).toBe(true);
    expect(ovRes.data.baseImageUrl).toBe(
      "/api/plugins/@local/ema-formal/assets/overworld/overworld-base.png",
    );
    expect(ovRes.data.overworld.regions.length).toBe(5);
    const regionIds = ovRes.data.overworld.regions.map((r: { regionId: string }) => r.regionId);
    expect(regionIds).toEqual(
      expect.arrayContaining(["town", "snow-mountain", "meadow", "coast", "forest"]),
    );
    expect(ovRes.data.overworld.slots.length).toBeGreaterThanOrEqual(10);

    const residents = ovRes.data.residents as Array<Record<string, any>>;
    const atoriResident = residents.find((r) => r.personaId === "atori");
    const mikaResident = residents.find((r) => r.personaId === "mika");
    const uninitResident = residents.find((r) => r.personaId === "uninit_char");

    expect(atoriResident).toMatchObject({
      personaId: "atori",
      residencePlaceId: "home-living-room",
      enabled: true,
    });
    expect(mikaResident?.enabled).toBe(false);
    expect(uninitResident).toMatchObject({
      personaId: "uninit_char",
      initialized: false,
      posture: null,
    });

    // Verify uninit_char was NOT inserted into actor_presence
    const store = getOrCreateKernelStore(globalCfg);
    const presenceRow = (store as any).db
      .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
      .get("uninit_char");
    expect(presenceRow).toBeUndefined();

    // GET /kernel/places/catalog also works
    const catRes = await reqJson(app, "GET", "/kernel/places/catalog?id=atori");
    expect(catRes.status).toBe(200);
    expect(catRes.data.regions.length).toBe(5);
    expect(catRes.data.presetCatalog.length).toBe(6);
  });

  it("2) GET /kernel/world-scene returns 403 PLACE_LOCKED for locked preset maps and hides them in mapsIndex", async () => {
    const { app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
    });

    const lockedRes = await reqJson(app, "GET", "/kernel/world-scene?id=atori&map=seaside-pier");
    expect(lockedRes.status).toBe(403);
    expect(lockedRes.data.ok).toBe(false);
    expect(lockedRes.data.error).toBe("PLACE_LOCKED");
    expect(lockedRes.data.slotId).toBe("slot:coast-pier");
    expect(typeof lockedRes.data.teaser).toBe("string");
    expect(lockedRes.data.teaser.length).toBeGreaterThan(0);

    // Living room loads 200 and mapsIndex excludes locked preset maps
    const livingRes = await reqJson(app, "GET", "/kernel/world-scene?id=atori&map=living");
    expect(livingRes.status).toBe(200);
    const mapIds = (livingRes.data.mapsIndex.maps as Array<{ id: string }>).map((m) => m.id);
    expect(mapIds).toContain("living");
    expect(mapIds).not.toContain("seaside-pier");
    expect(mapIds).not.toContain("cottage");
  });

  it("3) POST /kernel/places/expand handles preset unlock (0 image gen) and custom expansion (regionStylePrefix + manifest + world-scene) and overworld regenerate", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
    });

    const t2iCalls: ImageGenRunInput[] = [];
    setWorldAssetImageGenRunnerForTests(async (input) => {
      t2iCalls.push(input);
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    // 3a. Preset unlock: 0 image gen
    const presetExpand = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "slot:coast-pier",
      mode: "preset",
      idempotencyKey: "exp-pier-1",
    });
    expect(presetExpand.status).toBe(200);
    expect(presetExpand.data.ok).toBe(true);
    expect(presetExpand.data.place.placeId).toBe("seaside-pier");
    expect(presetExpand.data.assetGen.generated).toBe(false);
    expect(t2iCalls.length).toBe(0);

    // Unlocked preset map now loads 200 in world-scene with updated placeThumbs
    const pierScene = await reqJson(app, "GET", "/kernel/world-scene?id=atori&map=seaside-pier");
    expect(pierScene.status).toBe(200);
    expect(pierScene.data.placeThumbs["seaside-pier"]).toBe("thumb-seaside-pier.png");
    expect(pierScene.data.placeThumbs["snow-observatory"]).toBe("thumb-snow-observatory.png");
    expect(pierScene.data.placeThumbs["meadow-greenhouse"]).toBe("thumb-meadow-greenhouse.png");
    expect(pierScene.data.placeThumbs["forest-station"]).toBe("thumb-forest-station.png");
    expect(pierScene.data.placeThumbs["cat-cafe"]).toBe("thumb-cat-cafe.png");
    expect(pierScene.data.placeThumbs["midnight-bakery"]).toBe("thumb-midnight-bakery.png");
    const unlockedIds = (pierScene.data.mapsIndex.maps as Array<{ id: string }>).map((m) => m.id);
    expect(unlockedIds).toContain("seaside-pier");

    // 3b. Custom region expansion: triggers 1 image gen with snow-mountain regionStylePrefix
    const snowExpand = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "slot:snow-exp-1",
      mode: "custom",
      placeId: "snow-tea-pavilion",
      name: "雪岭热饮驿站",
      kind: "outdoor",
      description: "松林雪坡上的温暖木亭，供应热可可与姜茶",
      idempotencyKey: "exp-snow-custom-1",
    });
    expect(snowExpand.status).toBe(200);
    expect(snowExpand.data.ok).toBe(true);
    expect(snowExpand.data.place.placeId).toBe("snow-tea-pavilion");
    expect(snowExpand.data.assetGen.generated).toBe(true);
    expect(t2iCalls.length).toBe(1);
    expect(t2iCalls[0]!.prompt).toContain("crisp alpine snow ridge");

    const customRoot = resolveCustomAssetsRoot(globalCfg);
    const manifest = loadCustomWorldManifest(customRoot);
    expect(manifest.places["snow-tea-pavilion"]?.regionId).toBe("snow-mountain");
    expect(manifest.places["snow-tea-pavilion"]?.slotId).toBe("slot:snow-exp-1");

    const customScene = await reqJson(
      app,
      "GET",
      `/kernel/world-scene?id=atori&map=${snowExpand.data.mapId}`,
    );
    expect(customScene.status).toBe(200);
    expect(customScene.data.scene.id).toBe(snowExpand.data.mapId);

    // 3c. Overworld regenerate
    const regenRes = await reqJson(app, "POST", "/kernel/overworld/regenerate", {
      id: "atori",
      styleHint: "soft autumn twilight glow",
    });
    expect(regenRes.status).toBe(200);
    expect(regenRes.data.ok).toBe(true);
    expect(regenRes.data.generated).toBe(true);
    expect(regenRes.data.assetUrl).toBe(
      "/api/plugins/@local/ema-formal/assets/overworld/overworld-base.png",
    );
    expect(fs.existsSync(path.join(customRoot, "overworld", "overworld-base.png"))).toBe(true);

    const overworldAssetRes = await app.request(
      "http://localhost/api/plugins/@local/ema-formal/assets/overworld/overworld-base.png",
    );
    expect(overworldAssetRes.status).toBe(200);
  });

  it("4) POST /kernel/places/propose-by-preference + POST /kernel/proposals/respond auto-unlocks slot and marks proposal accepted", async () => {
    const { personasDir, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "yuki",
      name: "雪乃",
      displayName: "雪乃",
      summary: "喜欢在北境雪山看星空与围炉取暖",
    });

    // Enrich persona.toml and trained-checkpoint.json with snow/stargazing keywords
    const yukiDir = path.join(personasDir, "yuki");
    fs.appendFileSync(
      path.join(yukiDir, "persona.toml"),
      `\n[interests]\ntags = ["雪山", "星空", "冬夜", "壁炉", "观星"]\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(yukiDir, "trained-checkpoint.json"),
      JSON.stringify({
        personality: { favoriteTopic: "雪岭观星与冬季极光" },
        overallSummary: "对北方雪岭和星空观测有强烈兴趣",
      }),
      "utf8",
    );

    const proposeRes = await reqJson(app, "POST", "/kernel/places/propose-by-preference", {
      id: "yuki",
    });
    expect(proposeRes.status).toBe(200);
    expect(proposeRes.data.ok).toBe(true);
    expect(proposeRes.data.affinities["snow-mountain"]).toBeGreaterThan(0);
    expect(proposeRes.data.slot.regionId).toBe("snow-mountain");
    expect(proposeRes.data.proposal.suggestedActionId).toBe(
      `expand:${proposeRes.data.slot.slotId}`,
    );

    const respondRes = await reqJson(app, "POST", "/kernel/proposals/respond", {
      id: "yuki",
      proposalId: proposeRes.data.proposal.proposalId,
      decision: "accept",
    });
    expect(respondRes.status).toBe(200);
    expect(respondRes.data.ok).toBe(true);
    expect(respondRes.data.proposal.status).toBe("accepted");
    expect(respondRes.data.expandResult.accepted).toBe(true);
    expect(respondRes.data.expandResult.place.regionId).toBe("snow-mountain");

    const snapRes = await reqJson(app, "GET", "/kernel/snapshot?id=yuki");
    const acceptedProp = (snapRes.data.snapshot.proposals as Array<any>).find(
      (p) => p.proposalId === proposeRes.data.proposal.proposalId,
    );
    expect(acceptedProp?.status).toBe("accepted");
    expect(
      (snapRes.data.snapshot.places as Array<any>).some(
        (pl) => pl.placeId === respondRes.data.expandResult.place.placeId,
      ),
    ).toBe(true);
  });

  it("5) assignTownResidence cottage loads via /kernel/world-scene, supports sleep schedule in own cottage, shares town unlocked places, and isolates other actors", async () => {
    const { globalCfg, personasDir, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
    });
    await reqJson(app, "POST", "/persona/create", {
      id: "sora",
      name: "空",
      displayName: "空",
    });

    const store = getOrCreateKernelStore(globalCfg);
    const residence = store.assignTownResidence({
      personaId: "sora",
      displayName: "空",
    });
    expect(residence.placeId).toBe("residence-sora");
    expect(residence.scope).toBe("residence");

    // 5a. /kernel/world-scene?map=residence-sora uses cottage template & thumb-cottage.png
    const cottageScene = await reqJson(
      app,
      "GET",
      `/kernel/world-scene?id=sora&map=${residence.placeId}`,
    );
    expect(cottageScene.status).toBe(200);
    expect(cottageScene.data.ok).toBe(true);
    expect(cottageScene.data.scene.id).toBe(residence.placeId);
    expect(cottageScene.data.scene.name.zh).toBe(residence.name);
    expect(cottageScene.data.placeThumbs[residence.placeId]).toBe("thumb-cottage.png");
    const soraMaps = (cottageScene.data.mapsIndex.maps as Array<{ id: string }>).map((m) => m.id);
    expect(soraMaps).toContain(residence.placeId);

    // 5b. Actor isolation: atori cannot see or move to sora's cottage or inspect its scene
    const atoriScene = await reqJson(app, "GET", `/kernel/world-scene?id=atori&map=${residence.placeId}`);
    expect(atoriScene.status).toBe(403);
    const atoriMove = await reqJson(app, "POST", "/kernel/move-to", {
      id: "atori",
      targetLocationId: residence.placeId,
    });
    expect(atoriMove.status).toBe(403);

    // 5c. Shared town unlocks: when atori unlocks cat-cafe, sora can move to cat-cafe too
    const unlockCatCafe = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "slot:town-cat-cafe",
      mode: "preset",
    });
    expect(unlockCatCafe.status).toBe(200);

    const soraMoveToCafe = await reqJson(app, "POST", "/kernel/move-to", {
      id: "sora",
      targetLocationId: "cat-cafe",
    });
    expect(soraMoveToCafe.status).toBe(200);
    expect(soraMoveToCafe.data.snapshot.presence.currentLocationId).toBe("cat-cafe");

    // 5d. Sleep schedule transition sends sora back to her own residence-sora to sleep
    const sleepSync = await syncActorSleepScheduleTransition("sora", {
      inQuietHours: true,
      nowMs: Date.now(),
      globalCfg,
      personasDir,
    });
    expect(sleepSync.ok).toBe(true);
    expect(sleepSync.action).toBe("entered_sleep");
    expect(sleepSync.snapshot.presence.currentLocationId).toBe(residence.placeId);
    expect(sleepSync.snapshot.presence.posture).toBe("sleeping");

    // 5e. Wake up + autonomous daily plan with [新发现] tag & expansionProposal + deterministic life step
    await syncActorSleepScheduleTransition("sora", {
      inQuietHours: false,
      nowMs: Date.now() + 60_000,
      globalCfg,
      personasDir,
    });

    // Create a fresh persona for daily plan test with mock host
    const capturedPrompts: string[] = [];
    const mockHost: WorkbenchHost = {
      createSession: async () => ({ sessionId: "sess-mock-1" }),
      run: async (_sessionId, parts) => {
        capturedPrompts.push(parts.map((pt) => pt.text || "").join("\n"));
      },
      sessionResult: async () => ({
        status: "completed",
        text: JSON.stringify({
          plan: [
            {
              time: "09:00",
              placeId: "cat-cafe",
              actionId: "action:pet_cats",
              note: "去新开的猫咖喝杯手冲咖啡",
            },
          ],
          expansionProposal: {
            slotId: "slot:meadow-greenhouse",
            title: "去向阳花房看看",
            reason: "想看阳光下的香草与花架",
          },
        }),
      }),
    };

    bindBudgetFixture(mockHost.run!);
    const planRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir,
      host: mockHost,
      runtime: { boundedText: scriptedLifeText(mockHost) },
      force: true,
    });
    expect(planRes.ok).toBe(true);
    expect(planRes.usedModel).toBe(true);
    expect(capturedPrompts[0]).toContain("[新发现·可以去逛逛]");
    // atori must not see sora's private residence-sora in prompt
    expect(capturedPrompts[0]).not.toContain(residence.placeId);

    const atoriProposals = store.listProposals("atori");
    expect(
      atoriProposals.some((p) => p.suggestedActionId === "expand:slot:meadow-greenhouse"),
    ).toBe(true);

    // Deterministic life step must never pick action:sleep or action:wake_up
    const stepRes = performDeterministicLifeStep("atori", {
      globalCfg,
      personasDir,
      ignoreQuietHours: true,
      random: () => 0.1,
    });
    expect(stepRes.ok).toBe(true);
    expect(stepRes.receipt?.actionId).not.toBe("action:sleep");
    expect(stepRes.receipt?.actionId).not.toBe("action:wake_up");
  });

  it("6) Disabled actor, sleeping actor, world_evolution kill switch return 409, and private-storage returns 403", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
    });

    // private-storage -> 403
    const privateRes = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "private-storage",
      mode: "custom",
      name: "禁地",
    });
    expect(privateRes.status).toBe(403);

    // world_evolution kill switch -> 409
    await reqJson(app, "POST", "/kernel/kill-switch", {
      key: "world_evolution",
      disabled: true,
    });
    const ksRes = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "slot:town-bakery",
      mode: "preset",
    });
    expect(ksRes.status).toBe(409);
    expect(ksRes.data.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");

    await reqJson(app, "POST", "/kernel/kill-switch", {
      key: "world_evolution",
      disabled: false,
    });

    // Sleeping actor -> 409
    const store = getOrCreateKernelStore(globalCfg);
    let snap = store.getSnapshot("atori");
    const moveRes = store.submitIntent({
      personaId: "atori",
      actionId: "move:study-desk",
      targetLocationId: "study-desk",
      idempotencyKey: "sleep-prep-move",
      expectedFactToken: snap.presence.factToken,
    });
    expect(moveRes.accepted).toBe(true);
    const sleepRes = store.submitIntent({
      personaId: "atori",
      actionId: "action:sleep",
      idempotencyKey: "sleep-prep-enter",
      expectedFactToken: moveRes.factToken,
    });
    expect(sleepRes.accepted).toBe(true);

    const sleepingExpand = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "slot:town-bakery",
      mode: "preset",
    });
    expect(sleepingExpand.status).toBe(409);
    expect(sleepingExpand.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    // Wake up, then disable actor -> 409
    store.submitIntent({
      personaId: "atori",
      actionId: "action:wake_up",
      idempotencyKey: "wake-after-test",
      expectedFactToken: sleepRes.factToken,
    });
    await reqJson(app, "POST", "/kernel/actor-enabled", {
      id: "atori",
      enabled: false,
    });

    const disabledExpand = await reqJson(app, "POST", "/kernel/places/expand", {
      id: "atori",
      slotId: "slot:town-bakery",
      mode: "preset",
    });
    expect(disabledExpand.status).toBe(409);
    expect(disabledExpand.data.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
  });

  it("7) GET /kernel/world-scene without id/personaId enforces PLACE_LOCKED and residence isolation (P1-3 regression)", async () => {
    const { globalCfg, app } = setupApp();

    // 7a. Empty system (0 personas): locked preset and any residence-* must still return 403
    const emptyLockedRes = await reqJson(app, "GET", "/kernel/world-scene?map=seaside-pier");
    expect(emptyLockedRes.status).toBe(403);
    expect(emptyLockedRes.data.reasonCode).toBe("PLACE_LOCKED");

    const emptyResidenceRes = await reqJson(app, "GET", "/kernel/world-scene?map=residence-sora");
    expect(emptyResidenceRes.status).toBe(403);
    expect(emptyResidenceRes.data.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

    const emptyLivingRes = await reqJson(app, "GET", "/kernel/world-scene?map=living");
    expect(emptyLivingRes.status).toBe(200);
    const emptyMapIds = (emptyLivingRes.data.mapsIndex.maps as Array<{ id: string }>).map((m) => m.id);
    expect(emptyMapIds).toContain("living");
    expect(emptyMapIds).not.toContain("seaside-pier");
    expect(emptyMapIds.some((id) => id.startsWith("residence-"))).toBe(false);

    // 7b. With personas created (atori first, sora second with residence-sora): omitting id falls back to atori
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
    });
    await reqJson(app, "POST", "/persona/create", {
      id: "sora",
      name: "空",
      displayName: "空",
    });
    const store = getOrCreateKernelStore(globalCfg);
    store.assignTownResidence({ personaId: "sora", displayName: "空" });

    const noIdLocked = await reqJson(app, "GET", "/kernel/world-scene?map=seaside-pier");
    expect(noIdLocked.status).toBe(403);
    expect(noIdLocked.data.reasonCode).toBe("PLACE_LOCKED");

    const noIdResidence = await reqJson(app, "GET", "/kernel/world-scene?map=residence-sora");
    expect(noIdResidence.status).toBe(403);
    expect(noIdResidence.data.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

    const noIdLiving = await reqJson(app, "GET", "/kernel/world-scene?map=living");
    expect(noIdLiving.status).toBe(200);
    const fallbackMapIds = (noIdLiving.data.mapsIndex.maps as Array<{ id: string }>).map((m) => m.id);
    expect(fallbackMapIds).not.toContain("seaside-pier");
    expect(fallbackMapIds).not.toContain("residence-sora");
  });

  it("8) Fail-closed 409 guards on propose-by-preference, overworld/regenerate, and proposals/respond (P1-4 regression)", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
    });

    const t2iCalls: ImageGenRunInput[] = [];
    setWorldAssetImageGenRunnerForTests(async (input) => {
      t2iCalls.push(input);
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    const store = getOrCreateKernelStore(globalCfg);

    // Create an expand:* proposal while healthy for proposals/respond tests
    const propRes = await reqJson(app, "POST", "/kernel/places/propose-by-preference", {
      id: "atori",
    });
    expect(propRes.status).toBe(200);
    const expandProposalId = propRes.data.proposal.proposalId as string;

    // 8a. world_evolution kill switch -> 409 across all 3 write routes
    await reqJson(app, "POST", "/kernel/kill-switch", {
      key: "world_evolution",
      disabled: true,
    });

    const proposeKs = await reqJson(app, "POST", "/kernel/places/propose-by-preference", {
      id: "atori",
    });
    expect(proposeKs.status).toBe(409);
    expect(proposeKs.data.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");

    const regenKsWorld = await reqJson(app, "POST", "/kernel/overworld/regenerate", {
      id: "atori",
    });
    expect(regenKsWorld.status).toBe(409);
    expect(regenKsWorld.data.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");

    const respondKs = await reqJson(app, "POST", "/kernel/proposals/respond", {
      id: "atori",
      proposalId: expandProposalId,
      decision: "accept",
    });
    expect(respondKs.status).toBe(409);
    expect(respondKs.data.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");
    expect(
      store.listProposals("atori").find((pr) => pr.proposalId === expandProposalId)?.status,
    ).toBe("pending");

    await reqJson(app, "POST", "/kernel/kill-switch", {
      key: "world_evolution",
      disabled: false,
    });

    // 8b. image_gen kill switch -> 409 on overworld/regenerate
    await reqJson(app, "POST", "/kernel/kill-switch", {
      key: "image_gen",
      disabled: true,
    });
    const regenKsImg = await reqJson(app, "POST", "/kernel/overworld/regenerate", {
      id: "atori",
    });
    expect(regenKsImg.status).toBe(409);
    expect(regenKsImg.data.reasonCode).toBe("KILL_SWITCH_ACTIVE:image_gen");
    await reqJson(app, "POST", "/kernel/kill-switch", {
      key: "image_gen",
      disabled: false,
    });

    // 8c. Sleeping actor -> 409 across all 3 write routes
    const snap0 = store.getSnapshot("atori");
    const moveRes = store.submitIntent({
      personaId: "atori",
      actionId: "move:study-desk",
      targetLocationId: "study-desk",
      idempotencyKey: "p1-4-move-sleep",
      expectedFactToken: snap0.presence.factToken,
    });
    expect(moveRes.accepted).toBe(true);
    const sleepRes = store.submitIntent({
      personaId: "atori",
      actionId: "action:sleep",
      idempotencyKey: "p1-4-enter-sleep",
      expectedFactToken: moveRes.factToken,
    });
    expect(sleepRes.accepted).toBe(true);

    const proposeSleeping = await reqJson(app, "POST", "/kernel/places/propose-by-preference", {
      id: "atori",
    });
    expect(proposeSleeping.status).toBe(409);
    expect(proposeSleeping.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    const regenSleeping = await reqJson(app, "POST", "/kernel/overworld/regenerate", {
      id: "atori",
    });
    expect(regenSleeping.status).toBe(409);
    expect(regenSleeping.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    const respondSleeping = await reqJson(app, "POST", "/kernel/proposals/respond", {
      id: "atori",
      proposalId: expandProposalId,
      decision: "accept",
    });
    expect(respondSleeping.status).toBe(409);
    expect(respondSleeping.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");
    expect(
      store.listProposals("atori").find((pr) => pr.proposalId === expandProposalId)?.status,
    ).toBe("pending");

    // Wake up
    store.submitIntent({
      personaId: "atori",
      actionId: "action:wake_up",
      idempotencyKey: "p1-4-wake",
      expectedFactToken: sleepRes.factToken,
    });

    // 8d. .ema_disabled disk lock marker alone -> 409 ACTOR_DISABLED_FAIL_CLOSED across all 3 routes
    const lockPath = path.join(getAgentStateDir("atori", globalCfg), ".ema_disabled");
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({ disabled: true }), "utf8");

    const proposeMarker = await reqJson(app, "POST", "/kernel/places/propose-by-preference", {
      id: "atori",
    });
    expect(proposeMarker.status).toBe(409);
    expect(proposeMarker.data.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");

    const regenMarker = await reqJson(app, "POST", "/kernel/overworld/regenerate", {
      id: "atori",
    });
    expect(regenMarker.status).toBe(409);
    expect(regenMarker.data.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");

    const respondMarker = await reqJson(app, "POST", "/kernel/proposals/respond", {
      id: "atori",
      proposalId: expandProposalId,
      decision: "accept",
    });
    expect(respondMarker.status).toBe(409);
    expect(respondMarker.data.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    expect(
      store.listProposals("atori").find((pr) => pr.proposalId === expandProposalId)?.status,
    ).toBe("pending");

    // Verify no image generation happened while blocked
    expect(t2iCalls.length).toBe(0);
  });

  it("9) All 6 preset scene.json controls[].objectId exist in PRESET_UNLOCKABLE_PLACES.presetObjects", () => {
    const mapsRoot = path.resolve(import.meta.dirname, "../world-assets/maps");
    expect(PRESET_UNLOCKABLE_PLACES).toHaveLength(6);
    for (const preset of PRESET_UNLOCKABLE_PLACES) {
      const scenePath = path.join(mapsRoot, preset.placeId, "scene.json");
      expect(fs.existsSync(scenePath)).toBe(true);
      const sceneJson = JSON.parse(fs.readFileSync(scenePath, "utf8")) as {
        controls?: Array<{ objectId?: string }>;
      };
      const expectedIds = new Set(preset.presetObjects.map((o) => o.objectId));
      const controlObjectIds = (sceneJson.controls || [])
        .map((c) => c.objectId)
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      expect(controlObjectIds.length).toBeGreaterThan(0);
      for (const objId of controlObjectIds) {
        expect(expectedIds.has(objId)).toBe(true);
      }
    }
  });
});
