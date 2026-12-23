// Deterministic objective geographic regions & sight catalog for 14-M3.
// Keeps world topology & sight visibility grounded in physical connectivity.

export const WORLD_REGIONS = Object.freeze({
  coastal: Object.freeze({
    id: 'coastal',
    name: '沿海带',
    description: '临海海岸与海景坡面，可直面或开窗望见海面与灯塔。',
    allowedNeighbors: Object.freeze(['coastal', 'town', 'hillside']),
    availableSights: Object.freeze(['sea', 'lighthouse']),
  }),
  town: Object.freeze({
    id: 'town',
    name: '镇内街区',
    description: '小镇内部街道与建筑群，不直面海岸，可观街景与远方灯塔。',
    allowedNeighbors: Object.freeze(['coastal', 'town', 'hillside']),
    availableSights: Object.freeze(['town_view', 'lighthouse']),
  }),
  hillside: Object.freeze({
    id: 'hillside',
    name: '山坡高地',
    description: '背山面镇的坡地与林间高处，可远眺镇景、灯塔与海平线。',
    allowedNeighbors: Object.freeze(['coastal', 'town', 'hillside']),
    availableSights: Object.freeze(['lighthouse', 'town_view', 'sea']),
  }),
});

export const WORLD_SIGHT_CATALOG = Object.freeze({
  sea: Object.freeze({
    id: 'sea',
    name: '海面',
    allowedRegions: Object.freeze(['coastal', 'hillside']),
    focusable: true,
  }),
  lighthouse: Object.freeze({
    id: 'lighthouse',
    name: '灯塔远景',
    allowedRegions: Object.freeze(['coastal', 'town', 'hillside']),
    focusable: true,
  }),
  town_view: Object.freeze({
    id: 'town_view',
    name: '小镇街景',
    allowedRegions: Object.freeze(['town', 'hillside']),
    focusable: true,
  }),
});

const DEFAULT_SEASIDE_REGIONS = Object.freeze({
  terrace: 'coastal',
  beach: 'coastal',
  square: 'coastal',
  kitchen: 'coastal',
  study: 'coastal',
  bedroom: 'town',
});

const DEFAULT_SIGHT_ANCHORS = Object.freeze({
  sea: 'terrace',
  lighthouse: 'square',
  town_view: 'square',
});

export function regionInfo(regionId) {
  return typeof regionId === 'string' && Object.hasOwn(WORLD_REGIONS, regionId)
    ? WORLD_REGIONS[regionId]
    : null;
}

export function sightInfo(sightId) {
  return typeof sightId === 'string' && Object.hasOwn(WORLD_SIGHT_CATALOG, sightId)
    ? WORLD_SIGHT_CATALOG[sightId]
    : null;
}

export function sightCatalogList() {
  return Object.values(WORLD_SIGHT_CATALOG);
}

export function canPlaceUseRegion(targetRegionId, neighborRegionIds = []) {
  const region = regionInfo(targetRegionId);
  if (!region || !Array.isArray(neighborRegionIds)) return false;
  if (!neighborRegionIds.every(r => regionInfo(r) && region.allowedNeighbors.includes(r))) {
    return false;
  }
  if (targetRegionId === 'coastal') {
    return neighborRegionIds.some(r => r === 'coastal');
  }
  return true;
}

export function canObserveSightInRegion(sightId, placeRegionId) {
  const sight = sightInfo(sightId);
  const region = regionInfo(placeRegionId);
  if (!sight || !region) return false;
  return sight.allowedRegions.includes(placeRegionId);
}

export function defaultRegionForPlace(placeId) {
  return typeof placeId === 'string' && Object.hasOwn(DEFAULT_SEASIDE_REGIONS, placeId)
    ? DEFAULT_SEASIDE_REGIONS[placeId]
    : null;
}

export function defaultAnchorPlaceForSight(sightId) {
  return typeof sightId === 'string' && Object.hasOwn(DEFAULT_SIGHT_ANCHORS, sightId)
    ? DEFAULT_SIGHT_ANCHORS[sightId]
    : null;
}

export function isCoastalRegionHint(text) {
  return typeof text === 'string' && /海|滨|湾|礁|港|潮|beach|coast|sea/i.test(text);
}

export function isHillsideRegionHint(text) {
  return typeof text === 'string' && /山|坡|高地|岭|hill|ridge|slope/i.test(text);
}

// A custom pack defines both ends of an edge. No geographic inference by
// display name, and no inherited anchors from the legacy map.
const registries = new WeakMap();
export function createRegionRegistry(pack) {
  if (!pack || pack.id === 'preset.seaside') return legacyRegions;
  if (registries.has(pack)) return registries.get(pack);
  const byId = rows => Object.freeze(Object.fromEntries(rows.map(row => [row.id, row])));
  const regions = byId(pack.regions), sights = byId(pack.sights);
  const lookup = map => id => typeof id === 'string' && Object.hasOwn(map,id) ? map[id] : null;
  const region = lookup(regions), sight = lookup(sights);
  const registry = Object.freeze({
    regions, regionInfo: region, sightInfo: sight, sightCatalogList: () => Object.values(sights),
    defaultRegionForPlace: id => pack.places.find(p => p.id === id)?.regionId ?? null,
    defaultAnchorPlaceForSight: id => pack.places.find(p => p.sightIds?.includes(id))?.id ?? null,
    canPlaceUseRegion(id, neighbors = []) {
      return !!region(id) && Array.isArray(neighbors) && neighbors.every(n =>
        region(id).allowedNeighbors.includes(n) && region(n)?.allowedNeighbors.includes(id));
    },
    canObserveSightInRegion(id, placeRegion) {
      return !!(sight(id)?.allowedRegions.includes(placeRegion) && region(placeRegion)?.availableSights.includes(id));
    },
  });
  registries.set(pack, registry);
  return registry;
}
const legacyRegions = Object.freeze({ regions: WORLD_REGIONS, regionInfo, sightInfo, sightCatalogList,
  defaultRegionForPlace, defaultAnchorPlaceForSight, canPlaceUseRegion, canObserveSightInRegion });
