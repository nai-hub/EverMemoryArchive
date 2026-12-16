import type { DatabaseSync } from "node:sqlite";
import type { EmaBetaWorldKernelStore, SubmitIntentInput, WorldPlace } from "./world-kernel.js";

const BOOK = "item:short-story-book";
const DESK = "slot:study-desk:surface";
const LEDGE = "slot:balcony:reading-ledge";
const MAX_STEPS = 12;
type StepLease = { tokenId: string; attemptNumber: number };
const stepKey = (proposalId: string, step: number) => `reading-step:${proposalId}:${step}`;
// Never accepted from a route. Only the lease transaction or an observed, retryable
// pause may enter a step whose automatic attempt has already been consumed.
const guardedStep = Symbol("guarded reading step");
export type BookEnding = "keep" | "place" | "return";
type Phase = "fetch" | "read" | "put_down" | "completed" | "cancelled";
export interface BookJourney {
  proposalId: string;
  personaId: string;
  ending: BookEnding;
  phase: Phase;
  step: number;
  expiresAt: number;
  itemRevision: number;
  placementRevision: number;
  generation: number;
  authorityEpoch: number;
  status:
    | "pending"
    | "rejected"
    | "rescheduled"
    | "expired"
    | "planned"
    | "running"
    | "partial"
    | "cancelled"
    | "completed";
  blockedBy?: string;
  // Monotone even when an explicitly retried step encounters the same obstacle.
  pauseRevision?: number;
}

// Paths are recomputed at every step; never move across an absent or one-sided edge.
function nextHop(places: WorldPlace[], from: string, to: string): string | undefined {
  const graph = new Map(
    places
      .filter((p) => !p.isPrivate && p.placeId !== "private-storage")
      .map((p) => [p.placeId, p.connections]),
  );
  const first = new Map([[from, from]]);
  for (const [id, hop] of first) {
    for (const neighbor of graph.get(id) ?? []) {
      if (first.has(neighbor) || !graph.get(neighbor)?.includes(id)) continue;
      first.set(neighbor, id === from ? neighbor : hop);
      if (neighbor === to) return first.get(neighbor);
    }
  }
  return undefined;
}

