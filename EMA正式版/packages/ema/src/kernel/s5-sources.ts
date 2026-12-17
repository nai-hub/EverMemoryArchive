import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";
import type { EmaBetaWorldKernelStore, WorldPlace, WorldRegionId } from "./world-kernel.js";

const WORLD = "default_world";
const MAX_DRAFTS_PER_DAY = 4;

interface SourceKey {
  worldId?: string;
  placeId: string;
  objectId?: string;
  actionId: "inspect_source";
  definitionRef?: string;
}

export interface S5CapabilityConfig extends SourceKey {
  capabilityId: string;
  sourceRef: string;
  allowedPersonaId?: string;
  serviceStatus: "open" | "closed" | "disabled";
  opensAtMs?: number;
  closesAtMs?: number;
  stockPolicy: "none" | "unknown" | "sold_out" | "finite";
  /** Zero creates; a positive value updates the same binding only. */
  expectedRevision: number;
}

export type S5SourceResult =
  | { reasonCode: "UNKNOWN_SOURCE" | "FORBIDDEN_PRIVATE_PLACE" | "UNREACHABLE_LOCATION" |
      "CAPABILITY_CLOSED_OR_DISABLED"; canInspect: false }
  | { reasonCode: "UNINSPECTED_STOCK"; canInspect: true; revision: number }
  | { reasonCode: "OBSERVED_SOLD_OUT"; canInspect: false; revision: number; observedAtMs: number };

interface ProposalKey {
  personaId: string;
  proposalId: string;
}

export interface S5EvolutionRequest extends ProposalKey {
  expectedFactToken: string;
  demand: string;
  reason: string;
  regionId: WorldRegionId;
  slotId: string;
  anchorPlaceId: string;
}

export interface WorldEvolutionProposal extends S5EvolutionRequest {
  status: "draft" | "approved" | "rejected" | "committed";
  revision: number;
  cost: 1;
  day: string;
}

export type S5EvolutionResult =
  | { accepted: false; reasonCode: string }
  | { accepted: true; replayed: boolean; proposal: WorldEvolutionProposal; placeId?: string; eventId?: string };

function valid(value: unknown, limit = 128): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit && value.trim() === value && !value.includes("\0");
}

function validKey(key: SourceKey): boolean {
  return (key.worldId === undefined || key.worldId === WORLD) && key.actionId === "inspect_source" &&
    valid(key.placeId) && (key.objectId === undefined || valid(key.objectId)) &&
    (key.definitionRef === undefined || valid(key.definitionRef));
}

function denied(reasonCode: string): { accepted: false; reasonCode: string } {
  return { accepted: false, reasonCode };
}

function reserved(placeId: string, personaId: string): boolean {
  return placeId === "private-storage" || (placeId.startsWith("residence-") && placeId !== `residence-${personaId}`);
}

// Only reciprocal edges between authorized places count, including on intermediate hops.
function reachable(places: WorldPlace[], start: string): Set<string> {
  const graph = new Map(places.map(p => [p.placeId, p.connections]));
  const seen = new Set<string>();
  if (graph.has(start)) seen.add(start);
  for (const id of seen) {
    for (const next of graph.get(id)!) {
      if (graph.get(next)?.includes(id)) seen.add(next);
    }
  }
  return seen;
}

