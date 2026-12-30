// M6. Personal authority lives with residence, not in a travelling packet.
// The town journal holds only unacknowledged commands; it is never a read model.
import {beforeCommit} from './store.mjs';
import {randomUUID} from 'node:crypto';
import {containsToolProtocol,digest} from './runtime.mjs';
import {exact,requireThat as check} from './town-identity.mjs';
import {hasProtection,migrationGenesis,openProtection} from './memory-protection.mjs';

const tabs=['profile','memory','growth','relations','plans','diary','memos'];
const time=n=>Number.isSafeInteger(n) && n>=0;
const database=db=>({one:(q,...a)=>db.prepare(q).get(...a),all:(q,...a)=>db.prepare(q).all(...a),run:(q,...a)=>db.prepare(q).run(...a)});
const schema=`CREATE TABLE IF NOT EXISTS memory_install(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  schemaVersion INTEGER NOT NULL,status TEXT NOT NULL,batchId TEXT NOT NULL,inputWatermark TEXT NOT NULL,
  protectionSeq INTEGER NOT NULL,protectionDigest TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS memory_migration(batchId TEXT PRIMARY KEY,backup TEXT NOT NULL,checksum TEXT NOT NULL,
  total INTEGER NOT NULL,checkpoint INTEGER NOT NULL DEFAULT 0,failures INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS memory_manifest(batchId TEXT REFERENCES memory_migration,position INTEGER,input TEXT NOT NULL,
  sourceKey TEXT NOT NULL,category TEXT NOT NULL,disposition TEXT NOT NULL,PRIMARY KEY(batchId,position),UNIQUE(batchId,input)) STRICT;
CREATE TABLE IF NOT EXISTS memory_heads(soulId TEXT PRIMARY KEY REFERENCES soul_registry,watermark INTEGER NOT NULL DEFAULT 0,
  epoch INTEGER NOT NULL DEFAULT 1,viewerEpoch INTEGER NOT NULL DEFAULT 1,tombstone INTEGER NOT NULL DEFAULT 0,elapsed INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS life_segments(soulId TEXT REFERENCES memory_heads,generation INTEGER,worldInstanceId TEXT NOT NULL,
  personaId TEXT NOT NULL,startTick INTEGER,endTick INTEGER,cutoff INTEGER,enteredAt INTEGER,elapsed INTEGER NOT NULL,
  PRIMARY KEY(soulId,generation)) STRICT;
CREATE TABLE IF NOT EXISTS memory_entries(soulId TEXT REFERENCES memory_heads,memoryId TEXT,origin TEXT NOT NULL,
  category TEXT NOT NULL,sourceId TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL,watermark INTEGER NOT NULL,
  generation INTEGER NOT NULL,elapsed INTEGER NOT NULL,causal INTEGER NOT NULL,tick INTEGER,ageAnchor INTEGER NOT NULL,
  PRIMARY KEY(soulId,memoryId),UNIQUE(soulId,origin,category,sourceId)) STRICT;
CREATE INDEX IF NOT EXISTS memory_search ON memory_entries(soulId,category,status,generation DESC,elapsed DESC,causal DESC,memoryId DESC);
CREATE TABLE IF NOT EXISTS memory_revisions(soulId TEXT,memoryId TEXT,revision INTEGER,parent INTEGER,status TEXT NOT NULL,
  author TEXT NOT NULL,body TEXT,commandId TEXT NOT NULL,PRIMARY KEY(soulId,memoryId,revision),
  FOREIGN KEY(soulId,memoryId) REFERENCES memory_entries) STRICT;
CREATE TABLE IF NOT EXISTS memory_sources(soulId TEXT,memoryId TEXT,revision INTEGER,dependsOn TEXT,
  PRIMARY KEY(soulId,memoryId,revision,dependsOn),FOREIGN KEY(soulId,memoryId,revision) REFERENCES memory_revisions) STRICT;
CREATE INDEX IF NOT EXISTS memory_dependents ON memory_sources(soulId,dependsOn);
CREATE TABLE IF NOT EXISTS memory_grants(soulId TEXT,memoryId TEXT,revision INTEGER,permissionVersion INTEGER NOT NULL,
  self INTEGER NOT NULL,owner INTEGER NOT NULL,public INTEGER NOT NULL,independent INTEGER NOT NULL,session TEXT NOT NULL,
  scopeWorld TEXT NOT NULL,proof TEXT NOT NULL,PRIMARY KEY(soulId,memoryId,revision),
  FOREIGN KEY(soulId,memoryId,revision) REFERENCES memory_revisions) STRICT;
CREATE TABLE IF NOT EXISTS memory_inbox(origin TEXT,eventId TEXT,consumerId TEXT,recipientRef TEXT,purpose TEXT,
  deliveryVersion INTEGER NOT NULL,fingerprint TEXT NOT NULL,commitRef TEXT NOT NULL,filtered INTEGER NOT NULL,
  PRIMARY KEY(origin,eventId,consumerId,recipientRef,purpose)) STRICT;
CREATE TABLE IF NOT EXISTS memory_receipts(commandId TEXT PRIMARY KEY,soulId TEXT REFERENCES memory_heads,
  fingerprint TEXT NOT NULL,commitRef TEXT NOT NULL,revision INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS memory_changes(changeId TEXT PRIMARY KEY,soulId TEXT REFERENCES memory_heads,key TEXT NOT NULL,
  kind TEXT NOT NULL,priorEpoch INTEGER NOT NULL,status TEXT NOT NULL,endpoint TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS memory_reinforcement(soulId TEXT,memoryId TEXT,adoption TEXT,body TEXT NOT NULL,anchor INTEGER NOT NULL,
  PRIMARY KEY(soulId,memoryId,adoption),FOREIGN KEY(soulId,memoryId) REFERENCES memory_entries) STRICT;
CREATE TABLE IF NOT EXISTS memory_views(soulId TEXT,tab TEXT,version INTEGER NOT NULL,mutation INTEGER NOT NULL,
  PRIMARY KEY(soulId,tab)) STRICT;
CREATE TABLE IF NOT EXISTS memory_timeline(soulId TEXT,tab TEXT,memoryId TEXT,category TEXT NOT NULL,
  generation INTEGER NOT NULL,elapsed INTEGER NOT NULL,causal INTEGER NOT NULL,watermark INTEGER NOT NULL,
  PRIMARY KEY(soulId,tab,memoryId),FOREIGN KEY(soulId,memoryId) REFERENCES memory_entries) STRICT;
CREATE INDEX IF NOT EXISTS memory_page ON memory_timeline(soulId,tab,generation DESC,elapsed DESC,causal DESC,memoryId DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_terms USING fts5(soulId UNINDEXED,memoryId UNINDEXED,terms,tokenize='trigram');`;
const journal=`CREATE TABLE IF NOT EXISTS memory_commands(commandId TEXT PRIMARY KEY,batch TEXT NOT NULL,personaId TEXT NOT NULL,
  fingerprint TEXT NOT NULL,payload TEXT,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,commitRef TEXT) STRICT;
CREATE INDEX IF NOT EXISTS pending_memory ON memory_commands(state,batch);
CREATE TABLE IF NOT EXISTS memory_fences(personaId TEXT PRIMARY KEY,permissionVersion INTEGER NOT NULL,enabled INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS memory_sequence(singleton INTEGER PRIMARY KEY CHECK(singleton=1),ordinal INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS memory_delivery_scope(eventId TEXT,recipientRef TEXT,purpose TEXT,generation INTEGER NOT NULL,causal INTEGER NOT NULL,
  PRIMARY KEY(eventId,recipientRef,purpose)) STRICT;`;
const idOf=(soulId,origin,category,sourceId)=>digest([soulId,origin,category,sourceId]);
const labels={self_alias:'自我称呼',owner_alias:'主人称呼',preference:'偏好',habit:'习惯',growth_trait:'成长特征',
  relation_fact:'关系事实',relationship_note:'关系印象',wish:'愿望',boundary:'边界',trait:'性格',fact:'认知'};
// Only stable assertions qualify. Use the same shape for reads and for
// dependencies; administrative controls never acquire personal standing.
const assertionSQL=`CASE WHEN e.category='cognition' AND r.status='active' AND json_valid(r.body) THEN
  json_type(r.body,'$.subject')='text' AND json_type(r.body,'$.value')='text'
  AND json_type(r.body,'$.habitControl') IS NULL
  AND json_extract(r.body,'$.kind') IN (SELECT value FROM json_each(?)) END`;
const assertionKinds=JSON.stringify(Object.keys(labels));
function sections(category,b) {
  switch (category) {
    case 'cognition': return ['relation_fact','relationship_note'].includes(b.kind)?['profile','relations']:['profile'];
    case 'identity': return ['profile'];
    case 'summary':case 'passage':return ['growth'];
    case 'exchange':return ['memory','relations'];
    case 'moment':return ['memory','growth'];
    case 'relation':return ['relations'];
    case 'goal':return ['plans'];
    case 'note':return tabs.includes(b.kind)?[b.kind]:[];
    default:return [];
  }
}
function presentation(r,b) {
  let {title,text,source,status}=b;
  if (r.category==='cognition') {
    title=labels[b.kind]??'个人认知';text=b.subject && b.subject!=='self'?`${b.subject}：${b.value}`:b.value;
    source=b.sleepState==='merged'?'本人认知 · 已归并':b.sleepState==='archived'?'本人认知 · 已归档':'本人认知';
    if (b.revised || b.supersedesId) source+=` · 修正 · 原形成时间${time(b.formedTick)?'（UTC） '+new Date(b.formedTick*1000).toISOString():'不详'}`;
  } else if (r.category==='summary') {
    title='入睡记忆整理摘要';text=b.summaryText;source='睡眠整理';
    if (Array.isArray(b.semanticTags) && b.semanticTags.length) text+=`\n标签：${b.semanticTags.join('、')}`;
  } else if (r.category==='note') {
    source='本人主动分享';status=b.progress;
    if (b.dueAt) text+=`\n期限（UTC） ${new Date(b.dueAt*1000).toISOString()}`;
  } else if (r.category==='identity') {
    title='小镇角色档案';text=`当前名字为${b.name}，称呼小镇主人为${b.address}。`;source='角色登记';
  }
  if (!title || !text || [title,text,source].some(containsToolProtocol)) return {title:'历史记录',text:'异常输出已隐藏',source:'未作为行动依据'};
  return {title,text,source:source||'个人记忆',...(status && {status})};
}
const joined=`JOIN memory_revisions r USING(soulId,memoryId,revision) JOIN memory_grants g USING(soulId,memoryId,revision)`;
const order='generation DESC,elapsed DESC,causal DESC,memoryId DESC';
const key=r=>[r.generation,r.elapsed,r.causal,r.memoryId];

