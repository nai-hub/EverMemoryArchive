import {
  WorldModel,
  RoomTrait,
  ActorTrait,
  ContainerTrait,
  SupporterTrait,
} from "@sharpee/world-model";
import type { StudySnapshot, StudyWorld } from "@prism-shadow/EverMemoryArchive/m1";

export function project(state: StudySnapshot) {
  const w = new WorldModel();
  const ids = new Set<string>();
  for (const e of state.entities) {
    if (ids.has(e.id)) throw Error("Duplicate projection ID");
    ids.add(e.id);
    const entity = w.createEntity(
      e.name,
      e.kind === "room" ? "room" : e.kind === "actor" ? "actor" : "object",
      { id: e.id },
    );
    if (e.kind === "room") entity.add(new RoomTrait());
    if (e.kind === "actor") entity.add(new ActorTrait());
    if (e.kind === "desk") entity.add(new SupporterTrait());
    if (e.kind === "container") entity.add(new ContainerTrait());
  }
  for (const e of state.entities) {
    if (
      e.parentId !== null &&
      (!ids.has(e.parentId) ||
        !w.moveEntity(e.id, e.parentId) ||
        w.getLocation(e.id) !== e.parentId)
    )
      throw Error("Invalid projection " + e.id);
  }
  return w;
}

// A persisted cursor cannot stand in for an in-memory index after a process restart.
export function scene(world: StudyWorld) {
  let projection: ReturnType<typeof project> | undefined;
  let seq = -1;
  world.drain("study-sharpee", (state) => {
    projection = project(state);
    seq = state.seq;
  });
  const state = world.snapshot();
  const view = projection && seq === state.seq ? projection : project(state);
  const location = (id: string) => view.getLocation(id);
  const name = (id: string) => state.entities.find((e) => e.id === location(id))?.name ?? "未知";
  const drawer = state.entities.find((e) => e.id === "drawer")!;
  const door = state.entities.find((e) => e.id === "door")!;
  return {
    seq: state.seq,
    scene: {
      yun: name("yun"),
      lu: name("lu"),
      book: location("book") === "drawer" && !drawer.open ? "看不见" : name("book"),
      door: door.locked ? "已锁" : door.open ? "已打开" : "已解锁，未开门",
      drawer: drawer.open ? "已打开" : "已关闭",
    },
  };
}
