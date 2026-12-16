import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaBetaWorldKernelStore,
  type CommitReceipt,
  type SubmitIntentInput,
} from "../src/kernel/world-kernel.js";

const BOOK = "item:short-story-book";
const LEGACY = "obj:short-story-book";
const DESK = "slot:study-desk:surface";
const TABLE = "slot:home-living-room:surface";
const BOX = "container:test-box";
const A = "atori";
const B = "sora";
const TAKE = `take:${BOOK}`;
const PLACE = `place:${BOOK}`;
const READ = `use:read:${BOOK}`;
const RESERVE = `reserve:${BOOK}`;
const APPLY = { dryRun: false };

let dir: string;
let store: EmaBetaWorldKernelStore;
let db: DatabaseSync;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-b-items-"));
  store = new EmaBetaWorldKernelStore(path.join(dir, "world-kernel.sqlite"));
  db = new DatabaseSync(store.dbPath);
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function restart() {
  const file = store.dbPath;
  db.close();
  store.close();
  store = new EmaBetaWorldKernelStore(file);
  db = new DatabaseSync(file);
}

// Independent connection: compare durable rows, not just counts or receipt fields.
function rows(): Record<string, Array<Record<string, unknown>>> {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  return Object.fromEntries(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]));
}

function intent(personaId: string, actionId: string, fields: Partial<SubmitIntentInput> = {}): SubmitIntentInput {
  return {
    personaId, actionId,
    idempotencyKey: randomUUID(),
    expectedFactToken: store.ensurePresence(personaId).factToken,
    ...fields,
  };
}

function commit(input: SubmitIntentInput) {
  const receipt = store.submitIntent(input);
  expect(receipt, input.actionId).toMatchObject({ accepted: true, replayed: false, authorityDelta: 1 });
  return receipt;
}

function reject(input: SubmitIntentInput, reasonCode: string) {
  const before = store.ensurePresence(input.personaId);
  expect(store.submitIntent(input), input.actionId).toMatchObject({ accepted: false, reasonCode, authorityDelta: 0 });
  expect(store.ensurePresence(input.personaId)).toEqual(before);
}

function study(personaId: string) {
  commit(intent(personaId, "move:study-desk", { targetLocationId: "study-desk" }));
}

function prepare(...actors: string[]) {
  expect(store.migrateLegacyShortStoryBook(APPLY).status).toBe("migrated");
  store.setKillSwitch("s5_item_writes", false);
  actors.forEach(study);
}

function bookIntent(personaId: string, action: string, fields: Partial<SubmitIntentInput> = {}) {
  const item = store.getItemProjection(BOOK)!;
  const containerId = fields.targetContainerId ?? fields.targetSlotId ?? item.containerId;
  return intent(personaId, action, {
    targetItemId: BOOK,
    expectedItemRevision: item.revision,
    expectedPlacementRevision: item.placementRevision,
    ...(containerId ? { expectedContainerRevision: store.getContainer(containerId)!.revision } : {}),
    ...fields,
  });
}

function box(fields: Partial<Parameters<typeof store.upsertContainer>[0]> = {}) {
  return store.upsertContainer({
    containerId: BOX, placeId: "study-desk", label: "测试收纳盒", containerKind: "container_object",
    capacity: 1, acceptedTypes: ["book"], isOpen: true, ...fields,
  });
}

function legacyObjects(place?: string) {
  return store.listObjects(place, { personaId: A }).filter((o) => o.objectId === LEGACY);
}

