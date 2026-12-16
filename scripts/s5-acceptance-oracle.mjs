// Deliberately SQL-only: immutable closed snapshots; never load any EMA modules.
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { privatePath, fileHash, digest, scale, zero } from "./s5-acceptance-common.mjs";
const { equal: eq, deepEqual: same } = assert;
const required =
  "actor_presence life_activities daily_plans commit_receipts committed_events world_items item_placements item_reservations item_observations item_ledger task_budget_ledger daily_budget_totals kill_switches effect_evidence execution_guard world_objects world_places item_legacy_mappings".split(
    " ",
  );
function readonly(path, fn) {
  privatePath(path);
  for (const suffix of ["-wal", "-shm", "-journal"])
    assert(
      !fs
        .readdirSync(path.slice(0, path.lastIndexOf("/")))
        .includes(path.slice(path.lastIndexOf("/") + 1) + suffix),
      "not quiescent",
    );
  const db = new DatabaseSync(`file:${path}?mode=ro&immutable=1`, {
    readOnly: true,
    allowExtension: false,
    defensive: true,
  });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    eq(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    same(db.prepare("PRAGMA foreign_key_check").all(), []);
    return fn(db);
  } finally {
    db.close();
  }
}
function inspect(path) {
  return readonly(path, (db) => {
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    for (const t of required) assert(tables.includes(t), "missing " + t);
    same(
      db
        .prepare("PRAGMA table_info(item_placements)")
        .all()
        .filter((c) => c.pk)
        .map((c) => c.name),
      ["world_id", "item_id"],
    );
    const rows = {},
      summary = {};
    for (const t of tables) {
      assert(/^\w+$/.test(t));
      const data = db.prepare(`SELECT * FROM "${t}"`).all();
      rows[t] = data;
      summary[t] = { count: data.length, sha256: digest(data.map((row) => JSON.stringify(row)).sort()) };
    }
    const switches = Object.fromEntries(rows.kill_switches.map((s) => [s.switch_key, s.disabled]));
    same([switches.bilibili_write, switches.qq_group_observer, switches.s5_outbound_claim_guard], [1, 1, 0]);
    for (const row of [...rows.task_budget_ledger, ...rows.daily_budget_totals])
      for (const key of [
        "text_attempts",
        "embedding_attempts",
        "cost_usd",
        "input_tokens",
        "output_tokens",
        "retrieval_tokens",
        "context_items",
      ])
        eq(row[key], 0, "G1 budget " + key);
    assert(rows.world_items.length <= 1);
    eq(rows.item_placements.length, rows.world_items.length);
    for (const item of rows.world_items) {
      eq(item.quantity, 1);
      const placement = rows.item_placements.find(
        (p) => p.world_id === item.world_id && p.item_id === item.item_id,
      );
      assert(placement);
      eq(Boolean(placement.holder_persona_id), placement.placement_type === "actor_held");
      assert(placement.holder_persona_id || placement.place_id || placement.container_id);
    }
    const events = new Map(rows.committed_events.map((e) => [e.event_id, e]));
    for (const row of rows.commit_receipts) {
      const r = JSON.parse(row.receipt_json);
      if (row.idempotency_key.startsWith("s5:evolution:")) {
        eq(r.reasonCode, "PLACE_UNLOCKED");
        eq(r.event.personaId, row.persona_id);
      } else {
        eq(r.receiptId, row.receipt_id);
        eq(r.personaId, row.persona_id);
      }
      if (r.event) eq(events.get(r.event.eventId)?.persona_id, row.persona_id);
    }
    for (const row of rows.item_ledger)
      if (row.primitive !== "migrate") eq(events.get(row.event_id)?.persona_id, row.actor_id);
    eq(new Set(rows.item_ledger.map((r) => r.effect_key)).size, rows.item_ledger.length);
    for (const row of rows.effect_evidence) assert(events.has(row.event_id), "orphan evidence");
    for (const row of rows.item_observations)
      if (row.evidence_id) assert(rows.effect_evidence.some((e) => e.evidence_id === row.evidence_id));
    for (const a of rows.life_activities) assert(a.attempt_count <= 24);
    for (const p of rows.daily_plans) assert(Array.isArray(JSON.parse(p.items_json)));
    return { rows, summary, sha256: fileHash(path) };
  });
}
function percentile(values, p) {
  assert(values.every((n) => Number.isFinite(n) && n >= 0));
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
}
function loadTest(dir, name, report, a, out) {
  const [actors, count] = scale[Number(name.at(-1)) - 1];
  const m = report.metrics;
  same([m.actors, m.count, m.samples.length, m.locks.length, m.coldOpens], [actors, count, count, count, 3]);
  assert(m.batches.every((n) => n > 0 && n <= 20));
  eq(
    m.batches.reduce((x, y) => x + y, 0),
    count,
  );
  const metrics = (out.capacity = {
    actors,
    count,
    p95: percentile(m.samples, 0.95),
    p99: percentile(m.samples, 0.99),
    lockP95: percentile(m.locks, 0.95),
    lockMax: Math.max(...m.locks),
    walBytes: m.walBytes,
    busy: m.busy,
    duplicates: m.duplicates,
  });
  same(
    [
      a.actor_presence.length,
      a.execution_guard.length,
      a.committed_events.filter((e) => e.kind === "presence_moved").length,
      a.commit_receipts.length,
      a.task_budget_ledger.length,
    ],
    [actors, count, count, count, count],
  );
  const unlocks = a.committed_events.filter((e) => e.kind === "place_unlocked");
  eq(a.committed_events.length, count + unlocks.length);
  const evolutionByDay = {};
  for (const e of unlocks) {
    const day = new Date(e.occurred_at + 28800000).toISOString().slice(0, 10);
    evolutionByDay[day] = (evolutionByDay[day] ?? 0) + 1;
  }
  metrics.evolutionByDay = evolutionByDay;
  metrics.opportunityCount = m.opportunity.length;
  if (
    m.opportunity.length < 4 ||
    m.opportunity.length > 8 ||
    !["action:rest", "action:no_action"].every((id) => m.opportunity.includes(id))
  )
    out.errors.push("DecisionOpportunity.allowedTransitions outside 4..8 or missing fallback");
  if (Object.values(evolutionByDay).some((n) => n > 1)) out.errors.push("world/day place_unlocked > 1");
  const queue = dir + "/queue.sqlite";
  out.queueSha256 = fileHash(queue);
  const jobs = readonly(queue, (db) => db.prepare("SELECT * FROM jobs ORDER BY id").all());
  eq(jobs.length, count);
  const keyMap = (table, field) => new Map(table.map((row) => [row[field], row]));
  const guards = keyMap(a.execution_guard, "natural_key"),
    receipts = keyMap(a.commit_receipts, "idempotency_key"),
    tasks = keyMap(a.task_budget_ledger, "natural_key");
  const byDay = {};
  for (const event of a.committed_events) {
    const key = event.persona_id + ":" + Math.floor((event.occurred_at + 28800000) / 86400000);
    byDay[key] = (byDay[key] ?? 0) + 1;
    assert(byDay[key] <= 48, "daily action limit");
  }
  for (const j of jobs) {
    eq(j.done, 1);
    eq(guards.get(j.key)?.status, "completed");
    eq(receipts.get(j.key)?.persona_id, j.actor);
    eq(tasks.get(j.key)?.persona_id, j.actor);
  }
  assert(
    metrics.p95 <= 50 &&
      metrics.p99 <= 150 &&
      metrics.lockP95 <= 25 &&
      metrics.lockMax <= 200 &&
      m.walBytes > 0 &&
      m.walBytes < 16 * 1024 ** 2 &&
      m.busy === 0 &&
      m.duplicates === 0,
    "SLO breach",
  );
}
export function oracle(dir, name, report) {
  const out = { snapshots: {}, errors: [] };
  try {
    privatePath(dir, true);
    eq(name, report.name);
    assert(!report.error, report.error);
    same(report.pragmas, ["wal", 5000, 1000]);
    assert(report.freeBytes >= 512 * 1024 ** 2);
    eq(report.blockedNetwork, 0);
    same(report.attempts, { ...zero, retries: name === "race" ? 2 : 0 });
    assert(report.branches.length > 0);
    const dbs = {};
    for (const key of [
      ...report.snapshots,
      "world-kernel",
      ...(name === "migration" ? ["restore/world-kernel"] : []),
    ]) {
      if (key === "restore/world-kernel") privatePath(dir + "/restore", true);
      else assert(/^[a-zA-Z0-9-]+$/.test(key));
      const { rows, summary, sha256 } = inspect(dir + "/" + key + ".sqlite");
      dbs[key] = rows;
      out.snapshots[key] = { sha256, summary };
    }
    const { before: b, after: a } = dbs;
    const identical = (x, y, except = []) => {
      const left = out.snapshots[x].summary,
        right = out.snapshots[y].summary;
      same(Object.keys(left), Object.keys(right));
      for (const table in left)
        if (!except.includes(table)) same(left[table], right[table], `${x} -> ${y}: ${table} changed`);
    };
    identical("after", "world-kernel");
    eq(a.item_reservations.filter((r) => r.status === "active").length, 0);
    out.authorityCommit = a.commit_receipts.length - b.commit_receipts.length;
    const branch = (label) => {
      const r = report.branches.find((x) => x.label === label);
      assert(r, "missing " + label);
      return r.data;
    };
    const book = "item:short-story-book";
    if (name.startsWith("scale")) loadTest(dir, name, report, a, out);
    else if (name === "migration") {
      eq(branch("dry1").hash, branch("dry2").hash);
      eq(branch("dry1").writes + branch("dry2").writes, 0);
      const m = dbs.applied;
      eq(b.world_items.length, 0);
      eq(m.world_items[0].item_id, book);
      eq(m.item_placements[0].place_id, "study-desk");
      eq(m.item_ledger.length, 1);
      eq(m.item_ledger[0].primitive, "migrate");
      eq(m.item_ledger[0].effect_key, branch("apply"));
      eq(m.world_items[0].origin_event_id, m.item_ledger[0].event_id);
      const legacy = b.world_objects.find((o) => o.object_id === "obj:short-story-book");
      assert(legacy.state_text.includes("书签"));
      eq(m.world_items[0].state_text, legacy.state_text);
      assert(JSON.parse(m.world_items[0].meta_json).bookmark.includes("书签"));
      eq(m.item_legacy_mappings.length, 1);
      eq(m.item_legacy_mappings[0].item_id, book);
      eq(m.item_legacy_mappings[0].status, "migrated");
      same(
        m.world_objects.map((r) => ({ ...r })),
        b.world_objects.map((r) =>
          r === legacy ? { ...r, projection_only: 1, migrated_item_id: book } : { ...r },
        ),
      );
      identical("before", "applied", [
        "world_objects",
        "world_items",
        "item_legacy_mappings",
        "item_placements",
        "item_ledger",
        "world_containers",
        "item_definitions",
        "kernel_meta",
      ]);
      for (const x of ["repeat1", "repeat2"]) identical("applied", x);
      for (const x of ["restart1", "restart2", "restart3", "restored", "restore/world-kernel", "after"])
        identical("moved", x);
      eq(a.item_placements[0].place_id, "home-living-room");
      same(
        a.item_ledger.map((l) => l.primitive),
        ["migrate", "take", "place"],
      );
    } else if (["missing", "private", "conflict"].includes(name)) {
      identical("before", "dry");
      identical("dry", "quarantined", ["item_legacy_mappings"]);
      identical("quarantined", "after");
      eq(a.item_legacy_mappings[0].status, "quarantined");
      eq(a.item_legacy_mappings[0].item_id, null);
    } else if (["race", "epoch"].includes(name)) {
      for (const label of name === "race" ? ["take", "place", "rollback"] : ["stale"]) {
        const pair = branch(label);
        eq(pair.length, 2);
        eq(new Set(pair.map((x) => x.pid)).size, 2);
        assert(pair.every((x) => x.pid !== report.pid && x.network === 0));
        if (label === "rollback") assert(pair.every((x) => x.fault === "fixture_write_failure"));
        else if (label === "stale")
          assert(pair.every((x) => x.delta === 0 && x.reason === "STALE_GENERATION"));
        else {
          const winners = pair.filter((x) => x.accepted);
          eq(winners.length, 1);
          const winner = winners[0];
          assert(
            a.item_ledger.some(
              (l) => l.primitive === label && l.event_id === winner.event && l.actor_id === winner.actor,
            ),
          );
          assert(a.commit_receipts.some((r) => r.receipt_id === winner.receipt));
        }
      }
      if (name === "race") {
        identical("held", "rollback");
        eq(dbs.held.item_placements[0].holder_persona_id, branch("take").find((x) => x.accepted).actor);
        eq(a.item_placements[0].place_id, "study-desk");
        eq(
          a.item_placements[0].container_id,
          branch("place")[0].accepted ? "slot:study-desk:surface" : "container:test-box",
        );
        eq(a.item_ledger.length, b.item_ledger.length + 2);
        eq(out.authorityCommit, 2);
        eq(a.committed_events.length, b.committed_events.length + 2);
        same(a.item_observations, b.item_observations);
      } else {
        identical("advanced", "after");
        assert(a.actor_presence.every((p) => p.authority_epoch === 2 && p.runtime_generation === 2));
      }
    } else if (name === "journey") {
      identical("before", "declined", ["s3_proposals", "s5_book_journeys", "book_journeys", "kernel_meta"]);
      eq(dbs.partial.item_placements[0].holder_persona_id, "alpha");
      eq(dbs.completed.item_placements[0].place_id, "balcony");
      eq(a.item_placements[0].holder_persona_id, "alpha");
      const read = a.item_ledger.filter((l) => l.primitive === "use:read");
      eq(read.length, 1);
      eq(read[0].item_id, book);
      const e = a.committed_events.find((x) => x.event_id === read[0].event_id);
      eq(e.location_id, "balcony");
      eq(e.activity_id, "book:" + branch("journey").proposalId);
      assert(a.committed_events.filter((x) => x.occurred_at >= e.occurred_at + 86400000).length >= 25);
    } else if (name === "observer") {
      same(branch("shared"), [[book], [book]]);
      eq(dbs.stale.item_observations.find((r) => r.persona_id === "bravo").status, "stale");
      eq(a.item_placements[0].container_id, "container:test-box");
      eq(a.actor_presence.length, 2);
      same(
        a.actor_knowledge.filter((x) => x.topic_key === "private-topic").map((x) => x.persona_id),
        ["alpha"],
      );
    } else if (name === "source") {
      identical("before", "denied");
      identical("onsite", "after");
      eq(a.world_items.length + a.committed_events.length, 0);
      same(a.actor_knowledge, b.actor_knowledge);
      same(
        report.branches.map((r) => r.data.reasonCode),
        [
          "UNKNOWN_SOURCE",
          "UNKNOWN_SOURCE",
          "UNKNOWN_SOURCE",
          "UNKNOWN_SOURCE",
          "UNREACHABLE_LOCATION",
          "CAPABILITY_CLOSED_OR_DISABLED",
          "UNINSPECTED_STOCK",
          "UNINSPECTED_STOCK",
          "OBSERVED_SOLD_OUT",
        ],
      );
    } else if (name === "evolve") {
      same(dbs.approved.world_places, b.world_places);
      eq(a.world_places.length, b.world_places.length + 1);
      eq(a.world_items.length + a.world_capabilities.length + a.daily_plans.length, 0);
      identical("committed", "after");
    } else if (name === "joint" || name === "claims") {
      identical("before", "after");
      eq(report.branches.length, name === "joint" ? 8 : 10);
    } else if (name === "plan") {
      eq(a.daily_plans.length, 1);
      const items = JSON.parse(a.daily_plans[0].items_json);
      eq(items.length, 1);
      eq(items[0].itemId, branch("fenced"));
      eq(items[0].revision, 2);
    } else if (name === "ttl") {
      same(a.item_reservations.map((r) => r.status).sort(), ["expired", "released"]);
      eq(a.item_placements[0].holder_persona_id, "alpha");
    } else if (name === "switches") {
      identical("before", "after", ["kill_switches", "kernel_meta"]);
      const flags = (rows) =>
        Object.fromEntries(rows.kill_switches.map((r) => [r.switch_key, Boolean(r.disabled)]));
      same(branch("defaults"), flags(b));
      same(branch("stopped"), flags(a));
      for (const key of [
        "s5_commitment_admission",
        "s5_item_writes",
        "s5_reality_projection",
        "s5_world_evolution",
      ])
        if (!flags(b)[key]) out.errors.push("expected disabled by default: " + key);
      for (const key of [
        "s5_commitment_admission",
        "s5_item_writes",
        "s5_reality_projection",
        "s5_world_evolution",
        "proactive_outbound",
        "world_evolution",
      ])
        assert(flags(a)[key]);
    } else if (name === "replay") {
      identical("committed", "replayed");
      identical("replayed", "after", ["kill_switches", "kernel_meta"]);
      eq(a.execution_guard[0].status, "delivery_unknown");
      eq(a.item_placements[0].holder_persona_id, "alpha");
      eq(a.task_budget_ledger.length, 2);
    } else if (name === "movement") {
      eq(a.item_ledger.length, 1);
      assert(a.committed_events.some((e) => e.location_id === "balcony"));
    } else assert.fail("unregistered drill");
  } catch (e) {
    out.errors.push(e.message.slice(0, 450));
  }
  return out;
}
