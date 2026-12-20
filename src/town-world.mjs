import { digest } from './runtime.mjs';
import { activityCarries } from './material.mjs';
import { publicFloorObjects, publicFacilities, publicPlantStates } from './object-rules.mjs';
import { worldManagement } from './world-management.mjs';
const places = new Set(['place','house','facility']);

const facilityTemplates = Object.freeze([
  Object.freeze({ id: 'seat', name: '座位设施', defaultCapacity: 1, maxCapacity: 16 }),
  Object.freeze({ id: 'planter', name: '植物盆栽', defaultCapacity: 1, maxCapacity: 16 }),
  Object.freeze({ id: 'vessel', name: '盛水容器', defaultCapacity: 1, maxCapacity: 16 }),
  Object.freeze({ id: 'storage', name: '收纳柜', defaultCapacity: 4, maxCapacity: 16 }),
  Object.freeze({ id: 'panel', name: '透明窗/隔板', defaultCapacity: 0, maxCapacity: 0 }),
  Object.freeze({ id: 'bed', name: '床铺', defaultCapacity: 1, maxCapacity: 2 }),
  Object.freeze({ id: 'lamp', name: '灯具', defaultCapacity: 1, maxCapacity: 1 }),
  Object.freeze({ id: 'desk', name: '书桌/工作台', defaultCapacity: 1, maxCapacity: 4 }),
  Object.freeze({ id: 'cookware', name: '厨具/茶具', defaultCapacity: 1, maxCapacity: 1 }),
  Object.freeze({ id: 'shelf', name: '公共书架', defaultCapacity: 8, maxCapacity: 16 }),
  Object.freeze({ id: 'noteboard', name: '公告留言板', defaultCapacity: 16, maxCapacity: 16 }),
]);

