import { isResident } from './residents.mjs';
import {randomUUID as uid} from 'node:crypto';

// Deterministic execution port for I02. The authority supplies the finite
// schedule at acceptance, not at each tick. No provider or decisions here.
export function stages({db,tx,now,worldInstanceId,authorize,publish}) {
  db.exec(`CREATE TABLE IF NOT EXISTS world_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tick INTEGER NOT NULL);
    INSERT OR IGNORE INTO world_clock VALUES(1,0);
    CREATE TABLE IF NOT EXISTS activities(activityId TEXT PRIMARY KEY, turnId TEXT UNIQUE NOT NULL REFERENCES turns,
      sourceReceipt TEXT UNIQUE NOT NULL, personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,rootEventId TEXT NOT NULL,state TEXT NOT NULL,stage INTEGER NOT NULL,
      revision INTEGER NOT NULL, generation INTEGER NOT NULL, schedule TEXT NOT NULL,
      attempts INTEGER NOT NULL,lease TEXT,untilMs INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS stage_effects(activityId TEXT REFERENCES activities,stage INTEGER,
      receiptId TEXT UNIQUE NOT NULL,evidenceId TEXT UNIQUE NOT NULL,eventId TEXT UNIQUE NOT NULL,
      occurredAt INTEGER NOT NULL,PRIMARY KEY(activityId,stage));`);
  const clock = () => db.prepare('SELECT tick FROM world_clock').get().tick;
  const get = key => db.prepare('SELECT * FROM activities WHERE activityId=?').get(key);
  function advance(tick) {
    if (!Number.isSafeInteger(tick) || tick < 0) throw Error('INVALID_WORLD_TIME');
    return tx(()=>db.prepare('UPDATE world_clock SET tick=? WHERE tick<?').run(tick,tick).changes===1);
  }
  // Called by a trusted fact owner, with a verifiable upstream acceptance.
  function accept(c,sourceReceipt,schedule) {
    return tx(()=>{
      if (!Array.isArray(schedule)) throw Error('INVALID_GRANT');
      schedule = Array.from(schedule);
      if (!isResident(db,c.personaId) || !authorize(c,sourceReceipt) || !sourceReceipt || !Array.isArray(schedule) || schedule.length<1 || schedule.length>3 ||
          schedule.some((n,i)=>!Number.isSafeInteger(n) || n <= (i?schedule[i-1]:clock()))) throw Error('INVALID_GRANT');
      const turn = db.prepare(`SELECT * FROM turns WHERE turnId=? AND rootEventId=? AND personaId=?`).get(c.turnId,c.rootEventId,c.personaId);
      if (!turn || turn.state!=='running' || turn.leaseId!==c.leaseId || Math.min(turn.expiresAt,turn.rootDeadline)<=now()) throw Error('STALE_GRANT');
      const activityId=uid();
      db.prepare(`INSERT INTO activities VALUES(?,?,?,?,?,?,?,'running',1,1,1,?,0,NULL,0)`).run(activityId,c.turnId,
        sourceReceipt,c.personaId,c.permissionVersion,c.runtimeGeneration,c.rootEventId,JSON.stringify(schedule));
      return activityId;
    });
  }
  function valid(a) {
    return a && a.state==='running' && isResident(db,a.personaId) && authorize(a,a.sourceReceipt) && JSON.parse(a.schedule)[a.stage-1]<=clock();
  }
  function acquire(activityId,stage,revision) {
    return tx(()=>{
      const a=get(activityId), time=now();
      if (!valid(a) || a.stage!==stage || a.revision!==revision || a.untilMs>time) return null;
      if (a.attempts>=3) {
        db.prepare("UPDATE activities SET state='NEEDS_ATTENTION' WHERE activityId=?").run(activityId);
        return null;
      }
      const lease=uid();
      db.prepare('UPDATE activities SET lease=?,untilMs=?,attempts=attempts+1 WHERE activityId=?').run(lease,time+1000,activityId);
      return {activityId,stage,revision,lease,generation:a.generation};
    });
  }
  function pause(activityId,revision) {
    return tx(()=>!!db.prepare(`UPDATE activities SET state='paused',lease=NULL,revision=revision+1,generation=generation+1
      WHERE activityId=? AND revision=? AND state='running'`).run(activityId,revision).changes);
  }
  function commit(grant) {
    // Spend a grant durably before executing the write, so a rolled-back
    // publication cannot reuse this attempt. A crash leaves a fenced lease.
    const token=uid();
    const claimed=tx(()=>{
      const a=get(grant.activityId);
      if (!valid(a) || !grant.lease || grant.lease!==a.lease || a.stage!==grant.stage || a.revision!==grant.revision ||
          a.generation!==grant.generation || now()>=a.untilMs) return false;
      return db.prepare('UPDATE activities SET lease=? WHERE activityId=? AND lease=?')
        .run(token,a.activityId,grant.lease).changes===1;
    });
    if (!claimed) return null;
    return tx(()=>{
      const a=get(grant.activityId);
      if (!valid(a) || token!==a.lease || a.stage!==grant.stage || a.revision!==grant.revision ||
          a.generation!==grant.generation || now()>=a.untilMs) return null;
      const end=a.stage===JSON.parse(a.schedule).length;
      const receiptId=uid(),evidenceId=uid(),eventId=uid(),occurredAt=clock();
      db.prepare('INSERT INTO stage_effects VALUES(?,?,?,?,?,?)').run(a.activityId,a.stage,receiptId,evidenceId,eventId,occurredAt);
      db.prepare(`UPDATE activities SET stage=stage+1,state=?,lease=NULL,untilMs=0,attempts=0,revision=revision+1
        WHERE activityId=?`).run(end?'completed':'running',a.activityId);
      const publication=publish({eventId,receiptId,evidenceId,occurredAt,worldInstanceId,turnId:a.turnId,rootEventId:a.rootEventId,
        personaId:a.personaId,streamId:a.activityId,seq:a.stage,schemaVersion:1,type:end?'activity.ended':'activity.progressed',
        visible:{status:end?'completed':'progressed',stage:a.stage}});
      if (typeof publication?.then === 'function') Promise.resolve(publication).catch(() => {});
      if (publication === false || typeof publication?.then === 'function') throw Error('PUBLICATION_FAILED');
      return {receiptId,evidenceId,eventId};
    });
  }
  return {accept,advance,acquire,commit,pause,clock};
}
