import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";
import { acceptsType, household, installPlaceItems, occupancy } from "./s5-household.js";
import type {
  ContainerKind,
  EmaBetaWorldKernelStore,
  WorldContainerRecord,
  WorldItemProjection,
  WorldPlace,
  WorldPlaceScope,
  WorldPlaceSourceType,
  WorldRegionId,
} from "./world-kernel.js";

export const MAX_TAKE_HELD_ITEMS = 3;
export const MAX_ACQUIRE_HELD_ITEMS = 5;

export interface WorldSourceOfferingRecord {
  sourceId: string;
  worldId: string;
  placeId: string;
  displayName: string;
  itemName: string;
  category: string;
  unit: string;
  servings: number;
  dailyQuota: number;
  opensHour: number;
  closesHour: number;
  allowedUses: string[];
  description: string;
  enabled: boolean;
}

export interface PlaceSourceStatus {
  sourceId: string;
  placeId: string;
  displayName: string;
  itemName: string;
  category: string;
  unit: string;
  servings: number;
  dailyQuota: number;
  remainingStock: number;
  opensHour: number;
  closesHour: number;
  isOpen: boolean;
  reasonCode: "OK" | "SOURCE_CLOSED" | "SOURCE_SOLD_OUT" | "SOURCE_DISABLED";
  dayDate: string;
  description: string;
}

export interface InstallAbundanceBatch1Input {
  personaId: string;
  dryRun?: boolean;
  nowMs?: number;
}

export interface InstallAbundanceBatch1Result {
  dryRun: boolean;
  applied: boolean;
  status: "preview" | "installed" | "unchanged";
  cafePlaceId: string;
  placeIds: string[];
  newPlaceIds: string[];
  updatedConnections: Array<[string, string]>;
  containerIds: string[];
  newContainerIds: string[];
  bookIds: string[];
  newBookIds: string[];
  offeringIds: string[];
  newOfferingIds: string[];
}

interface AbundancePlaceSpec {
  placeId: string;
  name: string;
  kind: string;
  description: string;
  connections: string[];
  regionId: WorldRegionId;
  slotId: string | null;
  scope: WorldPlaceScope;
  sourceType: WorldPlaceSourceType;
}

interface AbundanceContainerSpec {
  containerId: string;
  placeId: string;
  label: string;
  containerKind: ContainerKind;
  accessPolicy: "owner_only" | "public";
  capacity: number;
  acceptedTypes: string[];
}

interface AbundanceBookSpec {
  itemId: string;
  containerId: string;
  name: string;
  category: string;
  allowedUses: string[];
  description: string;
}

export const ABUNDANCE_BATCH1_CONTAINERS: ReadonlyArray<AbundanceContainerSpec> = [
  {
    containerId: "container:kitchen:fridge",
    placeId: "kitchen",
    label: "厨房冰箱",
    containerKind: "container_object",
    accessPolicy: "owner_only",
    capacity: 10,
    acceptedTypes: ["ingredient", "food", "drink"],
  },
  {
    containerId: "container:study:bookshelf",
    placeId: "study-desk",
    label: "书房书架",
    containerKind: "container_object",
    accessPolicy: "owner_only",
    capacity: 8,
    acceptedTypes: ["book"],
  },
  {
    containerId: "container:living:vase",
    placeId: "home-living-room",
    label: "客厅花瓶",
    containerKind: "container_object",
    accessPolicy: "owner_only",
    capacity: 3,
    acceptedTypes: ["flower"],
  },
  {
    containerId: "container:living:entry-rack",
    placeId: "home-living-room",
    label: "玄关收纳架",
    containerKind: "place_surface",
    accessPolicy: "owner_only",
    capacity: 6,
    acceptedTypes: ["wearable", "umbrella", "tool", "book", "food"],
  },
  {
    containerId: "container:bookshop:new-releases",
    placeId: "bookshop",
    label: "新书推荐架",
    containerKind: "place_surface",
    accessPolicy: "public",
    capacity: 8,
    acceptedTypes: ["book"],
  },
];

export const ABUNDANCE_BATCH1_BOOKS: ReadonlyArray<AbundanceBookSpec> = [
  {
    itemId: "book:seabreeze-essays",
    containerId: "container:bookshop:new-releases",
    name: "海风散文集",
    category: "book",
    allowedUses: ["observe", "take", "place", "use:read"],
    description: "写给海边小镇与潮汐傍晚的散文集，纸页带有淡淡油墨香。",
  },
  {
    itemId: "book:star-atlas-notes",
    containerId: "container:bookshop:new-releases",
    name: "冬夜星图手记",
    category: "book",
    allowedUses: ["observe", "take", "place", "use:read"],
    description: "记录冬季星空、星座与观测笔记的口袋手记。",
  },
  {
    itemId: "book:botanical-tea",
    containerId: "container:bookshop:new-releases",
    name: "植物与茶",
    category: "book",
    allowedUses: ["observe", "take", "place", "use:read"],
    description: "介绍草木花叶、乌龙焙火与四时泡茶风味的图文随笔。",
  },
];

function validText(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    !/[\x00-\x1f]/.test(value)
  );
}

export function shanghaiDayDate(nowMs: number): string {
  return getLocalTimeParts(nowMs, "Asia/Shanghai").localTimeText.slice(0, 10);
}

export function isOfferingOpen(
  offering: Pick<WorldSourceOfferingRecord, "opensHour" | "closesHour" | "enabled">,
  nowMs: number,
): boolean {
  if (!offering.enabled) return false;
  const { minuteOfDay } = getLocalTimeParts(nowMs, "Asia/Shanghai");
  const hour = Math.floor(minuteOfDay / 60);
  const { opensHour, closesHour } = offering;
  if (opensHour === closesHour) return true;
  if (opensHour < closesHour) {
    return hour >= opensHour && hour < closesHour;
  }
  return hour >= opensHour || hour < closesHour;
}

export function mapOfferingRow(r: Record<string, unknown>): WorldSourceOfferingRecord {
  let allowedUses: string[] = [];
  try {
    const parsed = JSON.parse(String(r.allowed_uses_json || "[]"));
    if (Array.isArray(parsed)) allowedUses = parsed.map(String);
  } catch {
    allowedUses = [];
  }
  return {
    sourceId: String(r.source_id),
    worldId: String(r.world_id || "default_world"),
    placeId: String(r.place_id),
    displayName: String(r.display_name),
    itemName: String(r.item_name),
    category: String(r.category),
    unit: String(r.unit),
    servings: Number(r.servings ?? 1),
    dailyQuota: Number(r.daily_quota ?? 1),
    opensHour: Number(r.opens_hour ?? 0),
    closesHour: Number(r.closes_hour ?? 24),
    allowedUses,
    description: String(r.description || ""),
    enabled: Number(r.enabled ?? 1) === 1,
  };
}

export function getOfferingBySourceId(
  db: DatabaseSync,
  sourceId: string,
  worldId = "default_world",
): WorldSourceOfferingRecord | null {
  const row = db
    .prepare(`SELECT * FROM world_source_offerings WHERE world_id = ? AND source_id = ?`)
    .get(worldId, sourceId) as Record<string, unknown> | undefined;
  return row ? mapOfferingRow(row) : null;
}

export function listPlaceSourceStatuses(
  db: DatabaseSync,
  placeId: string,
  nowMs: number,
  worldId = "default_world",
): PlaceSourceStatus[] {
  const rows = db
    .prepare(
      `SELECT * FROM world_source_offerings
       WHERE world_id = ? AND place_id = ?
       ORDER BY source_id`,
    )
    .all(worldId, placeId) as Array<Record<string, unknown>>;
  if (!rows.length) return [];
  const dayDate = shanghaiDayDate(nowMs);
  const stockStmt = db.prepare(
    `SELECT remaining FROM source_stock_ledger WHERE world_id = ? AND source_id = ? AND day_date = ?`,
  );
  return rows.map((row) => {
    const offering = mapOfferingRow(row);
    const stockRow = stockStmt.get(worldId, offering.sourceId, dayDate) as
      | { remaining?: number }
      | undefined;
    const remainingStock =
      stockRow && stockRow.remaining !== undefined
        ? Math.max(0, Number(stockRow.remaining))
        : offering.dailyQuota;
    const open = isOfferingOpen(offering, nowMs);
    const reasonCode: PlaceSourceStatus["reasonCode"] = !offering.enabled
      ? "SOURCE_DISABLED"
      : !open
        ? "SOURCE_CLOSED"
        : remainingStock <= 0
          ? "SOURCE_SOLD_OUT"
          : "OK";
    return {
      sourceId: offering.sourceId,
      placeId: offering.placeId,
      displayName: offering.displayName,
      itemName: offering.itemName,
      category: offering.category,
      unit: offering.unit,
      servings: offering.servings,
      dailyQuota: offering.dailyQuota,
      remainingStock,
      opensHour: offering.opensHour,
      closesHour: offering.closesHour,
      isOpen: open,
      reasonCode,
      dayDate,
      description: offering.description,
    };
  });
}

export function hasMatchingSourceOffering(
  db: DatabaseSync,
  params: {
    actionId: string;
    placeId?: string;
    sourceScope?: string;
    worldId?: string;
  },
): boolean {
  if (!params.actionId.startsWith("acquire:")) return false;
  const sourceId = params.actionId.slice("acquire:".length).trim();
  if (!sourceId) return false;
  const offering = getOfferingBySourceId(db, sourceId, params.worldId ?? "default_world");
  if (!offering || !offering.enabled) return false;
  if (params.placeId && offering.placeId !== params.placeId) return false;
  if (
    params.sourceScope &&
    params.sourceScope !== offering.sourceId &&
    params.sourceScope !== offering.placeId
  ) {
    return false;
  }
  return true;
}

function resolveCafePlaceId(db: DatabaseSync, store: EmaBetaWorldKernelStore): string {
  const legacyCafe = store.getPlace("place-mxhq0052-d3c403");
  if (legacyCafe && !legacyCafe.isPrivate) return legacyCafe.placeId;
  const byName = db
    .prepare(
      `SELECT place_id FROM world_places WHERE name = '海边咖啡馆' AND is_private = 0 ORDER BY place_id LIMIT 1`,
    )
    .get() as { place_id?: string } | undefined;
  if (byName?.place_id) return String(byName.place_id);
  const seasideCafe = store.getPlace("seaside-cafe");
  if (seasideCafe && !seasideCafe.isPrivate) return seasideCafe.placeId;
  return "seaside-cafe";
}

