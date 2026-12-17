import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaBetaWorldKernelStore,
  validateOutboundRealityClaims,
  type AllowedTransition,
  type CommitmentSpec,
  type SubmitIntentInput,
} from "../src/index.js";

const A = "atori";
const B = "sora";

let dir: string;
let store: EmaBetaWorldKernelStore;
let db: DatabaseSync;

function openStore() {
  store = new EmaBetaWorldKernelStore(path.join(dir, "world-kernel.sqlite"));
  db = new DatabaseSync(store.dbPath);
}

function closeStore() {
  db.close();
  store.close();
}

function restartStore() {
  const file = store.dbPath;
  db.close();
  store.close();
  store = new EmaBetaWorldKernelStore(file);
  db = new DatabaseSync(store.dbPath);
}

function enableS5() {
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_commitment_admission", false);
  store.setKillSwitch("autonomous_cycle", false);
}

function dumpTables() {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  return Object.fromEntries(
    tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
}

function submitChoice(
  personaId: string,
  actionId: string,
  extra: Partial<SubmitIntentInput> = {},
) {
  const opp = store.computeDecisionOpportunity(personaId);
  const chosen = opp.allowedTransitions.find(
    (t: AllowedTransition) =>
      t.actionId === actionId &&
      (extra.targetContainerId === undefined || t.targetContainerId === extra.targetContainerId),
  );
  if (!chosen) {
    throw new Error(`Choice not offered: ${actionId} at ${opp.currentLocation.placeId}`);
  }
  const receipt = store.submitIntent({
    personaId,
    opportunityId: opp.opportunityId,
    actionId: chosen.actionId,
    targetLocationId: chosen.targetLocationId,
    targetItemId: chosen.targetItemId,
    targetContainerId: chosen.targetContainerId,
    expectedItemRevision: chosen.itemRevision,
    expectedPlacementRevision: chosen.placementRevision,
    expectedContainerRevision: chosen.containerRevision,
    expectedFactToken: opp.factToken,
    expectedGeneration: opp.runtimeGeneration,
    idempotencyKey: randomUUID(),
    ...extra,
  });
  expect(receipt, `${actionId}:${receipt.reasonCode}`).toMatchObject({
    accepted: true,
    replayed: false,
    authorityDelta: 1,
  });
  return receipt;
}

function submitDirect(
  personaId: string,
  actionId: string,
  extra: Partial<SubmitIntentInput> = {},
) {
  const opp = store.computeDecisionOpportunity(personaId);
  return store.submitIntent({
    personaId,
    actionId,
    expectedFactToken: opp.factToken,
    expectedGeneration: opp.runtimeGeneration,
    idempotencyKey: randomUUID(),
    ...extra,
  });
}

function moveTo(personaId: string, targetPlaceId: string) {
  const cur = store.ensurePresence(personaId).currentLocationId;
  if (cur === targetPlaceId) return;
  const places = new Map(store.listPlaces({ personaId }).map((p) => [p.placeId, p]));
  const queue: string[][] = [[cur]];
  const visited = new Set<string>([cur]);
  let pathIds: string[] | null = null;
  while (queue.length > 0) {
    const p = queue.shift()!;
    const tail = p[p.length - 1]!;
    if (tail === targetPlaceId) {
      pathIds = p;
      break;
    }
    const node = places.get(tail);
    for (const n of node?.connections ?? []) {
      const target = places.get(n);
      if (!target || target.isPrivate || visited.has(n)) continue;
      visited.add(n);
      queue.push([...p, n]);
    }
  }
  if (!pathIds) throw new Error(`No path from ${cur} to ${targetPlaceId}`);
  for (let i = 1; i < pathIds.length; i++) {
    submitChoice(personaId, `move:${pathIds[i]}`);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-16T10:00:00+08:00"));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-abundance-"));
  openStore();
});

