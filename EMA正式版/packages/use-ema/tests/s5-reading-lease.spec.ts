import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmaBetaWorldKernelStore } from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores, createUseEmaRoutes, getOrCreateKernelStore,
  resolveEmaConfig, setDataRootOverride, setPersonasDirOverride,
} from "../src/index.js";
import { createPersona } from "../src/services/persona-store.js";
import { applyReadingChoice, readingView, scheduledReadingStep } from "../src/services/reading-continuity.js";

const id = "reader";
const start = Date.parse("2026-12-15T12:00:00+08:00");
let root: string, proposalId: string, fact: string;
let store: EmaBetaWorldKernelStore, db: DatabaseSync;
let cfg: ReturnType<typeof resolveEmaConfig>;
const key = (step = 0) => `reading-step:${proposalId}:${step}`;
const tick = () => scheduledReadingStep(store, id, start);
const journey = () => store.bookJourneys.get(id, proposalId);
const gate = (step = 0) => db.prepare(`SELECT status, attempt_number, settled_at FROM execution_guard
  WHERE natural_key=? ORDER BY attempt_number DESC LIMIT 1`).get(key(step));
function acquire(owner = store, naturalKey = key()) {
  const lease = owner.tryAcquireExecution(naturalKey, 1);
  expect(lease.admitted).toBe(true);
  return { tokenId: lease.tokenId!, attemptNumber: lease.attemptNumber };
}
function restart() {
  closeAllKernelStores();
  store = getOrCreateKernelStore(cfg);
}
// Observe actual committed state, not just the scheduler's return value.
function effects() {
  return Object.fromEntries([
    "actor_presence", "life_activities", "committed_events", "effect_evidence", "shared_episodes",
    "commit_receipts", "world_items", "item_placements", "item_ledger", "kernel_meta",
  ].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  root = mkdtempSync(join(tmpdir(), "ema-s5-lease-"));
  setDataRootOverride(root);
  cfg = resolveEmaConfig({ dataRoot: root });
  store = getOrCreateKernelStore(cfg);
  createPersona({ id, name: "读者", owner: "测试" }, cfg.personasDir, cfg);
  store.migrateLegacyShortStoryBook({ dryRun: false });
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_commitment_admission", false);
  proposalId = store.bookJourneys.propose(id, "turn", "keep").proposalId;
  store.respondProposal({ personaId: id, proposalId, decision: "accept" });
  fact = store.ensurePresence(id).factToken;
  db = new DatabaseSync(store.dbPath);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  db.close();
  closeAllKernelStores();
  setDataRootOverride(null);
  setPersonasDirOverride(null);
  rmSync(root, { recursive: true, force: true });
});

