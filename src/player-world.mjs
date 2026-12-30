// Isolated I07 only. The resident host owns binding (including box ownership),
// presence, travel time, position fencing and receipts in the same store.tx.
import { entityById, floorCount, handCount, isProtectedEntity } from './object-rules.mjs';
import { getDef } from './item-catalog.mjs';
import { worldLimit, worldText } from './world.mjs';

const check = ok => { if (!ok) throw Error('BLOCKED'); };
const placeRef = ({ id, name }) => ({ id, name });
const accessible = `m.isolatedZone IS NULL AND
  ((p.id=$home AND m.isPrivate=1) OR (p.id<>$home AND m.isPrivate=0))`;

function location(db, ctx) {
  check(db.isTransaction && ctx && [ctx.actorId, ctx.homeId, ctx.boxId].every(worldText));
  const actor = db.prepare(`SELECT p.id,p.name,a.revision FROM world_actors a
    JOIN world_places p ON p.id=a.place JOIN world_place_meta m ON m.placeId=p.id
    WHERE a.id=$actor AND NOT EXISTS(SELECT 1 FROM people WHERE personaId=a.id)
    AND ${accessible}`).get({ $actor: ctx.actorId, $home: ctx.homeId });
  check(actor && Number.isSafeInteger(actor.revision + 1));
  return actor;
}

function exits(db, origin, homeId) {
  return db.prepare(`SELECT p.id,p.name FROM world_edges e JOIN world_places p ON p.id=e.dst
    JOIN world_place_meta m ON m.placeId=p.id WHERE e.src=$origin AND ${accessible} ORDER BY p.id`)
    .all({ $origin: origin, $home: homeId }).map(placeRef);
}

// Shared by simple transfers, coast facilities and disposal checks.
export const playerFree = `e.rule=1 AND e.users='[]'
  AND NOT EXISTS(SELECT 1 FROM entity_fixtures WHERE entityId=e.id)
  AND NOT EXISTS(SELECT 1 FROM entity_readables WHERE entityId=e.id)
  AND NOT EXISTS(SELECT 1 FROM entity_consumables WHERE entityId=e.id)
  AND NOT EXISTS(SELECT 1 FROM world_plant_states WHERE itemId=e.id)
  AND NOT EXISTS(SELECT 1 FROM entity_deposits WHERE entityId=e.id)
  AND NOT EXISTS(SELECT 1 FROM entity_occupancy WHERE entityId=e.id)
  AND NOT EXISTS(SELECT 1 FROM entity_transient_occupancy WHERE entityId=e.id
    AND untilMs>(SELECT host_ms FROM ema_store WHERE singleton=1))
  AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE itemId=e.id AND status='active')`;

function storage(db, { actorId, homeId, boxId }) {
  const row = db.prepare(`SELECT e.defId FROM world_entities e JOIN entity_containers c ON c.entityId=e.id
    WHERE e.id=? AND e.placeId=? AND e.owner=? AND c.opened=1 AND c.capacity>0
    AND c.acceptTags IS NULL AND e.state='{}' AND ${playerFree}`).get(boxId, homeId, actorId);
  if (!row || isProtectedEntity(db, boxId) || getDef(row.defId, db)?.category !== 'storage') return null;
  return entityById(db, boxId); // occupied counts every child, including those not projected
}

