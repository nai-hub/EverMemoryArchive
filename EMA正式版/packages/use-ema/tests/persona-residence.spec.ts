import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureEmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores,
  createUseEmaRoutes,
  extractPersonaRegionHintKeywords,
  getOrCreateKernelStore,
  setDataRootOverride,
  setPersonasDirOverride,
} from "../src/index.js";

const PREFIX = "/api/plugins/@local/ema-formal";

async function reqJson(
  app: ReturnType<typeof createUseEmaRoutes>,
  method: string,
  subPath: string,
  body?: unknown,
) {
  const res = await app.request(`${PREFIX}${subPath}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

describe("Town Residence Assignment & Region Hint Keyword Extraction", () => {
  const tempDirs: string[] = [];

  function createIsolatedEnv() {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-persona-residence-"));
    const personasDir = path.join(tmpRoot, "custom-personas");
    fs.mkdirSync(personasDir, { recursive: true });
    tempDirs.push(tmpRoot);
    setDataRootOverride(tmpRoot);
    setPersonasDirOverride(personasDir);
    const globalCfg = ensureEmaGlobalConfig({
      dataRoot: tmpRoot,
      personasDir,
    });
    const app = createUseEmaRoutes({
      dataRoot: tmpRoot,
      personasDir,
    });
    return { tmpRoot, personasDir, globalCfg, app };
  }

  afterEach(() => {
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("assigns residence-luna on POST /persona/create, keeps atori in home-living-room with strict cross-actor isolation, and shares town public places", async () => {
    const { globalCfg, app } = createIsolatedEnv();
    const store = getOrCreateKernelStore(globalCfg);

    // Pre-existing actor `atori` starts at home-living-room
    const atoriInitial = store.ensurePresence("atori");
    expect(atoriInitial.currentLocationId).toBe("home-living-room");

    // 1) Create new persona `luna` via POST /persona/create
    const createLuna = await reqJson(app, "POST", "/persona/create", {
      id: "luna",
      name: "露娜",
      owner: "主人",
      summary: "喜欢在灯塔广场散步的星湾小镇居民。",
      tone: "温柔明朗",
      traits: ["热爱夜观星象", "喜欢暖光小台灯"],
    });
    expect(createLuna.status).toBe(200);
    expect(createLuna.data?.success).toBe(true);
    expect(createLuna.data?.persona?.id).toBe("luna");

    // Verify kernel store assigned residence-luna
    const lunaPlaces = store.listPlaces({ personaId: "luna" });
    const lunaHome = lunaPlaces.find((p) => p.placeId === "residence-luna");
    expect(lunaHome).toBeDefined();
    expect(lunaHome?.scope).toBe("residence");
    expect(lunaHome?.ownerPersonaId).toBe("luna");
    expect(lunaHome?.regionId).toBe("town");
    expect(lunaHome?.connections).toContain("lighthouse-square");

    const lunaSnapshot = store.getSnapshot("luna");
    expect(lunaSnapshot.presence.currentLocationId).toBe("residence-luna");

    // 2) Existing persona `atori` remains in home-living-room and cannot see or enter residence-luna
    const atoriSnapshot = store.getSnapshot("atori");
    expect(atoriSnapshot.presence.currentLocationId).toBe("home-living-room");
    expect(atoriSnapshot.places.some((p) => p.placeId === "residence-luna")).toBe(false);

    const atoriSquare = atoriSnapshot.places.find((p) => p.placeId === "lighthouse-square");
    expect(atoriSquare).toBeDefined();
    expect(atoriSquare?.connections).not.toContain("residence-luna");

    const atoriOpp = store.computeDecisionOpportunity("atori");
    expect(atoriOpp.allowedTransitions.some((t) => t.targetLocationId === "residence-luna")).toBe(
      false,
    );
    const forbiddenMoveFromHome = store.submitIntent({
      personaId: "atori",
      actionId: "move:residence-luna",
      targetLocationId: "residence-luna",
      idempotencyKey: "atori-forbidden-luna-home-1",
      expectedFactToken: atoriOpp.factToken,
    });
    expect(forbiddenMoveFromHome.accepted).toBe(false);
    expect(forbiddenMoveFromHome.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

    // Both actors can see shared town public places (lighthouse-square, bookshop)
    const lunaPublicIds = lunaSnapshot.places
      .filter((p) => p.scope === "town_public")
      .map((p) => p.placeId);
    const atoriPublicIds = atoriSnapshot.places
      .filter((p) => p.scope === "town_public")
      .map((p) => p.placeId);
    expect(lunaPublicIds).toContain("lighthouse-square");
    expect(lunaPublicIds).toContain("bookshop");
    expect(atoriPublicIds).toContain("lighthouse-square");
    expect(atoriPublicIds).toContain("bookshop");

    // Even after moving to shared lighthouse-square, atori still cannot see or enter residence-luna
    const moveToSquare = store.submitIntent({
      personaId: "atori",
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      idempotencyKey: "atori-to-square-1",
      expectedFactToken: atoriOpp.factToken,
    });
    expect(moveToSquare.accepted).toBe(true);
    const atoriSquareOpp = store.computeDecisionOpportunity("atori");
    expect(
      atoriSquareOpp.allowedTransitions.some((t) => t.targetLocationId === "residence-luna"),
    ).toBe(false);
    const forbiddenMoveFromSquare = store.submitIntent({
      personaId: "atori",
      actionId: "move:residence-luna",
      targetLocationId: "residence-luna",
      idempotencyKey: "atori-forbidden-luna-home-2",
      expectedFactToken: atoriSquareOpp.factToken,
    });
    expect(forbiddenMoveFromSquare.accepted).toBe(false);
    expect(forbiddenMoveFromSquare.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

    // Meanwhile luna can step out from residence-luna to lighthouse-square
    const lunaOpp = store.computeDecisionOpportunity("luna");
    expect(lunaOpp.allowedTransitions.some((t) => t.targetLocationId === "lighthouse-square")).toBe(
      true,
    );
    const lunaStepOut = store.submitIntent({
      personaId: "luna",
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      idempotencyKey: "luna-to-square-1",
      expectedFactToken: lunaOpp.factToken,
    });
    expect(lunaStepOut.accepted).toBe(true);
    expect(store.getSnapshot("luna").presence.currentLocationId).toBe("lighthouse-square");
  });

  it("does not alter existing persona atori even if /persona/create is invoked with id=atori, and does not block creation if place cap is reached", async () => {
    const { globalCfg, app } = createIsolatedEnv();
    const store = getOrCreateKernelStore(globalCfg);

    const createAtori = await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      owner: "夏生",
      summary: "高性能陪伴机器人",
    });
    expect(createAtori.status).toBe(200);
    expect(store.getSnapshot("atori").presence.currentLocationId).toBe("home-living-room");
    expect(store.listPlaces({ personaId: "atori" }).some((p) => p.placeId === "residence-atori")).toBe(
      false,
    );

    // Fill up remaining places up to MAX_TOTAL_WORLD_PLACES (50) so assignTownResidence throws
    const currentNonPrivateCount = store.listPlaces().length;
    for (let i = currentNonPrivateCount; i < 50; i++) {
      store.upsertPlace({
        placeId: `cap-filler-${i}`,
        name: `填充地点-${i}`,
        kind: "outdoor",
        description: "容量边界测试地点",
        connections: ["lighthouse-square"],
      });
    }

    const createOverflow = await reqJson(app, "POST", "/persona/create", {
      id: "mira",
      name: "米拉",
      owner: "主人",
      summary: "即使宅基地满上限也能安全完成创建",
    });
    expect(createOverflow.status).toBe(200);
    expect(createOverflow.data?.success).toBe(true);
    expect(createOverflow.data?.persona?.id).toBe("mira");
  });

  it("extracts region hint keywords from persona.toml and cognitive-state.json without throwing or reading secrets", async () => {
    const { personasDir, globalCfg, app } = createIsolatedEnv();
    const store = getOrCreateKernelStore(globalCfg);

    const createLuna = await reqJson(app, "POST", "/persona/create", {
      id: "luna",
      name: "露娜",
      owner: "主人",
      summary: "向往雪山极光与观星、也喜欢去海边灯塔散步",
      tone: "清澈温柔，偶尔带一点花房阳光的气息",
      traits: ["热爱滑雪与森林铁道", "常在书店喝咖啡"],
    });
    expect(createLuna.status).toBe(200);

    // Seed cognitive-state.json with additional memory & soft thread hints
    const cogPath = path.join(personasDir, "luna", "cognitive-state.json");
    fs.writeFileSync(
      cogPath,
      JSON.stringify(
        {
          schemaVersion: "1.0.0",
          agentId: "ema_luna",
          protagonistName: "主人",
          personality: {
            version: "P_0_1",
            name: "露娜",
            coreIdentity: "喜欢在雪夜观星的旅人",
            emotionalDynamics: ["看到初雪时会安静雀跃"],
            speechStyleRules: [],
            cognitiveOSPatterns: [],
            behavioralHabits: ["随身带着拍雪山风光的相机"],
            antiOocConstraints: [],
            mutationHistory: [],
          },
          softThreads: [
            {
              topic: "冬日滑雪约定",
              context: "想再去一次雪山观星台看极光",
              updatedAt: new Date().toISOString(),
            },
          ],
          commonGround: {
            explored: [
              {
                dimension: "旅行偏好",
                summary: "偏爱海边栈桥和草原花房",
              },
            ],
          },
          memoryIndex: [
            {
              id: "mem_1",
              title: "海风与码头",
              summary: "在码头栈桥吹海风听浪声",
            },
          ],
        },
        null,
        2,
      ),
      "utf-8",
    );

    const keywords = extractPersonaRegionHintKeywords("luna", personasDir, globalCfg);
    expect(keywords.length).toBeGreaterThan(0);
    const joined = keywords.join(" ");
    expect(joined).toContain("雪山");
    expect(joined).toContain("观星");
    expect(joined).toContain("海边");
    expect(joined).toContain("花房");

    // Feeds cleanly into 0-LLM region affinity scoring
    const affinities = store.computePersonaRegionAffinities("luna", keywords);
    expect(affinities["snow-mountain"]).toBeGreaterThan(0);
    expect(affinities.coast).toBeGreaterThan(0);
    expect(affinities.meadow).toBeGreaterThan(0);
    expect(affinities.forest).toBeGreaterThan(0);
    expect(affinities.town).toBeGreaterThan(0);

    // Safe fallback on missing, invalid, or malformed files (never throws)
    expect(extractPersonaRegionHintKeywords("non-existent-persona", personasDir, globalCfg)).toEqual(
      [],
    );
    expect(extractPersonaRegionHintKeywords("../etc/passwd", personasDir, globalCfg)).toEqual([]);
    expect(extractPersonaRegionHintKeywords("", personasDir, globalCfg)).toEqual([]);

    const brokenDir = path.join(personasDir, "broken_actor");
    fs.mkdirSync(brokenDir, { recursive: true });
    fs.writeFileSync(path.join(brokenDir, "persona.toml"), "[[[ invalid toml", "utf-8");
    fs.writeFileSync(path.join(brokenDir, "cognitive-state.json"), "{ invalid json", "utf-8");
    expect(() =>
      extractPersonaRegionHintKeywords("broken_actor", personasDir, globalCfg),
    ).not.toThrow();
    expect(extractPersonaRegionHintKeywords("broken_actor", personasDir, globalCfg)).toEqual([]);
  });
});