function buildOfferings(cafePlaceId: string): WorldSourceOfferingRecord[] {
  return [
    {
      sourceId: "src:market:salmon",
      worldId: "default_world",
      placeId: "corner-market",
      displayName: "新鲜三文鱼",
      itemName: "新鲜三文鱼",
      category: "ingredient",
      unit: "份",
      servings: 1,
      dailyQuota: 2,
      opensHour: 7,
      closesHour: 21,
      allowedUses: ["observe", "take", "place"],
      description: "街角小市集每日限量供应的新鲜三文鱼，可带回家放入厨房冰箱。",
      enabled: true,
    },
    {
      sourceId: "src:market:milk",
      worldId: "default_world",
      placeId: "corner-market",
      displayName: "鲜牛奶",
      itemName: "鲜牛奶",
      category: "drink",
      unit: "盒",
      servings: 2,
      dailyQuota: 2,
      opensHour: 7,
      closesHour: 21,
      allowedUses: ["observe", "take", "place", "use:drink"],
      description: "巴氏杀菌鲜牛奶，每盒可饮用 2 次，适合冰镇保存。",
      enabled: true,
    },
    {
      sourceId: "src:market:oolong-tea",
      worldId: "default_world",
      placeId: "corner-market",
      displayName: "乌龙茶叶",
      itemName: "乌龙茶叶",
      category: "drink",
      unit: "罐",
      servings: 4,
      dailyQuota: 2,
      opensHour: 7,
      closesHour: 21,
      allowedUses: ["observe", "take", "place", "use:drink"],
      description: "清香炭焙乌龙茶叶罐，可冲泡饮用 4 次。",
      enabled: true,
    },
    {
      sourceId: "src:bakery:croissant",
      worldId: "default_world",
      placeId: "midnight-bakery",
      displayName: "牛角面包",
      itemName: "牛角面包",
      category: "food",
      unit: "个",
      servings: 1,
      dailyQuota: 3,
      opensHour: 18,
      closesHour: 2,
      allowedUses: ["observe", "take", "place", "use:eat"],
      description: "深夜面包房炉火现烤的酥脆黄油牛角面包。",
      enabled: true,
    },
    {
      sourceId: "src:bakery:hot-cocoa",
      worldId: "default_world",
      placeId: "midnight-bakery",
      displayName: "热可可",
      itemName: "热可可",
      category: "drink",
      unit: "杯",
      servings: 1,
      dailyQuota: 2,
      opensHour: 18,
      closesHour: 2,
      allowedUses: ["observe", "take", "place", "use:drink"],
      description: "深夜面包房熬煮的浓醇热可可。",
      enabled: true,
    },
    {
      sourceId: "src:cafe:coffee",
      worldId: "default_world",
      placeId: cafePlaceId,
      displayName: "手冲咖啡",
      itemName: "手冲咖啡",
      category: "drink",
      unit: "杯",
      servings: 1,
      dailyQuota: 2,
      opensHour: 8,
      closesHour: 22,
      allowedUses: ["observe", "take", "place", "use:drink"],
      description: "海边咖啡馆每日限量的单品手冲咖啡。",
      enabled: true,
    },
    {
      sourceId: "src:cafe:cake",
      worldId: "default_world",
      placeId: cafePlaceId,
      displayName: "草莓蛋糕",
      itemName: "草莓蛋糕",
      category: "food",
      unit: "块",
      servings: 1,
      dailyQuota: 2,
      opensHour: 8,
      closesHour: 22,
      allowedUses: ["observe", "take", "place", "use:eat"],
      description: "海边咖啡馆当日现做的鲜草莓奶油蛋糕。",
      enabled: true,
    },
    {
      sourceId: "src:greenhouse:chamomile",
      worldId: "default_world",
      placeId: "meadow-greenhouse",
      displayName: "洋甘菊鲜花",
      itemName: "洋甘菊鲜花",
      category: "flower",
      unit: "枝",
      servings: 1,
      dailyQuota: 2,
      opensHour: 6,
      closesHour: 19,
      allowedUses: ["observe", "take", "place", "use:arrange_flower"],
      description: "玻璃花房当季修剪的洋甘菊鲜花，带回家可插进客厅花瓶。",
      enabled: true,
    },
  ];
}

export function installAbundanceBatch1InTx(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  input: InstallAbundanceBatch1Input,
): InstallAbundanceBatch1Result {
  const { personaId } = input;
  const dryRun = input.dryRun !== false;
  const now = input.nowMs ?? Date.now();
  if (!validText(personaId)) throw new Error("INVALID_PERSONA");
  if (!dryRun) {
    for (const key of ["s5_item_writes", "s5_reality_projection"] as const) {
      if (store.isKillSwitchDisabled(key)) throw new Error(`KILL_SWITCH_ACTIVE:${key}`);
    }
  }

  const cafePlaceId = resolveCafePlaceId(db, store);
  const placeSpecs: AbundancePlaceSpec[] = [
    {
      placeId: "corner-market",
      name: "街角小市集",
      kind: "shop",
      description: "清晨到傍晚营业的街角小市集，木棚下摆着新鲜海产、鲜牛奶与茶叶罐。",
      connections: ["lighthouse-square"],
      regionId: "town",
      slotId: null,
      scope: "town_public",
      sourceType: "builtin",
    },
    {
      placeId: "town-park",
      name: "街角公园",
      kind: "park",
      description: "树荫安静的街角小公园，长椅边透着日光，适合散步与户外阅读。",
      connections: ["lighthouse-square", "bookshop"],
      regionId: "town",
      slotId: null,
      scope: "town_public",
      sourceType: "builtin",
    },
    {
      placeId: "midnight-bakery",
      name: "深夜面包房",
      kind: "shop",
      description: "只在暮色后点亮暖黄招牌的小面包房，橱窗里常摆着刚出炉的可颂、贝果和热可可。",
      connections: ["lighthouse-square"],
      regionId: "town",
      slotId: "slot:town-bakery",
      scope: "town_public",
      sourceType: "preset_unlockable",
    },
    {
      placeId: "meadow-greenhouse",
      name: "玻璃花房",
      kind: "garden",
      description: "向阳平原边缘通透的拱顶玻璃花房，里面种满了香草、蕨类与四季常开的小花。",
      connections: ["lighthouse-square", "town-park"],
      regionId: "meadow",
      slotId: "slot:meadow-greenhouse",
      scope: "region_spot",
      sourceType: "preset_unlockable",
    },
    ...(cafePlaceId === "seaside-cafe"
      ? [
          {
            placeId: "seaside-cafe",
            name: "海边咖啡馆",
            kind: "cafe",
            description: "面朝南岸海湾的小咖啡馆，原木吧台飘着手冲咖啡与草莓蛋糕的甜香。",
            connections: ["lighthouse-square"],
            regionId: "coast" as WorldRegionId,
            slotId: null,
            scope: "region_spot" as WorldPlaceScope,
            sourceType: "builtin" as WorldPlaceSourceType,
          },
        ]
      : []),
  ];

  // Stage places & bidirectional edges without modifying existing names/descriptions/custom edges.
  const placeMap = new Map<string, WorldPlace>();
  for (const existing of store.listPlaces({ personaId })) {
    placeMap.set(existing.placeId, existing);
  }
  const newPlaces: AbundancePlaceSpec[] = [];
  for (const spec of placeSpecs) {
    const existing = store.getPlace(spec.placeId);
    if (existing) {
      if (existing.isPrivate) throw new Error("FORBIDDEN_PRIVATE_PLACE");
      placeMap.set(existing.placeId, existing);
    } else {
      newPlaces.push(spec);
      placeMap.set(spec.placeId, {
        placeId: spec.placeId,
        name: spec.name,
        kind: spec.kind,
        description: spec.description,
        isPrivate: false,
        connections: [...spec.connections],
        regionId: spec.regionId,
        slotId: spec.slotId,
        scope: spec.scope,
        ownerPersonaId: null,
        discoveredBy: null,
        sourceType: spec.sourceType,
      });
    }
  }

  const desiredEdges: Array<[string, string]> = [
    ["corner-market", "lighthouse-square"],
    ["town-park", "lighthouse-square"],
    ["town-park", "bookshop"],
    ["midnight-bakery", "lighthouse-square"],
    ["meadow-greenhouse", "lighthouse-square"],
    ["meadow-greenhouse", "town-park"],
    [cafePlaceId, "lighthouse-square"],
  ];
  const updatedConnections: Array<[string, string]> = [];
  const connectionMutations = new Map<string, string[]>();
  const getWorkingConnections = (pid: string): string[] => {
    const cur = connectionMutations.get(pid);
    if (cur) return cur;
    const base = placeMap.get(pid)?.connections ?? [];
    const copy = [...base];
    connectionMutations.set(pid, copy);
    return copy;
  };
  for (const [a, b] of desiredEdges) {
    if (a === b) continue;
    const pa = placeMap.get(a);
    const pb = placeMap.get(b);
    if (!pa || !pb || pa.isPrivate || pb.isPrivate) continue;
    const ca = getWorkingConnections(a);
    const cb = getWorkingConnections(b);
    let edgeUpdated = false;
    if (!ca.includes(b)) {
      ca.push(b);
      edgeUpdated = true;
    }
    if (!cb.includes(a)) {
      cb.push(a);
      edgeUpdated = true;
    }
    if (edgeUpdated) updatedConnections.push([a, b]);
  }

  // Stage containers
  const authorizedPlaces = new Set(
    [...placeMap.values()]
      .filter(
        (p) =>
          !p.isPrivate &&
          (p.scope !== "residence" || !p.ownerPersonaId || p.ownerPersonaId === personaId),
      )
      .map((p) => p.placeId),
  );
  const existingContainers = new Map(
    store.listAuthorizedContainers(personaId).map((c) => [c.containerId, c]),
  );
  const newContainers: WorldContainerRecord[] = [];
  for (const cSpec of ABUNDANCE_BATCH1_CONTAINERS) {
    if (!authorizedPlaces.has(cSpec.placeId)) throw new Error("FORBIDDEN_OR_UNKNOWN_PLACE");
    if (db.prepare("SELECT 1 FROM world_items WHERE item_id = ?").get(cSpec.containerId)) {
      throw new Error("SLOT_CONFLICT");
    }
    const ownerPersonaId = cSpec.accessPolicy === "public" ? null : personaId;
    const existing = existingContainers.get(cSpec.containerId);
    if (existing) {
      if (
        existing.placeId !== cSpec.placeId ||
        existing.label !== cSpec.label ||
        existing.ownerPersonaId !== ownerPersonaId ||
        existing.capacity !== cSpec.capacity ||
        existing.accessPolicy !== cSpec.accessPolicy ||
        existing.containerKind !== cSpec.containerKind ||
        JSON.stringify(existing.acceptedTypes) !== JSON.stringify(cSpec.acceptedTypes)
      ) {
        throw new Error("SLOT_CONFLICT");
      }
      continue;
    }
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(cSpec.containerId)) {
      throw new Error("SLOT_CONFLICT");
    }
    const rec: WorldContainerRecord = {
      containerId: cSpec.containerId,
      worldId: "default_world",
      placeId: cSpec.placeId,
      anchorObjectId: null,
      containerKind: cSpec.containerKind,
      label: cSpec.label,
      accessPolicy: cSpec.accessPolicy,
      ownerPersonaId,
      capacity: cSpec.capacity,
      acceptedTypes: [...cSpec.acceptedTypes],
      isOpen: true,
      parentContainerId: null,
      revision: 1,
    };
    newContainers.push(rec);
    existingContainers.set(rec.containerId, rec);
  }

  // Stage 3 shared readable books
  const pendingBooks: Array<{
    spec: AbundanceBookSpec;
    definitionRef: string;
    effectKey: string;
    originEventId: string;
  }> = [];
  const shelfContainer = existingContainers.get("container:bookshop:new-releases");
  if (!shelfContainer) throw new Error("FORBIDDEN_CONTAINER_ACCESS");
  let shelfOcc = occupancy(db, shelfContainer.containerId);

  for (const bSpec of ABUNDANCE_BATCH1_BOOKS) {
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(bSpec.itemId)) {
      throw new Error("ITEM_CONFLICT");
    }
    const definitionRef = `def:${bSpec.itemId}`;
    const effectKey = `install:${bSpec.itemId}`;
    const originEventId = `evt:install:${createHash("sha256")
      .update(
        JSON.stringify([
          "shared",
          bSpec.itemId,
          bSpec.containerId,
          bSpec.name,
          bSpec.category,
          bSpec.allowedUses,
        ]),
      )
      .digest("hex")}`;
    const existingItem = db
      .prepare(`SELECT definition_ref, origin_event_id FROM world_items WHERE item_id = ?`)
      .get(bSpec.itemId) as { definition_ref?: string; origin_event_id?: string } | undefined;
    const existingLedger = db
      .prepare(`SELECT event_id FROM item_ledger WHERE effect_key = ? AND item_id = ?`)
      .get(effectKey, bSpec.itemId) as { event_id?: string } | undefined;
    if (existingItem || existingLedger) {
      if (!existingItem || existingItem.definition_ref !== definitionRef) {
        throw new Error("ITEM_CONFLICT");
      }
      // Never reset, move, or duplicate an already installed book.
      continue;
    }
    const existingDef = db
      .prepare(`SELECT display_name, category, allowed_uses_json FROM item_definitions WHERE type_id = ?`)
      .get(definitionRef) as
      | { display_name?: string; category?: string; allowed_uses_json?: string }
      | undefined;
    if (
      existingDef &&
      (existingDef.display_name !== bSpec.name ||
        existingDef.category !== bSpec.category ||
        existingDef.allowed_uses_json !== JSON.stringify(bSpec.allowedUses))
    ) {
      throw new Error("DEFINITION_CONFLICT");
    }
    if (!shelfContainer.isOpen) throw new Error("CONTAINER_CLOSED");
    if (shelfOcc >= shelfContainer.capacity) throw new Error("CONTAINER_FULL");
    shelfOcc += 1;
    pendingBooks.push({ spec: bSpec, definitionRef, effectKey, originEventId });
  }

  // Stage offerings
  const offerings = buildOfferings(cafePlaceId);
  const newOfferings: WorldSourceOfferingRecord[] = [];
  for (const off of offerings) {
    const existingOff = getOfferingBySourceId(db, off.sourceId, off.worldId);
    if (existingOff) {
      if (
        existingOff.placeId === off.placeId &&
        existingOff.displayName === off.displayName &&
        existingOff.itemName === off.itemName &&
        existingOff.category === off.category &&
        existingOff.unit === off.unit &&
        existingOff.servings === off.servings &&
        existingOff.dailyQuota === off.dailyQuota &&
        existingOff.opensHour === off.opensHour &&
        existingOff.closesHour === off.closesHour &&
        JSON.stringify(existingOff.allowedUses) === JSON.stringify(off.allowedUses) &&
        existingOff.enabled === off.enabled
      ) {
        continue;
      }
      // Only update if dynamic cafePlaceId or spec changed; otherwise identical
    }
    newOfferings.push(off);
  }

  const changed =
    newPlaces.length > 0 ||
    updatedConnections.length > 0 ||
    newContainers.length > 0 ||
    pendingBooks.length > 0 ||
    newOfferings.length > 0;

  if (!dryRun && changed) {
    const insertPlaceStmt = db.prepare(`
      INSERT OR IGNORE INTO world_places (
        place_id, name, kind, description, is_private, connections_json,
        region_id, slot_id, scope, owner_persona_id, discovered_by, source_type
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, NULL, ?)
    `);
    const updateSlotStmt = db.prepare(`
      UPDATE world_slots
      SET status = 'occupied', occupied_place_id = ?, occupied_by_persona_id = ?
      WHERE slot_id = ? AND status = 'available'
    `);
    for (const p of newPlaces) {
      insertPlaceStmt.run(
        p.placeId,
        p.name,
        p.kind,
        p.description,
        JSON.stringify(p.connections),
        p.regionId,
        p.slotId,
        p.scope,
        p.sourceType,
      );
      if (p.slotId) {
        updateSlotStmt.run(p.placeId, personaId, p.slotId);
      }
    }

    const updateConnStmt = db.prepare(
      `UPDATE world_places SET connections_json = ? WHERE place_id = ?`,
    );
    const placesNeedingConnUpdate = new Set<string>();
    for (const [a, b] of updatedConnections) {
      placesNeedingConnUpdate.add(a);
      placesNeedingConnUpdate.add(b);
    }
    for (const pid of placesNeedingConnUpdate) {
      const conns = connectionMutations.get(pid);
      if (conns) updateConnStmt.run(JSON.stringify(conns), pid);
    }

    for (const c of newContainers) {
      store.upsertContainer(c);
    }

    for (const { spec, definitionRef, effectKey, originEventId } of pendingBooks) {
      store.upsertItemDefinition({
        typeId: definitionRef,
        displayName: spec.name,
        category: spec.category,
        unit: "copy",
        stackPolicy: "singleton",
        allowedUses: spec.allowedUses,
        defaultMeta: { description: spec.description, shared: true },
      });
      db.prepare(
        `INSERT INTO world_items (
           item_id, world_id, definition_ref, owner_persona_id, quantity,
           lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
         ) VALUES (?, 'default_world', ?, NULL, 1, 'active', ?, NULL, 1, '', ?, ?, ?)`,
      ).run(
        spec.itemId,
        definitionRef,
        originEventId,
        JSON.stringify({ description: spec.description }),
        now,
        now,
      );
      db.prepare(
        `INSERT INTO item_placements (
           world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
         ) VALUES ('default_world', ?, 'place_surface', NULL, 'bookshop', ?, ?, 1, ?)`,
      ).run(spec.itemId, spec.containerId, spec.containerId, now);
      db.prepare(
        `INSERT INTO item_ledger (
           ledger_id, effect_key, world_id, item_id, actor_id, primitive,
           from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
         ) VALUES (?, ?, 'default_world', ?, ?, 'install', 'developer', ?, 1, 'abundance_batch1_install', ?, 0, 1, ?)`,
      ).run(
        `ledger:${originEventId}`,
        effectKey,
        spec.itemId,
        personaId,
        spec.containerId,
        originEventId,
        now,
      );
    }

    const upsertOfferingStmt = db.prepare(`
      INSERT INTO world_source_offerings (
        source_id, world_id, place_id, display_name, item_name, category, unit,
        servings, daily_quota, opens_hour, closes_hour, allowed_uses_json, description, enabled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        place_id = excluded.place_id,
        display_name = excluded.display_name,
        item_name = excluded.item_name,
        category = excluded.category,
        unit = excluded.unit,
        servings = excluded.servings,
        daily_quota = excluded.daily_quota,
        opens_hour = excluded.opens_hour,
        closes_hour = excluded.closes_hour,
        allowed_uses_json = excluded.allowed_uses_json,
        description = excluded.description,
        enabled = excluded.enabled
    `);
    for (const off of newOfferings) {
      upsertOfferingStmt.run(
        off.sourceId,
        off.worldId,
        off.placeId,
        off.displayName,
        off.itemName,
        off.category,
        off.unit,
        off.servings,
        off.dailyQuota,
        off.opensHour,
        off.closesHour,
        JSON.stringify(off.allowedUses),
        off.description,
        off.enabled ? 1 : 0,
      );
    }
  }

  return {
    dryRun,
    applied: !dryRun && changed,
    status: dryRun ? "preview" : changed ? "installed" : "unchanged",
    cafePlaceId,
    placeIds: placeSpecs.map((p) => p.placeId),
    newPlaceIds: newPlaces.map((p) => p.placeId),
    updatedConnections,
    containerIds: ABUNDANCE_BATCH1_CONTAINERS.map((c) => c.containerId),
    newContainerIds: newContainers.map((c) => c.containerId),
    bookIds: ABUNDANCE_BATCH1_BOOKS.map((b) => b.itemId),
    newBookIds: pendingBooks.map((b) => b.spec.itemId),
    offeringIds: offerings.map((o) => o.sourceId),
    newOfferingIds: newOfferings.map((o) => o.sourceId),
  };
}

