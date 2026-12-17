import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmaActivityStore, type CommitmentSpec } from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
  type WorkbenchHost,
} from "../src/index.js";
import {
  MAX_L2_MENU_OPTIONS,
  admitSameDayActionCommitment,
  runAutonomousWorldCycle,
  selectBoundedL2Choices,
} from "../src/services/autonomous-life.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { createPersona, setPersonaModelConfig } from "../src/services/persona-store.js";
import { readingView } from "../src/services/reading-continuity.js";
import {
  buildUnifiedCompanionContext,
  validateCompanionOutboundClaims,
} from "../src/services/world-dispatch.js";
import { bindBudgetFixture } from "./budget-fixture.js";

const ID = "abundance_actor";
let root: string;
let globalCfg: ReturnType<typeof resolveEmaConfig>;
let store: ReturnType<typeof getOrCreateKernelStore>;
let reply: (prompt: string) => string;
let prompts: string[];

const host: WorkbenchHost = {
  createSession: async () => ({ sessionId: "isolated-abundance" }),
  run: async (sessionId, inputs) => {
    prompts.push(inputs[0]!.text);
    return { sessionId, queued: true };
  },
  sessionResult: async () => ({
    status: "completed",
    text: reply(prompts.at(-1)!),
    error: null,
  }),
};

bindBudgetFixture(host.run!);

function cycle(answer: string | typeof reply, cycleKey?: string) {
  reply = typeof answer === "string" ? () => answer : answer;
  return runAutonomousWorldCycle(ID, { globalCfg, host, cycleKey });
}

function option(prompt: string, label: string) {
  const entry = prompt.split("\n").find((line) => line.endsWith(`. ${label}`));
  const match = entry?.match(/^([A-Z]+)\/(\d+)\. /);
  expect(match, `Option not found in prompt: ${label}\n${prompt}`).toBeTruthy();
  return { letter: match![1]!, number: match![2]! };
}

function menuLines(prompt: string): string[] {
  return prompt.split("\n").filter((line) => /^[A-Z]+\/\d+\. /.test(line));
}

