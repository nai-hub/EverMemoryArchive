/**
 * @prism-shadow/ema - SQLite Store for Open Loops, Dream Journal & Proactive Delivery Tracking
 *
 * Hardening guarantees:
 * - Per-route `(world, channel_id, scope)` inbound watermark (monotonically advancing; out-of-order
 *   or cross-scope inbound never clears another route's unanswered streak).
 * - Atomic single-transaction commits for D_0 Open-Loop deltas and proactive delivery accounting.
 * - True read-only cold snapshot (`{ readOnly: true }`) that never creates files or runs DDL on GET.
 * - Exact `COUNT(*)` totals separated from paginated list queries; no `LIMIT 20` streak truncation.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "./quiet-policy.js";
import {
  matchCommitmentRequiredEffects,
  type CommitmentSpec,
  type CommitmentVerificationStatus,
  type EffectEvidence,
} from "../kernel/s5-claims.js";
import type {
  DreamJournalEntry,
  DreamJournalKind,
  OpenLoopKind,
  OpenLoopRecord,
  OpenLoopStatus,
  ProactiveDeliveryRecord,
  ProactiveMomentKind,
} from "./types.js";

function openActivitiesDb(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;

      CREATE TABLE IF NOT EXISTS open_loops (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        scope TEXT NOT NULL,
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        status TEXT NOT NULL,
        due_at_ms INTEGER,
        source_ref TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        follow_up_count INTEGER NOT NULL DEFAULT 0,
        last_followed_up_at_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_open_loops_due
        ON open_loops(status, scope, due_at_ms);

      CREATE TABLE IF NOT EXISTS dream_journal (
        id TEXT PRIMARY KEY,
        created_at_ms INTEGER NOT NULL,
        kind TEXT NOT NULL,
        scope TEXT NOT NULL,
        mood TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        related_loop_id TEXT,
        delivered INTEGER NOT NULL DEFAULT 0,
        surfaced_at_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_dream_journal_created
        ON dream_journal(created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS proactive_deliveries (
        id TEXT PRIMARY KEY,
        sent_at_ms INTEGER NOT NULL,
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        loop_id TEXT,
        message_preview TEXT NOT NULL,
        adapter_message_id TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_proactive_deliveries_sent
        ON proactive_deliveries(sent_at_ms DESC);

      CREATE INDEX IF NOT EXISTS idx_proactive_deliveries_route
        ON proactive_deliveries(world, channel_id, scope, sent_at_ms DESC);

      CREATE TABLE IF NOT EXISTS route_inbound_watermarks (
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        last_inbound_at_ms INTEGER NOT NULL,
        inbound_seq INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (world, channel_id, scope)
      );

      CREATE TABLE IF NOT EXISTS d0_applied_batches (
        batch_key TEXT PRIMARY KEY,
        applied_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seen_social_items (
        item_url TEXT PRIMARY KEY,
        seen_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_seen_social_items_seen_at
        ON seen_social_items(seen_at_ms);

      CREATE TABLE IF NOT EXISTS activity_ticks (
        id TEXT PRIMARY KEY,
        evaluated_at_ms INTEGER NOT NULL,
        activity_id TEXT NOT NULL,
        intent_kind TEXT NOT NULL,
        intent_reason TEXT NOT NULL,
        policy_action TEXT NOT NULL,
        policy_reason TEXT NOT NULL,
        delivery_status TEXT,
        delivery_reason TEXT,
        title TEXT NOT NULL,
        message_preview TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_activity_ticks_evaluated
        ON activity_ticks(evaluated_at_ms DESC);
    `);
    // Idempotent migration: add `moment_kind` column to `proactive_deliveries` on existing DBs
    const delCols = db
      .prepare(`PRAGMA table_info(proactive_deliveries)`)
      .all() as Array<{ name?: string }>;
    if (!delCols.some((c) => c.name === "moment_kind")) {
      db.exec(`ALTER TABLE proactive_deliveries ADD COLUMN moment_kind TEXT`);
    }

    // Idempotent migration: add action_commitment & dedup/fulfillment columns to `open_loops`
    const loopCols = new Set(
      (db.prepare(`PRAGMA table_info(open_loops)`).all() as Array<{ name?: string }>).map(
        (c) => c.name,
      ),
    );
    const loopMigrations: Array<[string, string]> = [
      ["loop_kind", "TEXT NOT NULL DEFAULT 'care_followup'"],
      ["target_day_date", "TEXT"],
      ["place_hint", "TEXT"],
      ["action_hint", "TEXT"],
      ["notify_on_complete", "INTEGER NOT NULL DEFAULT 0"],
      ["dedup_key", "TEXT"],
      ["fulfilled_event_id", "TEXT"],
      ["fulfilled_at_ms", "INTEGER"],
      ["fulfilled_summary", "TEXT"],
      ["commitment_spec_json", "TEXT"],
      ["verification_status", "TEXT"],
      ["partial_state_json", "TEXT"],
      ["source_turn_id", "TEXT"],
    ];
    for (const [col, def] of loopMigrations) {
      if (!loopCols.has(col)) {
        db.exec(`ALTER TABLE open_loops ADD COLUMN ${col} ${def}`);
      }
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_open_loops_kind_day
        ON open_loops(loop_kind, status, target_day_date);
      CREATE INDEX IF NOT EXISTS idx_open_loops_dedup
        ON open_loops(world, channel_id, scope, status, dedup_key);
    `);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

function normalizeLoopTitle(title: string): string {
  const trimmed = title.trim().toLowerCase();
  const stripped = trimmed.replace(/[\s\p{P}\p{S}]+/gu, "");
  return stripped || trimmed;
}

const CARE_TOPIC_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh-CN", { granularity: "word" })
    : null;

const CARE_GENERIC_MULTI_STOP_WORDS = [
  "轻声回访", "轻声问候", "轻声", "轻轻", "温柔", "回访", "问候", "问问", "问下", "聊聊", "聊一聊", "聊下",
  "谈谈", "说说", "说下", "看看", "看下", "稍微", "顺便", "记得", "提醒", "关心", "关怀", "跟进", "后续",
  "确认", "了解", "询问", "打听", "进展", "情况", "状态", "消息",
  "今天", "今晚", "今早", "今儿", "明天", "明晚", "明早", "后天", "昨天", "昨晚", "周末", "最近",
  "早上", "上午", "中午", "下午", "傍晚", "晚上", "夜里", "深夜", "凌晨",
  "等会儿", "等会", "待会儿", "待会", "一会儿", "一会", "一下", "一下子", "到时候", "时候",
  "怎么样", "怎么", "怎样", "如何", "好不好", "行不行", "可以吗", "顺不顺利", "顺利吗",
  "开心吗", "累不累", "疼不疼", "甜不甜", "香不香", "好吃吗", "好看吗", "好玩吗",
  "主人", "用户", "自己", "对方", "我们", "你们", "他们", "她们", "咱们",
  "静默结束", "静默期", "静默", "冷却期", "冷却中", "冷却",
  "cooldown_active", "cooldown", "idle_wakeup", "defer_elapsed", "wakeup", "idle", "active",
  "准备", "打算", "想要", "希望", "应该", "已经", "还没", "还是", "或者", "以及", "关于", "如果", "的话",
  "可以", "能不能", "要不要", "有没有", "是不是", "做得", "弄得", "搞得", "好了吗", "结束了吗", "开始了吗",
].sort((a, b) => b.length - a.length);

const CARE_GENERIC_SINGLE_STOP_WORDS = new Set([
  "问", "聊", "等", "说", "要", "做", "弄", "搞", "在", "的", "地", "得", "了", "着", "过",
  "吗", "呢", "啊", "呀", "吧", "哦", "嘛", "和", "与", "跟", "或", "及",
  "去", "来", "看", "想", "会", "能", "把", "被", "给", "让", "对", "向", "从", "到", "为",
  "也", "都", "还", "就", "再", "又", "很", "太", "真", "好", "这", "那", "每", "某", "后", "前", "中", "时", "下", "小", "大", "点",
]);

const CARE_SYSTEM_COOLDOWN_NOISE_RE =
  /静默结束|静默期|冷却期|冷却中|cooldown_active|cooldown|idle_wakeup|defer_elapsed/i;

function extractCareTopicTerms(title: string, summary = ""): Set<string> {
  const terms = new Set<string>();
  for (const part of [title, summary]) {
    if (!part) continue;
    let s = part.toLowerCase();
    for (const stop of CARE_GENERIC_MULTI_STOP_WORDS) {
      if (s.includes(stop)) {
        s = s.split(stop).join(" ");
      }
    }
    const chunks = s.split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
    for (const chunk of chunks) {
      const words = CARE_TOPIC_SEGMENTER
        ? [...CARE_TOPIC_SEGMENTER.segment(chunk)].filter((x) => x.isWordLike).map((x) => x.segment)
        : [chunk];
      let singleRun = "";
      let fullRun = "";
      const flushSingle = () => {
        if (singleRun.length >= 2) {
          terms.add(singleRun);
          for (let i = 0; i <= singleRun.length - 2; i += 1) {
            terms.add(singleRun.slice(i, i + 2));
          }
        }
        singleRun = "";
      };
      const flushFull = () => {
        if (fullRun.length >= 2) {
          terms.add(fullRun);
        }
        fullRun = "";
      };
      for (const w of words) {
        if (w.length === 1 && CARE_GENERIC_SINGLE_STOP_WORDS.has(w)) {
          flushSingle();
          flushFull();
          continue;
        }
        if (/^[a-z0-9_]+$/.test(w)) {
          flushSingle();
          flushFull();
          if (w.length >= 2) terms.add(w);
          continue;
        }
        if (w.length >= 2) {
          flushSingle();
          terms.add(w);
          fullRun += w;
        } else {
          singleRun += w;
          fullRun += w;
        }
      }
      flushSingle();
      flushFull();
    }
  }
  return terms;
}

function areCareLoopsSemanticallyRelated(
  a: { title: string; summary: string },
  b: { title: string; summary: string },
): boolean {
  const aAllTerms = extractCareTopicTerms(a.title, a.summary);
  const bAllTerms = extractCareTopicTerms(b.title, b.summary);
  if (aAllTerms.size === 0 || bAllTerms.size === 0) return false;

  let sharedAll = 0;
  for (const term of aAllTerms) {
    if (bAllTerms.has(term)) sharedAll += 1;
  }
  if (sharedAll === 0) return false;

  const overlapAll = sharedAll / Math.min(aAllTerms.size, bAllTerms.size);
  if (overlapAll >= 0.6) return true;

  const aTitleTerms = extractCareTopicTerms(a.title);
  const bTitleTerms = extractCareTopicTerms(b.title);
  let titleAinB = 0;
  if (aTitleTerms.size > 0) {
    let hit = 0;
    for (const term of aTitleTerms) {
      if (bAllTerms.has(term)) hit += 1;
    }
    titleAinB = hit / aTitleTerms.size;
  }
  let titleBinA = 0;
  if (bTitleTerms.size > 0) {
    let hit = 0;
    for (const term of bTitleTerms) {
      if (aAllTerms.has(term)) hit += 1;
    }
    titleBinA = hit / bTitleTerms.size;
  }

  if (titleAinB >= 0.8 && titleBinA >= 0.8) return true;
  if (Math.max(titleAinB, titleBinA) >= 0.75 && overlapAll >= 0.4) return true;
  return false;
}

function mapLoopRow(row: any): OpenLoopRecord {
  const loopKind: OpenLoopKind =
    row.loop_kind === "action_commitment" ? "action_commitment" : "care_followup";
  return {
    id: String(row.id),
    title: String(row.title),
    summary: String(row.summary),
    scope: String(row.scope),
    world: String(row.world),
    channelId: String(row.channel_id),
    status: row.status as OpenLoopStatus,
    dueAtMs: typeof row.due_at_ms === "number" ? row.due_at_ms : null,
    sourceRef: String(row.source_ref),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    followUpCount: Number(row.follow_up_count || 0),
    lastFollowedUpAtMs:
      typeof row.last_followed_up_at_ms === "number" ? row.last_followed_up_at_ms : null,
    loopKind,
    targetDayDate: typeof row.target_day_date === "string" ? row.target_day_date : null,
    placeHint: typeof row.place_hint === "string" ? row.place_hint : null,
    actionHint: typeof row.action_hint === "string" ? row.action_hint : null,
    notifyOnComplete: Number(row.notify_on_complete || 0) === 1,
    dedupKey: typeof row.dedup_key === "string" ? row.dedup_key : null,
    fulfilledEventId: typeof row.fulfilled_event_id === "string" ? row.fulfilled_event_id : null,
    fulfilledAtMs: typeof row.fulfilled_at_ms === "number" ? row.fulfilled_at_ms : null,
    fulfilledSummary: typeof row.fulfilled_summary === "string" ? row.fulfilled_summary : null,
    commitmentSpecJson:
      typeof row.commitment_spec_json === "string" ? row.commitment_spec_json : null,
    verificationStatus:
      row.verification_status === "verified_spec" ||
      row.verification_status === "unverifiable_legacy" ||
      row.verification_status === "blocked"
        ? (row.verification_status as CommitmentVerificationStatus)
        : null,
    partialStateJson:
      typeof row.partial_state_json === "string" ? row.partial_state_json : null,
    sourceTurnId:
      typeof row.source_turn_id === "string" ? row.source_turn_id : null,
  };
}

function mapJournalRow(row: any): DreamJournalEntry {
  return {
    id: String(row.id),
    createdAtMs: Number(row.created_at_ms),
    kind: row.kind as DreamJournalKind,
    scope: String(row.scope),
    mood: String(row.mood),
    title: String(row.title),
    content: String(row.content),
    relatedLoopId: typeof row.related_loop_id === "string" ? row.related_loop_id : null,
    delivered: Number(row.delivered) === 1,
    surfacedAtMs: typeof row.surfaced_at_ms === "number" ? row.surfaced_at_ms : null,
  };
}

export interface RouteKey {
  world: string;
  channelId: string;
  scope: string;
}

export interface ActivityDeliveryStats {
  /** Persona-wide proactive deliveries in `[dayStartMs, dayEndMs)`. */
  personaSentTodayCount: number;
  /** Most recent proactive delivery timestamp on `targetRoute` (or null). */
  targetLastSentAtMs: number | null;
  /** Consecutive deliveries on `targetRoute` strictly after `targetRoute`'s last qualified inbound. */
  targetUnansweredStreak: number;
  /** Last qualified user inbound timestamp on `targetRoute` (strictly per-route). */
  targetLastInboundAtMs: number | null;
  /** Monotonic inbound sequence counter on `targetRoute` (used to detect inbound arriving mid-tick). */
  targetInboundSeq: number;
  /** Most recently active route across the persona. */
  lastActiveRoute: RouteKey | null;
}