// ---------------------------------------------------------------------------
// S5.5 Batch 2: Lazy Weather & Beverage Temperature + Wearables (W5) + Recipes (W6)
// ---------------------------------------------------------------------------

export type WeatherCondition = "sunny" | "cloudy" | "rainy" | "windy";
export type WeatherTemperature = "mild" | "cool" | "cold" | "warm";

export interface WorldWeatherOverride {
  condition?: WeatherCondition;
  temperature?: WeatherTemperature;
  summary?: string;
}

export type WeatherOverrideInput = WeatherCondition | WorldWeatherOverride | string;

export interface WorldWeatherProjection {
  condition: WeatherCondition;
  temperature: WeatherTemperature;
  summary: string;
  isRainy: boolean;
  isChilly: boolean;
}

const VALID_WEATHER_CONDITIONS = new Set<WeatherCondition>(["sunny", "cloudy", "rainy", "windy"]);
const VALID_WEATHER_TEMPERATURES = new Set<WeatherTemperature>(["mild", "cool", "cold", "warm"]);

export function parseWeatherOverride(raw: unknown): WorldWeatherOverride | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (VALID_WEATHER_CONDITIONS.has(trimmed as WeatherCondition)) {
      return { condition: trimmed as WeatherCondition };
    }
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        return parseWeatherOverride(parsed);
      } catch {
        return null;
      }
    }
    const parts = trimmed.split(/[:/,\s]+/).filter(Boolean);
    const out: WorldWeatherOverride = {};
    for (const part of parts) {
      if (VALID_WEATHER_CONDITIONS.has(part as WeatherCondition)) {
        out.condition = part as WeatherCondition;
      } else if (VALID_WEATHER_TEMPERATURES.has(part as WeatherTemperature)) {
        out.temperature = part as WeatherTemperature;
      }
    }
    return out.condition || out.temperature ? out : null;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const out: WorldWeatherOverride = {};
    if (typeof obj.condition === "string" && VALID_WEATHER_CONDITIONS.has(obj.condition as WeatherCondition)) {
      out.condition = obj.condition as WeatherCondition;
    }
    if (typeof obj.temperature === "string" && VALID_WEATHER_TEMPERATURES.has(obj.temperature as WeatherTemperature)) {
      out.temperature = obj.temperature as WeatherTemperature;
    }
    if (typeof obj.summary === "string" && validText(obj.summary)) {
      out.summary = obj.summary;
    }
    return out.condition || out.temperature || out.summary ? out : null;
  }
  return null;
}

export function evaluateWorldWeather(
  nowMs: number,
  options?: { override?: WeatherOverrideInput | null; db?: DatabaseSync; timeZone?: string },
): WorldWeatherProjection {
  let override: WorldWeatherOverride | null = null;
  if (options?.override !== undefined) {
    override = parseWeatherOverride(options.override);
  } else if (options?.db) {
    try {
      const row = options.db
        .prepare("SELECT value FROM kernel_meta WHERE key = 'weather_override'")
        .get() as { value?: string } | undefined;
      if (row && typeof row.value === "string") {
        override = parseWeatherOverride(row.value);
      }
    } catch {
      override = null;
    }
  }

  const timeZone = options?.timeZone || "Asia/Shanghai";
  const local = getLocalTimeParts(nowMs, timeZone);
  const dayDate = local.localTimeText.slice(0, 10);
  const month = Number(dayDate.slice(5, 7)) || 1;
  const hour = Math.floor(local.minuteOfDay / 60);

  const hashByte = createHash("sha256").update(`ema-weather:${dayDate}`).digest()[0] ?? 0;
  let seasonPool: ReadonlyArray<WeatherCondition>;
  let baseTemperature: WeatherTemperature;

  if (month === 12 || month === 1 || month === 2) {
    seasonPool = ["cloudy", "sunny", "windy", "rainy"];
    baseTemperature = hour >= 11 && hour < 16 ? "cool" : "cold";
  } else if (month >= 3 && month <= 5) {
    seasonPool = ["sunny", "cloudy", "rainy", "windy"];
    baseTemperature = hour >= 11 && hour < 17 ? "mild" : "cool";
  } else if (month >= 6 && month <= 8) {
    seasonPool = ["sunny", "sunny", "cloudy", "rainy"];
    baseTemperature = hour >= 10 && hour < 18 ? "warm" : "mild";
  } else {
    seasonPool = ["sunny", "windy", "cloudy", "rainy"];
    baseTemperature = hour >= 11 && hour < 16 ? "mild" : "cool";
  }

  const baseCondition = seasonPool[hashByte % seasonPool.length]!;
  const condition: WeatherCondition = override?.condition ?? baseCondition;
  let temperature: WeatherTemperature = override?.temperature ?? baseTemperature;
  if (!override?.temperature && override?.condition === "rainy" && temperature === "warm") {
    temperature = "mild";
  }

  const isRainy = condition === "rainy";
  const isChilly = temperature === "cold" || temperature === "cool";

  const conditionText: Record<WeatherCondition, string> = {
    sunny: "晴朗",
    cloudy: "多云",
    rainy: "下雨",
    windy: "起风",
  };
  const temperatureText: Record<WeatherTemperature, string> = {
    warm: "偏暖",
    mild: "温和",
    cool: "微凉",
    cold: "寒冷",
  };
  const advice = isRainy
    ? "，出门记得带伞"
    : condition === "windy" && isChilly
      ? "，出门建议穿风衣防风"
      : temperature === "cold"
        ? "，出门注意添衣保暖"
        : "";
  const summary = override?.summary || `${conditionText[condition]}，气温${temperatureText[temperature]}${advice}`;

  return {
    condition,
    temperature,
    summary,
    isRainy,
    isChilly,
  };
}

export type BeverageTemperatureStatus = "hot" | "warm" | "cool";

export interface BeverageTemperatureEvaluation {
  status: BeverageTemperatureStatus;
  label: "热腾腾的" | "温热的" | "已经放凉了";
  elapsedMinutes: number;
  brewedAtMs: number;
}

export function evaluateBeverageTemperature(
  item: { name?: string; category?: string; meta?: Record<string, unknown> } | null | undefined,
  nowMs: number,
): BeverageTemperatureEvaluation | null {
  if (!item || !item.meta) return null;
  const rawBrewed = item.meta.brewedAtMs;
  if (rawBrewed === undefined || rawBrewed === null || rawBrewed === "") return null;
  const brewedAtMs = Number(rawBrewed);
  if (!Number.isFinite(brewedAtMs)) return null;
  const elapsedMs = Math.max(0, nowMs - brewedAtMs);
  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  if (elapsedMs <= 30 * 60_000) {
    return { status: "hot", label: "热腾腾的", elapsedMinutes, brewedAtMs };
  }
  if (elapsedMs <= 90 * 60_000) {
    return { status: "warm", label: "温热的", elapsedMinutes, brewedAtMs };
  }
  return { status: "cool", label: "已经放凉了", elapsedMinutes, brewedAtMs };
}

