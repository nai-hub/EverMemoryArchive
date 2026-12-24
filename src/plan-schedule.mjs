import {residentSQL} from './residents.mjs';
import {cleanupLedger} from './cleanup.mjs';
import {randomUUID as uid} from 'node:crypto';

// I08 projects keys and times only. A notice cannot authorize execution.
export function scheduleIndex(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schedule_index(
    itemId TEXT PRIMARY KEY,revision INTEGER NOT NULL,startAt INTEGER NOT NULL,state TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS schedule_due ON schedule_index(state,startAt)`);
  function project(itemId,minimum) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const a=db.prepare('SELECT revision,startAt,state FROM appointments WHERE itemId=? AND revision>=?').get(itemId,minimum);
    if (!a) throw Error('MISSING_PLAN');
    return db.prepare(`INSERT INTO schedule_index VALUES(?,?,?,?) ON CONFLICT(itemId) DO UPDATE SET
      revision=excluded.revision,startAt=excluded.startAt,state=excluded.state
      WHERE (revision,startAt,state)<>(excluded.revision,excluded.startAt,excluded.state)`)
      .run(itemId,a.revision,a.startAt,a.state);
  }
  // Bounded repair, also covers pre-I08 appointments. No fabricated events.
  function repair() {
    const rows=db.prepare(`SELECT a.itemId,a.revision FROM appointments a LEFT JOIN schedule_index i USING(itemId)
      WHERE i.itemId IS NULL OR (i.revision,i.startAt,i.state)<>(a.revision,a.startAt,a.state)
      ORDER BY a.rowid LIMIT 32`).all();
    for(const a of rows) project(a.itemId,a.revision);
    return rows.length;
  }
  return {project,repair};
}

// The scheduler owns only its projection, the time-limited dispatch and the
// I02 opportunity. The kernel rechecks the exact plan revision before action.
export function planSchedule({db,tx,clock,now,person,rootAvailable,reminderTarget,reminderDelivery,validReminder}) {
  const index=scheduleIndex(db);
  const cleanup=cleanupLedger(db);
  // Pre-upgrade entries and previously confirmed notices may need rebuilding.
  // Pending deliveries retain sole responsibility until acknowledged.
  function repairSchedule() {
    const repair=()=>cleanup('schedule',now(),`SELECT a.itemId source,a.rowid priority FROM appointments a
      LEFT JOIN schedule_index i USING(itemId,revision,startAt,state) WHERE i.itemId IS NULL
      AND NOT EXISTS(SELECT 1 FROM facts f JOIN outbox o USING(eventId) WHERE f.streamId=a.itemId
        AND f.streamSeq=a.revision AND o.consumerId='schedule' AND o.state<>'confirmed')`,[],itemId=>index.project(itemId,1));
    return db.isTransaction ? repair() : tx(repair);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminder_cursor(singleton INTEGER PRIMARY KEY CHECK(singleton=1),pos INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS reconsider(itemId TEXT PRIMARY KEY REFERENCES appointments,personaId TEXT NOT NULL,
      parentTaskRef TEXT NOT NULL,deadline INTEGER NOT NULL,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,untilTick INTEGER NOT NULL,outcome TEXT NOT NULL DEFAULT 'pending');
    CREATE TABLE IF NOT EXISTS reminder_attempts(itemId TEXT PRIMARY KEY REFERENCES reconsider,attempts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS due_dispatch(itemId TEXT REFERENCES appointments,revision INTEGER,
      lease TEXT NOT NULL,untilMs INTEGER NOT NULL,attempts INTEGER NOT NULL,state TEXT NOT NULL,
      PRIMARY KEY(itemId,revision));`);
  const get=(sql,...a)=>db.prepare(sql).get(...a);
  const run=(sql,...a)=>db.prepare(sql).run(...a);
  const rows=(sql,...a)=>db.prepare(sql).all(...a);
  function due() {
    // Exact matches use the projection. A missing or late notice cannot hide
    // a due appointment, revive a cancellation or supply stale authority.
    return rows(`WITH candidates AS (
      SELECT i.itemId,i.revision,i.startAt FROM schedule_index i JOIN appointments a USING(itemId,revision,startAt,state)
        WHERE i.state='scheduled' AND i.startAt<=?
      UNION ALL
      SELECT a.itemId,a.revision,a.startAt FROM appointments a LEFT JOIN schedule_index i USING(itemId,revision,startAt,state)
        WHERE a.state='scheduled' AND a.startAt<=? AND i.itemId IS NULL)
      SELECT c.itemId,c.revision FROM candidates c LEFT JOIN due_dispatch d USING(itemId,revision)
      WHERE (d.state IS NULL OR (d.state IN ('leased','executing') AND d.untilMs<=?))
      AND EXISTS(SELECT 1 FROM appointments a JOIN calendars k USING(planId) WHERE a.itemId=c.itemId AND ${residentSQL(db,'k.personaId')})
      ORDER BY c.startAt,c.itemId LIMIT 32`,clock(),clock(),now());
  }
  function acquire({itemId,revision}) {
    return tx(()=>{
      const item=get("SELECT startAt FROM appointments WHERE itemId=? AND revision=? AND state='scheduled'",itemId,revision);
      if (!item || item.startAt>clock()) return null;
      const prev=get('SELECT * FROM due_dispatch WHERE itemId=? AND revision=?',itemId,revision);
      const t=now();
      if (prev && (!['leased','executing'].includes(prev.state)||prev.untilMs>t)) return null;
      if (prev?.attempts>=3) {run("UPDATE due_dispatch SET state='NEEDS_ATTENTION' WHERE itemId=? AND revision=?",itemId,revision);return null;}
      const lease=uid();
      run(`INSERT INTO due_dispatch VALUES(?,?,?,?,1,'leased') ON CONFLICT(itemId,revision) DO UPDATE SET
        state='leased',lease=excluded.lease,untilMs=excluded.untilMs,attempts=attempts+1`,itemId,revision,lease,t+3000);
      return {itemId,revision,lease};
    });
  }
  function start({itemId,revision,lease}) {
    // Consume the grant even if publication later rolls back.
    return !!tx(()=>run(`UPDATE due_dispatch SET state='executing' WHERE itemId=? AND revision=? AND lease=?
      AND state='leased' AND untilMs>?`,itemId,revision,lease,now()).changes);
  }
  function finish({itemId,revision,lease},status,parent,a) {
    if (!db.isTransaction) throw Error('EXPIRED_LEASE');
    if (status==='progressed') {
      // A route leg is one independently committed physical transaction. Remove
      // only this dispatch so the unchanged authoritative item becomes due on a
      // later pulse; the caller's bounded due snapshot prevents a second leg now.
      if (!run(`DELETE FROM due_dispatch WHERE itemId=? AND revision=? AND state='executing'
        AND lease=? AND untilMs>?`,itemId,revision,lease,now()).changes) throw Error('EXPIRED_LEASE');
      return;
    }
    if (!run(`UPDATE due_dispatch SET state=? WHERE itemId=? AND revision=?
      AND state='executing' AND lease=? AND untilMs>?`,status==='NEEDS_ATTENTION'?status:'acknowledged',
      itemId,revision,lease,now()).changes) throw Error('EXPIRED_LEASE');
    if (status==='due') run(`INSERT INTO reconsider(itemId,personaId,parentTaskRef,deadline,permissionVersion,runtimeGeneration,untilTick)
        VALUES(?,?,?,?,?,?,?)`,itemId,a.personaId,parent.turnId,Math.min(now()+60000,parent.rootDeadline),a.permissionVersion,a.runtimeGeneration,a.endAt);
  }
  // Rotate a bounded scan past slow I08 deliveries. After restart even the
  // oldest unconfirmed pair retires at the earlier of the two host deadlines.
  function remind(runtime) {
    const cursor=get('SELECT pos FROM reminder_cursor')?.pos??0;
    const scan=(after,through,limit)=>rows(`SELECT r.rowid AS pos,r.*,t.rootEventId
      FROM reconsider r LEFT JOIN turns t ON t.turnId=r.parentTaskRef
      WHERE r.outcome='pending' AND ${residentSQL(db,'r.personaId')} AND r.rowid>? AND r.rowid<=? ORDER BY r.rowid LIMIT ?`,after,through,limit);
    const pending=scan(cursor,Number.MAX_SAFE_INTEGER,32);
    if (cursor && pending.length<32) pending.push(...scan(0,cursor,32-pending.length));
    let attempted=0;
    for (const r of pending) {

      const retire=outcome=>tx(()=>run("UPDATE reconsider SET outcome=? WHERE itemId=? AND outcome='pending'",outcome,r.itemId));
      const target=reminderTarget(r.itemId,r.personaId,r.parentTaskRef);
      if (!target) {retire('expired');continue;}
      const delivery=reminderDelivery(target,r.personaId);
      if (delivery==='pending') continue;
      if (delivery==='NEEDS_ATTENTION') {retire(delivery);continue;}
      if (rootAvailable && !rootAvailable(r.rootEventId)) {retire('ROOT_LIMIT');continue;}
      // Persist the attempt before offering a wake. A lost ACK reuses the same source.
      const attempt=tx(()=>{
        if (!get("SELECT 1 FROM reconsider WHERE itemId=? AND outcome='pending'",r.itemId)) return;
        const n=get('SELECT attempts FROM reminder_attempts WHERE itemId=?',r.itemId)?.attempts??0;
        if (n>=3) {
          run("UPDATE reconsider SET outcome='NEEDS_ATTENTION' WHERE itemId=?",r.itemId);
          return;
        }
        run(`INSERT INTO reminder_attempts VALUES(?,1) ON CONFLICT(itemId) DO UPDATE SET attempts=attempts+1`,r.itemId);
        return n+1;
      });
      if (!attempt) continue;
      attempted++;
      let outcome='expired';
      try {
        const p=person(r.personaId);
        if (p?.enabled && p.permissionVersion===r.permissionVersion && p.runtimeGeneration===r.runtimeGeneration &&
            now()<r.deadline && validReminder(r.itemId,r.personaId,r.parentTaskRef)) {
          const wakeId=runtime.signal({personaId:r.personaId,sourceId:`reminder:${r.itemId}`,contentRef:'plan-due',
            deadline:r.deadline,parentTaskRef:r.parentTaskRef,reminder:{itemId:r.itemId,permissionVersion:r.permissionVersion,
              runtimeGeneration:r.runtimeGeneration}});
          if (wakeId) {
            const ack=runtime.consume(wakeId);
            if (!runtime.confirm(ack)) throw Error('UNCONFIRMED_WAKE');
            outcome=ack.outcome;
          }
        }
      } catch { outcome=attempt===3?'NEEDS_ATTENTION':'pending'; }
      retire(outcome);
    }
    if (pending.length) tx(()=>run('INSERT OR REPLACE INTO reminder_cursor VALUES(1,?)',pending.at(-1).pos));
    return attempted;
  }
  function depart(id) {
    run(`UPDATE reconsider SET outcome='expired' WHERE personaId=? AND outcome IN ('pending','queued')`,id);
    run(`UPDATE due_dispatch SET state='expired' WHERE state IN ('leased','executing') AND itemId IN
      (SELECT itemId FROM appointments JOIN calendars USING(planId) WHERE personaId=?)`,id);
  }
  return {depart,due,acquire,start,finish,remind,repairSchedule};
}
