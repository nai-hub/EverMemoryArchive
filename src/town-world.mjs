import { digest } from './runtime.mjs';
import { publicFloorObjects } from './object-rules.mjs';
import { worldManagement } from './world-management.mjs';
const places = new Set(['place','house','facility']);

export function townWorld({ db, worldInstanceId }) {
  const { join, build, displayName, tick, member } = worldManagement({db, worldInstanceId});
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_public_sound(
      eventId TEXT PRIMARY KEY REFERENCES social_speeches,permissionVersion INTEGER NOT NULL) STRICT;
    CREATE TRIGGER IF NOT EXISTS town_freeze_sound AFTER INSERT ON social_speeches
      WHEN NEW.targetId IS NULL AND NEW.isolatedZone IS NULL AND NEW.soundproofed=0
      BEGIN
        INSERT INTO town_public_sound SELECT NEW.eventId,p.permissionVersion FROM people p
          JOIN social_actor_state a USING(personaId) JOIN world_place_meta m ON m.placeId=NEW.placeId
          WHERE p.personaId=NEW.speakerId AND p.enabled=1 AND a.occluded=0 AND m.isPrivate=0
          AND m.isolatedZone IS NULL AND m.acoustic='open';
      END;
  `);

  // Only unbound physical travel receipts for the selected persona. No reminder,
  // destination label, private session, goal text or runtime payload is projected.
  function plans(personaId) {
    return all(`SELECT a.startAt AS at,a.state AS status,w.wakeId,s.proof FROM appointments a
      JOIN calendars c USING(planId) JOIN people p ON p.personaId=c.personaId
      JOIN turns t ON t.turnId=a.turnId AND t.personaId=p.personaId
      JOIN wake_scope w ON w.wakeId=t.wakeId JOIN scope_proof s ON s.wakeId=w.wakeId
      JOIN town_public_places src ON src.id=json_extract(a.goal,'$.from')
      JOIN town_public_places dst ON dst.id=json_extract(a.goal,'$.to')
      JOIN plan_authority g ON g.receiptId=a.receiptId
      JOIN facts f ON f.streamId=a.itemId AND f.streamSeq=a.revision AND f.turnId=t.turnId
      JOIN fact_scope fs ON fs.eventId=f.eventId
      WHERE p.personaId=? AND p.permissionVersion=a.permissionVersion AND p.runtimeGeneration=a.runtimeGeneration
      AND w.sessionId IS NULL AND w.bindingVersion IS NULL AND w.reminderId IS NULL
      AND fs.sessionId='' AND fs.bindingVersion=0 AND f.schemaVersion=1 AND f.kind='plan.changed'
      AND json_extract(a.goal,'$.kind')='move' AND a.state IN ('scheduled','cancelled','blocked','expired','completed')
      AND ((a.state IN ('scheduled','cancelled') AND f.receiptId=a.receiptId) OR EXISTS(
        SELECT 1 FROM plan_receipts r JOIN plan_outcomes o USING(itemId,revision,sourceReceipt)
        WHERE r.receiptId=f.receiptId AND r.itemId=a.itemId AND r.revision=a.revision-1
        AND r.sourceReceipt=a.receiptId AND r.eventId=f.eventId AND r.status=a.state AND o.state=a.state
        AND (a.state<>'completed' OR EXISTS(SELECT 1 FROM world_effects e
          WHERE e.receipt_id=o.actionReceipt AND e.evidence_id=o.evidenceId))))
      ORDER BY a.state='scheduled' DESC,a.startAt DESC,a.itemId LIMIT 32`, personaId)
      .filter(({ wakeId, proof }) => proof === digest({ wakeId, sessionId: null, bindingVersion: null, reminderId: null }))
      .map(({ at, status }) => ({ at, text: '移动计划', status }));
  }

  function events() {
    const builds = all(`SELECT b.at,b.kind,b.name,b.portions,p.name AS site FROM town_builds b
      JOIN town_public_places p ON p.id=b.placeId
      WHERE b.kind NOT IN ('place','house','facility') OR EXISTS(SELECT 1 FROM town_public_places WHERE id=b.objectId)
      ORDER BY b.rowid DESC LIMIT 32`).map(({ at, kind, name, portions, site }) => ({ at,
        text: places.has(kind) ? `小镇建设 · ${site} 新增通往 ${name} 的道路`
          : `小镇布置 · ${site} 放入 ${name}${portions ? `（${portions} 份）` : ''}` }));
    const environment = all(`SELECT f.occurredAt AS at,p.name,f.kind FROM environment_effects e
      JOIN town_public_places p ON p.id=e.scopePlaceId
      JOIN facts f ON f.eventId IN (e.appliedEventId,e.expiredEventId)
      WHERE e.kind='blackout' AND e.state IN ('active','ended') AND f.schemaVersion=1
      AND f.kind IN ('environment.applied','environment.expired') ORDER BY f.seq DESC LIMIT 32`)
      .map(({ at, name, kind }) => ({ at, text: `${name} · ${kind === 'environment.applied' ? '停电' : '停电结束'}` }));
    // An anonymous activity marker, never a transcript or a listener list.
    // Require public acoustics at commit and now, and an actual second witness.
    const scene=all(`SELECT sp.occurredAt at,p.name FROM town_public_sound ev JOIN social_speeches sp USING(eventId)
      JOIN town_public_places p ON p.id=sp.placeId JOIN world_place_meta m ON m.placeId=p.id
      JOIN people u ON u.personaId=sp.speakerId AND u.permissionVersion=ev.permissionVersion AND u.enabled=1
      JOIN social_actor_state a ON a.personaId=u.personaId AND a.occluded=0 AND a.isolatedZone IS NULL
      JOIN facts f ON f.eventId=sp.eventId AND f.receiptId=sp.receiptId AND f.kind='social.spoken' AND f.schemaVersion=1
      JOIN turns t ON t.turnId=f.turnId JOIN wake_scope w ON w.wakeId=t.wakeId AND w.sessionId IS NULL AND w.reminderId IS NULL
      WHERE m.acoustic='open' AND EXISTS(SELECT 1 FROM social_hearing h JOIN people l ON l.personaId=h.listenerId
        WHERE h.eventId=sp.eventId AND h.listenerId!=sp.speakerId AND h.listenerPlace=p.id AND h.muffled=0
        AND l.enabled=1 AND l.permissionVersion=h.permissionVersion)
      ORDER BY f.seq DESC LIMIT 32`).map(({at,name})=>({at,text:`现场交流 · ${name} 有人说话`}));
    return [...builds, ...environment, ...scene].sort((a, b) => b.at - a.at).slice(0, 32);
  }

  function view(personaId,allPlans=false) {
    const at = tick();
    member(personaId);
    if (!get('SELECT 1 FROM world_actors WHERE id=?', personaId)) throw Error('FORBIDDEN');
    const map = new Map();
    for (const p of all(`SELECT p.id,p.name,p.lit,b.kind,b.region,b.texture FROM town_public_places p
      LEFT JOIN town_builds b ON b.objectId=p.id AND b.kind IN ('place','house','facility') ORDER BY p.id`)) {
      map.set(p.id, { id: p.id, name: p.name, neighbors: [], kind: p.kind ?? 'place',
        ...(p.region && { region: p.region }), texture: !!p.texture, light: !!p.lit });
    }
    for (const { src, dst } of all(`SELECT src,dst FROM world_edges
      JOIN town_public_places a ON a.id=src JOIN town_public_places b ON b.id=dst ORDER BY src,dst`)) {
      map.get(src).neighbors.push(dst);
    }
    const floor = all(`SELECT i.id,i.name,i.place AS placeId,m.kind,m.portions,b.texture FROM world_items i
      JOIN town_public_places p ON p.id=i.place AND p.lit=1 LEFT JOIN mat_items m ON m.itemId=i.id
      LEFT JOIN town_builds b ON b.objectId=i.id WHERE i.holder IS NULL
      AND (m.itemId IS NULL OR m.liveItemId=i.id) ORDER BY i.place,i.id`)
      .map(({ id, name, placeId, kind, portions, texture }) => ({ id, name, placeId, kind: kind ?? 'item',
        ...(portions > 0 && { portions }), texture: !!texture }));
    floor.push(...publicFloorObjects(db));
    const actors = all(`SELECT a.id,a.place AS placeId,m.action FROM world_actors a
      JOIN town_public_places p ON p.id=a.place JOIN people u ON u.personaId=a.id AND u.enabled=1
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
      LEFT JOIN mat_activities m ON m.personaId=a.id AND m.status='active' AND m.place=a.place
        AND m.actorRevision=a.revision AND m.permissionVersion=u.permissionVersion
        AND m.runtimeGeneration=u.runtimeGeneration AND m.action IN ('read','rest','sleep')
      ORDER BY a.id`).map(({ id, placeId, action }) => ({ id, placeId, ...(action && { activity: action }) }));
    return { tick: at, places: [...map.values()], items: floor, actors, events: events(),
      plans: allPlans ? actors.flatMap(({id})=>plans(id).map(r=>({...r,personaId:id}))) : actors.some(a => a.id === personaId) ? plans(personaId) : [] };
  }
  return { join, build, displayName, view };
}