export function isOutdoorOrTownOpenPlace(place: Pick<WorldPlace, "placeId" | "kind">): boolean {
  return (
    place.kind === "outdoor" ||
    place.kind === "outdoor_home" ||
    place.kind === "square" ||
    place.kind === "garden" ||
    place.kind === "park" ||
    ["corner-market", "town-park", "lighthouse-square", "seaside-pier"].includes(place.placeId)
  );
}

export function evaluateOutingWeatherEffect(
  weather: WorldWeatherProjection,
  wornItems: ReadonlyArray<WorldItemProjection>,
  heldItems: ReadonlyArray<WorldItemProjection>,
): string[] {
  const effects: string[] = [];
  const umbrella = heldItems.find(
    (it) => it.lifecycle === "active" && (it.category === "umbrella" || it.meta.rainproof === true),
  );
  const worn = wornItems.find(
    (it) => it.lifecycle === "active" && it.category === "wearable",
  );

  if (weather.isRainy) {
    if (umbrella && umbrella.meta.umbrellaOpen === true) {
      effects.push(`雨天撑着「${umbrella.name}」挡住了雨水`);
    } else if (umbrella) {
      effects.push(`外面正在下雨，手里拿着「${umbrella.name}」但还没撑开，肩头沾了些雨点`);
    } else {
      effects.push("外面正在下雨，没带雨伞被淋湿了些");
    }
  }

  if (weather.isChilly || weather.condition === "windy") {
    if (worn) {
      if (weather.condition === "windy" && worn.meta.windproof === true) {
        effects.push(`冷风天穿着「${worn.name}」挡住了寒风`);
      } else {
        effects.push(`气温偏凉，穿着「${worn.name}」暖和了不少`);
      }
    } else {
      effects.push(
        weather.condition === "windy"
          ? "冷风吹来，只穿单衣有些微凉"
          : "气温偏凉，只穿单衣有些微凉",
      );
    }
  } else if (worn && weather.temperature === "warm") {
    effects.push(`天气偏暖，穿着「${worn.name}」略有点热`);
  }

  return effects;
}

export interface AbundanceRecipeIngredientSpec {
  key: string;
  label: string;
  requiredQuantity: number;
  matches: (item: WorldItemProjection) => boolean;
}

export interface AbundanceRecipeSpec {
  recipeId: string;
  shortId: string;
  displayName: string;
  placeId: string;
  ingredient: AbundanceRecipeIngredientSpec;
  outputDefRef: string;
  outputName: string;
  outputCategory: string;
  outputUnit: string;
  outputQuantity: number;
  outputAllowedUses: string[];
  hasBrewedTimestamp: boolean;
  description: string;
}

export const ABUNDANCE_RECIPES: ReadonlyArray<AbundanceRecipeSpec> = [
  {
    recipeId: "recipe:hot-tea",
    shortId: "hot-tea",
    displayName: "泡一壶热乌龙茶",
    placeId: "kitchen",
    ingredient: {
      key: "oolong-tea",
      label: "乌龙茶叶",
      requiredQuantity: 1,
      matches: (it) =>
        it.lifecycle === "active" &&
        it.quantity >= 1 &&
        (it.definitionRef === "def:acq:src:market:oolong-tea" ||
          it.definitionRef === "def:src:market:oolong-tea" ||
          it.meta.sourceId === "src:market:oolong-tea" ||
          (it.category === "drink" && it.name.includes("乌龙茶"))),
    },
    outputDefRef: "def:crafted:hot-tea",
    outputName: "一壶热乌龙茶",
    outputCategory: "drink",
    outputUnit: "壶",
    outputQuantity: 2,
    outputAllowedUses: ["observe", "take", "place", "use:drink"],
    hasBrewedTimestamp: true,
    description: "用沸水现泡的一壶热乌龙茶，茶汤清亮回甘，可供饮用 2 次。",
  },
  {
    recipeId: "recipe:pan-seared-salmon",
    shortId: "pan-seared-salmon",
    displayName: "香煎三文鱼",
    placeId: "kitchen",
    ingredient: {
      key: "fresh-salmon",
      label: "新鲜三文鱼",
      requiredQuantity: 1,
      matches: (it) =>
        it.lifecycle === "active" &&
        it.quantity >= 1 &&
        (it.definitionRef === "def:acq:src:market:salmon" ||
          it.definitionRef === "def:src:market:salmon" ||
          it.meta.sourceId === "src:market:salmon" ||
          (it.category === "ingredient" && it.name.includes("三文鱼")) ||
          it.name === "新鲜三文鱼"),
    },
    outputDefRef: "def:crafted:pan-seared-salmon",
    outputName: "香煎三文鱼",
    outputCategory: "food",
    outputUnit: "份",
    outputQuantity: 1,
    outputAllowedUses: ["observe", "take", "place", "use:eat"],
    hasBrewedTimestamp: false,
    description: "平底锅小火煎至外皮微酥的三文鱼，鲜香多汁。",
  },
  {
    recipeId: "recipe:warm-milk",
    shortId: "warm-milk",
    displayName: "温热牛奶",
    placeId: "kitchen",
    ingredient: {
      key: "fresh-milk",
      label: "鲜牛奶",
      requiredQuantity: 1,
      matches: (it) =>
        it.lifecycle === "active" &&
        it.quantity >= 1 &&
        (it.definitionRef === "def:acq:src:market:milk" ||
          it.definitionRef === "def:src:market:milk" ||
          it.meta.sourceId === "src:market:milk" ||
          it.name.includes("鲜牛奶") ||
          it.name === "牛奶"),
    },
    outputDefRef: "def:crafted:warm-milk",
    outputName: "一杯温牛奶",
    outputCategory: "drink",
    outputUnit: "杯",
    outputQuantity: 1,
    outputAllowedUses: ["observe", "take", "place", "use:drink"],
    hasBrewedTimestamp: true,
    description: "小锅温热好的醇香牛奶，捧在手里暖融融的。",
  },
];

export function resolveAbundanceRecipe(recipeIdOrShortId: string): AbundanceRecipeSpec | null {
  const clean = recipeIdOrShortId.trim();
  if (!clean) return null;
  return (
    ABUNDANCE_RECIPES.find((r) => r.recipeId === clean || r.shortId === clean) ?? null
  );
}

export interface RecipeStatusProjection {
  recipeId: string;
  actionId: string;
  displayName: string;
  outputName: string;
  outputCategory: string;
  outputServings: number;
  placeId: string;
  available: boolean;
  craftable: boolean;
  atRequiredPlace: boolean;
  missingIngredients: string[];
  requiredIngredients: Array<{
    name: string;
    requiredQuantity: number;
    availableQuantity: number;
  }>;
}

export function findCraftIngredientCandidates(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  personaId: string,
  recipe: AbundanceRecipeSpec,
  nowMs: number,
): WorldItemProjection[] {
  const kitchenPlaceId =
    recipe.placeId === "kitchen" ? store.resolveKitchenPlaceId(personaId) : recipe.placeId;
  const held = store.listAuthorizedItems(personaId, { placementType: "actor_held" });
  const kitchenItems = store.listAuthorizedItems(personaId, {
    placeId: kitchenPlaceId,
    includeUnobservedContainers: true,
  });
  const resvStmt = db.prepare(
    "SELECT 1 FROM item_reservations WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at > ? LIMIT 1",
  );
  const all = [...held, ...kitchenItems].filter(
    (it) => recipe.ingredient.matches(it) && !resvStmt.get(it.itemId, nowMs),
  );
  // Deterministic preference: held items first, then smaller remaining quantity, then itemId
  all.sort((a, b) => {
    const aHeld = a.placementType === "actor_held" ? 0 : 1;
    const bHeld = b.placementType === "actor_held" ? 0 : 1;
    if (aHeld !== bHeld) return aHeld - bHeld;
    if (a.quantity !== b.quantity) return a.quantity - b.quantity;
    return a.itemId.localeCompare(b.itemId);
  });
  return all;
}

export function evaluateAvailableRecipes(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  personaId: string,
  nowMs: number,
  currentLocationId?: string,
): RecipeStatusProjection[] {
  return ABUNDANCE_RECIPES.map((recipe) => {
    const resolvedPlaceId =
      recipe.placeId === "kitchen" ? store.resolveKitchenPlaceId(personaId) : recipe.placeId;
    const candidates = findCraftIngredientCandidates(db, store, personaId, recipe, nowMs);
    const availableQuantity = candidates.reduce((sum, it) => sum + Math.max(0, it.quantity), 0);
    const hasEnough = availableQuantity >= recipe.ingredient.requiredQuantity;
    const atRequiredPlace = !currentLocationId || currentLocationId === resolvedPlaceId;
    const missingIngredients = hasEnough ? [] : [recipe.ingredient.label];
    return {
      recipeId: recipe.recipeId,
      actionId: `craft:${recipe.recipeId}`,
      displayName: recipe.displayName,
      outputName: recipe.outputName,
      outputCategory: recipe.outputCategory,
      outputServings: recipe.outputQuantity,
      placeId: resolvedPlaceId,
      available: hasEnough && atRequiredPlace,
      craftable: hasEnough,
      atRequiredPlace,
      missingIngredients,
      requiredIngredients: [
        {
          name: recipe.ingredient.label,
          requiredQuantity: recipe.ingredient.requiredQuantity,
          availableQuantity,
        },
      ],
    };
  });
}

export const ABUNDANCE_BATCH2_CONTAINERS: ReadonlyArray<AbundanceContainerSpec> = [
  {
    containerId: "container:living:entry-rack",
    placeId: "home-living-room",
    label: "玄关收纳架",
    containerKind: "place_surface",
    accessPolicy: "owner_only",
    capacity: 6,
    acceptedTypes: ["wearable", "umbrella", "tool", "book", "food"],
  },
  {
    containerId: "container:study:wardrobe",
    placeId: "study-desk",
    label: "卧室衣柜",
    containerKind: "container_object",
    accessPolicy: "owner_only",
    capacity: 8,
    acceptedTypes: ["wearable", "umbrella"],
  },
];

export interface AbundanceWearableSpec {
  itemId: string;
  containerId: string;
  name: string;
  category: "wearable" | "umbrella";
  allowedUses: string[];
  meta: Record<string, unknown>;
  stateText: string;
  description: string;
}

export const ABUNDANCE_BATCH2_WEARABLES: ReadonlyArray<AbundanceWearableSpec> = [
  {
    itemId: "item:wearable:trench-coat",
    containerId: "container:living:entry-rack",
    name: "浅米色风衣",
    category: "wearable",
    allowedUses: ["observe", "take", "place", "wear", "takeoff"],
    meta: { warmth: "medium", windproof: true },
    stateText: "",
    description: "垂感利落的浅米色防风长风衣，挂在玄关收纳架上方便出门随手穿上。",
  },
  {
    itemId: "item:wearable:knit-cardigan",
    containerId: "container:study:wardrobe",
    name: "厚针织开衫",
    category: "wearable",
    allowedUses: ["observe", "take", "place", "wear", "takeoff"],
    meta: { warmth: "warm" },
    stateText: "",
    description: "柔软厚实的米白粗针织开衫，微凉天里穿在身上很暖和。",
  },
  {
    itemId: "item:gear:clear-umbrella",
    containerId: "container:living:entry-rack",
    name: "透明长柄雨伞",
    category: "umbrella",
    allowedUses: ["observe", "take", "place", "use:open_umbrella", "use:close_umbrella"],
    meta: { rainproof: true, umbrellaOpen: false },
    stateText: "已收起",
    description: "伞骨结实的透明长柄雨伞，下雨天可以带出门撑开挡雨。",
  },
];

export function isAbundanceBatch2Installed(db: DatabaseSync): boolean {
  try {
    const meta = db
      .prepare("SELECT value FROM kernel_meta WHERE key = 'abundance_batch2_installed'")
      .get() as { value?: string } | undefined;
    if (meta?.value === "1") return true;
    const wardrobe = db
      .prepare("SELECT 1 FROM world_containers WHERE container_id = 'container:study:wardrobe'")
      .get();
    return Boolean(wardrobe);
  } catch {
    return false;
  }
}

export interface InstallAbundanceBatch2Input {
  personaId: string;
  dryRun?: boolean;
  nowMs?: number;
}

export interface InstallAbundanceBatch2Result {
  dryRun: boolean;
  applied: boolean;
  status: "preview" | "installed" | "unchanged";
  containerIds: string[];
  newContainerIds: string[];
  itemIds: string[];
  newItemIds: string[];
  recipeIds: string[];
}

