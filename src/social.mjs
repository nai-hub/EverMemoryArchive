import {residentSQL,nearbyResident,isolatedHearing,roleSpeechSQL,residentSurvey} from './residents.mjs';
import {beforeCommit} from './store.mjs';
import { createHmac, randomUUID as uid } from 'node:crypto';
import { digest } from './runtime.mjs';

const ACOUSTICS = new Set(['open', 'muffled', 'silent', 'soundproof']);
const LIMIT = 64;
const LISTEN_WINDOW = 300;
const BATCH = 32;
const MAX_ATTEMPTS = 3;
const LEASE_MS = 5000;
const retryMs = attempts => 1000 * 2 ** (attempts - 1);
const text = v => typeof v === 'string' && v.length <= 256 && v.trim().length > 0 && !v.includes('\0') && v.isWellFormed();

const hasColumns = (db, table, required) => {
  if (!db?.prepare) return false;
  const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
  return required.every(column => columns.has(column));
};

const jointCalendarReady = db =>
  hasColumns(db, 'world_invitations', ['invitationId', 'revision', 'proposerId', 'recipientId', 'startAt', 'endAt',
    'state', 'acceptedByProposer', 'acceptedByRecipient']) &&
  hasColumns(db, 'joint_consents', ['invitationId', 'revision', 'personaId', 'permissionVersion', 'runtimeGeneration']) &&
  hasColumns(db, 'joint_activities', ['activityId','invitationId','invitationRevision']) &&
  hasColumns(db, 'joint_participants', ['activityId','personaId','state']) &&
  hasColumns(db, 'joint_revocations', ['personaId', 'permissionVersion', 'runtimeGeneration']) &&
  hasColumns(db, 'people', ['personaId', 'enabled', 'permissionVersion', 'runtimeGeneration']);

function acceptedJointWindows(db, personaId, from, until, excludeInvitationId = null, limit = 32, departure = false) {
  if (!jointCalendarReady(db) || !text(personaId) || !Number.isSafeInteger(from) || !Number.isSafeInteger(until) ||
      from >= until || !Number.isSafeInteger(limit) || limit < 1 || limit > 32) return [];
  return db.prepare(`SELECT i.startAt,i.endAt FROM world_invitations i
    JOIN joint_consents pc ON pc.invitationId=i.invitationId AND pc.revision=i.revision AND pc.personaId=i.proposerId
    JOIN joint_consents rc ON rc.invitationId=i.invitationId AND rc.revision=i.revision AND rc.personaId=i.recipientId
    JOIN people proposer ON proposer.personaId=i.proposerId
    JOIN people recipient ON recipient.personaId=i.recipientId
    WHERE i.state='accepted' AND i.acceptedByProposer=1 AND i.acceptedByRecipient=1
      AND (i.proposerId=? OR i.recipientId=?) AND i.startAt<? AND i.endAt>?
      AND (? IS NULL OR i.invitationId<>?)
      AND NOT EXISTS (SELECT 1 FROM joint_activities a JOIN joint_participants j USING(activityId)
        WHERE a.invitationId=i.invitationId AND a.invitationRevision=i.revision AND j.personaId=?
        AND (j.state<>'active' OR ?))
      AND proposer.enabled=1 AND proposer.permissionVersion=pc.permissionVersion
      AND proposer.runtimeGeneration=pc.runtimeGeneration
      AND recipient.enabled=1 AND recipient.permissionVersion=rc.permissionVersion
      AND recipient.runtimeGeneration=rc.runtimeGeneration
      AND NOT EXISTS (SELECT 1 FROM joint_revocations r WHERE r.personaId=pc.personaId
        AND r.permissionVersion=pc.permissionVersion AND r.runtimeGeneration=pc.runtimeGeneration)
      AND NOT EXISTS (SELECT 1 FROM joint_revocations r WHERE r.personaId=rc.personaId
        AND r.permissionVersion=rc.permissionVersion AND r.runtimeGeneration=rc.runtimeGeneration)
    ORDER BY i.startAt,i.endAt,i.invitationId LIMIT ?`)
    .all(personaId, personaId, until, from, excludeInvitationId, excludeInvitationId, personaId, +departure, limit);
}

// Planning may call these read-only helpers when social is assembled. Missing or
// pre-consent social schemas grant no joint authority and therefore report no window.
// Movement can end this actor's actual participation. Future agreements
// and every other participant keep their own calendar and consent.
export function jointBusy(db, personaId, startAt, endAt, departure=false) {
  return acceptedJointWindows(db, personaId, startAt, endAt, null, 1, departure).length > 0;
}

export function jointWindows(db, personaId, from, until) {
  return acceptedJointWindows(db, personaId, from, until).map(({ startAt, endAt }) =>
    ({ startAt, endAt, timeZone: 'UTC' }));
}

function profileName(profile) {
  if (typeof profile !== 'string') return null;
  const line = profile.split(/\r?\n/u)[0]?.trim();
  return line && line.length <= 64 ? line : null;
}

