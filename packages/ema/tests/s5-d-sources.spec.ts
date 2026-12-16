import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmaBetaWorldKernelStore } from "../src/kernel/world-kernel.js";
import type { S5CapabilityConfig, S5EvolutionRequest } from "../src/kernel/s5-sources.js";

const A = "atori";
const B = "sora";
const VIEW = { personaId: A, actionId: "inspect_source", definitionRef: "def:fish", placeId: "bookshop" } as const;
const UNKNOWN = { reasonCode: "UNKNOWN_SOURCE", canInspect: false };
const SLOT = "slot:coast-exp-1";
const TARGET = "s5-coast-exp-1";
let dir: string;
let kernel: EmaBetaWorldKernelStore;
let db: DatabaseSync;

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-08-21T15:00:00Z"));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-d-"));
  kernel = new EmaBetaWorldKernelStore(path.join(dir, "world-kernel.sqlite"));
  db = new DatabaseSync(kernel.dbPath);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
  kernel.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function restart() {
  const file = kernel.dbPath;
  kernel.close();
  kernel = new EmaBetaWorldKernelStore(file);
}

// Inspect the committed database from a separate connection, including unrelated business tables.
function rows(except: string[] = []) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  return Object.fromEntries(tables.filter(t => !except.includes(String(t.name)))
    .map(t => [t.name, db.prepare(`SELECT * FROM "${t.name}"`).all()]));
}

function register(fields: Partial<S5CapabilityConfig> = {}) {
  return kernel.sources.registerTrustedCapability({
    capabilityId: "fixture", placeId: VIEW.placeId, actionId: VIEW.actionId, definitionRef: VIEW.definitionRef,
    sourceRef: "fixture:private-config-ref", stockPolicy: "unknown", serviceStatus: "open", expectedRevision: 0,
    ...fields,
  });
}

function place(placeId: string, connections: string[], ownerPersonaId?: string) {
  kernel.upsertPlace({ placeId, name: "鲜鱼市场", description: "渔港码头，有鱼，买到了！", connections,
    scope: ownerPersonaId ? "residence" : "town_public", ownerPersonaId });
}