/** Trusted host API. One explicit advance executes at most one primitive; no polling or model calls. */
export class S5BookJourneys {
  constructor(
    private readonly db: DatabaseSync,
    private readonly kernel: EmaBetaWorldKernelStore,
    private readonly transact: <T>(fn: () => T) => T,
    private readonly commit: EmaBetaWorldKernelStore["submitIntent"],
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS s5_book_journeys (
      proposal_id TEXT PRIMARY KEY, persona_id TEXT NOT NULL, source_turn TEXT NOT NULL,
      state_json TEXT NOT NULL, UNIQUE(persona_id, source_turn)
    )`);
  }

  /** Read-only, including for an unknown persona. No lazy actor initialization or expiry writes. */
  current(personaId: string): BookJourney | undefined {
    if (this.disabled()) return;
    const rows = this.db
      .prepare(
        `SELECT j.proposal_id, a.current_location_id, a.runtime_generation, a.authority_epoch
      FROM s5_book_journeys j JOIN s3_proposals p ON p.proposal_id=j.proposal_id AND p.persona_id=j.persona_id
      JOIN actor_presence a ON a.persona_id=j.persona_id
      WHERE j.persona_id=? AND a.enabled=1 AND a.posture<>'sleeping'
        AND p.status IN ('pending','rescheduled','accepted') AND p.created_at>?
        AND p.suggested_action_id='journey:balcony-reading' AND p.target_location_id='balcony'
      ORDER BY j.rowid DESC`,
      )
      .all(personaId, Date.now() - 86400000);
    if (!rows.length) return;
    const book = this.kernel.listAuthorizedItems(personaId).find((it) => it.itemId === BOOK);
    if (book?.legacyObjectId !== "obj:short-story-book" || !book.allowedUses.includes("use:read"))
      return;
    const places = new Set(
      this.kernel
        .listPlaces({ personaId })
        .filter((p) => !p.isPrivate)
        .map((p) => p.placeId),
    );
    if (!places.has("study-desk") || !places.has("balcony")) return;
    for (const row of rows) {
      const j = this.get(personaId, String(row.proposal_id));
      if (
        j.personaId !== personaId ||
        j.proposalId !== row.proposal_id ||
        !["pending", "rescheduled", "planned", "running", "partial"].includes(j.status) ||
        !["fetch", "read", "put_down"].includes(j.phase) ||
        !(j.expiresAt > Date.now()) ||
        !places.has(String(row.current_location_id)) ||
        j.generation !== row.runtime_generation ||
        j.authorityEpoch !== row.authority_epoch ||
        j.itemRevision !== book.revision ||
        j.placementRevision !== book.placementRevision
      )
        continue;
      if (
        j.phase === "fetch"
          ? book.placementType === "place_surface" &&
            book.containerId === DESK &&
            book.placeId === "study-desk"
          : book.placementType === "actor_held" && book.holderPersonaId === personaId
      )
        return j;
    }
    return undefined;
  }

  propose(personaId: string, sourceTurn: string, ending: BookEnding): BookJourney {
    if (
      !personaId?.trim() ||
      !sourceTurn?.trim() ||
      sourceTurn.trim() !== sourceTurn ||
      sourceTurn.length > 160 ||
      !["keep", "place", "return"].includes(ending)
    )
      throw new Error("INVALID_JOURNEY");
    return this.transact(() => {
      const prior = this.db
        .prepare("SELECT proposal_id FROM s5_book_journeys WHERE persona_id=? AND source_turn=?")
        .get(personaId, sourceTurn);
      if (prior) {
        const journey = this.get(personaId, String(prior.proposal_id));
        if (journey.ending !== ending) throw new Error("IDEMPOTENCY_PAYLOAD_CONFLICT");
        return journey;
      }
      if (this.current(personaId)) throw new Error("JOURNEY_ALREADY_ACTIVE");
      const actor = this.kernel.ensurePresence(personaId);
      if (!actor.enabled || actor.posture === "sleeping" || this.disabled())
        throw new Error("JOURNEY_UNAVAILABLE");
      // Only the migrated, publicly visible surface book can anchor this particular proposal.
      const book = this.kernel
        .listAuthorizedItems(personaId, { placeId: "study-desk" })
        .find(
          (i) =>
            i.itemId === BOOK &&
            i.legacyObjectId === "obj:short-story-book" &&
            i.placementType === "place_surface" &&
            i.containerId === DESK,
        );
      if (!book?.allowedUses.includes("use:read")) throw new Error("BOOK_UNAVAILABLE");
      const places = this.kernel.listPlaces({ personaId }).filter((p) => !p.isPrivate);
      if (
        ![actor.currentLocationId, "study-desk", "balcony"].every((id) =>
          places.some((p) => p.placeId === id),
        )
      )
        throw new Error("JOURNEY_UNAVAILABLE");
      const closing = {
        keep: "读过后先拿在手里",
        place: "读过后放在阳台窗沿",
        return: "读过后放回书桌",
      }[ending];
      const proposal = this.kernel.createProposal({
        personaId,
        title: `要不要带短篇集去阳台读一会儿？${closing}。`,
        suggestedActionId: "journey:balcony-reading",
        targetLocationId: "balcony",
      });
      const journey: BookJourney = {
        proposalId: proposal.proposalId,
        personaId,
        ending,
        phase: "fetch",
        step: 0,
        status: "pending",
        expiresAt: proposal.createdAt + 86400000,
        itemRevision: book.revision,
        placementRevision: book.placementRevision,
        generation: actor.runtimeGeneration,
        authorityEpoch: actor.authorityEpoch,
      };
      this.db
        .prepare("INSERT INTO s5_book_journeys VALUES (?,?,?,?)")
        .run(proposal.proposalId, personaId, sourceTurn, JSON.stringify(journey));
      return journey;
    });
  }

  get(personaId: string, proposalId: string): BookJourney {
    const row = this.db
      .prepare(
        `SELECT j.state_json,p.status FROM s5_book_journeys j
      JOIN s3_proposals p ON p.proposal_id=j.proposal_id AND p.persona_id=j.persona_id
      WHERE j.persona_id=? AND j.proposal_id=?`,
      )
      .get(personaId, proposalId);
    if (!row) throw new Error("UNKNOWN_BOOK_JOURNEY");
    const j = JSON.parse(String(row.state_json)) as BookJourney;
    if (j.phase === "completed" || j.phase === "cancelled") return j;
    if (row.status === "rejected") j.status = "rejected";
    else if (Date.now() >= j.expiresAt) j.status = "expired";
    else if (row.status === "rescheduled") j.status = "rescheduled";
    else if (row.status === "accepted" && j.status === "pending") j.status = "planned";
    return j;
  }

  private disabled() {
    return (
      this.kernel.isKillSwitchDisabled("s5_reality_projection") ||
      this.kernel.isKillSwitchDisabled("s5_item_writes") ||
      this.kernel.isKillSwitchDisabled("s5_commitment_admission")
    );
  }
  private save(j: BookJourney): BookJourney {
    this.db
      .prepare("UPDATE s5_book_journeys SET state_json=? WHERE proposal_id=? AND persona_id=?")
      .run(JSON.stringify(j), j.proposalId, j.personaId);
    return j;
  }
  // Internal host-only boundary. A stale selection must not act on a newer
  // generation or on a different placement even if the action label is unchanged.
  withSelection(
    fence: { personaId: string; factToken: string; runtimeGeneration: number; authorityEpoch: number; createdAt: number },
    itemRevision: number, placementRevision: number, fn: () => boolean,
  ): boolean {
    return this.transact(() => {
      const now = Date.now();
      if (this.disabled() || this.kernel.isKillSwitchDisabled("autonomous_cycle") ||
          !(now >= fence.createdAt && now - fence.createdAt < 120_000)) return false;
      const actor = this.kernel.ensurePresence(fence.personaId);
      if (!actor.enabled || actor.posture === "sleeping" || actor.factToken !== fence.factToken ||
          actor.runtimeGeneration !== fence.runtimeGeneration || actor.authorityEpoch !== fence.authorityEpoch) return false;
      const book = this.kernel.listAuthorizedItems(fence.personaId).find(item => item.itemId === BOOK);
      if (!book || book.revision !== itemRevision || book.placementRevision !== placementRevision) return false;
      return fn();
    });
  }

  // No user or route-provided flag can turn an automatic step into a resume.
  // Consume the actor's observed pause exactly once with the step, in one transaction.
  resolvePause(personaId: string, selected: BookJourney, factToken: string, decision: "resume" | "stop"): boolean {
    return this.transact(() => {
      const j = this.current(personaId);
      if (!j || j.status !== "partial" || selected.status !== "partial" || selected.personaId !== personaId ||
          j.proposalId !== selected.proposalId || j.phase !== selected.phase || j.step !== selected.step ||
          j.pauseRevision !== selected.pauseRevision || j.blockedBy !== selected.blockedBy ||
          j.itemRevision !== selected.itemRevision || j.placementRevision !== selected.placementRevision ||
          j.generation !== selected.generation || j.authorityEpoch !== selected.authorityEpoch ||
          this.kernel.ensurePresence(personaId).factToken !== factToken) return false;
      if (decision === "stop") return this.cancel(personaId, j.proposalId).status === "cancelled";
      if (decision !== "resume" || j.blockedBy === "STEP_LIMIT" || j.blockedBy === "NEEDS_ATTENTION") return false;
      const gate = this.latestAttempt(j.proposalId, j.step);
      if (gate && gate.status !== "completed") return false;
      this.save({ ...j, status: "running", blockedBy: undefined });
      return this.advance(personaId, j.proposalId, j.step, factToken, guardedStep).step === j.step + 1;
    });
  }

  private latestAttempt(proposalId: string, step: number) {
    return this.db.prepare(`SELECT token_id, attempt_number, status, lease_expires_at
      FROM execution_guard WHERE natural_key=? ORDER BY attempt_number DESC LIMIT 1`)
      .get(stepKey(proposalId, step));
  }

  // The outer BEGIN IMMEDIATE owns advance, its nested intent/receipt, queued
  // invalidations and guard settlement. Never catch a fence failure inside it.
  advanceLeased(
    personaId: string, proposalId: string, step: number, factToken: string, lease: StepLease,
  ): BookJourney {
    const { tokenId, attemptNumber } = lease;
    return this.transact(() => {
      const j = this.current(personaId);
      const gate = this.latestAttempt(proposalId, step);
      if (!j || j.proposalId !== proposalId || j.step !== step ||
          (j.status !== "planned" && j.status !== "running") ||
          this.kernel.isKillSwitchDisabled("autonomous_cycle") ||
          this.kernel.ensurePresence(personaId).factToken !== factToken ||
          !gate || gate.token_id !== tokenId || gate.attempt_number !== attemptNumber ||
          gate.status !== "leased" || !(Number(gate.lease_expires_at) > Date.now()))
        throw new Error("READING_STEP_FENCED");

      const next = this.advance(personaId, proposalId, step, factToken, guardedStep);
      // A known obstacle consumes this attempt without moving. A committed
      // primitive must have produced the actor's *new* fact for this exact step.
      const paused = next.status === "partial" && next.step === step;
      const persisted = this.get(personaId, proposalId);
      const actor = this.kernel.ensurePresence(personaId);
      const expectedFact = paused ? factToken : this.db.prepare(`SELECT fact_token FROM effect_evidence
        WHERE persona_id=? AND activity_id=? AND step_id=? AND outcome='committed'`)
        .get(personaId, `book:${proposalId}`, `${proposalId}:${step}`)?.fact_token;
      if ((!paused && (next.step !== step + 1 || !["running", "completed"].includes(next.status))) ||
          persisted.personaId !== personaId || persisted.proposalId !== proposalId ||
          persisted.step !== next.step || persisted.status !== next.status || persisted.phase !== next.phase ||
          persisted.generation !== j.generation || persisted.authorityEpoch !== j.authorityEpoch ||
          !actor.enabled || actor.posture === "sleeping" || actor.factToken !== expectedFact ||
          actor.runtimeGeneration !== j.generation || actor.authorityEpoch !== j.authorityEpoch ||
          this.disabled() || this.kernel.isKillSwitchDisabled("autonomous_cycle"))
        throw new Error("READING_STEP_FENCED");

      const settle = this.db.prepare(`UPDATE execution_guard SET status='completed', settled_at=?
        WHERE natural_key=? AND token_id=? AND attempt_number=? AND status='leased' AND lease_expires_at>?
          AND attempt_number=(SELECT MAX(attempt_number) FROM execution_guard WHERE natural_key=?)`);
      const key = stepKey(proposalId, step);
      const now = Date.now();
      if (now >= j.expiresAt || settle.run(now, key, tokenId, attemptNumber, now, key).changes !== 1)
        throw new Error("READING_STEP_FENCED");
      return next;
    });
  }

  // Reconcile under the write lock. Never settle another worker's live lease
  // or quarantine a committed successor. Crashes can leave an expired lease.
  quarantineStep(personaId: string, proposalId: string, step: number, failed?: StepLease): void {
    this.transact(() => {
      const j = this.current(personaId);
      if (!j || j.proposalId !== proposalId || j.step !== step ||
          (j.status !== "running" && j.status !== "planned")) return;
      const gate = this.latestAttempt(proposalId, step);
      if (!gate || (failed && (gate.token_id !== failed.tokenId || gate.attempt_number !== failed.attemptNumber))) return;
      if (gate.status === "leased") {
        const now = Date.now();
        if (!failed && Number(gate.lease_expires_at) > now) return;
        const result = this.db.prepare(`UPDATE execution_guard SET status='delivery_unknown', settled_at=?
          WHERE natural_key=? AND token_id=? AND attempt_number=? AND status='leased'`)
          .run(now, stepKey(proposalId, step), gate.token_id!, gate.attempt_number!);
        if (result.changes !== 1) return;
      }
      this.save({ ...j, status: "partial", blockedBy: "NEEDS_ATTENTION", pauseRevision: (j.pauseRevision ?? 0) + 1 });
    });
  }

  cancel(personaId: string, proposalId: string): BookJourney {
    return this.transact(() => {
      const j = this.get(personaId, proposalId);
      if (["pending", "rescheduled", "planned", "running", "partial"].includes(j.status))
        return this.save({ ...j, status: "cancelled", phase: "cancelled" });
      return j;
    });
  }

  advance(
    personaId: string,
    proposalId: string,
    step: number,
    expectedFactToken: string,
    permit?: typeof guardedStep,
  ): BookJourney {
    return this.transact(() => {
      const j = this.get(personaId, proposalId);
      if (!["planned", "running", "partial"].includes(j.status) || step !== j.step) return j;
      if (permit !== guardedStep && this.latestAttempt(proposalId, step)) return j;
      if (this.current(personaId)?.proposalId !== proposalId)
        return { ...j, status: "partial", blockedBy: "JOURNEY_UNAVAILABLE" };
      const actor = this.kernel.ensurePresence(personaId);
      if (actor.factToken !== expectedFactToken) throw new Error("STALE_FACT_TOKEN");
      if (j.status === "partial") return j;
      const stop = (blockedBy: string) => this.save({ ...j, status: "partial", blockedBy, pauseRevision: (j.pauseRevision ?? 0) + 1 });
      if (this.disabled() || !actor.enabled || actor.posture === "sleeping")
        return stop("JOURNEY_UNAVAILABLE");
      if (actor.authorityEpoch !== j.authorityEpoch || actor.runtimeGeneration !== j.generation)
        return stop("STALE_GENERATION");
      if (step >= MAX_STEPS) return stop("STEP_LIMIT");
      const book = this.kernel.listAuthorizedItems(personaId).find((i) => i.itemId === BOOK);
      if (
        !book ||
        book.revision !== j.itemRevision ||
        book.placementRevision !== j.placementRevision ||
        (j.phase === "fetch" ? book.containerId !== DESK : book.holderPersonaId !== personaId)
      )
        return stop("BOOK_UNAVAILABLE");
      const destination =
        j.phase === "fetch" || (j.phase === "put_down" && j.ending === "return")
          ? "study-desk"
          : "balcony";
      const stepId = `${proposalId}:${step}`;
      const intent: SubmitIntentInput = {
        personaId,
        proposalId,
        expectedFactToken,
        stepId,
        activityId: `book:${proposalId}`,
        idempotencyKey: `journey:${stepId}`,
        expectedGeneration: j.generation,
        actionId: "",
      };
      let phase = j.phase;
      if (actor.currentLocationId !== destination) {
        const hop = nextHop(
          this.kernel.listPlaces({ personaId }),
          actor.currentLocationId,
          destination,
        );
        if (!hop) return stop("UNREACHABLE_LOCATION");
        intent.actionId = `move:${hop}`;
        intent.targetLocationId = hop;
      } else {
        intent.targetItemId = BOOK;
        intent.expectedItemRevision = book.revision;
        intent.expectedPlacementRevision = book.placementRevision;
        if (phase === "read") {
          if (!this.kernel.getSnapshot(personaId).readingContext?.lit)
            return stop("INSUFFICIENT_LIGHT");
          intent.actionId = `use:read:${BOOK}`;
          phase = j.ending === "keep" ? "completed" : "put_down";
        } else {
          const take = phase === "fetch";
          const target = destination === "study-desk" ? DESK : LEDGE;
          const slot = this.kernel
            .listAuthorizedContainers(personaId, { placeId: destination })
            .find((c) => c.containerId === target);
          if (!slot?.isOpen) return stop("SLOT_UNAVAILABLE");
          intent.targetContainerId = target;
          intent.expectedContainerRevision = slot.revision;
          intent.actionId = `${take ? "take" : "place"}:${BOOK}`;
          phase = take ? "read" : "completed";
        }
      }
      if (Date.now() >= j.expiresAt) return { ...j, status: "expired" };
      const receipt = this.commit(intent);
      if (!receipt.accepted) return stop(receipt.reasonCode);
      const effect = receipt.evidences?.[0];
      if (
        !effect ||
        effect.outcome !== "committed" ||
        effect.eventId !== receipt.event?.eventId ||
        effect.stepId !== stepId ||
        effect.actorId !== personaId ||
        effect.activityId !== intent.activityId ||
        effect.actionId !== intent.actionId ||
        effect.locationId !== (intent.targetLocationId ?? destination) ||
        (intent.targetItemId && (effect.itemId !== BOOK || receipt.item?.itemId !== BOOK))
      )
        throw new Error("JOURNEY_EVIDENCE_MISMATCH");
      return this.save({
        ...j,
        phase,
        step: step + 1,
        status: phase === "completed" ? "completed" : "running",
        blockedBy: undefined,
        itemRevision: receipt.item?.revision ?? j.itemRevision,
        placementRevision: receipt.item?.placementRevision ?? j.placementRevision,
      });
    });
  }
}
