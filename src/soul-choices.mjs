// I05/I06. Append decisions beside the native receipt in the source town.
// Only the installation coordinator can turn one into a PREPARED transfer.
import {randomUUID} from 'node:crypto';
import {digest} from './runtime.mjs';
import {currentPolicy,perceptionCatalogVersion} from './tool-catalog.mjs';
import {requireThat as check} from './town-identity.mjs';

const lifetime=7*86400_000;
const decisions={invited:['accept','decline','defer'],deferred:['accept','decline','withdraw'],
  accepted:['withdraw'],proposed:['withdraw']};
const outcome={propose:'proposed',accept:'accepted',decline:'declined',defer:'deferred',withdraw:'withdrawn'};
const stale='STALE_VERSION';

// A disabled boot retires the grant, even if tools are installed again later.
export function choiceGrant(store,enabled) {
  return store.tx(db=>{
    db.exec('CREATE TABLE IF NOT EXISTS choice_installation(singleton INTEGER PRIMARY KEY CHECK(singleton=1),grantId TEXT) STRICT');
    const old=db.prepare('SELECT grantId FROM choice_installation').get()?.grantId;
    const grant=enabled?(old??randomUUID()):null;
    if (grant!==old) db.prepare('INSERT INTO choice_installation VALUES(1,?) ON CONFLICT DO UPDATE SET grantId=excluded.grantId').run(grant);
    return grant;
  });
}

