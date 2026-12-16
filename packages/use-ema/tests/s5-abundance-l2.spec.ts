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
