// Operator-only: settle a failed native revision, never retry its content.
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {digest} from '../src/runtime.mjs';
import {maintenanceProof} from '../src/town-archive.mjs';
import {databaseExists,privateDir} from '../src/town-maintenance.mjs';
import {openProtection} from '../src/memory-protection.mjs';
const check=ok=>{if (!ok) throw Error('REPAIR_REVIEW_REQUIRED');};
const one=(db,sql,...args)=>db.prepare(sql).get(...args);
function connect(file,apply) {
  check(databaseExists(file));
  const db=new DatabaseSync(file,{readOnly:!apply});
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; BEGIN'+(apply?' IMMEDIATE':''));
  return db;
}
export function repairReplace({folder,projectId,repairChange:changeId}, {apply=false,batch,expected}={}) {
  check(/^[a-f0-9]{64}$/.test(changeId));
  if (apply) check(maintenanceProof(batch,folder,projectId));
  const u=connect(join(folder,'universe.sqlite'),apply);
  let t;
  try {
    const id=one(u,`SELECT database_id id FROM ema_store WHERE project_id=? AND world_instance_id='ema-universe-v1' AND recovery_generation=1`,projectId)?.id;
    const r=one(u,'SELECT * FROM memory_changes WHERE changeId=?',changeId);
    check(id && r?.kind==='replace' && ['BLOCKED','APPLIED'].includes(r.status) &&
      !one(u,"SELECT 1 FROM memory_changes WHERE status='BLOCKED' AND changeId<>?",changeId));
    const {soulId:s,key,endpoint:world}=r,ref='rejected:'+changeId;
    const log=openProtection({folder,databaseId:id}),records=log.records(),last=records.at(-1);
    const intent=last?.status==='DONE'?records.at(-2):last;
    const m=one(u,"SELECT * FROM memory_install WHERE status='ACTIVE'");
    check(intent?.changeId===changeId && intent.kind==='replace' && intent.key===key && intent.status==='INTENT' &&
      last.changeId===changeId && log.matches(m.protectionSeq,m.protectionDigest) &&
      (r.status==='APPLIED'?last.status==='DONE' && m.protectionSeq===last.seq:m.protectionSeq===intent.seq));
    const pending=new Set();
    for (const e of records) if (e.status==='INTENT') pending.add(e.changeId);else pending.delete(e.changeId);
    check(!pending.size || pending.size===1 && pending.has(changeId));
    const w=one(u,"SELECT databaseId FROM world_registry WHERE worldInstanceId=? AND lifecycle='READY'",world);
    check(w && (world==='seaside-town-1' || /^[a-f0-9-]{36}$/.test(world)));
    const dir=world==='seaside-town-1'?folder:join(folder,'worlds',world);
    privateDir(dir);
    t=connect(join(dir,'town.sqlite'),apply);
    check(one(t,'SELECT 1 FROM ema_store WHERE project_id=? AND world_instance_id=? AND database_id=? AND recovery_generation=1',projectId,world,w.databaseId));
    const job=one(t,"SELECT * FROM memory_commands WHERE commitRef=? OR state='pending' ORDER BY rowid LIMIT 1",ref);
    check(job && digest(['barrier',job.commandId])===changeId && one(t,'SELECT count(*) n FROM memory_commands WHERE batch=?',job.batch).n===1);
    const {commandId,fingerprint}=job;
    const receipt=one(u,'SELECT * FROM memory_receipts WHERE commandId=?',commandId);
    const terminal=job.state==='rejected';
    check(!receipt || receipt.fingerprint===fingerprint && receipt.soulId===s && receipt.commitRef===ref && receipt.revision===-1);
    check(!one(u,'SELECT 1 FROM memory_revisions WHERE commandId=?',commandId) &&
      one(u,'SELECT epoch FROM memory_heads WHERE soulId=?',s)?.epoch===r.priorEpoch+1);
    const target=one(u,"SELECT * FROM memory_entries WHERE soulId=? AND memoryId=? AND status='active' AND category='cognition'",s,key);
    check(target && (terminal?receipt && job.commitRef===ref && job.payload===null:
      r.status==='BLOCKED' && last.status==='INTENT' && job.state==='pending' && job.commitRef===null));
    const rest=t.prepare("SELECT commandId,fingerprint,batch,attempts FROM memory_commands WHERE state='pending' AND commandId<>? ORDER BY rowid").all(commandId);
    const approval=digest(['reject-replace-v1',id,w.databaseId,intent,commandId,fingerprint,job.attempts,target,rest]);
    if (apply) check(approval===expected);
    if (!terminal) {
      const x=JSON.parse(job.payload);
      check(digest(x)===fingerprint && x.type==='write' && x.category==='cognition' && x.status==='active' && !x.delivery &&
        !x.reinforcementOnly && !x.administrative && x.soulId===s && x.world===world && x.personaId===job.personaId &&
        x.memoryId===key && x.origin===target.origin && x.sourceId===target.sourceId && x.expectedRevision===target.revision &&
        x.epoch===r.priorEpoch && x.turnId && x.callId && x.leaseId &&
        commandId===digest([world,s,x.turnId,x.callId,x.category,key,x.expectedRevision]));
      check(x.sources.some(v=>v.category==='cognition' && one(u,`SELECT 1 FROM memory_entries WHERE soulId=? AND origin=?
        AND category='cognition' AND sourceId=? AND status='forgotten'`,s,v.origin,v.sourceId)));
      const native=one(t,`SELECT n.attemptId,w.origin FROM native_calls n JOIN turns t USING(turnId)
        JOIN world_calls w ON w.payload_digest=n.digest AND json_extract(w.origin,'$.callId')=n.callId AND json_extract(w.origin,'$.turnId')=t.turnId
        WHERE t.turnId=? AND n.callId=? AND t.personaId=? AND t.leaseId=? AND t.expiresAt<=? AND n.state='pending' AND n.receiptId IS NULL`,
        x.turnId,x.callId,x.personaId,x.leaseId,Date.now());
      const origin=native && JSON.parse(native.origin);
      check(origin?.name==='remember' && origin.attemptId===native.attemptId && origin.worldInstanceId===world && origin.personaId===x.personaId);
      if (apply) {
        if (!receipt) u.prepare('INSERT INTO memory_receipts VALUES(?,?,?,?,-1)').run(commandId,s,fingerprint,ref);
        u.exec('COMMIT');
        check(t.prepare("UPDATE native_calls SET state='FORBIDDEN' WHERE turnId=? AND callId=? AND state='pending'").run(x.turnId,x.callId).changes===1);
        check(t.prepare("UPDATE memory_commands SET state='rejected',commitRef=?,payload=NULL WHERE commandId=? AND state='pending'").run(ref,commandId).changes===1);
        t.exec('COMMIT');
      }
    }
    if (apply && r.status==='BLOCKED') {
      const done=log.append({key,kind:'replace',changeId,status:'DONE'});
      if (!u.isTransaction) u.exec('BEGIN IMMEDIATE');
      check(u.prepare("UPDATE memory_changes SET status='APPLIED' WHERE changeId=? AND status='BLOCKED'").run(changeId).changes===1);
      check(u.prepare('UPDATE memory_install SET protectionSeq=?,protectionDigest=? WHERE protectionSeq=?').run(done.seq,done.digest,intent.seq).changes===1);
      u.exec('COMMIT');
    }
    return {approval,changeId,seq:intent.seq,preserved:rest.length,status:r.status==='APPLIED'?'current':apply?'rejected':'preview'};
  } finally {t?.close();u.close();}
}