describe("S5 reading-step lease", () => {
  it.each([29_999, 30_000, 60_000])("uses wall time, not the supplied tick time: +%i ms", delay => {
    const before = effects();
    const acquireExecution = store.tryAcquireExecution.bind(store);
    vi.spyOn(store, "tryAcquireExecution").mockImplementation((...args) => {
      const lease = acquireExecution(...args);
      if (args[0] === key()) vi.setSystemTime(start + delay);
      return lease;
    });
    const advance = vi.spyOn(store.bookJourneys, "advance");
    const valid = delay < 30_000;
    expect(tick()?.ok).toBe(valid);
    expect(advance).toHaveBeenCalledTimes(valid ? 1 : 0);
    expect(gate()).toMatchObject({ status: valid ? "completed" : "delivery_unknown", settled_at: start + delay });
    expect(journey().step).toBe(valid ? 1 : 0);
    if (!valid) expect(effects()).toEqual(before);
  });

  it.each(["expiry", "exception", "actor", "revoked", "settlement"])("rolls back a take after advance: %s", fault => {
    expect(store.bookJourneys.advance(id, proposalId, 0, fact).step).toBe(1);
    const before = effects();
    const hint = vi.fn();
    store.onInvalidate(hint);
    if (fault === "settlement") db.exec(`CREATE TRIGGER deny_completion BEFORE UPDATE ON execution_guard
      WHEN NEW.natural_key LIKE 'reading-step:%' AND NEW.status='completed' BEGIN SELECT RAISE(IGNORE); END`);
    const advance = store.bookJourneys.advance.bind(store.bookJourneys);
    vi.spyOn(store.bookJourneys, "advance").mockImplementationOnce((...args) => {
      const result = advance(...args);
      expect(result).toMatchObject({ step: 2, phase: "read" });
      expect(effects()).toEqual(before); // separate WAL reader cannot see a tentative take
      if (fault === "expiry") vi.setSystemTime(start + 30_000);
      if (fault === "exception") throw new Error("fixture after take");
      if (fault === "actor") store.setActorEnabled(id, false);
      if (fault === "revoked") {
        const guard = db.prepare("SELECT token_id FROM execution_guard WHERE natural_key=?").get(key(1));
        expect(store.settleExecution(String(guard?.token_id), "failed")).toBe(true);
      }
      return result;
    });
    if (fault === "exception") expect(tick).toThrow("fixture after take");
    else expect(tick()?.ok).toBe(false);
    expect(hint).not.toHaveBeenCalled();
    expect(effects()).toEqual(before);
    expect(gate(1)?.status).toBe("delivery_unknown");
    expect(journey()).toMatchObject({ step: 1, phase: "fetch", status: "partial", blockedBy: "NEEDS_ATTENTION" });
  });

  it("rejects mismatched identity, attempt, actor, step, fact and a superseded but still leased owner", () => {
    const peer = new EmaBetaWorldKernelStore(store.dbPath);
    try {
      const old = acquire();
      const foreign = acquire(peer, key(1));
      const run = (lease: typeof old) => store.bookJourneys.advanceLeased(id, proposalId, 0, fact, lease);
      expect(() => run(foreign)).toThrow("READING_STEP_FENCED");
      expect(() => run({ ...old, attemptNumber: 2 })).toThrow("READING_STEP_FENCED");
      expect(() => peer.bookJourneys.advanceLeased("other", proposalId, 0, fact, old)).toThrow("READING_STEP_FENCED");
      expect(() => peer.bookJourneys.advanceLeased(id, proposalId, 1, fact, foreign)).toThrow("READING_STEP_FENCED");
      expect(() => peer.bookJourneys.advanceLeased(id, proposalId, 0, "stale", old)).toThrow("READING_STEP_FENCED");
      // Simulate an overlapping owner. The first row still says leased and is unexpired.
      const second = peer.tryAcquireExecution(key(), 2, 30_000, start + 30_000);
      expect(second.attemptNumber).toBe(2);
      expect(() => run(old)).toThrow("READING_STEP_FENCED");
      store.bookJourneys.quarantineStep(id, proposalId, 0, old);
      expect(gate()).toMatchObject({ attempt_number: 2, status: "leased" });
      expect(journey().step).toBe(0);
      vi.setSystemTime(start + 30_000);
      const winner = { tokenId: second.tokenId!, attemptNumber: second.attemptNumber };
      expect(peer.bookJourneys.advanceLeased(id, proposalId, 0, fact, winner).step).toBe(1);
      expect(() => run(old)).toThrow("READING_STEP_FENCED");
      store.bookJourneys.quarantineStep(id, proposalId, 0, old);
      expect(journey()).toMatchObject({ step: 1, status: "running" });
      expect(store.listEffectEvidences(id)).toHaveLength(1);
    } finally { peer.close(); }
  });

  it("does not bypass a previously settled unknown outcome before reconciliation", () => {
    const lease = acquire();
    expect(store.settleExecution(lease.tokenId, "delivery_unknown")).toBe(true);
    restart();
    expect(store.bookJourneys.advance(id, proposalId, 0, fact).step).toBe(0);
    expect(() => store.bookJourneys.advanceLeased(id, proposalId, 0, fact, lease)).toThrow("READING_STEP_FENCED");
    expect(tick()?.ok).toBe(false);
    expect(journey()).toMatchObject({ step: 0, status: "partial", blockedBy: "NEEDS_ATTENTION" });
    expect(store.listEffectEvidences(id)).toHaveLength(0);
  });

  it("blocks HTTP and manual bypass, recovers an abandoned lease on restart, and allows only explicit stop", async () => {
    const lease = acquire();
    const app = createUseEmaRoutes({ dataRoot: root });
    const httpAdvance = async () => {
      const response = await app.request("/api/plugins/@local/ema-formal/kernel/reading/advance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, proposalId, step: 0, expectedFactToken: fact, ...lease }),
      });
      expect(response.status).toBe(200);
      expect(journey().step).toBe(0);
    };
    await httpAdvance();
    expect(tick()?.ok).toBe(false);
    expect(gate()?.status).toBe("leased");
    restart();
    vi.setSystemTime(start + 30_000);
    await httpAdvance();
    expect(tick()?.ok).toBe(false); // same wake window, now expired
    expect(gate()?.status).toBe("delivery_unknown");
    restart();
    vi.setSystemTime(start + 180_000);
    const paused = journey();
    expect(paused).toMatchObject({ step: 0, blockedBy: "NEEDS_ATTENTION", status: "partial" });
    expect(scheduledReadingStep(store, id, Date.now())?.ok).toBe(false);
    expect(store.bookJourneys.advance(id, proposalId, 0, fact)).toEqual(paused);
    expect(store.bookJourneys.resolvePause(id, paused, fact, "resume")).toBe(false);
    expect(() => store.bookJourneys.advanceLeased(id, proposalId, 0, fact, lease)).toThrow("READING_STEP_FENCED");
    const snap = store.getSnapshot(id);
    const view = readingView(store, snap, cfg.personasDir, "stop");
    expect(view.choices.map(c => c.kind)).toEqual(["stop"]);
    expect(applyReadingChoice(store, snap, view.choices[0]!)).toBe(true);
    expect(journey().status).toBe("cancelled");
    expect(store.listEffectEvidences(id)).toHaveLength(0);
  });
});