export function installAbundanceBatch2InTx(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  input: InstallAbundanceBatch2Input,
): InstallAbundanceBatch2Result {
  const { personaId } = input;
  const dryRun = input.dryRun !== false;
  const now = input.nowMs ?? Date.now();
  if (!validText(personaId)) throw new Error("INVALID_PERSONA");
  if (!dryRun) {
    for (const key of ["s5_item_writes", "s5_reality_projection"] as const) {
      if (store.isKillSwitchDisabled(key)) throw new Error(`KILL_SWITCH_ACTIVE:${key}`);
    }
  }

  const placeMap = new Map(store.listPlaces({ personaId }).map((p) => [p.placeId, p]));
  const authorizedPlaces = new Set(
    [...placeMap.values()]
      .filter(
        (p) =>
          !p.isPrivate &&
          (p.scope !== "residence" || !p.ownerPersonaId || p.ownerPersonaId === personaId),
      )
      .map((p) => p.placeId),
  );
  const existingContainers = new Map(
    store.listAuthorizedContainers(personaId).map((c) => [c.containerId, c]),
  );

  const newContainers: WorldContainerRecord[] = [];
  for (const cSpec of ABUNDANCE_BATCH2_CONTAINERS) {
    if (!authorizedPlaces.has(cSpec.placeId)) throw new Error("FORBIDDEN_OR_UNKNOWN_PLACE");
    if (db.prepare("SELECT 1 FROM world_items WHERE item_id = ?").get(cSpec.containerId)) {
      throw new Error("SLOT_CONFLICT");
    }
    const ownerPersonaId = cSpec.accessPolicy === "public" ? null : personaId;
    const existing = existingContainers.get(cSpec.containerId);
    if (existing) {
      if (
        existing.placeId !== cSpec.placeId ||
        existing.label !== cSpec.label ||
        existing.ownerPersonaId !== ownerPersonaId ||
        existing.capacity !== cSpec.capacity ||
        existing.accessPolicy !== cSpec.accessPolicy ||
        existing.containerKind !== cSpec.containerKind ||
        JSON.stringify(existing.acceptedTypes) !== JSON.stringify(cSpec.acceptedTypes)
      ) {
        throw new Error("SLOT_CONFLICT");
      }
      continue;
    }
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(cSpec.containerId)) {
      throw new Error("SLOT_CONFLICT");
    }
    const rec: WorldContainerRecord = {
      containerId: cSpec.containerId,
      worldId: "default_world",
      placeId: cSpec.placeId,
      anchorObjectId: null,
      containerKind: cSpec.containerKind,
      label: cSpec.label,
      accessPolicy: cSpec.accessPolicy,
      ownerPersonaId,
      capacity: cSpec.capacity,
      acceptedTypes: [...cSpec.acceptedTypes],
      isOpen: true,
      parentContainerId: null,
      revision: 1,
    };
    newContainers.push(rec);
    existingContainers.set(rec.containerId, rec);
  }

  const pendingItems: Array<{
    spec: AbundanceWearableSpec;
    container: WorldContainerRecord;
    definitionRef: string;
    effectKey: string;
    originEventId: string;
  }> = [];
  const occCounts = new Map<string, number>();

  for (const wSpec of ABUNDANCE_BATCH2_WEARABLES) {
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(wSpec.itemId)) {
      throw new Error("ITEM_CONFLICT");
    }
    const container = existingContainers.get(wSpec.containerId);
    if (!container) throw new Error("FORBIDDEN_CONTAINER_ACCESS");
    const definitionRef = `def:${wSpec.itemId}`;
    const effectKey = `install:${wSpec.itemId}`;
    const originEventId = `evt:install:${createHash("sha256")
      .update(
        JSON.stringify([
          personaId,
          wSpec.itemId,
          wSpec.containerId,
          wSpec.name,
          wSpec.category,
          wSpec.allowedUses,
        ]),
      )
      .digest("hex")}`;

    const existingItem = db
      .prepare("SELECT definition_ref, owner_persona_id, origin_event_id FROM world_items WHERE item_id = ?")
      .get(wSpec.itemId) as { definition_ref?: string; owner_persona_id?: string | null; origin_event_id?: string } | undefined;
    const existingLedger = db
      .prepare("SELECT event_id FROM item_ledger WHERE effect_key = ? AND item_id = ?")
      .get(effectKey, wSpec.itemId) as { event_id?: string } | undefined;
    if (existingItem || existingLedger) {
      if (
        !existingItem ||
        existingItem.definition_ref !== definitionRef ||
        existingItem.owner_persona_id !== personaId
      ) {
        throw new Error("ITEM_CONFLICT");
      }
      // Never reset, move, or duplicate an already installed wearable/umbrella.
      continue;
    }

    const existingDef = db
      .prepare("SELECT display_name, category, allowed_uses_json FROM item_definitions WHERE type_id = ?")
      .get(definitionRef) as
      | { display_name?: string; category?: string; allowed_uses_json?: string }
      | undefined;
    if (
      existingDef &&
      (existingDef.display_name !== wSpec.name ||
        existingDef.category !== wSpec.category ||
        existingDef.allowed_uses_json !== JSON.stringify(wSpec.allowedUses))
    ) {
      throw new Error("DEFINITION_CONFLICT");
    }

    if (!container.isOpen) throw new Error("CONTAINER_CLOSED");
    if (!acceptsType(container, wSpec.category, definitionRef)) throw new Error("INVALID_CONTAINER_TYPE");
    const occ = occCounts.get(container.containerId) ?? occupancy(db, container.containerId);
    if (occ >= container.capacity) throw new Error("CONTAINER_FULL");
    occCounts.set(container.containerId, occ + 1);
    pendingItems.push({ spec: wSpec, container, definitionRef, effectKey, originEventId });
  }

  const metaAlreadySet = store.getMeta("abundance_batch2_installed") === "1";
  const changed = newContainers.length > 0 || pendingItems.length > 0 || !metaAlreadySet;

  if (!dryRun && changed) {
    for (const c of newContainers) {
      store.upsertContainer(c);
    }
    for (const { spec, container, definitionRef, effectKey, originEventId } of pendingItems) {
      store.upsertItemDefinition({
        typeId: definitionRef,
        displayName: spec.name,
        category: spec.category,
        unit: "piece",
        stackPolicy: "singleton",
        allowedUses: spec.allowedUses,
        defaultMeta: { ...spec.meta, description: spec.description },
      });
      db.prepare(
        `INSERT INTO world_items (
           item_id, world_id, definition_ref, owner_persona_id, quantity,
           lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
         ) VALUES (?, 'default_world', ?, ?, 1, 'active', ?, NULL, 1, ?, ?, ?, ?)`,
      ).run(
        spec.itemId,
        definitionRef,
        personaId,
        originEventId,
        spec.stateText,
        JSON.stringify({ ...spec.meta, description: spec.description }),
        now,
        now,
      );
      db.prepare(
        `INSERT INTO item_placements (
           world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
         ) VALUES ('default_world', ?, ?, NULL, ?, ?, ?, 1, ?)`,
      ).run(spec.itemId, container.containerKind, container.placeId, container.containerId, container.containerId, now);
      db.prepare(
        `INSERT INTO item_ledger (
           ledger_id, effect_key, world_id, item_id, actor_id, primitive,
           from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
         ) VALUES (?, ?, 'default_world', ?, ?, 'install', 'developer', ?, 1, 'abundance_batch2_install', ?, 0, 1, ?)`,
      ).run(
        `ledger:${originEventId}`,
        effectKey,
        spec.itemId,
        personaId,
        container.containerId,
        originEventId,
        now,
      );
      db.prepare(
        "UPDATE world_containers SET revision = revision + 1 WHERE world_id = 'default_world' AND container_id = ?",
      ).run(container.containerId);
      db.prepare(
        "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'",
      ).run(container.containerId);
    }
    store.setMeta("abundance_batch2_installed", "1");
  }

  return {
    dryRun,
    applied: !dryRun && changed,
    status: dryRun ? "preview" : changed ? "installed" : "unchanged",
    containerIds: ABUNDANCE_BATCH2_CONTAINERS.map((c) => c.containerId),
    newContainerIds: newContainers.map((c) => c.containerId),
    itemIds: ABUNDANCE_BATCH2_WEARABLES.map((w) => w.itemId),
    newItemIds: pendingItems.map((p) => p.spec.itemId),
    recipeIds: ABUNDANCE_RECIPES.map((r) => r.recipeId),
  };
}

// ---------------------------------------------------------------------------
// Formal Multi-Persona Living World Provisioning
// ---------------------------------------------------------------------------

export interface ProvisionPersonaInput {
  personaId: string;
  displayName?: string;
}

export interface ProvisionFormalLivingWorldInput {
  personas: ProvisionPersonaInput[];
  dryRun?: boolean;
  nowMs?: number;
}

export interface ProvisionPersonaResult {
  personaId: string;
  residencePlaceId: string;
  kitchenPlaceId: string;
  newContainerIds: string[];
  newItemIds: string[];
  provisionedItemIds: string[];
}

export interface ProvisionFormalLivingWorldResult {
  dryRun: boolean;
  applied: boolean;
  status: "preview" | "installed" | "unchanged";
  publicWorld: {
    cafePlaceId: string;
    newPlaceIds: string[];
    updatedConnections: Array<[string, string]>;
    newBookIds: string[];
    newOfferingIds: string[];
  };
  personas: ProvisionPersonaResult[];
}

function predictResidenceSlugPlaceId(db: DatabaseSync, personaId: string): string {
  const existing = db
    .prepare(
      `SELECT place_id FROM world_places
       WHERE scope = 'residence' AND owner_persona_id = ? AND is_private = 0
       ORDER BY CASE WHEN place_id LIKE 'residence-%' THEN 0 ELSE 1 END
       LIMIT 1`,
    )
    .get(personaId) as { place_id?: string } | undefined;
  if (existing?.place_id && String(existing.place_id).startsWith("residence-")) {
    return String(existing.place_id);
  }
  const rawSlug = personaId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash8 = createHash("sha256").update(personaId).digest("hex").slice(0, 8);
  const baseSlug = rawSlug || hash8;
  let placeId = `residence-${baseSlug}`;
  const clash = db
    .prepare("SELECT owner_persona_id FROM world_places WHERE place_id = ?")
    .get(placeId) as { owner_persona_id?: string | null } | undefined;
  if (clash && clash.owner_persona_id !== personaId) {
    placeId = `residence-${baseSlug}-${hash8.slice(0, 4)}`;
  }
  return placeId;
}

