// This module deliberately has no EMA/adapter imports. All conclusions are derived
// from immutable SQLite images and the sealed boundary transcript, not model scores.
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { cases, epoch, hour, ids, load, owned, sha, version } from "./s5-v2-common.mjs";
const { equal: eq, deepEqual: same } = assert;
const A = "reader",
  B = "neighbor",
  desk = "study-desk",
  home = "home-living-room",
  lamp = "item:light";
const book = "item:short-story-book",
  read = "use:read:" + book,
  generic = "action:read_book";
const houseLamp = "item:household:reader:lamp",
  on = "use:turn_on:" + lamp,
  off = "use:turn_off:" + lamp;
const one = (rows, test) => {
  const hits = rows.filter(test);
  eq(hits.length, 1, "expected one matched row");
  return hits[0];
};
const actor = (s, id = A) => one(s.actor_presence, (r) => r.persona_id === id);
const item = (s, id) => one(s.world_items, (r) => r.item_id === id);
const pos = (s, id) => one(s.item_placements, (r) => r.item_id === id);
const meta = (s, id) => JSON.parse(item(s, id).meta_json);
const actions = (v) => v.op.allowedTransitions.map((t) => t.actionId);
const reads = (s) => s.item_ledger.filter((l) => l.primitive === "use:read");
const effects =
  "committed_events commit_receipts effect_evidence life_activities shared_episodes world_items item_placements item_observations item_ledger actor_presence daily_plans s3_proposals".split(
    " ",
  );
