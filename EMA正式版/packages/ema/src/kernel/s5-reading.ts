import type { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";
import type { WorldItemProjection } from "./world-kernel.js";

/** Only pass the actor's current, observable local/held projections, never raw world items. */
export function readingLight(
  db: DatabaseSync,
  now: number,
  visible: WorldItemProjection[],
): boolean {
  const { minuteOfDay } = getLocalTimeParts(now, "Asia/Shanghai");
  if (minuteOfDay >= 360 && minuteOfDay < 1080) return true;
  return visible.some(
    (it) =>
      it.category === "lamp" &&
      it.quantity > 0 &&
      it.meta.powered === true &&
      it.allowedUses.includes("use:turn_on") &&
      it.allowedUses.includes("use:turn_off") &&
      !db
        .prepare(
          `SELECT 1 FROM item_reservations WHERE world_id = 'default_world'
      AND item_id = ? AND status = 'active' AND expires_at > ?`,
        )
        .get(it.itemId, now),
  );
}

// A use proves a reading session, not a page, chapter, or a finished book. Neither the
// mutable item metadata (shared across readers) nor any narrative is a progress source.
export function authorizedReads(
  db: DatabaseSync,
  personaId: string,
  books: WorldItemProjection[],
  now: number,
  canRecall: (placeId: string, containerId: string | null) => boolean,
) {
  const ids = books.filter((it) => it.allowedUses.includes("use:read")).map((it) => it.itemId);
  if (!ids.length) return [];
  const reads = db
    .prepare(
      `SELECT c.activity_id, c.location_id, c.occurred_at, c.event_id, c.fact_token, e.item_id, e.container_id
    FROM effect_evidence e JOIN committed_events c ON c.event_id=e.event_id AND c.fact_token=e.fact_token
      AND c.persona_id=e.persona_id AND c.activity_id=e.activity_id AND c.location_id=e.location_id
      AND c.occurred_at=e.occurred_at AND c.kind='item_used'
    WHERE e.world_id='default_world' AND e.persona_id=? AND e.primitive='use:read'
      AND e.outcome='committed' AND e.occurred_at<=? AND e.item_id IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM item_ledger l WHERE l.world_id=e.world_id AND l.item_id=e.item_id
        AND l.actor_id=e.persona_id AND l.event_id=e.event_id AND l.primitive=e.primitive)
    GROUP BY c.event_id ORDER BY c.occurred_at DESC, c.rowid DESC`,
    )
    .all(personaId, now, JSON.stringify(ids));
  return reads.filter((r) =>
    canRecall(String(r.location_id), r.container_id ? String(r.container_id) : null),
  );
}

export function readingProgress(
  db: DatabaseSync,
  personaId: string,
  books: WorldItemProjection[],
  lit: boolean,
  now: number,
  canRecall: (placeId: string, containerId: string | null) => boolean,
): string | undefined {
  const visible = authorizedReads(db, personaId, books, now, canRecall);
  if (!visible.length) return;
  const { dayStartMs } = getLocalTimeParts(now, "Asia/Shanghai");
  const seenBookIds: string[] = [];
  for (const r of visible) {
    const bid = String(r.item_id);
    if (!seenBookIds.includes(bid)) seenBookIds.push(bid);
  }
  const lines = seenBookIds.map((bid) => {
    const sameBook = visible.filter((r) => String(r.item_id) === bid);
    const last = sameBook[0]!;
    const sessions = sameBook.filter((r) => r.activity_id === last.activity_id).length;
    const when =
      Number(last.occurred_at) >= dayStartMs
        ? "今天"
        : Number(last.occurred_at) >= dayStartMs - 86400000
          ? "昨天"
          : "此前";
    const matched = books.find((b) => b.itemId === bid);
    const title = matched?.name
      ? `《${matched.name}》`
      : bid === "item:short-story-book"
        ? "《短篇集》"
        : "这本书";
    return `${title}累计读过 ${sameBook.length} 次，上次阅读活动（${when}）读了 ${sessions} 次，未确认读完。`;
  });
  return lines.join(" ") + (lit ? "" : "当前光线不足，无法继续阅读。");
}
