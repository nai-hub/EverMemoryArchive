import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { WorldModel, RoomTrait, ActorTrait, SwitchableTrait } from "@sharpee/world-model";
export const hash = (s) => createHash("sha256").update(s).digest("hex");
export function fixture(total, actors, rooms) {
  const w = new WorldModel();
  const make = (name, type, trait) => {
    const e = w.createEntity(name, type, { id: type + "-" + name });
    if (trait) e.add(trait);
    return e.id;
  };
  const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const places = range(rooms, (i) => make("房" + i, "room", new RoomTrait()));
  const put = (id, i) => {
    assert.ok(w.moveEntity(id, places[i % rooms]));
    return id;
  };
  const people = range(actors, (i) => put(make("角色" + i, "actor", new ActorTrait()), i));
  const items = range(total - rooms - actors, (i) =>
    put(make("灯" + i, "object", new SwitchableTrait()), i),
  );
  assert.equal(w.getAllEntities().length, total);
  return { w, people, items, places };
}
function sample(fn, n) {
  let value;
  const ms = [];
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    value = fn();
    ms.push(performance.now() - start);
  }
  return { ms, value };
}
export function bench(total, actors, rooms) {
  const start = performance.now();
  const { w, people, items, places } = fixture(total, actors, rooms);
  const build = performance.now() - start;
  const sweep = () => {
    let count = 0;
    for (const [i, a] of people.entries()) {
      const room = places[i % rooms],
        obj = items[i];
      const seen = w.getVisible(a);
      count += seen.length;
      assert.ok(seen.some((e) => e.id === obj));
      assert.ok(w.canReach(a, obj));
      assert.ok(w.moveEntity(obj, a));
      assert.equal(w.getLocation(obj), a);
      assert.ok(w.moveEntity(obj, room));
      assert.equal(w.getLocation(obj), room);
    }
    return count;
  };
  const count = sweep();
  if (rooms > 1) assert.equal(w.canSee(people[0], items[1]), false);
  const steps = sample(sweep, 21);
  assert.equal(steps.value, count);
  const save = sample(() => w.toJSON(), 3);
  const restore = sample(() => {
    const v = new WorldModel();
    v.loadJSON(save.value);
    return v;
  }, 3);
  const bytes = Buffer.byteLength(save.value);
  const reloaded = restore.value.toJSON();
  assert.deepEqual(JSON.parse(reloaded), JSON.parse(save.value));
  return {
    total,
    actors,
    rooms,
    count,
    build,
    sweeps: steps.ms,
    save: save.ms,
    restore: restore.ms,
    bytes,
    sha: hash(save.value),
  };
}
export function simulate(saved, until) {
  const state = saved ?? fixture(1000, 50, 20);
  const { w, people, items, places } = state;
  const samples = [];
  for (let d = (w.getStateValue("day") ?? 0) + 1; d <= until; d++) {
    const start = performance.now();
    for (let h = 0; h < 24; h++) {
      for (const [i, a] of people.entries()) {
        const id = items[i];
        if (h === 0) {
          assert.equal(w.getLocation(id), w.getLocation(a));
          assert.ok(w.canReach(a, id));
          assert.ok(w.moveEntity(id, a));
        }
        if (h % 6 === 0) assert.ok(w.moveEntity(a, places[(i + d + h / 6) % places.length]));
        const lamp = w.getEntity(id).getTrait(SwitchableTrait);
        lamp.isOn = !lamp.isOn;
        assert.equal(lamp.isOn, h % 2 === 0);
        assert.equal(w.getLocation(id), a);
        assert.equal(
          w.getContainingRoom(id).id,
          places[(i + d + Math.floor(h / 6)) % places.length],
        );
        if (h === 23) assert.ok(w.moveEntity(id, w.getLocation(a)));
      }
    }
    w.setStateValue("day", d);
    const ms = performance.now() - start;
    const children = places.flatMap((r) => w.getContents(r).map((e) => e.id));
    assert.equal(children.length, items.length + people.length);
    assert.equal(new Set(children).size, children.length);
    for (const [i, id] of items.entries()) {
      assert.equal(
        w.getLocation(id),
        places[(i + (i < people.length ? d + 3 : 0)) % places.length],
      );
    }
    const s = w.toJSON();
    samples.push({ day: d, ms, bytes: Buffer.byteLength(s), sha: hash(s) });
  }
  return { samples, state };
}
export function upgrade(w, id) {
  const entity = w.getEntity(id);
  if (!entity.getTrait(SwitchableTrait)) entity.add(new SwitchableTrait({ isOn: false }));
}