function stageAndInstallPublicAbundanceInTx(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  params: { actorId: string; dryRun: boolean; now: number; ensureHomeSquareEdge?: boolean },
): {
  cafePlaceId: string;
  newPlaceIds: string[];
  updatedConnections: Array<[string, string]>;
  newContainerIds: string[];
  newBookIds: string[];
  newOfferingIds: string[];
} {
  const { actorId, dryRun, now, ensureHomeSquareEdge = false } = params;
  const cafePlaceId = resolveCafePlaceId(db, store);
  const placeSpecs: AbundancePlaceSpec[] = [
    {
      placeId: "corner-market",
      name: "街角小市集",
      kind: "shop",
      description: "清晨到傍晚营业的街角小市集，木棚下摆着新鲜海产、鲜牛奶与茶叶罐。",
      connections: ["lighthouse-square"],
      regionId: "town",
      slotId: null,
      scope: "town_public",
      sourceType: "builtin",
    },
    {
      placeId: "town-park",
      name: "街角公园",
      kind: "park",
      description: "树荫安静的街角小公园，长椅边透着日光，适合散步与户外阅读。",
      connections: ["lighthouse-square", "bookshop"],
      regionId: "town",
      slotId: null,
      scope: "town_public",
      sourceType: "builtin",
    },
    {
      placeId: "midnight-bakery",
      name: "深夜面包房",
      kind: "shop",
      description: "只在暮色后点亮暖黄招牌的小面包房，橱窗里常摆着刚出炉的可颂、贝果和热可可。",
      connections: ["lighthouse-square"],
      regionId: "town",
      slotId: "slot:town-bakery",
      scope: "town_public",
      sourceType: "preset_unlockable",
    },
    {
      placeId: "meadow-greenhouse",
      name: "玻璃花房",
      kind: "garden",
      description: "向阳平原边缘通透的拱顶玻璃花房，里面种满了香草、蕨类与四季常开的小花。",
      connections: ["lighthouse-square", "town-park"],
      regionId: "meadow",
      slotId: "slot:meadow-greenhouse",
      scope: "region_spot",
      sourceType: "preset_unlockable",
    },
    ...(cafePlaceId === "seaside-cafe"
      ? [
          {
            placeId: "seaside-cafe",
            name: "海边咖啡馆",
            kind: "cafe",
            description: "面朝南岸海湾的小咖啡馆，原木吧台飘着手冲咖啡与草莓蛋糕的甜香。",
            connections: ["lighthouse-square"],
            regionId: "coast" as WorldRegionId,
            slotId: null,
            scope: "region_spot" as WorldPlaceScope,
            sourceType: "builtin" as WorldPlaceSourceType,
          },
        ]
      : []),
  ];

  const placeMap = new Map<string, WorldPlace>();
  for (const existing of store.listPlaces({ includePrivate: false })) {
    placeMap.set(existing.placeId, existing);
  }
  const newPlaces: AbundancePlaceSpec[] = [];
  for (const spec of placeSpecs) {
    const existing = store.getPlace(spec.placeId);
    if (existing) {
      if (existing.isPrivate) throw new Error("FORBIDDEN_PRIVATE_PLACE");
      placeMap.set(existing.placeId, existing);
    } else {
      newPlaces.push(spec);
      placeMap.set(spec.placeId, {
        placeId: spec.placeId,
        name: spec.name,
        kind: spec.kind,
        description: spec.description,
        isPrivate: false,
        connections: [...spec.connections],
        regionId: spec.regionId,
        slotId: spec.slotId,
        scope: spec.scope,
        ownerPersonaId: null,
        discoveredBy: null,
        sourceType: spec.sourceType,
      });
    }
  }

  const desiredEdges: Array<[string, string]> = [
    ["corner-market", "lighthouse-square"],
    ["town-park", "lighthouse-square"],
    ["town-park", "bookshop"],
    ["midnight-bakery", "lighthouse-square"],
    ["meadow-greenhouse", "lighthouse-square"],
    ["meadow-greenhouse", "town-park"],
    [cafePlaceId, "lighthouse-square"],
    ...(ensureHomeSquareEdge ? ([["home-living-room", "lighthouse-square"]] as Array<[string, string]>) : []),
  ];
  const updatedConnections: Array<[string, string]> = [];
  const connectionMutations = new Map<string, string[]>();
  const getWorkingConnections = (pid: string): string[] => {
    const cur = connectionMutations.get(pid);
    if (cur) return cur;
    const base = placeMap.get(pid)?.connections ?? [];
    const copy = [...base];
    connectionMutations.set(pid, copy);
    return copy;
  };
  for (const [a, b] of desiredEdges) {
    if (a === b) continue;
    const pa = placeMap.get(a);
    const pb = placeMap.get(b);
    if (!pa || !pb || pa.isPrivate || pb.isPrivate) continue;
    const ca = getWorkingConnections(a);
    const cb = getWorkingConnections(b);
    let edgeUpdated = false;
    if (!ca.includes(b)) {
      ca.push(b);
      edgeUpdated = true;
    }
    if (!cb.includes(a)) {
      cb.push(a);
      edgeUpdated = true;
    }
    if (edgeUpdated) updatedConnections.push([a, b]);
  }

  const bookshopShelfSpec = ABUNDANCE_BATCH1_CONTAINERS.find(
    (c) => c.containerId === "container:bookshop:new-releases",
  )!;
  const existingShelf = store.getContainer(bookshopShelfSpec.containerId);
  const newContainers: WorldContainerRecord[] = [];
  let shelfContainer: WorldContainerRecord;
  if (existingShelf) {
    if (
      existingShelf.placeId !== bookshopShelfSpec.placeId ||
      existingShelf.label !== bookshopShelfSpec.label ||
      existingShelf.ownerPersonaId !== null ||
      existingShelf.capacity !== bookshopShelfSpec.capacity ||
      existingShelf.accessPolicy !== bookshopShelfSpec.accessPolicy ||
      existingShelf.containerKind !== bookshopShelfSpec.containerKind ||
      JSON.stringify(existingShelf.acceptedTypes) !== JSON.stringify(bookshopShelfSpec.acceptedTypes)
    ) {
      throw new Error("SLOT_CONFLICT");
    }
    shelfContainer = existingShelf;
  } else {
    if (
      db.prepare("SELECT 1 FROM world_items WHERE item_id = ?").get(bookshopShelfSpec.containerId) ||
      db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(bookshopShelfSpec.containerId)
    ) {
      throw new Error("SLOT_CONFLICT");
    }
    shelfContainer = {
      containerId: bookshopShelfSpec.containerId,
      worldId: "default_world",
      placeId: bookshopShelfSpec.placeId,
      anchorObjectId: null,
      containerKind: bookshopShelfSpec.containerKind,
      label: bookshopShelfSpec.label,
      accessPolicy: bookshopShelfSpec.accessPolicy,
      ownerPersonaId: null,
      capacity: bookshopShelfSpec.capacity,
      acceptedTypes: [...bookshopShelfSpec.acceptedTypes],
      isOpen: true,
      parentContainerId: null,
      revision: 1,
    };
    newContainers.push(shelfContainer);
  }

  const pendingBooks: Array<{
    spec: AbundanceBookSpec;
    definitionRef: string;
    effectKey: string;
    originEventId: string;
  }> = [];
  let shelfOcc = occupancy(db, shelfContainer.containerId);
  for (const bSpec of ABUNDANCE_BATCH1_BOOKS) {
    if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(bSpec.itemId)) {
      throw new Error("ITEM_CONFLICT");
    }
    const definitionRef = `def:${bSpec.itemId}`;
    const effectKey = `install:${bSpec.itemId}`;
    const originEventId = `evt:install:${createHash("sha256")
      .update(
        JSON.stringify([
          "shared",
          bSpec.itemId,
          bSpec.containerId,
          bSpec.name,
          bSpec.category,
          bSpec.allowedUses,
        ]),
      )
      .digest("hex")}`;
    const existingItem = db
      .prepare("SELECT definition_ref FROM world_items WHERE item_id = ?")
      .get(bSpec.itemId) as { definition_ref?: string } | undefined;
    const existingLedger = db
      .prepare("SELECT event_id FROM item_ledger WHERE effect_key = ? AND item_id = ?")
      .get(effectKey, bSpec.itemId) as { event_id?: string } | undefined;
    if (existingItem || existingLedger) {
      if (!existingItem || existingItem.definition_ref !== definitionRef) {
        throw new Error("ITEM_CONFLICT");
      }
      continue;
    }
    const existingDef = db
      .prepare("SELECT display_name, category, allowed_uses_json FROM item_definitions WHERE type_id = ?")
      .get(definitionRef) as
      | { display_name?: string; category?: string; allowed_uses_json?: string }
      | undefined;
    if (
      existingDef &&
      (existingDef.display_name !== bSpec.name ||
        existingDef.category !== bSpec.category ||
        existingDef.allowed_uses_json !== JSON.stringify(bSpec.allowedUses))
    ) {
      throw new Error("DEFINITION_CONFLICT");
    }
    if (!shelfContainer.isOpen) throw new Error("CONTAINER_CLOSED");
    if (shelfOcc >= shelfContainer.capacity) throw new Error("CONTAINER_FULL");
    shelfOcc += 1;
    pendingBooks.push({ spec: bSpec, definitionRef, effectKey, originEventId });
  }

  const offerings = buildOfferings(cafePlaceId);
  const newOfferings: WorldSourceOfferingRecord[] = [];
  for (const off of offerings) {
    const existingOff = getOfferingBySourceId(db, off.sourceId, off.worldId);
    if (
      existingOff &&
      existingOff.placeId === off.placeId &&
      existingOff.displayName === off.displayName &&
      existingOff.itemName === off.itemName &&
      existingOff.category === off.category &&
      existingOff.unit === off.unit &&
      existingOff.servings === off.servings &&
      existingOff.dailyQuota === off.dailyQuota &&
      existingOff.opensHour === off.opensHour &&
      existingOff.closesHour === off.closesHour &&
      JSON.stringify(existingOff.allowedUses) === JSON.stringify(off.allowedUses) &&
      existingOff.enabled === off.enabled
    ) {
      continue;
    }
    newOfferings.push(off);
  }

  const changed =
    newPlaces.length > 0 ||
    updatedConnections.length > 0 ||
    newContainers.length > 0 ||
    pendingBooks.length > 0 ||
    newOfferings.length > 0;

  if (!dryRun && changed) {
    const insertPlaceStmt = db.prepare(`
      INSERT OR IGNORE INTO world_places (
        place_id, name, kind, description, is_private, connections_json,
        region_id, slot_id, scope, owner_persona_id, discovered_by, source_type
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, NULL, ?)
    `);
    const updateSlotStmt = db.prepare(`
      UPDATE world_slots
      SET status = 'occupied', occupied_place_id = ?, occupied_by_persona_id = ?
      WHERE slot_id = ? AND status = 'available'
    `);
    for (const p of newPlaces) {
      insertPlaceStmt.run(
        p.placeId,
        p.name,
        p.kind,
        p.description,
        JSON.stringify(p.connections),
        p.regionId,
        p.slotId,
        p.scope,
        p.sourceType,
      );
      if (p.slotId) {
        updateSlotStmt.run(p.placeId, actorId, p.slotId);
      }
    }

    const updateConnStmt = db.prepare(
      "UPDATE world_places SET connections_json = ? WHERE place_id = ?",
    );
    const placesNeedingConnUpdate = new Set<string>();
    for (const [a, b] of updatedConnections) {
      placesNeedingConnUpdate.add(a);
      placesNeedingConnUpdate.add(b);
    }
    for (const pid of placesNeedingConnUpdate) {
      const conns = connectionMutations.get(pid);
      if (conns) updateConnStmt.run(JSON.stringify(conns), pid);
    }

    for (const c of newContainers) {
      store.upsertContainer(c);
    }

    for (const { spec, definitionRef, effectKey, originEventId } of pendingBooks) {
      store.upsertItemDefinition({
        typeId: definitionRef,
        displayName: spec.name,
        category: spec.category,
        unit: "copy",
        stackPolicy: "singleton",
        allowedUses: spec.allowedUses,
        defaultMeta: { description: spec.description, shared: true },
      });
      db.prepare(
        `INSERT INTO world_items (
           item_id, world_id, definition_ref, owner_persona_id, quantity,
           lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
         ) VALUES (?, 'default_world', ?, NULL, 1, 'active', ?, NULL, 1, '', ?, ?, ?)`,
      ).run(
        spec.itemId,
        definitionRef,
        originEventId,
        JSON.stringify({ description: spec.description }),
        now,
        now,
      );
      db.prepare(
        `INSERT INTO item_placements (
           world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
         ) VALUES ('default_world', ?, 'place_surface', NULL, 'bookshop', ?, ?, 1, ?)`,
      ).run(spec.itemId, spec.containerId, spec.containerId, now);
      db.prepare(
        `INSERT INTO item_ledger (
           ledger_id, effect_key, world_id, item_id, actor_id, primitive,
           from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
         ) VALUES (?, ?, 'default_world', ?, ?, 'install', 'developer', ?, 1, 'abundance_batch1_install', ?, 0, 1, ?)`,
      ).run(
        `ledger:${originEventId}`,
        effectKey,
        spec.itemId,
        actorId,
        spec.containerId,
        originEventId,
        now,
      );
    }

    const upsertOfferingStmt = db.prepare(`
      INSERT INTO world_source_offerings (
        source_id, world_id, place_id, display_name, item_name, category, unit,
        servings, daily_quota, opens_hour, closes_hour, allowed_uses_json, description, enabled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        place_id = excluded.place_id,
        display_name = excluded.display_name,
        item_name = excluded.item_name,
        category = excluded.category,
        unit = excluded.unit,
        servings = excluded.servings,
        daily_quota = excluded.daily_quota,
        opens_hour = excluded.opens_hour,
        closes_hour = excluded.closes_hour,
        allowed_uses_json = excluded.allowed_uses_json,
        description = excluded.description,
        enabled = excluded.enabled
    `);
    for (const off of newOfferings) {
      upsertOfferingStmt.run(
        off.sourceId,
        off.worldId,
        off.placeId,
        off.displayName,
        off.itemName,
        off.category,
        off.unit,
        off.servings,
        off.dailyQuota,
        off.opensHour,
        off.closesHour,
        JSON.stringify(off.allowedUses),
        off.description,
        off.enabled ? 1 : 0,
      );
    }
  }

  return {
    cafePlaceId,
    newPlaceIds: newPlaces.map((p) => p.placeId),
    updatedConnections,
    newContainerIds: newContainers.map((c) => c.containerId),
    newBookIds: pendingBooks.map((b) => b.spec.itemId),
    newOfferingIds: newOfferings.map((o) => o.sourceId),
  };
}

