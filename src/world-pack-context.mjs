// A database handle belongs to exactly one world. Never switch a process-wide
// registry: separate stores may be active concurrently in the same process.
const bindings = new WeakMap();
export function bindWorldPack(db, pack) {
  if (bindings.has(db) || !Object.isFrozen(pack)) throw Error('WORLD_PACK_BINDING');
  bindings.set(db, pack);
}
export function worldPackOf(db) { return bindings.get(db) ?? null; }
export function customPack(db) {
  const pack = worldPackOf(db);
  return pack?.id === 'preset.seaside' ? null : pack;
}

// Only the I11 writer publishes a validated snapshot, after COMMIT. Never use
// this overlay to seed, export, migrate or identify the creation manifest.
const overlays = new WeakMap();
export function publishModCatalog(db, snapshot) { overlays.set(db, snapshot); }
export function catalogPack(db) { return overlays.get(db)?.pack ?? customPack(db); }
export function modRevision(db) { return overlays.get(db)?.revision ?? 0; }
export function inactiveDefinition(db, id) { return overlays.get(db)?.inactive.get(id); }