function queryDeliveryStatsOnDb(
  db: DatabaseSync,
  dayStartMs: number,
  dayEndMs: number,
  explicitRoute?: RouteKey,
): ActivityDeliveryStats {
  const todayRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM proactive_deliveries WHERE sent_at_ms >= ? AND sent_at_ms < ?`,
    )
    .get(dayStartMs, dayEndMs) as { cnt: number };

  const latestRouteRow = db
    .prepare(
      `SELECT world, channel_id, scope, last_inbound_at_ms, inbound_seq
       FROM route_inbound_watermarks
       ORDER BY last_inbound_at_ms DESC
       LIMIT 1`,
    )
    .get() as
    | {
        world: string;
        channel_id: string;
        scope: string;
        last_inbound_at_ms: number;
        inbound_seq: number;
      }
    | undefined;

  const lastActiveRoute: RouteKey | null = latestRouteRow
    ? {
        world: String(latestRouteRow.world),
        channelId: String(latestRouteRow.channel_id),
        scope: String(latestRouteRow.scope),
      }
    : null;

  const target = explicitRoute || lastActiveRoute;
  if (!target) {
    return {
      personaSentTodayCount: Number(todayRow?.cnt ?? 0),
      targetLastSentAtMs: null,
      targetUnansweredStreak: 0,
      targetLastInboundAtMs: null,
      targetInboundSeq: 0,
      lastActiveRoute: null,
    };
  }

  const wmRow = db
    .prepare(
      `SELECT last_inbound_at_ms, inbound_seq
       FROM route_inbound_watermarks
       WHERE world = ? AND channel_id = ? AND scope = ?`,
    )
    .get(target.world, target.channelId, target.scope) as
    | { last_inbound_at_ms: number; inbound_seq: number }
    | undefined;

  const targetLastInboundAtMs = wmRow ? Number(wmRow.last_inbound_at_ms) : null;
  const targetInboundSeq = wmRow ? Number(wmRow.inbound_seq) : 0;

  const lastSentRow = db
    .prepare(
      `SELECT MAX(sent_at_ms) AS max_sent
       FROM proactive_deliveries
       WHERE world = ? AND channel_id = ? AND scope = ?`,
    )
    .get(target.world, target.channelId, target.scope) as { max_sent: number | null };

  const streakRow = (
    targetLastInboundAtMs !== null
      ? db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM proactive_deliveries
             WHERE world = ? AND channel_id = ? AND scope = ? AND sent_at_ms > ?`,
          )
          .get(target.world, target.channelId, target.scope, targetLastInboundAtMs)
      : db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM proactive_deliveries
             WHERE world = ? AND channel_id = ? AND scope = ?`,
          )
          .get(target.world, target.channelId, target.scope)
  ) as { cnt: number };

  return {
    personaSentTodayCount: Number(todayRow?.cnt ?? 0),
    targetLastSentAtMs:
      typeof lastSentRow?.max_sent === "number" ? Number(lastSentRow.max_sent) : null,
    targetUnansweredStreak: Number(streakRow?.cnt ?? 0),
    targetLastInboundAtMs,
    targetInboundSeq,
    lastActiveRoute,
  };
}

export class EmaActivityStore {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = openActivitiesDb(dbPath);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("EmaActivityStore is closed.");
    }
  }

  upsertOpenLoop(input: {
    id?: string;
    title: string;
    summary: string;
    scope: string;
    world: string;
    channelId: string;
    dueAtMs?: number | null;
    sourceRef: string;
    nowMs?: number;
    loopKind?: OpenLoopKind;
    targetDayDate?: string | null;
    placeHint?: string | null;
    actionHint?: string | null;
    notifyOnComplete?: boolean;
    dedupKey?: string | null;
    commitmentSpecJson?: string | null;
    verificationStatus?: CommitmentVerificationStatus | null;
    partialStateJson?: string | null;
    sourceTurnId?: string | null;
  }): OpenLoopRecord {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    const normalizedTitle = input.title.trim().slice(0, 120);
    const loopKind: OpenLoopKind =
      input.loopKind === "action_commitment" ? "action_commitment" : "care_followup";
    // Include sourceRef in deterministic ID so same-title NEW events don't collide with resolved ones,
    // while replaying the exact same D_0 sourceRef remains strictly idempotent!
    const id =
      input.id?.trim() ||
      `loop_${crypto
        .createHash("sha256")
        .update(`${input.world}|${input.channelId}|${input.scope}|${input.sourceRef}|${normalizedTitle.toLowerCase()}`)
        .digest("hex")
        .slice(0, 12)}`;

    const existing = this.db.prepare(`SELECT scope, world, channel_id FROM open_loops WHERE id = ?`).get(id) as
      | { scope: string; world: string; channel_id: string }
      | undefined;
    if (
      existing &&
      (existing.scope !== input.scope ||
        existing.world !== input.world ||
        existing.channel_id !== input.channelId)
    ) {
      throw new Error(
        `OpenLoop ID "${id}" belongs to a different route (${existing.world}/${existing.channel_id}/${existing.scope}).`,
      );
    }

    const targetDayDate =
      typeof input.targetDayDate === "string" && input.targetDayDate.trim()
        ? input.targetDayDate.trim().slice(0, 32)
        : null;
    const placeHint =
      typeof input.placeHint === "string" && input.placeHint.trim()
        ? input.placeHint.trim().slice(0, 80)
        : null;
    const actionHint =
      typeof input.actionHint === "string" && input.actionHint.trim()
        ? input.actionHint.trim().slice(0, 120)
        : null;
    const notifyOnComplete = input.notifyOnComplete ? 1 : 0;
    const dedupKey =
      typeof input.dedupKey === "string" && input.dedupKey.trim()
        ? input.dedupKey.trim().toLowerCase().slice(0, 120)
        : null;
    const commitmentSpecJson =
      typeof input.commitmentSpecJson === "string" && input.commitmentSpecJson.trim()
        ? input.commitmentSpecJson.trim()
        : null;
    const verificationStatus = input.verificationStatus ?? null;
    const partialStateJson =
      typeof input.partialStateJson === "string" && input.partialStateJson.trim()
        ? input.partialStateJson.trim()
        : null;
    const sourceTurnId =
      typeof input.sourceTurnId === "string" && input.sourceTurnId.trim()
        ? input.sourceTurnId.trim().slice(0, 120)
        : null;

    this.db
      .prepare(`
        INSERT INTO open_loops (
          id, title, summary, scope, world, channel_id, status, due_at_ms,
          source_ref, created_at_ms, updated_at_ms, follow_up_count, last_followed_up_at_ms,
          loop_kind, target_day_date, place_hint, action_hint, notify_on_complete, dedup_key,
          commitment_spec_json, verification_status, partial_state_json, source_turn_id
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          summary = excluded.summary,
          due_at_ms = COALESCE(excluded.due_at_ms, open_loops.due_at_ms),
          source_ref = excluded.source_ref,
          updated_at_ms = excluded.updated_at_ms,
          loop_kind = excluded.loop_kind,
          target_day_date = COALESCE(excluded.target_day_date, open_loops.target_day_date),
          place_hint = COALESCE(excluded.place_hint, open_loops.place_hint),
          action_hint = COALESCE(excluded.action_hint, open_loops.action_hint),
          notify_on_complete = CASE
            WHEN excluded.notify_on_complete = 1 THEN 1
            ELSE open_loops.notify_on_complete
          END,
          dedup_key = COALESCE(excluded.dedup_key, open_loops.dedup_key),
          commitment_spec_json = COALESCE(excluded.commitment_spec_json, open_loops.commitment_spec_json),
          verification_status = COALESCE(excluded.verification_status, open_loops.verification_status),
          partial_state_json = COALESCE(excluded.partial_state_json, open_loops.partial_state_json),
          source_turn_id = COALESCE(excluded.source_turn_id, open_loops.source_turn_id)
      `)
      .run(
        id,
        normalizedTitle,
        input.summary.trim().slice(0, 500),
        input.scope,
        input.world,
        input.channelId,
        input.dueAtMs ?? null,
        input.sourceRef,
        nowMs,
        nowMs,
        loopKind,
        targetDayDate,
        placeHint,
        actionHint,
        notifyOnComplete,
        dedupKey,
        commitmentSpecJson,
        verificationStatus,
        partialStateJson,
        sourceTurnId,
      );

    const row = this.db.prepare(`SELECT * FROM open_loops WHERE id = ?`).get(id);
    return mapLoopRow(row);
  }

  /**
   * Atomically applies a D_0 batch's Open-Loop resolutions and extractions in ONE transaction,
   * deduplicated by `batchKey` (`${sourceRef}|${scope}`) so retries never double-apply.
   */
  applyD0OpenLoopDelta(params: {
    batchKey: string;
    world: string;
    channelId: string;
    scope: string;
    sourceRef: string;
    eventTimestampMs: number;
    timeZone?: string;
    updates?: ReadonlyArray<{ loopId: string; summary?: string; dueInMinutes?: number }>;
    extracted: ReadonlyArray<{
      title: string;
      summary: string;
      dueInMinutes?: number;
      loopKind?: OpenLoopKind;
      dayOffset?: number;
      targetDayDate?: string | null;
      placeHint?: string | null;
      actionHint?: string | null;
      notifyOnComplete?: boolean;
      dedupKey?: string | null;
      timeZone?: string;
      commitmentSpecJson?: string | null;
      verificationStatus?: CommitmentVerificationStatus | null;
      sourceTurnId?: string | null;
    }>;
    resolvedLoopIds: ReadonlyArray<string>;
  }): { applied: boolean; upsertedCount: number; resolvedCount: number } {
    this.assertOpen();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const already = this.db
        .prepare(`SELECT 1 FROM d0_applied_batches WHERE batch_key = ?`)
        .get(params.batchKey);
      if (already) {
        this.db.exec("COMMIT");
        return { applied: false, upsertedCount: 0, resolvedCount: 0 };
      }

      let resolvedCount = 0;
      const resolveStmt = this.db.prepare(`
        UPDATE open_loops
        SET status = 'resolved', updated_at_ms = ?
        WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
          AND (
            COALESCE(loop_kind, 'care_followup') != 'action_commitment'
            OR (
              fulfilled_at_ms IS NOT NULL
              AND COALESCE(verification_status, '') NOT IN ('unverifiable_legacy', 'blocked')
            )
          )
      `);
      for (const loopId of params.resolvedLoopIds) {
        const res = resolveStmt.run(
          params.eventTimestampMs,
          loopId,
          params.world,
          params.channelId,
          params.scope,
        );
        if (Number(res.changes) > 0) resolvedCount += 1;
      }

      let upsertedCount = 0;
      if (params.updates && params.updates.length > 0) {
        const updateByIdStmt = this.db.prepare(`
          UPDATE open_loops
          SET summary = COALESCE(?, summary),
              due_at_ms = COALESCE(?, due_at_ms),
              source_ref = ?,
              updated_at_ms = ?
          WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
        `);
        for (const upd of params.updates) {
          const loopId = typeof upd.loopId === "string" ? upd.loopId.trim() : "";
          if (!loopId) continue;
          const cleanSummary =
            typeof upd.summary === "string" && upd.summary.trim()
              ? upd.summary.trim().slice(0, 500)
              : null;
          const hasDueMinutes =
            typeof upd.dueInMinutes === "number" &&
            Number.isFinite(upd.dueInMinutes) &&
            upd.dueInMinutes > 0;
          const dueAtMs = hasDueMinutes
            ? params.eventTimestampMs + upd.dueInMinutes! * 60_000
            : null;
          const res = updateByIdStmt.run(
            cleanSummary,
            dueAtMs,
            params.sourceRef,
            params.eventTimestampMs,
            loopId,
            params.world,
            params.channelId,
            params.scope,
          );
          if (Number(res.changes) > 0) upsertedCount += 1;
        }
      }

      const selectActiveRouteLoops = this.db.prepare(`
        SELECT id, title, summary, loop_kind, dedup_key, due_at_ms, notify_on_complete
        FROM open_loops
        WHERE world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
        ORDER BY updated_at_ms DESC, created_at_ms DESC, rowid DESC
      `);
      const updateDedupLoop = this.db.prepare(`
        UPDATE open_loops
        SET title = ?,
            summary = ?,
            due_at_ms = ?,
            target_day_date = COALESCE(?, target_day_date),
            place_hint = COALESCE(?, place_hint),
            action_hint = COALESCE(?, action_hint),
            notify_on_complete = ?,
            dedup_key = ?,
            loop_kind = ?,
            source_ref = ?,
            updated_at_ms = ?
        WHERE id = ?
      `);

      let insertedCareFollowup = false;
      for (const draft of params.extracted) {
        const cleanTitle = typeof draft.title === "string" ? draft.title.trim().slice(0, 120) : "";
        const cleanSummary = typeof draft.summary === "string" ? draft.summary.trim().slice(0, 500) : "";
        if (!cleanTitle || !cleanSummary) continue;

        const loopKind: OpenLoopKind =
          draft.loopKind === "action_commitment" ? "action_commitment" : "care_followup";
        const hasExplicitDueMinutes =
          typeof draft.dueInMinutes === "number" &&
          Number.isFinite(draft.dueInMinutes) &&
          draft.dueInMinutes > 0;
        const dueAtMs =
          hasExplicitDueMinutes
            ? params.eventTimestampMs + draft.dueInMinutes! * 60_000
            : null;

        const effectiveTimeZone =
          (typeof draft.timeZone === "string" && draft.timeZone.trim()) ||
          (typeof params.timeZone === "string" && params.timeZone.trim()) ||
          "Asia/Shanghai";

        let targetDayDate: string | null = null;
        if (
          typeof draft.dayOffset === "number" &&
          Number.isFinite(draft.dayOffset) &&
          draft.dayOffset >= 0 &&
          draft.dayOffset <= 14
        ) {
          const offsetDays = Math.floor(draft.dayOffset);
          targetDayDate = getLocalTimeParts(
            params.eventTimestampMs + offsetDays * 86_400_000,
            effectiveTimeZone,
          ).localTimeText.slice(0, 10);
        } else if (
          typeof draft.targetDayDate === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(draft.targetDayDate.trim())
        ) {
          targetDayDate = draft.targetDayDate.trim();
        }

        const placeHint =
          typeof draft.placeHint === "string" && draft.placeHint.trim()
            ? draft.placeHint.trim().slice(0, 80)
            : null;
        const actionHint =
          typeof draft.actionHint === "string" && draft.actionHint.trim()
            ? draft.actionHint.trim().slice(0, 120)
            : null;
        const normalizedTitleKey = normalizeLoopTitle(cleanTitle);
        const effectiveDedupKey =
          typeof draft.dedupKey === "string" && draft.dedupKey.trim()
            ? draft.dedupKey.trim().toLowerCase().slice(0, 120)
            : `${loopKind}:${normalizedTitleKey}`;

        const activeRows = selectActiveRouteLoops.all(
          params.world,
          params.channelId,
          params.scope,
        ) as Array<{
          id: string;
          title: string;
          summary: string;
          loop_kind: string | null;
          dedup_key: string | null;
          due_at_ms: number | null;
          notify_on_complete: number | null;
        }>;
        const rowKindOf = (r: { loop_kind: string | null }): OpenLoopKind =>
          r.loop_kind === "action_commitment" ? "action_commitment" : "care_followup";

        const matched =
          activeRows.find((r) => r.dedup_key && r.dedup_key === effectiveDedupKey) ??
          (normalizedTitleKey
            ? activeRows.find(
                (r) =>
                  rowKindOf(r) === loopKind &&
                  normalizeLoopTitle(String(r.title || "")) === normalizedTitleKey,
              )
            : undefined) ??
          (loopKind === "care_followup"
            ? activeRows.find(
                (r) =>
                  rowKindOf(r) === "care_followup" &&
                  areCareLoopsSemanticallyRelated(
                    { title: cleanTitle, summary: cleanSummary },
                    { title: String(r.title || ""), summary: String(r.summary || "") },
                  ),
              )
            : undefined);

        if (matched) {
          const nextDueAtMs = hasExplicitDueMinutes
            ? dueAtMs
            : loopKind === "action_commitment"
              ? null
              : typeof matched.due_at_ms === "number"
                ? matched.due_at_ms
                : null;
          const nextNotify =
            typeof draft.notifyOnComplete === "boolean"
              ? draft.notifyOnComplete
                ? 1
                : 0
              : Number(matched.notify_on_complete || 0);
          updateDedupLoop.run(
            cleanTitle,
            cleanSummary,
            nextDueAtMs,
            targetDayDate,
            placeHint,
            actionHint,
            nextNotify,
            effectiveDedupKey,
            loopKind,
            params.sourceRef,
            params.eventTimestampMs,
            matched.id,
          );
        } else {
          // Bind the spec to the durable loop, not a suggested or model-generated ID.
          const loopId = `loop_${crypto.randomBytes(6).toString("hex")}`;
          let boundSpec: string | null = null;
          if (draft.commitmentSpecJson) {
            try {
              const spec = JSON.parse(draft.commitmentSpecJson) as CommitmentSpec;
              if (spec?.actorId && targetDayDate) {
                boundSpec = JSON.stringify({ ...spec, commitmentId: loopId, targetDayDate });
              }
            } catch { /* A malformed spec must never become an executable legacy fallback. */ }
          }
          this.upsertOpenLoop({
            id: loopId,
            title: cleanTitle,
            summary: cleanSummary,
            scope: params.scope,
            world: params.world,
            channelId: params.channelId,
            dueAtMs,
            sourceRef: params.sourceRef,
            nowMs: params.eventTimestampMs,
            loopKind,
            targetDayDate,
            placeHint,
            actionHint,
            notifyOnComplete: Boolean(draft.notifyOnComplete),
            dedupKey: effectiveDedupKey,
            commitmentSpecJson: boundSpec,
            verificationStatus: draft.commitmentSpecJson && !boundSpec ? "blocked" : draft.verificationStatus ?? null,
            sourceTurnId: draft.sourceTurnId ?? null,
          });
          if (loopKind === "care_followup") {
            insertedCareFollowup = true;
          }
        }
        upsertedCount += 1;
      }

      if (insertedCareFollowup) {
        const activeCareRows = this.db
          .prepare(`
            SELECT id
            FROM open_loops
            WHERE world = ? AND channel_id = ? AND scope = ?
              AND status IN ('open', 'followed_up')
              AND COALESCE(loop_kind, 'care_followup') != 'action_commitment'
            ORDER BY updated_at_ms DESC, created_at_ms DESC, rowid DESC
          `)
          .all(params.world, params.channelId, params.scope) as Array<{ id: string }>;
        if (activeCareRows.length > 5) {
          const expireExcessStmt = this.db.prepare(`
            UPDATE open_loops
            SET status = 'expired', updated_at_ms = ?
            WHERE id = ? AND status IN ('open', 'followed_up')
              AND COALESCE(loop_kind, 'care_followup') != 'action_commitment'
          `);
          for (const excess of activeCareRows.slice(5)) {
            expireExcessStmt.run(params.eventTimestampMs, excess.id);
          }
        }
      }

      this.db
        .prepare(`INSERT INTO d0_applied_batches (batch_key, applied_at_ms) VALUES (?, ?)`)
        .run(params.batchKey, Date.now());
      this.db.exec("COMMIT");
      return { applied: true, upsertedCount, resolvedCount };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getOpenLoop(id: string): OpenLoopRecord | null {
    this.assertOpen();
    const row = this.db.prepare(`SELECT * FROM open_loops WHERE id = ?`).get(id);
    return row ? mapLoopRow(row) : null;
  }

  countOpenLoops(statuses: ReadonlyArray<OpenLoopStatus> = ["open", "followed_up"]): number {
    this.assertOpen();
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM open_loops WHERE status IN (${statuses.map(() => "?").join(",")})`)
      .get(...statuses) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  countJournalEntries(): number {
    this.assertOpen();
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  /**
   * Lists genuinely due loops (`due_at_ms IS NOT NULL AND due_at_ms <= dueBeforeMs`) separately
   * from undated/upcoming loops so old undated loops can never crowd out due hooks.
   */
  listDueOpenLoops(params: {
    world: string;
    channelId: string;
    scope: string;
    dueBeforeMs: number;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const limit = Math.max(1, Math.min(100, params.limit ?? 10));
    const rows = this.db
      .prepare(`
        SELECT * FROM open_loops
        WHERE status IN ('open', 'followed_up')
          AND world = ? AND channel_id = ? AND scope = ?
          AND due_at_ms IS NOT NULL AND due_at_ms <= ?
        ORDER BY due_at_ms ASC
        LIMIT ?
      `)
      .all(params.world, params.channelId, params.scope, params.dueBeforeMs, limit);
    return rows.map(mapLoopRow);
  }

  listUpcomingOpenLoops(params: {
    world: string;
    channelId: string;
    scope: string;
    dueAfterMs: number;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const limit = Math.max(1, Math.min(100, params.limit ?? 10));
    const rows = this.db
      .prepare(`
        SELECT * FROM open_loops
        WHERE status IN ('open', 'followed_up')
          AND world = ? AND channel_id = ? AND scope = ?
          AND (due_at_ms IS NULL OR due_at_ms > ?)
        ORDER BY CASE WHEN due_at_ms IS NULL THEN 1 ELSE 0 END ASC,
                 COALESCE(due_at_ms, created_at_ms) ASC
        LIMIT ?
      `)
      .all(params.world, params.channelId, params.scope, params.dueAfterMs, limit);
    return rows.map(mapLoopRow);
  }

  listOpenLoops(filter?: {
    statuses?: ReadonlyArray<OpenLoopStatus>;
    scope?: string;
    world?: string;
    channelId?: string;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const clauses: string[] = [];
    const params: any[] = [];
    if (filter?.statuses && filter.statuses.length > 0) {
      clauses.push(`status IN (${filter.statuses.map(() => "?").join(",")})`);
      params.push(...filter.statuses);
    }
    if (filter?.world) {
      clauses.push(`world = ?`);
      params.push(filter.world);
    }
    if (filter?.channelId) {
      clauses.push(`channel_id = ?`);
      params.push(filter.channelId);
    }
    if (filter?.scope) {
      clauses.push(`scope = ?`);
      params.push(filter.scope);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(200, filter?.limit ?? 50));
    const rows = this.db
      .prepare(
        `SELECT * FROM open_loops ${where} ORDER BY COALESCE(due_at_ms, created_at_ms) ASC LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map(mapLoopRow);
  }

  resolveOpenLoop(id: string, route: RouteKey, nowMs = Date.now()): boolean {
    this.assertOpen();
    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET status = 'resolved', updated_at_ms = ?
        WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
      `)
      .run(nowMs, id, route.world, route.channelId, route.scope);
    return Number(res.changes) > 0;
  }

  /**
   * Owner-initiated resolution or dismissal from Studio ArchiveView.
   * Distinguishes updated / already-same-terminal (idempotent) / conflict-opposite-terminal / not-found.
   */
  setOpenLoopTerminalStatusById(
    id: string,
    status: "resolved" | "expired",
    nowMs = Date.now(),
  ): "updated" | "already_same" | "conflict_terminal" | "not_found" {
    this.assertOpen();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare(`SELECT status FROM open_loops WHERE id = ?`)
        .get(id) as { status?: string } | undefined;
      if (!existing) {
        this.db.exec("COMMIT");
        return "not_found";
      }
      if (existing.status === status) {
        this.db.exec("COMMIT");
        return "already_same";
      }
      if (existing.status !== "open" && existing.status !== "followed_up") {
        this.db.exec("COMMIT");
        return "conflict_terminal";
      }
      this.db
        .prepare(`
          UPDATE open_loops
          SET status = ?, updated_at_ms = ?
          WHERE id = ? AND status IN ('open', 'followed_up')
        `)
        .run(status, nowMs, id);
      this.db.exec("COMMIT");
      return "updated";
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  expireStaleOpenLoops(nowMs = Date.now(), maxOpenAgeMs = 14 * 24 * 3600_000): number {
    this.assertOpen();
    const cutoff = nowMs - maxOpenAgeMs;
    const overdueCutoff = nowMs - 48 * 3600_000;
    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET status = 'expired', updated_at_ms = ?
        WHERE status IN ('open', 'followed_up')
          AND (
            (due_at_ms IS NOT NULL AND due_at_ms < ?)
            OR (due_at_ms IS NULL AND updated_at_ms < ?)
          )
      `)
      .run(nowMs, overdueCutoff, cutoff);
    return Number(res.changes);
  }

  listActionCommitments(options?: {
    targetDayDate?: string;
    statuses?: OpenLoopStatus[];
    includeUndated?: boolean;
    onlyFulfilled?: boolean;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const clauses: string[] = [`loop_kind = 'action_commitment'`];
    const params: any[] = [];

    if (options?.statuses && options.statuses.length > 0) {
      clauses.push(`status IN (${options.statuses.map(() => "?").join(",")})`);
      params.push(...options.statuses);
    } else if (!options?.onlyFulfilled) {
      clauses.push(`status IN ('open', 'followed_up')`);
    }

    if (options?.targetDayDate) {
      if (options.includeUndated) {
        clauses.push(`(target_day_date = ? OR target_day_date IS NULL)`);
        params.push(options.targetDayDate);
      } else {
        clauses.push(`target_day_date = ?`);
        params.push(options.targetDayDate);
      }
    } else if (options?.includeUndated === false) {
      clauses.push(`target_day_date IS NOT NULL`);
    }

    if (options?.onlyFulfilled) {
      clauses.push(`fulfilled_at_ms IS NOT NULL`);
    }

    const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 50)));
    const rows = this.db
      .prepare(`
        SELECT * FROM open_loops
        WHERE ${clauses.join(" AND ")}
        ORDER BY CASE WHEN target_day_date IS NULL THEN 1 ELSE 0 END ASC,
                 COALESCE(target_day_date, '') ASC,
                 created_at_ms ASC
        LIMIT ?
      `)
      .all(...params, limit);
    return rows.map(mapLoopRow);
  }

  recordCommitmentPartialState(
    loopId: string,
    partialState: unknown,
    nowMs = Date.now(),
  ): boolean {
    this.assertOpen();
    const serialized =
      typeof partialState === "string"
        ? partialState
        : JSON.stringify(partialState ?? null);
    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET partial_state_json = ?,
            updated_at_ms = ?
        WHERE id = ?
          AND loop_kind = 'action_commitment'
          AND status IN ('open', 'followed_up')
      `)
      .run(serialized, nowMs, loopId);
    return Number(res.changes) > 0;
  }

  markCommitmentFulfilled(
    loopId: string,
    params: {
      eventId?: string | null;
      summary?: string | null;
      nowMs?: number;
      evidences?: ReadonlyArray<EffectEvidence>;
      spec?: CommitmentSpec | null;
    },
  ): boolean {
    this.assertOpen();
    const nowMs = params.nowMs ?? Date.now();
    const row = this.db
      .prepare(`SELECT * FROM open_loops WHERE id = ?`)
      .get(loopId) as Record<string, unknown> | undefined;
    if (!row) return false;
    const status = String(row.status || "");
    if (status !== "open" && status !== "followed_up") return false;

    const loop = mapLoopRow(row);
    if (
      loop.verificationStatus === "unverifiable_legacy" ||
      loop.verificationStatus === "blocked"
    ) {
      return false;
    }

    let eventId =
      typeof params.eventId === "string" && params.eventId.trim()
        ? params.eventId.trim().slice(0, 120)
        : null;
    const summary =
      typeof params.summary === "string" && params.summary.trim()
        ? params.summary.trim().slice(0, 500)
        : null;

    if (loop.loopKind === "care_followup") {
      const res = this.db
        .prepare(`
          UPDATE open_loops
          SET fulfilled_event_id = ?,
              fulfilled_at_ms = ?,
              fulfilled_summary = ?,
              status = 'followed_up',
              updated_at_ms = ?
          WHERE id = ?
            AND status IN ('open', 'followed_up')
        `)
        .run(eventId, nowMs, summary, nowMs, loopId);
      return Number(res.changes) > 0;
    }

    // Structured action_commitment MUST pass matchCommitmentRequiredEffects with real EffectEvidence.
    let spec: CommitmentSpec | null = params.spec ?? null;
    // The persisted obligation wins over any caller-supplied substitute.
    if (loop.commitmentSpecJson) {
      try {
        spec = JSON.parse(loop.commitmentSpecJson) as CommitmentSpec;
        if (!spec || spec.commitmentId !== loopId || (loop.targetDayDate && loop.targetDayDate !== spec.targetDayDate)) return false;
      } catch {
        return false;
      }
    }

    let nextVerificationStatus: CommitmentVerificationStatus | null =
      loop.verificationStatus ?? null;
    if (spec) {
      const evidences = params.evidences ?? [];
      if (spec.commitmentId !== loopId || evidences.length === 0) {
        return false;
      }
      const match = matchCommitmentRequiredEffects(spec, evidences);
      if (!match.matched) {
        if (match.verificationStatus === "unverifiable_legacy") {
          this.db
            .prepare(
              `UPDATE open_loops SET verification_status = 'unverifiable_legacy', updated_at_ms = ? WHERE id = ?`,
            )
            .run(nowMs, loopId);
        } else if (match.status === "partial") {
          this.recordCommitmentPartialState(
            loopId,
            {
              matchedEffects: match.matchedEffects,
              missingEffects: match.missingEffects,
              matchedEvidenceIds: match.matchedEvidenceIds,
              updatedAtMs: nowMs,
            },
            nowMs,
          );
        }
        return false;
      }
      nextVerificationStatus = "verified_spec";
      if (eventId && !evidences.some(e => e.eventId === eventId && match.matchedEvidenceIds.includes(e.evidenceId))) return false;
      if (!eventId && match.matchedEvidenceIds.length > 0) {
        const matchedEv = evidences.find((e) =>
          match.matchedEvidenceIds.includes(e.evidenceId),
        );
        if (matchedEv?.eventId) {
          eventId = matchedEv.eventId.slice(0, 120);
        }
      }
    } else if (params.evidences !== undefined) {
      // Unstructured legacy action_commitment with explicit evidences provided: reject rest/no_action/empty
      const validEv = params.evidences.find(
        (ev) =>
          ev &&
          ev.outcome === "committed" &&
          Boolean(ev.eventId?.trim()) &&
          Boolean(ev.factToken?.trim()) &&
          ev.primitive !== "rest" &&
          ev.primitive !== "no_action" &&
          ev.actionId !== "action:rest" &&
          ev.actionId !== "action:no_action",
      );
      if (!validEv) {
        return false;
      }
      if (!eventId) {
        eventId = validEv.eventId.slice(0, 120);
      }
    } else if (!eventId) {
      return false;
    }

    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET fulfilled_event_id = ?,
            fulfilled_at_ms = ?,
            fulfilled_summary = ?,
            verification_status = COALESCE(?, verification_status),
            partial_state_json = NULL,
            status = 'followed_up',
            updated_at_ms = ?
        WHERE id = ?
          AND loop_kind = 'action_commitment'
          AND status IN ('open', 'followed_up')
          AND fulfilled_at_ms IS NULL
          AND commitment_spec_json IS ?
      `)
      .run(eventId, nowMs, summary, nextVerificationStatus, nowMs, loopId, loop.commitmentSpecJson ?? null);
    return Number(res.changes) > 0;
  }

  resolveCommitmentById(
    loopId: string,
    nowMsOrOptions:
      | number
      | { nowMs?: number; evidences?: ReadonlyArray<EffectEvidence> } = Date.now(),
  ): boolean {
    this.assertOpen();
    const nowMs =
      typeof nowMsOrOptions === "number"
        ? nowMsOrOptions
        : nowMsOrOptions?.nowMs ?? Date.now();
    const evidences =
      typeof nowMsOrOptions === "object" && nowMsOrOptions !== null
        ? nowMsOrOptions.evidences
        : undefined;

    const row = this.db
      .prepare(`SELECT * FROM open_loops WHERE id = ?`)
      .get(loopId) as Record<string, unknown> | undefined;
    if (!row) return false;
    const loop = mapLoopRow(row);
    if (loop.loopKind !== "action_commitment") return false;
    if (loop.status !== "open" && loop.status !== "followed_up") return false;
    if (
      loop.verificationStatus === "unverifiable_legacy" ||
      loop.verificationStatus === "blocked"
    ) {
      return false;
    }
    if (loop.fulfilledAtMs === null || loop.fulfilledAtMs === undefined) {
      return false;
    }
    if (loop.commitmentSpecJson && evidences !== undefined) {
      try {
        const spec = JSON.parse(loop.commitmentSpecJson) as CommitmentSpec;
        if (!matchCommitmentRequiredEffects(spec, evidences).matched) {
          return false;
        }
      } catch {
        return false;
      }
    }

    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET status = 'resolved', updated_at_ms = ?
        WHERE id = ?
          AND loop_kind = 'action_commitment'
          AND status IN ('open', 'followed_up')
          AND fulfilled_at_ms IS NOT NULL
      `)
      .run(nowMs, loopId);
    return Number(res.changes) > 0;
  }

  pruneStaleCareLoops(nowMs = Date.now(), maxCareAgeMs = 48 * 3600_000): number {
    this.assertOpen();
    const cutoff = nowMs - maxCareAgeMs;
    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET status = 'expired', updated_at_ms = ?
        WHERE status IN ('open', 'followed_up')
          AND COALESCE(loop_kind, 'care_followup') != 'action_commitment'
          AND (
            (due_at_ms IS NOT NULL AND due_at_ms < ?)
            OR (due_at_ms IS NULL AND updated_at_ms < ?)
          )
      `)
      .run(nowMs, cutoff, cutoff);
    return Number(res.changes);
  }

  /**
   * Auditable remediation for duplicate care_followup loops and system-cooldown chatter.
   * Defaults to `dryRun: true` (read-only analysis, zero writes). Never touches `action_commitment`.
   */
  remediateDuplicateCareLoops(options?: { dryRun?: boolean; nowMs?: number }): {
    dryRun: boolean;
    scannedCount: number;
    mergedCount: number;
    expiredCount: number;
    preservedCommitmentIds: string[];
    affectedIds: string[];
  } {
    this.assertOpen();
    const dryRun = options?.dryRun ?? true;
    const nowMs = options?.nowMs ?? Date.now();

    const analyze = () => {
      const rows = this.db
        .prepare(`
          SELECT id, title, summary, scope, world, channel_id, loop_kind, dedup_key, updated_at_ms, created_at_ms
          FROM open_loops
          WHERE status IN ('open', 'followed_up')
          ORDER BY updated_at_ms DESC, created_at_ms DESC, rowid DESC
        `)
        .all() as Array<{
          id: string;
          title: string;
          summary: string;
          scope: string;
          world: string;
          channel_id: string;
          loop_kind: string | null;
          dedup_key: string | null;
          updated_at_ms: number;
          created_at_ms: number;
        }>;

      const preservedCommitmentIds: string[] = [];
      const careByRoute = new Map<string, typeof rows>();

      for (const row of rows) {
        if (row.loop_kind === "action_commitment") {
          preservedCommitmentIds.push(String(row.id));
          continue;
        }
        const routeKey = `${row.world}\u0000${row.channel_id}\u0000${row.scope}`;
        const list = careByRoute.get(routeKey);
        if (list) list.push(row);
        else careByRoute.set(routeKey, [row]);
      }

      const affectedIds: string[] = [];

      for (const routeRows of careByRoute.values()) {
        // routeRows is already ordered newest-first (updated_at_ms DESC, created_at_ms DESC, rowid DESC)
        const n = routeRows.length;
        const meta = routeRows.map((r) => {
          const title = String(r.title || "");
          const summary = String(r.summary || "");
          const normTitle = normalizeLoopTitle(title);
          const dedupKey = typeof r.dedup_key === "string" && r.dedup_key.trim() ? r.dedup_key.trim() : null;
          const terms = extractCareTopicTerms(title, summary);
          const hasNoise = CARE_SYSTEM_COOLDOWN_NOISE_RE.test(`${title} ${summary}`);
          return { id: String(r.id), title, summary, normTitle, dedupKey, terms, hasNoise };
        });

        const hasNonNoiseReplacement = meta.some((m) => !m.hasNoise);
        const pureNoiseIndices = new Set<number>();
        for (let i = 0; i < n; i += 1) {
          if (meta[i].hasNoise && meta[i].terms.size === 0) {
            pureNoiseIndices.add(i);
          }
        }

        // Union-find across care loops in the same route
        const parent = Array.from({ length: n }, (_, i) => i);
        const find = (x: number): number => {
          while (parent[x] !== x) {
            parent[x] = parent[parent[x]];
            x = parent[x];
          }
          return x;
        };
        const union = (a: number, b: number) => {
          const ra = find(a);
          const rb = find(b);
          if (ra !== rb) {
            if (ra < rb) parent[rb] = ra;
            else parent[ra] = rb;
          }
        };

        for (let i = 0; i < n; i += 1) {
          for (let j = i + 1; j < n; j += 1) {
            const a = meta[i];
            const b = meta[j];
            const samePureNoise = pureNoiseIndices.has(i) && pureNoiseIndices.has(j);
            const exactDedup = Boolean(a.dedupKey && b.dedupKey && a.dedupKey === b.dedupKey);
            const sameNormTitle = Boolean(a.normTitle && b.normTitle && a.normTitle === b.normTitle);
            const semantic = areCareLoopsSemanticallyRelated(
              { title: a.title, summary: a.summary },
              { title: b.title, summary: b.summary },
            );
            if (samePureNoise || exactDedup || sameNormTitle || semantic) {
              union(i, j);
            }
          }
        }

        const clusters = new Map<number, number[]>();
        for (let i = 0; i < n; i += 1) {
          const root = find(i);
          const group = clusters.get(root);
          if (group) group.push(i);
          else clusters.set(root, [i]);
        }

        for (const indices of clusters.values()) {
          const allPureNoise = indices.every((idx) => pureNoiseIndices.has(idx));
          if (allPureNoise && hasNonNoiseReplacement) {
            for (const idx of indices) {
              affectedIds.push(meta[idx].id);
            }
            continue;
          }
          if (indices.length <= 1) continue;
          // Prefer keeping the newest non-noise row in the cluster; otherwise keep the newest row overall.
          const nonNoiseIndices = indices.filter((idx) => !meta[idx].hasNoise);
          const keeperIdx = nonNoiseIndices.length > 0 ? nonNoiseIndices[0] : indices[0];
          for (const idx of indices) {
            if (idx !== keeperIdx) {
              affectedIds.push(meta[idx].id);
            }
          }
        }
      }

      return {
        scannedCount: rows.length,
        preservedCommitmentIds,
        affectedIds,
      };
    };

    if (dryRun) {
      const result = analyze();
      return {
        dryRun: true,
        scannedCount: result.scannedCount,
        mergedCount: result.affectedIds.length,
        expiredCount: result.affectedIds.length,
        preservedCommitmentIds: result.preservedCommitmentIds,
        affectedIds: result.affectedIds,
      };
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = analyze();
      let expiredCount = 0;
      if (result.affectedIds.length > 0) {
        const expireStmt = this.db.prepare(`
          UPDATE open_loops
          SET status = 'expired', updated_at_ms = ?
          WHERE id = ?
            AND status IN ('open', 'followed_up')
            AND COALESCE(loop_kind, 'care_followup') != 'action_commitment'
        `);
        for (const id of result.affectedIds) {
          const res = expireStmt.run(nowMs, id);
          if (Number(res.changes) > 0) expiredCount += 1;
        }
      }
      this.db.exec("COMMIT");
      return {
        dryRun: false,
        scannedCount: result.scannedCount,
        mergedCount: expiredCount,
        expiredCount,
        preservedCommitmentIds: result.preservedCommitmentIds,
        affectedIds: result.affectedIds,
      };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  appendJournalEntry(input: {
    kind: DreamJournalKind;
    scope: string;
    mood: string;
    title: string;
    content: string;
    relatedLoopId?: string | null;
    delivered?: boolean;
    nowMs?: number;
  }): DreamJournalEntry {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    const id = `jrnl_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;
    this.db
      .prepare(`
        INSERT INTO dream_journal (
          id, created_at_ms, kind, scope, mood, title, content, related_loop_id, delivered, surfaced_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `)
      .run(
        id,
        nowMs,
        input.kind,
        input.scope,
        input.mood.trim().slice(0, 60) || "calm",
        input.title.trim().slice(0, 120),
        input.content.trim().slice(0, 1200),
        input.relatedLoopId ?? null,
        input.delivered ? 1 : 0,
      );
    const row = this.db.prepare(`SELECT * FROM dream_journal WHERE id = ?`).get(id);
    return mapJournalRow(row);
  }

  /**
   * Atomically records a confirmed proactive delivery ACK, updates its related Open Loop (if any),
   * and appends the corresponding delivered journal entry in ONE SQLite transaction.
   */
  commitProactiveDelivery(input: {
    intentId: string;
    world: string;
    channelId: string;
    scope: string;
    activityId: string;
    loopId?: string | null;
    momentKind?: ProactiveMomentKind | null;
    mood: string;
    title: string;
    messagePreview: string;
    diaryNote: string;
    adapterMessageId?: string | null;
    nowMs?: number;
  }): { delivery: ProactiveDeliveryRecord; journalEntry: DreamJournalEntry } {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    const deliveryId = input.intentId || `pro_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;
    const journalId = `jrnl_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          INSERT INTO proactive_deliveries (
            id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          deliveryId,
          nowMs,
          input.world,
          input.channelId,
          input.scope,
          input.activityId,
          input.loopId ?? null,
          input.momentKind ?? null,
          input.messagePreview.slice(0, 240),
          input.adapterMessageId ?? null,
        );

      if (input.loopId) {
        this.db
          .prepare(`
            UPDATE open_loops
            SET status = 'followed_up',
                follow_up_count = follow_up_count + 1,
                last_followed_up_at_ms = ?,
                updated_at_ms = ?
            WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
          `)
          .run(nowMs, nowMs, input.loopId, input.world, input.channelId, input.scope);
      }

      this.db
        .prepare(`
          INSERT INTO dream_journal (
            id, created_at_ms, kind, scope, mood, title, content, related_loop_id, delivered, surfaced_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)
        `)
        .run(
          journalId,
          nowMs,
          input.loopId ? "open_loop_note" : "activity_diary",
          input.scope,
          input.mood.trim().slice(0, 60) || "calm",
          input.title.trim().slice(0, 120),
          (input.diaryNote || input.messagePreview).trim().slice(0, 1200),
          input.loopId ?? null,
        );

      const jRow = this.db.prepare(`SELECT * FROM dream_journal WHERE id = ?`).get(journalId);
      this.db.exec("COMMIT");

      return {
        delivery: {
          id: deliveryId,
          sentAtMs: nowMs,
          world: input.world,
          channelId: input.channelId,
          scope: input.scope,
          activityId: input.activityId,
          loopId: input.loopId ?? null,
          messagePreview: input.messagePreview.slice(0, 240),
          adapterMessageId: input.adapterMessageId ?? null,
        },
        journalEntry: mapJournalRow(jRow),
      };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  listJournalEntries(filter?: {
    scope?: string;
    unsurfacedOnly?: boolean;
    limit?: number;
  }): DreamJournalEntry[] {
    this.assertOpen();
    const clauses: string[] = [];
    const params: any[] = [];
    if (filter?.scope) {
      clauses.push(`scope = ?`);
      params.push(filter.scope);
    }
    if (filter?.unsurfacedOnly) {
      clauses.push(`surfaced_at_ms IS NULL AND delivered = 0`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(100, filter?.limit ?? 20));
    const rows = this.db
      .prepare(`SELECT * FROM dream_journal ${where} ORDER BY created_at_ms DESC LIMIT ?`)
      .all(...params, limit);
    return rows.map(mapJournalRow);
  }

  markJournalEntriesSurfaced(ids: ReadonlyArray<string>, scope: string, nowMs = Date.now()): void {
    this.assertOpen();
    if (ids.length === 0) return;
    const stmt = this.db.prepare(
      `UPDATE dream_journal SET surfaced_at_ms = ? WHERE id = ? AND scope = ? AND surfaced_at_ms IS NULL`,
    );
    for (const id of ids) {
      stmt.run(nowMs, id, scope);
    }
  }

  /**
   * Monotonically advances the inbound watermark for `(world, channelId, scope)`.
   * Out-of-order timestamps older than the stored watermark do not regress it;
   * only deliveries strictly before `last_inbound_at_ms` are considered answered.
   */
  recordUserInbound(input: RouteKey & { nowMs?: number }): void {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    this.db
      .prepare(`
        INSERT INTO route_inbound_watermarks (world, channel_id, scope, last_inbound_at_ms, inbound_seq)
        VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(world, channel_id, scope) DO UPDATE SET
          last_inbound_at_ms = MAX(route_inbound_watermarks.last_inbound_at_ms, excluded.last_inbound_at_ms),
          inbound_seq = route_inbound_watermarks.inbound_seq + 1
      `)
      .run(input.world, input.channelId, input.scope, nowMs);
  }

  getDeliveryStats(
    dayStartMs: number,
    dayEndMs: number,
    targetRoute?: RouteKey,
  ): ActivityDeliveryStats {
    this.assertOpen();
    return queryDeliveryStatsOnDb(this.db, dayStartMs, dayEndMs, targetRoute);
  }

  listRecentProactiveDeliveries(
    limit = 6,
    route?: RouteKey,
  ): ProactiveDeliveryRecord[] {
    this.assertOpen();
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows = route
      ? (this.db
          .prepare(
            `SELECT id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
             FROM proactive_deliveries
             WHERE world = ? AND channel_id = ? AND scope = ?
             ORDER BY sent_at_ms DESC
             LIMIT ?`,
          )
          .all(route.world, route.channelId, route.scope, safeLimit) as Array<Record<string, any>>)
      : (this.db
          .prepare(
            `SELECT id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
             FROM proactive_deliveries
             ORDER BY sent_at_ms DESC
             LIMIT ?`,
          )
          .all(safeLimit) as Array<Record<string, any>>);
    return rows.map((r) => ({
      id: String(r.id),
      sentAtMs: Number(r.sent_at_ms),
      world: String(r.world),
      channelId: String(r.channel_id),
      scope: String(r.scope),
      activityId: String(r.activity_id),
      loopId: r.loop_id ? String(r.loop_id) : null,
      momentKind: r.moment_kind ? (String(r.moment_kind) as ProactiveMomentKind) : null,
      messagePreview: String(r.message_preview || ""),
      adapterMessageId: r.adapter_message_id ? String(r.adapter_message_id) : null,
    }));
  }

  private normalizeSeenUrlKey(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    if (Buffer.byteLength(trimmed, "utf8") <= 512) return trimmed;
    return `sha256:${crypto.createHash("sha256").update(trimmed, "utf8").digest("hex")}`;
  }

  /**
   * Filters a candidate URL list down to URLs not yet seen within the 14-day retention window.
   */
  filterUnseenSocialUrls(urls: ReadonlyArray<string>, nowMs = Date.now()): string[] {
    this.assertOpen();
    const cutoffMs = nowMs - 14 * 86_400_000;
    const stmt = this.db.prepare(
      `SELECT 1 FROM seen_social_items WHERE item_url = ? AND seen_at_ms >= ?`,
    );
    const out: string[] = [];
    const seenInBatch = new Set<string>();
    for (const raw of urls.slice(0, 100)) {
      const trimmed = raw.trim();
      const key = this.normalizeSeenUrlKey(trimmed);
      if (!key || seenInBatch.has(key)) continue;
      seenInBatch.add(key);
      if (!stmt.get(key, cutoffMs)) {
        out.push(trimmed);
      }
    }
    return out;
  }

  /**
   * Marks browsed social URLs as seen, prunes records older than 14 days,
   * and enforces a hard row cap (`maxRows`, default 5000) inside one atomic transaction.
   */
  markSocialItemsSeen(
    urls: ReadonlyArray<string>,
    nowMs = Date.now(),
    maxRows = 5000,
  ): void {
    this.assertOpen();
    const safeMaxRows = Math.max(1, Math.min(50_000, Math.floor(maxRows)));
    const cutoffMs = nowMs - 14 * 86_400_000;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const upsert = this.db.prepare(
        `INSERT INTO seen_social_items (item_url, seen_at_ms)
         VALUES (?, ?)
         ON CONFLICT(item_url) DO UPDATE SET seen_at_ms = excluded.seen_at_ms`,
      );
      for (const raw of urls.slice(0, 50)) {
        const key = this.normalizeSeenUrlKey(raw);
        if (key) upsert.run(key, nowMs);
      }
      this.db.prepare(`DELETE FROM seen_social_items WHERE seen_at_ms < ?`).run(cutoffMs);
      const countRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM seen_social_items`)
        .get() as { cnt?: number };
      const totalRows = Number(countRow?.cnt ?? 0);
      if (totalRows > safeMaxRows) {
        const excess = totalRows - safeMaxRows;
        this.db
          .prepare(
            `DELETE FROM seen_social_items
             WHERE item_url IN (
               SELECT item_url FROM seen_social_items
               ORDER BY seen_at_ms ASC, item_url ASC
               LIMIT ?
             )`,
          )
          .run(excess);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  /**
   * Persists a structured audit log of every activity scheduler tick (intent, style/policy decision,
   * and delivery outcome) capped to the latest `maxRows` entries so silent failures are never hidden.
   */
  appendActivityTick(
    input: {
      evaluatedAtMs: number;
      activityId: string;
      intentKind: string;
      intentReason?: string;
      policyAction: string;
      policyReason: string;
      deliveryStatus?: string | null;
      deliveryReason?: string | null;
      title?: string;
      messagePreview?: string;
    },
    maxRows = 200,
  ): void {
    this.assertOpen();
    const id = `tick_${input.evaluatedAtMs}_${crypto.randomBytes(3).toString("hex")}`;
    const safeMax = Math.max(10, Math.min(2000, Math.floor(maxRows)));
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO activity_ticks (
            id, evaluated_at_ms, activity_id, intent_kind, intent_reason,
            policy_action, policy_reason, delivery_status, delivery_reason,
            title, message_preview
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          Math.floor(input.evaluatedAtMs),
          input.activityId || "unknown",
          input.intentKind || "noop",
          (input.intentReason || "").slice(0, 200),
          input.policyAction || "noop",
          (input.policyReason || "").slice(0, 200),
          input.deliveryStatus ?? null,
          input.deliveryReason ? input.deliveryReason.slice(0, 300) : null,
          (input.title || "").slice(0, 80),
          (input.messagePreview || "").slice(0, 160),
        );
      this.db
        .prepare(
          `DELETE FROM activity_ticks
           WHERE id NOT IN (
             SELECT id FROM activity_ticks
             ORDER BY evaluated_at_ms DESC, id DESC
             LIMIT ?
           )`,
        )
        .run(safeMax);
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  listRecentActivityTicks(limit = 15): Array<{
    id: string;
    evaluatedAtMs: number;
    at: string;
    activityId: string;
    intentKind: string;
    intentReason: string;
    policyAction: string;
    policyReason: string;
    deliveryStatus: string | null;
    deliveryReason: string | null;
    title: string;
    messagePreview: string;
  }> {
    this.assertOpen();
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, evaluated_at_ms, activity_id, intent_kind, intent_reason,
                policy_action, policy_reason, delivery_status, delivery_reason,
                title, message_preview
         FROM activity_ticks
         ORDER BY evaluated_at_ms DESC, id DESC
         LIMIT ?`,
      )
      .all(safeLimit) as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: String(r.id),
      evaluatedAtMs: Number(r.evaluated_at_ms),
      at: new Date(Number(r.evaluated_at_ms)).toISOString(),
      activityId: String(r.activity_id),
      intentKind: String(r.intent_kind),
      intentReason: String(r.intent_reason || ""),
      policyAction: String(r.policy_action || ""),
      policyReason: String(r.policy_reason || ""),
      deliveryStatus: r.delivery_status ? String(r.delivery_status) : null,
      deliveryReason: r.delivery_reason ? String(r.delivery_reason) : null,
      title: String(r.title || ""),
      messagePreview: String(r.message_preview || ""),
    }));
  }

  /**
   * Returns lightweight historical timestamps for startup wake pacing (first-run warmup vs restart catch-up).
   */
  getStartupPacingHints(target?: RouteKey): {
    totalProactiveDeliveries: number;
    lastTickAtMs: number | null;
    lastDeliveryAtMs: number | null;
    lastInboundAtMs: number | null;
  } {
    this.assertOpen();
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt, MAX(sent_at_ms) AS last_sent FROM proactive_deliveries`)
      .get() as { cnt?: number; last_sent?: number | null };
    const tickRow = this.db
      .prepare(`SELECT MAX(evaluated_at_ms) AS last_tick FROM activity_ticks`)
      .get() as { last_tick?: number | null };
    const inboundRow = target
      ? (this.db
          .prepare(
            `SELECT last_inbound_at_ms AS last_in FROM route_inbound_watermarks
             WHERE world = ? AND channel_id = ? AND scope = ?`,
          )
          .get(target.world, target.channelId, target.scope) as { last_in?: number | null } | undefined)
      : (this.db
          .prepare(`SELECT MAX(last_inbound_at_ms) AS last_in FROM route_inbound_watermarks`)
          .get() as { last_in?: number | null } | undefined);

    return {
      totalProactiveDeliveries: Number(totalRow?.cnt ?? 0),
      lastDeliveryAtMs: typeof totalRow?.last_sent === "number" ? totalRow.last_sent : null,
      lastTickAtMs: typeof tickRow?.last_tick === "number" ? tickRow.last_tick : null,
      lastInboundAtMs: typeof inboundRow?.last_in === "number" ? inboundRow.last_in : null,
    };
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}

/**
 * Strictly read-only status snapshot helper for HTTP inspection:
 * - Never creates a DB file if missing;
 * - Opens existing DB with `{ readOnly: true }` inside a single `BEGIN` snapshot (no DDL/WAL writes).
 */
export function readActivityStoreSnapshot(
  dbPath: string,
  dayStartMs: number,
  dayEndMs: number,
  targetRoute?: RouteKey,
): {
  exists: boolean;
  openLoopsCount: number;
  journalCount: number;
  openLoops: OpenLoopRecord[];
  recentJournal: DreamJournalEntry[];
  deliveryStats: ActivityDeliveryStats;
} {
  if (dbPath !== ":memory:" && !fs.existsSync(dbPath)) {
    return {
      exists: false,
      openLoopsCount: 0,
      journalCount: 0,
      openLoops: [],
      recentJournal: [],
      deliveryStats: {
        personaSentTodayCount: 0,
        targetLastSentAtMs: null,
        targetUnansweredStreak: 0,
        targetLastInboundAtMs: null,
        targetInboundSeq: 0,
        lastActiveRoute: null,
      },
    };
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
    const openLoopsCountRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM open_loops WHERE status IN ('open', 'followed_up')`)
      .get() as { cnt: number };
    const journalCountRow = db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as {
      cnt: number;
    };
    const openLoops = db
      .prepare(
        `SELECT * FROM open_loops WHERE status IN ('open', 'followed_up') ORDER BY COALESCE(due_at_ms, created_at_ms) ASC LIMIT 20`,
      )
      .all()
      .map(mapLoopRow);
    const recentJournal = db
      .prepare(`SELECT * FROM dream_journal ORDER BY created_at_ms DESC LIMIT 10`)
      .all()
      .map(mapJournalRow);
    const deliveryStats = queryDeliveryStatsOnDb(db, dayStartMs, dayEndMs, targetRoute);
    db.exec("COMMIT");
    return {
      exists: true,
      openLoopsCount: Number(openLoopsCountRow?.cnt ?? 0),
      journalCount: Number(journalCountRow?.cnt ?? 0),
      openLoops,
      recentJournal,
      deliveryStats,
    };
  } finally {
    db.close();
  }
}