export function personalMemory({store,folder,create=false,migrating=false,watermark,batchId=randomUUID()}) {
  const {db,tx,databaseId}=store,{one,all,run}=database(db);
  const installed=one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='memory_install'");
  check(installed || create,'MEMORY_MIGRATION_REQUIRED');
  const genesisNonce=!installed && migrating?migrationGenesis(folder,databaseId,watermark):undefined;
  const resume=!!genesisNonce && hasProtection(folder);
  const log=openProtection({folder,databaseId,create:!installed && create && !resume,genesisNonce});
  if (resume) check(log.head().seq===0,'PROTECTION_REVIEW_REQUIRED');
  if (!installed) tx(()=>{
    const {seq,digest:hash}=log.head();db.exec(schema);
    run('INSERT INTO memory_install VALUES(1,2,?,?,?,?,?)',migrating?'PREVIEW':'ACTIVE',batchId,watermark??digest([]),seq,hash);
  });
  const install=()=>one('SELECT * FROM memory_install WHERE singleton=1');
  check(install()?.schemaVersion===2 && (migrating || install().status==='ACTIVE'),'MEMORY_MIGRATION_REQUIRED');
  db.function('ema_cognition_term',{deterministic:true,directOnly:true},value=>
    typeof value==='string' ? value.normalize('NFKC').toLowerCase() : null);
  const normalized=v=>typeof v==='string'?v.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' '):null;
  db.function('ema_assertion_key',{deterministic:true,directOnly:true},normalized);
  db.function('ema_auto_contact',{deterministic:true,directOnly:true},(origin,owner,pv,peer,event,evidence)=>
    Number(!!owner && !!peer && !!event && evidence===digest(['auto-co-presence',origin,owner,pv,peer,event])));
  // Read the existing trigram postings by prefix for one/two-character cues.
  // JSON string values always have a closing delimiter, even for a final word.
  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS temp.memory_postings USING fts5vocab(main,memory_terms,instance)');
  function verifyLog() {
    const h=log.head(),m=install();
    check(m.protectionSeq===h.seq && m.protectionDigest===h.digest,'PROTECTION_REVIEW_REQUIRED');
  }
  function advanceLog() {
    const h=log.head();run('UPDATE memory_install SET protectionSeq=?,protectionDigest=?',h.seq,h.digest);
  }
  const head=s=>one('SELECT * FROM memory_heads WHERE soulId=?',s);
  const entry=(s,id)=>one('SELECT * FROM memory_entries WHERE soulId=? AND memoryId=?',s,id);
  const segment=(s,n)=>one('SELECT * FROM life_segments WHERE soulId=? AND generation=?',s,n);
  const blocked=s=>!!one("SELECT 1 FROM memory_changes WHERE soulId=? AND status='BLOCKED'",s);
  const visible=(s,id)=>all('SELECT tab FROM memory_timeline WHERE soulId=? AND memoryId=?',s,id).map(r=>r.tab);
  function invalidate(s,id,mutation=true) {
    const before=visible(s,id);
    run('DELETE FROM memory_timeline WHERE soulId=? AND memoryId=?',s,id);
    run('DELETE FROM memory_terms WHERE rowid=(SELECT rowid FROM memory_entries WHERE soulId=? AND memoryId=?)',s,id);
    if (before.length && mutation) run('UPDATE memory_heads SET viewerEpoch=viewerEpoch+1 WHERE soulId=?',s);
    for (const tab of before) bump(s,tab,mutation);
  }
  function bump(s,tab,mutation) {
    run(`INSERT INTO memory_views VALUES(?,?,1,?) ON CONFLICT(soulId,tab) DO UPDATE SET
      version=version+1,mutation=mutation+excluded.mutation`,s,tab,+mutation);
  }
  function revoke(s,id,status='revoked') {
    // A sleep edit can read two *previous* versions and update both in one
    // batch. Follow pinned inputs plus their successors, never backwards
    // from a current result to an unrelated user of the older revision.
    const children=all(`WITH RECURSIVE closure(id,rev) AS (
      SELECT memoryId,revision FROM memory_revisions WHERE soulId=? AND memoryId=?
      UNION SELECT d.memoryId,d.revision FROM closure c JOIN memory_sources d
        ON d.soulId=? AND d.dependsOn IN (c.id,c.id||'@'||c.rev)
      UNION SELECT r.memoryId,r.revision FROM closure c JOIN memory_revisions r
        ON r.soulId=? AND r.memoryId=c.id AND r.revision=c.rev+1)
      SELECT DISTINCT id FROM closure`,s,id,s,s);
    for (const {id:child} of children) {
      const current=entry(s,child);if (current?.status!=='active') continue;
      invalidate(s,child);
      const state=child===id?status:'revoked';
      run('UPDATE memory_entries SET status=? WHERE soulId=? AND memoryId=?',state,s,child);
      run('UPDATE memory_revisions SET status=?,body=NULL WHERE soulId=? AND memoryId=? AND revision=?',state,s,child,current.revision);
      run('DELETE FROM memory_reinforcement WHERE soulId=? AND memoryId=?',s,child);
      run('UPDATE memory_heads SET tombstone=tombstone+1 WHERE soulId=?',s);
    }
  }
  const total=(seg,tick)=>seg.elapsed+Math.max(0,(seg.endTick??tick)-(seg.startTick??tick));
  function begin(s,generation,world,persona,tick,enteredAt=null) {
    run('INSERT OR IGNORE INTO memory_heads(soulId) VALUES(?)',s);
    run('INSERT INTO life_segments VALUES(?,?,?,?,?,NULL,NULL,?,?)',s,generation,world,persona,tick,enteredAt,head(s).elapsed);
  }
  function end(s,n,tick,seq) {
    const seg=segment(s,n);
    check(seg && seg.endTick===null && (seg.startTick===null || seg.startTick<=tick),'NEEDS_ATTENTION');
    run('UPDATE life_segments SET endTick=?,cutoff=? WHERE soulId=? AND generation=?',tick,seq,s,n);
    run('UPDATE memory_heads SET elapsed=? WHERE soulId=?',total(seg,tick),s);
  }
  // Only trusted domain adapters and the maintenance importer call this writer.
  function commit(x,commandId) {
    const {soulId:s,origin,category,sourceId,body,generation,permissionVersion:pv,status='active'}=x;
    const id=idOf(s,origin,category,sourceId),old=entry(s,id);
    check(!x.memoryId || id===x.memoryId,'CONFLICT');
    check((old?.revision??0)===(x.expectedRevision??0) && (!old || old.status==='active'),'STALE_VERSION');
    const revision=(old?.revision??0)+1;
    const active=status==='active';
    const seg=generation?segment(s,generation):null;
    check(seg || migrating && !generation,'NEEDS_ATTENTION');
    const admin=old && x.administrative;
    const tick=admin?old.tick:time(x.tick)?x.tick:null;
    const elapsed=admin?old.elapsed:tick===null?-1:Math.max(0,tick-(seg?.startTick??0));
    const gen=admin?old.generation:generation;
    // Arrivals precede all ordinary events; departures close the segment.
    // The local receipt ordinal is shared by all live domain adapters.
    const causal=admin?old.causal:(x.causal??0);
    const ageAnchor=admin?old.ageAnchor:(seg?.elapsed??0)+Math.max(0,elapsed);
    const seq=one('UPDATE memory_heads SET watermark=watermark+1 WHERE soulId=? RETURNING watermark',s).watermark;
    if (x.reinforcementOnly) {
      // Evidence of the same assertion changes neither its scope, dependencies
      // nor the owner's reading snapshot. A new native revision still gets a receipt.
      check(active && admin && category==='cognition' && !x.sources?.length,'CONFLICT');
      const previous=one('SELECT body FROM memory_revisions WHERE soulId=? AND memoryId=? AND revision=?',s,id,old.revision);
      const before=JSON.parse(previous.body);
      const {salience,evidenceCount,lastReinforcedAt}=body;
      check(evidenceCount===(before.evidenceCount??1)+1 && time(lastReinforcedAt) && salience>=0 && salience<=1 &&
        digest({...before,salience,evidenceCount,lastReinforcedAt})===digest(body),'CONFLICT');
      run("UPDATE memory_revisions SET status='superseded',body=NULL WHERE soulId=? AND memoryId=? AND revision=?",s,id,old.revision);
      run('UPDATE memory_entries SET revision=? WHERE soulId=? AND memoryId=?',revision,s,id);
      run('INSERT INTO memory_revisions VALUES(?,?,?,?,?,?,?,?)',s,id,revision,old.revision,status,'self',JSON.stringify(body),commandId);
      run(`INSERT INTO memory_grants SELECT soulId,memoryId,?,permissionVersion,self,owner,public,independent,session,scopeWorld,proof
        FROM memory_grants WHERE soulId=? AND memoryId=? AND revision=?`,revision,s,id,old.revision);
      run(`INSERT INTO memory_sources SELECT soulId,memoryId,?,dependsOn FROM memory_sources
        WHERE soulId=? AND memoryId=? AND revision=?`,revision,s,id,old.revision);
      run(`UPDATE memory_terms SET terms=? WHERE rowid=(SELECT rowid FROM memory_entries WHERE soulId=? AND memoryId=?)`,
        JSON.stringify(body).normalize('NFKC').toLowerCase(),s,id);
      return {memoryId:id,revision};
    }
    const sleep=!migrating && x.author==='sleep';
    // A state-only choice supersedes the projection, not the other choices
    // that were informed by it. An actual revocation still traverses parents.
    const narrow=x.narrowOnly===true;
    if (narrow) {
      const previous=old && one(`SELECT r.body,g.* FROM memory_entries e ${joined}
        WHERE e.soulId=? AND e.memoryId=? AND e.status='active'`,s,id);
      check(previous?.independent && active && admin && !x.independent && !x.sources?.length &&
        ['goal','cognition'].includes(category) && previous.session===x.session && previous.scopeWorld===x.scopeWorld &&
        previous.permissionVersion===pv && digest(JSON.parse(previous.body))===digest(body),'CONFLICT');
    }
    const choice=x.goalChoice===true;
    if (choice) {
      check(old && active && category==='goal' && !x.sources?.length && x.independent && !x.session,'CONFLICT');
      const before=JSON.parse(one('SELECT body FROM memory_revisions WHERE soulId=? AND memoryId=? AND revision=?',s,id,old.revision).body);
      const {operation,receiptId}=body.choice;
      const status=operation==='withdraw'?'withdrawn':operation==='suspend'?'suspended':'open';
      check(before?.category==='intention' && ['open','suspended'].includes(before.status) && receiptId &&
        ['withdraw',before.status==='open'?'suspend':'resume'].includes(operation) &&
        digest(body)===digest({...before,status,revision:before.revision+1,choice:body.choice,...(body.detached && {detached:true})}),'CONFLICT');
    }
    const sources=(x.sources??[]).map(v=>{
      if (typeof v==='string') return idOf(s,origin,'history',v);
      const key=idOf(s,v.origin??origin,v.category,v.sourceId);
      // Only mutable sleep inputs need an exact version; I08 history keys
      // remain unchanged. The parent link already pins the target itself.
      if (!sleep || !v.inputRevision) return key;
      check(one('SELECT 1 FROM memory_revisions WHERE soulId=? AND memoryId=? AND revision=?',
        s,key,v.inputRevision),'STALE_VERSION');
      return key+'@'+v.inputRevision;
    });
    // Sleep parent links already inherit prior protections (see revoke).
    // Do not copy an ever-growing list of historical inputs into every batch.
    if (old && !sleep) for (const r of all('SELECT dependsOn FROM memory_sources WHERE soulId=? AND memoryId=? AND revision=?',s,id,old.revision)) sources.push(r.dependsOn);
    const prior=old && one('SELECT * FROM memory_grants WHERE soulId=? AND memoryId=? AND revision=?',s,id,old.revision);
    // A local edit does not rebind a legacy goal. Check its inherited sources
    // against the original grant, before computing the new self projection.
    let grantVersion=pv,scopeWorld=x.scopeWorld??origin,session=x.session??'';
    if (category==='goal' && prior?.session) session=prior.session;
    let self=!!x.self,owner=!!x.owner,publicUse=!!x.public,independent=!!x.independent;
    for (const dependency of sources) {
      const [source,pin]=dependency.split('@');
      const g=one(`SELECT g.*,e.category,${assertionSQL} AS assertion FROM memory_entries e ${joined}
        WHERE e.soulId=? AND e.memoryId=? AND e.status='active'`,assertionKinds,s,source);
      if (pin || sleep) check(g && (!pin || Number(pin)<=g.revision),'STALE_VERSION');
      // A stable personal assertion may inform another private decision.
      // This exception never confers an owner/public/transfer grant.
      if (!g || ((!g.assertion || migrating) && (!g.self || g.session && g.session!==session))) self=false;
      if (!g?.public) publicUse=false;
      if (!g?.independent) independent=false;
      // Owner grants for old, independently viewable records cannot be minted
      // by a native tool. Sanitized, sessionless I08 evidence is distinct from
      // a self-only note, goal, conversation or derived personal assertion.
      const legacyView=migrating && x.author==='migration' && x.ownerProof;
      const safeEvidence=x.ownerProof && g?.category==='history' && g.independent && !g.session;
      if (!g?.owner && !legacyView && !safeEvidence) owner=false;
    }
    if (old) {
      if (active && category==='cognition' && !admin) {
        const before=JSON.parse(one('SELECT body FROM memory_revisions WHERE soulId=? AND memoryId=? AND revision=?',s,id,old.revision).body);
        body.formedTick=Object.hasOwn(before,'formedTick')?before.formedTick:old.tick;
        body.revised=true;
      }
      if (sleep || choice || narrow) {
        // A refinement is not revocation. Keep the previous grants and
        // source graph, but never leave a superseded body in an index.
        check(choice || narrow || active && ['summary','cognition'].includes(category),'CONFLICT');
        invalidate(s,id);
        run("UPDATE memory_revisions SET status='superseded',body=NULL WHERE soulId=? AND memoryId=? AND revision=?",s,id,old.revision);
      } else revoke(s,id,active?'superseded':status);
      self&&=!!prior.self;publicUse&&=!!prior.public;independent&&=!!prior.independent;
      if (sleep) {
        // Refine in place, do not rebind a migrated record to this town.
        grantVersion=prior.permissionVersion;scopeWorld=prior.scopeWorld;session=prior.session;
      }
      if (!prior.owner) owner=false;
    }
    check(!active || self || owner,'FORBIDDEN');
    run(`INSERT INTO memory_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(soulId,memoryId) DO UPDATE SET
      revision=excluded.revision,status=excluded.status,watermark=excluded.watermark,generation=excluded.generation,
      elapsed=excluded.elapsed,causal=excluded.causal,tick=excluded.tick,ageAnchor=excluded.ageAnchor`,
      s,id,origin,category,sourceId,revision,status,seq,gen??0,elapsed,causal,tick,ageAnchor);
    run('INSERT INTO memory_revisions VALUES(?,?,?,?,?,?,?,?)',s,id,revision,old?.revision??null,status,x.author??'self',active?JSON.stringify(body):null,commandId);
    const proof=x.proof??digest([commandId,s,origin,sourceId,pv,sources]);
    run('INSERT INTO memory_grants VALUES(?,?,?,?,?,?,?,?,?,?,?)',s,id,revision,grantVersion,
      +self,+owner,+publicUse,+independent,session,scopeWorld,proof);
    for (const source of new Set(sources)) run('INSERT INTO memory_sources VALUES(?,?,?,?)',s,id,revision,source);
    if (active && migrating && category==='history' && x.recalledAfter!=null) {
      run('INSERT INTO memory_reinforcement VALUES(?,?,?,?,?)',s,id,commandId,JSON.stringify(x.reinforcement??{}),ageAnchor+x.recalledAfter);
    }
    if (active && owner) for (const tab of sections(category,body)) {
      run('INSERT INTO memory_timeline VALUES(?,?,?,?,?,?,?,?)',s,tab,id,body.kind??category,gen??0,elapsed,causal,seq);
      bump(s,tab,!!old);
    }
    if (active && self) run(`INSERT INTO memory_terms(rowid,soulId,memoryId,terms) SELECT rowid,soulId,memoryId,?
      FROM memory_entries WHERE soulId=? AND memoryId=?`,JSON.stringify(body).normalize('NFKC').toLowerCase(),s,id);
    return {memoryId:id,revision};
  }
  // A durable intent is a denial, even if the process stops before SQLite
  // records the barrier. Only an independently matching journal may resume it.
  function barrier(x,commandId,kind) {
    const {soulId:s,memoryId:key}=x,changeId=digest(['barrier',commandId]);
    const prior=one('SELECT * FROM memory_changes WHERE changeId=?',changeId);
    if (prior) {check(prior.key===key && prior.soulId===s,'CONFLICT');return changeId;}
    log.append({key,kind,status:'INTENT',changeId});
    tx(()=>{
      run("INSERT INTO memory_changes VALUES(?,?,?,?,?,'BLOCKED',?)",changeId,s,key,kind,head(s).epoch,x.world);
      run('UPDATE memory_heads SET epoch=epoch+1 WHERE soulId=?',s);advanceLog();
    });
    return changeId;
  }
  function done(changeId) {
    const r=one('SELECT * FROM memory_changes WHERE changeId=?',changeId);
    if (r.status==='APPLIED') return;
    log.append({key:r.key,kind:r.kind,changeId,status:'DONE'});
    tx(()=>{run("UPDATE memory_changes SET status='APPLIED' WHERE changeId=?",changeId);advanceLog();});
  }
  let pendingIntent;
  const h=log.head(),m=install();
  if (h.seq!==m.protectionSeq || h.digest!==m.protectionDigest) {
    const rows=log.records(),prev=rows[m.protectionSeq-1],next=rows[m.protectionSeq];
    check(next && h.seq===m.protectionSeq+1 && (!prev || prev.digest===m.protectionDigest),'PROTECTION_REVIEW_REQUIRED');
    const pending=one('SELECT * FROM memory_changes WHERE changeId=?',next.changeId);
    if (next.status==='DONE' && pending?.status==='BLOCKED') done(next.changeId);
    else {
      check(next.status==='INTENT' && !pending,'PROTECTION_REVIEW_REQUIRED');
      pendingIntent=next.changeId;
    }
  }
  function verifyStartup() {
    verifyLog();
    check(!one("SELECT 1 FROM memory_changes WHERE status='BLOCKED' LIMIT 1"),'PROTECTION_REVIEW_REQUIRED');
  }
  // A passage row is written only by the final handover transaction (or
  // verified migration). Interpret it at read time, never patch an old event.
  // The destination clock is compared to its own segment only.
  function passage(s,origin,generation,arriving,transferId) {
    if (!one("SELECT 1 FROM sqlite_schema WHERE name='soul_transfers'")) return;
    const n=generation+Number(!arriving);
    const trip=one(`SELECT t.*,p.tick,r.body FROM soul_transfers t
      JOIN soul_world_bindings a ON a.soulId=t.soulId AND a.worldInstanceId=t.fromWorld AND a.personaId=t.sourceId
      JOIN soul_world_bindings b ON b.soulId=t.soulId AND b.worldInstanceId=t.toWorld AND b.personaId=t.targetId
      JOIN memory_entries p ON p.soulId=t.soulId AND p.category='passage' AND p.sourceId=t.transferId
      JOIN memory_revisions r ON r.soulId=p.soulId AND r.memoryId=p.memoryId AND r.revision=p.revision
      WHERE t.soulId=? AND t.generation=? AND t.stage='DONE' AND p.origin=? AND p.generation=?
        AND p.status='active' AND r.author IN ('residence','migration')`,s,n,origin,generation);
    if (!trip || transferId && trip.transferId!==transferId || !trip.targetReceipt || !trip.preparation || !trip.summary) return;
    const before=segment(s,n-1),after=segment(s,n);
    if (before?.worldInstanceId!==trip.fromWorld || before.personaId!==trip.sourceId || before.endTick!==trip.sourceTick ||
        before.cutoff!==trip.seq || after?.worldInstanceId!==trip.toWorld || after.personaId!==trip.targetId ||
        trip.tick!==(arriving?after.startTick:before.endTick) || origin!==(arriving?trip.toWorld:trip.fromWorld)) return;
    const {text:worldName,eventId,receiptProof}=JSON.parse(trip.body);
    if (!worldName || containsToolProtocol(worldName) || (eventId || receiptProof) &&
        receiptProof!==digest([trip.transferId,eventId,arriving?trip.targetReceipt:trip.preparation,trip.summary])) return;
    const result={worldName,eventId,tick:trip.tick,personaId:arriving?trip.targetId:trip.sourceId};
    // No inference for legacy crossings. Only a verified completed transfer
    // can add cause to the participant's own projection, never to witnesses.
    if (one("SELECT 1 FROM sqlite_schema WHERE name='transfer_confirmations'")) {
      result.cause=one('SELECT cause FROM transfer_confirmations WHERE transferId=?',trip.transferId)?.cause;
    }
    if (arriving) {
      const prior=one(`SELECT count(*) stays,sum(worldInstanceId=? AND personaId=? AND endTick IS NOT NULL) visits
        FROM life_segments WHERE soulId=? AND generation BETWEEN 1 AND ?`,origin,trip.targetId,s,n-1);
      if (prior.stays===n-1 && Number(prior.visits>0)===trip.isReturn) result.visit=trip.isReturn?'再次回到':'首次来到';
    }
    return result;
  }
  function world(world,current,subject) {
    let local,q,tick,group,dirty=false;
    const secret=randomUUID(),tokens=new Map(),anchors=new Map(),edits=new Map();
    function bind(db,clock) {
      local=db;q=database(db);tick=clock;db.exec(journal);
    }
    const resident=personaId=>q.one(`SELECT t.*,p.permissionVersion,p.runtimeGeneration,p.enabled FROM town_presence t
      JOIN people p USING(personaId) WHERE personaId=?`,personaId);
    function identity(c) {
      verifyLog();
      const p=resident(c.personaId);
      check(p?.enabled && p.state==='PRESENT' && current(p) && p.soulId===subject(c.personaId) && !blocked(p.soulId) &&
        (!c.permissionVersion || c.permissionVersion===p.permissionVersion) &&
        (!c.runtimeGeneration || c.runtimeGeneration===p.runtimeGeneration),'FORBIDDEN');
      return p;
    }
    // A local opt-in also covers solitude. Return provenance, never the
    // original session or its content. The town row alone is not authority.
    function localIntent(i) {
      const p=identity(i),s=p.soulId;
      const row=one(`SELECT e.memoryId,e.origin,e.category,e.sourceId,e.revision,g.independent,g.session
        FROM memory_entries e ${joined} WHERE e.soulId=? AND e.memoryId=? AND e.generation=? AND e.status='active'
        AND g.self=1 AND g.scopeWorld=? AND g.permissionVersion=? AND json_extract(r.body,'$.category')='intention'
        AND json_extract(r.body,'$.revision')=? AND json_extract(r.body,'$.status')=?
        AND json_extract(r.body,'$.detached') IS NOT 1`,s,idOf(s,world,'goal',i.intentId),p.generation,
        world,p.permissionVersion,i.revision,i.active===2?'suspended':'open');
      if (!row) return;
      const {session,...source}=row;
      return {...source,independent:!!row.independent && !session,localChoice:!session};
    }
    function compatible(c,ids) {
      if (ids.length<2) return true;
      const {soulId:s}=identity(c),keys=JSON.stringify(ids);
      return !one(`WITH RECURSIVE links(id) AS (
        SELECT substr(dependsOn,1,64) FROM memory_sources JOIN memory_entries USING(soulId,memoryId,revision)
          WHERE soulId=? AND memoryId IN (SELECT value FROM json_each(?))
        UNION SELECT substr(d.dependsOn,1,64) FROM links l JOIN memory_sources d ON d.soulId=? AND d.memoryId=l.id
          JOIN memory_entries e USING(soulId,memoryId,revision))
        SELECT 1 FROM links WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1`,s,keys,s,keys);
    }
    const ordinal=()=>q.one(`INSERT INTO memory_sequence VALUES(1,1) ON CONFLICT(singleton) DO UPDATE SET
      ordinal=ordinal+1 RETURNING ordinal`).ordinal;
    function freeze(eventId,recipient,purpose) {
      const p=resident(recipient);
      check(p && p.soulId===subject(recipient),'INVALID_AUDIENCE');
      q.run('INSERT INTO memory_delivery_scope VALUES(?,?,?,?,?)',eventId,recipient,purpose,p.generation,ordinal());
    }
    function delivery(d,filtered) {
      const p=resident(d.recipientRef);
      const scope=q.one(`SELECT generation,causal FROM memory_delivery_scope WHERE eventId=? AND recipientRef=? AND purpose=?`,d.eventId,d.recipientRef,d.purpose);
      const n=scope?.generation??p?.generation;
      const seg=p && segment(p.soulId,n);
      check(p && p.soulId===subject(d.recipientRef) && seg?.worldInstanceId===world && seg.personaId===d.recipientRef &&
        (seg.cutoff===null || d.seq<=seg.cutoff) && !blocked(p.soulId),'INVALID_AUDIENCE');
      const {eventId,consumerId,recipientRef,purpose,deliveryVersion,commitRef,seq}=d;
      const record={eventId,consumerId,recipientRef,purpose,deliveryVersion,commitRef,seq,filtered,
        fingerprint:digest([d.payload,d.permissionVersion,d.occurredAt,d.kind])};
      enqueue({...p,generation:n},{type:'inbox',delivery:record},digest([world,eventId,consumerId,recipientRef,purpose]));
      return {...record,generation:n,causal:scope?.causal??0};
    }
    function acknowledged(d) {
      return !!one(`SELECT 1 FROM memory_inbox WHERE origin=? AND eventId=? AND consumerId=? AND recipientRef=? AND purpose=? AND commitRef=?
        AND deliveryVersion<=?`,world,d.eventId,d.consumerId,d.recipientRef,d.purpose,d.commitRef,d.deliveryVersion);
    }
    function enqueue(p,x,commandId) {
      check(local.isTransaction && group,'TRANSACTION_REQUIRED');
      const payload=JSON.stringify({...x,world,soulId:p.soulId,personaId:p.personaId,generation:p.generation,
        permissionVersion:p.permissionVersion,runtimeGeneration:p.runtimeGeneration,epoch:head(p.soulId).epoch});
      const fingerprint=digest(JSON.parse(payload));
      const prev=q.one('SELECT fingerprint,state FROM memory_commands WHERE commandId=?',commandId);
      if (prev) {check(prev.state!=='rejected' && prev.fingerprint===fingerprint,'CONFLICT');return;}
      q.run('INSERT INTO memory_commands(commandId,batch,personaId,fingerprint,payload) VALUES(?,?,?,?,?)',commandId,group,p.personaId,fingerprint,payload);
      dirty=true;
    }
    function put(c,record) {
      const d=record.delivery??c.delivery;
      const p=d?{...resident(c.personaId),generation:d.generation}:identity(c);
      check(p?.soulId && (!d || !d.filtered && p.soulId===subject(c.personaId) && p.permissionVersion===c.permissionVersion),'FORBIDDEN');
      let {origin=world,sourceId,category,memoryId:id}=record;
      if (id) {
        const old=entry(p.soulId,id);check(old?.category===category,'STALE_VERSION');
        origin=old.origin;sourceId=old.sourceId;
      }
      check(typeof sourceId==='string' && !!sourceId && !!category && (origin===world || id),'INVALID_ARGUMENT');
      id=idOf(p.soulId,origin,category,sourceId);
      const prior=entry(p.soulId,id);
      const pending=q.one(`SELECT json_extract(payload,'$.expectedRevision') revision FROM memory_commands
        WHERE batch=? AND json_extract(payload,'$.memoryId')=? AND state='pending' ORDER BY rowid DESC LIMIT 1`,group,id);
      const expected=pending?pending.revision+1:prior?.revision??0;
      check((record.expectedRevision??expected)===expected,'STALE_VERSION');
      const commandId=digest([world,p.soulId,c.turnId??c.requestId??group,c.callId??'',category,id,expected]);
      const x={type:'write',self:true,owner:false,scopeWorld:world,...record,origin,sourceId,memoryId:id,expectedRevision:expected,
        delivery:d,causal:d?.causal??ordinal(),tick:d && category==='history'?record.body?.occurredAt:record.tick??tick(),turnId:c.turnId,callId:c.callId,leaseId:c.leaseId,requestId:c.requestId};
      if (d && category==='history') {
        const key=digest([world,d.eventId,d.consumerId,d.recipientRef,d.purpose]);
        const pending=q.one("SELECT payload FROM memory_commands WHERE commandId=? AND batch=? AND state='pending'",key,group);
        check(pending,'MISSING_DELIVERY');
        const job={...JSON.parse(pending.payload),history:x};
        q.run('UPDATE memory_commands SET payload=?,fingerprint=? WHERE commandId=?',JSON.stringify(job),digest(job),key);
      } else enqueue(p,x,commandId);
      return {memoryId:id,revision:expected+1};
    }
    // Register the compact, content-free result as the last command in the
    // same atomic registry batch. A lost town acknowledgement reuses it.
    function sleepReceipt(c,proposal,result) {
      const p=identity(c),key=digest(['sleep-consolidate',world,c.personaId,c.sleepActivityId]);
      const known=one('SELECT commitRef FROM memory_receipts WHERE commandId=? AND soulId=?',key,p.soulId);
      if (known) {
        const saved=JSON.parse(known.commitRef);
        check(saved.proposal===proposal,'CONFLICT');return saved.result;
      }
      if (result) enqueue(p,{type:'sleep-result',sleepActivityId:c.sleepActivityId,sleepLease:c.sleepLease,proposal,result},key);
      return null;
    }
    function reinforce(c,row,patch,mode) {
      const p=identity(c),id=row.memoryId??row.soulRow;
      if ((!c.turnId && !c.sleepActivityId) || !id) return;
      const adoption=digest([world,c.turnId??c.sleepActivityId,c.callId??mode,id]);
      const prior=q.one('SELECT state FROM memory_commands WHERE commandId=?',adoption);
      if (prior) {check(prior.state!=='rejected','CONFLICT');return;}
      const allowed=['consolidatedAt','recallCount','lastRecalledAt','stabilityDays','reachability','elapsedSeconds','ageSeconds','versionGap','importance'];
      const body=Object.fromEntries(Object.entries(patch).filter(([k])=>allowed.includes(k)));
      enqueue(p,{type:'reinforce',memoryId:id,body,tick:tick(),turnId:c.turnId,callId:c.callId},adoption);
    }
    function authorize(x,fingerprint) {
      const {soulId:s,personaId,generation}=x;
      check(digest(x)===fingerprint && x.world===world && subject(personaId)===s,'NEEDS_ATTENTION');
      const p=resident(personaId),seg=segment(s,generation);
      check(p?.soulId===s && seg?.worldInstanceId===world && seg.personaId===personaId,'FORBIDDEN');
      let expiresAt=Infinity;
      if (!x.delivery && x.type!=='revoke') {
        check(p.enabled && p.permissionVersion===x.permissionVersion && p.runtimeGeneration===x.runtimeGeneration &&
          p.generation===generation && current(p) && p.state==='PRESENT','FORBIDDEN');
        if (x.turnId && x.callId) {
          const call=q.one(`SELECT t.personaId,t.leaseId,t.expiresAt,t.state,n.state callState FROM turns t
            JOIN native_calls n USING(turnId) WHERE t.turnId=? AND n.callId=?`,x.turnId,x.callId);
          check(call?.personaId===personaId && (!x.leaseId || call.leaseId===x.leaseId) && ['returned','pending'].includes(call.callState)
            && call.state==='running' && Number.isSafeInteger(call.expiresAt),'FORBIDDEN');
          expiresAt=call.expiresAt;
        }
      }
      return {p,seg,expiresAt};
    }
    function apply({commandId,fingerprint,x},commitAt) {
      const {soulId:s,personaId,generation,memoryId:id}=x;
      const known=one('SELECT * FROM memory_receipts WHERE commandId=?',commandId);
      if (known) {check(known.revision>=0 && !known.commitRef.startsWith('rejected:') && known.fingerprint===fingerprint,'CONFLICT');return known.commitRef;}
      const {p,seg,expiresAt}=authorize(x,fingerprint);
      check(commitAt<expiresAt,'FORBIDDEN');
      let ref=x.delivery?.commitRef??randomUUID(),revision=0;
      if (x.type==='sleep-result') {
        ref=JSON.stringify({proposal:x.proposal,result:x.result});
      } else if (x.type==='inbox') {
        const d=x.delivery;
        check(d.filtered || p.enabled && p.permissionVersion===x.permissionVersion,'FORBIDDEN');
        run('INSERT INTO memory_inbox VALUES(?,?,?,?,?,?,?,?,?)',world,d.eventId,d.consumerId,d.recipientRef,d.purpose,d.deliveryVersion,d.fingerprint,ref,+d.filtered);
        if (x.history) {
          check(!d.filtered && d.purpose==='memory' && d.eventId===x.history.sourceId,'INVALID_AUDIENCE');
          revision=commit({...x.history,soulId:s,generation,permissionVersion:p.permissionVersion},commandId).revision;
        }
      } else if (x.type==='revoke') {
        if (x.channel) {
          if (!x.sharingOnly) for (const r of q.all(`SELECT DISTINCT sessionId FROM town_channel_inbox WHERE world=? AND personaId=?
            AND channel=? AND bindingVersion=? AND state='ACCEPTED' AND turnId IS NOT NULL AND sessionId<>''`,world,personaId,x.channel,x.bindingVersion)) {
            for (const e of all(`SELECT memoryId FROM memory_entries e ${joined} WHERE e.soulId=? AND e.status='active'
              AND g.scopeWorld=? AND g.session IN (?,?)`,s,world,r.sessionId,digest([r.sessionId,x.bindingVersion]))) revoke(s,e.memoryId);
          }
        } else for (const e of all(`SELECT memoryId FROM memory_entries e ${joined} WHERE e.soulId=? AND e.status='active'
          AND g.scopeWorld=? AND (g.permissionVersion<>? OR ?=0)`,s,world,p.permissionVersion,p.enabled)) revoke(s,e.memoryId);
      } else if (x.type==='reinforce') {
        const old=entry(s,id);
        check(old?.status==='active','STALE_VERSION');
        const prior=one('SELECT * FROM memory_reinforcement WHERE soulId=? AND memoryId=? ORDER BY rowid DESC LIMIT 1',s,id);
        const patch={...JSON.parse(prior?.body??'{}'),...x.body};
        run('INSERT INTO memory_reinforcement VALUES(?,?,?,?,?)',s,id,commandId,JSON.stringify(patch),x.body.consolidatedAt?(prior?.anchor??old.ageAnchor):total(seg,x.tick));
      } else {
        if (x.delivery) check(acknowledged(x.delivery) && p.enabled && p.permissionVersion===x.permissionVersion,'FORBIDDEN');
        revision=commit(x,commandId).revision;
      }
      run('INSERT INTO memory_receipts VALUES(?,?,?,?,?)',commandId,s,fingerprint,ref,revision);return ref;
    }
    // Keep the original four-by-32 flush budget, but never split a batch.
    function pending(batch) {
      return q.all("SELECT * FROM memory_commands WHERE batch=? AND state='pending' ORDER BY rowid LIMIT 129",batch)
        .map(job=>({...job,x:JSON.parse(job.payload)}));
    }
    function validate(jobs,commitAt) {
      check(jobs.length<=128,'CONFLICT');
      // Check the epoch at registration before creating any new barrier.
      // A crashed batch may already own a contiguous prefix of barriers;
      // receipts only permit acknowledgement of that exact command.
      const epochs=new Map();
      for (const {x,commandId,fingerprint} of jobs) {
        check(digest(x)===fingerprint && x.world===world,'NEEDS_ATTENTION');
        const receipt=one('SELECT * FROM memory_receipts WHERE commandId=?',commandId);
        if (receipt) {
          check(receipt.revision>=0 && !receipt.commitRef.startsWith('rejected:') && receipt.fingerprint===fingerprint,'CONFLICT');
          continue;
        }
        const epoch=epochs.get(x.soulId)??x.epoch;
        const prior=one('SELECT priorEpoch FROM memory_changes WHERE changeId=? AND soulId=?',digest(['barrier',commandId]),x.soulId);
        check(!prior || prior.priorEpoch===epoch,'STALE_VERSION');
        epochs.set(x.soulId,epoch+Number(!!prior));
      }
      for (const [s,epoch] of epochs) check(head(s).epoch===epoch,'STALE_VERSION');
      // Pure policy revocation must retain the durable interruption protocol.
      if (jobs.every(j=>j.x.type==='revoke')) return;
      // Registry-only trial: no journal append, local ack or external callbacks.
      db.exec('SAVEPOINT memory_trial');
      try {
        for (const job of jobs) apply({...job,x:JSON.parse(job.payload)},commitAt);
        // A later replacement may have invalidated an earlier result, or a
        // replacement may itself have revoked one of its new dependencies.
        for (const {x} of jobs) if (x.type==='write' && (!x.status || x.status==='active')) {
          const e=entry(x.soulId,x.memoryId);
          check(e?.status==='active' && !one(`SELECT 1 FROM memory_sources d LEFT JOIN memory_entries p
            ON p.soulId=d.soulId AND p.memoryId=substr(d.dependsOn,1,64)
            WHERE d.soulId=? AND d.memoryId=? AND d.revision=? AND p.status IS NOT 'active' LIMIT 1`,
            x.soulId,x.memoryId,e.revision),'STALE_VERSION');
        }
      } finally {
        if (db.isTransaction) db.exec('ROLLBACK TO memory_trial; RELEASE memory_trial');
      }
    }
    function settled(id=null) {
      const rows=q.all(`SELECT commandId,personaId,state,payload,commitRef,fingerprint FROM memory_commands
        WHERE state!='committed' AND (? IS NULL OR personaId=?)`,id,id);
      return rows.every(r=>r.state==='rejected' && r.payload===null &&
        r.commitRef==='rejected:'+digest(['barrier',r.commandId]) && !!one(`SELECT 1 FROM memory_receipts
          WHERE commandId=? AND soulId=? AND fingerprint=? AND commitRef=? AND revision=-1`,
          r.commandId,subject(r.personaId),r.fingerprint,r.commitRef));
    }
    function flush(registeredAt) {
      let remaining=128;
      for (let i=0;i<4;i++) {
        const row=q.one("SELECT * FROM memory_commands WHERE state='pending' ORDER BY rowid LIMIT 1");
        if (!row) break;
        const jobs=pending(row.batch);
        remaining-=jobs.length;
        check(remaining>=0,'NEEDS_ATTENTION');
        try {
          const commitAt=row.batch===group ? registeredAt : store.now();
          validate(jobs,commitAt);
          const changes=[];
          for (const {x,commandId} of jobs) {
            if (x.type==='revoke' || x.type==='write' && x.expectedRevision && !x.reinforcementOnly) {
              const kind=x.type==='revoke'?'revoke':x.status==='forgotten'?'forget':x.status==='revoked'?'delete':'replace';
              changes.push(barrier(x,commandId,kind));
            }
          }
          verifyLog();
          const refs=tx(()=>jobs.map(job=>apply(job,commitAt)));
          local.exec('BEGIN IMMEDIATE');
          try {
            jobs.forEach(({commandId},j)=>q.run("UPDATE memory_commands SET state='committed',commitRef=?,payload=NULL WHERE commandId=?",refs[j],commandId));
            local.exec('COMMIT');
          } catch(e) {if (local.isTransaction) local.exec('ROLLBACK');throw e;}
          for (const changeId of changes) done(changeId);
        } catch(e) {
          for (const {commandId} of jobs) q.run(`UPDATE memory_commands SET attempts=attempts+1,
            state=CASE WHEN attempts>=2 THEN 'NEEDS_ATTENTION' ELSE state END WHERE commandId=? AND state='pending'`,commandId);
          throw e;
        }
      }
      check(settled(),'NEEDS_ATTENTION');
    }
    function transaction(endpoint,fn) {
      group=randomUUID();dirty=false;
      try {
        let commitAt;
        const result=endpoint.tx(localDb=>{
          const value=fn(localDb);
          if (dirty) {
            verifyLog();
            const jobs=pending(group);
            validate(jobs,store.now());
            beforeCommit(local,()=>{
              check(digest(pending(group))===digest(jobs),'CONFLICT');
              let deadline=Infinity;
              for (const {x,fingerprint} of jobs) {
                deadline=Math.min(deadline,authorize(x,fingerprint).expiresAt);
                if (x.type==='sleep-result' && x.sleepLease) {
                  const {turnId,leaseId,attemptId}=x.sleepLease;
                  const lease=q.one(`SELECT t.expiresAt FROM turns t JOIN gate_attempt a ON a.id=?
                    WHERE t.personaId=? AND t.turnId=? AND t.leaseId=? AND t.state='running'
                    AND a.task=? AND a.request_key=? AND a.state='settled' AND a.eligible=1`,
                    attemptId,x.personaId,turnId,leaseId,digest([turnId]),digest(['sleep-consolidate:'+x.sleepActivityId+':0']));
                  check(lease,'FORBIDDEN');deadline=Math.min(deadline,lease.expiresAt);
                }
              }
              commitAt=store.now();
              check(commitAt<deadline,'FORBIDDEN');
              return true;
            });
          }
          return value;
        });
        if (dirty) flush(commitAt);
        return result;
      } finally {group=null;dirty=false;}
    }
    function preflight(id) {
      verifyLog();
      return !blocked(subject(id)) && settled(id) && !q.one(`SELECT 1 FROM native_calls n JOIN turns t USING(turnId)
        WHERE t.personaId=? AND n.state='pending' LIMIT 1`,id);
    }
    function sync(personaId=null) {
      for (const p of q.all(`SELECT t.*,p.permissionVersion,p.runtimeGeneration,p.enabled FROM town_presence t JOIN people p USING(personaId)
        WHERE ? IS NULL OR personaId=?`,personaId,personaId)) {
        const prior=q.one('SELECT * FROM memory_fences WHERE personaId=?',p.personaId);
        if (prior && (prior.permissionVersion!==p.permissionVersion || prior.enabled && !p.enabled)) {
          const id=digest([world,p.soulId,prior.permissionVersion,prior.enabled]);
          enqueue(p,{type:'revoke',memoryId:id},digest(['revoke',id,p.permissionVersion,p.enabled]));
        }
        q.run('INSERT OR REPLACE INTO memory_fences VALUES(?,?,?)',p.personaId,p.permissionVersion,p.enabled);
      }
    }
    function policyChanged(personaId) {
      // Bootstrap policy migrations are reconciled by sync() before readiness.
      if (group) sync(personaId);
    }
    function retireChannel({personaId,channel,bindingVersion,shareVersion,sharingOnly}) {
      const p=resident(personaId);if (!p) return;
      const id=digest([world,p.soulId,channel,bindingVersion,sharingOnly?shareVersion:null]);
      enqueue(p,{type:'revoke',memoryId:id,channel,bindingVersion,sharingOnly},digest(['retire',id]));
    }
    function resume() {
      flush();
      for (const row of all("SELECT * FROM memory_changes WHERE endpoint=? AND status='BLOCKED'",world)) {
        const match=q.all("SELECT commandId FROM memory_commands WHERE state='committed'").find(c=>digest(['barrier',c.commandId])===row.changeId);
        check(match && one('SELECT 1 FROM memory_receipts WHERE commandId=? AND revision>=0',match.commandId),'NEEDS_ATTENTION');done(row.changeId);
      }
      verifyLog();
    }
    // I03/I06: an effective assertion belongs to its subject, not to the
    // original audience. Never widen list() for notes, habits or originals.
    const searchReady=()=>!!one("SELECT 1 FROM sqlite_schema WHERE name='memory_terms'");
    function searchFilter(s,{query='',tokens=[],allTerms=false},args,assertions=false) {
      const terms=[...new Set([query,...tokens].filter(Boolean).map(t=>normalized(t).slice(0,128)).filter(Boolean))].slice(0,24);
      if (!terms.length) return '';
      const indexed=searchReady();
      if (!indexed && !assertions) return ' AND 0';
      const filters=[];
      if (indexed) {
        const long=terms.filter(t=>Array.from(t).length>=3);
        if (long.length) {
          filters.push('SELECT rowid FROM memory_terms WHERE terms MATCH ? AND soulId=?');
          args.push(long.map(t=>'"'+t.replaceAll('"','""')+'"').join(allTerms?' AND ':' OR '),s);
        }
        for (const t of terms) if (Array.from(t).length<3) {
          filters.push('SELECT doc FROM temp.memory_postings WHERE term>=? AND term<?');
          args.push(t,t+'\u{10ffff}');
        }
      }
      const match=indexed?`e.rowid IN (${filters.join(allTerms?' INTERSECT ':' UNION ALL ')})`:'0';
      if (!assertions) return ` AND ${match}`;
      // Legacy assertions absent from the self-only index are still the
      // person's. Do not apply this fallback to original messages or notes.
      args.push(JSON.stringify(terms));
      const missing=indexed?'NOT EXISTS (SELECT 1 FROM memory_terms WHERE rowid=e.rowid)':'1';
      const hit=`(instr(ema_cognition_term(json_extract(r.body,'$.subject')),t.value)>0 OR
        instr(ema_cognition_term(json_extract(r.body,'$.value')),t.value)>0)`;
      const fallback=allTerms ? `NOT EXISTS (SELECT 1 FROM json_each(?) t WHERE NOT ${hit})` :
        `EXISTS (SELECT 1 FROM json_each(?) t WHERE ${hit})`;
      return ` AND (${match} OR (${missing} AND ${fallback}))`;
    }
    function ownCognitions(c,options={}) {
      const {kind,limit=128,query='',tokens,ids,purpose,exact,oldest,offset=0}=options;
      const {soulId:s}=identity(c);
      const archived=ids || exact || (purpose==='recall' && (query || tokens?.length));
      const args=[s,assertionKinds];
      let filter='';
      if (kind) {filter+=" AND json_extract(r.body,'$.kind')=?";args.push(kind);}
      if (ids) {filter+=' AND e.memoryId IN (SELECT value FROM json_each(?))';args.push(JSON.stringify(ids));}
      if (exact) {
        filter+=` AND ema_assertion_key(json_extract(r.body,'$.subject'))=?
          AND ema_assertion_key(json_extract(r.body,'$.value'))=? AND json_extract(r.body,'$.targetHint') IS ?`;
        args.push(normalized(exact.subject),normalized(exact.value),exact.targetHint??null);
      }
      filter+=searchFilter(s,options,args,true);
      const rows=all(`SELECT e.memoryId,e.origin,e.sourceId,e.revision,r.body,g.permissionVersion,
        g.independent,g.session,g.owner,g.public FROM memory_entries e ${joined}
        WHERE e.soulId=? AND e.category='cognition' AND e.status='active'
        AND CASE WHEN ${assertionSQL} THEN (json_extract(r.body,'$.sleepState') IS NULL
          ${archived ? "OR json_extract(r.body,'$.sleepState')='archived'" : ''}) ${filter} END
        ORDER BY ${oldest?order.replaceAll('DESC','ASC'):order} LIMIT ? OFFSET ?`,...args,Math.min(512,Math.max(1,limit)),offset);
      return rows.map(r=>({...r,body:JSON.parse(r.body),category:'cognition',pastWorld:r.origin!==world,
        independent:!!r.independent,owner:!!r.owner,public:!!r.public}));
    }
    // Migration-era summaries cited local event IDs. Never look those up
    // under the current world's name or across arbitrary source worlds.
    function citationIds(c,origin,refs) {
      const {soulId:s}=identity(c);
      return refs.flatMap(ref=>[ref,idOf(s,origin,'history',ref)]);
    }
    // Visit labels are derived, not retroactively indexed in old originals.
    // Use indexed event kinds as additional candidates only for relevant
    // clues. Recheck the actual personal view before scoring any match.
    function passageTerms(s,options) {
      const terms=[options.query,...(options.tokens??[])].filter(Boolean).slice(0,24).map(normalized);
      if (!terms.length || !searchReady() || !one("SELECT 1 FROM sqlite_schema WHERE name='soul_transfers'")) return [];
      const names=all(`SELECT DISTINCT w.name FROM life_segments l JOIN world_registry w USING(worldInstanceId)
        WHERE l.soulId=?`,s).map(r=>normalized(r.name));
      const match=label=>terms.some(t=>label.includes(t) || names.some(name=>name.includes(t)));
      return [match('抵达 到达 初访 首次来到 再次回到 返回 归来 重返') && 'resident.arrived',
        match('离开 出发') && 'resident.departed'].filter(Boolean);
    }
    function list(c,category,options={}) {
      const {purpose='memory',limit=128,scope,oldest,offset=0,consolidated,ids,day}=options;
      const p=identity(c),s=p.soulId;
      if (!['memory','context','recall','sleep','notebook'].includes(purpose)) return [];
      const currentTick=tick(),age=total(segment(s,p.generation),currentTick);
      const publicUse=c.public || c.isPublicRoom || c.room==='public' || ['public','group'].includes(c.scope);
      const args=[s,category,world,p.permissionVersion,world,c.sessionId??'',+!!(publicUse || scope==='public')];
      const trips=category==='history' ? passageTerms(s,options) : [];
      let filter=searchFilter(s,options,args);
      if (trips.length) {
        filter=` AND ((1 ${filter}) OR e.rowid IN (SELECT rowid FROM memory_terms WHERE terms MATCH ? AND soulId=?))`;
        args.push(trips.map(t=>`"${t}"`).join(' OR '),s);
      }
      // Public conversation does not erase a resident's own sessionless
      // crossing. It grants neither public search scope nor a new audience.
      const personalVisit=category==='history' && publicUse && scope!=='public' && ['context','recall','memory'].includes(purpose);
      const ownTrip=personalVisit ? ` OR (g.independent=1 AND g.session='' AND
        json_extract(r.body,'$.source') IN ('resident.arrived','resident.departed') AND
        json_extract(r.body,'$.description.self')=1)` : '';
      // An actor's state-choice lookup is not an owner or public projection.
      // Keep ordinary goal history, recall and explicit public searches scoped.
      const ownGoal=category==='goal' && publicUse && !scope && c.lifeV3 && c.subjectKind==='persona' &&
        c.subjectId===c.personaId && c.turnId && c.leaseId &&
        (purpose==='context' && options.continuing===true || purpose==='memory' && options.localGoal && c.callId)
        ? ` OR (g.independent=1 AND g.session='' AND json_extract(r.body,'$.category')='intention'
          AND json_extract(r.body,'$.status') IN ('open','suspended'))` : '';
      if (scope==='personal' || purpose==='sleep') filter+=" AND g.session=''";
      if (scope==='session') filter+=" AND g.session<>''";
      if (ids) {filter+=' AND e.memoryId IN (SELECT value FROM json_each(?))';args.push(JSON.stringify(ids));}
      if (category==='goal' && options.localGoal) {
        filter+=' AND e.memoryId=?';args.push(idOf(s,world,category,options.localGoal));
      }
      // A previous stay (even here) is not a local plan. Restrict before
      // paging so commitments and closed intentions cannot crowd out edits.
      if (category==='goal' && options.continuing) {
        filter+=` AND g.independent=1 AND g.session='' AND json_extract(r.body,'$.category')='intention'
          AND json_extract(r.body,'$.status') IN ('open','suspended') AND json_extract(r.body,'$.expiresAt') IS NULL
          AND (e.origin<>? OR e.generation<>? OR json_extract(r.body,'$.detached')=1)`;
        args.push(world,p.generation);
      }
      if (day!==undefined) {filter+=' AND e.tick>=? AND e.tick<?';args.push(day,day+86400);}
      if (typeof consolidated==='boolean') filter+=` AND coalesce(json_extract(patch,'$.consolidatedAt'),
        json_extract(r.body,'$.consolidatedAt')) IS ${consolidated?'NOT':''} NULL`;
      if (category==='relation' && one("SELECT 1 FROM sqlite_schema WHERE name='soul_world_bindings'")) {
        filter+=` AND NOT ema_auto_contact(e.origin,
          (SELECT personaId FROM soul_world_bindings WHERE soulId=e.soulId AND worldInstanceId=e.origin),g.permissionVersion,
          (SELECT personaId FROM soul_world_bindings WHERE soulId=json_extract(r.body,'$.peerSoul') AND worldInstanceId=e.origin),
          json_extract(r.body,'$.eventId'),json_extract(r.body,'$.evidenceId'))`;
      }
      const rows=all(`SELECT e.*,r.body,g.permissionVersion,g.independent,g.session,g.owner,g.public,
          (SELECT body FROM memory_reinforcement a WHERE a.soulId=e.soulId AND a.memoryId=e.memoryId ORDER BY rowid DESC LIMIT 1) patch,
          (SELECT anchor FROM memory_reinforcement a WHERE a.soulId=e.soulId AND a.memoryId=e.memoryId ORDER BY rowid DESC LIMIT 1) anchor
        FROM memory_entries e ${joined} WHERE e.soulId=? AND e.category=? AND e.status='active' AND g.self=1
        AND (g.independent=1 OR (g.scopeWorld=? AND g.permissionVersion=?)) AND (g.session='' OR (g.scopeWorld=? AND g.session=?))
        AND (?=0 OR g.public=1 ${ownTrip} ${ownGoal}) ${filter}
        ORDER BY ${oldest?order.replaceAll('DESC','ASC'):order} LIMIT ? OFFSET ?`,...args,Math.min(512,Math.max(1,limit)),offset);
      return rows.flatMap(r=>{
        const body=JSON.parse(r.body);
        if (category==='history') {
          if (body.description?.self===true && ['resident.arrived','resident.departed'].includes(body.source)) {
            const v=passage(s,r.origin,r.generation,body.source==='resident.arrived');
            if (v && v.tick===body.occurredAt && (v.eventId ? v.eventId===r.sourceId : one(`SELECT 1 FROM memory_inbox
                WHERE origin=? AND eventId=? AND recipientRef=? AND consumerId='personal' AND purpose='memory' AND filtered=0`,
                r.origin,r.sourceId,v.personaId))) {
              body.description.worldName=v.worldName;
              if (v.visit) body.description.visit=v.visit;
              if (v.cause && !publicUse) body.description.cause=v.cause;
            } else if (personalVisit && !r.public) return [];
          }
          Object.assign(body,JSON.parse(r.patch));body.ageSeconds=Math.max(0,age-r.ageAnchor);
          body.elapsedSeconds=Math.max(0,age-(r.anchor??r.ageAnchor));
        }
        const {memoryId,revision,sourceId,origin,permissionVersion,independent,session,owner}=r;
        return {memoryId,revision,sourceId,origin,category,permissionVersion,body,independent:!!independent,
          session,owner:!!owner,public:!!r.public,atTick:currentTick,pastWorld:origin!==world};
      });
    }
    const authority=p=>digest([secret,p.soulId,p.generation,p.runtimeGeneration,p.permissionVersion,head(p.soulId).viewerEpoch]);
    function fence(id) {
      const p=identity({personaId:id});return digest([authority(p),head(p.soulId).epoch]);
    }
    function version(id) {
      const p=identity({personaId:id}),auth=authority(p);
      const v=new Map(all('SELECT tab,version FROM memory_views WHERE soulId=?',p.soulId).map(r=>[r.tab,r.version]));
      const views=Object.fromEntries(tabs.map(tab=>[tab,digest([auth,tab,v.get(tab)??0])]));
      // /all is a read-only union, not another section in the stored projection.
      views.all=digest([auth,'all',views]);
      return {authority:auth,views};
    }
    function mutationOf(s,tab) {
      return tab==='all' ? one('SELECT coalesce(sum(mutation),0) n FROM memory_views WHERE soulId=?',s).n
        : one('SELECT mutation FROM memory_views WHERE soulId=? AND tab=?',s,tab)?.mutation??0;
    }
    function keep(map,key,value) {
      if (map.size>=2048) map.delete(map.keys().next().value);
      map.set(key,{...value,expires:store.now()+300_000});return key;
    }
    const pages=new WeakMap();
    function page(b,nonce) {
      check(b?.schemaVersion===2,'CLIENT_UPDATE_REQUIRED');
      check(exact(b,['id','schemaVersion','tab','cursor',...('filter' in b?['filter']:[]),...('anchorRef' in b?['anchorRef']:[])]) &&
        (b.tab==='all' || tabs.includes(b.tab)) && typeof b.id==='string' && (b.cursor===null || typeof b.cursor==='string' && b.cursor.length<=128) &&
        (!('anchorRef' in b) || b.cursor===null && typeof b.anchorRef==='string' && b.anchorRef.length>0 && b.anchorRef.length<=128) &&
        (!('filter' in b) || typeof b.filter==='string' && [...Object.keys(labels),...tabs,'identity','passage','exchange','summary','moment'].includes(b.filter)));
      const p=identity({personaId:b.id}),s=p.soulId,{tab,filter}=b;
      const v=version(b.id),scope=digest([v.authority,tab,filter??'',nonce??'']),now=store.now();
      const mutation=mutationOf(s,tab);
      let snap={scope,mutation,high:head(s).watermark,viewVersion:v.views[tab]},direction='next',boundary;
      if (b.cursor!==null) {
        const token=tokens.get(b.cursor);
        check(token?.scope===scope && token.expires>now && token.mutation===mutation,'STALE_VERSION');
        ({direction,boundary}=token);snap=token;
      }
      const sections=tab==='all'?tabs:[tab];
      // Authorize current keys before counting or paging. A timeline entry is
      // unique within a section; all its copies have the same personal time.
      const where=`t.soulId=? AND t.watermark<=?${filter?' AND t.category=?':''} AND EXISTS (
        SELECT 1 FROM memory_entries e ${joined} WHERE e.soulId=t.soulId AND e.memoryId=t.memoryId
          AND e.watermark=t.watermark AND e.status='active' AND r.status='active' AND g.owner=1)`;
      const args=[s,snap.high,...(filter?[filter]:[])];
      const from=`FROM memory_timeline t WHERE ${where} AND t.tab IN (${sections.map(()=>'?').join(',')})`;
      if (b.anchorRef) {
        const anchor=anchors.get(b.anchorRef);
        check(anchor?.scope===scope && anchor.expires>now,'ANCHOR_GONE');
        const r=one(`SELECT t.* ${from} AND t.memoryId=?`,...args,...sections,anchor.memoryId);
        check(r,'ANCHOR_GONE');boundary=key(r);direction='anchor';
      }
      snap.total??=one(`SELECT count(DISTINCT t.memoryId) n ${from}`,...args,...sections).n;
      // Merge the indexed streams on the full, unique sort key. UNION removes
      // cross-section duplicates before LIMIT; only the final page reads bodies.
      const tuple='(generation,elapsed,causal,memoryId)',compare=direction==='anchor'?'<=':direction==='next'?'<':'>';
      const query=`SELECT generation,elapsed,causal,memoryId FROM memory_timeline t WHERE ${where} AND t.tab=?
        ${boundary?`AND ${tuple}${compare}(?,?,?,?)`:''}`;
      const rows=all(`${sections.map(()=>query).join(' UNION ')}
        ORDER BY ${direction==='prev'?order.replaceAll('DESC','ASC'):order} LIMIT 20`,
        ...sections.flatMap(name=>[...args,name,...(boundary??[])]));
      if (direction==='prev') rows.reverse();
      const cursor=(dir,r)=>{
        if (!r || !one(`SELECT 1 ${from} AND ${tuple}${dir==='next'?'<':'>'}(?,?,?,?) LIMIT 1`,...args,...sections,...key(r))) return null;
        return keep(tokens,randomUUID(),{...snap,direction:dir,boundary:key(r)});
      };
      const items=rows.map(row=>{
        const {memoryId}=row;
        const r=one(`SELECT e.*,r.body FROM memory_entries e ${joined} WHERE e.soulId=? AND e.memoryId=? AND g.owner=1 AND e.status='active' AND r.status='active'`,s,memoryId);
        check(r,'STALE_VERSION');
        const body=JSON.parse(r.body),anchorRef=keep(anchors,digest([scope,memoryId]),{scope,memoryId});
        if (r.category==='passage' && r.causal===-1) {
          body.title=passage(s,r.origin,r.generation,true,r.sourceId)?.visit??'抵达';
        }
        // Stable across tabs, stays and revisions, but never accepted as a cursor or edit capability.
        const recordRef=digest(['owner-record-v1',databaseId,s,memoryId]);
        const item={anchorRef,recordRef,category:body.kind??r.category,isSummary:r.category==='summary',
          precision:r.tick!==null?'exact':r.generation?'segment':'unknown',at:r.tick,...presentation(r,body)};
        if (nonce && item.title!=='历史记录') {
          const fields=r.category==='cognition'?{kind:'cognition',cognitionKind:body.kind,subject:body.subject,value:body.value,editableSubject:!['self_alias','owner_alias'].includes(body.kind)}:
            r.category==='summary'?{kind:'summary',text:body.summaryText,tags:body.semanticTags??[]}:
            r.category==='note'?{kind:'note',tab:body.kind,title:body.title,text:body.text,...(body.kind==='plans' && {progress:body.progress})}:
            r.category==='identity'?{kind:'persona_identity',name:body.name,address:body.address}:null;
          if (fields) {
            const editRef=keep(edits,randomUUID(),{nonce,auth:v.authority,s,memoryId,revision:r.revision,kind:fields.kind});
            Object.assign(item,{editable:true,editTarget:{...fields,editRef}});
          }
        }
        return item;
      });
      const response={items,total:snap.total,prevCursor:cursor('prev',rows[0]),nextCursor:cursor('next',rows.at(-1)),viewVersion:snap.viewVersion,state:items.length?'ready':'empty'};
      pages.set(response,{auth:v.authority,mutation,s,tab});return response;
    }
    function validPage(id,response) {
      const old=pages.get(response);
      return old?.auth===authority(identity({personaId:id})) && old.mutation===mutationOf(old.s,old.tab);
    }
    function rename(personaId,requestId,name,address) {
      const p=identity({personaId});
      const r=one("SELECT * FROM memory_entries WHERE soulId=? AND category='identity' AND status='active'",p.soulId);
      check(r,'NEEDS_ATTENTION');
      put({personaId,requestId},{category:'identity',memoryId:r.memoryId,body:{name,address},self:false,owner:true,
        administrative:true,author:'identity',expectedRevision:r.revision});
    }
    function editTarget({personaId,nonce,targetKind,editRef}) {
      const p=identity({personaId}),target=edits.get(editRef);
      check(target?.nonce===nonce && target.auth===authority(p) && target.kind===targetKind && target.expires>store.now(),'FORBIDDEN');
      const r=one(`SELECT e.*,r.body,g.independent,g.owner,g.self,g.public,g.session,g.scopeWorld FROM memory_entries e ${joined}
        WHERE e.soulId=? AND e.memoryId=? AND e.revision=? AND g.owner=1 AND e.status='active'`,p.soulId,target.memoryId,target.revision);
      check(r,'STALE_VERSION');return {...r,body:JSON.parse(r.body),expectedRevision:r.revision};
    }
    return {bind,transaction,resume,sync,localIntent,policyChanged,preflight,validPage,compatible,fence,retireChannel,freeze,delivery,acknowledged,put,reinforce,sleepReceipt,list,ownCognitions,searchReady,citationIds,version,page,editTarget,rename,
      ready:()=>{try {verifyLog();return !one("SELECT 1 FROM memory_changes WHERE status='BLOCKED' LIMIT 1");}catch{return false;}},
      tick:()=>tick(),proof:s=>({watermark:head(s).watermark,epoch:head(s).epoch})};
  }
  function birth(s,world,persona,tick,profile) {
    begin(s,1,world,persona,tick,store.now());
    if (profile) commit({soulId:s,generation:1,origin:world,category:'identity',sourceId:'identity',body:profile,tick,
      permissionVersion:profile.permissionVersion,self:false,owner:true,author:'identity'},digest(['birth',s]));
  }
  function arrival(r,departure,arrival) {
    const {tick}=arrival;
    const {soulId:s,fromWorld:from,toWorld:to,generation:n}=r;
    end(s,n-1,r.sourceTick,r.seq);begin(s,n,to,r.targetId,tick,store.now());
    for (const [origin,generation,at,title] of [[from,n-1,r.sourceTick,'离开原世界'],[to,n,tick,'抵达']]) {
      const name=one('SELECT name FROM world_registry WHERE worldInstanceId=?',origin).name;
      const {eventId}=origin===from?departure:arrival;
      const receiptProof=digest([r.transferId,eventId,origin===from?r.preparation:r.targetReceipt,r.summary]);
      commit({soulId:s,origin,generation,category:'passage',sourceId:r.transferId,tick:at,causal:origin===from?Number.MAX_SAFE_INTEGER:-1,permissionVersion:1,owner:true,
        body:{title,text:name,source:'穿越记录',eventId,receiptProof},author:'residence'},digest([r.transferId,origin]));
    }
  }
  // Migration uses the same revision writer. Staged records cannot be opened
  // by a runtime. The cursor and the admitted effects move in one transaction.
  function stage({paths,rows,backup,rounds=1}) {
    check(migrating && watermark===install().inputWatermark,'STALE_MEMORY_PLAN');
    const id=install().batchId;
    const manifest=()=>one('SELECT * FROM memory_migration WHERE batchId=?',id);
    if (install().status==='PREVIEW') tx(()=>{
      run('INSERT INTO memory_migration(batchId,backup,checksum,total) VALUES(?,?,?,?)',id,backup.name,backup.sha256,rows.length);
      for (const seg of paths) {
        begin(seg.soulId,seg.generation,seg.worldInstanceId,seg.personaId,seg.start);
        if (seg.end!==null) end(seg.soulId,seg.generation,seg.end,seg.cutoff);
      }
      run("UPDATE memory_install SET status='STAGING' WHERE singleton=1");
    });
    check(manifest()?.total===rows.length && manifest().failures<3,'NEEDS_ATTENTION');
    for (let round=0;round<rounds && manifest().checkpoint<rows.length;round++) {
      for (let batch=0;batch<4 && manifest().checkpoint<rows.length;batch++) {
        const pos=manifest().checkpoint;
        try {
          tx(()=>{
            const page=rows.slice(pos,pos+32);
            for (const [offset,r] of page.entries()) {
              run('INSERT INTO memory_manifest VALUES(?,?,?,?,?,?)',id,pos+offset,r.input,r.key,r.category,r.disposition);
              if (r.record && r.disposition!=='restricted') commit(r.record,r.input);
            }
            check(run('UPDATE memory_migration SET checkpoint=?,failures=0 WHERE batchId=? AND checkpoint=?',pos+page.length,id,pos).changes===1,'STALE_MEMORY_PLAN');
          });
        } catch (error) {
          tx(()=>run('UPDATE memory_migration SET failures=failures+1 WHERE batchId=?',id));throw error;
        }
      }
    }
    const remaining=rows.length-manifest().checkpoint;
    if (remaining) return {status:'STAGING',remaining,batchId:id};
    verifyLog();
    check(one('PRAGMA integrity_check').integrity_check==='ok' && !one('PRAGMA foreign_key_check'),'INVALID_ARCHIVE');
    check(one('SELECT count(*) n FROM memory_manifest WHERE batchId=?',id).n===rows.length &&
      !one(`SELECT 1 FROM memory_manifest m LEFT JOIN memory_entries e ON e.memoryId=m.sourceKey
        WHERE m.batchId=? AND (m.disposition='needs_review' OR (m.disposition='admitted' AND e.status IS NOT 'active')
        OR (m.disposition='inactive' AND e.status='active')) LIMIT 1`,id) &&
      !one(`SELECT 1 FROM memory_entries e LEFT JOIN memory_grants g USING(soulId,memoryId,revision)
        WHERE e.status='active' AND (g.soulId IS NULL OR (g.owner=0 AND g.self=0)) LIMIT 1`) &&
      !one(`SELECT 1 FROM soul_residency r LEFT JOIN life_segments l USING(soulId,generation,worldInstanceId)
        WHERE l.soulId IS NULL OR l.endTick IS NOT NULL LIMIT 1`),'MEMORY_RECONCILIATION_FAILED');
    tx(()=>run("UPDATE memory_install SET status='VERIFIED' WHERE singleton=1 AND status='STAGING'"));
    return {status:'VERIFIED',remaining:0,batchId:id};
  }
  function activate() {
    check(migrating,'FORBIDDEN');verifyLog();
    tx(()=>check(run("UPDATE memory_install SET status='ACTIVE' WHERE singleton=1 AND status='VERIFIED' AND inputWatermark=?",watermark).changes===1,'NEEDS_ATTENTION'));
    return {status:'ACTIVE',batchId:install().batchId,remaining:0};
  }
    function remediateMigrationTimestamps({resolveOrigin,apply=false}={}) {
    const inst=one("SELECT status,schemaVersion FROM memory_install WHERE singleton=1");
    if (!inst || inst.status!=="ACTIVE" || inst.schemaVersion!==2) {
      return {totalChanges:0,identity:0,ticks:0,formedTicks:0,applied:false};
    }
    const validTick=v=>Number.isSafeInteger(v) && v>=0?v:null;
    const msToTick=v=>Number.isSafeInteger(v) && v>=0?Math.floor(v/1000):null;
    const entryUpdates=[],bodyUpdates=[],resolvedTicks=new Map();
    const segStmt=db.prepare("SELECT * FROM life_segments WHERE soulId=? AND worldInstanceId=? ORDER BY (endTick IS NULL) DESC, generation DESC LIMIT 1");
    const segGenStmt=db.prepare("SELECT * FROM life_segments WHERE soulId=? AND generation=?");

    for (const row of all(`SELECT e.soulId,e.memoryId,e.origin,e.generation,e.tick,e.elapsed,e.ageAnchor
      FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
      WHERE e.category='identity' AND r.author='migration'`)) {
      const seg=segStmt.get(row.soulId,row.origin);
      if (!seg) continue;
      const gen=seg.generation,tick=seg.startTick??null,elapsed=tick===null?-1:0,ageAnchor=seg.elapsed??0;
      if (row.generation!==gen || row.tick!==tick || row.elapsed!==elapsed || row.ageAnchor!==ageAnchor) {
        entryUpdates.push({kind:"identity",soulId:row.soulId,memoryId:row.memoryId,generation:gen,tick,elapsed,ageAnchor});
      }
    }

    for (const row of all(`SELECT e.soulId,e.memoryId,e.origin,e.category,e.sourceId,e.status,e.generation,e.elapsed,e.ageAnchor,r.body
      FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
      WHERE e.generation>0 AND e.tick IS NULL AND r.author='migration'
        AND e.category IN ('cognition','summary','exchange','moment','note','goal')`)) {
      const body=row.body?JSON.parse(row.body):null;
      let tick=null;
      if (row.category==="cognition") {
        tick=body?msToTick(body.updatedAt??body.createdAt):validTick(resolveOrigin?.(row.origin,"cognitionTick",row.sourceId));
      } else if (row.category==="summary") {
        tick=body?msToTick(body.createdAt):validTick(resolveOrigin?.(row.origin,"summaryTick",row.sourceId));
      } else if (row.category==="note") {
        tick=validTick(body?.at)??validTick(resolveOrigin?.(row.origin,"noteTick",row.sourceId));
      } else if (row.category==="exchange") {
        tick=validTick(resolveOrigin?.(row.origin,"exchangeTick",row.sourceId));
      } else if (row.category==="moment") {
        tick=validTick(resolveOrigin?.(row.origin,"momentTick",row.sourceId));
      } else if (row.category==="goal") {
        tick=validTick(body?.occurredAt)??validTick(resolveOrigin?.(row.origin,"goalTick",{sourceId:row.sourceId,body}));
      }
      if (tick===null) continue;
      const seg=segGenStmt.get(row.soulId,row.generation);
      if (!seg) continue;
      const elapsed=Math.max(0,tick-(seg.startTick??0));
      const ageAnchor=(seg.elapsed??0)+elapsed;
      entryUpdates.push({kind:"tick",soulId:row.soulId,memoryId:row.memoryId,generation:row.generation,tick,elapsed,ageAnchor});
      resolvedTicks.set(row.soulId+"\0"+row.origin+"\0"+row.category+"\0"+row.sourceId,tick);
    }

    for (const row of all(`SELECT e.soulId,e.memoryId,e.origin,e.sourceId,e.revision,r.body,g.self
      FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
      JOIN memory_grants g USING(soulId,memoryId,revision)
      WHERE e.category='cognition' AND e.status='active' AND r.author='migration' AND r.body IS NOT NULL`)) {
      const body=JSON.parse(row.body);
      if (body.supersedesId==null || validTick(body.formedTick)!==null) continue;
      let formedTick=validTick(resolveOrigin?.(row.origin,"formedTick",{sourceId:row.sourceId,supersedesId:body.supersedesId,createdAt:body.createdAt}));
      if (formedTick===null) {
        const prevTick=resolvedTicks.get(row.soulId+"\0"+row.origin+"\0cognition\0"+body.supersedesId);
        const prev=one("SELECT e.tick,r.body FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision) WHERE e.soulId=? AND e.origin=? AND e.category='cognition' AND e.sourceId=?",row.soulId,row.origin,body.supersedesId);
        const prevCreated=prev?.body?msToTick(JSON.parse(prev.body).createdAt):null;
        formedTick=validTick(prevTick)??validTick(prev?.tick)??prevCreated??msToTick(body.createdAt);
      }
      if (formedTick===null) continue;
      body.formedTick=formedTick;
      bodyUpdates.push({soulId:row.soulId,memoryId:row.memoryId,revision:row.revision,body,self:!!row.self});
    }

    const identityCount=entryUpdates.filter(u=>u.kind==="identity").length;
    const ticksCount=entryUpdates.filter(u=>u.kind==="tick").length;
    const formedTicksCount=bodyUpdates.length;
    const totalChanges=identityCount+ticksCount+formedTicksCount;
    if (!apply || totalChanges===0) {
      return {totalChanges,identity:identityCount,ticks:ticksCount,formedTicks:formedTicksCount,applied:false};
    }

    verifyLog();
    tx(()=>{
      const touchedSouls=new Set(),touchedTabs=new Set();
      for (const u of entryUpdates) {
        run("UPDATE memory_entries SET generation=?,tick=?,elapsed=?,ageAnchor=? WHERE soulId=? AND memoryId=?",
          u.generation,u.tick,u.elapsed,u.ageAnchor,u.soulId,u.memoryId);
        run("UPDATE memory_timeline SET generation=?,elapsed=? WHERE soulId=? AND memoryId=?",
          u.generation,u.elapsed,u.soulId,u.memoryId);
        touchedSouls.add(u.soulId);
        for (const tab of visible(u.soulId,u.memoryId)) touchedTabs.add(u.soulId+"\0"+tab);
      }
      for (const b of bodyUpdates) {
        const json=JSON.stringify(b.body);
        run("UPDATE memory_revisions SET body=? WHERE soulId=? AND memoryId=? AND revision=?",
          json,b.soulId,b.memoryId,b.revision);
        if (b.self) {
          run("UPDATE memory_terms SET terms=? WHERE rowid=(SELECT rowid FROM memory_entries WHERE soulId=? AND memoryId=?)",
            json.normalize("NFKC").toLowerCase(),b.soulId,b.memoryId);
        }
        touchedSouls.add(b.soulId);
        for (const tab of visible(b.soulId,b.memoryId)) touchedTabs.add(b.soulId+"\0"+tab);
      }
      for (const key of touchedTabs) {
        const [s,tab]=key.split("\0");
        bump(s,tab,true);
      }
      for (const s of touchedSouls) {
        run("UPDATE memory_heads SET viewerEpoch=viewerEpoch+1 WHERE soulId=?",s);
      }
    });
    return {totalChanges,identity:identityCount,ticks:ticksCount,formedTicks:formedTicksCount,applied:true};
  }
  return {world,birth,arrival,begin,end,commit,verifyLog,verifyStartup,remediateMigrationTimestamps,pendingIntent,install,stage,activate};
}
