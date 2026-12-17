import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaBetaWorldKernelStore,
  type AllowedTransition,
  type SubmitIntentInput,
  type InstallPlaceItemsInput,
} from "../src/kernel/world-kernel.js";

const A = "atori",
  B = "sora";
const home = "home-living-room";
const lamp = "item:household:atori:lamp",
  bed = "item:household:atori:bed";
const table = "slot:home-living-room:surface";
const apply = { personaId: A, dryRun: false };
const extra: InstallPlaceItemsInput = {
  ...apply,
  slots: [
    {
      containerId: "slot:park",
      placeId: "lighthouse-square",
      label: "公园长椅",
      capacity: 1,
      accessPolicy: "public",
      acceptedTypes: ["lamp"],
    },
  ],
  items: [
    {
      itemId: "item:torch",
      name: "手电筒",
      containerId: "slot:park",
      category: "lamp",
      portable: true,
      powered: false,
      shared: true,
    },
  ],
};
let store: EmaBetaWorldKernelStore;
let db: DatabaseSync;
let dir: string;
function open() {
  store = new EmaBetaWorldKernelStore(path.join(dir, "world.sqlite"));
  db = new DatabaseSync(store.dbPath);
}
function close() {
  db.close();
  store.close();
}
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-household-"));
  open();
});
afterEach(() => {
  vi.useRealTimers();
  close();
  fs.rmSync(dir, { recursive: true, force: true });
});
function enable() {
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
}
function rows() {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all();
  return Object.fromEntries(
    tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
}
function choices(personaId = A) {
  return store.computeDecisionOpportunity(personaId).allowedTransitions;
}
// Only select an issued option. No actor-authored version, location, state or outcome.
function request(actionId: string, personaId = A, containerId?: string): SubmitIntentInput {
  const opp = store.computeDecisionOpportunity(personaId);
  const t = opp.allowedTransitions.find(
    (choice) =>
      choice.actionId === actionId &&
      (containerId === undefined || choice.targetContainerId === containerId),
  );
  if (!t)
    throw new Error(`not offered: ${actionId} @ ${containerId ?? opp.currentLocation.placeId}`);
  return {
    ...intent(t, personaId, opp.factToken, opp.runtimeGeneration),
    opportunityId: opp.opportunityId,
  };
}
function intent(
  t: AllowedTransition,
  personaId: string,
  expectedFactToken: string,
  expectedGeneration: number,
): SubmitIntentInput {
  return {
    personaId,
    actionId: t.actionId,
    targetLocationId: t.targetLocationId,
    targetItemId: t.targetItemId,
    targetContainerId: t.targetContainerId,
    expectedItemRevision: t.itemRevision,
    expectedPlacementRevision: t.placementRevision,
    expectedContainerRevision: t.containerRevision,
    expectedFactToken,
    expectedGeneration,
    idempotencyKey: randomUUID(),
  };
}
function commit(input: SubmitIntentInput) {
  const receipt = store.submitIntent(input);
  expect(receipt, input.actionId).toMatchObject({
    accepted: true,
    replayed: false,
    authorityDelta: 1,
  });
  return receipt;
}
function deny(input: SubmitIntentInput, reasonCode?: string) {
  const before = store.ensurePresence(input.personaId);
  const receipt = store.submitIntent(input);
  expect(receipt, input.actionId).toMatchObject({
    accepted: false,
    authorityDelta: 0,
    ...(reasonCode ? { reasonCode } : {}),
  });
  expect(store.ensurePresence(input.personaId)).toEqual(before);
}

describe("explicit trusted installation", () => {
  it("previews without writing or creating an actor; requires both switches, replays with zero writes", () => {
    const before = rows();
    const preview = store.installHousehold({ personaId: A });
    expect(preview).toMatchObject({ status: "preview", dryRun: true, applied: false });
    expect(preview.newItemIds).toContain(lamp);
    expect(store.getItemProjection(lamp)).toBeNull();
    expect(() => store.installHousehold(apply)).toThrow("s5_item_writes");
    expect(rows()).toEqual(before);
    store.setKillSwitch("s5_item_writes", false);
    expect(() => store.installHousehold(apply)).toThrow("s5_reality_projection");
    store.setKillSwitch("s5_reality_projection", false);
    const installed = store.installHousehold(apply);
    expect(installed).toMatchObject({
      status: "installed",
      applied: true,
      newItemIds: preview.newItemIds,
    });
    const baseline = rows();
    for (const name of [
      "actor_presence",
      "world_objects",
      "world_places",
      "life_activities",
      "commit_receipts",
    ])
      expect(baseline[name]).toEqual(before[name]);
    expect(store.installHousehold(apply)).toMatchObject({
      status: "unchanged",
      newItemIds: [],
      newContainerIds: [],
      applied: false,
    });
    expect(rows()).toEqual(baseline);
    expect(store.listItemLedger(lamp)).toMatchObject([
      { primitive: "install", quantityDelta: 1, preRevision: 0, postRevision: 1 },
    ]);
    expect(store.getItemProjection("item:short-story-book")).toBeNull();
  });
  it("uses an assigned residence and isolates two households and their installation scopes", () => {
    enable();
    const a = store.assignTownResidence({ personaId: A });
    const b = store.assignTownResidence({ personaId: B });
    expect(a.placeId).not.toBe(b.placeId);
    store.installHousehold(apply);
    store.installHousehold({ ...apply, personaId: B });
    expect(store.getItemProjection(lamp)?.placeId).toBe(a.placeId);
    expect(store.getSnapshot(A).placeItems?.some((it) => it.itemId.endsWith(":cup"))).toBe(true);
    expect(store.getSnapshot(B).placeItems?.some((it) => it.itemId === lamp)).toBe(false);
    expect(choices(B).every((t) => t.targetItemId !== lamp)).toBe(true);
    expect(() =>
      store.installPlaceItems({
        ...apply,
        personaId: B,
        slots: [{ containerId: "slot:illegal", placeId: a.placeId, label: "越界", capacity: 1 }],
      }),
    ).toThrow();
    expect(() =>
      store.installPlaceItems({
        ...apply,
        personaId: B,
        items: [{ ...extra.items![0], containerId: store.getItemProjection(lamp)!.containerId! }],
      }),
    ).toThrow();
    expect(store.getContainer("slot:illegal")).toBeNull();
    expect(store.getItemProjection("item:torch")).toBeNull();
  });
  it("validates a batch before writing, never overwrites conflicts, rolls back late faults", () => {
    enable();
    const before = rows();
    const torch = extra.items![0];
    for (const dryRun of [true, false]) {
      expect(() =>
        store.installPlaceItems({
          ...extra,
          dryRun,
          items: [torch, { ...torch, itemId: "second" }],
        }),
      ).toThrow("CONTAINER_FULL");
      expect(() =>
        store.installPlaceItems({ ...extra, dryRun, items: [{ ...torch, category: "cup" }] }),
      ).toThrow("INVALID_CONTAINER_TYPE");
      expect(() =>
        store.installPlaceItems({
          ...extra,
          dryRun,
          items: [{ ...torch, functions: ["consume" as never] }],
        }),
      ).toThrow("INVALID_ITEM");
      expect(() =>
        store.installPlaceItems({
          ...extra,
          dryRun,
          slots: [{ ...extra.slots![0], placeId: "private-storage" }],
        }),
      ).toThrow();
    }
    db.exec(
      `CREATE TRIGGER reject_install BEFORE INSERT ON item_ledger WHEN NEW.primitive='install' BEGIN SELECT RAISE(ABORT,'fixture_error'); END;`,
    );
    expect(() => store.installPlaceItems(extra)).toThrow("fixture_error");
    expect(rows()).toEqual(before);
    db.exec("DROP TRIGGER reject_install");
    store.installPlaceItems(extra);
    const installed = rows();
    expect(() =>
      store.installPlaceItems({ ...extra, items: [{ ...torch, name: "替代品" }] }),
    ).toThrow("ITEM_CONFLICT");
    expect(() =>
      store.installPlaceItems({ ...extra, slots: [{ ...extra.slots![0], capacity: 10 }] }),
    ).toThrow("SLOT_CONFLICT");
    expect(rows()).toEqual(installed);
  });
});

describe("world-authored, versioned item options", () => {
  beforeEach(() => {
    enable();
    store.installHousehold(apply);
  });
  it("executes the complete household journey through decisions, receipts, SQLite, restart and explicit off", () => {
    expect(choices().some((t) => t.actionId === `use:turn_off:${lamp}`)).toBe(false);
    const on = request(`use:turn_on:${lamp}`);
    const rc = commit(on);
    expect(rc.item).toMatchObject({
      meta: { powered: true },
      stateText: "已开启",
      revision: 2,
      placementRevision: 1,
    });
    expect(rc.evidences).toMatchObject([
      { eventId: rc.event!.eventId, itemId: lamp, primitive: "use:turn_on", outcome: "committed" },
    ]);
    expect(store.submitIntent(on)).toMatchObject({
      accepted: true,
      replayed: true,
      receiptId: rc.receiptId,
    });
    const off = request(`use:turn_off:${lamp}`);
    deny({ ...off, actionId: on.actionId });
    expect(store.buildContextManifestXml(A)).toContain("已开启");
    commit(request(`take:${lamp}`));
    expect(store.getSnapshot(A).heldItems).toMatchObject([
      {
        itemId: lamp,
        meta: { powered: true },
        placeId: null,
        holderPersonaId: A,
        containerId: null,
      },
    ]);
    commit(request("move:kitchen"));
    const placed = commit(request(`place:${lamp}`, A, "slot:kitchen:surface"));
    expect(placed.item).toMatchObject({
      placeId: "kitchen",
      holderPersonaId: null,
      placementRevision: 3,
      meta: { powered: true },
    });
    expect(store.getSnapshot(A).heldItems).toEqual([]);
    close();
    open();
    expect(store.installHousehold(apply).status).toBe("unchanged");
    expect(store.getItemProjection(lamp)).toEqual(placed.item);
    expect(store.getSnapshot(A).placeItems?.find((i) => i.itemId === lamp)?.meta.powered).toBe(
      true,
    );
    expect(store.submitIntent(on)).toMatchObject({ replayed: true, receiptId: rc.receiptId });
    expect(commit(request(`use:turn_off:${lamp}`)).item).toMatchObject({
      stateText: "已关闭",
      meta: { powered: false },
      revision: 5,
    });
    expect(
      store
        .listItemLedger(lamp)
        .reverse()
        .map((e) => e.primitive),
    ).toEqual(["install", "use:turn_on", "take", "place", "use:turn_off"]);
    expect(db.prepare("SELECT * FROM item_placements WHERE item_id=?").all(lamp)).toMatchObject([
      { holder_persona_id: null, place_id: "kitchen", slot_id: "slot:kitchen:surface" },
    ]);
  });
  it("does not offer or accept fabricated actions, fixed takes, mismatched targets or stale versions", () => {
    expect(choices().some((t) => t.actionId === `take:${bed}`)).toBe(false);
    const lie = request(`use:lie_down:${bed}`);
    deny({ ...lie, actionId: `take:${bed}` });
    const on = request(`use:turn_on:${lamp}`);
    for (const change of [
      { targetItemId: bed },
      { targetLocationId: "kitchen" },
      { targetObjectId: "other" },
      { targetContainerId: table },
      { targetSlotId: table },
      { actionId: `use:toggle:${lamp}` },
      { actionId: `use:eat:${lamp}` },
      { actionId: `use:read:${lamp}` },
      { quantity: 2 },
      { expectedFactToken: "old" },
      { expectedGeneration: 0 },
      { expectedItemRevision: 0 },
      { expectedPlacementRevision: 0 },
      { expectedContainerRevision: 0 },
      { expectedPlacementRevision: undefined },
      { expectedContainerRevision: undefined },
      { targetItemId: undefined },
    ])
      deny({ ...on, ...change });
    expect(store.getItemProjection(lamp)?.meta.powered).toBe(false);
    expect(store.listItemLedger(lamp)).toHaveLength(1);
    store.setKillSwitch("s5_reality_projection", true);
    expect(choices().some((t) => t.targetItemId === lamp)).toBe(false);
    deny(on);
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", true);
    expect(choices().some((t) => t.kind === "use")).toBe(false);
    deny(on);
    store.setKillSwitch("s5_item_writes", false);
    expect(commit(lie).event?.kind).toBe("item_used");
    expect(store.ensurePresence(A).posture).toBe("resting");
  });
  it("cannot reserve an unoffered household item or use legacy observation after projection is disabled", () => {
    const take = request(`take:${lamp}`);
    const slot = request(`observe:${take.targetContainerId}`);
    const reserve = { ...take, actionId: `reserve:${lamp}`, activityId: "unlisted" };
    deny(reserve);
    commit(take);
    commit(request(`place:${lamp}`, A, table));
    const nextSlot = request(`observe:${table}`);
    const nextTake = request(`take:${lamp}`);
    store.setKillSwitch("s5_reality_projection", true);
    for (const input of [
      nextSlot,
      { ...slot, expectedFactToken: nextTake.expectedFactToken },
      { ...nextTake, actionId: reserve.actionId, activityId: "unlisted" },
      {
        personaId: A,
        actionId: `observe:${home}`,
        idempotencyKey: randomUUID(),
        expectedFactToken: nextTake.expectedFactToken,
      },
    ]) {
      deny(input, "KILL_SWITCH_ACTIVE:s5_reality_projection");
    }
    expect(store.listItemReservations(lamp)).toEqual([]);
    expect(store.listItemObservations(A)).toEqual([]);
  });

  it("records interactions but never turns water, cleaning or preparation into consumption or satiation", () => {
    commit(request("move:kitchen"));
    for (const use of ["draw_water", "lift_cup", "prepare", "wash_hands", "wipe"]) {
      const option = choices().find((t) => t.actionId.startsWith(`use:${use}:`))!;
      const req = {
        ...request(option.actionId),
        forgedOutcome: { quantity: 0, satiety: 100 },
        note: "喝完了，已经饱了",
      };
      const rc = commit(req);
      expect(rc.item).toMatchObject({
        quantity: 1,
        lifecycle: "active",
        meta: {},
        stateText: "",
        placementRevision: 1,
      });
      expect(rc.forgedAttemptIgnored).toBe(true);
      expect(rc.event?.summary).not.toMatch(/饱|喝完|消耗/);
      expect(rc.evidences).toMatchObject([
        { primitive: `use:${use}`, itemId: option.targetItemId },
      ]);
      expect(store.listItemLedger(option.targetItemId)[0]).toMatchObject({
        quantityDelta: 0,
        eventId: rc.event?.eventId,
      });
    }
  });
  it("extends an arbitrary place and rejects a stale concurrent choice from a second actor", () => {
    store.installPlaceItems(extra);
    for (const actor of [A, B]) commit(request("move:lighthouse-square", actor));
    const stale = request("take:item:torch", B);
    const other = new EmaBetaWorldKernelStore(store.dbPath);
    try {
      const on = request("use:turn_on:item:torch");
      expect(other.submitIntent(on).accepted).toBe(true);
      deny(stale, "STALE_ITEM_REVISION");
      const take = request("take:item:torch", A);
      commit(request("take:item:torch", B));
      expect(other.submitIntent(take).accepted).toBe(false);
      expect(store.getSnapshot(A).placeItems?.some((it) => it.itemId === "item:torch")).toBe(false);
      expect(store.getSnapshot(B).heldItems).toMatchObject([
        { itemId: "item:torch", meta: { powered: true } },
      ]);
      commit(request("place:item:torch", B, "slot:park"));
      expect(store.getItemProjection("item:torch")?.containerId).toBe("slot:park");
    } finally {
      other.close();
    }
  });
  it("keeps an item held when a slot is closed, full, incompatible, remote or permission-revoked", () => {
    commit(request(`take:${lamp}`));
    const slot = {
      containerId: "slot:small",
      containerKind: "place_surface" as const,
      placeId: home,
      label: "架子",
      capacity: 1,
    };
    store.upsertContainer(slot);
    const put = request(`place:${lamp}`, A, slot.containerId);
    for (const invalid of [
      { capacity: 0 },
      { acceptedTypes: ["cup"] },
      { isOpen: false },
      { accessPolicy: "owner_only" as const, ownerPersonaId: B },
      { placeId: "kitchen" },
    ]) {
      const changed = store.upsertContainer({ ...slot, ...invalid });
      expect(
        choices().some((t) => t.kind === "place" && t.targetContainerId === slot.containerId),
      ).toBe(false);
      deny({ ...put, expectedContainerRevision: changed.revision });
      expect(store.getItemProjection(lamp)?.holderPersonaId).toBe(A);
    }
    store.upsertContainer(slot);
    deny(put, "STALE_CONTAINER_REVISION");
    commit(request(`place:${lamp}`, A, slot.containerId));
    commit(request("take:item:household:atori:blanket"));
    expect(
      choices().some((t) => t.kind === "place" && t.targetContainerId === slot.containerId),
    ).toBe(false);
  });
  it("requires a current container observation to reach hidden instances and rolls back failed receipts", () => {
    const box = "slot:closed-world";
    store.installPlaceItems({
      ...apply,
      slots: [
        {
          containerId: box,
          placeId: home,
          label: "抽屉",
          capacity: 1,
          containerKind: "container_object",
        },
      ],
      items: [{ ...extra.items![0], containerId: box }],
    });
    expect(choices().some((t) => t.targetItemId === "item:torch")).toBe(false);
    commit(request(`observe:${box}`));
    const on = request("use:turn_on:item:torch");
    const before = rows();
    db.exec(
      "CREATE TRIGGER reject_receipt BEFORE INSERT ON commit_receipts BEGIN SELECT RAISE(ABORT, 'fixture_error'); END;",
    );
    expect(() => store.submitIntent(on)).toThrow("fixture_error");
    expect(rows()).toEqual(before);
    db.exec("DROP TRIGGER reject_receipt");
    commit(on);
    expect(store.getItemObservation(A, box).status).toBe("stale");
    expect(choices().some((t) => t.targetItemId === "item:torch")).toBe(false);
    commit(request(`observe:${box}`));
    expect(
      store.getSnapshot(A).placeItems?.find((it) => it.itemId === "item:torch")?.meta.powered,
    ).toBe(true);
  });
  it("shares the existing book migration, read reducer and placement ledger without reseeding", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T12:00:00+08:00"));
    expect(store.migrateLegacyShortStoryBook({ dryRun: false }).status).toBe("migrated");
    const book = "item:short-story-book";
    commit(request("move:study-desk"));
    commit(request(`use:read:${book}`));
    commit(request(`take:${book}`));
    commit(request(`move:${home}`));
    commit(request(`place:${book}`, A, table));
    close();
    open();
    expect(store.migrateLegacyShortStoryBook({ dryRun: false }).status).toBe("already_migrated");
    expect(store.installHousehold(apply).status).toBe("unchanged");
    expect(store.getItemProjection(book)).toMatchObject({
      containerId: table,
      meta: { readCount: 1 },
    });
    expect(
      store
        .listItemLedger(book)
        .reverse()
        .map((e) => e.primitive),
    ).toEqual(["migrate", "use:read", "take", "place"]);
  });
});