describe("S5-B legacy book migration", () => {
  it("defaults to a write-free inventory and links the original history, mapping, placement and ledger on apply", () => {
    study(A);
    commit(intent(A, `interact:${LEGACY}`, { targetObjectId: LEGACY, note: "夹着一枚纸质书签，停在第三章" }));
    const original = legacyObjects()[0]!;
    expect(original.interactionCount).toBe(1);
    expect(original.stateText).toContain("书签");
    const before = rows();
    const version = db.prepare("PRAGMA data_version").get();
    const preview = store.migrateLegacyShortStoryBook();
    expect(preview).toMatchObject({
      dryRun: true, status: "would_migrate", applied: false, writesExecuted: 0,
      diff: {
        legacyObjectId: LEGACY, targetItemId: BOOK, sourcePlaceId: "study-desk", targetSlotId: DESK,
        preservedStateText: original.stateText, preservedInteractionCount: 1,
        otherWorldObjectsUntouchedCount: before.world_objects.length - 1,
      },
    });
    expect(db.prepare("PRAGMA data_version").get()).toEqual(version);
    expect(rows()).toEqual(before);
    const apply = store.migrateLegacyShortStoryBook(APPLY);
    expect(apply).toMatchObject({ status: "migrated", applied: true, diff: preview.diff, effectKey: preview.effectKey });
    const after = rows();
    expect(after.item_legacy_mappings).toMatchObject([{
      world_id: "default_world", legacy_object_id: LEGACY, item_id: BOOK, status: "migrated",
    }]);
    expect(after.world_items).toMatchObject([{
      item_id: BOOK, legacy_object_id: LEGACY, quantity: 1, lifecycle: "active", state_text: original.stateText,
    }]);
    expect(store.getItemProjection(BOOK)).toMatchObject({
      category: "book", meta: { interactionCount: 1, lastInteractedBy: A, bookmark: expect.stringContaining("书签") },
    });
    expect(after.item_placements).toMatchObject([{
      item_id: BOOK, place_id: "study-desk", placement_type: "place_surface", container_id: DESK, slot_id: DESK,
    }]);
    expect(after.item_ledger).toMatchObject([{
      item_id: BOOK, event_id: after.world_items[0].origin_event_id, primitive: "migrate",
      effect_key: preview.effectKey, quantity_delta: 1, pre_revision: 0, post_revision: 1,
    }]);
    expect(after.world_objects).toEqual(before.world_objects.map((o) => o.object_id === LEGACY
      ? { ...o, migrated_item_id: BOOK, projection_only: 1 } : o));
    const replay = store.migrateLegacyShortStoryBook(APPLY);
    expect(replay).toMatchObject({ status: "already_migrated", idempotentReplay: true, writesExecuted: 0 });
    expect(rows()).toEqual(after);
  });

  it("never reseeds a missing legacy row or duplicates its moved instance on three cold opens", () => {
    prepare(A);
    commit(bookIntent(A, TAKE));
    commit(intent(A, "move:home-living-room", { targetLocationId: "home-living-room" }));
    commit(bookIntent(A, PLACE, { targetSlotId: TABLE }));
    const moved = store.getItemProjection(BOOK);
    expect(moved).toMatchObject({ placeId: "home-living-room", slotId: TABLE, holderPersonaId: null });
    const baseline = rows();
    for (let i = 0; i < 3; i++) {
      restart();
      expect(store.migrateLegacyShortStoryBook(APPLY)).toMatchObject({ status: "already_migrated", writesExecuted: 0 });
      expect(store.getItemProjection(BOOK)).toEqual(moved);
      const current = rows();
      for (const table of ["world_items", "item_placements", "item_legacy_mappings", "item_ledger"]) {
        expect(current[table]).toEqual(baseline[table]);
      }
      expect(legacyObjects("study-desk")).toEqual([]);
      if (i === 0) {
        expect(legacyObjects("home-living-room")).toMatchObject([{ migratedItemId: BOOK, projectionOnly: true }]);
        // Simulate loss of only the old projection; INSERT OR IGNORE alone would now reseed it.
        expect(db.prepare("DELETE FROM world_objects WHERE object_id=? AND projection_only=1").run(LEGACY).changes).toBe(1);
      } else {
        expect(db.prepare("SELECT * FROM world_objects WHERE object_id=?").get(LEGACY)).toBeUndefined();
      }
    }
  });

  it.each(["TARGET_ITEM_CONFLICT", "TARGET_DEFINITION_CONFLICT"])("quarantines %s once without overwriting the conflicting data", (reasonCode) => {
    const typeId = reasonCode === "TARGET_ITEM_CONFLICT" ? "def:other" : "def:short-story-book";
    store.upsertItemDefinition({ typeId, displayName: "另一件物品", category: "other" });
    if (reasonCode === "TARGET_ITEM_CONFLICT") {
      store.upsertWorldItem({ itemId: BOOK, definitionRef: typeId, placementType: "place_surface", placeId: "kitchen" });
    }
    const before = rows();
    expect(store.migrateLegacyShortStoryBook()).toMatchObject({ reasonCode, quarantined: true, writesExecuted: 0 });
    expect(rows()).toEqual(before);
    expect(store.migrateLegacyShortStoryBook(APPLY)).toMatchObject({ status: "quarantined", reasonCode, applied: false });
    const after = rows();
    expect(after.item_legacy_mappings).toMatchObject([{ status: "quarantined", item_id: null }]);
    expect(after).toEqual({ ...before, item_legacy_mappings: after.item_legacy_mappings });
    restart();
    expect(store.migrateLegacyShortStoryBook(APPLY)).toMatchObject({ status: "already_quarantined", reasonCode, writesExecuted: 0 });
    expect(rows().item_legacy_mappings).toEqual(after.item_legacy_mappings);
  });

  it("rolls back every migration write except quarantine on a late mapping failure", () => {
    db.exec(`CREATE TRIGGER fail_mapping BEFORE INSERT ON item_legacy_mappings WHEN NEW.status='migrated'
      BEGIN SELECT RAISE(ABORT, 'fixture_mapping_failure'); END`);
    const before = rows();
    const hints: unknown[] = [];
    store.onInvalidate((hint) => hints.push(hint));
    expect(store.migrateLegacyShortStoryBook(APPLY)).toMatchObject({
      status: "quarantined", reasonCode: expect.stringContaining("fixture_mapping_failure"), applied: false,
    });
    const after = rows();
    expect(after.item_legacy_mappings).toMatchObject([{ status: "quarantined", item_id: null }]);
    expect(after).toEqual({ ...before, item_legacy_mappings: after.item_legacy_mappings });
    expect(hints).toEqual([]);
  });
});

