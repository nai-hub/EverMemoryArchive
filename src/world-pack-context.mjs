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