/**
 * Strictly read-only snapshot of active `action_commitment` Open Loops:
 * - Never creates a DB file if missing;
 * - Opens existing DB with `{ readOnly: true }` inside a single `BEGIN` snapshot (no DDL/WAL writes);
 * - Safely returns `[]` on legacy DBs that have not yet migrated `loop_kind`.
 */
export function readActivityCommitmentsSnapshot(
  dbPath: string,
  options?: { targetDayDate?: string; limit?: number },
): OpenLoopRecord[] {
  if (dbPath !== ":memory:" && !fs.existsSync(dbPath)) {
    return [];
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
    const cols = db
      .prepare(`PRAGMA table_info(open_loops)`)
      .all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === "loop_kind")) {
      db.exec("COMMIT");
      return [];
    }
    const clauses: string[] = [
      `loop_kind = 'action_commitment'`,
      `status IN ('open', 'followed_up')`,
    ];
    const params: any[] = [];
    if (options?.targetDayDate) {
      clauses.push(`target_day_date = ?`);
      params.push(options.targetDayDate);
    }
    const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 50)));
    const rows = db
      .prepare(`
        SELECT * FROM open_loops
        WHERE ${clauses.join(" AND ")}
        ORDER BY CASE WHEN target_day_date IS NULL THEN 1 ELSE 0 END ASC,
                 COALESCE(target_day_date, '') ASC,
                 created_at_ms ASC
        LIMIT ?
      `)
      .all(...params, limit)
      .map(mapLoopRow);
    db.exec("COMMIT");
    return rows;
  } finally {
    db.close();
  }
}

