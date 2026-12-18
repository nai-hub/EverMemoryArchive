import { randomUUID as uid } from 'node:crypto';

// World and personal storage share a consistency domain, not an authority.
export function delivery({db,tx,person,worldInstanceId,ingest,scopeOf}) {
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
  const key = d => [d.eventId,d.consumerId,d.recipientRef,d.purpose];
  const where = 'eventId=? AND consumerId=? AND recipientRef=? AND purpose=?';
  const isPublicEnv = e => (e.type === 'environment.applied' || e.type === 'environment.expired') &&
    e.visibilityRef === 'public' && e.personaId == null;
  const isWorldShared = e => e.worldShared === true &&
    (['social.spoken', 'invitation.changed'].includes(e.type) ||
      (['activity.started', 'activity.ended'].includes(e.type) && e.visible?.action === 'joint'));
  function publish(e,views=[{recipientRef:e.personaId,purpose:'memory',visible:e.visible}]) {
    if (!db.isTransaction || e.worldInstanceId !== worldInstanceId || !Array.isArray(views) ||
        (!views.length && !isPublicEnv(e))) throw Error('INVALID_FACT');
    const stream = e.streamId ?? e.eventId;
    const sequence = e.seq ?? 1;
    if (!Number.isSafeInteger(sequence) || sequence<1) throw Error('INVALID_SEQUENCE');
    db.prepare('INSERT INTO facts VALUES(NULL,?,?,?,?,?,?,?,?,?,?)').run(e.eventId,e.receiptId,e.type,e.occurredAt,
      e.turnId,e.rootEventId,e.schemaVersion ?? 0,uid(),stream,sequence);
    const scoped = scopeOf ? scopeOf(e.turnId) : e;
    const binding = isWorldShared(e)
      ? (scoped ? { sessionId: '', bindingVersion: 0 } : null)
      : (scoped ?? (isPublicEnv(e) && e.sessionId == null && e.bindingVersion == null
        ? { sessionId: '', bindingVersion: 0 } : null));
    if (!binding) throw Error('MISSING_SCOPE');
    db.prepare('INSERT INTO fact_scope VALUES(?,?,?)').run(e.eventId,binding.sessionId??'',binding.bindingVersion??0);
    for (const v of views) {
      const p = person(v.recipientRef);
      if (!p?.enabled || !['memory','view'].includes(v.purpose)) throw Error('INVALID_AUDIENCE');
      const visible = JSON.stringify(v.visible,(k,value) => /Ref$/.test(k) ? undefined : value);
      db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'personal',?,?,?,?)`).run(e.eventId,v.recipientRef,v.purpose,p.permissionVersion,visible);
    }
  }
  function batch() {
    return db.prepare(`SELECT eventId,consumerId,recipientRef,purpose,deliveryVersion FROM outbox
      WHERE state='pending' ORDER BY rowid LIMIT 32`).all();
  }
  function consume(d) {
    return tx(() => {
      const row = db.prepare(`SELECT * FROM outbox JOIN facts USING(eventId) WHERE ${where}`).get(...key(d));
      if (!row || row.deliveryVersion !== d.deliveryVersion || row.state === 'NEEDS_ATTENTION') return null;
      const ack = {eventId:d.eventId,consumerId:d.consumerId,recipientRef:d.recipientRef,purpose:d.purpose,
        deliveryVersion:d.deliveryVersion,cursor:row.seq};
      const known = db.prepare(`SELECT commitRef FROM inbox WHERE ${where}`).get(...key(d));
      if (known) return {...ack,commitRef:known.commitRef};
      const prior = db.prepare(`SELECT count(*) n FROM facts WHERE streamId=? AND streamSeq<? AND schemaVersion=1`)
        .get(row.streamId,row.streamSeq);
      const gap = db.prepare(`SELECT o.state FROM facts f JOIN outbox o USING(eventId) WHERE f.streamId=? AND f.streamSeq<?
        AND consumerId=? AND recipientRef=? AND purpose=? AND state!='confirmed' ORDER BY f.streamSeq LIMIT 1`)
        .get(row.streamId,row.streamSeq,d.consumerId,d.recipientRef,d.purpose);
      if (gap?.state === 'pending' && row.schemaVersion === 1 && prior.n === row.streamSeq-1) return null;
      if (row.schemaVersion !== 1 || prior.n !== row.streamSeq-1 || gap) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      const binding=db.prepare('SELECT sessionId,bindingVersion FROM fact_scope WHERE eventId=?').get(d.eventId);
      const source=scopeOf?.(row.turnId);
      const envPublic=!source && ['environment.applied','environment.expired'].includes(row.kind) &&
        binding?.sessionId==='' && binding?.bindingVersion===0;
      const worldShared = !!source && binding?.sessionId === '' && binding?.bindingVersion === 0 &&
        (['social.spoken', 'invitation.changed'].includes(row.kind) ||
          (['activity.started', 'activity.ended'].includes(row.kind) && JSON.parse(row.payload)?.action === 'joint'));
      if (!binding || (scopeOf && !envPublic && !worldShared && (!source || (source.sessionId??'')!==binding.sessionId ||
          (source.bindingVersion??0)!==binding.bindingVersion))) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      const p = person(d.recipientRef);
      const filtered = !p?.enabled || p.permissionVersion !== row.permissionVersion;
      const commitRef = uid();
      db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,?)').run(...key(d),commitRef,row.seq,+filtered);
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
    return tx(() => !!db.prepare(`UPDATE outbox SET state='confirmed' WHERE ${where} AND deliveryVersion=?
      AND EXISTS (SELECT 1 FROM inbox WHERE ${where} AND commitRef=? AND cursor=?)`)
      .run(...key(d),d.deliveryVersion,...key(d),d.commitRef,d.cursor).changes);
  }
  function renew(d) {
    return tx(() => !!db.prepare(`UPDATE outbox SET deliveryVersion=deliveryVersion+1 WHERE ${where}
      AND state='pending' AND deliveryVersion=?`).run(...key(d),d.deliveryVersion).changes);
  }
  function drain() {
    const pending = batch();
    for (const d of pending) {
      try {
        const ack = consume(d);
        if (ack && !confirm(ack)) throw Error('ACK_NOT_COMMITTED');
      } catch {
        tx(() => db.prepare(`UPDATE outbox SET attempts=attempts+1,
          state=CASE WHEN attempts>=2 THEN 'NEEDS_ATTENTION' ELSE state END
          WHERE ${where} AND state='pending' AND deliveryVersion=?`).run(...key(d),d.deliveryVersion));
      }
    }
    return pending.length;
  }
  function memories(personaId) {
    const p = person(personaId);
    if (!p?.enabled) return [];
    return db.prepare(`SELECT source,description,occurredAt,eventId FROM experiences JOIN inbox USING(commitRef)
      JOIN facts USING(eventId) WHERE EXISTS(SELECT 1 FROM fact_scope s WHERE s.eventId=facts.eventId AND s.sessionId='' AND s.bindingVersion=0) AND personaId=? AND permissionVersion=? ORDER BY seq DESC LIMIT 8`)
      .all(personaId,p.permissionVersion).map(r => ({...r,description:JSON.parse(r.description)}));
  }
  return {publish,batch,consume,confirm,renew,drain,memories};
}