function moveTo(targetPlaceId: string) {
  const places = new Map(
    store
      .listPlaces({ personaId: ID })
      .filter((p) => !p.isPrivate)
      .map((p) => [p.placeId, p]),
  );
  let cur = store.ensurePresence(ID).currentLocationId;
  while (cur !== targetPlaceId) {
    const queue: string[][] = [[cur]];
    const seen = new Set([cur]);
    let found: string[] | null = null;
    while (queue.length > 0) {
      const pth = queue.shift()!;
      const tail = pth[pth.length - 1]!;
      if (tail === targetPlaceId) {
        found = pth;
        break;
      }
      for (const nextId of places.get(tail)?.connections ?? []) {
        if (!seen.has(nextId) && places.has(nextId)) {
          seen.add(nextId);
          queue.push([...pth, nextId]);
        }
      }
    }
    expect(found, `No public path from ${cur} to ${targetPlaceId}`).toBeTruthy();
    const hop = found![1]!;
    expect(
      store.submitIntent({
        personaId: ID,
        actionId: `move:${hop}`,
        targetLocationId: hop,
        expectedFactToken: store.ensurePresence(ID).factToken,
        idempotencyKey: `nav:${cur}->${hop}:${Math.random()}`,
      }).accepted,
    ).toBe(true);
    cur = hop;
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-16T10:00:00+08:00"));
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-abundance-l2-"));
  setDataRootOverride(root);
  prompts = [];
  globalCfg = resolveEmaConfig({ dataRoot: root });
  store = getOrCreateKernelStore(globalCfg);
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_commitment_admission", false);
  store.setKillSwitch("autonomous_cycle", false);
  store.migrateLegacyShortStoryBook({ dryRun: false });
  expect(store.installHousehold({ personaId: ID, dryRun: false }).applied).toBe(true);
  expect(store.installAbundanceBatch1({ personaId: ID, dryRun: false }).applied).toBe(true);
  createPersona({ id: ID, name: "小满", owner: "测试" }, globalCfg.personasDir, globalCfg);
  setPersonaModelConfig(
    ID,
    { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
    globalCfg.personasDir,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  closeAllKernelStores();
  closeAllBudgetLedgers();
  setDataRootOverride(null);
  setPersonasDirOverride(null);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("S5.5 Batch 1 L2 bounded menu, context injection & outbound reality guard", () => {
  it("keeps L2 bounded menus <= 16 across all abundance + household rooms while preserving exits, rest/no_action, acquire, use and read", () => {
    const publicPlaces = store.listPlaces({ personaId: ID }).filter((p) => !p.isPrivate);
    const placeIds = publicPlaces.map((p) => p.placeId);
    expect(placeIds).toEqual(
      expect.arrayContaining([
        "corner-market",
        "town-park",
        "midnight-bakery",
        "bookshop",
        "kitchen",
        "study-desk",
        "home-living-room",
      ]),
    );

    // Check daytime (10:00) across all rooms
    for (const place of publicPlaces) {
      moveTo(place.placeId);
      const snap = store.getSnapshot(ID);
      const rv = readingView(store, snap, globalCfg.personasDir, `menu-day:${place.placeId}`);
      const bounded = selectBoundedL2Choices(snap, rv.choices);

      expect(bounded.length, place.placeId).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
      expect(bounded.some((c) => c.kind === "rest"), `${place.placeId} rest`).toBe(true);
      expect(bounded.some((c) => c.kind === "no_action"), `${place.placeId} no_action`).toBe(true);
      expect(
        bounded.filter((c) => c.kind === "move").length,
        `${place.placeId} exits`,
      ).toBe(snap.opportunity.allowedTransitions.filter((t) => t.kind === "move").length);

      if (place.placeId === "corner-market") {
        const acqIds = bounded
          .filter((c): c is Extract<typeof c, { actionId: string }> => "actionId" in c && c.kind === "acquire")
          .map((c) => c.actionId);
        expect(acqIds).toEqual([
          "acquire:src:market:milk",
          "acquire:src:market:oolong-tea",
          "acquire:src:market:salmon",
        ]);
      }

      if (place.placeId === "bookshop") {
        const readIds = bounded
          .filter((c): c is Extract<typeof c, { actionId: string }> => "actionId" in c && c.actionId.startsWith("use:read:"))
          .map((c) => c.actionId);
        expect(readIds).toEqual(
          expect.arrayContaining([
            "use:read:book:seabreeze-essays",
            "use:read:book:star-atlas-notes",
            "use:read:book:botanical-tea",
          ]),
        );
      }

      if (place.placeId === "kitchen") {
        expect(
          bounded.some((c) => "actionId" in c && c.actionId === "observe:container:kitchen:fridge"),
        ).toBe(true);
      }
    }

    // Check evening (19:30) at midnight-bakery: bakery offerings appear in bounded menu
    vi.setSystemTime(Date.parse("2026-12-16T19:30:00+08:00"));
    moveTo("midnight-bakery");
    const bakerySnap = store.getSnapshot(ID);
    const bakeryBounded = selectBoundedL2Choices(bakerySnap, []);
    expect(bakeryBounded.length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
    expect(
      bakeryBounded.filter((c) => c.kind === "acquire").map((c) => ("actionId" in c ? c.actionId : "")),
    ).toEqual(["acquire:src:bakery:croissant", "acquire:src:bakery:hot-cocoa"]);

    // Hold 4 consumables/flowers in busiest rooms (lighthouse-square & home-living-room):
    // exits + rest/no_action + core use:* stay intact within 16 items
    moveTo("corner-market");
    for (const actionId of ["acquire:src:market:salmon", "acquire:src:market:milk"]) {
      const opp = store.computeDecisionOpportunity(ID);
      const t = opp.allowedTransitions.find((x) => x.actionId === actionId)!;
      expect(
        store.submitIntent({
          personaId: ID,
          opportunityId: opp.opportunityId,
          actionId: t.actionId,
          targetLocationId: t.targetLocationId,
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: `hold-${actionId}`,
        }).accepted,
      ).toBe(true);
    }
    moveTo("midnight-bakery");
    const bakeryOpp = store.computeDecisionOpportunity(ID);
    const croissantT = bakeryOpp.allowedTransitions.find((x) => x.actionId === "acquire:src:bakery:croissant")!;
    expect(
      store.submitIntent({
        personaId: ID,
        opportunityId: bakeryOpp.opportunityId,
        actionId: croissantT.actionId,
        targetLocationId: croissantT.targetLocationId,
        expectedFactToken: bakeryOpp.factToken,
        expectedGeneration: bakeryOpp.runtimeGeneration,
        idempotencyKey: "hold-croissant",
      }).accepted,
    ).toBe(true);

    moveTo("lighthouse-square");
    const squareSnap = store.getSnapshot(ID);
    const squareBounded = selectBoundedL2Choices(squareSnap, []);
    expect(squareBounded.length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
    expect(squareBounded.filter((c) => c.kind === "move")).toHaveLength(
      squareSnap.opportunity.allowedTransitions.filter((t) => t.kind === "move").length,
    );
    expect(squareBounded.some((c) => c.kind === "rest")).toBe(true);
    expect(squareBounded.some((c) => c.kind === "no_action")).toBe(true);
    expect(
      squareBounded.some((c) => "actionId" in c && c.actionId.startsWith("use:eat:")),
    ).toBe(true);
    expect(
      squareBounded.some((c) => "actionId" in c && c.actionId.startsWith("use:drink:")),
    ).toBe(true);

    moveTo("home-living-room");
    const homeSnap = store.getSnapshot(ID);
    const homeBounded = selectBoundedL2Choices(homeSnap, []);
    expect(homeBounded.length).toBe(MAX_L2_MENU_OPTIONS);
    expect(homeBounded.filter((c) => c.kind === "move")).toHaveLength(4);
    expect(homeBounded.some((c) => c.kind === "rest")).toBe(true);
    expect(homeBounded.some((c) => c.kind === "no_action")).toBe(true);
    expect(
      homeBounded.some((c) => "actionId" in c && c.actionId.startsWith("use:eat:")),
    ).toBe(true);
    expect(
      homeBounded.some((c) => "actionId" in c && c.actionId.startsWith("use:drink:")),
    ).toBe(true);
  });

  it("completes end-to-end L2 acquire -> carry home -> fridge/eat/drink/arrange_flower -> outbound reality validation & context manifest", async () => {
    const submitSpy = vi.spyOn(store, "submitIntent");

    // 1. At corner-market, verify <KernelRealityManifest> exposes <PlaceSources> and select acquire via L2
    moveTo("corner-market");
    const marketCtx = buildUnifiedCompanionContext(ID, globalCfg.personasDir, globalCfg);
    expect(marketCtx.kernelManifestXml).toContain("<PlaceSources>");
    expect(marketCtx.kernelManifestXml).toContain("新鲜三文鱼");
    expect(marketCtx.kernelManifestXml).toContain("鲜牛奶");

    const acqSalmon = await cycle((prompt) => {
      expect(prompt).not.toMatch(/actionId|targetItemId|JSON|item:|slot:|container:|src:|action:|move:|FactToken/);
      expect(menuLines(prompt).length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
      return `我选 ${option(prompt, "取得「新鲜三文鱼」（今日余 2 份）").letter}`;
    }, "l2-acq-salmon");
    expect(acqSalmon).toMatchObject({ ok: true, choicesApplied: 1, authorityDelta: 1 });
    const salmonItem = acqSalmon.snapshot.heldItems!.find((it) => it.name === "新鲜三文鱼")!;
    expect(salmonItem).toBeTruthy();

    // 2. Carry salmon to kitchen -> manifest exposes <AuthorizedContainers> (厨房冰箱) -> place via L2
    moveTo("kitchen");
    const kitchenCtx = buildUnifiedCompanionContext(ID, globalCfg.personasDir, globalCfg);
    expect(kitchenCtx.kernelManifestXml).toContain("<AuthorizedContainers>");
    expect(kitchenCtx.kernelManifestXml).toContain("厨房冰箱（container:kitchen:fridge");

    const fridgeBefore = store.getContainer("container:kitchen:fridge")!;
    const placeCallIdx = submitSpy.mock.calls.length;
    const placeSalmon = await cycle(
      (prompt) => option(prompt, "将「新鲜三文鱼」放到「厨房冰箱」").number,
      "l2-place-salmon",
    );
    expect(placeSalmon).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(submitSpy.mock.calls[placeCallIdx]![0]).toMatchObject({
      actionId: `place:${salmonItem.itemId}`,
      targetItemId: salmonItem.itemId,
      targetContainerId: "container:kitchen:fridge",
      expectedItemRevision: salmonItem.revision,
      expectedPlacementRevision: salmonItem.placementRevision,
      expectedContainerRevision: fridgeBefore.revision,
    });
    expect(store.getItemProjection(salmonItem.itemId)?.containerId).toBe("container:kitchen:fridge");

    // 3. Evening at midnight-bakery: L2 acquire croissant + hot cocoa -> eat croissant + drink hot cocoa
    vi.setSystemTime(Date.parse("2026-12-16T19:30:00+08:00"));
    moveTo("midnight-bakery");
    const acqCroissant = await cycle(
      (prompt) => option(prompt, "取得「牛角面包」（今日余 3 份）").letter,
      "l2-acq-croissant",
    );
    expect(acqCroissant).toMatchObject({ ok: true, choicesApplied: 1 });
    const croissantId = acqCroissant.snapshot.heldItems!.find((it) => it.name === "牛角面包")!.itemId;

    const acqCocoa = await cycle(
      (prompt) => option(prompt, "取得「热可可」（今日余 2 份）").letter,
      "l2-acq-cocoa",
    );
    expect(acqCocoa).toMatchObject({ ok: true, choicesApplied: 1 });
    const cocoaId = acqCocoa.snapshot.heldItems!.find((it) => it.name === "热可可")!.itemId;

    const eatRes = await cycle(
      (prompt) => option(prompt, "品尝「牛角面包」").number,
      "l2-eat-croissant",
    );
    expect(eatRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(eatRes.receipts[0]?.item).toMatchObject({ itemId: croissantId, quantity: 0, lifecycle: "consumed" });
    expect(store.getItemProjection(croissantId)).toBeNull();

    const drinkRes = await cycle(
      (prompt) => option(prompt, "饮用「热可可」").letter,
      "l2-drink-cocoa",
    );
    expect(drinkRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(drinkRes.receipts[0]?.item).toMatchObject({ itemId: cocoaId, quantity: 0, lifecycle: "consumed" });
    expect(store.getItemProjection(cocoaId)).toBeNull();

    // 4. Outbound validation via world-dispatch validateCompanionOutboundClaims:
    // Grounded statements pass
    for (const bubble of [
      "今天在街角小市集取得了新鲜三文鱼。",
      "我已经把新鲜三文鱼放到厨房冰箱了。",
      "刚才在深夜面包房吃了牛角面包，还喝了热可可。",
    ]) {
      const res = validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: [bubble],
      });
      expect(res.ok, `${bubble} -> ${res.reasonCode}`).toBe(true);
    }

    // Ungrounded / fabricated claims blocked
    for (const fakeBubble of [
      "我今天在菜市场买了新鲜三文鱼。",
      "我刚才吃了草莓蛋糕。",
      "我刚喝了鲜牛奶。",
      "我已经把洋甘菊鲜花插进客厅花瓶了。",
      "我今天在街角小市集拿到了乌龙茶叶。",
    ]) {
      const res = validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: [fakeBubble],
      });
      expect(res.ok, `Should block: ${fakeBubble}`).toBe(false);
    }
  });

  it("supports L2 arrange_flower in home-living-room & same-day acquire commitment admission with source gating", async () => {
    // Next day to have fresh daily text budget
    vi.setSystemTime(Date.parse("2026-12-17T10:00:00+08:00"));
    moveTo("meadow-greenhouse");
    const acqFlower = await cycle(
      (prompt) => option(prompt, "取得「洋甘菊鲜花」（今日余 2 份）").letter,
      "l2-acq-flower",
    );
    expect(acqFlower).toMatchObject({ ok: true, choicesApplied: 1 });
    const flowerItem = acqFlower.snapshot.heldItems!.find((it) => it.name === "洋甘菊鲜花")!;

    moveTo("home-living-room");
    const arrangeRes = await cycle(
      (prompt) => option(prompt, "将「洋甘菊鲜花」插瓶赏花").number,
      "l2-arrange-flower",
    );
    expect(arrangeRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.getItemProjection(flowerItem.itemId)?.containerId).toBe("container:living:vase");

    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["我把洋甘菊鲜花插进客厅花瓶了。"],
      }).ok,
    ).toBe(true);

    // Same-day acquire commitment admission:
    // Real registered offering at corner-market is admitted; ungrounded market/buy is rejected
    const dayDate = "2026-12-17";
    const actStore = new EmaActivityStore(path.join(globalCfg.personasDir, ID, "activities.sqlite"));
    const realSpec: CommitmentSpec = {
      commitmentId: "commit_market_salmon_real",
      actorId: ID,
      obligationKind: "acquire",
      requiredActionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      sourceScope: "src:market:salmon",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired" }],
      verificationStatus: "verified_spec",
    };
    const realLoop = actStore.upsertOpenLoop({
      id: "commit_market_salmon_real",
      title: "取新鲜三文鱼",
      summary: "去街角小市集取新鲜三文鱼",
      scope: "qqbot:c2c:TEST",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST",
      sourceRef: "turn_real_salmon",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "corner-market",
      actionHint: "取得新鲜三文鱼",
      notifyOnComplete: true,
      commitmentSpecJson: JSON.stringify(realSpec),
      verificationStatus: "verified_spec",
    });

    const admitted = admitSameDayActionCommitment(ID, realLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: Date.parse("2026-12-17T10:00:00+08:00"),
      scheduledMinute: 11 * 60,
    });
    expect(admitted.admitted).toBe(true);
    expect(admitted.item?.actionId).toBe("acquire:src:market:salmon");
    expect(admitted.item?.placeId).toBe("corner-market");

    const fakeSpec: CommitmentSpec = {
      commitmentId: "commit_market_salmon_fake",
      actorId: ID,
      obligationKind: "acquire",
      requiredActionId: "acquire:item:fake_salmon",
      targetLocationId: "fake-market",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired" }],
      verificationStatus: "verified_spec",
    };
    const fakeLoop = actStore.upsertOpenLoop({
      id: "commit_market_salmon_fake",
      title: "买三文鱼",
      summary: "去菜市场买三文鱼",
      scope: "qqbot:c2c:TEST",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST",
      sourceRef: "turn_fake_salmon",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "菜市场",
      actionHint: "买三文鱼",
      notifyOnComplete: true,
      commitmentSpecJson: JSON.stringify(fakeSpec),
      verificationStatus: "verified_spec",
    });
    const rejected = admitSameDayActionCommitment(ID, fakeLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: Date.parse("2026-12-17T10:00:00+08:00"),
      scheduledMinute: 12 * 60,
    });
    expect(rejected.admitted).toBe(false);
    expect(rejected.reasonCode).toBe("UNKNOWN_SOURCE_OR_ACTION");
    actStore.dispose();
  });

  it("reads new books independently via L2 at bookshop/town-park and enforces anti-hallucination per book title", async () => {
    vi.setSystemTime(Date.parse("2026-12-18T10:00:00+08:00"));
    moveTo("bookshop");

    const read1 = await cycle(
      (prompt) => option(prompt, "阅读「海风散文集」").letter,
      "l2-read-seabreeze",
    );
    expect(read1).toMatchObject({ ok: true, choicesApplied: 1 });

    // Take 《植物与茶》 and read it at town-park
    const takeBotanical = await cycle(
      (prompt) => option(prompt, "拿起「植物与茶」").number,
      "l2-take-botanical",
    );
    expect(takeBotanical).toMatchObject({ ok: true, choicesApplied: 1 });

    moveTo("town-park");
    const read2 = await cycle(
      (prompt) => option(prompt, "阅读「植物与茶」").letter,
      "l2-read-botanical",
    );
    expect(read2).toMatchObject({ ok: true, choicesApplied: 1 });

    // Independent multi-book progress: at town-park only held book 《植物与茶》 is visible;
    // returning to bookshop shows both 《海风散文集》 and 《植物与茶》 independently, never 《冬夜星图手记》
    const parkSnap = store.getSnapshot(ID);
    expect(parkSnap.readingContext?.progressText).toContain("《植物与茶》累计读过 1 次");
    expect(parkSnap.readingContext?.progressText).not.toContain("《海风散文集》");

    moveTo("bookshop");
    const snap = store.getSnapshot(ID);
    expect(snap.readingContext?.progressText).toContain("《海风散文集》累计读过 1 次");
    expect(snap.readingContext?.progressText).toContain("《植物与茶》累计读过 1 次");
    expect(snap.readingContext?.progressText).not.toContain("《冬夜星图手记》");
    expect(store.readingFactsForClaims(ID).map((f) => f.title)).toEqual(
      expect.arrayContaining(["海风散文集", "植物与茶"]),
    );

    const ctx = buildUnifiedCompanionContext(ID, globalCfg.personasDir, globalCfg);
    expect(ctx.kernelManifestXml).toContain("海风散文集");
    expect(ctx.kernelManifestXml).toContain("植物与茶");

    // Grounded reading claims pass; unread 3rd book & false completion claims are blocked
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["我今天在街角书店读了《海风散文集》，又去街角公园读了《植物与茶》。"],
      }).ok,
    ).toBe(true);

    for (const fakeBookClaim of [
      "我今天读了《冬夜星图手记》。",
      "我已经读完了《海风散文集》。",
      "我今天在街角书店读了《冬夜星图手记》。",
    ]) {
      const check = validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: [fakeBookClaim],
      });
      expect(check.ok, `Should block: ${fakeBookClaim}`).toBe(false);
    }
  });
});

