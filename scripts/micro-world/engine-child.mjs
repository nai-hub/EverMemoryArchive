import { WorldModel } from "@sharpee/world-model";
import { bench, simulate, hash, upgrade } from "./engine-bench.mjs";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [mode, dir, ...numbers] = process.argv.slice(2);
function run() {
  if (mode === "bench") return bench(...numbers.map(Number));
  const file = join(dir, "day15.json");
  if (mode === "save") {
    const { samples, state } = simulate(null, 15);
    const { w, ...index } = state;
    writeFileSync(join(dir, "checkpoint.json"), w.toJSON(), { flag: "wx", mode: 0o600 });
    const old = w.createEntity("旧设备", "object");
    const id = old.id;
    assert.ok(w.moveEntity(id, index.places[0]));
    const legacy = w.toJSON();
    const next = w.createEntity("新设备", "object").id;
    writeFileSync(file, JSON.stringify({ index, raw: legacy, id, next }), {
      flag: "wx",
      mode: 0o600,
    });
    return { samples, id, sha: hash(legacy), next };
  }
  assert.equal(mode, "restore");
  const { index, raw, id, next } = JSON.parse(readFileSync(file, "utf8"));
  const w = new WorldModel();
  w.loadJSON(raw);
  assert.deepEqual(JSON.parse(w.toJSON()), JSON.parse(raw));
  const before = hash(w.toJSON());
  upgrade(w, id);
  const first = w.toJSON();
  upgrade(w, id);
  assert.equal(w.toJSON(), first);
  const restored = new WorldModel();
  restored.loadJSON(first);
  assert.equal(restored.toJSON(), first);
  const original = JSON.parse(raw),
    changed = JSON.parse(first);
  const prior = original.entities.find((r) => r.id === id).entity,
    after = changed.entities.find((r) => r.id === id).entity;
  assert.equal(after.traits.length, prior.traits.length + 1);
  assert.equal(after.traits.at(-1).isOn, false);
  assert.equal(after.traits.at(-1).type, "switchable");
  after.traits.pop();
  after.version = prior.version;
  assert.deepEqual(changed, original);
  assert.equal(restored.createEntity("新设备", "object").id, next);
  assert.ok(!w.getEntity(next));
  // Keep legacy migration independent from the replay, including its ID counter.
  const fresh = new WorldModel();
  fresh.loadJSON(readFileSync(join(dir, "checkpoint.json"), "utf8"));
  const { samples } = simulate({ ...index, w: fresh }, 31);
  return { before, upgraded: hash(first), next, samples };
}
console.log(JSON.stringify(run()));
