import {cleanupLedger,guardedLocal} from './cleanup.mjs';
import {digest,sessionKey} from './runtime.mjs';
import {scheduleIndex} from './plan-schedule.mjs';
import { randomUUID as uid } from 'node:crypto';

function construction(db,world,eventId) {
  let b=db.prepare(`SELECT requestId,payloadDigest,version,receiptId,at FROM town_builds JOIN ema_store
    WHERE singleton=1 AND world_instance_id=? AND source='I11' AND eventId=?`).get(world,eventId);
  if (!b && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_place_connections'").get()) {
    b=db.prepare(`SELECT requestId,payloadDigest,version,receiptId,at FROM town_place_connections JOIN ema_store
      WHERE singleton=1 AND world_instance_id=? AND eventId=?`).get(world,eventId);
  }
  if (!b && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_entity_removals'").get()) {
    b=db.prepare(`SELECT requestId,payloadDigest,version,receiptId,at FROM town_entity_removals JOIN ema_store
      WHERE singleton=1 AND world_instance_id=? AND eventId=?`).get(world,eventId);
  }
  if (!b) throw Error('INVALID_MANAGEMENT_SOURCE');
  return {...b,root:digest(['I11',world,b.requestId,b.version,b.payloadDigest])};
}

// Only the management ledger supplies the source. There is no persona turn.
export function publishConstruction(db,world,eventId) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const b=construction(db,world,eventId);
  db.prepare(`INSERT INTO facts VALUES(NULL,?,?,'construction.created',?,'',?,1,?,?,1)`)
    .run(eventId,b.receiptId,b.at,b.root,uid(),eventId);
  db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId);
  db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
    VALUES(?,'world-map',?,'view',0,'{}')`).run(eventId,world);
}

// World and personal storage share a consistency domain, not an authority.
export function delivery({db,tx,now,person,worldInstanceId,ingest,scopeOf}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS facts(seq INTEGER PRIMARY KEY AUTOINCREMENT,eventId TEXT UNIQUE NOT NULL,
      receiptId TEXT NOT NULL,kind TEXT NOT NULL,occurredAt INTEGER NOT NULL,turnId TEXT NOT NULL,
      rootEventId TEXT NOT NULL,schemaVersion INTEGER NOT NULL,visibilityRef TEXT UNIQUE NOT NULL,
      streamId TEXT NOT NULL, streamSeq INTEGER NOT NULL, UNIQUE(streamId,streamSeq));
    CREATE TABLE IF NOT EXISTS fact_scope(eventId TEXT PRIMARY KEY REFERENCES facts(eventId),sessionId TEXT NOT NULL,bindingVersion INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox(eventId TEXT REFERENCES facts(eventId), consumerId TEXT,
      recipientRef TEXT,purpose TEXT,permissionVersion INTEGER NOT NULL,payload TEXT NOT NULL,
      deliveryVersion INTEGER NOT NULL DEFAULT 1,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER DEFAULT 0,
      PRIMARY KEY(eventId,consumerId,recipientRef,purpose));
    CREATE INDEX IF NOT EXISTS outbox_state ON outbox(state);
    CREATE TABLE IF NOT EXISTS inbox(eventId TEXT, consumerId TEXT, recipientRef TEXT, purpose TEXT,
      commitRef TEXT UNIQUE NOT NULL, cursor INTEGER NOT NULL, filtered INTEGER NOT NULL,
      PRIMARY KEY(eventId,consumerId,recipientRef,purpose),
      FOREIGN KEY(eventId,consumerId,recipientRef,purpose) REFERENCES outbox);
    CREATE TABLE IF NOT EXISTS experiences(commitRef TEXT PRIMARY KEY REFERENCES inbox(commitRef),
      personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,source TEXT NOT NULL,description TEXT NOT NULL);
  `);
  cleanupLedger(db);
  const schedule=scheduleIndex(db);
  db.exec(`CREATE TABLE IF NOT EXISTS delivery_claim(eventId TEXT,consumerId TEXT,recipientRef TEXT,purpose TEXT,
      version INTEGER NOT NULL,token TEXT NOT NULL,untilMs INTEGER NOT NULL,
      PRIMARY KEY(eventId,consumerId,recipientRef,purpose),
      FOREIGN KEY(eventId,consumerId,recipientRef,purpose) REFERENCES outbox) STRICT;
    CREATE TABLE IF NOT EXISTS delivery_filter(commitRef TEXT PRIMARY KEY REFERENCES inbox(commitRef),reason TEXT NOT NULL) STRICT`);
  const key = d => [d.eventId,d.consumerId,d.recipientRef,d.purpose];
  const where = 'eventId=? AND consumerId=? AND recipientRef=? AND purpose=?';
  const isPublicEnv = e => ['environment.applied', 'environment.expired', 'object.changed'].includes(e.type) &&
    e.visibilityRef === 'public' && e.personaId == null;
  const isPublicRoomSession = (sessionId, bindingVersion) =>
    typeof sessionId === 'string' && sessionId.length > 0 &&
    Number.isSafeInteger(bindingVersion) && bindingVersion > 0 &&
    sessionId === sessionKey({
      channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner',
      scope: 'public', senderRef: 'owner', externalConversationRef: 'public',
      audienceRef: 'members', bindingVersion,
    });
  const isPublicRoomEvent = e => e.publicRoom === true && e.type === 'message.received' &&
    e.turnId === '' && isPublicRoomSession(e.sessionId, e.bindingVersion);
  const isWorldShared = e => e.worldShared === true &&
    (['social.spoken', 'invitation.changed'].includes(e.type) ||
      (['activity.started', 'activity.ended'].includes(e.type) && e.visible?.action === 'joint'));
  function publish(e,views=[{recipientRef:e.personaId,purpose:'memory',visible:e.visible}]) {
    if (!db.isTransaction || e.worldInstanceId !== worldInstanceId || !Array.isArray(views) ||
        (!views.length && !isPublicEnv(e))) throw Error('INVALID_FACT');
    const stream = e.streamId ?? e.eventId;
    const sequence = e.seq ?? 1;
    if (!Number.isSafeInteger(sequence) || sequence<1) throw Error('INVALID_SEQUENCE');
    if(db.prepare('INSERT INTO facts VALUES(NULL,?,?,?,?,?,?,?,?,?,?)').run(e.eventId,e.receiptId,e.type,e.occurredAt,
      e.turnId,e.rootEventId,e.schemaVersion ?? 0,uid(),stream,sequence).changes!==1) throw Error('MISSING_FACT');
    const scoped = scopeOf ? scopeOf(e.turnId) : e;
    const binding = isWorldShared(e)
      ? (scoped ? { sessionId: '', bindingVersion: 0 } : null)
      : (scoped ?? (isPublicEnv(e) && e.sessionId == null && e.bindingVersion == null
        ? { sessionId: '', bindingVersion: 0 }
        : (isPublicRoomEvent(e) ? { sessionId: e.sessionId, bindingVersion: e.bindingVersion } : null)));
    if (!binding) throw Error('MISSING_SCOPE');
    if(db.prepare('INSERT INTO fact_scope VALUES(?,?,?)').run(e.eventId,binding.sessionId??'',binding.bindingVersion??0).changes!==1) throw Error('MISSING_SCOPE');
    for (const v of views) {
      const p = person(v.recipientRef);
      if (!p?.enabled || !['memory','view'].includes(v.purpose)) throw Error('INVALID_AUDIENCE');
      const visible = JSON.stringify(v.visible,(k,value) => /Ref$/.test(k) ? undefined : value);
      if(db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'personal',?,?,?,?)`).run(e.eventId,v.recipientRef,v.purpose,p.permissionVersion,visible).changes!==1) throw Error('MISSING_DELIVERY');
    }
    if (e.type==='plan.changed' && e.streamId && e.seq) {
      db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'schedule',?,'due',0,?)`).run(e.eventId,worldInstanceId,JSON.stringify({itemId:stream,revision:sequence}));
    }
  }
  const failureKey=alias=>`json_array(${alias}.eventId,${alias}.consumerId,${alias}.recipientRef,${alias}.purpose)`;
  function batch(personaId=null,through=null) {
    // A gap is a durable wait for evidence. It consumes no attempt and
    // cannot fill a page with descendants of the same missing predecessor.
    const t=now();
    return db.prepare(`SELECT o.eventId,o.consumerId,o.recipientRef,o.purpose,o.deliveryVersion
      FROM outbox o JOIN facts f USING(eventId) LEFT JOIN delivery_claim c USING(eventId,consumerId,recipientRef,purpose)
      LEFT JOIN cleanup_failures b ON b.job='delivery' AND b.source=${failureKey('o')}
      WHERE o.state='pending' AND (? IS NULL OR (o.consumerId='personal' AND o.recipientRef=? AND f.seq<=?)) AND (c.untilMs IS NULL OR c.untilMs<=?) AND
        (b.source IS NULL OR (b.state='retry' AND b.retryAt<=?)) AND
        NOT EXISTS(SELECT 1 FROM facts p JOIN outbox prev USING(eventId)
          LEFT JOIN delivery_claim l USING(eventId,consumerId,recipientRef,purpose)
          LEFT JOIN cleanup_failures x ON x.job='delivery' AND x.source=${failureKey('prev')}
          WHERE p.streamId=f.streamId AND p.streamSeq<f.streamSeq AND prev.state='pending'
            AND prev.consumerId=o.consumerId AND prev.recipientRef=o.recipientRef AND prev.purpose=o.purpose
            AND (l.untilMs>? OR x.state='NEEDS_ATTENTION' OR x.retryAt>?)) AND
        (f.streamSeq=1 OR f.streamSeq-1=(SELECT count(*) FROM facts p WHERE p.streamId=f.streamId AND p.streamSeq<f.streamSeq))
      ORDER BY (SELECT min(k.seq) FROM facts k WHERE k.streamId=f.streamId),f.streamSeq,o.rowid LIMIT 32`).all(personaId,personaId,through,t,t,t,t);
  }
  const lease=d=>db.prepare(`SELECT * FROM delivery_claim WHERE ${where}`).get(...key(d));
  const validLease=(c,d)=>c ? c.token===d.token && c.version===d.deliveryVersion && c.untilMs>now() : !d.token;
  function claim(d) {
    return tx(()=>guardedLocal(db,'delivery',JSON.stringify(key(d)),now(),()=>{
      const t=now(),prior=lease(d);
      if (prior && prior.untilMs>t) return null;
      const token=uid(),v=d.deliveryVersion;
      const row=db.prepare(`UPDATE outbox SET deliveryVersion=deliveryVersion+1,attempts=attempts+?,
        state=CASE WHEN attempts+?>=3 THEN 'NEEDS_ATTENTION' ELSE state END
        WHERE ${where} AND deliveryVersion=? AND state='pending' RETURNING state`)
        .get(+!!prior,+!!prior,...key(d),v);
      if (!row && db.prepare(`SELECT 1 FROM outbox WHERE ${where} AND deliveryVersion=? AND state='pending'`)
          .get(...key(d),v)) throw Error('CLAIM_NOT_COMMITTED');
      if (row?.state!=='pending') {
        if (row && prior) release({...d,token:prior.token});
        return null;
      }
      if (!db.prepare(`INSERT INTO delivery_claim VALUES(?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET
        version=excluded.version,token=excluded.token,untilMs=excluded.untilMs`).run(...key(d),v+1,token,t+3000).changes)
        throw Error('CLAIM_NOT_COMMITTED');
      return {...d,deliveryVersion:v+1,token};
    }));
  }
  function release(d) {
    return db.prepare(`DELETE FROM delivery_claim WHERE ${where} AND token=? AND version=?`)
      .run(...key(d),d.token,d.deliveryVersion).changes;
  }
  function consume(d) {
    return tx(() => {
      const row = db.prepare(`SELECT * FROM outbox JOIN facts USING(eventId) WHERE ${where}`).get(...key(d));
      if (!row || !validLease(lease(d),d) || row.deliveryVersion !== d.deliveryVersion || row.state === 'NEEDS_ATTENTION') return null;
      const ack = {eventId:d.eventId,consumerId:d.consumerId,recipientRef:d.recipientRef,purpose:d.purpose,
        deliveryVersion:d.deliveryVersion,cursor:row.seq,...(d.token && {token:d.token})};
      const known = db.prepare(`SELECT commitRef FROM inbox WHERE ${where}`).get(...key(d));
      if (known) return {...ack,commitRef:known.commitRef};
      const prior = db.prepare(`SELECT count(*) n FROM facts WHERE streamId=? AND streamSeq<? AND schemaVersion=1`)
        .get(row.streamId,row.streamSeq);
      const gap = db.prepare(`SELECT o.state FROM facts f JOIN outbox o USING(eventId) WHERE f.streamId=? AND f.streamSeq<?
        AND consumerId=? AND recipientRef=? AND purpose=? AND state!='confirmed' ORDER BY f.streamSeq LIMIT 1`)
        .get(row.streamId,row.streamSeq,d.consumerId,d.recipientRef,d.purpose);
      if (gap?.state === 'pending' && row.schemaVersion === 1 && prior.n === row.streamSeq-1) return null;
      if (prior.n !== row.streamSeq-1 && !db.prepare(`SELECT 1 FROM facts WHERE streamId=? AND streamSeq<? AND schemaVersion<>1`)
          .get(row.streamId,row.streamSeq)) return null;
      if (row.schemaVersion !== 1 || prior.n !== row.streamSeq-1 || gap) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      const binding=db.prepare('SELECT sessionId,bindingVersion FROM fact_scope WHERE eventId=?').get(d.eventId);
      if (row.consumerId==='world-map') {
        const b=construction(db,worldInstanceId,row.eventId);
        if (row.kind!=='construction.created' || row.purpose!=='view' || row.recipientRef!==worldInstanceId ||
            row.turnId!=='' || row.permissionVersion!==0 || row.rootEventId!==b.root || row.receiptId!==b.receiptId ||
            row.occurredAt!==b.at || binding?.sessionId!=='' || binding.bindingVersion!==0) throw Error('INVALID_MANAGEMENT_SOURCE');
        const commitRef=uid();
        db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,0)').run(...key(d),commitRef,row.seq);
        return {...ack,commitRef};
      }
      const source=scopeOf?.(row.turnId);
      const passage=!source && row.turnId==='' && ['resident.departed','resident.arrived'].includes(row.kind) &&
        binding?.sessionId==='' && binding.bindingVersion===0 &&
        db.prepare(`SELECT 1 FROM town_passages WHERE receipt=? AND eventId=? AND tick=? AND kind=? AND rootEventId=?`)
          .get(row.receiptId,row.eventId,row.occurredAt,row.kind,row.rootEventId);
      const envPublic=!source && ['environment.applied','environment.expired','object.changed'].includes(row.kind) &&
        binding?.sessionId==='' && binding?.bindingVersion===0;
      const roomPublic=!source && row.kind==='message.received' && row.turnId==='' &&
        isPublicRoomSession(binding?.sessionId, binding?.bindingVersion);
      const worldShared = !!source && binding?.sessionId === '' && binding?.bindingVersion === 0 &&
        (['social.spoken', 'invitation.changed'].includes(row.kind) ||
          (['activity.started', 'activity.ended'].includes(row.kind) && JSON.parse(row.payload)?.action === 'joint'));
      if (!binding || (scopeOf && !passage && !envPublic && !roomPublic && !worldShared && (!source || (source.sessionId??'')!==binding.sessionId ||
          (source.bindingVersion??0)!==binding.bindingVersion))) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      if (row.consumerId==='schedule') {
        const {itemId,revision}=JSON.parse(row.payload);
        if (row.kind!=='plan.changed' || row.recipientRef!==worldInstanceId || row.permissionVersion!==0 ||
            row.purpose!=='due' || row.streamId!==itemId || row.streamSeq!==revision) throw Error('INVALID_SCHEDULE');
        schedule.project(itemId,revision);
        const commitRef=uid();
        db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,0)').run(...key(d),commitRef,row.seq);
        return {...ack,commitRef};
      }
      if (row.consumerId!=='personal' || !['view','memory'].includes(row.purpose)) throw Error('INVALID_AUDIENCE');
      const p = person(d.recipientRef);
      const filtered = !p?.enabled || p.permissionVersion !== row.permissionVersion;
      const commitRef = uid();
      db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,?)').run(...key(d),commitRef,row.seq,+filtered);
      if (filtered) db.prepare('INSERT INTO delivery_filter VALUES(?,?)').run(commitRef,!p?.enabled?'DISABLED':'STALE_PERMISSION');
      if (!filtered && d.purpose === 'memory') db.prepare('INSERT INTO experiences VALUES(?,?,?,?,?)')
        .run(commitRef,d.recipientRef,p.permissionVersion,row.kind,row.payload);
      if (!filtered && d.purpose==='memory' && ingest) {
        ingest({...(binding.sessionId && binding),personaId:d.recipientRef,permissionVersion:p.permissionVersion,eventId:d.eventId,
          commitRef,source:row.kind,occurredAt:row.occurredAt,description:JSON.parse(row.payload)});
      }
      return {...ack,commitRef};
    });
  }
  function confirm(d) {
    return tx(() => {
      if (!validLease(lease(d),d)) return false;
      const ok=!!db.prepare(`UPDATE outbox SET state='confirmed' WHERE ${where} AND state<>'NEEDS_ATTENTION' AND deliveryVersion=?
      AND EXISTS (SELECT 1 FROM inbox WHERE ${where} AND commitRef=? AND cursor=?)`)
      .run(...key(d),d.deliveryVersion,...key(d),d.commitRef,d.cursor).changes;
      if (ok && d.token) release(d);
      return ok;
    });
  }
  function renew(d) {
    return tx(() => !lease(d) && !!db.prepare(`UPDATE outbox SET deliveryVersion=deliveryVersion+1 WHERE ${where}
      AND state='pending' AND deliveryVersion=?`).run(...key(d),d.deliveryVersion).changes);
  }
  function drain(personaId=null,through=null) {
    const pending = batch(personaId,through);
    for (const item of pending) {
      const d=claim(item);
      if (!d) continue;
      try {
        const ack = consume(d);
        if (!ack) tx(()=>release(d));
        if (ack && !confirm(ack)) throw Error('ACK_NOT_COMMITTED');
      } catch {
        tx(()=>guardedLocal(db,'delivery',JSON.stringify(key(d)),now(),()=>{
          if (!release(d)) return;
          if (!db.prepare(`UPDATE outbox SET attempts=attempts+1,
          state=CASE WHEN attempts>=2 THEN 'NEEDS_ATTENTION' ELSE state END
          WHERE ${where} AND state='pending' AND deliveryVersion=?`).run(...key(d),d.deliveryVersion).changes)
            throw Error('UNRECORDED_ATTEMPT');
        },1));
      }
    }
    return pending.length;
  }
  // D11/W17. Only already committed personal effects are recoverable here.
  // Keep their original keys and permissions. Never re-run ingest or a wake.
  function repairExperiences(personaId) {
    return tx(()=>{
      const p=person(personaId);
      if (!p?.enabled) return 0;
      const rows=db.prepare(`SELECT i.commitRef,o.permissionVersion,f.kind,o.payload FROM inbox i
        JOIN outbox o USING(eventId,consumerId,recipientRef,purpose) JOIN facts f USING(eventId)
        JOIN fact_scope s USING(eventId) LEFT JOIN experiences x ON x.commitRef=i.commitRef
        WHERE i.recipientRef=? AND i.consumerId='personal' AND i.purpose='memory' AND i.filtered=0
          AND o.permissionVersion=? AND o.state='confirmed' AND s.sessionId='' AND s.bindingVersion=0
          AND x.commitRef IS NULL AND f.schemaVersion=1 ORDER BY f.streamId,f.streamSeq LIMIT 32`)
        .all(personaId,p.permissionVersion);
      for(const r of rows) db.prepare('INSERT INTO experiences VALUES(?,?,?,?,?)')
        .run(r.commitRef,personaId,r.permissionVersion,r.kind,r.payload);
      return rows.length;
    });
  }
  function memories(personaId) {
    const p = person(personaId);
    if (!p?.enabled) return [];
    return db.prepare(`SELECT e.source,e.description,f.occurredAt,f.eventId FROM experiences e JOIN inbox i USING(commitRef)
      JOIN outbox o USING(eventId,consumerId,recipientRef,purpose) JOIN facts f USING(eventId) JOIN fact_scope s USING(eventId)
      WHERE s.sessionId='' AND s.bindingVersion=0 AND i.filtered=0 AND i.cursor=f.seq
        AND o.consumerId='personal' AND o.purpose='memory' AND o.recipientRef=e.personaId AND o.permissionVersion=e.permissionVersion
        AND e.personaId=? AND e.permissionVersion=? AND e.source=f.kind AND e.description=o.payload
      ORDER BY f.occurredAt DESC,f.streamSeq DESC,f.seq DESC LIMIT 8`)
      .all(personaId,p.permissionVersion).map(r => ({...r,description:JSON.parse(r.description)}));
  }
  function residentFact({receipt,eventId,kind,tick,rootEventId},views) {
    if (!db.isTransaction || !['resident.departed','resident.arrived'].includes(kind)) throw Error('INVALID_MANAGEMENT_SOURCE');
    db.prepare(`INSERT INTO facts VALUES(NULL,?,?,?,?,'',?,1,?,?,1)`).run(eventId,receipt,kind,tick,rootEventId,uid(),eventId);
    db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId);
    for (const {recipientRef,visible} of views) {
      const p=person(recipientRef);
      if (p?.enabled) db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'personal',?,'memory',?,?)`).run(eventId,recipientRef,p.permissionVersion,JSON.stringify(visible));
    }
    return db.prepare('SELECT seq FROM facts WHERE eventId=?').get(eventId).seq;
  }
  function cutoff(id,seq) {
    const left=db.prepare(`SELECT 1 FROM outbox o JOIN facts f USING(eventId)
      LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      WHERE o.consumerId='personal' AND o.recipientRef=? AND f.seq<=?
        AND (o.state!='confirmed' OR i.commitRef IS NULL OR i.cursor!=f.seq) LIMIT 1`);
    for (let n=0;n<4 && left.get(id,seq);n++) if (!drain(id,seq)) break;
    return !left.get(id,seq);
  }
  return {residentFact,cutoff,publish,batch,claim,consume,confirm,renew,drain,memories,repairExperiences};
}