describe("S5.5 Batch 2 L2 bounded menu, weather wearables, craft recipes & commitment admission", () => {
  beforeEach(() => {
    expect(store.installAbundanceBatch2({ personaId: ID, dryRun: false }).applied).toBe(true);
  });

  it("keeps L2 bounded menus <= 16 across all rooms with Batch 1 + Batch 2 enabled and surfaces wear/takeoff/craft/umbrella transitions", () => {
    // Stock kitchen fridge with oolong-tea + salmon so craft:* transitions are active in kitchen
    moveTo("corner-market");
    for (const actionId of ["acquire:src:market:oolong-tea", "acquire:src:market:salmon"]) {
      const opp = store.computeDecisionOpportunity(ID);
      expect(
        store.submitIntent({
          personaId: ID,
          opportunityId: opp.opportunityId,
          actionId,
          targetLocationId: "corner-market",
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: `b2-stock-${actionId}`,
        }).accepted,
      ).toBe(true);
    }
    moveTo("kitchen");
    for (const it of store.getSnapshot(ID).heldItems ?? []) {
      const opp = store.computeDecisionOpportunity(ID);
      const fridge = store.getContainer("container:kitchen:fridge")!;
      expect(
        store.submitIntent({
          personaId: ID,
          opportunityId: opp.opportunityId,
          actionId: `place:${it.itemId}`,
          targetLocationId: "kitchen",
          targetItemId: it.itemId,
          targetContainerId: fridge.containerId,
          expectedItemRevision: it.revision,
          expectedPlacementRevision: it.placementRevision,
          expectedContainerRevision: fridge.revision,
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: `b2-fridge-${it.itemId}`,
        }).accepted,
      ).toBe(true);
    }

    const publicPlaces = store.listPlaces({ personaId: ID }).filter((p) => !p.isPrivate);
    for (const place of publicPlaces) {
      moveTo(place.placeId);
      const snap = store.getSnapshot(ID);
      const rv = readingView(store, snap, globalCfg.personasDir, `b2-menu:${place.placeId}`);
      const bounded = selectBoundedL2Choices(snap, rv.choices);

      expect(bounded.length, place.placeId).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
      expect(bounded.some((c) => c.kind === "rest"), `${place.placeId} rest`).toBe(true);
      expect(bounded.some((c) => c.kind === "no_action"), `${place.placeId} no_action`).toBe(true);
      expect(
        bounded.filter((c) => c.kind === "move").length,
        `${place.placeId} exits`,
      ).toBe(snap.opportunity.allowedTransitions.filter((t) => t.kind === "move").length);

      if (place.placeId === "kitchen") {
        const craftIds = bounded
          .filter((c): c is Extract<typeof c, { actionId: string }> => "actionId" in c && c.kind === "craft")
          .map((c) => c.actionId);
        expect(craftIds).toEqual(
          expect.arrayContaining(["craft:recipe:hot-tea", "craft:recipe:pan-seared-salmon"]),
        );
      }

      if (place.placeId === "home-living-room") {
        expect(
          bounded.some((c) => "actionId" in c && c.kind === "wear" && c.actionId === "wear:item:wearable:trench-coat"),
        ).toBe(true);
        expect(
          bounded.some((c) => "actionId" in c && c.actionId === "use:open_umbrella:item:gear:clear-umbrella"),
        ).toBe(true);
      }

      if (place.placeId === "study-desk") {
        expect(
          bounded.some((c) => "actionId" in c && c.actionId === "observe:container:study:wardrobe"),
        ).toBe(true);
      }
    }

    // Wear trench-coat at home-living-room -> takeoff options appear in bounded menu within <= 16
    moveTo("home-living-room");
    const wearOpp = store.computeDecisionOpportunity(ID);
    const wearChoice = wearOpp.allowedTransitions.find((t) => t.actionId === "wear:item:wearable:trench-coat")!;
    expect(
      store.submitIntent({
        personaId: ID,
        opportunityId: wearOpp.opportunityId,
        actionId: wearChoice.actionId,
        targetLocationId: wearChoice.targetLocationId,
        targetItemId: wearChoice.targetItemId,
        targetContainerId: wearChoice.targetContainerId,
        expectedItemRevision: wearChoice.itemRevision,
        expectedPlacementRevision: wearChoice.placementRevision,
        expectedContainerRevision: wearChoice.containerRevision,
        expectedFactToken: wearOpp.factToken,
        expectedGeneration: wearOpp.runtimeGeneration,
        idempotencyKey: "b2-wear-check",
      }).accepted,
    ).toBe(true);

    const wornSnap = store.getSnapshot(ID);
    const wornBounded = selectBoundedL2Choices(wornSnap, []);
    expect(wornBounded.length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
    expect(
      wornBounded.some((c) => "actionId" in c && c.kind === "takeoff" && c.actionId === "takeoff:item:wearable:trench-coat"),
    ).toBe(true);
    expect(wornBounded.some((c) => c.kind === "rest")).toBe(true);
    expect(wornBounded.some((c) => c.kind === "no_action")).toBe(true);
  });

  it("completes L2 wear + umbrella rainy outing + kitchen craft (hot-tea & pan-seared-salmon) + outbound claim validation", async () => {
    const submitSpy = vi.spyOn(store, "submitIntent");
    store.setWeatherOverride({ condition: "rainy", temperature: "cool" });

    // 1. At home-living-room: wear trench-coat, take umbrella, open umbrella, and step out into rainy lighthouse-square
    moveTo("home-living-room");
    const coatBefore = store.getItemProjection("item:wearable:trench-coat")!;
    const rackBeforeWear = store.getContainer("container:living:entry-rack")!;
    const wearCallIdx = submitSpy.mock.calls.length;
    const wearRes = await cycle(
      (prompt) => {
        expect(prompt).toContain("下雨");
        return option(prompt, "穿上「浅米色风衣」").letter;
      },
      "b2-l2-wear-coat",
    );
    expect(wearRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(submitSpy.mock.calls[wearCallIdx]![0]).toMatchObject({
      actionId: "wear:item:wearable:trench-coat",
      targetItemId: "item:wearable:trench-coat",
      targetContainerId: "container:living:entry-rack",
      expectedItemRevision: coatBefore.revision,
      expectedPlacementRevision: coatBefore.placementRevision,
      expectedContainerRevision: rackBeforeWear.revision,
    });
    expect(wearRes.snapshot.wornItems?.map((it) => it.itemId)).toContain("item:wearable:trench-coat");

    const takeUmbRes = await cycle(
      (prompt) => option(prompt, "拿起「透明长柄雨伞」").number,
      "b2-l2-take-umb",
    );
    expect(takeUmbRes).toMatchObject({ ok: true, choicesApplied: 1 });

    const openUmbRes = await cycle(
      (prompt) => option(prompt, "撑开「透明长柄雨伞」").letter,
      "b2-l2-open-umb",
    );
    expect(openUmbRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.getItemProjection("item:gear:clear-umbrella")?.meta.umbrellaOpen).toBe(true);

    // Outbound validation while wearing coat & holding open umbrella
    for (const okClaim of [
      "我现在穿着浅米色风衣。",
      "我已经撑开了透明长柄雨伞。",
    ]) {
      expect(
        validateCompanionOutboundClaims({
          personaId: ID,
          globalCfg,
          mode: "controlled_world_turn",
          bubbles: [okClaim],
        }).ok,
        okClaim,
      ).toBe(true);
    }

    const outingRes = await cycle(
      (prompt) => option(prompt, "前往「不打烊的灯塔广场」").letter,
      "b2-l2-rainy-outing",
    );
    expect(outingRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(outingRes.snapshot.presence.currentLocationId).toBe("lighthouse-square");
    expect(outingRes.snapshot.recentEvents[0]?.summary).toContain("雨天撑着「透明长柄雨伞」挡住了雨水");
    expect(outingRes.snapshot.recentEvents[0]?.summary).toContain("浅米色风衣");

    // 2. Next day (fresh daily text budget): acquire oolong-tea + fresh salmon, store salmon in kitchen fridge, craft hot-tea & pan-seared-salmon via L2
    vi.setSystemTime(Date.parse("2026-12-17T10:00:00+08:00"));
    moveTo("corner-market");
    for (const actionId of ["acquire:src:market:oolong-tea", "acquire:src:market:salmon"]) {
      const opp = store.computeDecisionOpportunity(ID);
      expect(
        store.submitIntent({
          personaId: ID,
          opportunityId: opp.opportunityId,
          actionId,
          targetLocationId: "corner-market",
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: `b2-day2-${actionId}`,
        }).accepted,
      ).toBe(true);
    }
    const rawSalmon = store.getSnapshot(ID).heldItems!.find((it) => it.name === "新鲜三文鱼")!;

    moveTo("kitchen");
    const placeSalmon = await cycle(
      (prompt) => option(prompt, "将「新鲜三文鱼」放到「厨房冰箱」").letter,
      "b2-l2-place-salmon",
    );
    expect(placeSalmon).toMatchObject({ ok: true, choicesApplied: 1 });

    const tCraft = Date.parse("2026-12-17T11:00:00+08:00");
    vi.setSystemTime(tCraft);

    const craftTea = await cycle(
      (prompt) => option(prompt, "泡一壶热乌龙茶（产出「一壶热乌龙茶」）").letter,
      "b2-l2-craft-tea",
    );
    expect(craftTea).toMatchObject({ ok: true, choicesApplied: 1 });
    const teaItem = craftTea.snapshot.heldItems!.find((it) => it.name === "一壶热乌龙茶")!;
    expect(teaItem).toBeTruthy();
    expect(teaItem.quantity).toBe(2);

    const craftSalmon = await cycle(
      (prompt) => option(prompt, "制作「香煎三文鱼」").number,
      "b2-l2-craft-salmon",
    );
    expect(craftSalmon).toMatchObject({ ok: true, choicesApplied: 1 });
    const cookedSalmon = craftSalmon.snapshot.heldItems!.find((it) => it.name === "香煎三文鱼")!;
    expect(cookedSalmon).toBeTruthy();

    // Grounded craft & temperature claims pass right after crafting
    for (const okText of [
      "我今天泡好了一壶热乌龙茶。",
      "一壶热乌龙茶还热腾腾的。",
      "我做好了香煎三文鱼。",
    ]) {
      expect(
        validateCompanionOutboundClaims({
          personaId: ID,
          globalCfg,
          mode: "controlled_world_turn",
          bubbles: [okText],
          nowMs: tCraft,
        }).ok,
        okText,
      ).toBe(true);
    }

    // Ungrounded craft claims (never acquired milk -> cannot claim warm milk) & unworn cardigan blocked
    for (const fakeText of [
      "我温好了一杯温牛奶。",
      "我刚喝了温牛奶。",
      "我现在穿着厚针织开衫。",
    ]) {
      expect(
        validateCompanionOutboundClaims({
          personaId: ID,
          globalCfg,
          mode: "controlled_world_turn",
          bubbles: [fakeText],
          nowMs: tCraft,
        }).ok,
        `Should block: ${fakeText}`,
      ).toBe(false);
    }

    // 2 hours later, hot tea has cooled lazily: "已经放凉了" passes while "还热腾腾的" is blocked
    const tCooled = tCraft + 120 * 60_000;
    vi.setSystemTime(tCooled);
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["一壶热乌龙茶已经放凉了。"],
        nowMs: tCooled,
      }).ok,
    ).toBe(true);
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["一壶热乌龙茶还热腾腾的。"],
        nowMs: tCooled,
      }).ok,
    ).toBe(false);

    // Drink crafted tea & eat crafted salmon via L2
    const drinkTea = await cycle(
      (prompt) => option(prompt, "饮用「一壶热乌龙茶」").letter,
      "b2-l2-drink-tea",
    );
    expect(drinkTea).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.getItemProjection(teaItem.itemId)?.quantity).toBe(1);

    const eatSalmon = await cycle(
      (prompt) => option(prompt, "品尝「香煎三文鱼」").number,
      "b2-l2-eat-salmon",
    );
    expect(eatSalmon).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.getItemProjection(cookedSalmon.itemId)).toBeNull();

    // Return to home-living-room & explicitly takeoff coat to entry-rack (verify targetContainerId + revisions)
    moveTo("home-living-room");
    const rackBefore = store.getContainer("container:living:entry-rack")!;
    const coatWorn = store.getItemProjection("item:wearable:trench-coat")!;
    const takeoffIdx = submitSpy.mock.calls.length;
    const takeoffRes = await runAutonomousWorldCycle(ID, {
      globalCfg,
      host,
      cycleKey: "b2-explicit-takeoff",
      explicitChoices: [
        {
          actionId: "takeoff:item:wearable:trench-coat",
          targetItemId: "item:wearable:trench-coat",
          targetContainerId: "container:living:entry-rack",
        },
      ],
    });
    expect(takeoffRes).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(submitSpy.mock.calls[takeoffIdx]![0]).toMatchObject({
      actionId: "takeoff:item:wearable:trench-coat",
      targetItemId: "item:wearable:trench-coat",
      targetContainerId: "container:living:entry-rack",
      expectedItemRevision: coatWorn.revision,
      expectedPlacementRevision: coatWorn.placementRevision,
      expectedContainerRevision: rackBefore.revision,
    });
    expect(store.getItemProjection("item:wearable:trench-coat")?.containerId).toBe("container:living:entry-rack");
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["我现在穿着浅米色风衣。"],
        nowMs: tCooled,
      }).ok,
    ).toBe(false);
    expect(rawSalmon.itemId).toBeTruthy();
  });

  it("admits valid ABUNDANCE_RECIPES craft commitments in kitchen and rejects fictional recipes", () => {
    const dayDate = "2026-12-16";
    const actStore = new EmaActivityStore(path.join(globalCfg.personasDir, ID, "activities.sqlite"));

    const validSalmonSpec: CommitmentSpec = {
      commitmentId: "commit_craft_salmon_real",
      actorId: ID,
      obligationKind: "craft",
      requiredActionId: "craft:recipe:pan-seared-salmon",
      targetLocationId: "kitchen",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired" }],
      verificationStatus: "verified_spec",
    };
    const salmonLoop = actStore.upsertOpenLoop({
      id: "commit_craft_salmon_real",
      title: "香煎三文鱼",
      summary: "今天在厨房做一份香煎三文鱼",
      scope: "qqbot:c2c:TEST",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST",
      sourceRef: "turn_craft_salmon",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "kitchen",
      actionHint: "香煎三文鱼",
      notifyOnComplete: true,
      commitmentSpecJson: JSON.stringify(validSalmonSpec),
      verificationStatus: "verified_spec",
    });

    const admitted = admitSameDayActionCommitment(ID, salmonLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: Date.parse("2026-12-16T10:00:00+08:00"),
      scheduledMinute: 12 * 60,
    });
    expect(admitted.admitted).toBe(true);
    expect(admitted.item?.actionId).toBe("craft:recipe:pan-seared-salmon");
    expect(admitted.item?.placeId).toBe("kitchen");

    const fakeCraftSpec: CommitmentSpec = {
      commitmentId: "commit_craft_lobster_fake",
      actorId: ID,
      obligationKind: "craft",
      requiredActionId: "craft:recipe:lobster-feast",
      targetLocationId: "kitchen",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired" }],
      verificationStatus: "verified_spec",
    };
    const fakeLoop = actStore.upsertOpenLoop({
      id: "commit_craft_lobster_fake",
      title: "龙虾大餐",
      summary: "在厨房做龙虾大餐",
      scope: "qqbot:c2c:TEST",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST",
      sourceRef: "turn_fake_craft",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "kitchen",
      actionHint: "做龙虾大餐",
      notifyOnComplete: true,
      commitmentSpecJson: JSON.stringify(fakeCraftSpec),
      verificationStatus: "verified_spec",
    });

    const rejected = admitSameDayActionCommitment(ID, fakeLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: Date.parse("2026-12-16T10:00:00+08:00"),
      scheduledMinute: 14 * 60,
    });
    expect(rejected.admitted).toBe(false);
    expect(rejected.reasonCode).toBe("UNKNOWN_SOURCE_OR_ACTION");

    const wrongPlaceSpec: CommitmentSpec = {
      ...validSalmonSpec,
      commitmentId: "commit_craft_salmon_wrong_place",
      targetLocationId: "bookshop",
    };
    const wrongPlaceLoop = actStore.upsertOpenLoop({
      id: "commit_craft_salmon_wrong_place",
      title: "书店煎三文鱼",
      summary: "在街角书店香煎三文鱼",
      scope: "qqbot:c2c:TEST",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST",
      sourceRef: "turn_wrong_place_craft",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "bookshop",
      actionHint: "香煎三文鱼",
      notifyOnComplete: true,
      commitmentSpecJson: JSON.stringify(wrongPlaceSpec),
      verificationStatus: "verified_spec",
    });
    const rejectedPlace = admitSameDayActionCommitment(ID, wrongPlaceLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: Date.parse("2026-12-16T10:00:00+08:00"),
      scheduledMinute: 15 * 60,
    });
    expect(rejectedPlace.admitted).toBe(false);
    expect(rejectedPlace.reasonCode).toBe("UNKNOWN_SOURCE_OR_ACTION");

    actStore.dispose();
  });
});