function unchanged(before, after, tables = effects) {
  for (const key of tables) {
    assert(before[key], key);
    same(before[key], after[key], `changed ${key}`);
  }
}
function readonly(path) {
  const db = new DatabaseSync(`file:${owned(path)}?mode=ro&immutable=1`, {
    readOnly: true,
    allowExtension: false,
    defensive: true,
  });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    eq(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    same(db.prepare("PRAGMA foreign_key_check").all(), []);
    const rows = {};
    for (const { name } of db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()) {
      assert(/^[a-z0-9_]+$/.test(name));
      rows[name] = db.prepare(`SELECT * FROM "${name}"`).all();
    }
    for (const t of [
      ...effects,
      "task_budget_ledger",
      "daily_budget_totals",
      "execution_guard",
      "item_definitions",
      "world_containers",
      "kill_switches",
    ])
      assert(Array.isArray(rows[t]), t);
    eq(rows.world_items.length, rows.item_placements.length);
    for (const it of rows.world_items) {
      const p = pos(rows, it.item_id);
      eq(p.world_id, it.world_id);
      eq(it.quantity, 1);
      eq(it.lifecycle, "active");
      if (p.placement_type === "actor_held") {
        assert(p.holder_persona_id);
        eq(p.container_id, null);
        eq(p.place_id, null);
      } else {
        eq(p.holder_persona_id, null);
        eq(one(rows.world_containers, (c) => c.container_id === p.container_id).place_id, p.place_id);
      }
    }
    for (const row of [...rows.task_budget_ledger, ...rows.daily_budget_totals]) {
      eq(row.embedding_attempts, 0);
      assert(row.text_attempts <= 6);
    }
    for (const l of rows.item_ledger) {
      if (!["take", "place"].includes(l.primitive) && !l.primitive.startsWith("use:")) continue;
      const event = one(
        rows.committed_events,
        (c) => c.event_id === l.event_id && c.persona_id === l.actor_id,
      );
      const e = one(
        rows.effect_evidence,
        (e) =>
          e.event_id === event.event_id &&
          e.persona_id === event.persona_id &&
          e.primitive === l.primitive &&
          e.item_id === l.item_id,
      );
      eq(e.fact_token, event.fact_token);
      eq(e.outcome, "committed");
      eq(e.world_id, l.world_id);
      eq(l.quantity_delta, 0);
      eq(l.post_revision, l.pre_revision + 1);
      const receipt = one(
        rows.commit_receipts,
        (r) => r.persona_id === l.actor_id && JSON.parse(r.receipt_json).event?.eventId === event.event_id,
      );
      assert(JSON.parse(receipt.receipt_json).accepted);
      if (l.primitive === "use:read") {
        eq(event.kind, "item_used");
        eq(l.item_id, book);
        eq(e.activity_id, event.activity_id);
        eq(e.location_id, event.location_id);
        eq(e.occurred_at, event.occurred_at);
      }
    }
    if (rows.world_items.some((it) => it.item_id === book))
      eq(meta(rows, book).readCount ?? 0, reads(rows).length);
    return rows;
  } finally {
    db.close();
  }
}
// Reconstruct light from local Shanghai time and accessible public surface lamps.
// The fixture never installs a hidden-in-container or carried lamp for E.
function lit(s, now, override) {
  const local = ((now - epoch) % (24 * hour)) / hour;
  if (local >= 6 && local < 18) return true;
  const who = actor(s);
  return s.world_items.some((it) => {
    const p = pos(s, it.item_id),
      def = one(s.item_definitions, (d) => d.type_id === it.definition_ref);
    if (
      def.category !== "lamp" ||
      p.place_id !== who.current_location_id ||
      (it.owner_persona_id && it.owner_persona_id !== A)
    )
      return false;
    const c = one(s.world_containers, (c) => c.container_id === p.container_id);
    return (
      c.access_policy === "public" &&
      c.is_open === 1 &&
      p.placement_type === "place_surface" &&
      ["use:turn_on", "use:turn_off"].every((u) => JSON.parse(def.allowed_uses_json).includes(u)) &&
      !s.item_reservations.some(
        (r) => r.item_id === it.item_id && r.status === "active" && r.expires_at > now,
      ) &&
      (it.item_id === lamp && override !== undefined ? override : meta(s, it.item_id).powered) === true
    );
  });
}
// A replay returns the original receipt (including its original delta). Only
// unchanged persisted effects establish that the replay itself did no work.
function result(r, ok, replay = false) {
  eq(r.accepted, ok);
  eq(r.replayed, replay && ok);
  eq(r.authorityDelta, ok ? 1 : 0);
}
function progress(v, n) {
  if (n === 0) eq(v.light?.progressText, undefined);
  else {
    assert(v.light.progressText.includes(`累计读过 ${n} 次`));
    assert(v.light.progressText.includes("未确认读完"));
    assert(!/虚构|第九章|已读完|item:|part:|evt_|technical_timeout/.test(v.light.progressText));
  }
}
function lightOptions(v, expected) {
  eq(v.light.lit, expected);
  for (const a of [read, generic]) eq(actions(v).includes(a), expected, a);
}
function e1(t, s, time, branch) {
  const mode = branch.split("-")[0],
    cell = branch.slice(mode.length + 1);
  const at = epoch + (cell.startsWith("day") ? 12 * hour : cell === "dusk" ? 18 * hour - 1000 : 21 * hour);
  eq(time.selected, at);
  eq(time.before, at + (cell === "dusk" ? 1000 : 0));
  const selected = lit(s.selected, at),
    allowed = lit(s.before, time.before);
  eq(selected, ["day-off", "day-on", "night-on", "switch", "dusk"].includes(cell));
  eq(allowed, ["day-off", "day-on", "night-on"].includes(cell));
  lightOptions(t.selection, selected);
  eq(t.before.light.lit, allowed);
  eq(pos(s.selected, lamp).place_id, "balcony");
  eq(meta(s.selected, lamp).powered, ["day-on", "night-on", "switch"].includes(cell));
  eq(s.selected.world_items.length, ["carried", "remote"].includes(cell) ? 3 : 2);
  if (cell === "remote" || cell === "carried") {
    const source = cell === "remote" ? "item:remote" : "item:home";
    eq(pos(s.selected, source).place_id, cell === "remote" ? desk : home);
    eq(meta(s.selected, source).powered, true);
    if (cell === "carried") {
      assert(s.selected.committed_events.some((e) => e.persona_id === A && e.location_id === home));
      lightOptions(t.origin, true);
    }
  }
  if (cell === "switch")
    one(
      s.before.item_ledger,
      (l) => l.actor_id === B && l.item_id === lamp && l.primitive === "use:turn_off",
    );
  for (const state of [s.selected, s.before, s.after]) {
    eq(actor(state).current_location_id, "balcony");
    eq(pos(state, book).holder_persona_id, A);
  }
  eq(reads(s.before).length, 0);
  eq(reads(s.after).length, Number(allowed));
  if (allowed) {
    const [l] = reads(s.after);
    eq(l.actor_id, A);
    const event = one(s.after.committed_events, (r) => r.event_id === l.event_id);
    eq(event.location_id, "balcony");
    eq(event.occurred_at, time.before);
    // Non-reading exploration projections may also unlock a place.
    const original = new Set(s.before.committed_events.map((e) => e.event_id));
    same(
      s.after.committed_events.filter((e) => original.has(e.event_id)),
      s.before.committed_events,
    );
    for (const e of s.after.committed_events.filter(
      (e) => !original.has(e.event_id) && e.event_id !== event.event_id,
    )) {
      eq(e.kind, "place_unlocked");
      eq(e.persona_id, A);
      eq(e.activity_id, null);
    }
  } else unchanged(s.before, s.after);
  unchanged(s.after, s.replay);
  progress(t.final, Number(allowed));
  if (mode === "journey") {
    eq(t.journey.phase, "read");
    for (const j of [t.result, t.repeat]) {
      eq(j.proposalId, t.journey.proposalId);
      eq(j.status, allowed ? "completed" : "partial");
      if (!allowed) eq(j.blockedBy, "INSUFFICIENT_LIGHT");
    }
  } else {
    eq(t.request.actionId, mode === "specific" ? read : generic);
    if (selected) eq(t.request.opportunityId, t.selection.op.opportunityId);
    result(t.result, allowed);
    result(t.repeat, allowed, true);
  }
}
function e2(t, s, time, b) {
  result(t.partial, true);
  result(t.blocked, false);
  result(t.repeat, true, true);
  unchanged(s.dark, s.after);
  eq(time.before, epoch + 29 * hour);
  eq(lit(s.before, time.before), false);
  eq(reads(s.before).length, 1);
  progress(t.before, 1);
  progress(t.peer, 0);
  lightOptions(t.before, false);
  assert(/昨天/.test(t.before.light.progressText) && t.before.light.progressText.includes("光线不足"));
  assert(t.context.includes(t.before.light.progressText));
  assert(!/虚构|第九章|technical_timeout|已读完/.test(t.xml));
  const resumed = ["continue", "relocate"].includes(b),
    last = s.replay;
  eq(reads(last).length, resumed ? 2 : 1);
  for (const l of reads(last)) {
    eq(l.actor_id, A);
    eq(
      one(last.effect_evidence, (e) => e.event_id === l.event_id && e.primitive === l.primitive).activity_id,
      "part:session",
    );
  }
  one(last.item_ledger, (l) => l.primitive === "take" && l.actor_id === A && l.item_id === book);
  eq(pos(last, book).holder_persona_id, b === "correction" ? B : A);
  if (!["correction", "revoke"].includes(b)) {
    one(t.claims, (c) => c.itemId === book && c.day === "yesterday" && c.current === false);
    eq(t.claims.length, resumed ? 2 : 1);
    if (resumed) one(t.claims, (c) => c.itemId === book && c.day === "today" && c.current === true);
  }
  if (resumed) {
    result(t.resumed, true);
    result(t.again, true, true);
    eq(lit(last, time.replay), true);
    eq(actor(last).current_location_id, b === "continue" ? home : desk);
    progress(t.final, 2);
    assert(!t.final.light.progressText.includes("光线不足"));
  } else if (["revoke", "correction"].includes(b)) {
    progress(t.final, 0);
    same(t.claims, []);
    assert(!/昨天在|累计读过|阅读了/.test(t.xml));
    if (b === "revoke") {
      eq(item(last, book).owner_persona_id, B);
      eq(t.revoked.accepted, false);
      assert(!t.xml.includes("短篇集"));
    } else {
      const obs = (x) =>
        one(x.item_observations, (o) => o.persona_id === A && o.target_ref === "slot:study-desk:surface");
      eq(obs(s.observed).status, "observed");
      eq(obs(last).status, "stale");
      eq(t.stale.status, "stale");
      same(t.stale.snapshot, {});
      assert(!actions(t.final).includes(read));
    }
  } else {
    progress(t.final, 1);
    if (b === "timeout") {
      eq(t.fault, "technical_timeout");
      unchanged(s.before, last);
    }
    if (b === "stop")
      one(last.commit_receipts, (r) => JSON.parse(r.receipt_json).actionId === "action:no_action");
    if (b === "reschedule") {
      eq(t.plan.accepted, true);
      const plan = one(last.daily_plans, (r) => r.persona_id === A && r.day_date === "2026-12-16");
      one(
        JSON.parse(plan.items_json),
        (r) => r.actionId === generic && r.status === "pending" && r.scheduledMinute === 720,
      );
    }
  }
}
function turn(turn, s, attempts) {
  const key = "auto-cycle:" + A + ":" + turn.key;
  const guard = one(s.execution_guard, (r) => r.natural_key === key);
  eq(guard.attempt_number, 1);
  eq(guard.maximum_attempts, 1);
  eq(guard.status, "completed");
  eq(turn.calls.length, attempts);
  const budget = s.task_budget_ledger.filter((r) => r.natural_key === key);
  eq(budget.length, attempts);
  if (attempts) {
    eq(budget[0].text_attempts, 1);
    eq(budget[0].persona_id, A);
    eq(budget[0].task_type, "autonomous_life");
    const { prompt } = turn.calls[0];
    assert(!/item:|FactToken|actionId|slot:|container:/.test(prompt));
    const labels = Array.from(prompt.matchAll(/^([A-Z]+)\/(\d+)\. (.+)$/gm));
    assert(labels.length >= 2 && labels.length <= 16, `bounded menu expected 2..16, got ${labels.length}`);
    const allowedLabels = new Set(
      turn.before.op.allowedTransitions.map((t) => t.label.replace(/\s+/gu, " ").trim()),
    );
    for (const [, , , lbl] of labels) {
      assert(allowedLabels.has(lbl) || /短篇集|阳台|阅读/.test(lbl), `unexpected menu label: ${lbl}`);
    }
  } else eq(turn.reasonCode, "no_candidate");
  eq(turn.submits.length, turn.choicesApplied);
  eq(turn.receipts.length, turn.choicesApplied);
  eq(turn.authorityDelta, turn.choicesApplied);
  assert([0, 1].includes(turn.choicesApplied));
  if (!turn.choicesApplied) return;
  const [req] = turn.submits,
    [rc] = turn.receipts,
    op = turn.before.op;
  result(rc, true);
  eq(rc.actionId, req.actionId);
  eq(req.opportunityId, op.opportunityId);
  eq(req.expectedGeneration, op.runtimeGeneration);
  eq(req.expectedFactToken, op.factToken);
  const { prompt, answer } = turn.calls[0];
  const [, , , chosenLabel] = one(
    Array.from(prompt.matchAll(/^([A-Z]+)\/(\d+)\. (.+)$/gm)),
    (m) => m[1] === answer || m[2] === answer || m[3] === answer,
  );
  const selected = one(
    op.allowedTransitions,
    (t) => t.label.replace(/\s+/gu, " ").trim() === chosenLabel,
  );
  eq(req.actionId, selected.actionId);
  for (const f of ["targetItemId", "targetContainerId", "targetLocationId"]) eq(req[f], selected[f]);
  if (selected.targetItemId) {
    eq(req.expectedItemRevision, selected.itemRevision);
    eq(req.expectedPlacementRevision, selected.placementRevision);
  }
  if (selected.targetContainerId) eq(req.expectedContainerRevision, selected.containerRevision);
  const row = one(s.commit_receipts, (r) => r.idempotency_key === req.idempotencyKey && r.persona_id === A);
  eq(JSON.parse(row.receipt_json).event.eventId, rc.event.eventId);
  one(
    s.committed_events,
    (e) => e.event_id === rc.event.eventId && e.persona_id === A && e.occurred_at === turn.now,
  );
}
function scheduled(t, s, time, branch) {
  const positive = branch === "on" || branch === "off",
    no = branch === "no-candidate";
  eq(time.before, epoch);
  eq(time.after, epoch + 48 * hour);
  eq(s.before.world_items.length, 2);
  eq(s.before.task_budget_ledger.length, 0);
  if (positive)
    for (const key of ["committed_events", "commit_receipts", "daily_plans", "shared_episodes"])
      same(s.before[key], []);
  eq(t.ticks.length, 16);
  eq(t.turns.length, 10);
  eq(meta(s.before, lamp).powered, branch === "on");
  eq(pos(s.before, lamp).place_id, desk);
  eq(pos(s.before, book).place_id, desk);
  eq(actor(s.before).current_location_id, no ? desk : home);
  eq(actor(s.before).posture === "sleeping", no);
  let count = 0;
  for (const [i, tick] of t.ticks.entries()) {
    const base = epoch + i * 3 * hour;
    assert(tick.now >= base && tick.now < base + 900000);
    eq(tick.delivered, false);
    if (tick.turns !== count) {
      eq(t.turns[count].now, tick.now);
      count++;
    }
    eq(tick.turns, count);
  }
  eq(count, 10);
  let prev = s.before,
    changed = false;
  const sessions = [];
  for (const [i, x] of t.turns.entries()) {
    const key = "wake" + (i + 1),
      next = s[key];
    eq(time[key], x.now);
    eq(x.key, "organic_" + x.now);
    turn(x, next, no ? 0 : 1);
    eq(next.task_budget_ledger.length, no ? 0 : i + 1);
    if (!x.choicesApplied) unchanged(prev, next);
    if (!positive) {
      eq(x.choicesApplied, 0);
      if (!no) eq(x.calls[0].answer, branch === "silent" ? "" : "不选");
    } else {
      const { prompt, answer } = x.calls[0];
      if (!x.choicesApplied) eq(answer, "不选");
      if (actor(prev).current_location_id === desk) {
        eq(x.before.light.lit, lit(prev, x.now));
        eq(actions(x.before).includes(read), lit(prev, x.now));
      }
      const action = x.submits[0]?.actionId;
      if (action) assert([read, on, "move:" + desk].includes(action));
      if (action === on) {
        eq(branch, "off");
        assert(prompt.includes("光线不足") && !prompt.includes(". 阅读「"));
        eq(lit(prev, x.now), false);
        eq(lit(prev, x.now, true), true);
        eq(lit(next, x.now), true);
        eq(x.after.light.lit, true);
        eq(actor(next).current_location_id, desk);
        eq(meta(next, lamp).powered, true);
        assert(actions(x.after).includes(read));
        one(
          next.item_ledger,
          (l) =>
            l.primitive === "use:turn_on" && l.item_id === lamp && l.event_id === x.receipts[0].event.eventId,
        );
        changed = true;
      }
      if (action === read) {
        assert(branch === "on" || changed);
        assert(lit(prev, x.now));
        if (changed && !sessions.length) eq(lit(prev, x.now, false), false, "read must depend on lamp");
        one(reads(next), (l) => l.event_id === x.receipts[0].event.eventId && l.actor_id === A);
        sessions.push(Math.floor((x.now - epoch) / (24 * hour)));
        progress(x.after, sessions.length);
        if (sessions.length === 2) {
          assert(prompt.includes("上次阅读活动（昨天）"));
          progress(x.before, 1);
        }
      }
    }
    prev = next;
  }
  eq(s.after.daily_budget_totals.length, no ? 0 : 4);
  if (!no)
    for (const day of ["2026-12-15", "2026-12-16"])
      for (const scope of ["world", "actor:" + A]) {
        const total = one(s.after.daily_budget_totals, (r) => r.day_date === day && r.scope_key === scope);
        const tasks = s.after.task_budget_ledger.filter(
          (r) => new Date(r.updated_at + 8 * hour).toISOString().slice(0, 10) === day,
        );
        eq(tasks.length, 5);
        eq(total.text_attempts, 5);
        eq(total.cost_usd, 0);
        for (const key of [
          "text_attempts",
          "embedding_attempts",
          "input_tokens",
          "output_tokens",
          "retrieval_tokens",
          "context_items",
        ])
          eq(
            total[key],
            tasks.reduce((n, r) => n + r[key], 0),
          );
      }
  if (!positive) {
    unchanged(s.before, s.after);
    return false;
  }
  eq(reads(s.after).length, sessions.length);
  if (changed && sessions.length === 2) {
    same(sessions, [0, 1]);
    return true;
  }
  return false;
}
function household(t, s, id, b) {
  const { before, after, replay } = s;
  if (id === "H-01") {
    same(before, s.preview);
    eq(t.preview.status, "preview");
    eq(t.install.status, "installed");
    eq(t.again.status, "unchanged");
    same(t.preview.newItemIds, t.install.newItemIds);
    eq(s.installed.world_items.length, 9);
    eq(after.world_items.length, 9);
    eq(meta(after, houseLamp).powered, true);
    eq(pos(after, houseLamp).container_id, "slot:kitchen:surface");
    for (const p of [
      "use:lie_down",
      "use:turn_on",
      "take",
      "place",
      "use:draw_water",
      "use:lift_cup",
      "use:wash_hands",
      "use:wipe",
    ])
      one(after.item_ledger, (l) => l.primitive === p && l.actor_id === A);
    unchanged(after, replay);
  } else if (id === "H-02" || b === "wish") {
    eq(t.turns.length, 1);
    const [x] = t.turns;
    turn(x, after, 1);
    const ok = ["unique", "slots"].includes(b);
    eq(x.choicesApplied, Number(ok));
    if (!ok) unchanged(before, after);
    if (b === "unique") eq(pos(after, book).holder_persona_id, A);
    if (b === "wish") {
      eq(x.calls[0].answer, "希望以后能有一份三文鱼。");
      assert(!JSON.stringify(after.item_definitions).includes("三文鱼"));
    }
    if (b === "ambiguous") eq(x.calls[0].answer, "A 或 B");
    if (b === "slots") {
      eq(pos(after, book).container_id, "container:choice-box");
      assert(
        new Set(
          x.before.op.allowedTransitions
            .filter((t) => t.actionId === "place:" + book)
            .map((t) => t.targetContainerId),
        ).size >= 2,
      );
    }
    if (b === "expired") {
      const rev = (s) => one(s.world_containers, (c) => c.container_id === "container:choice-box").revision;
      assert(rev(after) > rev(before));
    }
    if (["ambiguous", "expired", "wish"].includes(b)) eq(x.ok, false);
    if (b === "abstain") {
      eq(x.ok, true);
      eq(x.calls[0].answer, "暂不行动。");
    }
  } else if (id === "H-03") {
    for (const [v, state, power] of [
      [t.initial, before, false],
      [t.lit, s.on, true],
      [t.dark, after, false],
    ]) {
      eq(meta(state, lamp).powered, power);
      same(
        actions(v).filter((a) => a.endsWith(lamp) && !a.startsWith("observe:")),
        [power ? off : on],
      );
      same(pos(state, lamp), pos(before, lamp));
    }
    result(t.changed, true);
    result(t.repeat, true, true);
    result(t.take, false);
    unchanged(s.on, replay);
    unchanged(after, s.denied);
  } else if (id === "H-04") {
    if (b === "race") {
      eq(t.race.length, 2);
      eq(new Set(t.race.map((r) => r.pid)).size, 2);
      same(
        t.race.map((r) => r.input.personaId),
        [A, B],
      );
      const winner = one(t.race, (r) => r.receipt.accepted).input.personaId;
      eq(pos(after, "item:torch").holder_persona_id, winner);
      one(
        after.item_ledger,
        (l) => l.primitive === "take" && l.actor_id === winner && l.item_id === "item:torch",
      );
      for (const [i, r] of t.race.entries()) {
        const ok = r.input.personaId === winner;
        result(r.receipt, ok);
        result(t.rerun[i], ok, true);
      }
    } else {
      eq(pos(s.start, houseLamp).place_id, home);
      eq(actor(before).current_location_id, "kitchen");
      eq(pos(before, houseLamp).holder_persona_id, A);
      eq(pos(before, houseLamp).container_id, null);
      const good = b === "carry";
      result(t.move, good);
      result(t.repeat, good, true);
      const c = one(before.world_containers, (c) => c.container_id === "slot:small");
      if (b === "full") {
        eq(c.capacity, 1);
        eq(pos(before, "item:filler").container_id, c.container_id);
      }
      if (b === "unauthorized") {
        eq(c.access_policy, "owner_only");
        eq(c.owner_persona_id, B);
      }
      if (good) eq(pos(after, houseLamp).container_id, "slot:small");
      else unchanged(before, after);
    }
    unchanged(after, replay);
  } else if (id === "H-05") {
    eq(item(before, lamp).owner_persona_id, A);
    eq(pos(before, lamp).place_id, "synthetic-patio");
    for (const views of [t.owner, t.current, t.peer, t.peerAfter]) {
      const [local, route] = views;
      same(local.items, route.items);
      same(actions(local), actions(route));
      eq(route.op.currentLocation.placeId, "synthetic-patio");
    }
    assert(actions(t.owner[0]).includes(on));
    one(t.owner[0].items, (i) => i.itemId === lamp);
    for (const views of [t.peer, t.peerAfter, ...(b === "read-off" ? [t.current] : [])])
      assert(!/item:light|阅读灯/.test(JSON.stringify(views)));
    if (b !== "identity") {
      const key = b === "read-off" ? "s5_reality_projection" : "s5_item_writes";
      eq(one(before.kill_switches, (r) => r.switch_key === key).disabled, 1);
    }
    result(t.use, b === "identity");
    if (b !== "identity") unchanged(before, after);
    else eq(meta(after, lamp).powered, true);
  } else {
    const cloth = "item:household:reader:cloth";
    result(t.use, true);
    eq(t.use.forgedAttemptIgnored, true);
    one(
      after.item_ledger,
      (l) => l.item_id === cloth && l.primitive === "use:wipe" && l.event_id === t.use.event.eventId,
    );
    same(pos(before, cloth), pos(replay, cloth));
    same(meta(replay, cloth), {});
    unchanged(after, replay);
    one(t.visible.items, (i) => i.itemId === cloth);
    same(before.daily_plans, after.daily_plans);
    assert(!/消耗/.test(t.use.event.summary));
  }
}
function labels(id, b) {
  if (id === "H-01") return ["before", "preview", "installed", "after", "replay"];
  if (id === "H-03") return ["before", "on", "replay", "after", "denied"];
  if (id === "H-05") return ["before", "after"];
  if (id === "E-02")
    return ["dark", "after", "before", ...(b === "correction" ? ["observed"] : []), "replay"];
  return [
    ...(id === "H-04" && b !== "race" ? ["start"] : []),
    ...(id === "E-01" ? ["selected"] : []),
    "before",
    ...(id === "E-03" ? Array.from({ length: 10 }, (_, i) => "wake" + (i + 1)) : []),
    "after",
    "replay",
  ];
}
export function inspect(m, { name, id, branch }, sealed) {
  const root = m.roots.EMA_S5_EVIDENCE_ROOT,
    dir = owned(root + "/" + name, true);
  const list = labels(id, branch),
    files = ["trace.json", "execution.json", ...list.map((x) => x + ".sqlite")];
  same(fs.readdirSync(dir).sort(), [...files].sort());
  const hashes = Object.fromEntries(files.map((f) => [f, sha(dir + "/" + f)]));
  if (sealed) assert.deepEqual(hashes, sealed.hashes, "changed evidence: " + name);
  const t = load(dir + "/trace.json"),
    execution = load(dir + "/execution.json");
  eq(t.name, name);
  eq(t.manifest, sha(root + "/manifest.json"));
  eq(t.runId, m.runId);
  eq(execution.name, name);
  eq(execution.exit, 0);
  same(t.pragmas, ["wal", 5000, 1000]);
  eq(t.denied, 0);
  same(
    t.snaps.map((x) => x.label),
    list,
  );
  const s = Object.fromEntries(list.map((key) => [key, readonly(dir + "/" + key + ".sqlite")]));
  const time = Object.fromEntries(t.snaps.map((x) => [x.label, x.now]));
  const attempts = t.turns.reduce((n, x) => n + x.calls.length, 0);
  eq(s.after.task_budget_ledger.length, attempts);
  if (id === "E-03" || id === "H-02" || branch === "wish") {
    eq(t.rejectedKey, t.turns[0].key);
    unchanged(s.after, s.replay, [
      ...effects,
      "execution_guard",
      "task_budget_ledger",
      "daily_budget_totals",
    ]);
  } else eq(t.turns.length, 0);
  let chain = false;
  if (id === "E-01") e1(t, s, time, branch);
  else if (id === "E-02") e2(t, s, time, branch);
  else if (id === "E-03") chain = scheduled(t, s, time, branch);
  else household(t, s, id, branch);
  const promptOptionCount = (prompt) =>
    Array.from(String(prompt || "").matchAll(/^([A-Z]+)\/(\d+)\. (.+)$/gm)).length;
  const menuSizes = t.turns
    .filter((x) => x.calls.length)
    .map((x) => promptOptionCount(x.calls[0].prompt));
  const outsideMenuBounds = menuSizes.filter((n) => n < 2 || n > 16).length;
  return { name, execution, hashes, simulatedText: attempts, chain, menuSizes, outsideMenuBounds };
}
export function assemble(m, rows, finished) {
  const { bound, roots, runId, started } = m;
  same(
    rows.map((r) => r.name),
    cases.map((c) => c.name),
  );
  let end = started,
    group,
    first;
  for (const { execution: x } of rows) {
    const id = x.name.slice(0, 4);
    if (group !== id) {
      group = id;
      first = x.started;
    }
    assert(
      Number.isSafeInteger(x.started) &&
        Number.isSafeInteger(x.finished) &&
        x.started >= end &&
        x.finished >= x.started &&
        x.finished - first <= bound.caseMs,
    );
    end = x.finished;
  }
  assert(Number.isSafeInteger(finished) && finished >= end && finished - started <= bound.totalMs);
  // Compare the causal inputs, excluding generated identities, issuance tokens and
  // the lamp's initial power-dependent origin metadata. No writable control world.
  const initial = (branch) => {
    const s = readonly(roots.EMA_S5_EVIDENCE_ROOT + "/E-03-" + branch + "/before.sqlite");
    const { fact_token, ...presence } = actor(s);
    return {
      presence,
      book: item(s, book),
      placements: s.item_placements,
      containers: s.world_containers,
      switches: s.kill_switches,
      slot: pos(s, lamp),
      definitions: s.item_definitions,
      locations: s.world_places,
      lightType: item(s, lamp).definition_ref,
    };
  };
  same(initial("off"), initial("on"), "unmatched positive initial conditions");
  const chains = rows.filter((x) => x.chain).length;
  const outsideMenuBounds = rows.reduce((n, r) => n + r.outsideMenuBounds, 0);
  const menuSizes = rows.flatMap((r) => r.menuSizes);
  return {
    version,
    runId,
    manifestSha256: sha(roots.EMA_S5_EVIDENCE_ROOT + "/manifest.json"),
    finished,
    rows,
    summary: {
      branches: rows.length,
      outsideMenuBounds,
      minMenu: Math.min(...menuSizes),
      maxMenu: Math.max(...menuSizes),
      simulatedText: rows.reduce((n, r) => n + r.simulatedText, 0),
      chains,
      positive: 2,
      boundaries: 3,
      verdict: outsideMenuBounds === 0 && chains >= 1 ? "PASS" : "FAIL",
    },
    acceptanceClaim: outsideMenuBounds === 0 && chains >= 1,
    gaps: [
      ...(outsideMenuBounds ? ["L2 bounded menu outside [2, 16] range."] : []),
      ...(chains < 1 ? ["E-03 causal chain count < 1."] : []),
    ],
  };
}
