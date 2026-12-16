import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmaBetaWorldKernelStore, type SubmitIntentInput } from "../src/kernel/world-kernel.js";

const A = "reader",
  B = "neighbor",
  book = "item:short-story-book",
  lamp = "item:light";
const read = `use:read:${book}`,
  generic = "action:read_book",
  desk = "study-desk",
  home = "home-living-room";
const noon = "12:00",
  night = "21:00";
let dir: string, k: EmaBetaWorldKernelStore, db: DatabaseSync;
function clock(hm: string, day = 15) {
  vi.setSystemTime(new Date(`2026-12-${day}T${hm}+08:00`));
}
function open() {
  k = new EmaBetaWorldKernelStore(join(dir, "kernel.sqlite"));
  db = new DatabaseSync(k.dbPath);
}
function close() {
  db.close();
  k.close();
}
function restart() {
  close();
  open();
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(noon);
  dir = mkdtempSync(join(tmpdir(), "s5-e-"));
  open();
});
afterEach(() => {
  close();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
function migrate() {
  k.setKillSwitch("s5_reality_projection", false);
  k.setKillSwitch("s5_item_writes", false);
  expect(k.migrateLegacyShortStoryBook({ dryRun: false }).status).toBe("migrated");
  k.ensurePresence(A);
}
function light(
  placeId: string,
  powered: boolean,
  id = lamp,
  category = "lamp",
  shared = true,
  containerKind: "place_surface" | "container_object" = "place_surface",
) {
  const containerId = `slot:${id}`;
  k.installPlaceItems({
    personaId: A,
    dryRun: false,
    slots: [
      { containerId, placeId, label: "灯架", capacity: 2, accessPolicy: "public", containerKind },
    ],
    items: [{ itemId: id, name: "壁灯", category, powered, shared, containerId, portable: false }],
  });
}
function options(actor = A) {
  return k.computeDecisionOpportunity(actor).allowedTransitions;
}
function request(actionId: string, personaId = A): SubmitIntentInput {
  const opp = k.computeDecisionOpportunity(personaId);
  const t = opp.allowedTransitions.find((t) => t.actionId === actionId);
  if (!t) throw new Error(`No option: ${actionId} at ${opp.currentLocation.placeId}`);
  return {
    personaId,
    actionId,
    opportunityId: opp.opportunityId,
    expectedGeneration: opp.runtimeGeneration,
    expectedFactToken: opp.factToken,
    idempotencyKey: randomUUID(),
    targetLocationId: t.targetLocationId,
    targetItemId: t.targetItemId,
    targetContainerId: t.targetContainerId,
    expectedItemRevision: t.itemRevision,
    expectedContainerRevision: t.containerRevision,
    expectedPlacementRevision: t.placementRevision,
  };
}
function act(id: string, actor = A) {
  const receipt = k.submitIntent(request(id, actor));
  expect(receipt, id).toMatchObject({ accepted: true, replayed: false, authorityDelta: 1 });
  return receipt;
}
function fetch() {
  act(`move:${desk}`);
  act(`take:${book}`);
  act(`move:${home}`);
}
function committed() {
  return db
    .prepare(
      `SELECT e.event_id, e.activity_id, e.item_id, e.location_id
    FROM committed_events c JOIN effect_evidence e ON c.event_id=e.event_id
      JOIN item_ledger l ON e.event_id=l.event_id AND l.item_id=e.item_id
    WHERE c.persona_id=? AND e.persona_id=c.persona_id AND l.actor_id=c.persona_id
      AND c.kind='item_used' AND e.outcome='committed' AND e.primitive='use:read' AND l.primitive=e.primitive
    ORDER BY c.rowid`,
    )
    .all(A);
}
function effects() {
  return Object.fromEntries(
    [
      "committed_events",
      "effect_evidence",
      "item_ledger",
      "life_activities",
      "shared_episodes",
      "world_items",
      "item_placements",
      "item_observations",
      "commit_receipts",
      "actor_presence",
      "s3_proposals",
    ].map((table) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]),
  );
}
function journeyAtBalcony() {
  const j = k.bookJourneys.propose(A, "turn:invite", "keep");
  k.respondProposal({ personaId: A, proposalId: j.proposalId, decision: "accept" });
  let step = 0;
  while (k.ensurePresence(A).currentLocationId !== "balcony" && step < 8) {
    const next = k.bookJourneys.advance(A, j.proposalId, step, k.ensurePresence(A).factToken);
    expect(next).toMatchObject({ step: ++step, status: "running" });
  }
  expect(k.ensurePresence(A).currentLocationId).toBe("balcony");
  expect(k.bookJourneys.current(A)).toMatchObject({ phase: "read", step });
  const token = k.ensurePresence(A).factToken;
  return () => k.bookJourneys.advance(A, j.proposalId, step, token);
}
const cases = [
  ["day/off", noon, false, true, true],
  ["day/on", noon, true, true, true],
  ["night/off", night, false, false, false],
  ["night/on", night, true, true, true],
  ["remote", night, false, false, false],
  ["carried away from light", night, false, false, false],
  ["off after selection", night, true, true, false],
  ["nightfall after selection", "17:59:59", false, true, false],
] as const;
for (const mode of [read, generic, "journey"] as const) {
  describe(`E-01 ${mode}`, () => {
    it.each(cases)("%s", (name, time, powered, selectable, allowed) => {
      migrate();
      light("balcony", powered);
      if (name === "remote") light(desk, true, "item:remote");
      if (name === "carried away from light") light(home, true, "item:home");
      clock(time);
      const advance = mode === "journey" ? journeyAtBalcony() : undefined;
      if (!advance) {
        fetch();
        if (name === "carried away from light")
          expect(options().some((t) => t.actionId === mode)).toBe(true);
        act("move:balcony");
      }
      expect(k.getSnapshot(A).readingContext).toEqual({ lit: selectable });
      for (const action of [read, generic])
        expect(options().some((t) => t.actionId === action)).toBe(selectable);
      const item = k.getItemProjection(book)!;
      const intent: SubmitIntentInput =
        selectable && !advance
          ? request(mode)
          : {
              personaId: A,
              expectedFactToken: k.ensurePresence(A).factToken,
              actionId: mode,
              idempotencyKey: randomUUID(),
              targetItemId: book,
              expectedItemRevision: item.revision,
              expectedPlacementRevision: item.placementRevision,
            };
      intent.nowMs = Date.parse("2026-12-15T12:00:00+08:00"); // Untrusted clock is not a light source.
      if (name === "off after selection") {
        act("move:balcony", B);
        act(`use:turn_off:${lamp}`, B);
      }
      if (name === "nightfall after selection") clock("18:00");
      expect(k.getSnapshot(A).readingContext?.lit).toBe(allowed);
      const before = effects();
      function submit(replay: boolean) {
        if (advance) {
          expect(advance()).toMatchObject(
            allowed
              ? { status: "completed" }
              : { status: "partial", blockedBy: "INSUFFICIENT_LIGHT" },
          );
        } else {
          expect(k.submitIntent(intent)).toMatchObject({
            accepted: allowed,
            authorityDelta: allowed ? 1 : 0,
            replayed: replay && allowed,
          });
        }
      }
      submit(false);
      if (!allowed) expect(effects()).toEqual(before);
      const after = effects();
      restart();
      submit(true);
      expect(effects()).toEqual(after);
      expect(committed()).toHaveLength(allowed ? 1 : 0);
      expect(k.getItemProjection(book)?.meta.readCount ?? 0).toBe(allowed ? 1 : 0);
      expect(k.getSnapshot(A).readingContext?.progressText).toEqual(
        allowed ? expect.stringContaining("累计读过 1 次") : undefined,
      );
      if (advance) expect(k.bookJourneys.current(A)?.status).toBe(allowed ? undefined : "partial");
    });
  });
}

describe("E-01 boundaries and negative controls", () => {
  it("leaves an uninstalled legacy world alone; new worlds require an available book even in daylight", () => {
    clock(night);
    expect(k.getSnapshot(A).readingContext).toBeUndefined();
    act(generic);
    migrate();
    clock(noon);
    expect(options().some((t) => t.actionId === generic)).toBe(false);
    act(`move:${desk}`);
    for (const [hm, lit] of [
      ["05:59:59", false],
      ["06:00", true],
      ["17:59:59", true],
      ["18:00", false],
    ] as const) {
      clock(hm);
      expect(k.getSnapshot(A).readingContext).toEqual({ lit });
      expect(options().some((t) => t.actionId === generic)).toBe(lit);
    }
  });
  it("does not infer light from an ornament, owner-only lamp, or an unobserved or stale box", () => {
    migrate();
    clock(night);
    light(home, true, "item:decor", "ornament");
    light(home, true, "item:private", "lamp", false);
    light(home, true, lamp, "lamp", true, "container_object");
    expect(k.getSnapshot(B).readingContext).toEqual({ lit: false });
    expect(k.getSnapshot(A).readingContext).toEqual({ lit: true });
    const inspect = request(`observe:slot:${lamp}`, B);
    expect(k.submitIntent(inspect).accepted).toBe(true);
    expect(k.getSnapshot(B).readingContext).toEqual({ lit: true });
    act(`observe:slot:${lamp}`);
    act(`use:turn_off:${lamp}`);
    expect(k.getItemObservation(B, `slot:${lamp}`)).toMatchObject({
      status: "stale",
      snapshot: {},
    });
    expect(k.getSnapshot(B).readingContext).toEqual({ lit: false });
    expect(k.submitIntent(inspect).accepted).toBe(false);
  });
  it("does not admit generic reading via a stale book, a closed switch or no permission", () => {
    migrate();
    act(`move:${desk}`);
    act(`move:${desk}`, B);
    const old = request(generic);
    act(read, B);
    expect(k.submitIntent(old).accepted).toBe(false);
    for (const key of ["s5_item_writes", "s5_reality_projection"] as const) {
      const choice = request(generic);
      k.setKillSwitch(key, true);
      expect(options().some((t) => t.actionId === generic || t.actionId === read)).toBe(false);
      expect(k.submitIntent(choice).accepted).toBe(false);
      k.setKillSwitch(key, false);
    }
    expect(committed()).toEqual([]);
    expect(k.getSnapshot(A).readingContext?.progressText).toBeUndefined();
  });
});

describe("E-02: real partial reading across a dark interruption", () => {
  function interrupted() {
    migrate();
    light(home, true);
    light(desk, true, "item:other");
    fetch();
    clock(night);
    const first = { ...request(read), activityId: "part:session", note: "秘密：已读完第九章" };
    expect(k.submitIntent(first).accepted).toBe(true);
    const stale = request(read);
    act(`use:turn_off:${lamp}`);
    const before = effects();
    expect(k.submitIntent(stale).accepted).toBe(false);
    expect(k.submitIntent(first)).toMatchObject({ accepted: true, replayed: true });
    expect(effects()).toEqual(before);
    restart();
    clock("05:00", 16);
    const text = k.getSnapshot(A).readingContext?.progressText;
    expect(text).toContain("昨天");
    expect(text).toContain("光线不足");
    expect(text).toContain("累计读过 1 次");
    expect(text).not.toMatch(/秘密|第九章|part:|item:|已读完|evt_/);
    const xml = k.buildContextManifestXml(A);
    expect(xml).toContain(`<ReadingContext lit="false">${text}</ReadingContext>`);
    expect(xml).toContain("昨天在");
    expect(xml).not.toContain("秘密");
    expect(k.getSnapshot(B).readingContext?.progressText).toBeUndefined();
    expect(k.buildContextManifestXml(B)).not.toContain("昨天在");
    return first;
  }
  it.each(["continue", "relocate", "reschedule", "stop"])("independent exit: %s", (exit) => {
    interrupted();
    if (exit === "continue") act(`use:turn_on:${lamp}`);
    if (exit === "relocate") act(`move:${desk}`);
    if (exit === "reschedule") {
      const plan = k.appendOrRescheduleDailyPlanItem(A, "2026-12-16", {
        actionId: generic,
        placeId: home,
        scheduledMinute: 720,
        note: "稍后再读",
      });
      expect(plan.accepted).toBe(true);
      expect(plan.item?.status).toBe("pending");
    }
    if (exit === "stop") act("action:no_action");
    const resumed = exit === "continue" || exit === "relocate";
    if (resumed) {
      expect(k.getSnapshot(A).readingContext?.progressText).not.toContain("光线不足");
      const next = { ...request(read), activityId: "part:session" };
      expect(k.submitIntent(next).accepted).toBe(true);
      expect(k.submitIntent(next).replayed).toBe(true);
    }
    restart();
    expect(committed()).toHaveLength(resumed ? 2 : 1);
    expect(committed().every((r) => r.item_id === book && r.activity_id === "part:session")).toBe(
      true,
    );
    expect(k.getSnapshot(A).readingContext?.progressText).toContain(
      resumed ? "累计读过 2 次" : "累计读过 1 次",
    );
    expect(k.listItemLedger(book).filter((l) => l.primitive === "take")).toHaveLength(1);
    expect(k.getItemProjection(book)?.holderPersonaId).toBe(A);
  });
  it.each(["projection", "owner"])(
    "revocation %s hides every surface without undoing the read",
    (kind) => {
      const old = interrupted();
      const event = k.listEffectEvidences(A, { primitive: "use:read" })[0]!;
      if (kind === "projection") k.setKillSwitch("s5_reality_projection", true);
      else db.prepare("UPDATE world_items SET owner_persona_id=? WHERE item_id=?").run(B, book);
      const before = effects();
      const snap = k.getSnapshot(A);
      expect(snap.readingContext?.progressText).toBeUndefined();
      expect(snap.recentEvents.some((e) => e.eventId === event.eventId)).toBe(false);
      expect(snap.episodes.some((e) => e.factToken === event.factToken)).toBe(false);
      expect(snap.recentActivities.some((e) => e.activityId === event.activityId)).toBe(false);
      expect(k.buildContextManifestXml(A)).not.toMatch(/昨天在|累计读过|阅读了|短篇集/);
      expect(k.submitIntent(old).accepted).toBe(false);
      expect(effects()).toEqual(before);
      expect(committed()).toHaveLength(1);
    },
  );
  it("corrects a stale observation and isolates the other reader's new progress", () => {
    migrate();
    act(`move:${desk}`);
    act(`move:${desk}`, B);
    act(read);
    act(`observe:slot:${desk}:surface`);
    act(read, B);
    expect(k.getItemObservation(A, `slot:${desk}:surface`)).toMatchObject({
      status: "stale",
      snapshot: {},
    });
    expect(k.getSnapshot(A).readingContext?.progressText).toContain("累计读过 1 次");
    expect(k.getSnapshot(A).placeItems?.find((i) => i.itemId === book)?.meta).not.toHaveProperty(
      "lastReadBy",
    );
    act(`take:${book}`, B);
    expect(k.getSnapshot(A).readingContext?.progressText).toBeUndefined();
    expect(options().some((t) => t.actionId === read || t.actionId === generic)).toBe(false);
    expect(k.buildContextManifestXml(A)).not.toContain("阅读了");
  });
  it("a late technical timeout rolls back the entire attempt, not the previous progress", () => {
    interrupted();
    clock(noon, 16);
    const before = effects();
    db.exec(
      "CREATE TRIGGER fail_insert BEFORE INSERT ON commit_receipts BEGIN SELECT RAISE(ABORT,'technical_timeout'); END",
    );
    expect(() => act(read)).toThrow("technical_timeout");
    expect(effects()).toEqual(before);
    restart();
    expect(committed()).toHaveLength(1);
    expect(k.buildContextManifestXml(A)).not.toContain("technical_timeout");
  });
});

describe("C trusted current and explicit steps", () => {
  it("reads only the current persona and prevents duplicate pending or running invitations across stores", () => {
    migrate();
    const before = effects();
    expect(k.bookJourneys.current("unknown")).toBeUndefined();
    expect(effects()).toEqual(before);
    const j = k.bookJourneys.propose(A, "source", "return");
    expect(k.bookJourneys.current(A)).toEqual(j);
    expect(k.bookJourneys.current(B)).toBeUndefined();
    const peer = new EmaBetaWorldKernelStore(k.dbPath);
    try {
      expect(peer.bookJourneys.propose(A, "source", "return")).toEqual(j);
      expect(() => peer.bookJourneys.propose(A, "source", "keep")).toThrow(
        "IDEMPOTENCY_PAYLOAD_CONFLICT",
      );
      expect(() => peer.bookJourneys.propose(A, "other", "keep")).toThrow("JOURNEY_ALREADY_ACTIVE");
      k.respondProposal({ personaId: A, proposalId: j.proposalId, decision: "accept" });
      expect(peer.bookJourneys.current(A)?.status).toBe("planned");
      expect(() => peer.bookJourneys.propose(A, "other", "keep")).toThrow("JOURNEY_ALREADY_ACTIVE");
      k.bookJourneys.cancel(A, j.proposalId);
      expect(peer.bookJourneys.current(A)).toBeUndefined();
    } finally {
      peer.close();
    }
    expect(k.listEffectEvidences(A)).toHaveLength(0);
  });
  it("does not mutate a pending invitation at the expiry boundary or re-expose it in prompts", () => {
    migrate();
    const j = k.bookJourneys.propose(A, "source", "place");
    vi.setSystemTime(j.expiresAt);
    const before = effects();
    expect(k.bookJourneys.current(A)).toBeUndefined();
    expect(() =>
      k.respondProposal({ personaId: A, proposalId: j.proposalId, decision: "accept" }),
    ).toThrow("JOURNEY_UNAVAILABLE");
    expect(k.bookJourneys.advance(A, j.proposalId, 0, k.ensurePresence(A).factToken).status).toBe(
      "expired",
    );
    expect(k.buildContextManifestXml(A)).not.toContain("要不要带");
    expect(effects()).toEqual(before);
    expect(k.bookJourneys.propose(A, "second", "place").proposalId).not.toBe(j.proposalId);
  });
  it.each([
    "s5_reality_projection",
    "s5_item_writes",
    "s5_commitment_admission",
    "sleep",
    "generation",
    "owner",
  ] as const)("does not advance under %s", (key) => {
    migrate();
    const j = k.bookJourneys.propose(A, "source", "keep");
    k.respondProposal({ personaId: A, proposalId: j.proposalId, decision: "accept" });
    if (key === "generation") {
      k.setActorEnabled(A, false);
      k.setActorEnabled(A, true);
    } else if (key === "sleep") {
      act(`move:${desk}`);
      act("action:sleep");
    }
    else if (key === "owner")
      db.prepare("UPDATE world_items SET owner_persona_id=? WHERE item_id=?").run(B, book);
    else k.setKillSwitch(key, true);
    const before = effects();
    expect(k.bookJourneys.current(A)).toBeUndefined();
    expect(k.bookJourneys.advance(A, j.proposalId, 0, k.ensurePresence(A).factToken).step).toBe(0);
    expect(effects()).toEqual(before);
  });
  it("does not auto-resume partial on relighting or reopening; a new choice completes exactly one step", () => {
    migrate();
    light("balcony", false);
    clock(night);
    const advance = journeyAtBalcony();
    expect(advance().status).toBe("partial");
    restart();
    act(`use:turn_on:${lamp}`);
    const j = k.bookJourneys.current(A)!;
    expect(j.status).toBe("partial");
    expect(committed()).toEqual([]);
    expect(() => advance()).toThrow("STALE_FACT_TOKEN");
    const fresh = k.ensurePresence(A).factToken;
    expect(k.bookJourneys.advance(A, j.proposalId, j.step, fresh)).toEqual(j);
    expect(k.bookJourneys.resolvePause(A, j, fresh, "resume")).toBe(true);
    expect(k.bookJourneys.resolvePause(A, j, fresh, "stop")).toBe(false);
    expect(k.bookJourneys.get(A, j.proposalId).status).toBe("completed");
    expect(k.bookJourneys.current(A)).toBeUndefined();
    expect(k.listItemLedger(book).filter((l) => l.primitive === "take")).toHaveLength(1);
    expect(committed()).toHaveLength(1);
  });
});


it("shares the progress join with the outbound guard, not mutable summaries, previous posture or revoked permissions", () => {
  migrate();
  act(`move:${desk}`);
  expect(k.readingFactsForClaims(A)).toEqual([]);
  act(read);
  expect(k.readingFactsForClaims(A)).toEqual([{itemId: book, title: "短篇集", current:true, day:"today"}]);
  expect(k.readingFactsForClaims(B)).toEqual([]);
  clock(night);
  expect(k.readingFactsForClaims(A)[0]?.current).toBe(false);
  clock(noon, 16);
  restart();
  expect(k.readingFactsForClaims(A)).toMatchObject([{itemId: book, current:false, day:"yesterday"}]);
  k.setKillSwitch("s5_reality_projection", true);
  expect(k.readingFactsForClaims(A)).toEqual([]);
  k.setKillSwitch("s5_reality_projection", false);
  db.exec("UPDATE item_ledger SET primitive='fixture_missing_read' WHERE primitive='use:read'");
  expect(k.readingFactsForClaims(A)).toEqual([]);
  expect(k.buildContextManifestXml(A)).not.toContain("<YesterdayReading>");
});