export function townWorld({ db, worldInstanceId, bodyRule }) {
  const { join, build, restock, displayName, tick, member } = worldManagement({db, worldInstanceId, bodyRule});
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

  function plans(personaId, allPlans = false, visibleActors = null) {
    const items = all(`SELECT a.startAt AS at,a.state AS status,dst.name AS dstName,w.wakeId,s.proof FROM appointments a
      JOIN calendars c USING(planId) JOIN people p ON p.personaId=c.personaId
      JOIN turns t ON t.turnId=a.turnId AND t.personaId=p.personaId
      JOIN wake_scope w ON w.wakeId=t.wakeId JOIN scope_proof s ON s.wakeId=w.wakeId
      JOIN town_public_places src ON src.id=json_extract(a.goal,'$.from')
      JOIN town_public_places dst ON dst.id=json_extract(a.goal,'$.to')
      JOIN plan_authority g ON g.receiptId=a.receiptId
      JOIN facts f ON f.streamId=a.itemId AND f.streamSeq=a.revision AND f.turnId=t.turnId
      JOIN fact_scope fs ON fs.eventId=f.eventId
      WHERE p.personaId=? AND (a.state<>'scheduled' OR (p.permissionVersion=a.permissionVersion AND p.runtimeGeneration=a.runtimeGeneration))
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
      .map(({ at, status, dstName }) => ({ at, text: allPlans && dstName ? `前往 ${dstName}` : '移动计划', status }));
    if (allPlans) {
      if (get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='persona_cognitions'")) {
        for (const w of all(`SELECT c.updatedAt AS at,c.value,c.targetHint
          FROM persona_cognitions c JOIN people p ON p.personaId=c.personaId AND p.enabled=1
          WHERE c.personaId=? AND c.kind='wish' AND c.status='active' AND c.visibility='public'
          ORDER BY c.salience DESC,c.updatedAt DESC,c.cognitionId LIMIT 16`, personaId)) {
          items.push({ at: w.at, text: w.targetHint ? `${w.value}（${w.targetHint}）` : w.value, status: 'wish' });
        }
      }
      const actorView = visibleActors?.find(a => a.id === personaId);
      if (actorView?.activity) {
        const label = actorView.activityLabel ?? (
          actorView.activity === 'read' ? '正在阅读' :
          actorView.activity === 'rest' ? '正在休息' :
          actorView.activity === 'sleep' ? '睡眠中' :
          actorView.activity === 'preparing' ? '准备入睡' :
          actorView.activity
        );
        items.push({
          at: actorView.startedAt ?? tick(),
          text: actorView.using ? `${label}（${actorView.using}）` : label,
          status: 'active',
        });
      }
    }
    return items;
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

  function currentJoint(id, placeId, jointId, at = tick()) {
    return !!get(`SELECT 1 FROM joint_participants j JOIN joint_activities h USING(activityId)
      JOIN world_invitations i ON i.invitationId=h.invitationId AND i.revision=h.invitationRevision
      JOIN joint_consents c ON c.invitationId=i.invitationId AND c.revision=i.revision AND c.personaId=j.personaId
      JOIN facts f ON f.streamId=? AND f.streamSeq=h.revision AND f.receiptId=j.joinReceiptId
        AND f.turnId=h.turnId AND f.rootEventId=h.rootEventId AND f.occurredAt=j.joinedAt
      JOIN fact_scope fs ON fs.eventId=f.eventId AND fs.sessionId='' AND fs.bindingVersion=0
      JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.purpose='memory'
        AND o.recipientRef=j.personaId AND o.permissionVersion=j.permissionVersion AND o.state IN ('pending','confirmed')
      WHERE j.activityId=? AND j.personaId=? AND j.joinedAt=h.createdAt AND j.state='active' AND j.leftAt IS NULL
        AND c.permissionVersion=j.permissionVersion AND c.runtimeGeneration=j.runtimeGeneration
        AND j.invitationRevision=h.invitationRevision AND h.state='active' AND h.stage='finish'
        AND h.endedAt IS NULL AND h.placeId=? AND h.sessionId IS NULL AND h.bindingVersion IS NULL
        AND h.startAt<=j.joinedAt AND j.joinedAt<=? AND h.endAt>?
        AND i.state='accepted' AND i.acceptedByProposer=1 AND i.acceptedByRecipient=1
        AND i.placeId=h.placeId AND i.startAt=h.startAt AND i.endAt=h.endAt AND j.personaId IN (i.proposerId,i.recipientId)
        AND f.kind='activity.started' AND f.schemaVersion=1
        AND NOT EXISTS (SELECT 1 FROM world_invitations n WHERE n.invitationId=i.invitationId AND n.revision>i.revision)
        AND NOT EXISTS (SELECT 1 FROM joint_revocations r WHERE r.personaId=j.personaId
          AND r.permissionVersion=j.permissionVersion AND r.runtimeGeneration=j.runtimeGeneration)`,
      digest([worldInstanceId, 'joint', jointId]), jointId, id, placeId, at, at);
  }

  function publicFocusTarget(placeId, ft) {
    if (!ft) return null;
    if (ft.targetKind === 'sight') {
      const s = get('SELECT id,name,placeId FROM world_sights WHERE id=?', ft.targetId);
      if (!s) return null;
      if (ft.viaObjectId) {
        const o = get("SELECT 1 FROM world_objects WHERE id=? AND place=? AND rule=1 AND owner IS NULL AND users='[]' AND inside IS NULL AND (transparent=1 OR opened=1)",
          ft.viaObjectId, placeId);
        if (!o) return null;
      } else if (s.placeId !== placeId) return null;
      return { kind: 'sight', name: s.name };
    }
    if (ft.targetKind === 'facility') {
      const f = get('SELECT name FROM world_facilities WHERE id=? AND placeId=?', ft.targetId, placeId);
      return f ? { kind: 'facility', name: f.name } : null;
    }
    if (ft.targetKind === 'object') {
      const o = get("SELECT name FROM world_objects WHERE id=? AND place=? AND rule=1 AND owner IS NULL AND users='[]' AND inside IS NULL",
        ft.targetId, placeId);
      return o ? { kind: 'object', name: o.name } : null;
    }
    if (ft.targetKind === 'item') {
      const i = get('SELECT name FROM world_items WHERE id=? AND place=? AND holder IS NULL', ft.targetId, placeId);
      return i ? { kind: 'item', name: i.name } : null;
    }
    if (ft.targetKind === 'actor') {
      const peer = get(`SELECT d.displayName FROM world_actors a JOIN people p ON p.personaId=a.id AND p.enabled=1
        JOIN social_actors d ON d.personaId=a.id
        JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
        WHERE a.id=? AND a.place=?`, ft.targetId, placeId);
      return peer ? { kind: 'actor', name: peer.displayName } : null;
    }
    return null;
  }

  function publicActors(at) {
    // A carried revision must pass its own proof, even if its old outbox
    // was relabelled. Only a new real phase returns to the ordinary query.
    const carries = JSON.stringify(activityCarries(db, at));
    const hasFocusTargets = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_focus_targets'");
    const hasFacOcc = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='facility_occupancy'") &&
      !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_facilities'");
    const facOccMap = new Map();
    if (hasFacOcc) {
      for (const r of all(`SELECT o.personaId,f.id AS facilityId,f.name AS facilityName FROM facility_occupancy o
        JOIN world_facilities f ON f.id=o.facilityId JOIN world_actors a ON a.id=o.personaId AND a.place=f.placeId`)) {
        facOccMap.set(r.personaId, { facilityId: r.facilityId, facilityName: r.facilityName });
      }
    }
    return all(`SELECT a.id,a.place AS placeId,m.activityId,m.progress,m.total,m.stage,m.since,m.due,CASE
      WHEN m.action='read' AND m.stage='reading' AND m.lightRevision=l.revision AND EXISTS (
        SELECT 1 FROM world_items w JOIN mat_items b ON b.liveItemId=w.id
        LEFT JOIN mat_cursors c ON c.itemId=b.itemId AND c.personaId=a.id
        WHERE w.id=m.itemId AND w.revision=m.itemRevision AND (w.holder=a.id OR w.place=a.place)
          AND b.kind='book' AND b.rule=1 AND b.contentRevision=m.contentRevision AND b.total=m.total
          AND (c.contentRevision IS NULL OR c.contentRevision=m.contentRevision)
          AND coalesce(c.progress,0)=m.progress) THEN 'read'
      WHEN m.action='rest' AND m.stage='resting' THEN 'rest'
      WHEN m.action='sleep' AND m.stage='preparing' THEN 'preparing'
      WHEN m.action='sleep' AND m.stage='asleep' THEN 'sleep'
      WHEN m.action='focus' AND m.stage='focusing' AND m.lightRevision=l.revision THEN 'focus'
      END AS activity,
      (SELECT j.activityId FROM joint_participants j WHERE m.activityId IS NULL AND j.personaId=a.id
        AND j.state='active' AND j.leftAt IS NULL AND j.permissionVersion=u.permissionVersion
        AND j.runtimeGeneration=u.runtimeGeneration LIMIT 1) AS jointId
      FROM world_actors a JOIN town_public_places p ON p.id=a.place AND p.lit=1
      JOIN mat_lights l ON l.place=a.place JOIN people u ON u.personaId=a.id AND u.enabled=1
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
      LEFT JOIN mat_activities m ON m.personaId=a.id AND m.status='active' AND m.place=a.place
        AND m.actorRevision=a.revision AND m.permissionVersion=u.permissionVersion
        AND m.runtimeGeneration=u.runtimeGeneration AND m.rule IN (1,2) AND m.since<=? AND m.due>?
        AND coalesce((SELECT value FROM json_each(?) WHERE key=m.activityId),
          EXISTS (SELECT 1 FROM mat_grants g JOIN facts f ON f.turnId=g.turnId
          AND f.streamId=m.activityId AND f.streamSeq=m.revision AND f.occurredAt=m.since
          JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.purpose='memory'
            AND o.recipientRef=a.id AND o.permissionVersion=u.permissionVersion AND o.state IN ('pending','confirmed')
          WHERE g.activityId=m.activityId AND g.generation=m.generation
            AND (m.stage<>'asleep' OR f.kind='activity.progressed')
            AND f.schemaVersion=1 AND f.kind IN ('activity.started','activity.progressed')))
      ORDER BY a.id`, at, at, carries).map(({ id, placeId, activity, jointId, activityId, progress, total, stage, since, due }) => {
      const occ = facOccMap.get(id);
      const actor = { id, placeId, ...(occ && { using: occ.facilityName, usingFacilityId: occ.facilityId }) };
      if (jointId && currentJoint(id, placeId, jointId, at)) activity = 'joint_activity';
      if (activity === 'focus') {
        const factRow = get(`SELECT f.eventId FROM mat_activities m JOIN mat_grants g ON g.activityId=m.activityId AND g.generation=m.generation
          JOIN facts f ON f.turnId=g.turnId AND f.streamId=m.activityId AND f.streamSeq=m.revision AND f.occurredAt=m.since
          WHERE m.activityId=? AND f.schemaVersion=1 AND f.kind IN ('activity.started','activity.progressed') LIMIT 1`, activityId);
        const ft = hasFocusTargets ? get('SELECT * FROM mat_focus_targets WHERE activityId=?', activityId) : null;
        const pubTarget = publicFocusTarget(placeId, ft);
        actor.activity = 'focus';
        actor.activityLabel = pubTarget ? `观察${pubTarget.name}` : '持续观察';
        actor.factRef = factRow ? digest([worldInstanceId, 'fact', factRow.eventId]) : null;
        actor.progress = progress;
        actor.total = total;
        actor.stage = stage;
        actor.startedAt = since;
        actor.expectedEndAt = due;
        if (pubTarget) actor.target = pubTarget;
        return actor;
      }
      if (activity) actor.activity = activity;
      if (activity === 'joint_activity') actor.activityLabel = '共同活动';
      if (activity === 'preparing') actor.activityLabel = '准备入睡';
      if (activity === 'sleep') actor.activityLabel = '睡眠中';
      return actor;
    });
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
    const plantStates = publicPlantStates(db);
    const floor = all(`SELECT i.id,i.name,i.place AS placeId,m.kind,m.portions,b.texture FROM world_items i
      JOIN town_public_places p ON p.id=i.place AND p.lit=1 LEFT JOIN mat_items m ON m.itemId=i.id
      LEFT JOIN town_builds b ON b.objectId=i.id WHERE i.holder IS NULL
      AND (m.itemId IS NULL OR m.liveItemId=i.id) ORDER BY i.place,i.id`)
      .map(({ id, name, placeId, kind, portions, texture }) => {
        const ps = plantStates.get(id);
        return {
          id, name, placeId, kind: kind ?? 'item',
          ...(portions > 0 && { portions }),
          ...(ps && { template: 'planter', hydrated: ps.hydrated, waterUnits: ps.waterUnits, uses: ['water'] }),
          texture: !!texture,
        };
      });
    floor.push(...publicFloorObjects(db));
    const facilities = publicFacilities(db);
    for (const { affordances, ...rest } of facilities) {
      floor.push({ ...rest, uses: affordances });
    }
    const actors = publicActors(at);
    const hasFacts = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='facts'");
    const hasRev = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_revision'");
    const seq = hasFacts ? (get('SELECT coalesce(max(seq),0) n FROM facts')?.n ?? 0) : 0;
    const version = hasRev ? (get('SELECT version FROM town_revision')?.version ?? 0) : 0;
    const generatedAt = get('SELECT host_ms FROM ema_store WHERE singleton=1')?.host_ms ?? at;
    const watermark = { seq, version, tick: at, generatedAt, complete: true };
    const out = {
      tick: at, places: [...map.values()], items: floor, actors, events: events(),
      plans: allPlans ? actors.flatMap(({id})=>plans(id, true, actors).map(r=>({...r,personaId:id}))) : actors.some(a => a.id === personaId) ? plans(personaId, false) : [],
    };
    if (hasRev || facilities.length) {
      out.facilities = facilities;
      out.templates = facilityTemplates;
      out.watermark = watermark;
    } else {
      Object.defineProperties(out, {
        facilities: { value: facilities, enumerable: false },
        templates: { value: facilityTemplates, enumerable: false },
        watermark: { value: watermark, enumerable: false },
      });
    }
    return out;
  }
  return { join, build, restock, displayName, view, currentJoint };
}
