import { isResident, residentSQL } from './residents.mjs';
import { digest } from './runtime.mjs';
import { activityCarries, activityFactMatch } from './material.mjs';
import { publicFloorEntities, publicFacilities, checkEntityRemovable } from './object-rules.mjs';
import { fixtureTemplatesList, ingredientCatalogList } from './item-catalog.mjs';
import { worldManagement } from './world-management.mjs';
import { isEnvironmentEnabled, isPlaceSheltered, solarCycle, weatherAt, evaluatePlaceEnvironment, evaluateEntityWetness } from './environment-rules.mjs';
import { customPack } from './world-pack-context.mjs';
import { createRegionRegistry } from './world-regions.mjs';
const places = new Set(['place','house','facility']);

export function townWorld({ db, worldInstanceId, bodyRule }) {
  const pack = customPack(db);
  const {regions: WORLD_REGIONS, regionInfo, sightCatalogList} = createRegionRegistry(pack);
  const { join, landings, depart, arrive, relocate, build, connectPlaces, configurePlaceSight, reviseBook, bookPages, restock, bulletin, removeEntity, displayName, tick, member } = worldManagement({db, worldInstanceId, bodyRule});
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
    const hasConns = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_place_connections'");
    const connections = hasConns ? all(`SELECT c.at, a.name AS fromName, b.name AS toName
      FROM town_place_connections c
      JOIN town_public_places a ON a.id=c.fromPlaceId
      JOIN town_public_places b ON b.id=c.toPlaceId
      ORDER BY c.rowid DESC LIMIT 32`).map(({ at, fromName, toName }) => ({
        at, text: `小镇建设 · ${fromName} 与 ${toName} 连通新道路`,
      })) : [];
    const hasRemovals = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_entity_removals'");
    const removals = hasRemovals ? all(`SELECT r.at, r.name, p.name AS site
      FROM town_entity_removals r
      JOIN town_public_places p ON p.id=r.placeId
      ORDER BY r.rowid DESC LIMIT 32`).map(({ at, name, site }) => ({
        at, text: `小镇整理 · ${site} 移除 ${name}`,
      })) : [];
    return [...builds, ...connections, ...removals, ...environment, ...scene].sort((a, b) => b.at - a.at).slice(0, 32);
  }

  function currentJoint(id, placeId, jointId, at = tick()) {
    if (!isResident(db, id)) return false;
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
      const s = get('SELECT id,name,placeId,direct FROM world_sights WHERE id=?', ft.targetId);
      if (!s) return null;
      if (ft.viaObjectId) {
        const o = get("SELECT 1 FROM world_entities e JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id=? AND e.placeId=? AND e.rule=1 AND e.owner IS NULL AND e.users='[]' AND e.parentId IS NULL AND (ec.transparent=1 OR ec.opened=1)",
          ft.viaObjectId, placeId);
        if (!o) return null;
        if (!get('SELECT 1 FROM world_sight_vias WHERE sightId=? AND placeId=? AND objectId=?', s.id, placeId, ft.viaObjectId)) return null;
      } else if (!(s.placeId === placeId && s.direct === 1)) {
        const hasPlaceSights = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_place_sights'");
        if (!hasPlaceSights || !get('SELECT 1 FROM world_place_sights WHERE sightId=? AND placeId=?', s.id, placeId)) {
          return null;
        }
      }
      return { kind: 'sight', name: s.name };
    }
    if (ft.targetKind === 'facility') {
      const f = get('SELECT e.name FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=? AND e.placeId=?', ft.targetId, placeId);
      return f ? { kind: 'facility', name: f.name } : null;
    }
    if (ft.targetKind === 'object' || ft.targetKind === 'item') {
      const o = get("SELECT name FROM world_entities WHERE id=? AND placeId=? AND rule=1 AND owner IS NULL AND users='[]' AND holderId IS NULL AND parentId IS NULL",
        ft.targetId, placeId);
      return o ? { kind: ft.targetKind, name: o.name } : null;
    }
    if (ft.targetKind === 'actor') {
      const peer = get(`SELECT d.displayName FROM world_actors a JOIN people p ON p.personaId=a.id AND p.enabled=1
        JOIN social_actors d ON d.personaId=a.id
        JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
        WHERE a.id=? AND a.place=? AND ${residentSQL(db, 'a.id')}`, ft.targetId, placeId);
      return peer ? { kind: 'actor', name: peer.displayName } : null;
    }
    return null;
  }

  function publicActors(at, scene = false) {
    // A carried revision must pass its own proof, even if its old outbox
    // was relabelled. Only a new real phase returns to the ordinary query.
    const carries = JSON.stringify(activityCarries(db, at));
    const hasFocusTargets = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_focus_targets'");
    const hasFacOcc = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='entity_occupancy'") &&
      !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_entities'");
    const facOccMap = new Map();
    if (hasFacOcc) {
      for (const r of all(`SELECT o.personaId,o.activityId,o.since,e.id AS facilityId,e.name AS facilityName FROM entity_occupancy o
        JOIN world_entities e ON e.id=o.entityId JOIN world_actors a ON a.id=o.personaId AND a.place=e.placeId
        WHERE ${residentSQL(db, 'a.id')}`)) {
        facOccMap.set(r.personaId, r);
      }
    }
    return all(`SELECT a.id,a.place AS placeId,d.displayName,m.activityId,m.progress,m.total,m.stage,m.since,m.due,CASE
      WHEN m.action='read' AND m.stage='reading' AND m.lightRevision=l.revision AND EXISTS (
        SELECT 1 FROM world_entities w JOIN entity_readables b ON b.entityId=w.id
        LEFT JOIN mat_cursors c ON c.itemId=b.entityId AND c.personaId=a.id
        WHERE w.id=m.itemId AND w.revision=m.itemRevision AND (w.holderId=a.id OR w.placeId=a.place
          OR EXISTS(SELECT 1 FROM world_entities p JOIN entity_containers ec ON ec.entityId=p.id
            WHERE p.id=w.parentId AND p.placeId=a.place AND ec.opened=1 AND p.owner IS NULL AND p.users='[]'))
          AND b.rule=1 AND b.contentRevision=m.contentRevision AND b.total=m.total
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
      FROM world_actors a JOIN town_public_places p ON p.id=a.place
      JOIN mat_lights l ON l.place=a.place JOIN people u ON u.personaId=a.id AND u.enabled=1
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
      LEFT JOIN social_actors d ON d.personaId=a.id
      LEFT JOIN mat_activities m ON m.personaId=a.id AND m.status='active' AND m.place=a.place
        AND m.actorRevision=a.revision AND m.permissionVersion=u.permissionVersion
        AND m.runtimeGeneration=u.runtimeGeneration AND m.rule IN (1,2) AND m.since<=? AND m.due>?
        AND coalesce((SELECT value FROM json_each(?) WHERE key=m.activityId),
          EXISTS (SELECT 1 FROM mat_grants g JOIN facts f ON f.turnId=g.turnId
          AND f.streamId=m.activityId AND f.occurredAt=m.since
          JOIN mat_effects b ON b.revision=m.revision AND ${activityFactMatch}
          JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.purpose='memory'
            AND o.recipientRef=a.id AND o.permissionVersion=u.permissionVersion AND o.state IN ('pending','confirmed')
          WHERE g.activityId=m.activityId AND g.generation=m.generation
            AND (m.stage<>'asleep' OR f.kind='activity.progressed')
            AND f.schemaVersion=1 AND f.kind IN ('activity.started','activity.progressed')))
      WHERE ${residentSQL(db, 'a.id')} ORDER BY a.id`, at, at, carries).map(({ id, placeId, displayName, activity, jointId, activityId, progress, total, stage, since, due }) => {
      const occ = facOccMap.get(id);
      if (jointId && currentJoint(id, placeId, jointId, at)) activity = 'joint_activity';
      if (scene) {
        // Reading preserves an independent sit reservation (activityId NULL).
        // Rest, sleep and focus instead bind the reservation to that activity.
        const seated = activity === 'read' && occ?.activityId === null;
        const usingFacilityId = occ && occ.since <= at && (seated || activityId === occ.activityId)
          ? occ.facilityId : undefined;
        return { id, name: displayName, placeId, activity, usingFacilityId };
      }
      const actor = { id, placeId, ...(occ && { using: occ.facilityName, usingFacilityId: occ.facilityId }) };
      if (activity === 'focus') {
        const factRow = get(`SELECT f.eventId FROM mat_activities m JOIN mat_grants g ON g.activityId=m.activityId AND g.generation=m.generation
          JOIN facts f ON f.turnId=g.turnId AND f.streamId=m.activityId AND f.occurredAt=m.since
          JOIN mat_effects b ON b.revision=m.revision AND ${activityFactMatch}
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

  function publicBooks() {
    if (!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_entities'") ||
        !get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='entity_readables'")) return [];
    const rows = all(`SELECT e.id,e.defId,e.name,e.placeId,e.parentId,e.holderId,e.owner,e.users,
        rd.total AS pagesCount,rd.contentRevision
      FROM world_entities e
      JOIN entity_readables rd ON rd.entityId=e.id AND rd.rule=1
      WHERE e.rule=1 AND e.owner IS NULL AND e.users='[]' AND e.holderId IS NULL
      ORDER BY e.id`);
    const publicPlaceSet = new Set(all('SELECT id FROM town_public_places').map(r => r.id));
    const entityByIdStmt = db.prepare('SELECT id,rule,owner,users,placeId,holderId,parentId FROM world_entities WHERE id=?');
    const out = [];
    for (const r of rows) {
      let cur = r;
      let placeId = r.placeId;
      let ok = true;
      let depth = 0;
      while (!placeId && cur.parentId) {
        if (++depth > 8) { ok = false; break; }
        cur = entityByIdStmt.get(cur.parentId);
        if (!cur || cur.rule !== 1 || cur.owner !== null || cur.users !== '[]' || cur.holderId !== null) {
          ok = false; break;
        }
        placeId = cur.placeId;
      }
      if (!ok || !placeId || !publicPlaceSet.has(placeId)) continue;
      out.push({
        id: r.id,
        defId: r.defId,
        name: r.name,
        placeId,
        ...(r.parentId && { parentId: r.parentId }),
        pagesCount: r.pagesCount,
        contentRevision: r.contentRevision,
      });
    }
    return out;
  }

  // Freeze the visual upper bound before departure / immediately after arrival.
  // The subject may already be gated for transfer; observers must still be here.
  function witnesses({ personaId }) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    return all(`SELECT a.id FROM world_actors subject
      JOIN social_actor_state target ON target.personaId=subject.id AND target.occluded=0
      JOIN mat_lights l ON l.place=subject.place AND l.lit=1
      JOIN world_actors a ON a.place=subject.place AND a.id<>subject.id
      JOIN people p ON p.personaId=a.id AND p.enabled=1
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.asleep=0
        AND s.isolatedZone IS target.isolatedZone
      WHERE subject.id=? AND ${residentSQL(db, 'a.id')}
        AND NOT EXISTS (SELECT 1 FROM mat_activities m WHERE m.personaId=a.id
          AND m.status='active' AND m.action='sleep') ORDER BY a.id`, personaId).map(r => r.id);
  }
  function view(personaId,allPlans=false) {
    member(personaId);
    if (!get('SELECT 1 FROM world_actors WHERE id=?', personaId)) throw Error('FORBIDDEN');
    return project(personaId,allPlans);
  }
  function emptyMap() {
    if (get(`SELECT 1 FROM world_actors a WHERE ${residentSQL(db, 'a.id')}`)) throw Error('FORBIDDEN');
    return project(null,false);
  }
  // Current committed map only. No history, plans, book pages, occupants,
  // container contents or management-only counters enter the scene source.
  function scene() {
    const at = tick(), enabled = isEnvironmentEnabled(db);
    const sites = new Map();
    for (const { id, name, lit } of all('SELECT id,name,lit FROM town_public_places ORDER BY id')) {
      const light = enabled ? evaluatePlaceEnvironment(db, id, at).lit : !!lit;
      sites.set(id, { id, name, neighbors: [], light, sheltered: isPlaceSheltered(db, id) });
    }
    for (const { src, dst } of all('SELECT src,dst FROM world_edges ORDER BY src,dst')) {
      if (sites.has(dst)) sites.get(src)?.neighbors.push(dst);
    }
    // Preserve the kernel's object evidence checks. Only the top-level public
    // floor row survives. Query fixture identity and lamp state separately so a
    // map read need not open a bulletin, a craft job or a resident's notes.
    const items = publicFloorEntities(db).map(({ id, name, placeId }) => ({ id, name, placeId }));
    for (const { id, name, placeId, lit } of all(`SELECT e.id,e.name,e.placeId,
        CASE WHEN f.template='lamp' THEN json_type(e.state,'$.lit') END AS lit
      FROM world_entities e JOIN entity_fixtures f ON f.entityId=e.id
      JOIN town_public_places p ON p.id=e.placeId AND p.lit=1
      WHERE e.rule=1 AND e.owner IS NULL AND e.users='[]' AND e.holderId IS NULL AND e.parentId IS NULL
      ORDER BY e.placeId,e.id`)) {
      items.push({ id, name, placeId, ...(['true', 'false'].includes(lit) && { lit: lit === 'true' }) });
    }
    return { tick: at, places: [...sites.values()], items, actors: publicActors(at, true),
      ...(enabled && { environment: { phase: solarCycle(at, pack?.environment).phase, weather: weatherAt(db, at) } }) };
  }
  function project(personaId,allPlans) {
    const at=tick();
    const envEnabled = isEnvironmentEnabled(db);
    const hasRev = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_revision'");
    const hasPlaceRegions = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_place_regions'");
    const hasSightsTable = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_sights'");
    const hasPlaceSights = hasSightsTable && !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_place_sights'");
    const hasSightVias = hasSightsTable && !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_sight_vias'");
    const hasConnsTable = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_place_connections'");

    const placeRegionMap = new Map();
    let hasExplicitRegion = false;
    if (hasPlaceRegions) {
      for (const r of all('SELECT placeId, regionId, source FROM world_place_regions')) {
        placeRegionMap.set(r.placeId, r.regionId);
        if (r.source === 'I11') hasExplicitRegion = true;
      }
    }
    const placeSightsMap = new Map();
    let hasExtraSights = false;
    if (hasSightsTable) {
      for (const r of all('SELECT placeId, id, name FROM world_sights WHERE direct=1 ORDER BY id')) {
        if (!placeSightsMap.has(r.placeId)) placeSightsMap.set(r.placeId, new Map());
        placeSightsMap.get(r.placeId).set(r.id, r.name);
      }
    }
    if (hasPlaceSights) {
      for (const r of all('SELECT ps.placeId, s.id, s.name FROM world_place_sights ps JOIN world_sights s ON s.id=ps.sightId ORDER BY s.id')) {
        hasExtraSights = true;
        if (!placeSightsMap.has(r.placeId)) placeSightsMap.set(r.placeId, new Map());
        placeSightsMap.get(r.placeId).set(r.id, r.name);
      }
    }
    const viaSightsMap = new Map();
    if (hasSightVias) {
      for (const r of all(`SELECT v.objectId, s.name FROM world_sight_vias v
        JOIN world_sights s ON s.id=v.sightId
        JOIN town_public_places p ON p.id=v.placeId
        ORDER BY v.objectId, s.id`)) {
        if (!viaSightsMap.has(r.objectId)) viaSightsMap.set(r.objectId, []);
        viaSightsMap.get(r.objectId).push(r.name);
      }
    }
    const hasConns = hasConnsTable && !!get('SELECT 1 FROM town_place_connections LIMIT 1');
    const floor = publicFloorEntities(db);
    const facilities = publicFacilities(db);
    const exposeRegions = hasRev || facilities.length > 0 || hasExplicitRegion || hasExtraSights || hasConns;

    const map = new Map();
    for (const p of all(`SELECT p.id,p.name,p.lit,b.kind,b.region,b.texture,b.sheltered FROM town_public_places p
      LEFT JOIN town_builds b ON b.objectId=p.id AND b.kind IN ('place','house','facility') ORDER BY p.id`)) {
      const light = envEnabled ? evaluatePlaceEnvironment(db, p.id, at).lit : !!p.lit;
      const regionId = placeRegionMap.get(p.id) ?? (pack ? null : 'town');
      const sights = placeSightsMap.has(p.id) ? [...placeSightsMap.get(p.id).values()] : [];
      map.set(p.id, { id: p.id, name: p.name, neighbors: [], kind: p.kind ?? 'place',
        ...(p.region && { region: p.region }), texture: !!p.texture, light,
        ...((hasRev || envEnabled || p.sheltered !== null) && { sheltered: isPlaceSheltered(db, p.id) }),
        ...(exposeRegions && {
          regionId,
          regionName: regionInfo(regionId)?.name ?? (pack ? '' : '镇内街区'),
          sights,
        }) });
    }
    for (const { src, dst } of all(`SELECT src,dst FROM world_edges
      JOIN town_public_places a ON a.id=src JOIN town_public_places b ON b.id=dst ORDER BY src,dst`)) {
      map.get(src).neighbors.push(dst);
    }
    for (const item of floor) {
      if (item.kind === 'panel') {
        const sights = viaSightsMap.get(item.id);
        if (sights?.length) item.sights = sights;
        else if (hasRev || facilities.length) item.sights = [];
      }
    }
    if (envEnabled) {
      for (const item of floor) {
        const { surfaceState } = evaluateEntityWetness(db, { id: item.id, placeId: item.placeId, holderId: null, parentId: null }, at);
        if (surfaceState !== 'dry') item.surfaceState = surfaceState;
      }
      for (const fac of facilities) {
        const { surfaceState } = evaluateEntityWetness(db, { id: fac.id, placeId: fac.placeId, holderId: null, parentId: null }, at);
        if (surfaceState !== 'dry') fac.surfaceState = surfaceState;
      }
    }
    if (hasRev || facilities.length) {
      const stampRemovable = entry => {
        const rem = checkEntityRemovable(db, entry.id);
        entry.removable = rem.removable;
        if (!rem.removable) entry.removeBlockedReason = rem.reason;
        if (Array.isArray(entry.contents)) {
          for (const child of entry.contents) {
            const childRem = checkEntityRemovable(db, child.id);
            child.removable = childRem.removable;
            if (!childRem.removable) child.removeBlockedReason = childRem.reason;
          }
        }
      };
      for (const item of floor) stampRemovable(item);
      for (const fac of facilities) stampRemovable(fac);
    }
    for (const { affordances, ...rest } of facilities) {
      floor.push({ ...rest, uses: affordances });
    }
    const actors = publicActors(at);
    const books = publicBooks();
    const hasFacts = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='facts'");
    const seq = hasFacts ? (get('SELECT coalesce(max(seq),0) n FROM facts')?.n ?? 0) : 0;
    const version = hasRev ? (get('SELECT version FROM town_revision')?.version ?? 0) : 0;
    const generatedAt = get('SELECT host_ms FROM ema_store WHERE singleton=1')?.host_ms ?? at;
    const watermark = { seq, version, tick: at, generatedAt, complete: true };
    const sightCatalog = sightCatalogList();
    const facilityTemplates = fixtureTemplatesList(db);
    const ingredientCatalog = ingredientCatalogList(db);
    const out = {
      tick: at, places: [...map.values()], items: floor, actors, events: events(),
      plans: allPlans ? actors.flatMap(({id})=>plans(id, true, actors).map(r=>({...r,personaId:id}))) : actors.some(a => a.id === personaId) ? plans(personaId, false) : [],
      ...(envEnabled && {
        environment: {
          enabled: true,
          tick: at,
          phase: solarCycle(at, pack?.environment).phase,
          lightLevel: solarCycle(at, pack?.environment).lightLevel,
          weather: weatherAt(db, at),
        },
      }),
    };
    if (hasRev || facilities.length) {
      out.facilities = facilities;
      out.templates = facilityTemplates;
      out.books = books;
      out.watermark = watermark;
      out.regions = WORLD_REGIONS;
      out.sightCatalog = sightCatalog;
      out.ingredientCatalog = ingredientCatalog;
    } else {
      Object.defineProperties(out, {
        facilities: { value: facilities, enumerable: false },
        templates: { value: facilityTemplates, enumerable: false },
        books: { value: books, enumerable: false },
        watermark: { value: watermark, enumerable: false },
        regions: { value: WORLD_REGIONS, enumerable: false },
        sightCatalog: { value: sightCatalog, enumerable: false },
        ingredientCatalog: { value: ingredientCatalog, enumerable: false },
      });
    }
    return out;
  }
  return { join, landings, depart, arrive, relocate, build, connectPlaces, configurePlaceSight, reviseBook, bookPages, restock, bulletin, removeEntity, displayName, view, emptyMap, scene, currentJoint, witnesses };
}
