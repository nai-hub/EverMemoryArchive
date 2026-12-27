import {cleanupLedger,guardedLocal} from './cleanup.mjs';
// Scheduler and runtime both skip obsolete generations before paging the queue.
export const currentQueuedTurn=`s.personaId=t.personaId AND EXISTS(SELECT 1 FROM people p
  WHERE p.personaId=t.personaId AND p.enabled=1 AND p.permissionVersion=s.permissionVersion
  AND p.runtimeGeneration=s.runtimeGeneration) AND NOT EXISTS(SELECT 1 FROM turn_cutoff k
  WHERE k.personaId IN ('',t.personaId) AND k.lastTurn>=t.rowid)`;
// Runtime-owned I01/I02 control commands. The caller supplies a trusted source
// or a list of candidates, never an arbitrary SQL condition or a new lease.
export function turnControl(db,cleanup=cleanupLedger(db)) {
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  db.exec(`CREATE TABLE IF NOT EXISTS turn_cutoff(
    personaId TEXT PRIMARY KEY, lastTurn INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS turn_expiry ON turns(state,expiresAt)`);
  function writing() { if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED'); }
  // Only independent inbox sources may replace a provisional wake root.
  // Descendants already have their parent's root and deadline at consumption.
  function bindSource(turnId,root,deadline) {
    writing();
    if (!Number.isSafeInteger(deadline) || !root || !run(`UPDATE turns SET rootEventId=?,rootDeadline=min(rootDeadline,?),
        expiresAt=min(expiresAt,?) WHERE turnId=? AND state='queued' AND depth=0 AND parentTaskRef IS NULL
        AND rootEventId=wakeId AND (SELECT count(*) FROM turns WHERE rootEventId=?)<5`,
      root,deadline,deadline,turnId,root).changes) throw Error('INVALID_ROOT');
  }
  const invalid=`EXISTS(SELECT 1 FROM turn_cutoff c WHERE c.personaId IN ('',turns.personaId) AND turns.rowid<=c.lastTurn)`;
  function current(turnId) {
    return !one(`SELECT 1 FROM turns WHERE turnId=? AND ${invalid}`,turnId);
  }
  function retire(t) {
    writing();
    return cleanup('turn',t,`SELECT turnId source,state!='running' priority FROM turns
      WHERE state IN ('queued','running') AND expiresAt>? AND (${invalid} OR NOT EXISTS(
        SELECT 1 FROM people p JOIN stimuli s USING(personaId) WHERE s.wakeId=turns.wakeId AND p.enabled=1
        AND p.permissionVersion=s.permissionVersion AND p.runtimeGeneration=s.runtimeGeneration))`,[t],
      key=>run("UPDATE turns SET state='STALE_VERSION',revision=revision+1 WHERE turnId=?",key));
  }
  function invalidate(personaId='') {
    writing();
    // All prior turns lose authority immediately, even when their display
    // states have to be retired over several pulses. Turns are append-only.
    const last=one('SELECT max(rowid) n FROM turns').n;
    if (!last) return;
    run(`INSERT INTO turn_cutoff VALUES(?,?) ON CONFLICT(personaId) DO UPDATE SET lastTurn=max(lastTurn,excluded.lastTurn)`,personaId,last);
    retire(one('SELECT host_ms FROM ema_store').host_ms);
  }
  // Every transition of an unwriteable turn shares one failure budget.
  // An expired lease or a configuration change cannot reset that budget.
  function transition(turnId,t,apply) {
    return guardedLocal(db,'turn',turnId,t,()=>{
      const result=apply();
      if (result.changes!==1) throw Error('TURN_CONFLICT');
      return result;
    });
  }
  function reject(ids,t) {
    writing();
    if (!Array.isArray(ids) || ids.length>32) throw Error('LIMIT');
    for (const id of ids) transition(id,t,()=>run(`UPDATE turns SET state='STALE_VERSION',revision=revision+1
      WHERE turnId=? AND state IN ('queued','running')`,id));
  }
  function expire(t,personaId=null) {
    writing();
    return cleanup('turn',t,`SELECT turnId source,expiresAt priority FROM turns
      WHERE state IN ('queued','running') AND expiresAt<=? AND (? IS NULL OR personaId=?)`,[t,personaId,personaId],
      key=>run(`UPDATE turns SET state=CASE WHEN state='running' THEN 'NEEDS_ATTENTION' ELSE 'EXPIRED' END,
        revision=revision+1 WHERE turnId=?`,key));
  }
  return Object.freeze({bindSource,invalidate,retire,expire,current,reject,transition});
}