describe("S5-B/C item primitives and actor-scoped observations", () => {
  it("blocks legacy interaction, enforces the default switch, and rejects stale token/resource versions", () => {
    store.migrateLegacyShortStoryBook(APPLY);
    study(A);
    reject(intent(A, `interact:${LEGACY}`, { targetObjectId: LEGACY, note: "把书拿走" }), "LEGACY_OBJECT_MIGRATED_USE_ITEM_PRIMITIVE");
    reject(bookIntent(A, TAKE), "KILL_SWITCH_ACTIVE:s5_item_writes");
    store.setKillSwitch("s5_item_writes", false);
    const before = rows();
    reject(bookIntent(A, TAKE, { expectedFactToken: "old" }), "STALE_FACT_TOKEN");
    reject(bookIntent(A, TAKE, { expectedItemRevision: 0 }), "STALE_ITEM_REVISION");
    reject(bookIntent(A, TAKE, { expectedPlacementRevision: 0 }), "STALE_PLACEMENT_REVISION");
    reject(bookIntent(A, TAKE, { expectedContainerRevision: 0 }), "STALE_CONTAINER_REVISION");
    reject(bookIntent(A, PLACE, { targetSlotId: DESK }), "ITEM_NOT_HELD");
    reject(intent(A, `observe:${DESK}`, { expectedContainerRevision: 0 }), "STALE_CONTAINER_REVISION");
    expect(rows()).toEqual(before);
  });

  it("reads in place and in hand, moves exactly once per placement change, and invalidates both observers", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T12:00:00+08:00"));
    prepare(A, B);
    store.setKillSwitch("s5_reality_projection", false);
    const read = commit(bookIntent(A, READ, { targetContainerId: DESK }));
    store.setKillSwitch("s5_reality_projection", true);
    expect(read.item).toMatchObject({ meta: { readCount: 1 }, revision: 2, placementRevision: 1 });
    const observed = commit(intent(A, `observe:${DESK}`, { expectedContainerRevision: store.getContainer(DESK)!.revision }));
    expect(store.getItemObservation(A, DESK)).toMatchObject({
      status: "observed", evidenceId: observed.evidences![0]!.evidenceId,
      snapshot: { isEmpty: false, items: [{ itemId: BOOK, quantity: 1 }] },
    });
    expect(store.getItemObservation(B, BOOK).status).toBe("unknown");
    commit(bookIntent(B, `observe:${BOOK}`));
    const take = commit(bookIntent(A, TAKE));
    expect(take.item).toMatchObject({
      placementType: "actor_held", holderPersonaId: A, placeId: null, slotId: null, containerId: null,
      revision: 3, placementRevision: 2,
    });
    expect(legacyObjects()).toEqual([]);
    expect(store.getItemObservation(A, DESK).status).toBe("stale");
    expect(store.getItemObservation(B, BOOK).status).toBe("stale");
    reject(bookIntent(B, TAKE), "ITEM_ALREADY_HELD");
    reject(bookIntent(B, READ), "ITEM_NOT_ACCESSIBLE");
    reject(bookIntent(B, `observe:${BOOK}`), "FORBIDDEN_ITEM_ACCESS");
    store.setKillSwitch("s5_reality_projection", false);
    const heldRead = commit(bookIntent(A, READ, { note: "读到第四章" }));
    expect(heldRead.item).toMatchObject({ meta: { readCount: 2, lastReadBy: A }, revision: 4, placementRevision: 2 });
    const placed = commit(bookIntent(A, PLACE, { targetContainerId: DESK }));
    expect(placed.item).toMatchObject({ placementType: "place_surface", slotId: DESK, revision: 5, placementRevision: 3 });
    expect(legacyObjects("study-desk")).toMatchObject([{ projectionOnly: true, stateText: placed.item!.stateText }]);
    const ledger = store.listItemLedger(BOOK).reverse();
    expect(ledger.map((e) => e.primitive)).toEqual(["migrate", "use:read", "take", "use:read", "place"]);
    for (const [i, receipt] of [read, take, heldRead, placed].entries()) {
      expect(ledger[i + 1]).toMatchObject({ eventId: receipt.event!.eventId, preRevision: i + 1, postRevision: i + 2, quantityDelta: 0 });
      expect(receipt.evidences).toMatchObject([{
        itemId: BOOK, eventId: receipt.event!.eventId, factToken: receipt.factToken, outcome: "committed",
      }]);
    }
  });

  it("distinguishes unknown, inspected empty, stale and visible box contents per observer", () => {
    prepare(A, B);
    const c = box();
    expect(store.getItemObservation(B, BOX)).toMatchObject({ status: "unknown", snapshot: {}, evidenceId: null });
    commit(intent(B, `observe:${BOX}`, { expectedContainerRevision: c.revision }));
    expect(store.getItemObservation(B, BOX)).toMatchObject({ status: "observed", snapshot: { isEmpty: true, items: [] } });
    commit(bookIntent(A, TAKE));
    commit(bookIntent(A, PLACE, { targetContainerId: BOX }));
    expect(store.getItemObservation(B, BOX).status).toBe("stale");
    const visible = (actor: string) => store.listAuthorizedItems(actor).map((item) => item.itemId);
    expect(visible(B)).not.toContain(BOOK);
    commit(intent(B, `observe:${BOX}`, { expectedContainerRevision: store.getContainer(BOX)!.revision }));
    expect(visible(B)).toContain(BOOK);
    expect(visible(A)).not.toContain(BOOK);
    box({ accessPolicy: "owner_only", ownerPersonaId: A });
    expect(visible(B)).not.toContain(BOOK);
    expect(store.getItemObservation(B, BOX)).toMatchObject({ status: "unknown", snapshot: {} });
    expect(store.listItemObservations(B).map((o) => o.targetRef)).not.toContain(BOX);
    reject(intent(B, `observe:${BOX}`), "FORBIDDEN_CONTAINER_ACCESS");
    reject(bookIntent(B, `observe:${BOOK}`), "FORBIDDEN_CONTAINER_ACCESS");
    reject(bookIntent(B, TAKE), "FORBIDDEN_CONTAINER_ACCESS");
  });

  it("does not expose an owner-only item through another actor's container snapshot", () => {
    prepare(A, B);
    store.upsertWorldItem({ itemId: "item:private", ownerPersonaId: A, definitionRef: "def:short-story-book",
      placementType: "place_surface", placeId: "study-desk", containerId: DESK, slotId: DESK });
    commit(intent(B, `observe:${DESK}`, { expectedContainerRevision: store.getContainer(DESK)!.revision }));
    expect(store.getItemObservation(B, DESK).snapshot.items).toMatchObject([{ itemId: BOOK }]);
    expect(store.getItemObservation(B, "item:private").status).toBe("unknown");
  });

  it("rejects remote, unknown, private, sleeping and disabled observation without creating knowledge", () => {
    prepare();
    reject(intent(A, `observe:${BOOK}`), "ITEM_NOT_AT_LOCATION");
    reject(intent(A, `observe:${DESK}`), "CONTAINER_NOT_AT_LOCATION");
    reject(intent(A, "observe:slot:private-storage:box"), "FORBIDDEN_PRIVATE_PLACE");
    reject(intent(A, "observe:missing"), "UNKNOWN_TARGET");
    reject(bookIntent(A, TAKE), "ITEM_NOT_AT_LOCATION");
    study(A);
    commit(intent(A, "action:sleep"));
    reject(intent(A, `observe:${DESK}`), "ACTOR_SLEEPING_LOCKED");
    store.setActorEnabled(B, false);
    reject(intent(B, `observe:${TABLE}`), "ACTOR_DISABLED_FAIL_CLOSED");
    expect(rows().item_observations).toEqual([]);
  });

  it("refuses to take a fourth held item and does not consume the source slot", () => {
    prepare(A);
    for (let i = 0; i < 3; i++) {
      store.upsertWorldItem({
        itemId: `item:held-${i}`, definitionRef: "def:short-story-book",
        placementType: "actor_held", holderPersonaId: A,
      });
    }
    const before = rows();
    reject(bookIntent(A, TAKE), "CARRY_CAPACITY_EXCEEDED");
    expect(rows()).toEqual(before);
  });

  it("keeps the book held on invalid placement and refuses reading in the kitchen", () => {
    prepare(A);
    commit(bookIntent(A, TAKE));
    const held = store.getItemProjection(BOOK);
    reject(bookIntent(A, PLACE, { targetContainerId: TABLE }), "CONTAINER_NOT_AT_LOCATION");
    const denied: Array<[Parameters<typeof box>[0], string]> = [
      [{ isOpen: false }, "CONTAINER_CLOSED"],
      [{ capacity: 0 }, "CONTAINER_FULL"],
      [{ acceptedTypes: ["food"] }, "INVALID_CONTAINER_TYPE"],
      [{ anchorObjectId: BOOK }, "CONTAINER_CYCLE_FORBIDDEN"],
    ];
    for (const [options, code] of denied) {
      box(options);
      reject(bookIntent(A, PLACE, { targetContainerId: BOX }), code);
    }
    commit(intent(A, "move:home-living-room", { targetLocationId: "home-living-room" }));
    commit(intent(A, "move:kitchen", { targetLocationId: "kitchen" }));
    reject(bookIntent(A, READ), "ACTION_FORBIDDEN_AT_LOCATION");
    expect(store.getItemProjection(BOOK)).toEqual(held);
  });
});