export function choiceFactory({grant,current,destination,live,hostTime,attach}) {
  return ({db,tx,person,worldInstanceId:from})=>{
    db.exec(`CREATE TABLE IF NOT EXISTS town_choices(
      soulId TEXT NOT NULL,personaId TEXT NOT NULL,generation INTEGER NOT NULL,version INTEGER NOT NULL,
      fromWorld TEXT NOT NULL,toWorld TEXT NOT NULL,authority TEXT NOT NULL,proposalId TEXT NOT NULL,
      initiator TEXT NOT NULL,actor TEXT NOT NULL,status TEXT NOT NULL,expiresAt INTEGER NOT NULL,
      selectedAt INTEGER NOT NULL,requestId TEXT UNIQUE,commandDigest TEXT,receiptId TEXT UNIQUE,
      PRIMARY KEY(soulId,generation,version),CHECK((receiptId IS NULL)<>(requestId IS NULL)),
      FOREIGN KEY(receiptId) REFERENCES world_calls(receipt_id) DEFERRABLE INITIALLY DEFERRED) STRICT`);
    const one=(q,...p)=>db.prepare(q).get(...p);
    function subject(id) {
      if (!live()) return;
      const p=person(id),policy=currentPolicy(p);
      if (policy?.catalogVersion!==perceptionCatalogVersion || !['rememberIntent','respond'].every(n=>policy.tools.includes(n))) return;
      const row=one(`SELECT personaId,soulId,generation FROM town_presence WHERE personaId=? AND state='PRESENT' AND transferId IS NULL`,id);
      if (row && current(row)) return {...row,pv:p.permissionVersion,runtime:p.runtimeGeneration};
    }
    function latest(p) {
      return one(`SELECT * FROM town_choices WHERE soulId=? AND generation=? ORDER BY version DESC LIMIT 1`,p.soulId,p.generation);
    }
    const authority=(p,to)=>digest([grant,from,p,to.worldInstanceId,to.databaseId,to.revision]);
    function project(p,to,r) {
      const same=r?.toWorld===to.worldInstanceId;
      const status=!same?'none':r.authority!==authority(p,to)?'revoked':
        hostTime()>=r.expiresAt && (decisions[r.status] || r.status==='introduced')?'expired':r.status;
      return {status,version:r?.version??0,expiresAt:same?r.expiresAt:null,
        proposalRef:same && decisions[status]?digest(['confirmation',r]):null};
    }
    function append(p,to,previous,{status,requestId=null,key=null,receiptId=null}) {
      const at=hostTime(),fresh=status==='invited'||status==='introduced'||status==='proposed';
      const expiresAt=fresh?at+lifetime:previous.expiresAt;
      check(db.isTransaction && at<expiresAt && (!previous || requestId || at<previous.expiresAt) && current(p),stale);
      const version=(previous?.version??0)+1,actor=requestId?'operator':'persona';
      db.prepare(`INSERT INTO town_choices VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        p.soulId,p.personaId,p.generation,version,from,to.worldInstanceId,authority(p,to),
        fresh?randomUUID():previous.proposalId,fresh?actor:previous.initiator,actor,status,expiresAt,at,requestId,key,receiptId);
      return latest(p);
    }
    function preview(candidate,to) {
      const p=subject(candidate.personaId);
      if (p?.soulId!==candidate.soulId || p.generation!==candidate.generation) return null;
      return project(p,to,latest(p));
    }
    function propose(candidate,to,b,key,reserve) {
      return tx(()=>{
        const p=subject(candidate.personaId);
        check(p && p.soulId===candidate.soulId && p.generation===candidate.generation,'FORBIDDEN');
        const prev=latest(p),view=project(p,to,prev);
        check(view.version===b.version,stale);
        const status={invite:'invited',introduce:'introduced',revoke:'revoked'}[b.action];
        check(status==='revoked'?!!view.proposalRef || view.status==='introduced':view.status!==status,'CONFLICT');
        reserve();
        const r=append(p,to,prev,{status,requestId:b.requestId,key});
        return project(p,to,r);
      });
    }
    function prior(requestId,key) {
      const row=one('SELECT * FROM town_choices WHERE requestId=?',requestId);
      if (!row) return;
      check(row.commandDigest===key,'CONFLICT');
      return {status:row.status,version:row.version,expiresAt:row.expiresAt,
        proposalRef:decisions[row.status]?digest(['confirmation',row]):null};
    }
    function confirm(candidate,to,ref) {
      const view=preview(candidate,to);
      check(view && ['proposed','accepted'].includes(view.status) && view.proposalRef===ref,stale);
      const r=latest(candidate);
      check(r.actor==='persona' && one(`SELECT 1 FROM world_calls WHERE receipt_id=? AND
        json_extract(response,'$.visible.status')='committed' AND json_extract(origin,'$.personaId')=?`,r.receiptId,r.personaId),stale);
      return r;
    }
    attach({preview,propose,prior,confirm});

    function choice(c) {
      const p=subject(c.personaId);
      if (!p || p.pv!==c.permissionVersion || p.runtime!==c.runtimeGeneration) return;
      const r=latest(p),to=r && destination(r.toWorld);
      if (!to) return;
      const {status,expiresAt}=project(p,to,r),name=to.name;
      const ref=digest(['choice',c.turnId,c.leaseId,r]);
      if (status==='introduced') return {p,r,to,item:{name,destinationRef:ref,expiresAt}};
      if (decisions[status]) return {p,r,to,item:{name,proposalRef:ref,status,expiresAt,decisions:[...decisions[status]]}};
    }
    return {
      view(c) {
        const item=choice(c)?.item;
        return {destinations:item?.destinationRef?[item]:[],proposals:item?.proposalRef?[item]:[]};
      },
      resolve(c,{args}) {
        const entry=choice(c),v=entry?.item;
        if (v && (v.destinationRef && v.destinationRef===args.destinationRef ||
          v.proposalRef && v.proposalRef===args.proposalRef && v.decisions.includes(args.decision))) return entry;
      },
      apply(c,{args},{p,r,to},receiptId) {
        const decision=args.operation??args.decision;
        const next=append(p,to,r,{status:outcome[decision],receiptId});
        return {visible:{status:'committed',choice:decision,proposalStatus:next.status,name:to.name,expiresAt:next.expiresAt}};
      }
    };
  };
}