export function createSocial({ db, tx, clock, now, person, publish, worldInstanceId, scopeOf, body }) {
  if (!text(worldInstanceId) || ![tx, clock, now, publish].every(fn => typeof fn === 'function')) {
    throw new TypeError('social dependencies');
  }
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  function writing() {
    if (!db.isTransaction) throw new Error('social requires a transaction');
  }
  const write = fn => tx(() => { writing(); return fn(); });

  write(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS world_place_meta (
      placeId TEXT PRIMARY KEY REFERENCES world_places,
      acoustic TEXT NOT NULL DEFAULT 'open' CHECK(acoustic IN ('open','muffled','silent','soundproof')),
      isPrivate INTEGER NOT NULL DEFAULT 0 CHECK(isPrivate IN (0,1)),
      isolatedZone TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS social_actors (
      personaId TEXT PRIMARY KEY REFERENCES world_actors,
      displayName TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS social_actor_state (
      personaId TEXT PRIMARY KEY REFERENCES world_actors,
      occluded INTEGER NOT NULL DEFAULT 0 CHECK(occluded IN (0,1)),
      soundproofed INTEGER NOT NULL DEFAULT 0 CHECK(soundproofed IN (0,1)),
      isolatedZone TEXT,
      asleep INTEGER NOT NULL DEFAULT 0 CHECK(asleep IN (0,1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS social_streams (
      streamId TEXT PRIMARY KEY,
      seq INTEGER NOT NULL CHECK(seq >= 0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS social_speeches (
      eventId TEXT PRIMARY KEY,
      receiptId TEXT UNIQUE NOT NULL,
      placeId TEXT NOT NULL REFERENCES world_places,
      speakerId TEXT NOT NULL REFERENCES world_actors,
      targetId TEXT REFERENCES world_actors,
      text TEXT NOT NULL,
      isolatedZone TEXT,
      soundproofed INTEGER NOT NULL CHECK(soundproofed IN (0,1)),
      occurredAt INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS social_speech_place ON social_speeches(placeId, occurredAt);
    CREATE TABLE IF NOT EXISTS social_hearing (
      eventId TEXT NOT NULL REFERENCES social_speeches,
      listenerId TEXT NOT NULL REFERENCES world_actors,
      permissionVersion INTEGER NOT NULL,
      listenerPlace TEXT NOT NULL REFERENCES world_places,
      muffled INTEGER NOT NULL CHECK(muffled IN (0,1)),
      PRIMARY KEY(eventId,listenerId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS social_event_peers (
      eventId TEXT NOT NULL,
      personaId TEXT NOT NULL REFERENCES world_actors,
      peerId TEXT NOT NULL REFERENCES world_actors,
      PRIMARY KEY(eventId,personaId), CHECK(peerId<>personaId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_invitations (
      invitationId TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK(revision > 0),
      proposerId TEXT NOT NULL REFERENCES world_actors,
      recipientId TEXT NOT NULL REFERENCES world_actors,
      placeId TEXT NOT NULL REFERENCES world_places,
      goalKind TEXT NOT NULL,
      goalLabel TEXT NOT NULL,
      goalData TEXT NOT NULL,
      startAt INTEGER NOT NULL,
      endAt INTEGER NOT NULL,
      text TEXT,
      state TEXT NOT NULL CHECK(state IN ('open','accepted','declined','expired','withdrawn','superseded')),
      acceptedByProposer INTEGER NOT NULL DEFAULT 1 CHECK(acceptedByProposer IN (0,1)),
      acceptedByRecipient INTEGER NOT NULL DEFAULT 0 CHECK(acceptedByRecipient IN (0,1)),
      receiptId TEXT NOT NULL,
      eventId TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      CHECK(startAt < endAt),
      PRIMARY KEY(invitationId, revision)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS inv_receipt ON world_invitations(receiptId);
    CREATE INDEX IF NOT EXISTS inv_party ON world_invitations(proposerId, recipientId, state);
    CREATE INDEX IF NOT EXISTS inv_recipient ON world_invitations(recipientId, state);
    CREATE TABLE IF NOT EXISTS joint_activities (
      activityId TEXT PRIMARY KEY,
      invitationId TEXT NOT NULL,
      invitationRevision INTEGER NOT NULL,
      placeId TEXT NOT NULL REFERENCES world_places,
      goalLabel TEXT NOT NULL,
      startAt INTEGER NOT NULL,
      endAt INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('active','completed','cancelled')),
      revision INTEGER NOT NULL DEFAULT 1,
      turnId TEXT NOT NULL,
      rootEventId TEXT NOT NULL,
      sessionId TEXT,
      bindingVersion INTEGER,
      createdAt INTEGER NOT NULL,
      endedAt INTEGER,
      UNIQUE(invitationId, invitationRevision),
      FOREIGN KEY(invitationId, invitationRevision) REFERENCES world_invitations(invitationId, revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS joint_participants (
      activityId TEXT NOT NULL REFERENCES joint_activities(activityId),
      personaId TEXT NOT NULL REFERENCES world_actors,
      joinedAt INTEGER NOT NULL,
      leftAt INTEGER,
      state TEXT NOT NULL CHECK(state IN ('active','left','completed')),
      joinReceiptId TEXT NOT NULL,
      leaveReceiptId TEXT,
      endEvidenceId TEXT,
      PRIMARY KEY(activityId, personaId)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS social_expiry_due ON world_invitations(endAt,invitationId,revision) WHERE state='open';
    CREATE TABLE IF NOT EXISTS social_expiry_cursor (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), endAt INTEGER NOT NULL, invitationId TEXT NOT NULL, revision INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS social_expiry_failures (
      invitationId TEXT NOT NULL, revision INTEGER NOT NULL, attempts INTEGER NOT NULL,
      retryAtMs INTEGER NOT NULL, state TEXT NOT NULL, PRIMARY KEY(invitationId,revision),
      FOREIGN KEY(invitationId,revision) REFERENCES world_invitations(invitationId,revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS joint_consents (
      invitationId TEXT NOT NULL, revision INTEGER NOT NULL, personaId TEXT NOT NULL REFERENCES world_actors,
      permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL, receiptId TEXT NOT NULL,
      PRIMARY KEY(invitationId,revision,personaId),
      FOREIGN KEY(invitationId,revision) REFERENCES world_invitations(invitationId,revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS joint_revocations (
      personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL,
      revokedAt INTEGER NOT NULL, PRIMARY KEY(personaId,permissionVersion,runtimeGeneration)
    ) STRICT;
    `);
    // Additive upgrade. Never infer a missing start grant from today's identity.
    function extend(table, fields) {
      const existing = new Set(all(`PRAGMA table_info(${table})`).map(r => r.name));
      for (const [name, type] of Object.entries(fields)) {
        if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
      }
    }
    extend('joint_activities', {
      stage: "TEXT NOT NULL DEFAULT 'legacy'", attempts: 'INTEGER NOT NULL DEFAULT 0',
      lease: 'TEXT', untilMs: 'INTEGER NOT NULL DEFAULT 0',
    });
    extend('joint_participants', {
      invitationRevision: 'INTEGER', permissionVersion: 'INTEGER', runtimeGeneration: 'INTEGER',
      endReceiptId: 'TEXT', endEventId: 'TEXT', endReason: 'TEXT',
    });
    db.exec(`CREATE INDEX IF NOT EXISTS joint_due ON joint_activities(endAt,activityId)
        WHERE state='active' AND stage IN ('finish','legacy');
      CREATE INDEX IF NOT EXISTS joint_grants ON joint_participants(personaId,permissionVersion,runtimeGeneration)
        WHERE state='active'`);
    // Record a single world-time cutoff in the identity transaction, even for
    // multiple outstanding grants. Stores without a world clock cannot date it.
    if (get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_clock'")) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS social_cut_grant AFTER UPDATE OF enabled,permissionVersion,runtimeGeneration ON people
        WHEN (NEW.enabled=0 OR NEW.permissionVersion<>OLD.permissionVersion OR NEW.runtimeGeneration<>OLD.runtimeGeneration)
          AND EXISTS (SELECT 1 FROM joint_participants WHERE personaId=OLD.personaId AND state='active'
            AND permissionVersion=OLD.permissionVersion AND runtimeGeneration=OLD.runtimeGeneration)
        BEGIN
          INSERT OR IGNORE INTO joint_revocations SELECT OLD.personaId,OLD.permissionVersion,OLD.runtimeGeneration,tick
            FROM world_clock WHERE singleton=1;
        END`);
    }
  });

  function hasMat() {
    return !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_activities'");
  }

  function personalBusy(personaId, startAt, endAt) {
    const p = person?.(personaId);
    if (!p || !hasColumns(db, 'calendars', ['personaId', 'planId']) ||
        !hasColumns(db, 'appointments', ['planId', 'startAt', 'endAt', 'state', 'permissionVersion', 'runtimeGeneration'])) {
      return false;
    }
    return !!get(`SELECT 1 FROM appointments JOIN calendars USING(planId)
      WHERE personaId=? AND state IN ('scheduled','active') AND permissionVersion=? AND runtimeGeneration=?
        AND startAt<? AND endAt>? LIMIT 1`, personaId, p.permissionVersion, p.runtimeGeneration, endAt, startAt);
  }

  function jointConflict(personaId, startAt, endAt, excludeInvitationId = null) {
    return acceptedJointWindows(db, personaId, startAt, endAt, excludeInvitationId, 1).length > 0;
  }

  function timeConflict(personaId, startAt, endAt, excludeInvitationId = null) {
    return personalBusy(personaId, startAt, endAt) || jointConflict(personaId, startAt, endAt, excludeInvitationId);
  }

  function isSleeping(personaId) {
    if (body?.sleeping?.({ personaId })) return true;
    if (hasMat() && get("SELECT 1 FROM mat_activities WHERE personaId=? AND status='active' AND action='sleep'", personaId)) {
      return true;
    }
    return !!get('SELECT asleep FROM social_actor_state WHERE personaId=?', personaId)?.asleep;
  }

  // Only live grants count as occupancy or authorize an early departure. A
  // quarantined or legacy row can still be inspected by the kernel for audit.
  const liveJoint = `FROM joint_participants jp JOIN joint_activities ja USING(activityId)
    JOIN people p ON p.personaId=jp.personaId AND p.enabled=1 AND p.permissionVersion=jp.permissionVersion
      AND p.runtimeGeneration=jp.runtimeGeneration
    WHERE jp.personaId=? AND jp.state='active' AND ja.state='active' AND ja.stage='finish' AND ja.endAt>?
      AND jp.invitationRevision=ja.invitationRevision AND NOT EXISTS (SELECT 1 FROM joint_revocations r
        WHERE r.personaId=jp.personaId AND r.permissionVersion=jp.permissionVersion AND r.runtimeGeneration=jp.runtimeGeneration)`;

  function participating(personaId) {
    return !!get(`SELECT 1 ${liveJoint} LIMIT 1`,personaId,clock());
  }

  // Occupancy and hearing remain gated by isSleeping, including preparation.
  // A visible phase needs independent evidence. Never infer it from presence,
  // a timer, or an activity from a previous grant or location.
  function postureOf({personaId, revision, asleep}, place) {
    if (asleep) return {posture:'sleeping', wakefulness:'asleep'};
    const at = clock();
    const mat = hasMat() && get(`SELECT m.action,m.status,m.stage FROM mat_activities m
      JOIN people p ON p.personaId=m.personaId AND p.enabled=1 AND p.permissionVersion=m.permissionVersion
        AND p.runtimeGeneration=m.runtimeGeneration
      JOIN mat_grants g ON g.activityId=m.activityId AND g.generation=m.generation
      JOIN mat_effects e ON e.activityId=m.activityId AND e.revision=m.revision
      WHERE m.rowid=coalesce((SELECT rowid FROM mat_activities WHERE personaId=? AND
          (status='active' OR (status='paused' AND action!='read'))
          ORDER BY (status='active') DESC, rowid DESC LIMIT 1),
        (SELECT rowid FROM mat_activities WHERE personaId=? ORDER BY rowid DESC LIMIT 1))
        AND m.place=? AND m.actorRevision=? AND m.rule IN (1,2) AND m.since<=? AND (m.status!='active' OR m.due>?)
        AND json_extract(e.fact,'$.stage')=m.stage AND json_extract(e.fact,'$.visible.status')=m.status
        AND json_extract(e.fact,'$.visible.action')=m.action AND json_extract(e.fact,'$.occurredAt')=m.since`,
      personaId,personaId,place,revision,at,at);
    if (mat?.action === 'sleep') {
      if (mat.status === 'active' && ['preparing','asleep'].includes(mat.stage)) {
        return {posture:mat.stage === 'asleep' ? 'sleeping' : 'present', wakefulness:mat.stage};
      }
      if (mat.stage === 'awake' && ['completed','paused','cancelled'].includes(mat.status)) {
        return {posture:participating(personaId) ? 'joint_activity' : 'present', wakefulness:'awake'};
      }
    }
    if (mat?.status === 'active' && ['read','rest'].includes(mat.action)) return {posture:mat.action};
    return {posture:participating(personaId) ? 'joint_activity' : 'present'};
  }

  function displayNameOf(personaId) {
    const row = get('SELECT displayName FROM social_actors WHERE personaId=?', personaId);
    if (row) return row.displayName;
    const pName = profileName(person?.(personaId)?.profile);
    if (pName && pName !== personaId) return pName;
    return `同伴-${digest([worldInstanceId, 'alias', personaId]).slice(0, 6)}`;
  }

  function seed({ places = [], actors = [] } = {}) {
    writing();
    const isolatedMap = new Map();
    for (const p of places) {
      const acoustic = p.acoustic ?? 'open';
      const isPrivate = p.isPrivate ?? false;
      const isolatedZone = p.isolatedZone ?? null;
      if (!ACOUSTICS.has(acoustic) || typeof isPrivate !== 'boolean' || (isolatedZone !== null && !text(isolatedZone))) {
        throw new TypeError('invalid place meta');
      }
      run('INSERT OR REPLACE INTO world_place_meta VALUES(?,?,?,?)', p.id, acoustic, +isPrivate, isolatedZone);
      if (p.isolatedActors !== undefined) {
        if (!Array.isArray(p.isolatedActors)) throw new TypeError('invalid isolatedActors');
        for (const actorId of p.isolatedActors) {
          if (!text(actorId)) throw new TypeError('invalid isolated actor');
          isolatedMap.set(actorId, isolatedZone ?? 'isolated');
        }
      }
    }
    for (const a of actors) {
      const pName = a.name ?? profileName(person?.(a.personaId)?.profile);
      const name = text(pName) && pName !== a.personaId ? pName : `同伴-${digest([worldInstanceId, 'alias', a.personaId]).slice(0, 6)}`;
      run('INSERT OR REPLACE INTO social_actors VALUES(?,?)', a.personaId, name);
      const zone = a.isolatedZone !== undefined ? a.isolatedZone : (isolatedMap.get(a.personaId) ?? null);
      if (zone !== null && !text(zone)) throw new TypeError('invalid actor isolatedZone');
      run('INSERT OR REPLACE INTO social_actor_state VALUES(?,?,?,?,?)',
        a.personaId, +(a.occluded ?? false), +(a.soundproofed ?? false), zone, +(a.asleep ?? false));
    }
  }

  function setPlaceMeta(placeId, { acoustic, isPrivate, isolatedZone } = {}) {
    return write(() => {
      const prev = get('SELECT * FROM world_place_meta WHERE placeId=?', placeId);
      if (!prev) throw new Error('NOT_AVAILABLE');
      const nextAcoustic = acoustic ?? prev.acoustic;
      const nextPrivate = isPrivate !== undefined ? +Boolean(isPrivate) : prev.isPrivate;
      const nextZone = isolatedZone !== undefined ? isolatedZone : prev.isolatedZone;
      if (!ACOUSTICS.has(nextAcoustic) || (nextZone !== null && !text(nextZone))) throw new TypeError('invalid place meta');
      run('UPDATE world_place_meta SET acoustic=?,isPrivate=?,isolatedZone=? WHERE placeId=?',
        nextAcoustic, nextPrivate, nextZone, placeId);
      return true;
    });
  }

  function setActorState(personaId, { occluded, soundproofed, isolatedZone, asleep } = {}) {
    return write(() => {
      const prev = get('SELECT * FROM social_actor_state WHERE personaId=?', personaId);
      if (!prev) throw new Error('NOT_AVAILABLE');
      const nextOccluded = occluded !== undefined ? +Boolean(occluded) : prev.occluded;
      const nextSoundproofed = soundproofed !== undefined ? +Boolean(soundproofed) : prev.soundproofed;
      const nextZone = isolatedZone !== undefined ? isolatedZone : prev.isolatedZone;
      const nextAsleep = asleep !== undefined ? +Boolean(asleep) : prev.asleep;
      if (nextZone !== null && !text(nextZone)) throw new TypeError('invalid actor state');
      run('UPDATE social_actor_state SET occluded=?,soundproofed=?,isolatedZone=?,asleep=? WHERE personaId=?',
        nextOccluded, nextSoundproofed, nextZone, nextAsleep, personaId);
      return true;
    });
  }

  function turnScope(c) {
    return digest([c.worldInstanceId, c.personaId, c.turnId, c.runtimeGeneration,
      c.permissionVersion, c.leaseId, c.rootEventId, c.expiresAt]);
  }

  function scopedRef(c, ...parts) {
    const seedRow = get('SELECT ref_key FROM world_seed');
    if (!seedRow) throw new Error('NOT_AVAILABLE');
    return createHmac('sha256', seedRow.ref_key).update(JSON.stringify([turnScope(c), ...parts])).digest('base64url');
  }

  const invRef = (c, inv) => scopedRef(c, 'invitation', inv.invitationId, inv.revision);
  const actRef = (c, ja) => scopedRef(c, 'joint_activity', ja.activityId, ja.revision);

  function actorState(personaId) {
    return get('SELECT * FROM social_actor_state WHERE personaId=?', personaId)
      ?? { personaId, occluded: 0, soundproofed: 0, isolatedZone: null, asleep: 0 };
  }

  function placeMeta(placeId) {
    return get('SELECT * FROM world_place_meta WHERE placeId=?', placeId)
      ?? { placeId, acoustic: 'open', isPrivate: 0, isolatedZone: null };
  }

  function canSee(viewerState, targetState) {
    return !targetState.occluded && (viewerState.isolatedZone ?? null) === (targetState.isolatedZone ?? null);
  }

  function canHear(speakerState, listenerState, meta, listenerId) {
    if (isSleeping(listenerId)) return false;
    if (meta.acoustic === 'soundproof' || meta.acoustic === 'silent') return false;
    if (speakerState.soundproofed || listenerState.soundproofed) return false;
    return (speakerState.isolatedZone ?? null) === (listenerState.isolatedZone ?? null);
  }

  function hasFocusTargets() {
    return !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_focus_targets'");
  }

  function activityLabelOf(p, postureInfo, place) {
    if (p.occluded || p.asleep) return undefined;
    if (postureInfo.wakefulness === 'preparing' || postureInfo.posture === 'preparing') return '正在准备入睡';
    if (postureInfo.posture === 'rest') return '正在歇息';
    if (postureInfo.posture === 'read') return '正在翻书';
    if (postureInfo.posture === 'joint_activity') return '正在共同活动';
    if (hasMat() && hasFocusTargets()) {
      const at = clock();
      const focus = get(`SELECT ft.targetKind, ft.targetId FROM mat_activities m
        JOIN people pe ON pe.personaId=m.personaId AND pe.enabled=1 AND pe.permissionVersion=m.permissionVersion
          AND pe.runtimeGeneration=m.runtimeGeneration
        JOIN mat_grants g ON g.activityId=m.activityId AND g.generation=m.generation
        JOIN mat_effects e ON e.activityId=m.activityId AND e.revision=m.revision
        JOIN mat_focus_targets ft ON ft.activityId=m.activityId
        WHERE m.personaId=? AND m.action='focus' AND m.status='active'
          AND m.place=? AND m.actorRevision=? AND m.rule IN (1,2) AND m.since<=? AND m.due>?
          AND json_extract(e.fact,'$.stage')=m.stage AND json_extract(e.fact,'$.visible.status')=m.status
          AND json_extract(e.fact,'$.visible.action')=m.action AND json_extract(e.fact,'$.occurredAt')=m.since
        ORDER BY m.rowid DESC LIMIT 1`,
        p.personaId, place, p.revision, at, at);
      if (focus) {
        if (focus.targetKind === 'sight') return '正在看风景';
        if (['facility', 'object', 'item'].includes(focus.targetKind)) {
          const pub = get(`SELECT 1 FROM world_entities WHERE id=? AND owner IS NULL AND users='[]' AND holderId IS NULL`, focus.targetId);
          if (pub) return '正在看风景';
        }
        if (focus.targetKind === 'actor') {
          const targetState = actorState(focus.targetId);
          if (!targetState.occluded && (targetState.isolatedZone ?? null) === (p.isolatedZone ?? null)) {
            return '正在看风景';
          }
        }
      }
    }
    return undefined;
  }

  // Separate from visibleActors: no NPC identity, invitation, focus or peer.
  function visibleResident(c, s) {
    const row = nearbyResident(db, s.actor.place, c.personaId);
    if (!row) return null;
    const local = get(`SELECT st.occluded,st.soundproofed,m.acoustic FROM world_actors a
      JOIN social_actor_state st ON st.personaId=a.id JOIN world_place_meta m ON m.placeId=a.place
      JOIN mat_lights l ON l.place=a.place AND l.lit=1
      WHERE a.id=? AND a.place=? AND a.revision=? AND m.isPrivate=0
        AND m.isolatedZone IS NULL AND st.isolatedZone IS NULL`, c.personaId, row.place, s.actor.revision);
    if (!local) return null;
    const {actorId, revision, generation, lease} = row;
    // Seeing the resident does not imply that the resident can hear and identify us.
    const addressable = local.acoustic === 'open' && !local.soundproofed && !local.occluded;
    return {actorId, addressable, name:'居民', targetRef:s.ref('resident-say', actorId, revision, generation, lease)};
  }

  function visibleActors(c, s) {
    const viewerState = actorState(c.personaId);
    const peers = all(`SELECT a.id personaId, a.revision, coalesce(st.occluded,0) occluded,
      coalesce(st.soundproofed,0) soundproofed, st.isolatedZone, coalesce(st.asleep,0) asleep
      FROM world_actors a LEFT JOIN social_actor_state st ON st.personaId=a.id
      WHERE a.place=? AND a.id<>? AND ${residentSQL(db,'a.id')} ORDER BY a.id LIMIT ?`, s.actor.place, c.personaId, LIMIT + 1);
    if (peers.length > LIMIT) throw new Error('world scene exceeds rules v1');
    return peers
      .filter(p => canSee(viewerState, p))
      .map(p => {
        const postureInfo = postureOf(p, s.actor.place);
        const label = c?.perceptionV8 === true ? activityLabelOf(p, postureInfo, s.actor.place) : undefined;
        return {
          personaId: p.personaId,
          name: displayNameOf(p.personaId),
          actorRef: s.ref('actor', p.personaId, p.revision),
          ...postureInfo,
          ...(label && { activityLabel: label }),
        };
      });
  }

  function visibleInvitations(c) {
    const at = clock();
    const rows = all(`SELECT * FROM world_invitations
      WHERE (proposerId=? OR recipientId=?) AND state IN ('open','accepted') AND endAt>?
      ORDER BY updatedAt DESC, revision DESC LIMIT ?`, c.personaId, c.personaId, at, LIMIT);
    return rows.map(inv => ({
      invitationId: inv.invitationId,
      proposerId: inv.proposerId,
      recipientId: inv.recipientId,
      invitationRef: invRef(c, inv),
      role: inv.proposerId === c.personaId ? 'proposer' : 'recipient',
      fromName: displayNameOf(inv.proposerId),
      toName: displayNameOf(inv.recipientId),
      goal: inv.goalLabel,
      timeWindow: { startAt: inv.startAt, endAt: inv.endAt, timeZone: 'UTC' },
      revision: inv.revision,
      state: inv.state,
      ...(inv.text ? { text: inv.text } : {}),
    }));
  }

  function visibleJointActivities(c) {
    const rows = all(`SELECT ja.*, (SELECT name FROM world_places WHERE id=ja.placeId) placeName
      ${liveJoint} ORDER BY ja.startAt ASC LIMIT ?`, c.personaId, clock(), LIMIT);
    return rows.map(ja => ({
      activityId: ja.activityId,
      activityRef: actRef(c, ja),
      goal: ja.goalLabel,
      place: ja.placeName,
      timeWindow: { startAt: ja.startAt, endAt: ja.endAt, timeZone: 'UTC' },
      state: ja.state,
    }));
  }

  function nextSeq(streamId) {
    const row = get(`INSERT INTO social_streams(streamId, seq) VALUES(?,1)
      ON CONFLICT(streamId) DO UPDATE SET seq=seq+1 RETURNING seq`, streamId);
    return row.seq;
  }

  function emit(c, receiptId, type, streamKey, visible, views, occurredAt = clock(), evidenceId = uid()) {
    const eventId = uid();
    const streamId = digest([worldInstanceId, ...streamKey]);
    const seq = nextSeq(streamId);
    const source = scopeOf ? scopeOf(c.turnId) : c;
    if (!source) throw new Error('MISSING_SCOPE');
    const event = {
      schemaVersion: 1,
      eventId,
      receiptId,
      worldInstanceId,
      personaId: c.personaId,
      turnId: c.turnId,
      rootEventId: c.rootEventId,
      worldShared: true,
      type,
      occurredAt,
      visible,
      permissionVersion: c.permissionVersion,
      streamId,
      seq,
      revision: seq,
      visibilityRef: 'self',
      evidenceId,
    };
    const filteredViews = views.filter(v => !person || person(v.recipientRef)?.enabled);
    if (!filteredViews.length) throw new Error('INVALID_AUDIENCE');
    // Keep identity links in the kernel, outside the model-visible payload.
    for (const view of filteredViews) {
      if (view.peerId) run('INSERT INTO social_event_peers VALUES(?,?,?)', eventId, view.recipientRef, view.peerId);
    }
    const result = publish(event, filteredViews.map(({ peerId, ...view }) => view));
    if (typeof result?.then === 'function') Promise.resolve(result).catch(() => {});
    if (result === false || typeof result?.then === 'function') throw new Error('world requires synchronous publication');
    return { eventId, evidenceId };
  }

  function findInvitationByRef(c, s, ref) {
    // Resolve the bounded, current scene. Only a superseded version needs a
    // second lookup to distinguish STALE_VERSION from an unavailable target.
    const match = s.invitations.find(inv => inv.invitationRef === ref);
    if (match) return get('SELECT * FROM world_invitations WHERE invitationId=? AND revision=?', match.invitationId, match.revision);
    const stale = all(`SELECT invitationId,revision,state FROM world_invitations
      WHERE state='superseded' AND (proposerId=? OR recipientId=?) ORDER BY updatedAt DESC,revision DESC LIMIT ?`,
      c.personaId, c.personaId, LIMIT);
    return stale.find(inv => invRef(c, inv) === ref) ?? null;
  }

  function latestInvitationRevision(invitationId) {
    return get('SELECT * FROM world_invitations WHERE invitationId=? ORDER BY revision DESC LIMIT 1', invitationId);
  }

  function resolveGoal(c, s, goalRef) {
    if (goalRef === s.here.destinationRef || goalRef === s.ref('area')) {
      return { kind: 'place', placeId: s.actor.place, label: s.here.name, data: { placeId: s.actor.place } };
    }
    const exit = s.destinations.find(d => d.destinationRef === goalRef);
    if (exit) return { kind: 'place', placeId: exit.id, label: exit.name, data: { placeId: exit.id } };
    const item = [...s.items, ...s.inventory].find(i => i.itemRef === goalRef);
    if (item) return { kind: 'item', placeId: s.actor.place, label: item.name, data: { itemId: item.id } };
    return null;
  }

  function consent(c, invitationId, revision, receiptId) {
    run('INSERT INTO joint_consents VALUES(?,?,?,?,?,?)', invitationId, revision, c.personaId,
      c.permissionVersion, c.runtimeGeneration, receiptId);
  }

  function validConsent(inv, pid) {
    const grant = get('SELECT * FROM joint_consents WHERE invitationId=? AND revision=? AND personaId=?',
      inv.invitationId, inv.revision, pid);
    const p = person?.(pid);
    return !!grant && !!p?.enabled && grant.permissionVersion === p.permissionVersion && grant.runtimeGeneration === p.runtimeGeneration;
  }

  function resolve(c, call, s) {
    const { name, args } = call;
    if (name === 'listen') {
      if (!args.directionRef || args.directionRef === s.here.destinationRef || args.directionRef === s.ref('area')) {
        return { kind: 'listen', placeId: s.actor.place, placeName: s.here.name, local: true };
      }
      const exit = s.destinations.find(d => d.destinationRef === args.directionRef);
      return exit ? { kind: 'listen', placeId: exit.id, placeName: exit.name, local: false } : null;
    }
    if (name === 'say') {
      const meta = placeMeta(s.actor.place);
      if (meta.acoustic === 'silent') return {rejected:'NOT_AVAILABLE',reasonHint:'这里无法传声。'};
      let target = null;
      if (args.targetRef !== undefined) {
        if (s.resident?.targetRef === args.targetRef) {
          if (s.resident.addressable) target = s.resident;
        } else {
          target = (s.actors ?? visibleActors(c, s)).find(a => a.actorRef === args.targetRef) ?? null;
        }
        if (!target) return {rejected:'NOT_AVAILABLE',reasonHint:'当前现场无法向这个对象传话。'};
      }
      return { kind: 'say', target, meta };
    }
    if (name === 'invite') {
      const peer = (s.actors ?? visibleActors(c, s)).find(a => a.actorRef === args.targetRef);
      if (!peer) return {rejected:'NOT_AVAILABLE',reasonHint:'当前现场无法向这个对象发出邀请。'};
      const goal = resolveGoal(c, s, args.goalRef);
      if (!goal) return null;
      if (args.invitationRef !== undefined) {
        const inv = findInvitationByRef(c, s, args.invitationRef);
        if (!inv) return null;
        const latest = latestInvitationRevision(inv.invitationId);
        if (!latest || inv.revision !== latest.revision || inv.state === 'superseded') return { rejected: 'STALE_VERSION' };
        if (!['open', 'accepted'].includes(inv.state) || inv.endAt <= clock()) return null;
        const joint = get('SELECT 1 FROM joint_activities WHERE invitationId=? AND invitationRevision=?', inv.invitationId, inv.revision);
        if (joint) return { rejected: 'CONFLICT' };
        const otherId = inv.proposerId === c.personaId ? inv.recipientId : inv.proposerId;
        if (peer.personaId !== otherId) return null;
        if (args.timeWindow.startAt < clock() || timeConflict(c.personaId, args.timeWindow.startAt,
          args.timeWindow.endAt, inv.invitationId)) return { rejected: 'CONFLICT' };
        return { kind: 'invite_reschedule', peer, goal, inv };
      }
      if (args.timeWindow.startAt < clock() || timeConflict(c.personaId, args.timeWindow.startAt,
        args.timeWindow.endAt)) return { rejected: 'CONFLICT' };
      return { kind: 'invite_new', peer, goal };
    }
    if (name === 'respond') {
      const inv = findInvitationByRef(c, s, args.invitationRef);
      if (!inv) return null;
      const latest = latestInvitationRevision(inv.invitationId);
      if (!latest || inv.revision !== latest.revision || inv.state === 'superseded') return { rejected: 'STALE_VERSION' };
      if (inv.state !== 'open' || inv.recipientId !== c.personaId || inv.endAt <= clock()) return null;
      // An invitation reference identifies a revision, not a remote communication channel.
      if (!s.actors.some(a => a.personaId === inv.proposerId) || !validConsent(inv, inv.proposerId)) return null;
      const window = args.decision === 'reschedule'
        ? args.timeWindow
        : { startAt: inv.startAt, endAt: inv.endAt };
      if ((args.decision === 'accept' || args.decision === 'reschedule') &&
          (window.startAt < clock() || timeConflict(c.personaId, window.startAt, window.endAt, inv.invitationId))) {
        return { rejected: 'CONFLICT' };
      }
      if (args.decision==='accept' && timeConflict(inv.proposerId,window.startAt,window.endAt,inv.invitationId)) {
        return {rejected:'CONFLICT'};
      }
      return { kind: 'respond', inv };
    }
    if (name === 'startJoint') {
      const inv = findInvitationByRef(c, s, args.invitationRef);
      if (!inv) return null;
      const latest = latestInvitationRevision(inv.invitationId);
      if (!latest || inv.revision !== latest.revision || inv.state === 'superseded') return { rejected: 'STALE_VERSION' };
      if (inv.state !== 'accepted' || !inv.acceptedByProposer || !inv.acceptedByRecipient) return null;
      if (!validConsent(inv, inv.proposerId) || !validConsent(inv, inv.recipientId)) return null;
      const at = clock();
      if (at < inv.startAt || at >= inv.endAt) return null;
      const existing = get('SELECT * FROM joint_activities WHERE invitationId=? AND invitationRevision=?', inv.invitationId, inv.revision);
      if (existing) return null;
      if (s.actor.place !== inv.placeId) return null;
      const otherId = inv.proposerId === c.personaId ? inv.recipientId : inv.proposerId;
      const otherActor = (s.actors ?? visibleActors(c, s)).find(a => a.personaId === otherId);
      if (timeConflict(c.personaId, inv.startAt, inv.endAt, inv.invitationId) ||
          timeConflict(otherId, inv.startAt, inv.endAt, inv.invitationId)) return { rejected: 'CONFLICT' };
      if (participating(c.personaId) || participating(otherId) || (hasMat() && get(`SELECT 1 FROM mat_activities
        WHERE personaId IN (?,?) AND status='active' LIMIT 1`,c.personaId,otherId))) return null;
      if (!otherActor || isSleeping(c.personaId) || isSleeping(otherId) || (person && !person(otherId)?.enabled)) return null;
      if (inv.goalKind === 'item') {
        let itemId = null;
        try {
          itemId = JSON.parse(inv.goalData)?.itemId ?? null;
        } catch {
          return null;
        }
        if (!itemId || !get('SELECT 1 FROM world_entities WHERE id=? AND (placeId=? OR holderId IN (?,?))',
          itemId, inv.placeId, inv.proposerId, inv.recipientId)) {
          return null;
        }
      }
      return { kind: 'startJoint', inv, otherId };
    }
    if (name === 'leaveJoint') {
      const rows = all(`SELECT ja.*, jp.joinedAt ${liveJoint} ORDER BY ja.startAt LIMIT ?`, c.personaId, clock(), LIMIT);
      const match = rows.find(ja => actRef(c, ja) === args.activityRef);
      if (!match || match.endAt <= clock()) return null;
      return { kind: 'leaveJoint', ja: match };
    }
    return null;
  }

  function applyListen(c, target, s) {
    const at = clock();
    const viewer = actorState(c.personaId);
    const meta = placeMeta(target.placeId);
    const here = placeMeta(s.actor.place);
    const audible = !isSleeping(c.personaId) && !viewer.soundproofed &&
      ![meta.acoustic, here.acoustic].some(a => a === 'soundproof' || a === 'silent') &&
      (target.local || (residentSurvey(db)?.adjacentHearing !== false && !meta.isPrivate && !here.isPrivate && viewer.isolatedZone === null));
    // Missing historical eligibility (including pre-upgrade speech) grants nothing.
    const speeches = audible ? all(`SELECT sp.text,sp.speakerId,sp.occurredAt,h.muffled
      FROM social_speeches sp JOIN social_hearing h USING(eventId)
      WHERE ${roleSpeechSQL(db)} AND sp.placeId=? AND sp.occurredAt BETWEEN ? AND ? AND sp.isolatedZone IS ?
        AND h.listenerId=? AND h.permissionVersion=? AND h.listenerPlace=?
      ORDER BY sp.occurredAt DESC, sp.rowid DESC LIMIT 8`, target.placeId, Math.max(0, at - LISTEN_WINDOW), at,
      viewer.isolatedZone, c.personaId, c.permissionVersion, s.actor.place) : [];
    const sounds = speeches.map(sp => {
      const muffled = !!sp.muffled || !target.local || meta.acoustic === 'muffled';
      return { text: sp.text, muffled, occurredAt: sp.occurredAt,
        ...(muffled ? {} : { speaker: displayNameOf(sp.speakerId) }) };
    });
    return { visible: { status: 'listened', source: 'world', scope: 'local', observedAt: at,
      place: target.placeName, audible, sounds } };
  }

  function freezeHearing(eventId, speaker, target, s, views) {
    const remember = (id, place, muffled) => {
      const listener = person?.(id);
      if (listener?.enabled) run('INSERT INTO social_hearing VALUES(?,?,?,?,?)',
        eventId, id, listener.permissionVersion, place, +muffled);
    };
    for (const v of views) {
      if (v.visible.status === 'heard') remember(v.recipientRef, s.actor.place, v.visible.muffled);
    }
    // Directional listening is optional. It never creates an automatic delivery or wake.
    if (target.meta.isPrivate || speaker.isolatedZone !== null || speaker.soundproofed ||
        residentSurvey(db)?.adjacentHearing === false) return;
    const adjacent = all(`SELECT a.id, a.place FROM world_edges e JOIN world_actors a ON a.place=e.src
      JOIN world_place_meta m ON m.placeId=a.place
      WHERE e.dst=? AND ${residentSQL(db,'a.id')} AND m.isPrivate=0 AND m.acoustic IN ('open','muffled') ORDER BY a.id LIMIT ?`, s.actor.place, LIMIT + 1);
    if (adjacent.length > LIMIT) return;
    for (const a of adjacent) {
      if (canHear(speaker, actorState(a.id), target.meta, a.id)) remember(a.id, a.place, true);
    }
  }

  function apply(c, call, target, receiptId, s) {
    writing();
    if (target?.rejected) {
      return { visible: { status: 'rejected', reasonCode: target.rejected, ...(target.reasonHint && {reasonHint:target.reasonHint}) }, eventIds: [], evidenceIds: [] };
    }
    const { name, args } = call;
    if (name === 'listen') return applyListen(c, target, s);

    const at = clock();
    if (name === 'say') {
      const speakerState = actorState(c.personaId);
      const speakerName = displayNameOf(c.personaId);
      const residentId = target.target?.actorId;
      const speakerVisible = {
        status: 'committed',
        action: 'say',
        place: s.actor.name,
        text: args.text,
        ...(target.target && { target: target.target.name }),
      };
      const listenerRows = all(`SELECT a.id personaId, coalesce(st.occluded,0) occluded,
        coalesce(st.soundproofed,0) soundproofed, st.isolatedZone, coalesce(st.asleep,0) asleep
        FROM world_actors a LEFT JOIN social_actor_state st ON st.personaId=a.id
        WHERE a.place=? AND a.id<>? AND ${residentSQL(db,'a.id')} ORDER BY a.id LIMIT ?`, s.actor.place, c.personaId, LIMIT);
      const views = [{ recipientRef: c.personaId, peerId: target.target?.personaId, purpose: 'memory', visible: speakerVisible }];
      const visibleHearingPeers = [];
      for (const l of listenerRows) {
        let heard = canHear(speakerState, l, target.meta, l.personaId);
        if (!heard && target.target?.personaId === l.personaId && !l.asleep &&
            !speakerState.soundproofed && !l.soundproofed &&
            !['soundproof', 'silent'].includes(target.meta.acoustic) &&
            (speakerState.isolatedZone ?? null) === (l.isolatedZone ?? null) &&
            isSleeping(l.personaId)) {
          heard = !!body?.wakeBySpeech?.(l.personaId, c, receiptId, at);
        }
        if (!heard) continue;
        if (!l.occluded && !l.asleep && canSee(speakerState, l)) {
          visibleHearingPeers.push(l.personaId);
        }
        views.push({
          recipientRef: l.personaId, peerId: residentId ? undefined : c.personaId,
          purpose: 'memory',
          visible: {
            status: 'heard',
            speaker: speakerName,
            place: s.actor.name,
            text: args.text,
            muffled: target.meta.acoustic === 'muffled',
            directed: target.target ? l.personaId === target.target.personaId : false,
          },
        });
      }
      if (!target.target && visibleHearingPeers.length === 1) {
        views[0].peerId = visibleHearingPeers[0];
      }
      const { eventId, evidenceId } = emit(c, receiptId, 'social.spoken', ['social.spoken', c.personaId], speakerVisible, views, at);
      run('INSERT INTO social_speeches VALUES(?,?,?,?,?,?,?,?,?)',
        eventId, receiptId, s.actor.place, c.personaId, residentId ?? target.target?.personaId ?? null, args.text,
        speakerState.isolatedZone ?? null, speakerState.soundproofed, at);
      freezeHearing(eventId, speakerState, target, s, views);
      isolatedHearing(db,eventId);
      if (residentId) {
        // Presence may expire or be revoked even after the second resolution.
        beforeCommit(db, () => {
          const current = visibleResident(c, s);
          return current?.addressable && current.targetRef === args.targetRef;
        });
      }
      return { visible: speakerVisible, eventIds: [eventId], evidenceIds: [evidenceId] };
    }

    if (name === 'invite') {
      const w = args.timeWindow;
      const isReschedule = target.kind === 'invite_reschedule';
      const invitationId = isReschedule ? target.inv.invitationId : uid();
      const revision = isReschedule ? target.inv.revision + 1 : 1;
      const proposerId = c.personaId;
      const recipientId = target.peer.personaId;
      if (isReschedule) {
        run("UPDATE world_invitations SET state='superseded',updatedAt=? WHERE invitationId=? AND revision=? AND state IN ('open','accepted')",
          at, invitationId, target.inv.revision);
      }
      const eventId = uid();
      const evidenceId = uid();
      const newInv = { invitationId, revision };
      const refOut = invRef(c, newInv);
      const proposerVisible = {
        status: 'committed', operation: 'invite', invitationRef: refOut, revision, state: 'open',
        to: target.peer.name, goal: target.goal.label, timeWindow: w,
        ...(args.text && { text: args.text }),
      };
      const recipientVisible = {
        status: 'received', operation: 'invite', revision, state: 'open',
        from: displayNameOf(proposerId), goal: target.goal.label, timeWindow: w,
        ...(args.text && { text: args.text }),
      };
      const emitted = emit(c, receiptId, 'invitation.changed', ['invitation', invitationId], proposerVisible, [
        { recipientRef: proposerId, peerId: recipientId, purpose: 'memory', visible: proposerVisible },
        { recipientRef: recipientId, peerId: proposerId, purpose: 'memory', visible: recipientVisible },
      ], at, evidenceId);
      run(`INSERT INTO world_invitations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,0,?,?,?,?)`,
        invitationId, revision, proposerId, recipientId, target.goal.placeId, target.goal.kind, target.goal.label,
        JSON.stringify(target.goal.data), w.startAt, w.endAt, args.text ?? null, 'open', receiptId, emitted.eventId, at, at);
      consent(c, invitationId, revision, receiptId);
      return { visible: proposerVisible, invitationRef: refOut, eventIds: [emitted.eventId], evidenceIds: [emitted.evidenceId] };
    }

    if (name === 'respond') {
      const { inv } = target;
      const w = { startAt: inv.startAt, endAt: inv.endAt, timeZone: 'UTC' };
      if (args.decision === 'accept' || args.decision === 'decline') {
        const nextState = args.decision === 'accept' ? 'accepted' : 'declined';
        const changes = run(`UPDATE world_invitations SET state=?,acceptedByRecipient=?,receiptId=?,updatedAt=?
          WHERE invitationId=? AND revision=? AND state='open'`,
          nextState, +(args.decision === 'accept'), receiptId, at, inv.invitationId, inv.revision).changes;
        if (changes !== 1) return { visible: { status: 'rejected', reasonCode: 'STALE_VERSION' }, eventIds: [], evidenceIds: [] };
        if (args.decision === 'accept') consent(c, inv.invitationId, inv.revision, receiptId);
        const refOut = invRef(c, inv);
        const responderVisible = {
          status: 'committed', operation: 'respond', decision: args.decision,
          ...(args.decision === 'accept' ? { invitationRef: refOut } : {}),
          revision: inv.revision, state: nextState, goal: inv.goalLabel, timeWindow: w,
        };
        const proposerVisible = {
          status: 'received', operation: 'respond', decision: args.decision,
          from: displayNameOf(c.personaId), revision: inv.revision, state: nextState, goal: inv.goalLabel, timeWindow: w,
        };
        const emitted = emit(c, receiptId, 'invitation.changed', ['invitation', inv.invitationId], responderVisible, [
          { recipientRef: c.personaId, peerId: inv.proposerId, purpose: 'memory', visible: responderVisible },
          { recipientRef: inv.proposerId, peerId: c.personaId, purpose: 'memory', visible: proposerVisible },
        ], at);
        return { visible: responderVisible, ...(args.decision === 'accept' && { invitationRef: refOut }), eventIds: [emitted.eventId], evidenceIds: [emitted.evidenceId] };
      }
      // reschedule -> supersede current revision and create revision + 1 as open
      const newW = args.timeWindow;
      const changes = run(`UPDATE world_invitations SET state='superseded',updatedAt=?
        WHERE invitationId=? AND revision=? AND state='open'`, at, inv.invitationId, inv.revision).changes;
      if (changes !== 1) return { visible: { status: 'rejected', reasonCode: 'STALE_VERSION' }, eventIds: [], evidenceIds: [] };
      const newRev = inv.revision + 1;
      const newProposer = c.personaId;
      const newRecipient = inv.proposerId;
      const refOut = invRef(c, { invitationId: inv.invitationId, revision: newRev });
      const proposerVisible = {
        status: 'committed', operation: 'respond', decision: 'reschedule',
        invitationRef: refOut, revision: newRev, state: 'open', goal: inv.goalLabel, timeWindow: newW,
      };
      const recipientVisible = {
        status: 'received', operation: 'respond', decision: 'reschedule',
        from: displayNameOf(newProposer), revision: newRev, state: 'open', goal: inv.goalLabel, timeWindow: newW,
      };
      const emitted = emit(c, receiptId, 'invitation.changed', ['invitation', inv.invitationId], proposerVisible, [
        { recipientRef: newProposer, peerId: newRecipient, purpose: 'memory', visible: proposerVisible },
        { recipientRef: newRecipient, peerId: newProposer, purpose: 'memory', visible: recipientVisible },
      ], at);
      run(`INSERT INTO world_invitations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,0,?,?,?,?)`,
        inv.invitationId, newRev, newProposer, newRecipient, inv.placeId, inv.goalKind, inv.goalLabel,
        inv.goalData, newW.startAt, newW.endAt, inv.text, 'open', receiptId, emitted.eventId, at, at);
      consent(c, inv.invitationId, newRev, receiptId);
      return { visible: proposerVisible, invitationRef: refOut, eventIds: [emitted.eventId], evidenceIds: [emitted.evidenceId] };
    }

    if (name === 'startJoint') {
      const { inv, otherId } = target;
      const activityId = uid();
      const w = { startAt: inv.startAt, endAt: inv.endAt, timeZone: 'UTC' };
      const placeName = get('SELECT name FROM world_places WHERE id=?', inv.placeId).name;
      run(`INSERT INTO joint_activities(activityId,invitationId,invitationRevision,placeId,goalLabel,startAt,endAt,
        state,revision,turnId,rootEventId,createdAt,stage) VALUES(?,?,?,?,?,?,?,'active',1,?,?,?,'finish')`,
        activityId, inv.invitationId, inv.revision, inv.placeId, inv.goalLabel, inv.startAt, inv.endAt,
        c.turnId, c.rootEventId, at);
      for (const pid of [inv.proposerId, inv.recipientId]) {
        const granted = run(`INSERT INTO joint_participants(activityId,personaId,joinedAt,state,joinReceiptId,
          invitationRevision,permissionVersion,runtimeGeneration)
          SELECT ?,personaId,?,'active',?,revision,permissionVersion,runtimeGeneration FROM joint_consents
          WHERE invitationId=? AND revision=? AND personaId=?`, activityId, at, receiptId, inv.invitationId, inv.revision, pid);
        if (granted.changes !== 1) throw Error('MISSING_JOINT_CONSENT');
      }
      const refOut = actRef(c, { activityId, revision: 1 });
      const startedVisible = {
        status: 'accepted', action: 'startJoint', activityRef: refOut,
        goal: inv.goalLabel, place: placeName, timeWindow: w, state: 'active',
      };
      const eventVisible = { status: 'active', action: 'joint', goal: inv.goalLabel, place: placeName, startAt: inv.startAt, endAt: inv.endAt };
      const emitted = emit(c, receiptId, 'activity.started', ['joint', activityId], eventVisible, [
        { recipientRef: c.personaId, peerId: otherId, purpose: 'memory', visible: eventVisible },
        { recipientRef: otherId, peerId: c.personaId, purpose: 'memory', visible: eventVisible },
      ], at);
      return { visible: startedVisible, activityId, activityRef: refOut, eventIds: [emitted.eventId], evidenceIds: [emitted.evidenceId] };
    }

    if (name === 'leaveJoint') return leave(c, target.ja, receiptId, at);
    return { visible: { status: 'rejected', reasonCode: 'NOT_AVAILABLE' }, eventIds: [], evidenceIds: [] };
  }

  function jointPeer(activityId, personaId) {
    return get('SELECT personaId FROM joint_participants WHERE activityId=? AND personaId<>?', activityId, personaId)?.personaId;
  }

  function leave(c, ja, receiptId, at) {
    const evidenceId = uid();
    const changes = run(`UPDATE joint_participants SET state='left',leftAt=?,leaveReceiptId=?,endEvidenceId=?
      WHERE activityId=? AND personaId=? AND state='active'`, at, receiptId, evidenceId, ja.activityId, c.personaId).changes;
    if (changes !== 1) return { visible: { status: 'rejected', reasonCode: 'NOT_AVAILABLE' }, eventIds: [], evidenceIds: [] };
    const remaining = get("SELECT count(*) n FROM joint_participants WHERE activityId=? AND state='active'", ja.activityId).n;
    if (remaining === 0) {
      run("UPDATE joint_activities SET state='cancelled',stage='closed',endedAt=?,revision=revision+1 WHERE activityId=? AND state='active'", at, ja.activityId);
    }
    const placeName = get('SELECT name FROM world_places WHERE id=?', ja.placeId).name;
    const leaveVisible = {
      status: 'committed', action: 'leaveJoint', goal: ja.goalLabel, place: placeName,
      joinedAt: ja.joinedAt, leftAt: at, state: 'left',
    };
    const eventVisible = {
      status: 'stopped', action: 'joint', goal: ja.goalLabel, place: placeName,
      joinedAt: ja.joinedAt, leftAt: at,
    };
    const emitted = emit(c, receiptId, 'activity.ended', ['joint', ja.activityId, c.personaId], eventVisible, [
      { recipientRef: c.personaId, peerId: jointPeer(ja.activityId, c.personaId), purpose: 'memory', visible: eventVisible },
    ], at, evidenceId);
    run(`UPDATE joint_participants SET endReason='left',endReceiptId=?,endEventId=? WHERE activityId=? AND personaId=?`,
      receiptId, emitted.eventId, ja.activityId, c.personaId);
    return { visible: leaveVisible, eventIds: [emitted.eventId], evidenceIds: [emitted.evidenceId] };
  }

  function leaveOnMove(c, from, receiptId, at) {
    writing();
    const rows = all(`SELECT ja.*, jp.joinedAt ${liveJoint} AND ja.placeId=?
      ORDER BY ja.activityId LIMIT ?`, c.personaId, at, from, LIMIT + 1);
    if (rows.length > LIMIT) throw Error('JOINT_LIMIT');
    return rows.map(ja => leave(c, ja, receiptId, at));
  }

  // G09. Seek by a stable natural key. A broken first page must neither
  // monopolize later pages nor consume the separate joint closeout budget.
  function expireInvitations(tick) {
    const cursor = get('SELECT * FROM social_expiry_cursor WHERE singleton=1');
    const page = after => all(`SELECT endAt,invitationId,revision FROM world_invitations
      WHERE state='open' AND endAt<=? AND (endAt,invitationId,revision)>(?,?,?)
      ORDER BY endAt,invitationId,revision LIMIT ?`, tick, after?.endAt ?? -1,
      after?.invitationId ?? '', after?.revision ?? 0, BATCH);
    let rows = page(cursor);
    if (!rows.length && cursor) rows = page();
    if (!rows.length) return;
    const host = now();
    for (const { invitationId, revision } of rows) {
      const failure = get('SELECT * FROM social_expiry_failures WHERE invitationId=? AND revision=?', invitationId, revision);
      if (failure && (failure.state === 'NEEDS_ATTENTION' || failure.retryAtMs > host)) continue;
      db.exec('SAVEPOINT expire_invitation');
      try {
        run(`UPDATE world_invitations SET state='expired',updatedAt=? WHERE invitationId=? AND revision=?
          AND state='open' AND endAt<=?`, tick, invitationId, revision, tick);
        if (failure) run("UPDATE social_expiry_failures SET state='resolved' WHERE invitationId=? AND revision=?", invitationId, revision);
      } catch {
        db.exec('ROLLBACK TO expire_invitation');
        const attempts = (failure?.attempts ?? 0) + 1;
        run(`INSERT INTO social_expiry_failures VALUES(?,?,?,?,?) ON CONFLICT(invitationId,revision) DO UPDATE SET
          attempts=excluded.attempts,retryAtMs=excluded.retryAtMs,state=excluded.state`,
          invitationId, revision, attempts, host + retryMs(attempts), attempts >= MAX_ATTEMPTS ? 'NEEDS_ATTENTION' : 'retry');
      }
      db.exec('RELEASE expire_invitation');
    }
    const last = rows.at(-1);
    if (!cursor || cursor.endAt !== last.endAt || cursor.invitationId !== last.invitationId || cursor.revision !== last.revision) {
      run('INSERT OR REPLACE INTO social_expiry_cursor VALUES(1,?,?,?)', last.endAt, last.invitationId, last.revision);
    }
  }

  function settleParticipant(ja, inv, p) {
    const { activityId, invitationRevision, placeId, endAt } = ja;
    const { personaId, permissionVersion, runtimeGeneration, joinedAt } = p;
    const cutoff = get(`SELECT revokedAt FROM joint_revocations WHERE personaId=? AND permissionVersion=? AND runtimeGeneration=?`,
      personaId, permissionVersion, runtimeGeneration);
    const granted = ja.stage === 'finish' && inv?.state === 'accepted' && inv.acceptedByProposer && inv.acceptedByRecipient &&
      inv.placeId === placeId && inv.endAt === endAt && [inv.proposerId,inv.recipientId].includes(personaId) &&
      p.invitationRevision === invitationRevision && joinedAt === ja.createdAt && joinedAt >= inv.startAt && joinedAt < endAt &&
      permissionVersion !== null && runtimeGeneration !== null;
    const current = person?.(personaId);
    const receiptId = uid();
    if (!granted || cutoff || !current?.enabled || current.permissionVersion !== permissionVersion ||
        current.runtimeGeneration !== runtimeGeneration || !validConsent(inv, personaId)) {
      // Release only. A missing historic cutoff is unknown, never the deadline.
      const leftAt = cutoff && cutoff.revokedAt >= joinedAt && cutoff.revokedAt <= endAt ? cutoff.revokedAt : null;
      run(`UPDATE joint_participants SET state='left',leftAt=?,endReceiptId=?,endReason=?
        WHERE activityId=? AND personaId=? AND state='active'`, leftAt, receiptId,
        granted ? 'authorization_changed' : 'missing_grant', activityId, personaId);
      return false;
    }
    const visible = { status: 'completed', action: 'joint', goal: ja.goalLabel,
      place: get('SELECT name FROM world_places WHERE id=?', placeId).name, joinedAt, endedAt: endAt };
    const origin = { personaId, permissionVersion, runtimeGeneration, turnId: ja.turnId, rootEventId: ja.rootEventId };
    const { eventId, evidenceId } = emit(origin, receiptId, 'activity.ended', ['joint', activityId, personaId], visible, [
      { recipientRef: personaId, peerId: jointPeer(activityId, personaId), purpose: 'memory', visible },
    ], endAt);
    const done = run(`UPDATE joint_participants SET state='completed',endReason='completed',endReceiptId=?,endEventId=?,endEvidenceId=?
      WHERE activityId=? AND personaId=? AND state='active'`, receiptId, eventId, evidenceId, activityId, personaId);
    if (!done.changes) throw Error('STALE_JOINT');
    return true;
  }

  // G06. One pre-reserved closeout per activity. Charge before publication so
  // rollback and process exit cannot restore an attempt. Never reuse a turn lease.
  function closeJoint(key, tick) {
    const { activityId, revision, stage } = key;
    const current = () => get(`SELECT * FROM joint_activities WHERE activityId=? AND revision=? AND stage=?
      AND state='active' AND endAt<=?`, activityId, revision, stage, tick);
    const lease = write(() => {
      const ja = current(), host = now();
      if (!ja || clock() !== tick || ja.untilMs > host) return;
      if (ja.attempts >= MAX_ATTEMPTS) {
        run("UPDATE joint_activities SET stage='NEEDS_ATTENTION',lease=NULL,untilMs=0 WHERE activityId=?", activityId);
        return;
      }
      const token = uid();
      run('UPDATE joint_activities SET attempts=attempts+1,lease=?,untilMs=? WHERE activityId=?', token, host + LEASE_MS, activityId);
      return token;
    });
    if (!lease) return 0;
    try {
      return write(() => {
        const ja = current();
        if (!ja || ja.lease !== lease) return 0;
        if (now() >= ja.untilMs || clock() !== tick) throw Error('STALE_JOINT');
        const inv = get('SELECT * FROM world_invitations WHERE invitationId=? AND revision=?', ja.invitationId, ja.invitationRevision);
        const participants = all(`SELECT * FROM joint_participants WHERE activityId=? AND state='active' ORDER BY personaId LIMIT 3`, activityId);
        if (participants.length > 2) throw Error('JOINT_LIMIT');
        let completed = 0;
        for (const p of participants) completed += +settleParticipant(ja, inv, p);
        const changed = run(`UPDATE joint_activities SET state=?,endedAt=endAt,revision=revision+1,stage='closed',lease=NULL,untilMs=0
          WHERE activityId=? AND revision=? AND stage=? AND lease=? AND state='active'`,
          completed ? 'completed' : 'cancelled', activityId, revision, stage, lease);
        if (!changed.changes || now() >= ja.untilMs || clock() !== tick) throw Error('STALE_JOINT');
        return +(completed > 0);
      });
    } catch {
      // Only the holder can retire the attempt. The original participants and
      // facts roll back together, while independent due activities continue.
      write(() => {
        const ja = current();
        if (ja?.lease !== lease) return;
        const terminal = ja.attempts >= MAX_ATTEMPTS;
        run(`UPDATE joint_activities SET stage=?,lease=NULL,untilMs=? WHERE activityId=? AND lease=?`,
          terminal ? 'NEEDS_ATTENTION' : stage, terminal ? 0 : now() + retryMs(ja.attempts), activityId, lease);
      });
      return 0;
    }
  }

  function advance(tick = clock()) {
    if (!Number.isSafeInteger(tick) || tick < 0) throw new Error('INVALID_WORLD_TIME');
    if (clock() !== tick) return 0;
    const due = all(`SELECT activityId,revision,stage FROM joint_activities WHERE state='active' AND stage IN ('finish','legacy')
      AND endAt<=? AND untilMs<=? ORDER BY endAt,activityId LIMIT ?`, tick, now(), BATCH);
    if (due.length && db.isTransaction) throw Error('OUTSIDE_TRANSACTION_REQUIRED');
    let completed = 0;
    for (const key of due) completed += closeJoint(key, tick);
    write(() => { if (clock() === tick) expireInvitations(tick); });
    return completed;
  }

  // I11 closes participation; this is not an I05 leaveJoint decision.
  function depart({personaId,sourceTick,transferId}) {
    writing();
    for (const {activityId} of all("SELECT activityId FROM joint_participants WHERE personaId=? AND state='active'",personaId)) {
      run(`UPDATE joint_participants SET state='left',leftAt=?,leaveReceiptId=?,endReason='left',endReceiptId=?
        WHERE activityId=? AND personaId=? AND state='active'`,sourceTick,transferId,transferId,activityId,personaId);
      run(`UPDATE joint_activities SET state='cancelled',stage='closed',endedAt=?,revision=revision+1
        WHERE activityId=? AND state='active' AND NOT EXISTS(SELECT 1 FROM joint_participants WHERE activityId=? AND state='active')`,sourceTick,activityId,activityId);
    }
    run(`UPDATE world_invitations SET state='expired',updatedAt=? WHERE (proposerId=? OR recipientId=?)
      AND state IN ('open','accepted')`,sourceTick,personaId,personaId);
    run('UPDATE social_actor_state SET asleep=0,occluded=0,soundproofed=0,isolatedZone=NULL WHERE personaId=?',personaId);
  }
  return {
    depart,seed,
    setPlaceMeta,
    setActorState,
    leaveOnMove,
    participating,
    relationPeer: (eventId, personaId) => get('SELECT peerId FROM social_event_peers WHERE eventId=? AND personaId=?',
      eventId, personaId)?.peerId,
    visibleActors,
    visibleResident,
    visibleInvitations,
    visibleJointActivities,
    resolve,
    apply,
    advance,
    // Only the current receipt can offer a reconsideration. A replaced or
    // already answered invitation remains an experience in the original stream.
    currentInvitation: eventId => !!get(`SELECT 1 FROM facts f JOIN world_invitations i USING(receiptId)
      WHERE f.eventId=? AND f.kind='invitation.changed' AND i.state IN ('open','accepted','declined') AND i.endAt>?
      AND NOT EXISTS(SELECT 1 FROM world_invitations n WHERE n.invitationId=i.invitationId AND n.revision>i.revision)`,eventId,clock()),
    invitationOf: (invitationId, revision) => get('SELECT * FROM world_invitations WHERE invitationId=? AND revision=?', invitationId, revision),
    jointOf: activityId => ({
      activity: get('SELECT * FROM joint_activities WHERE activityId=?', activityId),
      participants: all('SELECT * FROM joint_participants WHERE activityId=? ORDER BY personaId', activityId),
    }),
  };
}