describe("S5-AS-009: permission-scoped, read-only source inspection", () => {
  it("does not seed business data or derive even a tentative source from signs, text, or a missing actor", () => {
    restart();
    expect(rows()).toMatchObject({ world_capabilities: [], world_evolution_proposals: [], actor_presence: [] });
    kernel.ensurePresence(A);
    place("market", ["home-living-room"]);
    place("pier", ["market"]);
    kernel.upsertObject({ objectId: "obj:stall", placeId: "market", name: "鲜鱼市场", description: "开放购买", stateText: "库存99" });
    register();
    const before = rows();
    for (const placeId of ["market", "pier", "missing"]) {
      expect(kernel.sources.querySource({ ...VIEW, placeId })).toEqual(UNKNOWN);
    }
    expect(kernel.sources.querySource({ ...VIEW, personaId: "unseeded" })).toEqual(UNKNOWN);
    expect(kernel.sources.querySource({ ...VIEW, definitionRef: undefined })).toEqual(UNKNOWN);
    expect(kernel.sources.querySource({ ...VIEW, definitionRef: "def:bread" })).toEqual(UNKNOWN);
    expect(kernel.sources.querySource({ ...VIEW, actionId: "buy" as never })).toEqual(UNKNOWN);
    expect(kernel.sources.querySource({ ...VIEW, worldId: "elsewhere" })).toEqual(UNKNOWN);
    expect(rows()).toEqual(before);
  });

  it("reads only committed configuration without competing for the WAL writer", () => {
    kernel.ensurePresence(A);
    register();
    db.exec("BEGIN IMMEDIATE; UPDATE world_capabilities SET service_status='closed'");
    try {
      expect(kernel.sources.querySource(VIEW)).toEqual({ reasonCode: "UNINSPECTED_STOCK", canInspect: true, revision: 1 });
    } finally {
      db.exec("ROLLBACK");
    }
  });

  it("requires a unique, versioned, exact facility binding and never trusts moved or migrated objects", () => {
    kernel.ensurePresence(A);
    const objectId = "obj:stall";
    expect(() => register({ objectId })).toThrow("INVALID_CAPABILITY_TARGET");
    expect(() => register({ worldId: "elsewhere" })).toThrow("INVALID_CAPABILITY");
    expect(() => register({ actionId: "buy" as never })).toThrow("INVALID_CAPABILITY");
    expect(() => register({ opensAtMs: 1, closesAtMs: 1 })).toThrow("INVALID_CAPABILITY");
    kernel.upsertObject({ objectId, placeId: VIEW.placeId, name: "告示", description: "" });
    expect(register({ objectId })).toBe(1);
    expect(() => register({ objectId, capabilityId: "alias" })).toThrow("CAPABILITY_REVISION_CONFLICT");
    expect(() => register({ expectedRevision: 1 })).toThrow("CAPABILITY_REVISION_CONFLICT");
    expect(() => register({ objectId, expectedRevision: 2 })).toThrow("CAPABILITY_REVISION_CONFLICT");
    expect(kernel.sources.querySource(VIEW)).toEqual(UNKNOWN);
    const view = { ...VIEW, objectId };
    expect(kernel.sources.querySource(view)).toEqual({ reasonCode: "UNINSPECTED_STOCK", canInspect: true, revision: 1 });
    db.prepare("UPDATE world_objects SET projection_only=1 WHERE object_id=?").run(objectId);
    expect(kernel.sources.querySource(view)).toEqual(UNKNOWN);
    db.prepare("UPDATE world_objects SET projection_only=0, migrated_item_id='item:moved' WHERE object_id=?").run(objectId);
    expect(kernel.sources.querySource(view)).toEqual(UNKNOWN);
    db.prepare("UPDATE world_objects SET migrated_item_id=NULL, place_id='balcony' WHERE object_id=?").run(objectId);
    expect(kernel.sources.querySource(view)).toEqual(UNKNOWN);
  });

  it("masks hidden and revoked permissions, never using a private residence as a shortcut", () => {
    kernel.ensurePresence(A);
    kernel.ensurePresence(B);
    place("hidden", ["home-living-room"], B);
    place("island", ["hidden"]);
    register({ placeId: "hidden", allowedPersonaId: B, stockPolicy: "sold_out" });
    register({ placeId: "island", capabilityId: "island", serviceStatus: "closed" });
    register({ placeId: "bookshop", capabilityId: "public", allowedPersonaId: B });
    expect(kernel.sources.querySource({ ...VIEW, placeId: "hidden" })).toEqual(UNKNOWN);
    expect(kernel.sources.querySource(VIEW)).toEqual(UNKNOWN);
    expect(kernel.sources.querySource({ ...VIEW, placeId: "private-storage" })).toEqual({
      reasonCode: "FORBIDDEN_PRIVATE_PLACE", canInspect: false,
    });
    expect(() => register({ placeId: "private-storage" })).toThrow("INVALID_CAPABILITY_TARGET");
    const view = { ...VIEW, placeId: "island" };
    expect(kernel.sources.querySource(view)).toEqual({ reasonCode: "UNREACHABLE_LOCATION", canInspect: false });
    expect(kernel.sources.querySource({ ...view, personaId: B })).toEqual({ reasonCode: "CAPABILITY_CLOSED_OR_DISABLED", canInspect: false });
    expect(kernel.sources.querySource({ ...VIEW, personaId: B, placeId: "hidden" }).canInspect).toBe(true);
    db.exec("UPDATE world_places SET is_private=1 WHERE place_id='hidden'");
    expect(kernel.sources.querySource({ ...VIEW, personaId: B, placeId: "hidden" })).toEqual(UNKNOWN);
    kernel.setActorEnabled(B, false);
    expect(kernel.sources.querySource({ ...VIEW, personaId: B })).toEqual(UNKNOWN);
  });

  it("rechecks opening window, revision and physical observation; no purchase, movement, knowledge or stock writes", () => {
    kernel.ensurePresence(A);
    const closed = { reasonCode: "CAPABILITY_CLOSED_OR_DISABLED", canInspect: false };
    register({ stockPolicy: "sold_out", serviceStatus: "disabled" });
    expect(kernel.sources.querySource(VIEW)).toEqual(closed);
    register({ stockPolicy: "sold_out", expectedRevision: 1, opensAtMs: Date.now() + 1, closesAtMs: Date.now() + 2 });
    expect(kernel.sources.querySource(VIEW)).toEqual(closed);
    vi.mocked(Date.now).mockReturnValue(Date.now() + 1);
    expect(kernel.sources.querySource(VIEW)).toEqual({ reasonCode: "UNINSPECTED_STOCK", canInspect: true, revision: 2 });
    vi.mocked(Date.now).mockReturnValue(Date.now() + 1);
    expect(kernel.sources.querySource(VIEW)).toEqual(closed);
    db.prepare("UPDATE actor_presence SET current_location_id=? WHERE persona_id=?").run(VIEW.placeId, A);
    register({ stockPolicy: "finite", expectedRevision: 2 });
    expect(kernel.sources.querySource(VIEW)).toEqual({ reasonCode: "UNINSPECTED_STOCK", canInspect: true, revision: 3 });
    register({ stockPolicy: "sold_out", expectedRevision: 3 });
    const before = rows();
    expect(kernel.sources.querySource(VIEW)).toEqual({
      reasonCode: "OBSERVED_SOLD_OUT", canInspect: false, revision: 4, observedAtMs: Date.now(),
    });
    expect(rows()).toEqual(before);
    register({ expectedRevision: 4, allowedPersonaId: B });
    expect(kernel.sources.querySource(VIEW)).toEqual(UNKNOWN);
  });
});

