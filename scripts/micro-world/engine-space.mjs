import assert from "node:assert/strict";
import {
  WorldModel,
  RoomTrait,
  Direction,
  DoorTrait,
  ActorTrait,
  OpenableTrait,
  LockableTrait,
  ContainerTrait,
  SwitchableTrait,
  EdibleTrait,
  OpenableBehavior,
  LockableBehavior,
} from "@sharpee/world-model";

export function checkSpace() {
  const w = new WorldModel();
  function entity(name, type, host, ...traits) {
    const e = w.createEntity(name, type);
    for (const trait of traits) e.add(trait);
    if (host) assert.ok(w.moveEntity(e.id, host.id));
    return e;
  }
  const [study, hall, shop, kitchen] = ["书房", "门厅", "店面", "厨房"].map((n) =>
    entity(n, "room", null, new RoomTrait()),
  );
  for (const [id, name, rooms] of [
    ["home", "住宅", [study, hall]],
    ["cafe", "咖啡馆", [shop, kitchen]],
  ]) {
    w.createRegion(id, { name });
    for (const r of rooms) w.assignRoom(r.id, id);
  }
  const a = entity("小云", "actor", study, new ActorTrait());
  const key = entity("铜钥匙", "object", a);
  const wrong = entity("铁钥匙", "object", a);
  const door = entity(
    "侧门",
    "door",
    null,
    new DoorTrait(),
    new OpenableTrait(),
    new LockableTrait({ keyId: key.id, isLocked: true }),
  );
  w.connectRooms(study.id, hall.id, Direction.EAST);
  w.connectRooms(hall.id, shop.id, Direction.EAST, door.id);
  w.connectRooms(shop.id, kitchen.id, Direction.NORTH);
  const route = () => w.findPath(study.id, kitchen.id);
  const lockedPath = route();
  const crossings = w.getRegionCrossings(hall.id, shop.id);
  const raw = w.moveEntity(a.id, kitchen.id);
  assert.ok(w.moveEntity(a.id, study.id));
  // EMA requires actual adjacency and an unlocked open exit before placement.
  function walk(direction) {
    const exit = w.getEntity(w.getLocation(a.id)).get("room").exits[direction];
    if (!exit) return false;
    if (exit.via) {
      const d = w.getEntity(exit.via);
      if (LockableBehavior.isLocked(d) || !OpenableBehavior.isOpen(d)) return false;
    }
    return w.moveEntity(a.id, exit.destination);
  }
  const attempts = [walk(Direction.NORTH), walk(Direction.EAST), walk(Direction.EAST)];
  const wrongAccepted = LockableBehavior.unlock(door, wrong).success;
  assert.equal(wrongAccepted, false);
  assert.equal(LockableBehavior.unlock(door, key).success, true);
  attempts.push(walk(Direction.EAST));
  assert.equal(OpenableBehavior.open(door).success, true);
  attempts.push(walk(Direction.EAST), walk(Direction.NORTH));
  assert.deepEqual(attempts, [false, true, false, false, true, true]);
  const openPath = route();
  // 5.8.1 omits intermediate direct room links; the path is not a step count.
  assert.deepEqual(openPath, [door.id, kitchen.id]);
  assert.deepEqual(w.findPath(kitchen.id, study.id), [door.id, study.id]);
  assert.equal(w.getLocation(a.id), kitchen.id);
  const equipment = () => new SwitchableTrait({ isOn: true, requiresPower: true, hasPower: true });
  const fridge = entity(
    "冰箱",
    "object",
    kitchen,
    new ContainerTrait(),
    new OpenableTrait({ isOpen: true }),
    equipment(),
  );
  const bin = entity(
    "保鲜盒",
    "object",
    fridge,
    new ContainerTrait(),
    new OpenableTrait({ isOpen: true }),
  );
  const food = entity("蔬菜", "object", bin, new EdibleTrait());
  const stove = entity("电炉", "object", kitchen, equipment());
  const cycle = w.moveEntity(fridge.id, bin.id);
  assert.equal(cycle, false);
  const sense = () => ({ visible: w.canSee(a.id, food.id), reachable: w.canReach(a.id, food.id) });
  const opened = sense();
  bin.get("openable").isOpen = false;
  const innerClosed = sense();
  fridge.get("openable").isOpen = false;
  bin.get("openable").isOpen = true;
  const outerClosed = sense();
  const closedInsertion = w.moveEntity(key.id, fridge.id);
  assert.equal(closedInsertion, false);
  assert.equal(w.getContainingRoom(food.id).id, kitchen.id);
  return {
    buildings: 2,
    rooms: 4,
    crossings,
    lockedPath,
    openPath,
    rawPlacementWhileLocked: raw,
    wrongAccepted,
    walkAttempts: attempts,
    nesting: { opened, innerClosed, outerClosed, cycle, closedInsertion },
    kitchen: checkKitchen(w, kitchen, fridge, bin, food, stove),
  };
}

// Experimental EMA policy. Exposure is weighted time outside ideal refrigeration.
function checkKitchen(w, kitchen, fridge, bin, food, stove) {
  const powered = (e) => e.get("switchable").isOn && e.get("switchable").hasPower;
  const grid = (on) => {
    for (const e of [stove, fridge]) e.get("switchable").hasPower = on;
  };
  function advance(hours) {
    const cold =
      powered(fridge) &&
      !fridge.get("openable").isOpen &&
      w.getLocation(food.id) === bin.id &&
      w.getLocation(bin.id) === fridge.id;
    food.get("edible").exposure += hours * (cold ? 0.25 : 1);
  }
  const state = food.get("edible");
  state.exposure = 0;
  state.stage = "raw";
  function cook(item = food) {
    const state = item.get("edible");
    if (!powered(stove)) return "noPower";
    if (state.stage !== "raw") return "alreadyCooked";
    if (state.exposure >= 8) return "spoiled";
    if (w.getLocation(item.id) !== bin.id || w.getLocation(bin.id) !== fridge.id) return "absent";
    if (!fridge.get("openable").isOpen || !bin.get("openable").isOpen) return "closed";
    if (!w.moveEntity(item.id, kitchen.id)) return "moveFailed";
    state.stage = "cooked";
    return "cooked";
  }
  advance(8);
  const coldExposure = state.exposure;
  const closed = cook();
  grid(false);
  const offline = cook();
  advance(6);
  const outageExposure = state.exposure;
  grid(true);
  fridge.get("openable").isOpen = true;
  const spoiled = cook();
  assert.equal(w.getLocation(food.id), bin.id);
  assert.equal(state.stage, "raw");
  // A fresh batch has its own identity. The spoiled batch remains untouched.
  const fresh = w.createEntity("鲜菜", "object");
  fresh.add(new EdibleTrait());
  assert.ok(w.moveEntity(fresh.id, bin.id));
  const freshState = fresh.get("edible");
  freshState.exposure = 0;
  freshState.stage = "raw";
  const cooked = cook(fresh),
    duplicate = cook(fresh);
  assert.equal(w.getLocation(fresh.id), kitchen.id);
  assert.equal(w.getLocation(food.id), bin.id);
  return { coldExposure, outageExposure, closed, offline, spoiled, cooked, duplicate };
}