interface ProvisionItemSpec {
  itemId: string;
  containerId: string;
  definitionRef: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  stackPolicy: "singleton" | "stackable";
  allowedUses: string[];
  stateText: string;
  meta: Record<string, unknown>;
}

function buildPersonaProvisionSpecs(
  personaId: string,
  fridgeId: string,
  bookshelfId: string,
): ProvisionItemSpec[] {
  const owner = encodeURIComponent(personaId);
  const personalBookName = personaId === "atori" ? "晨光短篇集" : "海风漂流日记";
  const personalBookDesc =
    personaId === "atori"
      ? "收录着温柔日常与微光瞬间的个人短篇集。"
      : "记录着潮汐、海风与旅途见闻的随身日记本。";
  return [
    {
      itemId: `item:prov:${owner}:fresh-milk`,
      containerId: fridgeId,
      definitionRef: "def:prov:fresh-milk",
      name: "鲜牛奶",
      category: "drink",
      unit: "盒",
      quantity: 2,
      stackPolicy: "singleton",
      allowedUses: ["observe", "take", "place", "use:drink"],
      stateText: "剩余 2 份",
      meta: {
        sourceId: "src:market:milk",
        initialServings: 2,
        unit: "盒",
        description: "巴氏杀菌鲜牛奶，可以直接饮用或用来温热牛奶。",
      },
    },
    {
      itemId: `item:prov:${owner}:oolong-tea`,
      containerId: fridgeId,
      definitionRef: "def:prov:oolong-tea",
      name: "乌龙茶叶",
      category: "drink",
      unit: "罐",
      quantity: 2,
      stackPolicy: "singleton",
      allowedUses: ["observe", "take", "place", "use:drink"],
      stateText: "剩余 2 份",
      meta: {
        sourceId: "src:market:oolong-tea",
        initialServings: 2,
        unit: "罐",
        description: "清香炭焙乌龙茶叶，可以用来泡一壶热乌龙茶。",
      },
    },
    {
      itemId: `item:prov:${owner}:fresh-salmon`,
      containerId: fridgeId,
      definitionRef: "def:prov:fresh-salmon",
      name: "新鲜三文鱼",
      category: "ingredient",
      unit: "份",
      quantity: 2,
      stackPolicy: "singleton",
      allowedUses: ["observe", "take", "place"],
      stateText: "剩余 2 份",
      meta: {
        sourceId: "src:market:salmon",
        initialServings: 2,
        unit: "份",
        description: "新鲜冰鲜三文鱼，适合在厨房煎成香煎三文鱼。",
      },
    },
    {
      itemId: `item:prov:${owner}:whole-wheat-toast`,
      containerId: fridgeId,
      definitionRef: "def:prov:whole-wheat-toast",
      name: "全麦吐司",
      category: "food",
      unit: "片",
      quantity: 3,
      stackPolicy: "singleton",
      allowedUses: ["observe", "take", "place", "use:eat"],
      stateText: "剩余 3 份",
      meta: {
        initialServings: 3,
        unit: "片",
        description: "麦香松软的全麦切片吐司，可以随时垫肚子。",
      },
    },
    {
      itemId: `item:prov:${owner}:honey-cake`,
      containerId: fridgeId,
      definitionRef: "def:prov:honey-cake",
      name: "蜂蜜小蛋糕",
      category: "food",
      unit: "块",
      quantity: 2,
      stackPolicy: "singleton",
      allowedUses: ["observe", "take", "place", "use:eat"],
      stateText: "剩余 2 份",
      meta: {
        initialServings: 2,
        unit: "块",
        description: "松软香甜的蜂蜜小蛋糕，适合配茶或当下午茶点心。",
      },
    },
    {
      itemId: `item:prov:${owner}:personal-book`,
      containerId: bookshelfId,
      definitionRef: personaId === "atori" ? "def:prov:personal-book:atori" : "def:prov:personal-book:resident",
      name: personalBookName,
      category: "book",
      unit: "册",
      quantity: 1,
      stackPolicy: "singleton",
      allowedUses: ["observe", "take", "place", "use:read"],
      stateText: "",
      meta: {
        description: personalBookDesc,
      },
    },
  ];
}

