import { createHash } from "node:crypto";
import type { BookEnding, BookJourney, EmaBetaWorldKernelStore, KernelSnapshot } from "@prism-shadow/EverMemoryArchive";
import { recentConversationTurn } from "./chat-session.js";

const bookId = "item:short-story-book";
const invitationLabels: Record<BookEnding, string> = {
  keep: "邀请对方一起去阳台读短篇集，读过后拿在手里",
  place: "邀请对方一起去阳台读短篇集，读过后放在阳台窗沿",
  return: "邀请对方一起去阳台读短篇集，读过后放回书桌",
};

// These are host capabilities, never actionIds or commands supplied by the client.
export type ReadingChoice =
  | { kind: "invite"; label: string; ending: BookEnding; source: string; itemRevision: number; placementRevision: number }
  | { kind: "resume" | "stop"; label: string; journey: BookJourney };

type ReadingView = {
  lines: string[];
  choices: ReadingChoice[];
  scheduled?: boolean;
};

function available(store: EmaBetaWorldKernelStore) {
  return !store.isKillSwitchDisabled("s5_reality_projection") &&
    !store.isKillSwitchDisabled("s5_item_writes") &&
    !store.isKillSwitchDisabled("s5_commitment_admission");
}

function authorized(snap: KernelSnapshot, j: BookJourney) {
  const actor = snap.presence;
  return actor.enabled && actor.posture !== "sleeping" && actor.personaId === j.personaId &&
    actor.runtimeGeneration === j.generation && actor.authorityEpoch === j.authorityEpoch && Date.now() < j.expiresAt;
}

export function readingView(
  store: EmaBetaWorldKernelStore,
  snap: KernelSnapshot,
  personasDir: string,
  naturalKey: string,
): ReadingView {
  const view: ReadingView = { lines: [], choices: [] };
  if (store.isKillSwitchDisabled("s5_reality_projection")) return view;
  const context = snap.readingContext;
  if (context) {
    view.lines.push(context.lit ? "这里的光线适合阅读。" : "这里的光线不足以阅读。");
    if (context.progressText) view.lines.push(context.progressText);
  }
  if (!available(store)) return view;
  const { personaId, currentLocation, allowedTransitions } = snap.opportunity;
  const journey = store.bookJourneys.current(personaId);
  if (journey) {
    if (!authorized(snap, journey)) return view;
    if (journey.status === "pending") {
      view.lines.push("阳台共读邀请还在等对方答复，不能当作已经同意。");
    } else if (journey.status === "partial") {
      // Only project authorized observations. Never feed error strings to the actor.
      const atReadingSpot = journey.phase === "read" && currentLocation.placeId === "balcony";
      const canRead = allowedTransitions.some(t => t.actionId === `use:read:${bookId}` && t.targetItemId === bookId);
      view.lines.push("阳台共读中途暂停了。已经做过的事不用重做，也可以先不继续。");
      if (journey.blockedBy === "UNREACHABLE_LOCATION") view.lines.push("之前没找到通路。");
      if (journey.blockedBy === "SLOT_UNAVAILABLE") view.lines.push("之前没有可用的放置位置。");
      if ((!atReadingSpot || canRead) && journey.blockedBy !== "STEP_LIMIT" && journey.blockedBy !== "NEEDS_ATTENTION") {
        view.choices.push({ kind: "resume", label: "接着上次的进度继续阳台共读", journey });
      }
      view.choices.push({ kind: "stop", label: "停止这次阳台共读", journey });
    } else if (journey.status === "planned" || journey.status === "running") {
      view.scheduled = true;
    }
    return view;
  }

  // A refusal or postponement is not a reason to keep asking on every wake.
  // Snapshot visibility intentionally drops terminal proposals. Enforce the
  // cooldown from the actor's own history, without disclosing that history.
  if (store.listProposals(personaId).some(p => p.suggestedActionId === "journey:balcony-reading" && Date.now() - p.updatedAt < 86_400_000)) return view;
  const book = store.listAuthorizedItems(personaId, { placeId: "study-desk" }).find(item =>
    item.itemId === bookId && item.legacyObjectId === "obj:short-story-book" &&
    item.placementType === "place_surface" && item.containerId === "slot:study-desk:surface");
  if (!book || !snap.places.some(p => p.placeId === "balcony" && !p.isPrivate)) return view;
  const turn = recentConversationTurn(personaId, personasDir);
  if (turn) view.lines.push("刚刚聊过天，可以接着刚才的交谈提出邀请。聊天不代表同意。");
  const source = `${turn ? "chat" : "life"}:${createHash("sha256").update(JSON.stringify([naturalKey, turn])).digest("hex")}`;
  for (const ending of Object.keys(invitationLabels) as BookEnding[]) {
    view.choices.push({ kind: "invite", label: invitationLabels[ending], ending, source,
      itemRevision: book.revision, placementRevision: book.placementRevision });
  }
  return view;
}

export function applyReadingChoice(store: EmaBetaWorldKernelStore, snap: KernelSnapshot, choice: ReadingChoice) {
  const { personaId, factToken } = snap.opportunity;
  const expected = choice.kind === "invite" ? choice : choice.journey;
  return store.bookJourneys.withSelection(snap.opportunity, expected.itemRevision, expected.placementRevision, () => {
    if (choice.kind === "invite") {
      if (store.bookJourneys.current(personaId) || store.listProposals(personaId).some(p =>
          p.suggestedActionId === "journey:balcony-reading" && Date.now() - p.updatedAt < 86_400_000)) return false;
      return store.bookJourneys.propose(personaId, choice.source, choice.ending).status === "pending";
    }
    return store.bookJourneys.resolvePause(personaId, choice.journey, factToken, choice.kind);
  });
}

// One due opportunity, one primitive. A crash/unknown result burns this automatic
// attempt. A partial result can only be resumed by a fresh host-bound choice.
export function scheduledReadingStep(store: EmaBetaWorldKernelStore, personaId: string, nowMs: number) {
  if (!available(store)) return;
  const j = store.bookJourneys.current(personaId);
  if (!j) return;
  const snapshot = store.getSnapshot(personaId);
  const paused = { ok: false, reason: "reading_waiting", snapshot };
  if ((j.status !== "planned" && j.status !== "running") || !authorized(snapshot, j) || nowMs >= j.expiresAt) return paused;
  // Two schedulers seeing different step numbers in the same timer window must
  // not consume two hops. Life timers have a minimum spacing of one minute.
  const window = store.tryAcquireExecution(`reading-wake:${personaId}:${Math.floor(nowMs / 60_000)}`, 1);
  if (!window.tokenId || !store.settleExecution(window.tokenId, "completed")) {
    store.bookJourneys.quarantineStep(personaId, j.proposalId, j.step);
    return paused;
  }
  const lease = store.tryAcquireExecution(`reading-step:${j.proposalId}:${j.step}`, 1);
  if (!lease.admitted || !lease.tokenId) {
    store.bookJourneys.quarantineStep(personaId, j.proposalId, j.step);
    return paused;
  }
  const fence = { tokenId: lease.tokenId, attemptNumber: lease.attemptNumber };
  let next: BookJourney;
  try {
    next = store.bookJourneys.advanceLeased(personaId, j.proposalId, j.step, snapshot.presence.factToken, fence);
  } catch (error) {
    store.bookJourneys.quarantineStep(personaId, j.proposalId, j.step, fence);
    if (error instanceof Error && error.message === "READING_STEP_FENCED") return paused;
    throw error;
  }
  return { ok: next.step === j.step + 1, reason: `reading_${next.status}`, snapshot: store.getSnapshot(personaId) };
}