describe("household authority and projection boundaries", () => {
  beforeEach(() => {
    enable();
    store.installHousehold(apply);
  });

  it("hides item history, observations and replay while projection is disabled without deleting any evidence", () => {
    const on = request(`use:turn_on:${lamp}`);
    const used = commit(on);
    const observe = request(`observe:${lamp}`);
    const observed = commit(observe);
    const move = request("move:kitchen");
    const moved = commit(move);
    const before = store.getSnapshot(A);
    expect(before.recentEvents.map((e) => e.eventId)).toContain(used.event!.eventId);
    expect(before.episodes.map((e) => e.episodeId)).toContain(observed.episode!.episodeId);
    expect(store.buildContextManifestXml(A)).toContain(used.event!.summary);
    store.setKillSwitch("s5_reality_projection", true);
    const history = rows();
    close();
    open();
    const snap = store.getSnapshot(A);
    expect(snap.recentActivities.map((x) => x.activityId)).toEqual([moved.activity!.activityId]);
    expect(snap.recentEvents.map((x) => x.eventId)).toEqual([moved.event!.eventId]);
    expect(snap.episodes.map((x) => x.episodeId)).toEqual([moved.episode!.episodeId]);
    expect(store.listTodayCommittedEvents(A).map((x) => x.eventId)).toEqual([moved.event!.eventId]);
    const xml = store.buildContextManifestXml(A);
    expect(xml).not.toContain(used.event!.summary);
    expect(xml).not.toContain(observed.event!.summary);
    expect(xml).toContain(moved.event!.summary);
    for (const req of [on, observe]) {
      const rejected = store.submitIntent(req);
      expect(rejected).toMatchObject({
        accepted: false,
        replayed: false,
        authorityDelta: 0,
        reasonCode: "KILL_SWITCH_ACTIVE:s5_reality_projection",
      });
      expect(rejected.item).toBeUndefined();
      expect(rejected.observation).toBeUndefined();
      expect(rejected.event).toBeUndefined();
    }
    expect(store.submitIntent(move)).toMatchObject({ accepted: true, replayed: true });
    const after = rows();
    for (const table of [
      "life_activities",
      "committed_events",
      "shared_episodes",
      "commit_receipts",
      "item_ledger",
      "effect_evidence",
    ])
      expect(after[table]).toEqual(history[table]);
    store.setKillSwitch("s5_reality_projection", false);
    expect(store.getSnapshot(A).recentEvents).toEqual(before.recentEvents);
    expect(store.submitIntent(on)).toMatchObject({
      accepted: true,
      replayed: true,
      receiptId: used.receiptId,
      item: { meta: { powered: true } },
    });
  });

  it("claims a default residence once across actors, connections and restart, not once per persona", () => {
    commit(request(`take:${lamp}`));
    close();
    open();
    const second = new EmaBetaWorldKernelStore(store.dbPath);
    try {
      const baseline = rows();
      for (const dryRun of [true, false])
        expect(() => second.installHousehold({ personaId: B, dryRun })).toThrow(
          "HOUSEHOLD_RESIDENCE_CONFLICT",
        );
      expect(rows()).toEqual(baseline);
      expect(baseline.world_items).toHaveLength(9);
      expect(second.installHousehold(apply).status).toBe("unchanged");
      const residence = second.assignTownResidence({ personaId: B });
      const result = second.installHousehold({ ...apply, personaId: B });
      expect(result.newItemIds).toHaveLength(9);
      expect(
        result.newItemIds.every((id) => store.getItemProjection(id)?.placeId === residence.placeId),
      ).toBe(true);
      expect(store.getItemProjection(lamp)?.holderPersonaId).toBe(A);
    } finally {
      second.close();
    }
  });

  it("binds actor, generation, fact and the live versioned option set, including on replay", () => {
    const on = request(`use:turn_on:${lamp}`);
    expect(store.computeDecisionOpportunity(A).opportunityId).toBe(on.opportunityId);
    const foreign = store.computeDecisionOpportunity(B).opportunityId;
    const before = rows();
    for (const change of [
      { expectedGeneration: undefined },
      { opportunityId: undefined },
      { opportunityId: "made-up" },
      { opportunityId: foreign },
    ])
      deny({ ...on, ...change });
    expect(rows()).toEqual(before);
    // Same actor fact and lamp versions, changed menu: an old opportunity cannot authorize it.
    store.installPlaceItems({
      ...apply,
      slots: [{ containerId: "slot:another", placeId: home, label: "新柜面", capacity: 1 }],
    });
    const live = request(on.actionId);
    expect(live.opportunityId).not.toBe(on.opportunityId);
    expect(live.expectedFactToken).toBe(on.expectedFactToken);
    expect(live.expectedContainerRevision).toBe(on.expectedContainerRevision);
    deny(on);
    const receipt = commit(live);
    deny({ ...live, opportunityId: foreign });
    deny({ ...live, expectedGeneration: undefined });
    expect(store.submitIntent(live)).toMatchObject({
      accepted: true,
      replayed: true,
      receiptId: receipt.receiptId,
    });
    const take = request(`take:${lamp}`);
    deny({ ...take, expectedGeneration: undefined });
    commit(take);
    const put = request(`place:${lamp}`, A, table);
    deny({ ...put, opportunityId: take.opportunityId });
    deny({ ...put, expectedGeneration: undefined });
    commit(put);
  });

  it("rejects unknown actors before creating presence, knowledge, receipts or reserved-scope state", () => {
    const before = rows();
    expect(before.actor_presence).toEqual([]);
    for (const idempotencyKey of ["invalid", "journey:invalid"]) {
      const receipt = store.submitIntent({
        personaId: A,
        actionId: `use:turn_on:${lamp}`,
        targetItemId: lamp,
        expectedFactToken: "unissued",
        expectedGeneration: 1,
        opportunityId: "bogus",
        idempotencyKey,
      });
      expect(receipt).toMatchObject({
        accepted: false,
        authorityDelta: 0,
        reasonCode: "ACTOR_NOT_INITIALIZED",
      });
    }
    expect(rows()).toEqual(before);
  });
});
