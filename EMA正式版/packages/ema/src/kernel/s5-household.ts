import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ActorPosture,
  ContainerKind,
  EmaBetaWorldKernelStore,
  WorldContainerRecord,
  WorldItemProjection,
} from "./world-kernel.js";

// Closed vocabulary: neither the installer nor the actor can supply executable effects,
// narration, arbitrary state patches, changes to inventory quantities or needs.
const FUNCTIONS = {
  sit: "坐在{物}上休息",
  lie_down: "躺在{物}上休息",
  cover: "盖上{物}",
  draw_water: "按下{物}的取水键",
  lift_cup: "将{物}举到嘴边",
  prepare: "在{物}上整理备餐用具",
  wash_hands: "在{物}洗手",
  wipe: "使用{物}擦拭台面",
  eat: "品尝{物}",
  drink: "饮用{物}",
  arrange_flower: "将{物}插瓶赏花",
  open_umbrella: "撑开{物}",
  close_umbrella: "收起{物}",
  turn_on: "打开{物}",
  turn_off: "关闭{物}",
};
export type ItemFunction = keyof typeof FUNCTIONS;

export interface InstallSlot {
  containerId: string;
  placeId: string;
  label: string;
  capacity: number;
  acceptedTypes?: string[];
  containerKind?: ContainerKind;
  accessPolicy?: "owner_only" | "public";
}

export interface InstallItem {
  itemId: string;
  containerId: string;
  name: string;
  category: string;
  portable: boolean;
  functions?: Exclude<ItemFunction, "turn_on" | "turn_off">[];
  /** Omit for a stateless item. A boolean installs both explicit power commands. */
  powered?: boolean;
  shared?: boolean;
}

export interface InstallHouseholdInput {
  personaId: string;
  dryRun?: boolean;
}
export interface InstallPlaceItemsInput extends InstallHouseholdInput {
  slots?: InstallSlot[];
  items?: InstallItem[];
}
export interface InstallPlaceItemsResult {
  dryRun: boolean;
  applied: boolean;
  status: "preview" | "installed" | "unchanged";
  containerIds: string[];
  itemIds: string[];
  newContainerIds: string[];
  newItemIds: string[];
}

export function household(
  db: DatabaseSync,
  input: InstallHouseholdInput,
  residenceId: string,
): InstallPlaceItemsInput {
  const owner = encodeURIComponent(input.personaId);
  const home = residenceId === "study-desk" ? "home-living-room" : residenceId;
  const kitchen = home === "home-living-room" ? "kitchen" : home;
  const living = `slot:household:${owner}:living`;
  // The owner-scoped ids are already durable. Use the anchored living slot as
  // the residence claim, even if all portable items have since been moved.
  // Both this check and apply run inside the same BEGIN IMMEDIATE transaction.
  const occupied = db
    .prepare(
      `SELECT 1 FROM world_containers
    WHERE world_id = 'default_world' AND place_id = ?
      AND container_id GLOB 'slot:household:*:living' AND container_id <> ? LIMIT 1`,
    )
    .get(home, living);
  if (occupied) throw new Error("HOUSEHOLD_RESIDENCE_CONFLICT");
  const counter = `slot:household:${owner}:kitchen`;
  const sink = `slot:household:${owner}:washing`;
  const id = (key: string) => `item:household:${owner}:${key}`;
  return {
    personaId: input.personaId,
    dryRun: input.dryRun,
    slots: [
      { containerId: living, placeId: home, label: "起居休息区", capacity: 8 },
      { containerId: counter, placeId: kitchen, label: "饮水与备餐台", capacity: 6 },
      { containerId: sink, placeId: kitchen, label: "清洁区", capacity: 4 },
    ],
    items: [
      {
        itemId: id("sofa"),
        containerId: living,
        name: "沙发",
        category: "furniture",
        portable: false,
        functions: ["sit"],
      },
      {
        itemId: id("bed"),
        containerId: living,
        name: "床",
        category: "furniture",
        portable: false,
        functions: ["lie_down"],
      },
      {
        itemId: id("lamp"),
        containerId: living,
        name: "床头灯",
        category: "lamp",
        portable: true,
        powered: false,
      },
      {
        itemId: id("blanket"),
        containerId: living,
        name: "薄毯",
        category: "textile",
        portable: true,
        functions: ["cover"],
      },
      {
        itemId: id("dispenser"),
        containerId: counter,
        name: "饮水机",
        category: "appliance",
        portable: false,
        functions: ["draw_water"],
      },
      {
        itemId: id("cup"),
        containerId: counter,
        name: "水杯",
        category: "cup",
        portable: true,
        functions: ["lift_cup"],
      },
      {
        itemId: id("worktop"),
        containerId: counter,
        name: "料理台",
        category: "furniture",
        portable: false,
        functions: ["prepare"],
      },
      {
        itemId: id("sink"),
        containerId: sink,
        name: "洗手池",
        category: "fixture",
        portable: false,
        functions: ["wash_hands"],
      },
      {
        itemId: id("cloth"),
        containerId: sink,
        name: "抹布",
        category: "cleaning",
        portable: true,
        functions: ["wipe"],
      },
    ],
  };
}

