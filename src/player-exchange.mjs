// R20-07/08 · I07 only. The resident adapter or the native role call owns
// authentication, replay, the outer transaction and its own visible receipt.
import { randomUUID } from 'node:crypto';
import { handCount } from './object-rules.mjs';
import { disposeChimes, freeRack, installChime } from './player-coast.mjs';
import { chimeState, playerFree } from './player-world.mjs';
import { residentSQL, residentSurvey } from './residents.mjs';
import { digest } from './runtime.mjs';
import { beforeCommit } from './store.mjs';
import { worldLimit, worldText } from './world.mjs';

const check = ok => { if (!ok) throw Error('BLOCKED'); };
const seconds = 60;
const messages = {
  offer: '已当面提出赠送。对方接受前，风铃仍在你手中。',
  accept: '已收下贝壳风铃，原件已交到你手中。',
  decline: '已拒绝这次赠送，风铃仍在对方手中。',
  withdraw: '已撤回赠送，风铃仍在你手中。',
};

export function coastExchange(store, nearby) {
  const { db, now, projectId } = store;
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  check(db.isTransaction && projectId === 'ema-resident-lab' && typeof nearby === 'function' &&
    one("SELECT 1 FROM world_entities WHERE id='coast-rack' AND placeId='square' AND fixed=1"));
  // One immutable outcome per actual choice. The last event for an instance
  // is its offer version. No expiry job, inventory reservation or auto-reply.
  db.exec(`CREATE TABLE IF NOT EXISTS coast_exchange(
    eventId TEXT PRIMARY KEY,receiptId TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK(kind IN ('offer','accept','decline','withdraw','install')),
    actorId TEXT NOT NULL REFERENCES world_actors,peerId TEXT REFERENCES world_actors,
    itemId TEXT NOT NULL REFERENCES world_entities,itemRevision INTEGER NOT NULL,
    previous TEXT UNIQUE REFERENCES coast_exchange(eventId),place TEXT NOT NULL REFERENCES world_places,
    scope TEXT NOT NULL,tick INTEGER NOT NULL,untilMs INTEGER NOT NULL,
    CHECK((kind='install')=(peerId IS NULL)),CHECK(actorId<>peerId)) STRICT;
    CREATE INDEX IF NOT EXISTS coast_exchange_item ON coast_exchange(itemId);`);
  const refs = new Map();
  const clock = () => one('SELECT tick FROM world_clock').tick;
  const latest = db.prepare('SELECT * FROM coast_exchange WHERE itemId=? ORDER BY rowid DESC LIMIT 1');
  const survey = residentSurvey(db);
  const contactScope = (player,role) => digest(survey
    ? [player,role,survey.position(role.place,role.id)] : [player,role]);
  const installScope = (role,rack,step) => digest(step ? [role,rack,step] : [role,rack]);

  function scene(actorId, time, tick) {
    if (one(`SELECT 1 FROM environment_advance UNION ALL SELECT 1 FROM environment_effects
      WHERE (state='scheduled' AND startAt<=?) OR (state='active' AND endAt<=?) LIMIT 1`, tick, tick)) return { roles: [] };
    const player = one(`SELECT b.actorId,b.generation,b.lease,b.expires,a.place,a.revision FROM player_binding b
      JOIN world_actors a ON a.id=b.actorId WHERE b.lease IS NOT NULL AND b.expires>?
      AND NOT EXISTS(SELECT 1 FROM player_travel WHERE actorId=a.id)`, time);
    const human = actorId === player?.actorId;
    const roles = db.prepare(`SELECT a.id,a.place,a.revision,p.permissionVersion,p.runtimeGeneration,
      d.displayName name,s.occluded,l.revision lightRevision FROM world_actors a
      JOIN people p ON p.personaId=a.id AND p.enabled=1 JOIN social_actors d ON d.personaId=a.id
      JOIN social_actor_state s ON s.personaId=a.id AND s.asleep=0 AND s.isolatedZone IS NULL
      JOIN mat_lights l ON l.place=a.place AND l.lit=1
      JOIN world_place_meta m ON m.placeId=a.place AND m.isPrivate=0 AND m.isolatedZone IS NULL
      WHERE ${human ? 'a.place=?' : 'a.id=?'} AND ${residentSQL(db, 'a.id')}
      AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE personaId=a.id AND status='active' AND action='sleep')
      ORDER BY a.id LIMIT ?`).all(human ? player.place : actorId, worldLimit);
    return { player, roles, human };
  }

  function inContact(player, role) {
    if (!player || player.place !== role.place || role.occluded) return false;
    const local = nearby(role.id);
    return !!local && ['actorId','place','revision','lease','generation'].every(k => local[k] === player[k]);
  }

  function options(actorId, time, tick) {
    const { player, roles, human } = scene(actorId, time, tick);
    if (!roles.length) return [];
    const own = disposeChimes(db, actorId), result = [], peers = new Map();
    for (const role of roles) {
      if (!human && role.place === 'square' && own.length) {
        const rack = freeRack(db, tick);
        const step = rack && survey?.rackPlan(role);
        if (rack && (!survey || step)) for (const unit of own) result.push({
          kind: 'install', unit, rack, step, scope: installScope(role,rack,step), place: 'square',
          previous: latest.get(unit.id)?.eventId ?? null, label: `贡献并安装${unit.name}（转为公共陈设）` });
      }
      if (!inContact(player, role)) continue;
      const peerId = human ? role.id : player.actorId;
      peers.set(peerId, { peerId, name: human ? role.name : '居民玩家', scope: contactScope(player,role), place: role.place });
    }
    // Both directions compute the same scope. Departure and return, permission
    // changes, a new presence or moving the object invalidate it permanently.
    function pending(last, unit, peer) {
      return peer && last?.kind === 'offer' && last.scope === peer.scope && last.itemRevision === unit.revision &&
        tick < last.tick + seconds && time < last.untilMs;
    }
    for (const unit of own) {
      const last = latest.get(unit.id), previous = last?.eventId ?? null;
      const recipient = peers.get(last?.peerId);
      if (pending(last, unit, recipient)) {
        result.push({ ...recipient, unit, previous, kind: 'withdraw', label: `撤回给${recipient.name}的${unit.name}` });
      } else {
        for (const peer of peers.values()) result.push({ ...peer, unit, previous, kind: 'offer',
          label: `提议赠送${unit.name}给${peer.name}` });
      }
    }
    for (const peer of peers.values()) {
      for (const unit of disposeChimes(db, peer.peerId)) {
        const last = latest.get(unit.id);
        if (!pending(last, unit, peer) || last.actorId !== peer.peerId || last.peerId !== actorId) continue;
        const response = { ...peer, unit, previous: last.eventId };
        if (handCount(db, actorId) < worldLimit) result.push({ ...response, kind: 'accept', label: `接受${peer.name}的${unit.name}` });
        result.push({ ...response, kind: 'decline', label: `拒绝${peer.name}的${unit.name}` });
      }
    }
    // The role bridge accepts at most 16 entries. Keep every distinct kind
    // available when many identical units are waiting, without retargeting a ref.
    if (!human && result.length > 16) {
      const first = new Map();
      for (const c of result) if (!first.has(c.kind)) first.set(c.kind, c);
      return [...new Set([...first.values(), ...result])].slice(0, 16);
    }
    return result;
  }

  function choices(actorId, includePeer = false) {
    check(db.isTransaction && worldText(actorId));
    const time = now(), tick = clock();
    return options(actorId, time, tick).map(choice => {
      const ref = randomUUID();
      refs.set(ref, { actorId, choice: digest(choice), until: time + seconds * 1000, untilTick: tick + seconds });
      while (refs.size > 2048) refs.delete(refs.keys().next().value);
      // A player can target only a visible resident. Never pass a player id
      // or any other private choice data into the model's native tool menu.
      const peer=includePeer && ['sage','star','tide'].includes(choice.peerId);
      return { label: choice.label, ref, ...(peer && { look:choice.peerId, kind:choice.kind }) };
    });
  }

  // At COMMIT recheck the participants and deadlines. A live native choice
  // also needs the original call and the resulting item, not the old menu.
  const running = id => one(`SELECT turnId,leaseId,revision,expiresAt FROM turns
    WHERE personaId=? AND state='running'`, id);
  function execute(actorId, ref, { eventId, receiptId, tick, fence, checkRole } = {}) {
    const grant = refs.get(ref);
    check(db.isTransaction && grant && grant.actorId === actorId && [actorId, eventId, receiptId].every(worldText) && tick === clock());
    const time = now();
    check(grant.until > time && grant.untilTick > tick);
    const choice = options(actorId, time, tick).find(c => digest(c) === grant.choice);
    check(choice);
    const { kind, unit, previous, peerId = null, place, scope } = choice;
    const human = !!one('SELECT 1 FROM player_binding WHERE actorId=?', actorId);
    check(fence === undefined || (human && typeof fence === 'function'));
    const roleId = human ? peerId : actorId;
    const turn = !human && running(roleId);
    check(checkRole === undefined || (turn && typeof checkRole === 'function' && checkRole() === true));
    const proposal = kind !== 'offer' && kind !== 'install' && latest.get(unit.id);
    function itemIntact() {
      if (kind === 'install') return !!one(`SELECT 1 FROM world_entities e
        JOIN world_entities rack ON rack.id=e.parentId AND rack.id='coast-rack'
        JOIN entity_containers slot ON slot.entityId=rack.id AND slot.opened=1 AND slot.capacity=2
        WHERE e.id=? AND e.revision=? AND e.state=? AND e.owner IS NULL AND e.holderId IS NULL
        AND rack.placeId='square' AND rack.fixed=1 AND rack.revision=? AND ${playerFree}`, unit.id, unit.revision + 1,
        JSON.stringify({ installation: receiptId }), choice.rack + 1);
      const holder = kind === 'decline' ? peerId : actorId;
      const revision = unit.revision + Number(kind === 'accept');
      return handCount(db, holder) <= worldLimit &&
        disposeChimes(db, holder).some(e => e.id === unit.id && e.revision === revision);
    }
    function finalCheck() {
      if (clock() !== tick || latest.get(unit.id)?.eventId !== eventId) return false;
      const { player, roles } = scene(roleId, now(), tick);
      const role = roles[0];
      if (!role) return false;
      if (kind === 'install') {
        if (installScope(role,choice.rack,choice.step) !== scope ||
            (survey && !survey.arrived(actorId,choice.step,receiptId))) return false;
      } else if (contactScope(player,role) !== scope || !inContact(player, role)) return false;
      if (turn && digest(running(roleId) ?? null) !== digest(turn)) return false;
      if (checkRole && (!itemIntact() || checkRole() !== true)) return false;
      const at = now();
      return at < grant.until && tick < grant.untilTick && (!turn || at < turn.expiresAt) &&
        (kind === 'install' || at < player.expires) &&
        (!proposal || (at < proposal.untilMs && tick < proposal.tick + seconds));
    }
    // A rejected native command may still commit its rejection receipt. Roll
    // back this whole effect even when the adapter catches BLOCKED inside tx.
    db.exec('SAVEPOINT coast_choice');
    try {
      let message = messages[kind];
      if (kind === 'install') {
        message = installChime(db, actorId, unit, choice.rack, { tick, receiptId });
      } else if (kind === 'accept') {
        check(db.prepare(`UPDATE world_entities SET holderId=?,owner=?,revision=revision+1
          WHERE id=? AND revision=? AND owner=? AND holderId=? AND state=? AND users='[]'`)
          .run(actorId, actorId, unit.id, unit.revision, peerId, peerId, chimeState).changes === 1);
      }
      check(db.prepare(`INSERT INTO coast_exchange(eventId,receiptId,kind,actorId,peerId,itemId,itemRevision,previous,place,scope,tick,untilMs)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(eventId, receiptId, kind, actorId, peerId, unit.id, unit.revision,
        previous, place, scope, tick, time + seconds * 1000).changes === 1);
      if (kind === 'install' && survey) survey.recordStep(actorId,choice.step,receiptId);
      if (fence) fence(finalCheck); // compose with the sole resident guard
      else beforeCommit(db, finalCheck);
      db.exec('RELEASE coast_choice');
      return message;
    } catch {
      db.exec('ROLLBACK TO coast_choice; RELEASE coast_choice');
      throw Error('BLOCKED');
    }
  }
  function notice(row){
    check(db.isTransaction);
    const time=now(),tick=clock();
    const entry=one(`SELECT x.* FROM coast_exchange x JOIN world_calls w ON w.receipt_id=x.receiptId
      JOIN facts f ON f.eventId=x.eventId AND f.receiptId=x.receiptId AND f.kind='handoff.changed'
      WHERE x.peerId=? AND x.place=? AND x.untilMs>? AND x.tick>? AND json_extract(w.origin,'$.name')='handoff'
      AND json_extract(w.origin,'$.personaId')=x.actorId AND json_extract(w.response,'$.outcome')='committed'
      ORDER BY x.rowid DESC LIMIT 1`,row.actorId,row.place,time,tick-seconds);
    if(!entry || latest.get(entry.itemId)?.eventId!==entry.eventId)return;
    const {player,roles}=scene(entry.actorId,time,tick),role=roles[0];
    if(!role || !inContact(player,role) || contactScope(player,role)!==entry.scope)return;
    return role.name+{offer:'向你提议赠送贝壳风铃。',accept:'已收下贝壳风铃。',
      decline:'谢绝了贝壳风铃。',withdraw:'撤回了赠礼提议。'}[entry.kind];
  }
  return Object.freeze({ choices, execute, notice });
}