describe("S5-C reservation fencing, atomicity and replay", () => {
  it("expires at the exact TTL boundary across restart, fences old/foreign ids and consumes only the new claim", () => {
    prepare(A, B);
    const nowMs = Date.now();
    const ttl = 60_000;
    const first = commit(bookIntent(A, RESERVE, { activityId: "a1", reservationTtlMs: ttl, nowMs })).reservation!;
    expect(first).toMatchObject({ status: "active", expiresAt: nowMs + ttl, holderActivityId: "a1", personaId: A });
    restart();
    const end = first.expiresAt;
    reject(bookIntent(B, RESERVE, { activityId: "b1", nowMs: end - 1 }), "ITEM_ALREADY_RESERVED");
    reject(bookIntent(B, TAKE, { activityId: "b1", nowMs: end - 1 }), "ITEM_ALREADY_RESERVED");
    reject(intent(B, `release:${first.reservationId}`, { nowMs: end - 1 }), "RESERVATION_FENCE_MISMATCH");
    reject(bookIntent(A, TAKE, { activityId: "a1", reservationId: first.reservationId, nowMs: end }), "RESERVATION_EXPIRED");
    reject(intent(A, `release:${first.reservationId}`, { nowMs: end }), "RESERVATION_EXPIRED");
    const second = commit(bookIntent(B, RESERVE, { activityId: "b1", nowMs: end })).reservation!;
    expect(second.fenceToken).not.toBe(first.fenceToken);
    reject(bookIntent(A, TAKE, { activityId: "a1", reservationId: second.reservationId, nowMs: end }), "RESERVATION_FENCE_MISMATCH");
    commit(bookIntent(B, TAKE, { activityId: "b1", reservationId: second.reservationId, nowMs: end + 1 }));
    expect(store.listItemReservations(BOOK)).toMatchObject([
      { reservationId: second.reservationId, status: "consumed" }, { reservationId: first.reservationId, status: "expired" },
    ]);
  });

  it("releases once and refuses reuse of a released reservation", () => {
    prepare(A, B);
    const { reservationId } = commit(bookIntent(A, RESERVE, { activityId: "a1" })).reservation!;
    const release = intent(A, `release:${reservationId}`, { reservationId, activityId: "a1" });
    expect(commit(release).reservation?.status).toBe("released");
    expect(store.submitIntent(release)).toMatchObject({ accepted: true, replayed: true });
    reject(bookIntent(A, TAKE, { reservationId, activityId: "a1" }), "RESERVATION_FENCE_MISMATCH");
    commit(bookIntent(B, TAKE));
  });

  it("cannot reserve the study book from the living room", () => {
    prepare();
    reject(bookIntent(A, RESERVE, { activityId: "a1" }), "ITEM_NOT_AT_LOCATION");
    expect(store.listItemReservations(BOOK)).toEqual([]);
  });

  it("cannot reserve through a closed box even when the caller knows the book id", () => {
    prepare(A, B);
    box();
    commit(bookIntent(A, TAKE));
    commit(bookIntent(A, PLACE, { targetContainerId: BOX }));
    box({ isOpen: false });
    reject(intent(B, `observe:${BOX}`), "CONTAINER_CLOSED");
    reject(bookIntent(B, RESERVE, { activityId: "b1" }), "CONTAINER_CLOSED");
    expect(store.listItemReservations(BOOK)).toEqual([]);
  });

  it("rejects a stale source container revision even when the book itself has not moved", () => {
    prepare(A);
    const request = bookIntent(A, RESERVE, { activityId: "a1" });
    const desk = store.getContainer(DESK)!;
    const changed = store.upsertContainer({ ...desk, capacity: desk.capacity + 1 });
    expect(changed.revision).toBeGreaterThan(desk.revision);
    reject(request, "STALE_CONTAINER_REVISION");
    expect(store.listItemReservations(BOOK)).toEqual([]);
  });

  it("cannot spend another activity's reservation even with the same persona and reservation id", () => {
    prepare(A);
    const reservation = commit(bookIntent(A, RESERVE, { activityId: "a1" })).reservation!;
    reject(bookIntent(A, TAKE, { activityId: "a2", reservationId: reservation.reservationId }), "RESERVATION_FENCE_MISMATCH");
    expect(store.listItemReservations(BOOK)).toEqual([reservation]);
  });

  it("cannot release the same persona's reservation from a different activity", () => {
    prepare(A);
    const reservation = commit(bookIntent(A, RESERVE, { activityId: "a1" })).reservation!;
    const { reservationId } = reservation;
    reject(intent(A, `release:${reservationId}`, { activityId: "a2", reservationId }), "RESERVATION_FENCE_MISMATCH");
    expect(store.listItemReservations(BOOK)).toEqual([reservation]);
  });

  it("rolls back a late receipt fault, retries once, and replays across restart without any duplicate effects", () => {
    prepare(A);
    commit(intent(A, `observe:${DESK}`, { expectedContainerRevision: store.getContainer(DESK)!.revision }));
    const reservation = commit(bookIntent(A, RESERVE, { activityId: "a1" })).reservation!;
    const request = bookIntent(A, TAKE, { activityId: "a1", reservationId: reservation.reservationId });
    const hints: unknown[] = [];
    store.onInvalidate((hint) => hints.push(hint));
    db.exec(`CREATE TRIGGER fail_receipt BEFORE INSERT ON commit_receipts
      BEGIN SELECT RAISE(ABORT, 'fixture_receipt_failure'); END`);
    const before = rows();
    expect(() => store.submitIntent(request)).toThrow(/fixture_receipt_failure/);
    expect(rows()).toEqual(before);
    expect(hints).toEqual([]);
    db.exec("DROP TRIGGER fail_receipt");
    const receipt = commit(request);
    expect(hints).toHaveLength(1);
    expect(store.listItemReservations(BOOK)).toMatchObject([{ status: "consumed" }]);
    restart();
    const committed = rows();
    expect(store.submitIntent(request)).toMatchObject({
      replayed: true, accepted: true, receiptId: receipt.receiptId, factToken: receipt.factToken,
      event: { eventId: receipt.event!.eventId }, evidences: [{ evidenceId: receipt.evidences![0]!.evidenceId }],
    });
    for (const changed of [
      { targetItemId: "other" }, { targetObjectId: "other" }, { targetContainerId: "other" }, { targetSlotId: "other" },
      { reservationId: "other" }, { expectedItemRevision: 99 }, { expectedPlacementRevision: 99 }, { expectedContainerRevision: 99 },
    ]) {
      reject({ ...request, ...changed }, "IDEMPOTENCY_PAYLOAD_CONFLICT");
    }
    expect(rows()).toEqual(committed);
    expect(store.listItemLedger(BOOK).filter((entry) => entry.primitive === "take")).toHaveLength(1);
  });

  it("serializes two independent Node processes racing with the same item, placement and container versions", async () => {
    prepare(A, B);
    const inputs = [bookIntent(A, TAKE), bookIntent(B, TAKE)];
    const results = await race(inputs);
    const winners = results.filter((r) => r.accepted);
    const losers = results.filter((r) => !r.accepted);
    expect(winners).toHaveLength(1);
    expect(losers).toMatchObject([{ authorityDelta: 0, reasonCode: "STALE_ITEM_REVISION" }]);
    const winner = winners[0]!;
    expect(store.getItemProjection(BOOK)).toMatchObject({ holderPersonaId: winner.personaId, placementRevision: 2, revision: 2 });
    expect(rows().item_placements).toHaveLength(1);
    expect(store.listItemLedger(BOOK).filter((e) => e.primitive === "take")).toMatchObject([{
      actorId: winner.personaId, eventId: winner.event!.eventId,
    }]);
    expect(store.ensurePresence(losers[0]!.personaId).factToken).toBe(inputs.find((i) => i.personaId === losers[0]!.personaId)!.expectedFactToken);
    const winningInput = inputs.find((i) => i.personaId === winner.personaId)!;
    expect(store.submitIntent(winningInput)).toMatchObject({ replayed: true, receiptId: winner.receiptId });
  }, 15_000);
});

