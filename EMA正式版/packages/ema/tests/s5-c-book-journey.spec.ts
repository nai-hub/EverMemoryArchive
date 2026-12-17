import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { EmaBetaWorldKernelStore } from "../src/kernel/world-kernel.js";

const actor = "reader",
  book = "item:short-story-book";
let dir: string, kernel: EmaBetaWorldKernelStore;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00+08:00"));
  dir = mkdtempSync(join(tmpdir(), "ema-reading-"));
  kernel = new EmaBetaWorldKernelStore(join(dir, "kernel.sqlite"));
  kernel.setKillSwitch("s5_item_writes", false);
  kernel.setKillSwitch("s5_reality_projection", false);
  kernel.migrateLegacyShortStoryBook({ dryRun: false });
});
afterEach(() => {
  vi.useRealTimers();
  kernel.close();
  rmSync(dir, { recursive: true, force: true });
});
const advance = (id: string, step: number) =>
  kernel.bookJourneys.advance(actor, id, step, kernel.ensurePresence(actor).factToken);
const accept = (proposalId: string) =>
  kernel.respondProposal({ personaId: actor, proposalId, decision: "accept" });
function restart() {
  const path = kernel.dbPath;
  kernel.close();
  kernel = new EmaBetaWorldKernelStore(path);
}

describe("S5-C | short story on the balcony", () => {
  it("silence, later, refusal and expiry never start an activity", () => {
    const { proposalId } = kernel.bookJourneys.propose(actor, "turn", "keep");
    expect(advance(proposalId, 0).status).toBe("pending");
    expect(() =>
      kernel.respondProposal({ personaId: actor, proposalId, decision: "bogus" as "accept" }),
    ).toThrow("INVALID_PROPOSAL_DECISION");
    kernel.respondProposal({ personaId: actor, proposalId, decision: "later" });
    expect(advance(proposalId, 0).status).toBe("rescheduled");
    kernel.respondProposal({ personaId: actor, proposalId, decision: "decline" });
    expect(advance(proposalId, 0).status).toBe("rejected");
    const second = kernel.bookJourneys.propose(actor, "turn2", "return");
    accept(second.proposalId);
    vi.setSystemTime(second.expiresAt);
    expect(advance(second.proposalId, 0).status).toBe("expired");
    expect(kernel.listEffectEvidences(actor)).toHaveLength(0);
    expect(kernel.listItemReservations()).toHaveLength(0);
  });
  it.each(["keep", "place", "return"] as const)(
    "resumes the same accepted activity after restart; ending=%s",
    (ending) => {
      const { proposalId: id } = kernel.bookJourneys.propose(actor, "turn", ending);
      expect(kernel.bookJourneys.propose(actor, "turn", ending).proposalId).toBe(id);
      expect(() => kernel.bookJourneys.get("other", id)).toThrow("UNKNOWN_BOOK_JOURNEY");
      accept(id);
      expect(advance(id, 0)).toMatchObject({ step: 1, phase: "fetch" });
      expect(advance(id, 0).step).toBe(1);
      expect(advance(id, 1)).toMatchObject({ step: 2, phase: "read" });
      expect(kernel.getSnapshot(actor).heldItems?.[0]?.itemId).toBe(book);
      const db = new DatabaseSync(kernel.dbPath);
      const row = db.prepare("SELECT * FROM world_places WHERE place_id='study-desk'").get()!;
      db.exec("UPDATE world_places SET connections_json='[]' WHERE place_id='study-desk'");
      expect(advance(id, 2)).toMatchObject({
        step: 2,
        status: "partial",
        blockedBy: "UNREACHABLE_LOCATION",
      });
      expect(kernel.getItemProjection(book)?.holderPersonaId).toBe(actor);
      db.prepare("UPDATE world_places SET connections_json=? WHERE place_id='study-desk'").run(
        row.connections_json!,
      );
      db.close();
      restart();
      const paused = kernel.bookJourneys.get(actor, id);
      expect(advance(id, paused.step)).toEqual(paused);
      expect(kernel.bookJourneys.resolvePause(actor, paused, kernel.ensurePresence(actor).factToken, "resume")).toBe(true);
      let j = kernel.bookJourneys.get(actor, id);
      for (let i = 0; i < 10 && j.status !== "completed"; i++) j = advance(id, j.step);
      expect(j).toMatchObject({ status: "completed" });
      expect(advance(id, j.step)).toEqual(j);
      const events = kernel.listEffectEvidences(actor).filter((e) => e.activityId === `book:${id}`);
      expect(events).toHaveLength(j.step);
      expect(events.filter((e) => e.primitive === "use:read")).toMatchObject([
        { locationId: "balcony", itemId: book },
      ]);
      expect(events.filter((e) => e.primitive === "place")).toHaveLength(ending === "keep" ? 0 : 1);
      restart();
      expect(kernel.getItemProjection(book)).toMatchObject(
        ending === "keep"
          ? { holderPersonaId: actor }
          : { placeId: ending === "return" ? "study-desk" : "balcony" },
      );
      vi.setSystemTime(Date.now() + 86400000);
      expect(kernel.buildContextManifestXml(actor)).toContain("昨天在");
      expect(kernel.buildContextManifestXml("other")).not.toContain("<YesterdayReading>");
    },
  );
  it("does not continue after cancellation while carrying", () => {
    const { proposalId: id } = kernel.bookJourneys.propose(actor, "turn", "place");
    accept(id);
    advance(id, 0);
    advance(id, 1);
    kernel.bookJourneys.cancel(actor, id);
    expect(advance(id, 2).status).toBe("cancelled");
    expect(kernel.getItemProjection(book)?.holderPersonaId).toBe(actor);
    expect(kernel.listEffectEvidences(actor)).toHaveLength(2);
  });
});