export function itemFunction(item: WorldItemProjection, primitive: string) {
  if (!primitive.startsWith("use:") || !item.allowedUses.includes(primitive)) return;
  const key = primitive.slice(4) as ItemFunction;
  if (!Object.hasOwn(FUNCTIONS, key)) return;
  const consumable = key === "eat" || key === "drink";
  if (consumable && (item.lifecycle !== "active" || item.quantity <= 0)) return;
  const power = key === "turn_on" || key === "turn_off" ? key === "turn_on" : undefined;
  if (power !== undefined && item.meta.powered !== !power) return;
  const umbrella = key === "open_umbrella" || key === "close_umbrella" ? key === "open_umbrella" : undefined;
  if (umbrella !== undefined) {
    if (item.category !== "umbrella") return;
    if (Boolean(item.meta.umbrellaOpen) === umbrella) return;
  }
  const posture: ActorPosture =
    key === "sit" || key === "lie_down" || key === "cover"
      ? "resting"
      : key === "arrange_flower" || umbrella !== undefined
        ? "organizing"
        : "idle";
  const nextMeta =
    power !== undefined
      ? { ...item.meta, powered: power }
      : umbrella !== undefined
        ? { ...item.meta, umbrellaOpen: umbrella }
        : item.meta;
  const nextStateText =
    power !== undefined
      ? power
        ? "已开启"
        : "已关闭"
      : umbrella !== undefined
        ? umbrella
          ? "已撑开"
          : "已收起"
        : item.stateText;
  return {
    key,
    consumable,
    label: FUNCTIONS[key].replace("{物}", () => `「${item.name}」`),
    posture,
    meta: nextMeta,
    stateText: nextStateText,
  };
}

export function acceptsType(
  container: Pick<WorldContainerRecord, "acceptedTypes">,
  category: string,
  definitionRef: string,
) {
  return container.acceptedTypes.some(
    (type) => type === "*" || type === category || type === definitionRef,
  );
}