const key = { personaId: A, proposalId: "proposal:coast" };
const approve = { ...key, decision: "approve", expectedRevision: 1 } as const;
const apply = { ...key, expectedRevision: 2 };
function request(overrides: Partial<S5EvolutionRequest> = {}): S5EvolutionRequest {
  return { ...key, slotId: SLOT, regionId: "coast", anchorPlaceId: "lighthouse-square",
    demand: "想吃鱼", reason: "去海边看看", expectedFactToken: kernel.ensurePresence(overrides.personaId ?? A).factToken, ...overrides };
}

function draft() {
  kernel.setKillSwitch("s5_world_evolution", false);
  expect(kernel.sources.proposeEvolution(request())).toMatchObject({
    accepted: true, replayed: false, proposal: { status: "draft", revision: 1, cost: 1, day: "2026-08-21" },
  });
}

function approved() {
  draft();
  expect(kernel.sources.reviewEvolution(approve)).toMatchObject({
    accepted: true, replayed: false, proposal: { status: "approved", revision: 2 },
  });
}

function denied(reasonCode: string) {
  return { accepted: false, reasonCode };
}

describe("S5-AS-010: bounded evolution, separate from wishes and procurement", () => {
  it("fails closed by default and rechecks both switches at every transition", () => {
    const req = request();
    const off = denied("KILL_SWITCH_ACTIVE:s5_world_evolution");
    const legacyOff = denied("KILL_SWITCH_ACTIVE:world_evolution");
    expect(kernel.sources.proposeEvolution(req)).toEqual(off);
    expect(rows().world_evolution_proposals).toEqual([]);
    draft();
    kernel.setKillSwitch("world_evolution", true);
    expect(kernel.sources.reviewEvolution(approve)).toEqual(legacyOff);
    kernel.setKillSwitch("world_evolution", false);
    expect(kernel.sources.reviewEvolution(approve).accepted).toBe(true);
    kernel.setKillSwitch("s5_world_evolution", true);
    expect(kernel.sources.commitEvolution(apply)).toEqual(off);
    kernel.setKillSwitch("s5_world_evolution", false);
    kernel.setKillSwitch("world_evolution", true);
    expect(kernel.sources.commitEvolution(apply)).toEqual(legacyOff);
    db.exec("DELETE FROM kill_switches WHERE switch_key='s5_world_evolution'");
    expect(kernel.sources.commitEvolution(apply)).toEqual(off);
    expect(kernel.getPlace(TARGET)).toBeNull();
  });

  it("does not materialize drafts, rejected proposals, duplicate keys or stale/foreign decisions", () => {
    kernel.ensurePresence(B);
    const input = request();
    kernel.setKillSwitch("s5_world_evolution", false);
    const before = rows(["world_evolution_proposals"]);
    const forged = { ...input, name: "自建鱼摊" };
    expect(kernel.sources.proposeEvolution(forged)).toEqual(denied("INVALID_PROPOSAL"));
    expect(kernel.sources.proposeEvolution(input).accepted).toBe(true);
    expect(kernel.sources.proposeEvolution(input)).toMatchObject({ accepted: true, replayed: true });
    expect(kernel.sources.proposeEvolution({ ...input, reason: "变更" })).toEqual(denied("IDEMPOTENCY_PAYLOAD_CONFLICT"));
    expect(kernel.sources.proposeEvolution(request({ proposalId: "other" }))).toEqual(denied("SLOT_PENDING"));
    expect(kernel.sources.reviewEvolution({ ...approve, personaId: B })).toEqual(denied("PROPOSAL_NOT_FOUND"));
    expect(kernel.sources.reviewEvolution({ ...approve, expectedRevision: 0 })).toEqual(denied("PROPOSAL_REVISION_CONFLICT"));
    expect(kernel.sources.commitEvolution(apply)).toEqual(denied("PROPOSAL_STATE_CONFLICT"));
    const reject = { ...approve, decision: "reject" } as const;
    expect(kernel.sources.reviewEvolution(reject)).toMatchObject({ accepted: true, proposal: { status: "rejected" } });
    expect(kernel.sources.reviewEvolution(reject)).toMatchObject({ accepted: true, replayed: true });
    expect(kernel.sources.reviewEvolution(approve)).toEqual(denied("PROPOSAL_STATE_CONFLICT"));
    expect(kernel.sources.commitEvolution(apply)).toEqual(denied("PROPOSAL_STATE_CONFLICT"));
    expect(rows(["world_evolution_proposals"])).toEqual(before);
  });

  it.each(["public", "total"])("enforces %s place cap including when capacity disappears after approval", (cap) => {
    approved();
    const count = cap === "public" ? 30 - kernel.listPlaces().filter(p => p.scope !== "residence").length
      : 50 - kernel.listPlaces({ includePrivate: true }).length;
    for (let i = 0; i < count; ++i) place(`extra-${i}`, ["bookshop"], cap === "total" ? B : undefined);
    const reason = denied(cap === "total" ? "WORLD_TOTAL_PLACE_CAP_REACHED" : "WORLD_PUBLIC_PLACE_CAP_REACHED");
    const before = rows();
    expect(kernel.sources.commitEvolution(apply)).toEqual(reason);
    expect(kernel.sources.proposeEvolution(request({ proposalId: "other", slotId: "slot:forest-exp-1" }))).toEqual(reason);
    expect(rows()).toEqual(before);
  });

  it("rejects private anchors, invalid slot types, dangling/disconnected anchors and topology drift without fallback", () => {
    kernel.setKillSwitch("s5_world_evolution", false);
    const conflict = denied("TOPOLOGY_CONFLICT");
    for (const slotId of ["slot:town-exp-1", "slot:unknown", "slot:snow-observatory"]) {
      expect(kernel.sources.proposeEvolution(request({ slotId, anchorPlaceId: "home-living-room" }))).toEqual(conflict);
    }
    expect(kernel.sources.proposeEvolution(request({ regionId: "snow-mountain", slotId: "slot:snow-exp-1", anchorPlaceId: "snow-observatory" }))).toEqual(conflict);
    draft();
    db.exec("UPDATE world_places SET connections_json='[]' WHERE place_id='lighthouse-square'");
    expect(kernel.sources.reviewEvolution(approve)).toEqual(conflict);
    expect(kernel.getPlace(TARGET)).toBeNull();
  });

  it("fences authority and revalidates the exact topology at commit", () => {
    approved();
    db.exec("UPDATE actor_presence SET authority_epoch=authority_epoch+1");
    expect(kernel.sources.commitEvolution(apply)).toEqual(denied("STALE_AUTHORITY"));
    db.exec("UPDATE actor_presence SET authority_epoch=authority_epoch-1");
    place("new-public", ["bookshop"]);
    expect(kernel.sources.commitEvolution(apply)).toEqual(denied("TOPOLOGY_CONFLICT"));
    expect(kernel.getPlace(TARGET)).toBeNull();
  });

  it("bounds daily drafts across restarts and expires pending approval at Shanghai midnight", () => {
    kernel.setKillSwitch("s5_world_evolution", false);
    for (let i = 0; i < 3; i++) {
      const proposalId = `reject-${i}`;
      expect(kernel.sources.proposeEvolution(request({ proposalId })).accepted).toBe(true);
      expect(kernel.sources.reviewEvolution({ ...approve, proposalId, decision: "reject" }).accepted).toBe(true);
    }
    approved();
    restart();
    expect(kernel.sources.proposeEvolution(request({ proposalId: "fifth" }))).toEqual(denied("PROPOSAL_DAILY_LIMIT"));
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-08-21T16:00:00Z"));
    expect(kernel.sources.commitEvolution(apply)).toEqual(denied("PROPOSAL_EXPIRED"));
    expect(kernel.sources.proposeEvolution(request({ proposalId: "new-day" })).accepted).toBe(true);
  });

  it("counts legacy unlocks toward the same world/day cap even between approval and commit", () => {
    approved();
    const changed = kernel.unlockOrExpandSlot({ slotId: "slot:town-exp-1", personaId: B,
      mode: "custom", name: "休息点", idempotencyKey: "legacy:unlock" });
    expect(changed.accepted).toBe(true);
    expect(kernel.sources.commitEvolution(apply)).toEqual(denied("WORLD_EVOLUTION_DAILY_LIMIT"));
    expect(kernel.getPlace(TARGET)).toBeNull();
  });

  it("rolls back place, slot, receipt, event and invalidation together when the final CAS fails", () => {
    approved();
    const hints = vi.fn();
    kernel.onInvalidate(hints);
    db.exec(`CREATE TRIGGER fail_apply BEFORE UPDATE ON world_evolution_proposals
      WHEN NEW.status='committed' BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
    const before = rows();
    expect(() => kernel.sources.commitEvolution(apply)).toThrow("injected failure");
    expect(rows()).toEqual(before);
    expect(hints).not.toHaveBeenCalled();
  });

  it("applies once across stores/restart, even after shutdown; no items, services, plans or wish fulfillment", () => {
    kernel.ensurePresence(B);
    kernel.createGoal({ personaId: A, title: "想买鱼" });
    kernel.setKillSwitch("s5_world_evolution", false);
    const before = rows(["world_evolution_proposals"]);
    const req = request();
    expect(kernel.sources.proposeEvolution(req).accepted).toBe(true);
    expect(kernel.sources.reviewEvolution(approve).accepted).toBe(true);
    expect(rows(["world_evolution_proposals"])).toEqual(before);
    const second = new EmaBetaWorldKernelStore(kernel.dbPath);
    try {
      const applied = kernel.sources.commitEvolution(apply);
      expect(applied).toMatchObject({ accepted: true, replayed: false, placeId: TARGET, eventId: expect.any(String),
        proposal: { status: "committed", revision: 3 } });
      expect(second.sources.commitEvolution(apply)).toEqual({ ...applied, replayed: true });
      expect(second.sources.commitEvolution({ ...apply, personaId: B })).toEqual(denied("PROPOSAL_NOT_FOUND"));
      expect(second.sources.proposeEvolution(request({ personaId: B, proposalId: "new" }))).toEqual(denied("WORLD_EVOLUTION_DAILY_LIMIT"));
      expect(second.getPlace(TARGET)).toMatchObject({ name: "公共休憩台", connections: ["lighthouse-square"] });
      expect(second.getPlace("lighthouse-square")!.connections.filter(p => p === TARGET)).toHaveLength(1);
      expect(second.listPlaces({ personaId: B }).filter(p => p.slotId === SLOT)).toHaveLength(1);
      expect(second.sources.querySource({ ...VIEW, placeId: TARGET })).toEqual(UNKNOWN);
      restart();
      kernel.setKillSwitch("s5_world_evolution", true);
      const after = rows();
      expect(kernel.sources.commitEvolution(apply)).toEqual({ ...applied, replayed: true });
      expect(kernel.sources.reviewEvolution(approve)).toMatchObject({ accepted: true, replayed: true });
      expect(kernel.sources.proposeEvolution(req)).toMatchObject({ accepted: true, replayed: true });
      expect(rows()).toEqual(after);
      expect(after.world_places).toHaveLength(before.world_places.length + 1);
      expect(after.committed_events).toHaveLength(1);
      expect(after.commit_receipts).toHaveLength(1);
      for (const table of ["world_objects", "world_capabilities", "world_items", "item_placements", "item_ledger",
        "item_reservations", "s3_goals", "s3_proposals", "life_activities", "daily_plans", "actor_presence"]) {
        expect(after[table], table).toEqual(before[table]);
      }
    } finally {
      second.close();
    }
  });
});