/** Internal single-writer facade. Registration, review and application are trusted host operations, not intents. */
export class S5WorldSources {
  constructor(
    private readonly db: DatabaseSync,
    private readonly kernel: EmaBetaWorldKernelStore,
    private readonly transact: <T>(fn: () => T) => T,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS world_capabilities (
        capability_id TEXT PRIMARY KEY NOT NULL, world_id TEXT NOT NULL, place_id TEXT NOT NULL,
        object_id TEXT, action_id TEXT NOT NULL CHECK(action_id = 'inspect_source'), definition_ref TEXT,
        source_ref TEXT NOT NULL, allowed_persona_id TEXT, opens_at_ms INTEGER, closes_at_ms INTEGER,
        service_status TEXT NOT NULL CHECK(service_status IN ('open','closed','disabled')),
        stock_policy TEXT NOT NULL CHECK(stock_policy IN ('none','unknown','sold_out','finite')),
        revision INTEGER NOT NULL CHECK(revision > 0)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS s5_capability_binding ON world_capabilities
        (world_id, place_id, action_id, IFNULL(object_id,''), IFNULL(definition_ref,''));
      CREATE TABLE IF NOT EXISTS world_evolution_proposals (
        proposal_id TEXT NOT NULL, persona_id TEXT NOT NULL, request_json TEXT NOT NULL,
        slot_id TEXT NOT NULL, day TEXT NOT NULL, cost INTEGER NOT NULL CHECK(cost = 1),
        topology_token TEXT NOT NULL, authority_epoch INTEGER NOT NULL, runtime_generation INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('draft','approved','rejected','committed')),
        revision INTEGER NOT NULL, applied_day TEXT UNIQUE, place_id TEXT, event_id TEXT,
        PRIMARY KEY(persona_id, proposal_id)
      );
      CREATE INDEX IF NOT EXISTS s5_evolution_day ON world_evolution_proposals(day);
      CREATE UNIQUE INDEX IF NOT EXISTS s5_evolution_pending ON world_evolution_proposals(day, slot_id)
        WHERE status IN ('draft','approved');
    `);
  }

  private facilityExists(placeId: string, objectId?: string): boolean {
    return objectId === undefined || !!this.db.prepare(`SELECT 1 FROM world_objects
      WHERE object_id=? AND place_id=? AND migrated_item_id IS NULL AND projection_only=0`).get(objectId, placeId);
  }

  /** @internal Trusted configuration only. A binding cannot be retargeted by changing its revision. */
  registerTrustedCapability(input: S5CapabilityConfig): number {
    const { capabilityId, placeId, objectId, actionId, definitionRef, expectedRevision, opensAtMs, closesAtMs } = input;
    if (!validKey(input) || !valid(capabilityId) || !valid(input.sourceRef) ||
        (input.allowedPersonaId !== undefined && !valid(input.allowedPersonaId)) ||
        !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
        ![opensAtMs, closesAtMs].every(t => t === undefined || (Number.isSafeInteger(t) && t >= 0)) ||
        (opensAtMs !== undefined && closesAtMs !== undefined && opensAtMs >= closesAtMs) ||
        !["open", "closed", "disabled"].includes(input.serviceStatus) ||
        !["none", "unknown", "sold_out", "finite"].includes(input.stockPolicy)) {
      throw new Error("INVALID_CAPABILITY");
    }
    return this.transact(() => {
      const place = this.kernel.getPlace(placeId);
      if (!place || place.isPrivate || placeId === "private-storage" || !this.facilityExists(placeId, objectId)) {
        throw new Error("INVALID_CAPABILITY_TARGET");
      }
      const binding = [capabilityId, WORLD, placeId, objectId ?? null, actionId, definitionRef ?? null];
      const settings = [input.sourceRef, input.allowedPersonaId ?? null, input.serviceStatus, input.stockPolicy,
        opensAtMs ?? null, closesAtMs ?? null];
      const result = expectedRevision === 0
        ? this.db.prepare(`INSERT INTO world_capabilities
            (capability_id,world_id,place_id,object_id,action_id,definition_ref,source_ref,allowed_persona_id,
             service_status,stock_policy,opens_at_ms,closes_at_ms,revision)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT DO NOTHING`).run(...binding, ...settings)
        : this.db.prepare(`UPDATE world_capabilities SET source_ref=?, allowed_persona_id=?, service_status=?,
            stock_policy=?, opens_at_ms=?, closes_at_ms=?, revision=revision+1
            WHERE capability_id=? AND world_id=? AND place_id=? AND object_id IS ? AND action_id=?
              AND definition_ref IS ? AND revision=?`).run(...settings, ...binding, expectedRevision);
      if (result.changes !== 1) throw new Error("CAPABILITY_REVISION_CONFLICT");
      return expectedRevision + 1;
    });
  }

  private actor(personaId: string) {
    return this.db.prepare(`SELECT current_location_id, fact_token, authority_epoch, runtime_generation
      FROM actor_presence WHERE persona_id=? AND enabled=1 AND posture!='sleeping'`).get(personaId);
  }

  private visiblePlaces(personaId: string): WorldPlace[] {
    return this.kernel.listPlaces({ personaId }).filter(p => !reserved(p.placeId, personaId) &&
      (!p.ownerPersonaId || p.ownerPersonaId === personaId));
  }

  /** One snapshot. Never ensurePresence, create an observation, move the actor or issue a purchase. */
  querySource(input: SourceKey & { personaId: string }): S5SourceResult {
    const unknown = { reasonCode: "UNKNOWN_SOURCE", canInspect: false } as const;
    const { personaId, placeId, objectId, actionId, definitionRef } = input;
    if (!validKey(input) || !valid(personaId)) return unknown;
    // Publicly reserved identifiers are denied even if nonexistent. All data-dependent denials are opaque.
    if (reserved(placeId, personaId)) return { reasonCode: "FORBIDDEN_PRIVATE_PLACE", canInspect: false };
    // A deferred read snapshot works inside an outer transaction and does not reserve the WAL writer.
    this.db.exec("SAVEPOINT s5_source_read");
    try {
      const actor = this.actor(personaId);
      if (!actor) return unknown;
      const cap = this.db.prepare(`SELECT service_status, stock_policy, opens_at_ms, closes_at_ms, revision
        FROM world_capabilities WHERE world_id=? AND place_id=? AND action_id=? AND object_id IS ?
          AND definition_ref IS ? AND (allowed_persona_id IS NULL OR allowed_persona_id=?)`)
        .get(WORLD, placeId, actionId, objectId ?? null, definitionRef ?? null, personaId);
      if (!cap || !this.facilityExists(placeId, objectId)) return unknown;
      const places = this.visiblePlaces(personaId);
      const current = String(actor.current_location_id);
      if (!places.some(p => p.placeId === placeId) || !places.some(p => p.placeId === current)) return unknown;
      if (!reachable(places, current).has(placeId)) return { reasonCode: "UNREACHABLE_LOCATION", canInspect: false };
      const now = Date.now();
      if (cap.service_status !== "open" || (cap.opens_at_ms !== null && now < Number(cap.opens_at_ms)) ||
          (cap.closes_at_ms !== null && now >= Number(cap.closes_at_ms))) {
        return { reasonCode: "CAPABILITY_CLOSED_OR_DISABLED", canInspect: false };
      }
      const revision = Number(cap.revision);
      // A trusted zero can only be observed here and now. Even 'finite' is not proof of available stock.
      if (current === placeId && cap.stock_policy === "sold_out") {
        return { reasonCode: "OBSERVED_SOLD_OUT", canInspect: false, revision, observedAtMs: now };
      }
      return { reasonCode: "UNINSPECTED_STOCK", canInspect: true, revision };
    } finally {
      this.db.exec("RELEASE s5_source_read");
    }
  }

  proposeEvolution(input: S5EvolutionRequest): S5EvolutionResult {
    const { personaId, proposalId, demand, reason, regionId, slotId, anchorPlaceId, expectedFactToken } = input;
    // Whitelist fields and fix their order for idempotency. Text never supplies a place name, action or inventory.
    const request = { personaId, proposalId, demand, reason, regionId, slotId, anchorPlaceId, expectedFactToken };
    if (!Object.values(request).every(v => valid(v)) || Object.keys(input).some(k => !Object.hasOwn(request, k))) {
      return denied("INVALID_PROPOSAL");
    }
    return this.transition(request, "draft", 0, request);
  }

  /** @internal The host authenticates the reviewer; personaId scopes the proposal owner, not reviewer identity. */
  reviewEvolution(input: ProposalKey & { expectedRevision: number; decision: "approve" | "reject" }): S5EvolutionResult {
    if (input.decision !== "approve" && input.decision !== "reject") return denied("INVALID_DECISION");
    return this.transition(input, input.decision === "approve" ? "approved" : "rejected", input.expectedRevision);
  }

  /** @internal No user-supplied place payload or clock. */
  commitEvolution(input: ProposalKey & { expectedRevision: number }): S5EvolutionResult {
    return this.transition(input, "committed", input.expectedRevision);
  }

  private transition(
    key: ProposalKey, next: WorldEvolutionProposal["status"], expected: number, draft?: S5EvolutionRequest,
  ): S5EvolutionResult {
    const { personaId, proposalId } = key;
    if (!valid(personaId) || !valid(proposalId)) return denied("INVALID_PROPOSAL");
    const revision = next === "draft" ? 1 : next === "committed" ? 3 : 2;
    if (expected !== revision - 1) return denied("PROPOSAL_REVISION_CONFLICT");
    return this.transact((): S5EvolutionResult => {
      const actor = this.actor(personaId);
      if (!actor) return denied("ACTOR_UNAVAILABLE");
      const row = this.db.prepare(`SELECT * FROM world_evolution_proposals WHERE proposal_id=? AND persona_id=?`)
        .get(proposalId, personaId);
      if (!row && !draft) return denied("PROPOSAL_NOT_FOUND");
      const request: S5EvolutionRequest = draft ?? JSON.parse(String(row!.request_json));
      if (draft && row && row.request_json !== JSON.stringify(draft)) return denied("IDEMPOTENCY_PAYLOAD_CONFLICT");
      const now = Date.now();
      const { localTimeText, dayStartMs, dayEndMs } = getLocalTimeParts(now, "Asia/Shanghai");
      const day = localTimeText.slice(0, 10);
      const proposal: WorldEvolutionProposal = { ...request, day: String(row?.day ?? day), cost: 1, revision, status: next };
      // A phase has one natural key (proposalId, revision). Replay that phase, not the latest mutable state.
      if (row && (draft || row.status === next || (row.status === "committed" && next === "approved"))) {
        if (next !== "committed") return { accepted: true, replayed: true, proposal };
        if (!this.visiblePlaces(personaId).some(p => p.placeId === row.place_id)) return denied("PROPOSAL_NOT_FOUND");
        return { accepted: true, replayed: true, proposal, placeId: String(row.place_id), eventId: String(row.event_id) };
      }
      if (row && (row.revision !== expected || row.status !== (next === "committed" ? "approved" : "draft"))) {
        return denied("PROPOSAL_STATE_CONFLICT");
      }
      for (const switchKey of ["s5_world_evolution", "world_evolution"]) {
        const gate = this.db.prepare("SELECT disabled FROM kill_switches WHERE switch_key=?").get(switchKey);
        if (gate?.disabled !== 0) return denied(`KILL_SWITCH_ACTIVE:${switchKey}`);
      }
      if (proposal.day !== day) return denied("PROPOSAL_EXPIRED");
      if (request.expectedFactToken !== actor.fact_token || (row && (row.authority_epoch !== actor.authority_epoch ||
          row.runtime_generation !== actor.runtime_generation))) return denied("STALE_AUTHORITY");
      if (next === "rejected") return this.finish(proposal);

      const usage = this.db.prepare(`SELECT COUNT(*) FILTER(WHERE kind='place_unlocked') AS unlocks,
        COUNT(*) FILTER(WHERE persona_id=?) AS events FROM committed_events
        WHERE occurred_at>=? AND occurred_at<?`).get(personaId, dayStartMs, dayEndMs)!;
      if (Number(usage.events) >= 128) return denied("ACTOR_EVENT_DAILY_LIMIT");
      if (Number(usage.unlocks) || this.db.prepare("SELECT 1 FROM world_evolution_proposals WHERE applied_day=?").get(day)) {
        return denied("WORLD_EVOLUTION_DAILY_LIMIT");
      }
      const { slotId, anchorPlaceId } = request;
      if (draft) {
        const count = this.db.prepare("SELECT COUNT(*) AS n FROM world_evolution_proposals WHERE day=?").get(day)!;
        if (Number(count.n) >= MAX_DRAFTS_PER_DAY) return denied("PROPOSAL_DAILY_LIMIT");
        if (this.db.prepare(`SELECT 1 FROM world_evolution_proposals WHERE day=? AND slot_id=?
            AND status IN ('draft','approved')`).get(day, slotId)) return denied("SLOT_PENDING");
      }
      const topology = this.checkTopology(request, String(actor.current_location_id));
      if ("reasonCode" in topology) return topology;
      const { placeId, token } = topology;
      if (draft) {
        const result = this.db.prepare(`INSERT INTO world_evolution_proposals
          (proposal_id,persona_id,request_json,slot_id,day,cost,topology_token,authority_epoch,runtime_generation,status,revision)
          VALUES (?,?,?,?,?,1,?,?,?,'draft',1) ON CONFLICT DO NOTHING`)
          .run(proposalId, personaId, JSON.stringify(request), slotId, day, token, actor.authority_epoch, actor.runtime_generation);
        if (result.changes !== 1) return denied("IDEMPOTENCY_PAYLOAD_CONFLICT");
        return { accepted: true, replayed: false, proposal };
      }
      if (token !== row!.topology_token) return denied("TOPOLOGY_CONFLICT");
      if (next === "approved") return this.finish(proposal);

      // Reuse the kernel's slot writer INSIDE the same transaction (receipt, event and post-commit invalidation).
      const effectKey = createHash("sha256").update(JSON.stringify([personaId, proposalId])).digest("hex");
      const result = this.kernel.unlockOrExpandSlot({
        slotId, personaId, mode: "custom", placeId, name: "公共休憩台", kind: "outdoor", description: "可短暂停留的公共平台。",
        source: "s5_evolution", idempotencyKey: `s5:evolution:${effectKey}`, nowMs: now,
      });
      if (!result.accepted) return denied(result.reasonCode);
      if (result.replayed || !result.event || result.slot?.occupiedPlaceId !== placeId ||
          result.place?.placeId !== placeId || result.place.connections[0] !== anchorPlaceId ||
          !this.kernel.getPlace(anchorPlaceId)?.connections.includes(placeId)) throw new Error("EVOLUTION_WRITE_CONFLICT");
      return this.finish(proposal, { placeId, eventId: result.event.eventId });
    });
  }

  private checkTopology(request: S5EvolutionRequest, currentLocationId: string) {
    const { slotId, anchorPlaceId, regionId, personaId } = request;
    const places = this.kernel.listPlaces({ includePrivate: true });
    if (places.length >= 50) return denied("WORLD_TOTAL_PLACE_CAP_REACHED");
    if (places.filter(p => !p.isPrivate && p.scope !== "residence").length >= 30) return denied("WORLD_PUBLIC_PLACE_CAP_REACHED");
    const slot = this.kernel.listSlots().find(s => s.slotId === slotId);
    const placeId = `s5-${slotId.slice("slot:".length)}`;
    const anchor = places.find(p => p.placeId === anchorPlaceId);
    if (!slot || !/^slot:[a-z0-9-]+$/.test(slotId) || slot.slotType !== "expansion" || slot.status !== "available" ||
        slot.occupiedPlaceId !== null || slot.occupiedByPersonaId !== null || slot.presetPlaceId !== null ||
        slot.regionId !== regionId || !this.kernel.listRegions().some(region => region.regionId === regionId) ||
        slot.anchorPlaceId !== anchorPlaceId || !anchor || anchor.ownerPersonaId || anchor.isPrivate ||
        anchor.scope === "residence" || anchorPlaceId.startsWith("residence-") || anchorPlaceId === "private-storage" ||
        new Set(anchor.connections).size !== anchor.connections.length ||
        anchor.connections.some(id => id === anchorPlaceId || !places.some(p => p.placeId === id && p.connections.includes(anchorPlaceId))) ||
        places.some(p => p.slotId === slotId || p.placeId === placeId || p.connections.includes(placeId))) {
      return denied("TOPOLOGY_CONFLICT");
    }
    const shared = places.filter(p => !p.isPrivate && !p.ownerPersonaId && !p.placeId.startsWith("residence-") &&
      p.placeId !== "private-storage" && p.scope !== "residence");
    const connected = reachable(shared, "lighthouse-square");
    if (connected.size !== shared.length || !connected.has(anchorPlaceId) ||
        !reachable(this.visiblePlaces(personaId), currentLocationId).has(anchorPlaceId)) {
      return denied("TOPOLOGY_CONFLICT");
    }
    const token = createHash("sha256").update(JSON.stringify([slot, places.map(p =>
      [p.placeId, p.connections, p.scope, p.ownerPersonaId, p.isPrivate, p.slotId, p.regionId])])).digest("hex");
    return { placeId, token };
  }

  private finish(proposal: WorldEvolutionProposal, effect?: { placeId: string; eventId: string }): S5EvolutionResult {
    const update = this.db.prepare(`UPDATE world_evolution_proposals SET status=?,revision=?,applied_day=?,place_id=?,event_id=?
      WHERE proposal_id=? AND persona_id=? AND revision=? AND status=?`)
      .run(proposal.status, proposal.revision, effect ? proposal.day : null, effect?.placeId ?? null, effect?.eventId ?? null,
        proposal.proposalId, proposal.personaId, proposal.revision - 1, effect ? "approved" : "draft");
    if (update.changes !== 1) throw new Error("PROPOSAL_REVISION_CONFLICT");
    return { accepted: true, replayed: false, proposal, ...effect };
  }
}