export function occupancy(db: DatabaseSync, containerId: string, worldId = "default_world") {
  return Number(
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM item_placements WHERE world_id = ?
    AND placement_type IN ('place_surface', 'container_object') AND (container_id = ? OR slot_id = ?)`,
      )
      .get(worldId, containerId, containerId)!.n,
  );
}

function validText(value: string) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    !/[\x00-\x1f]/.test(value)
  );
}

/** Called only in the kernel's IMMEDIATE transaction. Stage the entire batch before writing;
 * a preview doesn't seed an actor, a definition or even an observation. */
export function installPlaceItems(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  input: InstallPlaceItemsInput,
): InstallPlaceItemsResult {
  const { personaId, slots = [], items = [] } = input;
  const dryRun = input.dryRun !== false;
  if (!validText(personaId)) throw new Error("INVALID_PERSONA");
  if (!dryRun) {
    for (const key of ["s5_item_writes", "s5_reality_projection"] as const) {
      if (store.isKillSwitchDisabled(key)) throw new Error(`KILL_SWITCH_ACTIVE:${key}`);
    }
  }
  const available = new Map(
    store.listAuthorizedContainers(personaId).map((c) => [c.containerId, c]),
  );
  const places = new Set(
    store
      .listPlaces({ personaId })
      .filter((p) => !p.isPrivate)
      .map((p) => p.placeId),
  );
  const newSlots: WorldContainerRecord[] = [];
  const ids = new Set<string>();
  function claim(id: string) {
    if (!validText(id) || ids.has(id) || store.getPlace(id))
      throw new Error("INVALID_OR_DUPLICATE_ID");
    ids.add(id);
  }
  for (const slot of slots) {
    const {
      containerId,
      placeId,
      label,
      capacity,
      acceptedTypes = ["*"],
      containerKind = "place_surface",
      accessPolicy = "owner_only",
    } = slot;
    claim(containerId);
    if (!places.has(placeId)) throw new Error("FORBIDDEN_OR_UNKNOWN_PLACE");
    if (
      !validText(label) ||
      !Number.isSafeInteger(capacity) ||
      capacity < 0 ||
      !Array.isArray(acceptedTypes) ||
      !acceptedTypes.every(validText) ||
      !["owner_only", "public"].includes(accessPolicy) ||
      !["place_surface", "container_object"].includes(containerKind)
    )
      throw new Error("INVALID_SLOT");
    const ownerPersonaId = accessPolicy === "public" ? null : personaId;
    if (db.prepare("SELECT 1 FROM world_items WHERE item_id=?").get(containerId))
      throw new Error("SLOT_CONFLICT");
    const existing = available.get(containerId);
    if (existing) {
      if (
        existing.placeId !== placeId ||
        existing.label !== label ||
        existing.ownerPersonaId !== ownerPersonaId ||
        existing.capacity !== capacity ||
        existing.accessPolicy !== accessPolicy ||
        existing.containerKind !== containerKind ||
        JSON.stringify(existing.acceptedTypes) !== JSON.stringify(acceptedTypes)
      )
        throw new Error("SLOT_CONFLICT");
      continue;
    }
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id=?").get(containerId))
      throw new Error("SLOT_CONFLICT");
    const record: WorldContainerRecord = {
      containerId,
      placeId,
      label,
      capacity,
      acceptedTypes,
      containerKind,
      accessPolicy,
      ownerPersonaId,
      worldId: "default_world",
      isOpen: true,
      anchorObjectId: null,
      parentContainerId: null,
      revision: 1,
    };
    newSlots.push(record);
    available.set(containerId, record);
  }
  const counts = new Map<string, number>();
  const pending = [];
  for (const spec of items) {
    const {
      itemId,
      containerId,
      name,
      category,
      portable,
      powered,
      functions = [],
      shared = false,
    } = spec;
    claim(itemId);
    if (
      !validText(name) ||
      !validText(category) ||
      typeof portable !== "boolean" ||
      typeof shared !== "boolean" ||
      (powered !== undefined && typeof powered !== "boolean") ||
      !Array.isArray(functions) ||
      functions.some(
        (f) => typeof f !== "string" || !Object.hasOwn(FUNCTIONS, f) || /^turn_/.test(f),
      )
    )
      throw new Error("INVALID_ITEM");
    const slot = available.get(containerId);
    if (!slot || !places.has(slot.placeId)) throw new Error("FORBIDDEN_CONTAINER_ACCESS");
    const definitionRef = `def:${itemId}`;
    const allowedUses = [
      "observe",
      ...(portable ? ["take", "place"] : []),
      ...Array.from(new Set(functions), (f) => `use:${f}`),
      ...(powered === undefined ? [] : ["use:turn_on", "use:turn_off"]),
    ];
    const ownerPersonaId = shared ? null : personaId;
    const effectKey = `install:${itemId}`;
    const originEventId = `evt:install:${createHash("sha256")
      .update(
        JSON.stringify([
          personaId,
          itemId,
          containerId,
          name,
          category,
          allowedUses,
          powered,
          shared,
        ]),
      )
      .digest("hex")}`;
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id=?").get(itemId))
      throw new Error("ITEM_CONFLICT");
    const existing = db
      .prepare("SELECT origin_event_id FROM world_items WHERE item_id=?")
      .get(itemId);
    const ledger = db
      .prepare("SELECT event_id FROM item_ledger WHERE effect_key=? AND item_id=?")
      .get(effectKey, itemId);
    if (existing || ledger) {
      if (
        existing?.origin_event_id !== originEventId ||
        ledger?.event_id !== originEventId ||
        !store.getItemProjection(itemId)
      )
        throw new Error("ITEM_CONFLICT");
      continue; // Never relocate, refresh, or resurrect an existing instance.
    }
    if (db.prepare("SELECT 1 FROM item_definitions WHERE type_id=?").get(definitionRef))
      throw new Error("DEFINITION_CONFLICT");
    if (!slot.isOpen) throw new Error("CONTAINER_CLOSED");
    if (!acceptsType(slot, category, definitionRef)) throw new Error("INVALID_CONTAINER_TYPE");
    const count = counts.get(containerId) ?? occupancy(db, containerId);
    if (count >= slot.capacity) throw new Error("CONTAINER_FULL");
    counts.set(containerId, count + 1);
    pending.push({
      itemId,
      slot,
      definitionRef,
      name,
      category,
      allowedUses,
      ownerPersonaId,
      powered,
      effectKey,
      originEventId,
    });
  }
  const changed = newSlots.length > 0 || pending.length > 0;
  if (!dryRun && changed) {
    for (const slot of newSlots) store.upsertContainer(slot);
    for (const {
      itemId,
      slot,
      definitionRef,
      name,
      category,
      allowedUses,
      ownerPersonaId,
      powered,
      effectKey,
      originEventId,
    } of pending) {
      store.upsertItemDefinition({
        typeId: definitionRef,
        displayName: name,
        category,
        allowedUses,
      });
      const item = store.upsertWorldItem({
        itemId,
        definitionRef,
        ownerPersonaId,
        originEventId,
        placementType: slot.containerKind,
        placeId: slot.placeId,
        containerId: slot.containerId,
        slotId: slot.containerId,
        meta: powered === undefined ? {} : { powered },
        stateText: powered === undefined ? "" : powered ? "已开启" : "已关闭",
      });
      db.prepare(
        `INSERT INTO item_ledger(ledger_id,effect_key,world_id,item_id,actor_id,primitive,from_ref,to_ref,quantity_delta,reason,event_id,pre_revision,post_revision,created_at)
        VALUES(?,?,'default_world',?,?,'install','developer',?,1,'explicit_install',?,0,1,?)`,
      ).run(
        `ledger:${originEventId}`,
        effectKey,
        itemId,
        personaId,
        slot.containerId,
        originEventId,
        item.updatedAt,
      );
    }
  }
  return {
    dryRun,
    applied: !dryRun && changed,
    status: dryRun ? "preview" : changed ? "installed" : "unchanged",
    containerIds: slots.map((s) => s.containerId),
    itemIds: items.map((i) => i.itemId),
    newContainerIds: newSlots.map((s) => s.containerId),
    newItemIds: pending.map((i) => i.itemId),
  };
}