async function race(inputs: SubmitIntentInput[]): Promise<CommitReceipt[]> {
  const workers = inputs.map(() => fork(new URL("./s5-b-items-worker.mjs", import.meta.url), [store.dbPath], {
    execArgv: ["--experimental-transform-types"],
  }));
  const exits = workers.map((worker) => new Promise<void>((resolve) => worker.once("close", () => resolve())));
  const timer = setTimeout(() => workers.forEach((w) => w.kill()), 10_000);
  let ready = 0;
  try {
    return await Promise.all(workers.map((worker) => new Promise<CommitReceipt>((resolve, reject) => {
      let receipt: CommitReceipt | undefined;
      worker.once("error", reject);
      worker.on("message", (message) => {
        if (message === "ready") {
          // Neither process may submit before both have opened the same WAL database.
          if (++ready === workers.length) workers.forEach((w, i) => w.send(inputs[i]!));
        } else {
          receipt = message as CommitReceipt;
        }
      });
      worker.once("close", (code, signal) => {
        if (code === 0 && receipt) resolve(receipt);
        else reject(new Error(`item contender ${worker.pid} exited ${code ?? signal} without a clean receipt`));
      });
    })));
  } finally {
    clearTimeout(timer);
    for (const w of workers) if (w.exitCode === null && w.signalCode === null) w.kill();
    await Promise.all(exits);
  }
}
