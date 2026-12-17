import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { stage, verify } from "../scripts/personas.mjs";
import { readPersonaAssets } from "../packages/ema/dist/training/persona-assets.js";

const packages = resolve(import.meta.dirname, "../packages");
function fixture(t) {
  const src = mkdtempSync(join(tmpdir(), "ema-m0-"));
  t.after(() => rmSync(src, { recursive: true, force: true }));
  const atori = join(src, "ema-beta/personas/atori");
  cpSync(join(packages, "ema-persona-atori/persona"), atori, { recursive: true });
  cpSync(join(packages, "ema-persona-sakana/persona"), join(src, "ema/personas/sakana-kawaii"), {
    recursive: true,
  });
  return { src, atori, dest: join(src, "new") };
}

test("same ID in the two template locations has the same bytes", () => {
  const core = readPersonaAssets(join(packages, "ema-persona-atori/persona"), "atori");
  assert.deepEqual(
    core.digests,
    readPersonaAssets(join(packages, "use-ema/builtin-personas/atori"), "atori").digests,
  );
  assert.throws(() => readPersonaAssets(join(packages, "ema-persona-aoi-rei/persona"), "atori"));
  assert.ok(
    readPersonaAssets(join(packages, "ema-persona-aoi-rei/persona"), "aoi_rei").personality,
  );
});
test("private card changes survive, unrelated records stay outside, replay is inert", (t) => {
  const { src, atori, dest } = fixture(t);
  const profile = join(atori, "persona.toml");
  const original = readFileSync(profile, "utf8");
  writeFileSync(profile, original + "\n# local edit\n");
  writeFileSync(join(atori, "config.toml"), "untouched");
  assert.equal(stage(src, dest), "dry-run");
  assert.ok(!existsSync(dest));
  assert.equal(stage(src, dest, true), "staged");
  const [a, s] = verify(dest);
  assert.deepEqual(readFileSync(join(a.dir, "persona.toml")), readFileSync(profile));
  assert.ok(a.checkpoint.trainedPersonality && s.checkpoint.personality);
  assert.ok(!existsSync(join(a.dir, "config.toml")));
  assert.equal(readFileSync(join(atori, "config.toml"), "utf8"), "untouched");
  assert.equal(stage(src, dest, true), "unchanged");
  writeFileSync(profile, original);
  assert.throws(() => stage(src, dest, true), /Different snapshot/);
  assert.deepEqual(verify(dest)[0].digests, a.digests);
  writeFileSync(join(a.dir, "persona.toml"), original);
  assert.throws(() => verify(dest), /integrity/);
});
test("symlink escape and conflicting checkpoint fail before publishing", (t) => {
  const { src, atori, dest } = fixture(t);
  const cp = join(atori, "trained-checkpoint.json");
  writeFileSync(cp, JSON.stringify({ personaId: "other", personality: { name: "other" } }));
  assert.throws(() => stage(src, dest, true), /identity/);
  rmSync(cp);
  symlinkSync(join(atori, "package.json"), cp);
  assert.throws(() => stage(src, dest, true), /unsafe/);
  assert.ok(!existsSync(dest));
});

test("unlabelled legacy checkpoints are distinguished from ID matches", (t) => {
  const { src, atori, dest } = fixture(t);
  const cp = join(atori, "trained-checkpoint.json");
  assert.equal(readPersonaAssets(atori, "atori").identityEvidence, "name");
  writeFileSync(cp, JSON.stringify({ trainedPersonality: { name: "other" } }));
  assert.throws(() => stage(src, dest, true), /identity/);
  writeFileSync(cp, JSON.stringify({ trainedPersonality: { version: "legacy" } }));
  assert.equal(readPersonaAssets(atori, "atori").identityEvidence, "source-only");
});