afterEach(() => {
  vi.useRealTimers();
  closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("S5.5 Batch 1: abundance installation isolation, dryRun & idempotency", () => {
  it("does not inject abundance places or offerings on constructor and supports zero-write dryRun", () => {
    const bareTables = dumpTables();
    expect(store.getPlace("corner-market")).toBeNull();
    expect(store.getPlace("town-park")).toBeNull();
    expect(bareTables.world_source_offerings).toEqual([]);
    expect(bareTables.source_stock_ledger).toEqual([]);
    expect(bareTables.world_items).toEqual([]);
    expect(bareTables.actor_presence).toEqual([]);

    // Default dryRun = true writes nothing even before switches are enabled
    const preview = store.installAbundanceBatch1({ personaId: A });
    expect(preview.dryRun).toBe(true);
    expect(preview.applied).toBe(false);
    expect(preview.status).toBe("preview");
    expect(preview.newPlaceIds).toEqual(
      expect.arrayContaining([
        "corner-market",
        "town-park",
        "midnight-bakery",
        "meadow-greenhouse",
        "seaside-cafe",
      ]),
    );
    expect(preview.newBookIds).toEqual([
      "book:seabreeze-essays",
      "book:star-atlas-notes",
      "book:botanical-tea",
    ]);
    expect(preview.newOfferingIds).toHaveLength(8);
    expect(dumpTables()).toEqual(bareTables);

    // Explicit dryRun: false fails closed while switches are disabled
    expect(() => store.installAbundanceBatch1({ personaId: A, dryRun: false })).toThrow(
      /KILL_SWITCH_ACTIVE:/,
    );
    expect(dumpTables()).toEqual(bareTables);
  });

  it("installs idempotently, preserves moved books & custom places, and reuses place-mxhq0052-d3c403", () => {
    // Seed a custom place + legacy cafe place-mxhq0052-d3c403 before Batch 1 install
    store.upsertPlace({
      placeId: "custom-dock",
      name: "老渔夫长椅",
      kind: "outdoor",
      description: "用户自定义的海岸角落",
      connections: ["lighthouse-square"],
      regionId: "coast",
      scope: "region_spot",
    });
    store.upsertPlace({
      placeId: "place-mxhq0052-d3c403",
      name: "海边咖啡馆",
      kind: "cafe",
      description: "已有海边咖啡馆",
      connections: ["custom-dock"],
      regionId: "coast",
      scope: "region_spot",
    });

    enableS5();
    const res1 = store.installAbundanceBatch1({ personaId: A, dryRun: false });
    expect(res1.applied).toBe(true);
    expect(res1.status).toBe("installed");
    expect(res1.cafePlaceId).toBe("place-mxhq0052-d3c403");
    expect(store.getPlace("seaside-cafe")).toBeNull();

    // Custom place & custom edges preserved, bidirectional lighthouse-square edge added
    expect(store.getPlace("custom-dock")?.name).toBe("老渔夫长椅");
    expect(store.getPlace("place-mxhq0052-d3c403")?.connections).toEqual(
      expect.arrayContaining(["custom-dock", "lighthouse-square"]),
    );
    expect(store.getPlace("lighthouse-square")?.connections).toEqual(
      expect.arrayContaining(["corner-market", "town-park", "midnight-bakery", "meadow-greenhouse", "place-mxhq0052-d3c403"]),
    );

    // Move one of the 3 books from bookshop to study bookshelf
    store.ensurePresence(A);
    moveTo(A, "bookshop");
    submitChoice(A, "take:book:seabreeze-essays");
    moveTo(A, "study-desk");
    submitChoice(A, "place:book:seabreeze-essays", {
      targetContainerId: "container:study:bookshelf",
    });
    expect(store.getItemProjection("book:seabreeze-essays")?.containerId).toBe(
      "container:study:bookshelf",
    );

    // Re-running installAbundanceBatch1 is strictly unchanged and does NOT reset/duplicate the moved book
    const res2 = store.installAbundanceBatch1({ personaId: A, dryRun: false });
    expect(res2.applied).toBe(false);
    expect(res2.status).toBe("unchanged");
    expect(res2.newPlaceIds).toEqual([]);
    expect(res2.newContainerIds).toEqual([]);
    expect(res2.newBookIds).toEqual([]);
    expect(res2.newOfferingIds).toEqual([]);
    expect(store.getItemProjection("book:seabreeze-essays")?.containerId).toBe(
      "container:study:bookshelf",
    );
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM world_items WHERE item_id LIKE 'book:%'").get(),
    ).toEqual({ n: 3 });
  });
});

describe("S5.5 Batch 1: operating hours, daily quota, sold-out & concurrent race", () => {
  it("enforces daytime & overnight (18:00-02:00) opening hours, daily quota, midnight reset & carry cap", () => {
    enableS5();
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.ensurePresence(A);

    // Overnight midnight-bakery (18:00-02:00): closed at 10:00
    moveTo(A, "midnight-bakery");
    let opp = store.computeDecisionOpportunity(A);
    expect(opp.allowedTransitions.some((t) => t.kind === "acquire")).toBe(false);
    expect(store.getSnapshot(A).placeSources?.every((s) => !s.isOpen && s.reasonCode === "SOURCE_CLOSED")).toBe(true);
    expect(store.buildContextManifestXml(A)).toContain("当前未营业");

    const closedReject = submitDirect(A, "acquire:src:bakery:croissant");
    expect(closedReject).toMatchObject({ accepted: false, reasonCode: "SOURCE_CLOSED" });

    // Open at 23:30 and at 01:15 (next calendar date, still before 02:00)
    vi.setSystemTime(Date.parse("2026-12-16T23:30:00+08:00"));
    const c1 = submitChoice(A, "acquire:src:bakery:croissant");
    expect(c1.item?.name).toBe("牛角面包");
    expect(c1.event?.kind).toBe("item_acquired");

    vi.setSystemTime(Date.parse("2026-12-17T01:15:00+08:00"));
    const h1 = submitChoice(A, "acquire:src:bakery:hot-cocoa");
    expect(h1.item?.name).toBe("热可可");

    // Closed at 02:05
    vi.setSystemTime(Date.parse("2026-12-17T02:05:00+08:00"));
    expect(submitDirect(A, "acquire:src:bakery:croissant")).toMatchObject({
      accepted: false,
      reasonCode: "SOURCE_CLOSED",
    });

    // At corner-market at 10:00 (07:00-21:00): salmon quota = 2
    vi.setSystemTime(Date.parse("2026-12-17T10:00:00+08:00"));
    moveTo(A, "corner-market");
    const s1 = submitChoice(A, "acquire:src:market:salmon");
    const s2 = submitChoice(A, "acquire:src:market:salmon");
    expect(s1.item?.itemId).not.toBe(s2.item?.itemId);
    expect(
      store.getSnapshot(A).placeSources?.find((s) => s.sourceId === "src:market:salmon"),
    ).toMatchObject({ remainingStock: 0, reasonCode: "SOURCE_SOLD_OUT" });
    expect(store.buildContextManifestXml(A)).toContain("今日已售罄");

    // 3rd attempt rejected with SOURCE_SOLD_OUT and zero ledger mutation
    const soldOut = submitDirect(A, "acquire:src:market:salmon");
    expect(soldOut).toMatchObject({ accepted: false, reasonCode: "SOURCE_SOLD_OUT" });

    // Holding 4 items so far (croissant, hot-cocoa, 2x salmon); 5th item (milk) succeeds, 6th hits CARRY_CAPACITY_EXCEEDED
    submitChoice(A, "acquire:src:market:milk");
    expect(store.getSnapshot(A).heldItems).toHaveLength(5);
    expect(
      store.computeDecisionOpportunity(A).allowedTransitions.some((t) => t.kind === "acquire"),
    ).toBe(false);
    const fullReject = submitDirect(A, "acquire:src:market:oolong-tea");
    expect(fullReject).toMatchObject({ accepted: false, reasonCode: "CARRY_CAPACITY_EXCEEDED" });
    // Stock of oolong-tea was NOT decremented on carry capacity rejection
    expect(
      store.getSnapshot(A).placeSources?.find((s) => s.sourceId === "src:market:oolong-tea")
        ?.remainingStock,
    ).toBe(2);

    // Next Shanghai day resets daily quota
    vi.setSystemTime(Date.parse("2026-12-18T10:00:00+08:00"));
    expect(
      store.getSnapshot(A).placeSources?.find((s) => s.sourceId === "src:market:salmon")
        ?.remainingStock,
    ).toBe(2);
  });

  it("serializes two independent Node processes racing for the last 1 unit of a source", async () => {
    vi.useRealTimers();
    const openNightMs = Date.parse("2026-12-16T22:00:00+08:00");
    enableS5();
    store.installAbundanceBatch1({ personaId: A, dryRun: false, nowMs: openNightMs });
    store.ensurePresence(A);
    store.ensurePresence(B);

    // Move both actors to midnight-bakery and drain hot-cocoa down to 1 remaining
    const moveToBakery = (pid: string) => {
      for (const hop of ["lighthouse-square", "midnight-bakery"]) {
        const opp = store.computeDecisionOpportunity(pid);
        const r = store.submitIntent({
          personaId: pid,
          opportunityId: opp.opportunityId,
          actionId: `move:${hop}`,
          targetLocationId: hop,
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: randomUUID(),
          nowMs: openNightMs,
        });
        expect(r.accepted).toBe(true);
      }
    };
    moveToBakery(A);
    moveToBakery(B);

    const oppA0 = store.computeDecisionOpportunity(A);
    const drain = store.submitIntent({
      personaId: A,
      opportunityId: oppA0.opportunityId,
      actionId: "acquire:src:bakery:hot-cocoa",
      targetLocationId: "midnight-bakery",
      expectedFactToken: oppA0.factToken,
      expectedGeneration: oppA0.runtimeGeneration,
      idempotencyKey: randomUUID(),
      nowMs: openNightMs,
    });
    expect(drain.accepted).toBe(true);

    const oppA = store.computeDecisionOpportunity(A);
    const oppB = store.computeDecisionOpportunity(B);

    const workerCode = `
      import { EmaBetaWorldKernelStore } from ${JSON.stringify(path.resolve("dist/kernel/world-kernel.js"))};
      const [dbPath, personaId, factToken, genStr, idKey, nowStr] = process.argv.slice(2);
      const kernel = new EmaBetaWorldKernelStore(dbPath);
      try {
        const res = kernel.submitIntent({
          personaId,
          actionId: "acquire:src:bakery:hot-cocoa",
          targetLocationId: "midnight-bakery",
          expectedFactToken: factToken,
          expectedGeneration: Number(genStr),
          idempotencyKey: idKey,
          nowMs: Number(nowStr),
        });
        console.log(JSON.stringify({ accepted: res.accepted, reasonCode: res.reasonCode, itemId: res.item?.itemId ?? null }));
      } finally {
        kernel.close();
      }
    `;
    const workerFile = path.join(dir, "race-worker.mjs");
    fs.writeFileSync(workerFile, workerCode, "utf8");

    const runWorker = (personaId: string, factToken: string, gen: number) =>
      new Promise<{ accepted: boolean; reasonCode: string; itemId: string | null }>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [workerFile, store.dbPath, personaId, factToken, String(gen), randomUUID(), String(openNightMs)],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => (stdout += String(d)));
        child.stderr.on("data", (d) => (stderr += String(d)));
        child.on("exit", (code) => {
          if (code !== 0) reject(new Error(`Worker failed (${code}): ${stderr}`));
          else resolve(JSON.parse(stdout.trim()));
        });
      });

    const [r1, r2] = await Promise.all([
      runWorker(A, oppA.factToken, oppA.runtimeGeneration),
      runWorker(B, oppB.factToken, oppB.runtimeGeneration),
    ]);

    const winners = [r1, r2].filter((r) => r.accepted);
    const losers = [r1, r2].filter((r) => !r.accepted);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]!.reasonCode).toBe("SOURCE_SOLD_OUT");

    const ledgerRow = db
      .prepare(
        `SELECT remaining FROM source_stock_ledger WHERE source_id = 'src:bakery:hot-cocoa' AND day_date = '2026-12-16'`,
      )
      .get() as { remaining: number };
    expect(ledgerRow.remaining).toBe(0);
    const totalCocoa = db
      .prepare(`SELECT COUNT(*) AS cnt FROM world_items WHERE definition_ref = 'def:acq:src:bakery:hot-cocoa'`)
      .get() as { cnt: number };
    expect(totalCocoa.cnt).toBe(2); // 1 from drain + 1 from race winner
  });
});