// Only these exact lab units may be owned. Other items retain the old
// unowned, stateless semantics; a name or a general item tag grants nothing.
export const shellState = '{"coast":"shell"}', chimeState = '{"coast":"chime"}';
export const flowerState = '{"coast":"flower"}';
export function playerUnits(db, actorId, origin = null, boxId = null) {
  let harvest;
  return db.prepare(`SELECT e.id,e.defId,e.name,e.revision,e.placeId,e.holderId,e.owner,e.state
    FROM world_entities e WHERE (e.placeId=? OR e.holderId=? OR e.parentId=?) AND e.fixed=0
    AND NOT EXISTS(SELECT 1 FROM entity_containers WHERE entityId=e.id)
    AND NOT EXISTS(SELECT 1 FROM world_entities WHERE parentId=e.id)
    AND ${playerFree} ORDER BY e.id`).all(origin, actorId, boxId).filter(e => {
    const def = getDef(e.defId, db);
    if (!def || !['item', 'solid'].includes(def.category) || def.fixed || def.traits.length || isProtectedEntity(db, e.id)) return false;
    if (e.state === '{}') return e.owner === null;
    if (e.state === chimeState) return e.defId === 'item.custom' && e.owner === actorId;
    if (e.state === flowerState) {
      // A custom item in a legacy lab cannot become a flower by its state
      // alone. Only harvests of this resident's plot produced these units.
      if (e.defId !== 'item.custom' || e.owner !== actorId) return false;
      if (!harvest && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='player_receipts'").get()) return false;
      harvest ??= db.prepare(`SELECT 1 FROM entity_origins o JOIN player_receipts r ON r.eventId=o.sourceEvent
        WHERE o.entityId=? AND o.at=r.tick AND r.kind='coast.harvest' AND json_extract(r.result,'$.status')='committed'
          AND json_extract(r.evidence,'$.actorId')=? AND json_extract(r.evidence,'$.origin')='garden'`);
      return !!harvest.get(e.id, actorId);
    }
    return e.state === shellState && (e.defId === 'loot.pink_shell' || (e.id === 'shell2' && e.defId === 'item.custom')) &&
      (e.owner === actorId || (e.owner === null && e.placeId !== null));
  });
}

function contents(db, origin, actorId, boxId) {
  const floor = [], bag = [], box = [];
  for (const { id, name, revision, placeId, holderId } of playerUnits(db, actorId, origin, boxId)) {
    const list = placeId !== null ? floor : holderId !== null ? bag : box;
    list.push({ id, name, revision });
  }
  return { floor, bag, box };
}

export function playerPlace(db, ctx) {
  const here = location(db, ctx);
  const atHome = here.id === ctx.homeId;
  const container = atHome ? storage(db, ctx) : null;
  return { place: placeRef(here), exits: exits(db, here.id, ctx.homeId), atHome,
    boxVersion: container?.revision ?? null, ...contents(db, here.id, ctx.actorId, container?.id ?? null) };
}

export function playerEffect(db, ctx, action) {
  const here = location(db, ctx);
  const { actorId, homeId } = ctx;
  const { kind, id, revision, boxVersion } = action ?? {};
  if (kind === 'move') {
    check(exits(db, here.id, homeId).some(p => p.id === id));
    check(db.prepare(`UPDATE world_actors SET place=?,revision=revision+1
      WHERE id=? AND place=? AND revision=?`).run(id, actorId, here.id, here.revision).changes === 1);
    return { kind, revision: here.revision + 1 };
  }

  check(['take', 'drop', 'store', 'retrieve'].includes(kind) && Number.isSafeInteger(revision) && revision < Number.MAX_SAFE_INTEGER);
  const usesBox = kind === 'store' || kind === 'retrieve';
  const container = usesBox && here.id === homeId ? storage(db, ctx) : null;
  if (usesBox) check(container && container.revision === boxVersion && Number.isSafeInteger(boxVersion + 1));
  if (kind === 'store') check(container.occupied < container.capacity);
  const { floor, bag, box } = contents(db, here.id, actorId, container?.id ?? null);
  const source = kind === 'take' ? floor : kind === 'retrieve' ? box : bag;
  check(source.some(e => e.id === id && e.revision === revision));
  const toHand = kind === 'take' || kind === 'retrieve';
  if (toHand) check(handCount(db, actorId) < worldLimit);
  if (kind === 'drop') check(floorCount(db, here.id) < worldLimit);

  check(db.prepare(`UPDATE world_entities SET placeId=?,holderId=?,parentId=?,revision=revision+1,
    owner=CASE WHEN state=? AND owner IS NULL THEN ? ELSE owner END
    WHERE id=? AND revision=? AND placeId IS ? AND holderId IS ? AND parentId IS ?`).run(
    kind === 'drop' ? here.id : null, toHand ? actorId : null, kind === 'store' ? container.id : null,
    shellState, actorId, id, revision, kind === 'take' ? here.id : null, toHand ? null : actorId, kind === 'retrieve' ? container.id : null
  ).changes === 1);
  if (container) check(db.prepare(`UPDATE world_entities SET revision=revision+1
    WHERE id=? AND revision=? AND owner=? AND placeId=?`).run(container.id, boxVersion, actorId, homeId).changes === 1);
  return { kind, revision: revision + 1, ...(container && { boxVersion: boxVersion + 1 }) };
}