export interface FullActivityBackupData {
  readonly exists: boolean;
  readonly openLoops: OpenLoopRecord[];
  readonly dreamJournal: DreamJournalEntry[];
  readonly openLoopsTotal: number;
  readonly dreamJournalTotal: number;
  readonly openLoopsTruncated: boolean;
  readonly dreamJournalTruncated: boolean;
}

/**
 * Read-only backup exporter for `activities.sqlite` that exports ALL Open Loops (including
 * `followed_up`, `resolved`, and `expired` rows with exact IDs, counters, and timestamps)
 * and `dream_journal` rows under strict row limits.
 */
export function exportFullActivityBackup(
  dbPath: string,
  options?: { maxOpenLoops?: number; maxJournalEntries?: number },
): FullActivityBackupData {
  if (dbPath !== ":memory:" && !fs.existsSync(dbPath)) {
    return {
      exists: false,
      openLoops: [],
      dreamJournal: [],
      openLoopsTotal: 0,
      dreamJournalTotal: 0,
      openLoopsTruncated: false,
      dreamJournalTruncated: false,
    };
  }
  const maxOpenLoops = Math.max(1, Math.min(500, options?.maxOpenLoops ?? 200));
  const maxJournalEntries = Math.max(1, Math.min(500, options?.maxJournalEntries ?? 200));
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
    const loopCount = Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM open_loops`).get() as { cnt: number })?.cnt ?? 0,
    );
    const journalCount = Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as { cnt: number })?.cnt ?? 0,
    );
    const openLoops = db
      .prepare(`SELECT * FROM open_loops ORDER BY created_at_ms ASC LIMIT ?`)
      .all(maxOpenLoops)
      .map(mapLoopRow);
    const dreamJournal = db
      .prepare(`SELECT * FROM dream_journal ORDER BY created_at_ms ASC LIMIT ?`)
      .all(maxJournalEntries)
      .map(mapJournalRow);
    db.exec("COMMIT");
    return {
      exists: true,
      openLoops,
      dreamJournal,
      openLoopsTotal: loopCount,
      dreamJournalTotal: journalCount,
      openLoopsTruncated: loopCount > openLoops.length,
      dreamJournalTruncated: journalCount > dreamJournal.length,
    };
  } finally {
    db.close();
  }
}

/**
 * Losslessly restores validated `open_loops` (preserving exact `id`, `status`, `followUpCount`,
 * `createdAtMs`, `updatedAtMs`, `dueAtMs`, `lastFollowedUpAtMs`, `sourceRef`) and `dream_journal`
 * entries into a freshly created `activities.sqlite` store inside a single transaction.
 */
export function restoreFullActivityBackup(
  dbPath: string,
  data: {
    openLoops?: ReadonlyArray<Partial<OpenLoopRecord>>;
    dreamJournal?: ReadonlyArray<Partial<DreamJournalEntry>>;
  },
): { restoredOpenLoops: number; restoredDreamJournal: number } {
  const store = new EmaActivityStore(dbPath);
  let restoredOpenLoops = 0;
  let restoredDreamJournal = 0;
  try {
    const db = (store as unknown as { db: DatabaseSync }).db;
    const validLoopStatuses = new Set(["open", "followed_up", "resolved", "expired"]);
    const validJournalKinds = new Set([
      "activity_diary",
      "suppressed_proactive",
      "reflection",
      "open_loop_note",
    ]);
    const nowMs = Date.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      const insertLoop = db.prepare(`
        INSERT OR REPLACE INTO open_loops (
          id, title, summary, scope, world, channel_id,
          due_at_ms, status, follow_up_count, last_followed_up_at_ms,
          source_ref, created_at_ms, updated_at_ms,
          loop_kind, target_day_date, place_hint, action_hint, notify_on_complete,
          dedup_key, fulfilled_event_id, fulfilled_at_ms, fulfilled_summary,
          commitment_spec_json, verification_status, partial_state_json, source_turn_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of data.openLoops ?? []) {
        const id = typeof l.id === "string" && l.id.trim() ? l.id.trim() : `loop_${crypto.randomBytes(6).toString("hex")}`;
        const title = typeof l.title === "string" ? l.title.trim() : "";
        const summary = typeof l.summary === "string" ? l.summary.trim() : "";
        const scope = typeof l.scope === "string" ? l.scope.trim() : "";
        const world = typeof l.world === "string" ? l.world.trim() : "";
        const channelId = typeof l.channelId === "string" ? l.channelId.trim() : "";
        if (!title || !summary || !scope || !world || !channelId) continue;
        const status = typeof l.status === "string" && validLoopStatuses.has(l.status) ? l.status : "open";
        const dueAtMs = typeof l.dueAtMs === "number" && Number.isFinite(l.dueAtMs) ? Math.floor(l.dueAtMs) : null;
        const followUpCount =
          typeof l.followUpCount === "number" && Number.isInteger(l.followUpCount) && l.followUpCount >= 0
            ? l.followUpCount
            : 0;
        const lastFollowedUpAtMs =
          typeof l.lastFollowedUpAtMs === "number" && Number.isFinite(l.lastFollowedUpAtMs)
            ? Math.floor(l.lastFollowedUpAtMs)
            : null;
        const sourceRef =
          typeof l.sourceRef === "string" && l.sourceRef.trim() ? l.sourceRef.trim() : "restored://backup";
        const createdAtMs =
          typeof l.createdAtMs === "number" && Number.isFinite(l.createdAtMs) ? Math.floor(l.createdAtMs) : nowMs;
        const updatedAtMs =
          typeof l.updatedAtMs === "number" && Number.isFinite(l.updatedAtMs) ? Math.floor(l.updatedAtMs) : createdAtMs;
        const loopKind: OpenLoopKind =
          l.loopKind === "action_commitment" ? "action_commitment" : "care_followup";
        const targetDayDate =
          typeof l.targetDayDate === "string" && l.targetDayDate.trim() ? l.targetDayDate.trim() : null;
        const placeHint =
          typeof l.placeHint === "string" && l.placeHint.trim() ? l.placeHint.trim() : null;
        const actionHint =
          typeof l.actionHint === "string" && l.actionHint.trim() ? l.actionHint.trim() : null;
        const notifyOnComplete = l.notifyOnComplete ? 1 : 0;
        const dedupKey =
          typeof l.dedupKey === "string" && l.dedupKey.trim() ? l.dedupKey.trim() : null;
        const fulfilledEventId =
          typeof l.fulfilledEventId === "string" && l.fulfilledEventId.trim()
            ? l.fulfilledEventId.trim()
            : null;
        const fulfilledAtMs =
          typeof l.fulfilledAtMs === "number" && Number.isFinite(l.fulfilledAtMs)
            ? Math.floor(l.fulfilledAtMs)
            : null;
        const fulfilledSummary =
          typeof l.fulfilledSummary === "string" && l.fulfilledSummary.trim()
            ? l.fulfilledSummary.trim()
            : null;
        insertLoop.run(
          id,
          title,
          summary,
          scope,
          world,
          channelId,
          dueAtMs,
          status,
          followUpCount,
          lastFollowedUpAtMs,
          sourceRef,
          createdAtMs,
          updatedAtMs,
          loopKind,
          targetDayDate,
          placeHint,
          actionHint,
          notifyOnComplete,
          dedupKey,
          fulfilledEventId,
          fulfilledAtMs,
          fulfilledSummary,
          typeof l.commitmentSpecJson === "string" ? l.commitmentSpecJson : null,
          l.verificationStatus ?? null,
          typeof l.partialStateJson === "string" ? l.partialStateJson : null,
          typeof l.sourceTurnId === "string" ? l.sourceTurnId : null,
        );
        restoredOpenLoops += 1;
      }

      const insertJournal = db.prepare(`
        INSERT OR REPLACE INTO dream_journal (
          id, created_at_ms, kind, scope, mood, title, content,
          related_loop_id, delivered, surfaced_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const j of data.dreamJournal ?? []) {
        const id = typeof j.id === "string" && j.id.trim() ? j.id.trim() : `jrnl_${crypto.randomBytes(6).toString("hex")}`;
        const createdAtMs =
          typeof j.createdAtMs === "number" && Number.isFinite(j.createdAtMs) ? Math.floor(j.createdAtMs) : nowMs;
        const kind = typeof j.kind === "string" && validJournalKinds.has(j.kind) ? j.kind : "activity_diary";
        const scope = typeof j.scope === "string" && j.scope.trim() ? j.scope.trim() : "default";
        const mood = typeof j.mood === "string" && j.mood.trim() ? j.mood.trim() : "calm";
        const title = typeof j.title === "string" ? j.title.trim() : "";
        const content = typeof j.content === "string" ? j.content.trim() : "";
        if (!title || !content) continue;
        const relatedLoopId =
          typeof j.relatedLoopId === "string" && j.relatedLoopId.trim() ? j.relatedLoopId.trim() : null;
        const delivered = j.delivered ? 1 : 0;
        const surfacedAtMs =
          typeof j.surfacedAtMs === "number" && Number.isFinite(j.surfacedAtMs)
            ? Math.floor(j.surfacedAtMs)
            : null;
        insertJournal.run(
          id,
          createdAtMs,
          kind,
          scope,
          mood,
          title,
          content,
          relatedLoopId,
          delivered,
          surfacedAtMs,
        );
        restoredDreamJournal += 1;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { restoredOpenLoops, restoredDreamJournal };
  } finally {
    store.dispose();
  }
}