export function provisionFormalLivingWorldInTx(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  input: ProvisionFormalLivingWorldInput,
): ProvisionFormalLivingWorldResult {
  const dryRun = input.dryRun !== false;
  const now = input.nowMs ?? Date.now();
  if (!Array.isArray(input.personas)) {
    throw new Error("INVALID_PERSONAS");
  }
  const seenPersonas = new Set<string>();
  for (const p of input.personas) {
    if (!p || !validText(p.personaId) || seenPersonas.has(p.personaId)) {
      throw new Error("INVALID_PERSONA");
    }
    seenPersonas.add(p.personaId);
  }
  if (!dryRun) {
    for (const key of ["s5_item_writes", "s5_reality_projection"] as const) {
      if (store.isKillSwitchDisabled(key)) throw new Error(`KILL_SWITCH_ACTIVE:${key}`);
    }
  }

  const homePlaceRow = db
    .prepare("SELECT owner_persona_id FROM world_places WHERE place_id = 'home-living-room'")
    .get() as { owner_persona_id?: string | null } | undefined;
  const existingFridgeRow = db
    .prepare("SELECT owner_persona_id FROM world_containers WHERE container_id = 'container:kitchen:fridge'")
    .get() as { owner_persona_id?: string | null } | undefined;
  const resolvedHomeOwner =
    (homePlaceRow?.owner_persona_id ? String(homePlaceRow.owner_persona_id) : null) ??
    (existingFridgeRow?.owner_persona_id ? String(existingFridgeRow.owner_persona_id) : null) ??
    (input.personas.some((p) => p.personaId === "atori") ? "atori" : null);

  const publicActorId = resolvedHomeOwner ?? input.personas[0]?.personaId ?? "system";
  const publicRes = stageAndInstallPublicAbundanceInTx(db, store, {
    actorId: publicActorId,
    dryRun,
    now,
    ensureHomeSquareEdge: true,
  });

  let anyPersonaChanged = false;
  const personaResults: ProvisionPersonaResult[] = [];

  for (const personaInput of input.personas) {
    const personaId = personaInput.personaId;
    const owner = encodeURIComponent(personaId);
    const isHomeOwner = resolvedHomeOwner === personaId;
    const newContainerIds: string[] = [];
    const newItemIds: string[] = [];
    const provisionedItemIds: string[] = [];

    let residencePlaceId: string;
    let kitchenPlaceId: string;
    let fridgeId: string;
    let bookshelfId: string;
    let containerSpecs: AbundanceContainerSpec[];
    let wearableSpecs: AbundanceWearableSpec[];
    let residenceExistsInDb = true;

    if (isHomeOwner) {
      residencePlaceId = "home-living-room";
      kitchenPlaceId = "kitchen";
      fridgeId = "container:kitchen:fridge";
      bookshelfId = "container:study:bookshelf";
      if (!dryRun) {
        const updateHomeOwner = db.prepare(
          `UPDATE world_places SET owner_persona_id = ?
           WHERE place_id IN ('home-living-room', 'study-desk', 'kitchen', 'balcony')
             AND owner_persona_id IS NULL`,
        );
        const ownerRes = updateHomeOwner.run(personaId);
        if (Number(ownerRes.changes) > 0) anyPersonaChanged = true;
        store.ensurePresence(personaId, { nowMs: now });
      }
      const hhRes = installPlaceItems(db, store, household(db, { personaId, dryRun }, "study-desk"));
      newContainerIds.push(...hhRes.newContainerIds);
      newItemIds.push(...hhRes.newItemIds);
      if (hhRes.newContainerIds.length > 0 || hhRes.newItemIds.length > 0) {
        anyPersonaChanged = true;
      }

      containerSpecs = [
        ...ABUNDANCE_BATCH1_CONTAINERS.filter((c) => c.containerId !== "container:bookshop:new-releases"),
        ...ABUNDANCE_BATCH2_CONTAINERS.filter((c) => c.containerId !== "container:living:entry-rack"),
      ];
      wearableSpecs = [...ABUNDANCE_BATCH2_WEARABLES];
    } else {
      const existingRes = db
        .prepare(
          `SELECT place_id FROM world_places
           WHERE scope = 'residence' AND owner_persona_id = ? AND is_private = 0
             AND place_id LIKE 'residence-%'
           LIMIT 1`,
        )
        .get(personaId) as { place_id?: string } | undefined;

      if (!dryRun) {
        const residence = store.assignTownResidence({
          personaId,
          displayName: personaInput.displayName,
          nowMs: now,
        });
        residencePlaceId = residence.placeId;
        if (!existingRes) anyPersonaChanged = true;

        // Ensure bidirectional connections between residence and lighthouse-square & bookshop
        for (const hubId of ["lighthouse-square", "bookshop"]) {
          const hub = store.getPlace(hubId);
          const curRes = store.getPlace(residencePlaceId);
          if (hub && !hub.isPrivate && curRes && !curRes.isPrivate) {
            if (!curRes.connections.includes(hubId)) {
              const nextResConns = [...curRes.connections, hubId];
              db.prepare("UPDATE world_places SET connections_json = ? WHERE place_id = ?").run(
                JSON.stringify(nextResConns),
                residencePlaceId,
              );
              anyPersonaChanged = true;
            }
            if (!hub.connections.includes(residencePlaceId)) {
              const nextHubConns = [...hub.connections, residencePlaceId];
              db.prepare("UPDATE world_places SET connections_json = ? WHERE place_id = ?").run(
                JSON.stringify(nextHubConns),
                hubId,
              );
              anyPersonaChanged = true;
            }
          }
        }

        // Migrate presence from default home-living-room into own residence if no committed events yet
        const presRow = db
          .prepare("SELECT current_location_id FROM actor_presence WHERE persona_id = ?")
          .get(personaId) as { current_location_id?: string } | undefined;
        const evtRow = db
          .prepare("SELECT COUNT(*) AS cnt FROM committed_events WHERE persona_id = ?")
          .get(personaId) as { cnt?: number } | undefined;
        if (
          presRow &&
          String(presRow.current_location_id) === "home-living-room" &&
          Number(evtRow?.cnt ?? 0) === 0
        ) {
          db.prepare("UPDATE actor_presence SET current_location_id = ?, updated_at = ? WHERE persona_id = ?").run(
            residencePlaceId,
            now,
            personaId,
          );
          anyPersonaChanged = true;
        }
      } else {
        residenceExistsInDb = Boolean(existingRes?.place_id);
        residencePlaceId = existingRes?.place_id
          ? String(existingRes.place_id)
          : predictResidenceSlugPlaceId(db, personaId);
        if (!residenceExistsInDb) anyPersonaChanged = true;
      }

      kitchenPlaceId = residencePlaceId;
      if (residenceExistsInDb || !dryRun) {
        const hhRes = installPlaceItems(db, store, household(db, { personaId, dryRun }, residencePlaceId));
        newContainerIds.push(...hhRes.newContainerIds);
        newItemIds.push(...hhRes.newItemIds);
        if (hhRes.newContainerIds.length > 0 || hhRes.newItemIds.length > 0) {
          anyPersonaChanged = true;
        }
      } else {
        const hhPreview = household(db, { personaId, dryRun: true }, residencePlaceId);
        newContainerIds.push(...(hhPreview.slots ?? []).map((s) => s.containerId));
        newItemIds.push(...(hhPreview.items ?? []).map((i) => i.itemId));
        anyPersonaChanged = true;
      }

      fridgeId = `container:res:${owner}:fridge`;
      bookshelfId = `container:res:${owner}:bookshelf`;
      const wardrobeId = `container:res:${owner}:wardrobe`;
      const vaseId = `container:res:${owner}:vase`;
      const entryRackId = `container:res:${owner}:entry-rack`;

      containerSpecs = [
        {
          containerId: fridgeId,
          placeId: residencePlaceId,
          label: "冰箱",
          containerKind: "container_object",
          accessPolicy: "owner_only",
          capacity: 10,
          acceptedTypes: ["ingredient", "food", "drink"],
        },
        {
          containerId: bookshelfId,
          placeId: residencePlaceId,
          label: "书架",
          containerKind: "container_object",
          accessPolicy: "owner_only",
          capacity: 8,
          acceptedTypes: ["book"],
        },
        {
          containerId: wardrobeId,
          placeId: residencePlaceId,
          label: "衣柜",
          containerKind: "container_object",
          accessPolicy: "owner_only",
          capacity: 8,
          acceptedTypes: ["wearable", "umbrella"],
        },
        {
          containerId: vaseId,
          placeId: residencePlaceId,
          label: "花瓶",
          containerKind: "container_object",
          accessPolicy: "owner_only",
          capacity: 3,
          acceptedTypes: ["flower"],
        },
        {
          containerId: entryRackId,
          placeId: residencePlaceId,
          label: "玄关架",
          containerKind: "place_surface",
          accessPolicy: "owner_only",
          capacity: 6,
          acceptedTypes: ["wearable", "umbrella", "tool", "book", "food"],
        },
      ];
      wearableSpecs = [
        {
          itemId: `item:res:${owner}:cardigan`,
          containerId: wardrobeId,
          name: "针织开衫",
          category: "wearable",
          allowedUses: ["observe", "take", "place", "wear", "takeoff"],
          meta: { warmth: "warm" },
          stateText: "",
          description: "柔软保暖的针织开衫，挂在衣柜里微凉天可以穿上。",
        },
        {
          itemId: `item:res:${owner}:umbrella`,
          containerId: entryRackId,
          name: "晴雨折叠伞",
          category: "umbrella",
          allowedUses: ["observe", "take", "place", "use:open_umbrella", "use:close_umbrella"],
          meta: { rainproof: true, umbrellaOpen: false },
          stateText: "已收起",
          description: "轻巧好带的晴雨折叠伞，放在玄关架上出门随时可用。",
        },
      ];
    }

    // Stage/install the 5 persona containers
    const existingContainerMap = new Map(
      (residenceExistsInDb || !dryRun ? store.listAuthorizedContainers(personaId) : []).map((c) => [
        c.containerId,
        c,
      ]),
    );
    const pendingPersonaContainers: WorldContainerRecord[] = [];
    for (const cSpec of containerSpecs) {
      if (db.prepare("SELECT 1 FROM world_items WHERE item_id = ?").get(cSpec.containerId)) {
        throw new Error("SLOT_CONFLICT");
      }
      const existing = existingContainerMap.get(cSpec.containerId);
      if (existing) {
        if (
          existing.placeId !== cSpec.placeId ||
          existing.ownerPersonaId !== personaId ||
          existing.capacity !== cSpec.capacity ||
          existing.accessPolicy !== cSpec.accessPolicy ||
          existing.containerKind !== cSpec.containerKind
        ) {
          throw new Error("SLOT_CONFLICT");
        }
        continue;
      }
      if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(cSpec.containerId)) {
        throw new Error("SLOT_CONFLICT");
      }
      const rec: WorldContainerRecord = {
        containerId: cSpec.containerId,
        worldId: "default_world",
        placeId: cSpec.placeId,
        anchorObjectId: null,
        containerKind: cSpec.containerKind,
        label: cSpec.label,
        accessPolicy: cSpec.accessPolicy,
        ownerPersonaId: personaId,
        capacity: cSpec.capacity,
        acceptedTypes: [...cSpec.acceptedTypes],
        isOpen: true,
        parentContainerId: null,
        revision: 1,
      };
      pendingPersonaContainers.push(rec);
      existingContainerMap.set(rec.containerId, rec);
      newContainerIds.push(rec.containerId);
      anyPersonaChanged = true;
    }

    // Stage/install wearables
    const occCounts = new Map<string, number>();
    const pendingWearables: Array<{
      spec: AbundanceWearableSpec;
      container: WorldContainerRecord;
      definitionRef: string;
      effectKey: string;
      originEventId: string;
    }> = [];
    for (const wSpec of wearableSpecs) {
      if (db.prepare("SELECT 1 FROM world_containers WHERE container_id = ?").get(wSpec.itemId)) {
        throw new Error("ITEM_CONFLICT");
      }
      const container = existingContainerMap.get(wSpec.containerId);
      if (!container) throw new Error("FORBIDDEN_CONTAINER_ACCESS");
      const definitionRef = `def:${wSpec.itemId}`;
      const effectKey = `install:${wSpec.itemId}`;
      const originEventId = `evt:install:${createHash("sha256")
        .update(
          JSON.stringify([
            personaId,
            wSpec.itemId,
            wSpec.containerId,
            wSpec.name,
            wSpec.category,
            wSpec.allowedUses,
          ]),
        )
        .digest("hex")}`;
      const existingItem = db
        .prepare("SELECT definition_ref, owner_persona_id FROM world_items WHERE item_id = ?")
        .get(wSpec.itemId) as { definition_ref?: string; owner_persona_id?: string | null } | undefined;
      const existingLedger = db
        .prepare("SELECT event_id FROM item_ledger WHERE effect_key = ? AND item_id = ?")
        .get(effectKey, wSpec.itemId) as { event_id?: string } | undefined;
      if (existingItem || existingLedger) {
        if (
          !existingItem ||
          existingItem.definition_ref !== definitionRef ||
          existingItem.owner_persona_id !== personaId
        ) {
          throw new Error("ITEM_CONFLICT");
        }
        continue;
      }
      if (!container.isOpen) throw new Error("CONTAINER_CLOSED");
      if (!acceptsType(container, wSpec.category, definitionRef)) throw new Error("INVALID_CONTAINER_TYPE");
      const occ = occCounts.get(container.containerId) ?? occupancy(db, container.containerId);
      if (occ >= container.capacity) throw new Error("CONTAINER_FULL");
      occCounts.set(container.containerId, occ + 1);
      pendingWearables.push({ spec: wSpec, container, definitionRef, effectKey, originEventId });
      newItemIds.push(wSpec.itemId);
      anyPersonaChanged = true;
    }

    // Stage/install initial provisions (food, drinks, personal book)
    const provisionSpecs = buildPersonaProvisionSpecs(personaId, fridgeId, bookshelfId);
    const pendingProvisions: Array<{
      spec: ProvisionItemSpec;
      container: WorldContainerRecord;
      effectKey: string;
      originEventId: string;
    }> = [];
    for (const pSpec of provisionSpecs) {
      const effectKey = `provision:${pSpec.itemId}`;
      const existingLedger = db
        .prepare("SELECT 1 FROM item_ledger WHERE effect_key = ? AND item_id = ?")
        .get(effectKey, pSpec.itemId);
      const existingItem = db
        .prepare("SELECT 1 FROM world_items WHERE item_id = ?")
        .get(pSpec.itemId);
      if (existingLedger || existingItem) {
        continue; // Never duplicate or resurrect consumed initial provisions
      }
      const container = existingContainerMap.get(pSpec.containerId);
      if (!container) throw new Error("FORBIDDEN_CONTAINER_ACCESS");
      if (!container.isOpen) throw new Error("CONTAINER_CLOSED");
      if (!acceptsType(container, pSpec.category, pSpec.definitionRef)) throw new Error("INVALID_CONTAINER_TYPE");
      const occ = occCounts.get(container.containerId) ?? occupancy(db, container.containerId);
      if (occ >= container.capacity) throw new Error("CONTAINER_FULL");
      occCounts.set(container.containerId, occ + 1);
      const originEventId = `evt:provision:${createHash("sha256")
        .update(JSON.stringify([personaId, pSpec.itemId, pSpec.containerId, pSpec.name]))
        .digest("hex")}`;
      pendingProvisions.push({ spec: pSpec, container, effectKey, originEventId });
      provisionedItemIds.push(pSpec.itemId);
      anyPersonaChanged = true;
    }

    if (!dryRun) {
      for (const c of pendingPersonaContainers) {
        store.upsertContainer(c);
      }
      for (const { spec, container, definitionRef, effectKey, originEventId } of pendingWearables) {
        store.upsertItemDefinition({
          typeId: definitionRef,
          displayName: spec.name,
          category: spec.category,
          unit: "piece",
          stackPolicy: "singleton",
          allowedUses: spec.allowedUses,
          defaultMeta: { ...spec.meta, description: spec.description },
        });
        db.prepare(
          `INSERT INTO world_items (
             item_id, world_id, definition_ref, owner_persona_id, quantity,
             lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
           ) VALUES (?, 'default_world', ?, ?, 1, 'active', ?, NULL, 1, ?, ?, ?, ?)`,
        ).run(
          spec.itemId,
          definitionRef,
          personaId,
          originEventId,
          spec.stateText,
          JSON.stringify({ ...spec.meta, description: spec.description }),
          now,
          now,
        );
        db.prepare(
          `INSERT INTO item_placements (
             world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
           ) VALUES ('default_world', ?, ?, NULL, ?, ?, ?, 1, ?)`,
        ).run(spec.itemId, container.containerKind, container.placeId, container.containerId, container.containerId, now);
        db.prepare(
          `INSERT INTO item_ledger (
             ledger_id, effect_key, world_id, item_id, actor_id, primitive,
             from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
           ) VALUES (?, ?, 'default_world', ?, ?, 'install', 'developer', ?, 1, 'formal_living_install', ?, 0, 1, ?)`,
        ).run(
          `ledger:${originEventId}`,
          effectKey,
          spec.itemId,
          personaId,
          container.containerId,
          originEventId,
          now,
        );
        db.prepare(
          "UPDATE world_containers SET revision = revision + 1 WHERE world_id = 'default_world' AND container_id = ?",
        ).run(container.containerId);
        db.prepare(
          "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'",
        ).run(container.containerId);
      }
      if (isHomeOwner && store.getMeta("abundance_batch2_installed") !== "1") {
        store.setMeta("abundance_batch2_installed", "1");
      }
      for (const { spec, container, effectKey, originEventId } of pendingProvisions) {
        db.prepare(
          `INSERT OR IGNORE INTO item_definitions (
             type_id, revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json
           ) VALUES (?, 1, ?, ?, ?, ?, ?, ?)`,
        ).run(
          spec.definitionRef,
          spec.name,
          spec.category,
          spec.unit,
          spec.stackPolicy,
          JSON.stringify(spec.allowedUses),
          JSON.stringify(spec.meta),
        );
        db.prepare(
          `INSERT INTO world_items (
             item_id, world_id, definition_ref, owner_persona_id, quantity,
             lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
           ) VALUES (?, 'default_world', ?, ?, ?, 'active', ?, NULL, 1, ?, ?, ?, ?)`,
        ).run(
          spec.itemId,
          spec.definitionRef,
          personaId,
          spec.quantity,
          originEventId,
          spec.stateText,
          JSON.stringify(spec.meta),
          now,
          now,
        );
        db.prepare(
          `INSERT INTO item_placements (
             world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
           ) VALUES ('default_world', ?, ?, NULL, ?, ?, ?, 1, ?)`,
        ).run(
          spec.itemId,
          container.containerKind,
          container.placeId,
          container.containerId,
          container.containerId,
          now,
        );
        db.prepare(
          `INSERT INTO item_ledger (
             ledger_id, effect_key, world_id, item_id, actor_id, primitive,
             from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
           ) VALUES (?, ?, 'default_world', ?, ?, 'install', 'developer', ?, ?, 'formal_living_provision', ?, 0, 1, ?)`,
        ).run(
          `ledger:${originEventId}`,
          effectKey,
          spec.itemId,
          personaId,
          container.containerId,
          spec.quantity,
          originEventId,
          now,
        );
        db.prepare(
          "UPDATE world_containers SET revision = revision + 1 WHERE world_id = 'default_world' AND container_id = ?",
        ).run(container.containerId);
        db.prepare(
          "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'",
        ).run(container.containerId);
      }
    }

    personaResults.push({
      personaId,
      residencePlaceId,
      kitchenPlaceId,
      newContainerIds,
      newItemIds,
      provisionedItemIds,
    });
  }

  const publicChanged =
    publicRes.newPlaceIds.length > 0 ||
    publicRes.updatedConnections.length > 0 ||
    publicRes.newContainerIds.length > 0 ||
    publicRes.newBookIds.length > 0 ||
    publicRes.newOfferingIds.length > 0;
  const changed = publicChanged || anyPersonaChanged;

  return {
    dryRun,
    applied: !dryRun && changed,
    status: dryRun ? "preview" : changed ? "installed" : "unchanged",
    publicWorld: {
      cafePlaceId: publicRes.cafePlaceId,
      newPlaceIds: publicRes.newPlaceIds,
      updatedConnections: publicRes.updatedConnections,
      newBookIds: publicRes.newBookIds,
      newOfferingIds: publicRes.newOfferingIds,
    },
    personas: personaResults,
  };
}
