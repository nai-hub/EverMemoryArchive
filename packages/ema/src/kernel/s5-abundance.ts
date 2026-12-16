import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";
import { occupancy } from "./s5-household.js";
import type {
  ContainerKind,
  EmaBetaWorldKernelStore,
  WorldContainerRecord,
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