describe("S5.5 Batch 1: containers, servings consumption, flower arranging & books", () => {
  it("handles fridge storage, multi-serving drink depletion to consumed, slot release & flower vase", () => {
    enableS5();
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.ensurePresence(A);

    // Acquire salmon + milk at market, chamomile at greenhouse, croissant at night
    moveTo(A, "corner-market");
    const salmonId = submitChoice(A, "acquire:src:market:salmon").item!.itemId;
    const milkId = submitChoice(A, "acquire:src:market:milk").item!.itemId;

    moveTo(A, "meadow-greenhouse");
    const flowerId = submitChoice(A, "acquire:src:greenhouse:chamomile").item!.itemId;

    // Place salmon & milk into kitchen fridge
    moveTo(A, "kitchen");
    submitChoice(A, `place:${salmonId}`, { targetContainerId: "container:kitchen:fridge" });
    submitChoice(A, `place:${milkId}`, { targetContainerId: "container:kitchen:fridge" });

    // Flower cannot go into fridge (category mismatch: neither offered nor accepted)
    expect(
      store
        .computeDecisionOpportunity(A)
        .allowedTransitions.some(
          (t) =>
            t.actionId === `place:${flowerId}` &&
            t.targetContainerId === "container:kitchen:fridge",
        ),
    ).toBe(false);
    expect(
      submitDirect(A, `place:${flowerId}`, {
        targetItemId: flowerId,
        targetContainerId: "container:kitchen:fridge",
        expectedItemRevision: store.getItemProjection(flowerId)!.revision,
        expectedPlacementRevision: store.getItemProjection(flowerId)!.placementRevision,
        expectedContainerRevision: store.getContainer("container:kitchen:fridge")!.revision,
      }),
    ).toMatchObject({ accepted: false, reasonCode: "FORBIDDEN_OR_UNKNOWN_TRANSITION" });

    // Observe fridge to reveal contents, then drink milk twice (2 -> 1 -> consumed)
    submitChoice(A, "observe:container:kitchen:fridge");
    const drink1 = submitChoice(A, `use:drink:${milkId}`);
    expect(drink1.item).toMatchObject({ quantity: 1, lifecycle: "active" });

    // Container revision bumped -> re-observe and finish the 2nd serving
    submitChoice(A, "observe:container:kitchen:fridge");
    const oppBeforeFinal = store.computeDecisionOpportunity(A);
    const chosenFinal = oppBeforeFinal.allowedTransitions.find(
      (t) => t.actionId === `use:drink:${milkId}`,
    )!;
    const finalDrinkKey = randomUUID();
    const drink2 = store.submitIntent({
      personaId: A,
      opportunityId: oppBeforeFinal.opportunityId,
      actionId: chosenFinal.actionId,
      targetLocationId: chosenFinal.targetLocationId,
      targetItemId: chosenFinal.targetItemId,
      targetContainerId: chosenFinal.targetContainerId,
      expectedItemRevision: chosenFinal.itemRevision,
      expectedPlacementRevision: chosenFinal.placementRevision,
      expectedContainerRevision: chosenFinal.containerRevision,
      expectedFactToken: oppBeforeFinal.factToken,
      expectedGeneration: oppBeforeFinal.runtimeGeneration,
      idempotencyKey: finalDrinkKey,
    });
    expect(drink2.accepted).toBe(true);
    expect(drink2.item).toMatchObject({ quantity: 0, lifecycle: "consumed" });

    // Placement deleted so fridge occupancy dropped back to 1 (salmon only)
    const placementAfter = db
      .prepare(`SELECT * FROM item_placements WHERE item_id = ?`)
      .get(milkId);
    expect(placementAfter).toBeUndefined();
    const fridgeOcc = db
      .prepare(`SELECT COUNT(*) AS n FROM item_placements WHERE container_id = 'container:kitchen:fridge'`)
      .get() as { n: number };
    expect(fridgeOcc.n).toBe(1);

    // Ledger recorded -1 deltas
    const ledgers = store.listItemLedger(milkId);
    expect(ledgers.filter((l) => l.primitive === "use:drink").map((l) => l.quantityDelta)).toEqual([
      -1, -1,
    ]);

    // Replay of consumed item receipt still works cleanly
    const replayedFinal = store.submitIntent({
      personaId: A,
      opportunityId: oppBeforeFinal.opportunityId,
      actionId: chosenFinal.actionId,
      targetLocationId: chosenFinal.targetLocationId,
      targetItemId: chosenFinal.targetItemId,
      targetContainerId: chosenFinal.targetContainerId,
      expectedItemRevision: chosenFinal.itemRevision,
      expectedPlacementRevision: chosenFinal.placementRevision,
      expectedContainerRevision: chosenFinal.containerRevision,
      expectedFactToken: oppBeforeFinal.factToken,
      expectedGeneration: oppBeforeFinal.runtimeGeneration,
      idempotencyKey: finalDrinkKey,
    });
    expect(replayedFinal).toMatchObject({ accepted: true, replayed: true });

    // Arrange flower in home-living-room -> moves into container:living:vase
    moveTo(A, "home-living-room");
    const arranged = submitChoice(A, `use:arrange_flower:${flowerId}`);
    expect(arranged.event?.kind).toBe("item_used");
    expect(arranged.item?.containerId).toBe("container:living:vase");
    expect(arranged.item?.stateText).toBe("已插瓶赏花");
  });

  it("supports reading the 3 new books independently in town-park/seaside-cafe with night light rules & plan commitments", () => {
    enableS5();
    store.installHousehold({ personaId: A, dryRun: false });
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.ensurePresence(A);

    // Take two new books from bookshop
    moveTo(A, "bookshop");
    submitChoice(A, "take:book:seabreeze-essays");
    submitChoice(A, "take:book:botanical-tea");

    // Read 《海风散文集》 at town-park in daytime
    moveTo(A, "town-park");
    submitChoice(A, "use:read:book:seabreeze-essays");
    expect(store.getSnapshot(A).readingContext).toMatchObject({
      lit: true,
      progressText: expect.stringContaining("《海风散文集》累计读过 1 次"),
    });

    // Read 《植物与茶》 at seaside-cafe in daytime
    moveTo(A, "seaside-cafe");
    submitChoice(A, "use:read:book:botanical-tea");
    const progress = store.getSnapshot(A).readingContext?.progressText ?? "";
    expect(progress).toContain("《植物与茶》累计读过 1 次");
    expect(progress).toContain("《海风散文集》累计读过 1 次");

    // Nighttime (21:00) at town-park without lamp: reading blocked
    moveTo(A, "town-park");
    vi.setSystemTime(Date.parse("2026-12-16T21:00:00+08:00"));
    expect(
      store.computeDecisionOpportunity(A).allowedTransitions.some((t) => t.actionId.startsWith("use:read:")),
    ).toBe(false);
    expect(store.getSnapshot(A).readingContext?.lit).toBe(false);
    expect(store.getSnapshot(A).readingContext?.progressText).toContain("当前光线不足");

    // Go home, turn on & take household bedside lamp, return to town-park at night -> reading unlocked!
    moveTo(A, "home-living-room");
    const lampId = `item:household:${A}:lamp`;
    submitChoice(A, `use:turn_on:${lampId}`);
    submitChoice(A, `take:${lampId}`);
    moveTo(A, "town-park");
    const nightRead = submitChoice(A, "use:read:book:seabreeze-essays");
    expect(nightRead.accepted).toBe(true);
    expect(store.getSnapshot(A).readingContext?.lit).toBe(true);

    // Plan admission: valid source offering is admitted; ungrounded source or craft still rejected
    const dayDate = "2026-12-16";
    const validSpec: CommitmentSpec = {
      commitmentId: "commit_market_salmon",
      actorId: A,
      obligationKind: "acquire",
      requiredActionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      sourceScope: "src:market:salmon",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired" }],
      verificationStatus: "verified_spec",
    };
    const admitted = store.appendOrRescheduleDailyPlanItem(A, dayDate, {
      scheduledMinute: 11 * 60,
      placeId: "corner-market",
      actionId: "acquire:src:market:salmon",
      note: "去小市集取新鲜三文鱼",
      commitmentId: validSpec.commitmentId,
      commitmentSpecJson: JSON.stringify(validSpec),
    });
    expect(admitted.accepted).toBe(true);

    const invalidSpec: CommitmentSpec = {
      ...validSpec,
      commitmentId: "commit_fake_fish",
      requiredActionId: "acquire:salmon",
      targetLocationId: "lighthouse-square",
      sourceScope: undefined,
    };
    const rejected = store.appendOrRescheduleDailyPlanItem(A, dayDate, {
      scheduledMinute: 12 * 60,
      placeId: "lighthouse-square",
      actionId: "acquire:salmon",
      note: "去广场买鱼",
      commitmentId: invalidSpec.commitmentId,
      commitmentSpecJson: JSON.stringify(invalidSpec),
    });
    expect(rejected.accepted).toBe(false);
    expect(rejected.reasonCode).toBe("UNKNOWN_ACTION_ID");

    // Restart preserves all abundance state cleanly
    restartStore();
    expect(store.getItemProjection("book:seabreeze-essays")?.holderPersonaId).toBe(A);
    expect(store.readingFactsForClaims(A).map((f) => f.title)).toEqual(
      expect.arrayContaining(["海风散文集", "植物与茶"]),
    );
  });

  it("validates grounded acquire/consume/arrange_flower/new-book claims while blocking fabricated ones", () => {
    vi.setSystemTime(Date.parse("2026-12-16T19:30:00+08:00"));
    enableS5();
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.ensurePresence(A);

    // Nighttime: acquire croissant & hot cocoa at midnight-bakery, eat croissant, drink hot cocoa
    moveTo(A, "midnight-bakery");
    const acqCroissant = submitChoice(A, "acquire:src:bakery:croissant");
    const acqCocoa = submitChoice(A, "acquire:src:bakery:hot-cocoa");
    const eatCroissant = submitChoice(A, `use:eat:${acqCroissant.item!.itemId}`);
    const drinkCocoa = submitChoice(A, `use:drink:${acqCocoa.item!.itemId}`);

    // Next daytime: acquire salmon -> place in fridge; acquire chamomile -> arrange in vase; read 《海风散文集》 at bookshop
    vi.setSystemTime(Date.parse("2026-12-17T10:00:00+08:00"));
    moveTo(A, "corner-market");
    const acqSalmon = submitChoice(A, "acquire:src:market:salmon");
    moveTo(A, "kitchen");
    const placeSalmon = submitChoice(A, `place:${acqSalmon.item!.itemId}`, {
      targetContainerId: "container:kitchen:fridge",
    });

    moveTo(A, "meadow-greenhouse");
    const acqFlower = submitChoice(A, "acquire:src:greenhouse:chamomile");
    moveTo(A, "home-living-room");
    const arrangeFlower = submitChoice(A, `use:arrange_flower:${acqFlower.item!.itemId}`);

    moveTo(A, "bookshop");
    const readEssays = submitChoice(A, "use:read:book:seabreeze-essays");

    const snap = store.getSnapshot(A);
    const readingFacts = store.readingFactsForClaims(A);

    // Grounded statements pass (salmon & flower acquired today; book read today)
    for (const text of [
      "我今天在街角小市集取得了新鲜三文鱼。",
      "我把新鲜三文鱼放到厨房冰箱了。",
      "我把洋甘菊插进客厅花瓶了。",
      "我今天在街角书店读了《海风散文集》。",
    ]) {
      const check = validateOutboundRealityClaims({
        text,
        mode: "controlled_world_turn",
        snapshot: {
          places: snap.places,
          currentLocation: snap.opportunity.currentLocation,
          heldItems: snap.heldItems,
          placeItems: snap.placeItems,
          todayEvents: snap.recentEvents,
          recentEvents: snap.recentEvents,
        },
        readingFacts,
        turnEvidences: [
          ...(acqSalmon.evidences ?? []),
          ...(placeSalmon.evidences ?? []),
          ...(acqFlower.evidences ?? []),
          ...(arrangeFlower.evidences ?? []),
          ...(readEssays.evidences ?? []),
        ],
      });
      expect(check.ok, text).toBe(true);
    }

    // Grounded eat & drink claims on the turn where croissant/cocoa were consumed
    for (const text of [
      "我刚吃了牛角面包。",
      "我刚喝了热可可。",
      "我今天在深夜面包房取得了热可可。",
    ]) {
      const nightCheck = validateOutboundRealityClaims({
        text,
        mode: "controlled_world_turn",
        snapshot: {
          places: snap.places,
          currentLocation: snap.opportunity.currentLocation,
        },
        turnEvidences: [
          ...(acqCroissant.evidences ?? []),
          ...(acqCocoa.evidences ?? []),
          ...(eatCroissant.evidences ?? []),
          ...(drinkCocoa.evidences ?? []),
        ],
      });
      expect(nightCheck.ok, text).toBe(true);
    }

    // Ungrounded / fabricated claims remain strictly blocked
    for (const text of [
      "我买了牛角面包。",
      "我今天买到了新鲜三文鱼。",
      "我刚吃了草莓蛋糕。",
      "我刚喝了鲜牛奶。",
      "我今天在街角小市集拿到了乌龙茶叶。",
      "我今天在街角书店读了《冬夜星图手记》。",
      "我读完了《海风散文集》。",
    ]) {
      const check = validateOutboundRealityClaims({
        text,
        mode: "controlled_world_turn",
        snapshot: {
          places: snap.places,
          currentLocation: snap.opportunity.currentLocation,
          heldItems: snap.heldItems,
          placeItems: snap.placeItems,
          todayEvents: snap.recentEvents,
          recentEvents: snap.recentEvents,
        },
        readingFacts,
      });
      expect(check.ok, text).toBe(false);
    }
  });
});
