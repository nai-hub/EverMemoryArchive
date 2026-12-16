#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs, isDeepStrictEqual } from "node:util";
import assert from "node:assert/strict";
import {
  binding,
  ids,
  schema,
  fixtures,
  selectedGroups,
  groups,
  validateSelection,
  checkRoots,
  load,
  fileHash,
  digest,
  zero,
  repo,
  privatePath,
} from "./s5-acceptance-common.mjs";
import { oracle } from "./s5-acceptance-oracle.mjs";

function time(value) {
  assert.equal(new Date(value).toISOString(), value);
  return Date.parse(value);
}
export function assemble(m, finishedAtUtc) {
  validateSelection(m.selected);
  const { EMA_S5_EVIDENCE_ROOT: root, EMA_WORLD_DATA_DIR: data } = checkRoots(m.roots);
  const drills = {},
    hashes = {},
    commands = {},
    reports = {};
  for (const name of selectedGroups(m.selected)) {
    const prefix = root + "/" + name,
      c = (commands[name] = load(prefix + ".json"));
    assert(
      c.runId === m.runId &&
        c.name === name &&
        c.cwd === repo &&
        c.argv.at(-1) === name &&
        time(c.start) >= time(m.frozen_at_utc) &&
        time(c.end) >= time(c.start) &&
        time(c.end) <= time(finishedAtUtc),
      "invalid command identity or timestamps",
    );
    assert.equal(c.stdoutSha256, fileHash(prefix + ".stdout"));
    assert.equal(c.stderrSha256, fileHash(prefix + ".stderr"));
    let r;
    try {
      r = JSON.parse(fs.readFileSync(privatePath(prefix + ".stdout"), "utf8"));
    } catch {
      assert.notEqual(c.exitCode, 0);
    }
    if (r) {
      assert(r.runId === m.runId && r.name === name, "cross-run evidence");
      reports[name] = r;
    }
    const d = (drills[name] = r ? oracle(data + "/" + name, name, r) : { errors: ["no machine result"] });
    if (c.exitCode !== 0 || c.signal || c.error)
      d.errors.push(`exit=${c.exitCode} ${c.signal ?? c.error ?? ""}`);
    hashes[name] = digest({ command: fileHash(prefix + ".json"), oracle: d });
  }
  const cases = ids.map((caseId) => {
    const selected = m.selected.includes(caseId),
      names = selected ? groups(caseId) : [],
      unmeasured = fixtures[caseId.slice(3)][1];
    const errors = names.flatMap((key) => drills[key].errors.map((e) => key + ": " + e));
    if (
      names.reduce((t, k) => t + time(commands[k].end) - time(commands[k].start), 0) >
      m.environment.caseTimeoutMs
    )
      errors.push("case timeout");
    const attemptCounts = { ...zero, authorityCommit: 0, retries: 0 };
    for (const name of names) {
      for (const k in attemptCounts) {
        const n = k === "authorityCommit" ? drills[name].authorityCommit : reports[name]?.attempts[k];
        if (n !== undefined) {
          assert(Number.isSafeInteger(n) && n >= 0);
          attemptCounts[k] += n;
        }
      }
    }
    const result = !selected ? "NOT_RUN" : errors.length ? "FAIL" : unmeasured ? "BLOCKED" : "PASS";
    return {
      caseId,
      result,
      p0: 0,
      p1: Number(result === "FAIL"),
      attemptCounts,
      attemptScope: "isolated kernel, no provider/channel adapters; shared drills are not additive",
      drills: names,
      errors,
      unmeasured: !selected ? ["not selected"] : unmeasured ? [unmeasured] : [],
      evidenceSha256: names.map((n) => hashes[n]),
    };
  });
  const count = (s) => cases.filter((c) => c.result === s).length;
  const summary = {
    total: cases.length,
    passed: count("PASS"),
    failed: count("FAIL"),
    blocked: count("BLOCKED"),
    notRun: count("NOT_RUN"),
    p0: cases.reduce((n, c) => n + c.p0, 0),
    p1: cases.reduce((n, c) => n + c.p1, 0),
  };
  const cards = Object.fromEntries(
    ["AS", "AE", "CR", "EO", "AB"].map((key) => {
      const states = cases.filter((c) => c.caseId.startsWith(`S5-${key}-`)).map((c) => c.result);
      return [key, states.includes("FAIL") ? "FAIL" : states.every((x) => x === "PASS") ? "PASS" : "BLOCKED"];
    }),
  );
  const executed = cases
    .filter((c) => c.drills.length && c.drills.every((n) => reports[n]))
    .map((c) => c.caseId);
  const blockers = [...m.drift];
  if (time(finishedAtUtc) - time(m.frozen_at_utc) > m.environment.globalTimeoutMs)
    blockers.push("global timeout");
  const acceptanceClaim =
    !blockers.length &&
    summary.passed === ids.length &&
    !summary.p0 &&
    !summary.p1 &&
    Object.values(cards).every((x) => x === "PASS") &&
    executed.length === ids.length;
  return {
    schemaVersion: schema,
    runId: m.runId,
    stage: "S5",
    templateOnly: false,
    startedAtUtc: m.frozen_at_utc,
    finishedAtUtc,
    manifestSha256: fileHash(root + "/manifest.json"),
    environmentSha256: digest(m.environment),
    discovered: ids,
    selected: m.selected,
    executed,
    drills,
    cases,
    cards,
    summary,
    blockers,
    acceptanceClaim,
  };
}
function verify() {
  const str = { type: "string" },
    args = parseArgs({
      options: {
        input: str,
        manifest: str,
        schema: str,
        "require-all-cases": { type: "boolean" },
        "require-p0": str,
        "require-p1": str,
      },
    }).values;
  assert.equal(args.schema ?? schema, schema);
  assert.equal(args["require-p0"] ?? "0", "0");
  assert.equal(args["require-p1"] ?? "0", "0");
  const root = path.dirname(
    args.input ?? args.manifest ?? (process.env.EMA_S5_EVIDENCE_ROOT || "") + "/result.json",
  );
  assert(/^\/tmp\/ema-s5-evidence[.-][a-zA-Z0-9]{6,32}$/.test(root), "unsafe evidence root");
  privatePath(root, true);
  assert.equal(args.input ?? root + "/result.json", root + "/result.json");
  assert.equal(args.manifest ?? root + "/manifest.json", root + "/manifest.json");
  const m = load(root + "/manifest.json"),
    actual = load(root + "/result.json");
  assert.equal(m.roots.EMA_S5_EVIDENCE_ROOT, root);
  checkRoots(m.roots);
  assert.equal(actual.schemaVersion, schema);
  assert.equal(actual.templateOnly, false);
  assert.equal(actual.runId, m.runId);
  assert.deepEqual(
    actual.cases.map((c) => c.caseId),
    ids,
  );
  for (const [key, value] of Object.entries(binding()))
    assert(isDeepStrictEqual(m[key], value), "manifest mismatch: " + key);
  const expected = assemble(m, actual.finishedAtUtc);
  for (const key in expected)
    assert(isDeepStrictEqual(actual[key], expected[key]), "result/evidence mismatch: " + key);
  console.log(
    JSON.stringify({
      oracle: "recomputed",
      summary: expected.summary,
      cards: expected.cards,
      blockers: expected.blockers,
      acceptanceClaim: expected.acceptanceClaim,
    }),
  );
  for (const key of ["discovered", "selected", "executed"])
    assert.deepEqual([...actual[key]].sort(), [...ids].sort(), key + " ID mismatch");
  for (const key of ["notRun", "blocked", "failed", "p0", "p1"])
    assert.equal(expected.summary[key], 0, "nonzero " + key);
  assert(expected.acceptanceClaim, "approval prerequisites unmet");
}
if (import.meta.main)
  try {
    verify();
  } catch (e) {
    console.error("S5 NO-GO:", e.message.slice(0, 400));
    process.exitCode = 1;
  }
