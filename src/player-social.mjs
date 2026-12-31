// R20-04 · isolated I07. Binding, presence, travel and receipt belong to player.mjs.
import { residentSQL } from './residents.mjs';
import { digest } from './runtime.mjs';
import { worldLimit, worldText } from './world.mjs';

const check = ok => { if (!ok) throw Error('BLOCKED'); };

// This is frozen evidence, not an inbox or an independent source. Only the host
// can complete I08 in the same transaction, after recording its command receipt.
export function setupHearing(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS player_hearing_pending(
    eventId TEXT NOT NULL, listenerId TEXT NOT NULL, runtimeGeneration INTEGER NOT NULL,
    listenerRevision INTEGER NOT NULL, PRIMARY KEY(eventId,listenerId),
    FOREIGN KEY(eventId,listenerId) REFERENCES social_hearing(eventId,listenerId)) STRICT`);
}

// Same local canHear and vision gates as social.mjs, without wakeBySpeech.
// Being hidden blocks targeting, not overhearing. No adjacent-room grants.
function audience(db, actorId, audible) {
  check(db.isTransaction && worldText(actorId));
  const rows = db.prepare(`SELECT a.id,a.revision,d.displayName name,s.occluded,
      p.permissionVersion,p.runtimeGeneration,m.placeId,m.acoustic,l.revision lightRevision
    FROM world_actors speaker JOIN world_place_meta m ON m.placeId=speaker.place
    JOIN mat_lights l ON l.place=m.placeId AND l.lit=1
    JOIN world_actors a ON a.place=speaker.place
    JOIN people p ON p.personaId=a.id AND p.enabled=1
    JOIN social_actors d ON d.personaId=a.id JOIN social_actor_state s ON s.personaId=a.id
    WHERE speaker.id=? AND NOT EXISTS(SELECT 1 FROM people WHERE personaId=speaker.id)
      AND NOT EXISTS(SELECT 1 FROM social_actors WHERE personaId=speaker.id)
      AND m.isPrivate=0 AND m.isolatedZone IS NULL AND m.acoustic IN ('open','muffled')
      AND s.soundproofed=0 AND s.isolatedZone IS NULL AND s.asleep=0
      AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE personaId=a.id AND status='active' AND action='sleep')
      AND ${residentSQL(db, 'a.id')} ORDER BY a.id LIMIT ?`).all(actorId, worldLimit + 1);
  check(rows.length <= worldLimit);
  return audible ? rows.filter(audible) : rows;
}

// The host retains this opaque revision; a fresh grant or rename invalidates
// the target even when the actor has not moved.
const targetable = row => !row.occluded && worldText(row.name);
export function playerListeners(db, actorId, audible) {
  return audience(db, actorId, audible).filter(targetable).map(row => ({ id: row.id, name: row.name, revision: digest(row) }));
}

export function playerSpeak(db, request, audible) {
  const { actorId, targetId, revision, text, eventId, receiptId, tick } = request ?? {};
  check([targetId, text, eventId, receiptId].every(worldText) && Number.isSafeInteger(tick) && tick >= 0);
  const listeners = audience(db, actorId, audible);
  const target = listeners.find(row => row.id === targetId && targetable(row));
  check(target && digest(target) === revision);
  db.exec('SAVEPOINT resident_speech');
  try {
    check(db.prepare(`INSERT INTO social_speeches(eventId,receiptId,placeId,speakerId,targetId,text,isolatedZone,soundproofed,occurredAt)
      VALUES(?,?,?,?,?,?,NULL,0,?)`).run(eventId, receiptId, target.placeId, actorId, targetId, text, tick).changes === 1);
    const freeze = db.prepare(`INSERT INTO social_hearing(eventId,listenerId,permissionVersion,listenerPlace,muffled) VALUES(?,?,?,?,?)`);
    const pending = db.prepare(`INSERT INTO player_hearing_pending(eventId,listenerId,runtimeGeneration,listenerRevision) VALUES(?,?,?,?)`);
    for (const row of listeners) {
      check(freeze.run(eventId, row.id, row.permissionVersion, row.placeId, +(row.acoustic === 'muffled')).changes === 1);
      check(pending.run(eventId, row.id, row.runtimeGeneration, row.revision).changes === 1);
    }
    db.exec('RELEASE resident_speech');
    return { heard: true };
  } catch {
    db.exec('ROLLBACK TO resident_speech; RELEASE resident_speech');
    throw Error('BLOCKED');
  }
}
