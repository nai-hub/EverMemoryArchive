// I11 installation manager. Only this host resolves a world ID to a path.
import {randomUUID} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {personalMemory} from './soul-memory.mjs';
import {checkMemoryStartup} from './town-archive.mjs';
import {openStore} from './store.mjs';
import {acquireWriter,archiveLayout,databaseExists,exists,privateDir,privateFile} from './town-maintenance.mjs';
import {digest} from './runtime.mjs';
import {applicationBudget,checkLedger} from './gate.mjs';
import {choiceFactory,choiceGrant} from './soul-choices.mjs';
import {soulHistory} from './soul-history.mjs';
import {soulTransfers} from './soul-transfer.mjs';
import {openTown} from './town.mjs';
import {exact,requireThat} from './town-identity.mjs';
import {SEASIDE_INSTANCE as legacy,SEASIDE_PACK as seaside,WORLD_PRESETS} from './world-pack.mjs';
import {worldDrafts} from './world-pack-ai.mjs';
import {designPreview,validateDesign} from './world-design.mjs';
import {exportWorldPack,importWorldPack} from './world-pack-archive.mjs';

const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const running=mode=>mode==='normal'||mode==='eco';
const reply=(body,status=200)=>({status,body});
const modStatus={MOD_INVALID:400,MOD_FORBIDDEN:403,MOD_STALE:409,MOD_CONFLICT:409,MOD_BUSY:409,
  MOD_ATOMIC_REQUIRED:503,MOD_REPAIR_REQUIRED:503};
const errorStatus={INVALID_ARGUMENT:400,INVALID_WORLD_PACK:400,FORBIDDEN:403,NOT_FOUND:404,
  DELIVERY_REVIEW_REQUIRED:409,STALE_VERSION:409,CONFLICT:409,PAUSED:409,NEEDS_ATTENTION:503,UNSUPPORTED_TEMPLATE:400,
  BUDGET_DENIED:429,TIMEOUT:504,ALREADY_ACCEPTED:409,CAPABILITY_UNAVAILABLE:503};
function decodeBytes(value,max) {
  requireThat(typeof value==='string' && value.length<=Math.ceil(max/3)*4,'INVALID_WORLD_PACK');
  const bytes=Buffer.from(value,'base64');
  requireThat(bytes.length<=max && bytes.toString('base64')===value,'INVALID_WORLD_PACK');
  return bytes;
}
const schema=`CREATE TABLE IF NOT EXISTS world_registry(
  worldInstanceId TEXT PRIMARY KEY,packId TEXT NOT NULL,packVersion TEXT NOT NULL,name TEXT NOT NULL,
  databaseId TEXT UNIQUE,mode TEXT NOT NULL,revision INTEGER NOT NULL,runGeneration INTEGER NOT NULL,
  lifecycle TEXT NOT NULL,anchorTick INTEGER NOT NULL,anchorMs INTEGER NOT NULL,draft TEXT, residents INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE TABLE IF NOT EXISTS soul_registry(soulId TEXT PRIMARY KEY,birthWorldId TEXT NOT NULL,createdAt INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS soul_world_bindings(soulId TEXT NOT NULL REFERENCES soul_registry,worldInstanceId TEXT NOT NULL REFERENCES world_registry,
    personaId TEXT NOT NULL,PRIMARY KEY(soulId,worldInstanceId),UNIQUE(worldInstanceId,personaId)) STRICT;
  CREATE TABLE IF NOT EXISTS soul_residency(soulId TEXT PRIMARY KEY REFERENCES soul_registry,worldInstanceId TEXT NOT NULL REFERENCES world_registry,
    generation INTEGER NOT NULL,state TEXT NOT NULL,transferId TEXT) STRICT;
  CREATE TABLE IF NOT EXISTS choice_requests(requestId TEXT PRIMARY KEY,commandDigest TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS universe_commands(requestId TEXT PRIMARY KEY,commandDigest TEXT NOT NULL,result TEXT NOT NULL) STRICT;`;

function inspectWorld(file,id,projectId,expected,{creating=false,verify}={}) {
  requireThat(databaseExists(file),'NEEDS_ATTENTION');
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const row=db.prepare('SELECT * FROM ema_store WHERE singleton=1').get();
    requireThat(row?.project_id===projectId && row.world_instance_id===id && row.recovery_generation===1 &&
      (!expected || row.database_id===expected),'NEEDS_ATTENTION');
    // A crash may leave just the scoped store header before town's first
    // transaction. Only a pending creation can resume from that exact state.
    if (creating && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name!='ema_store'").get()) return;
    const tick=db.prepare('SELECT tick FROM world_clock').get().tick;
    verify?.(db,id);
    return {databaseId:row.database_id,tick};
  } finally {db.close();}
}
export async function openUniverse({folder,projectId,clock=Date.now,automatic=true,options={},createTown=openTown,draftRoute,modAuthority,
  rootLocked=false,handover,legacyEnforced=options.budgetMode==='enforced'?true:'configured',authorized=()=>true}) {
  const unlock=rootLocked?()=>{}:acquireWriter(folder);
  const file=join(folder,'universe.sqlite'),rootFile=join(folder,'town.sqlite'),worlds=join(folder,'worlds');
  const handles=new Map(),issues=new Set(),scopes=new Map(),inflight=new Set();
  let store,memory,budget,draft,transfers,grant,history,timer,ready=false,ledgerIssue,closing=false,stop,cursor=0,management=Promise.resolve();
  const get=(sql,...args)=>store.db.prepare(sql).get(...args);
  const all=(sql,...args)=>store.db.prepare(sql).all(...args);
  const write=(sql,...args)=>store.db.prepare(sql).run(...args);
  const rows=()=>all('SELECT * FROM world_registry ORDER BY rowid');
  const lookup=id=>get('SELECT * FROM world_registry WHERE worldInstanceId=?',id);
  const scope=id=>{
    if (!scopes.has(id)) scopes.set(id,randomUUID());
    return scopes.get(id);
  };
  const now=()=>store.now();
  // Keep healthy worlds usable, but never admit an attempt against a
  // partial ledger. Only a new verified boot may lift this restriction.
  function verify(local,id) {
    try {checkLedger(local,store.db,id);}
    catch {ledgerIssue='INCOMPLETE_LEDGER';}
  }
  function appBudget({history=true}={}) {
    const snapshot=budget.view({history:history && !ledgerIssue});
    return ledgerIssue?{...snapshot,ledgerIssue,denied:true,remaining:0}:snapshot;
  }
  function schedule() {
    if (ready && !closing && automatic && handles.size && !timer) timer=setInterval(pulse,5000).unref();
  }
  function insert(id,pack,record) {
    const ms=now();
    write(`INSERT INTO world_registry(worldInstanceId,packId,packVersion,name,databaseId,mode,revision,runGeneration,lifecycle,anchorTick,anchorMs,draft)
      VALUES(?,?,?,?,?,'normal',1,0,?,?,?,?)`,id,pack.id,pack.version,pack.meta.name,record?.databaseId??null,
      record?'READY':'CREATING',record?.tick??Math.floor(ms/1000),ms,record||pack===seaside?null:JSON.stringify(pack));
  }
  const registry={
    local:(world,soul)=>get('SELECT personaId FROM soul_world_bindings WHERE worldInstanceId=? AND soulId=?',world,soul)?.personaId,
    validate(r) {
      const state=get('SELECT * FROM soul_residency WHERE soulId=?',r.soulId);
      const prepared=r.stage==='PREPARED',assigned=['ASSIGNED','ARRIVED'].includes(r.stage);
      requireThat(state && state.generation===r.generation-Number(prepared) &&
        state.worldInstanceId===(assigned?r.toWorld:r.fromWorld) && state.transferId===(prepared?null:r.transferId) &&
        state.state===(prepared || assigned?'RESIDENT':'IN_TRANSIT') && this.local(r.toWorld,r.soulId)===r.targetId &&
        this.local(r.fromWorld,r.soulId)===r.sourceId,'NEEDS_ATTENTION');
    },
    reserve(world,soul,persona) {
      if (!this.local(world,soul)) write('INSERT INTO soul_world_bindings VALUES(?,?,?)',soul,world,persona);
    },
    revoke(r) {
      requireThat(write(`UPDATE soul_residency SET generation=?,state='IN_TRANSIT',transferId=? WHERE soulId=? AND
        worldInstanceId=? AND generation=? AND state='RESIDENT' AND transferId IS NULL`,r.generation,r.transferId,
        r.soulId,r.fromWorld,r.generation-1).changes===1,'STALE_VERSION');
    },
    assign(r) {
      requireThat(this.local(r.toWorld,r.soulId)===r.targetId && this.local(r.fromWorld,r.soulId)===r.sourceId &&
        write(`UPDATE soul_residency SET worldInstanceId=?,state='RESIDENT' WHERE soulId=? AND worldInstanceId=?
          AND state='IN_TRANSIT' AND transferId=? AND generation=?`,r.toWorld,r.soulId,r.fromWorld,r.transferId,r.generation).changes===1,'STALE_VERSION');
    },
    finish(r,departure,arrival) {
      memory.arrival(r,departure,arrival);
      requireThat(write(`UPDATE soul_residency SET transferId=NULL WHERE soulId=? AND worldInstanceId=? AND generation=?
        AND state='RESIDENT' AND transferId=?`,r.soulId,r.toWorld,r.generation,r.transferId).changes===1,'STALE_VERSION');
    },
  };
  function residence(id) {
    // Only the arrival transaction can present the pending transfer ID.
    // Ordinary edits and actions wait for the registry to commit DONE.
    const current=({personaId,soulId,generation,transferId=null})=>!!get(`SELECT 1 FROM soul_residency r JOIN soul_world_bindings b USING(soulId,worldInstanceId)
      WHERE r.soulId=? AND r.worldInstanceId=? AND b.personaId=? AND r.generation=? AND r.state='RESIDENT' AND r.transferId IS ?
        AND NOT EXISTS(SELECT 1 FROM soul_transfers t WHERE t.soulId=r.soulId AND t.stage='PREPARED')`,soulId,id,personaId,generation,transferId);
    function claim(row,profile) {
      return store.tx(()=>{
        const {personaId,soulId,generation}=row;
        if (!get('SELECT 1 FROM soul_registry WHERE soulId=?',soulId)) {
          requireThat(row.state==='STAGED' && generation===1,'NEEDS_ATTENTION');
          write('INSERT INTO soul_registry VALUES(?,?,?)',soulId,id,now());
          write('INSERT INTO soul_world_bindings VALUES(?,?,?)',soulId,id,personaId);
          write("INSERT INTO soul_residency VALUES(?,?,1,'RESIDENT',NULL)",soulId,id);
          memory.birth(soulId,id,personaId,personal.tick(),profile);
        }
        return current(row);
      });
    }
    const subject=who=>get('SELECT soulId FROM soul_world_bindings WHERE worldInstanceId=? AND personaId=?',id,who)?.soulId;
    function historical({soulId,personaId,generation,transferId,state}) {
      if (registry.local(id,soulId)!==personaId) return false;
      const life=get('SELECT * FROM soul_residency WHERE soulId=?',soulId);
      if (!life || life.generation<generation) return false;
      const r=get(`SELECT * FROM soul_transfers WHERE soulId=? AND stage!='DONE'`,soulId);
      if (r) registry.validate(r);
      if (state==='AWAY') return !!get(`SELECT 1 FROM soul_transfers WHERE transferId=? AND soulId=?
        AND fromWorld=? AND sourceId=? AND generation=? AND stage!='PREPARED'`,transferId,soulId,id,personaId,generation+1)
        && life.generation>generation && !(life.worldInstanceId===id && life.state==='RESIDENT');
      if (state==='STAGED') return r && r.transferId===transferId && r.toWorld===id && r.generation===generation &&
        ['DEPARTED','STAGED','ASSIGNED'].includes(r.stage);
      if (state!=='PRESENT' || transferId || !r) return false;
      return r.fromWorld===id && r.generation===generation+1 && ['PREPARED','IN_TRANSIT'].includes(r.stage) ||
        r.toWorld===id && r.generation===generation && ['ASSIGNED','ARRIVED'].includes(r.stage);
    }
    const personal=memory.world(id,current,subject);
    return {current,claim,subject,historical,transferring:row=>transfers.transferring(row.soulId),
      reserved:persona=>transfers.reserved(id,persona),reservations:()=>transfers.reservations(id),
      soulAccess:{soulFor:subject,localFor:soul=>registry.local(id,soul),personal}};
  }
  async function start(row,unarchive) {
    const id=row.worldInstanceId,old=id===legacy,fresh=row.lifecycle==='CREATING';
    requireThat(old || uuid(id),'NEEDS_ATTENTION');
    const dir=old?folder:join(worlds,id),path=join(dir,'town.sqlite');
    if (!old) {privateDir(worlds,fresh);privateDir(dir,fresh);}
    requireThat(fresh || !!row.databaseId,'NEEDS_ATTENTION');
    const release=old?()=>{}:acquireWriter(dir);
    let api;
    try {
      if (databaseExists(path) || !fresh) inspectWorld(path,id,projectId,row.databaseId,{creating:fresh});
      const h={id,row,release,busy:false,lastEco:0,requests:new Set()};
      const live=()=>ready && !closing && !h.busy && handles.get(id)===h && running(h.row.mode);
      const binding=residence(id);
      if (grant) binding.soulAccess.choices=choiceFactory({grant,current:binding.current,hostTime:now,
        live:()=>live() && authorized()===true,attach:port=>{h.choices=port;},destination:target=>{
          const dest=handles.get(target);
          return dest && !dest.busy && running(dest.row.mode)?dest.row:null;
        }});
      const gate=budget.forWorld(id,binding.subject,c=>!ledgerIssue && live() && c.worldInstanceId===id &&
        (c.subjectKind==='world_agent' || h.api.passage.authorized(c)));
      const wake=()=>{if (automatic) setImmediate(()=>{if (live()) h.api.pulse(false);});};
      // A trusted synchronous host provider owns the principal and monotonically
      // changing permission epoch. A viewer string or a client header is not one.
      const authority=()=>{
        if (!ready || closing || authorized()!==true || handles.get(id)!==h || issues.has(id) ||
          h.row.mode==='archived' || exists(join(folder,'hot-update.json'))) return null;
        const target={worldInstanceId:id,scope:scope(id),runGeneration:h.row.runGeneration};
        const grant=modAuthority?.(Object.freeze({...target,projectId}));
        if (!grant || typeof grant.then==='function') return null;
        const {subject,permissionVersion,canManage,canRead}=grant;
        return {...target,subject,permissionVersion,canManage,canRead};
      };
      const universe={...binding,now,gate,wake,running:live,modAuthority:authority,enforced:old && legacyEnforced,
        sceneBasis:()=>ready && !closing && !h.busy && handles.get(id)===h && !issues.has(id) &&
          (running(h.row.mode) || h.row.mode==='paused') && !exists(join(folder,'hot-update.json')) ?
          {scopeRef:scope(id),runGeneration:h.row.runGeneration,paused:h.row.mode==='paused'} : null,
        pausedAt:()=>running(h.row.mode)?null:h.row.anchorMs,resumedAt:()=>h.row.anchorMs};
      const worldClock=()=>Math.max(api?.tick()??0,h.row.anchorTick+(running(h.row.mode)?Math.floor(Math.max(0,now()-h.row.anchorMs)/1000):0));
      api=await createTown({...options,projectId,worldInstanceId:id,file:path,clock,worldClock,universe,automatic:false,
        budgetMode:'observe',world:old?options.world:undefined,worldPack:fresh?(row.draft?JSON.parse(row.draft):seaside):undefined,
        authorized:()=>{try {privateDir(folder);privateDir(dir);privateFile(path);return !closing && authorized()===true;} catch {return false;}}},dir,old);
      requireThat(!row.databaseId || api.databaseId===row.databaseId,'NEEDS_ATTENTION');
      // Check after local recovery and legacy import, under both writer locks.
      inspectWorld(path,id,projectId,api.databaseId,{verify});
      if (unarchive) store.tx(unarchive);
      else if (!handover || ready) store.tx(()=>write(`UPDATE world_registry SET databaseId=?,lifecycle='READY',draft=NULL,runGeneration=runGeneration+1 WHERE worldInstanceId=?`,api.databaseId,id));
      h.row=lookup(id);h.api=api;handles.set(id,h);issues.delete(id);
      schedule();
    } catch(e) {try {await api?.close();} finally {release();}throw e;}
  }
  async function detach(h) {
    handles.delete(h.id);
    try {await Promise.allSettled([...h.requests]);await h.api.close();} finally {h.release();}
  }
  function describe(row) {
    const {worldInstanceId:id,name,packId,mode,revision,runGeneration}=row,h=handles.get(id);
    return {worldInstanceId:id,name,packId,mode,revision,runGeneration,scope:scope(id),
      tick:h?.api.tick()??row.anchorTick,residents:h?.api.residents()??row.residents,
      ...(issues.has(id) && {issue:'NEEDS_ATTENTION'})};
  }
  function list() {
    return {worlds:rows().filter(r=>r.lifecycle==='READY').map(describe),attention:issues.size,
      presets:WORLD_PRESETS.map(({id,version,meta})=>({id,version,...meta})),budget:appBudget()};
  }
  function checkScope(row,b) {
    requireThat(row && b.scope===scope(row.worldInstanceId) && b.runGeneration===row.runGeneration,'STALE_VERSION');
  }
  // Template access never asks a town for its current inventory, history or residents.
  function template(b) {
    let pack;
    if (exact(b,['presetId','version'])) {
      pack=WORLD_PRESETS.find(p=>p.id===b.presetId && p.version===b.version);
      requireThat(pack,'STALE_VERSION');
    } else {
      requireThat(exact(b,['worldInstanceId','scope','runGeneration']));
      const h=handles.get(b.worldInstanceId);
      requireThat(h && !h.busy && !issues.has(h.id),'STALE_VERSION');
      checkScope(h.row,b);
      pack=h.api.initialDesign();
    }
    requireThat(pack!==seaside,'UNSUPPORTED_TEMPLATE');
    return {...pack,id:`owner.${randomUUID()}`};
  }
  async function mode(b,save) {
    requireThat(exact(b,['worldInstanceId','mode','revision','runGeneration','requestId','scope']) &&
      ['normal','eco','paused','archived'].includes(b.mode));
    const id=b.worldInstanceId,row=lookup(id);checkScope(row,b);
    requireThat(!transfers.active(id),'CONFLICT');
    requireThat(row.revision===b.revision && !issues.has(id),'STALE_VERSION');
    const h=handles.get(id);
    const result={worldInstanceId:id,mode:b.mode};
    // The mode and its command receipt commit together. The world projection
    // is replayable from this anchor, including after an interrupted resume.
    function commit() {
      requireThat(!closing && authorized()===true,'FORBIDDEN');
      requireThat(write(`UPDATE world_registry SET mode=?,revision=revision+1,runGeneration=runGeneration+1,
        anchorTick=?,anchorMs=?,residents=? WHERE worldInstanceId=? AND revision=? AND runGeneration=?`,
        b.mode,row.anchorTick,row.anchorMs,row.residents,id,b.revision,b.runGeneration).changes===1,'STALE_VERSION');
      save(result);
    }
    if (row.mode==='archived') {
      requireThat(b.mode==='paused','PAUSED');
      await start({...row,mode:'paused'},commit);
      return result;
    }
    requireThat(h && !h.busy,'CONFLICT');
    h.busy=true;
    try {
      await Promise.allSettled([...h.requests]);await h.api.idle();
      if (running(row.mode)) h.api.physical();
      if (running(row.mode) || running(b.mode)) row.anchorMs=now();
      row.anchorTick=h.api.tick();row.residents=h.api.residents();
      store.tx(commit);
      try {
        h.row=lookup(id);
        h.api.pause(running(b.mode)?null:row.anchorMs);
        if (b.mode==='archived') await detach(h);
      } catch(error) {
        // Keep dispatch closed until the committed command can be replayed.
        issues.add(id);
        if (handles.has(id)) await detach(h);
        throw error;
      }
      return result;
    } finally {h.busy=false;}
  }
  async function manage(op,b,h,headers) {
    requireThat(!closing && authorized()===true,'FORBIDDEN');
    requireThat(b && uuid(b.requestId));
    // Block new topology changes during subsequent managed exchanges.
    requireThat(!exists(join(folder,'hot-update.json')),'CONFLICT');
    if (op==='app/budget') requireThat(!ledgerIssue,'NEEDS_ATTENTION');
    const design=op==='world/create' && Object.hasOwn(b,'worldPack') ? validateDesign(b) : null;
    const key=digest([op,b]);
    const pending=get('SELECT commandDigest FROM choice_requests WHERE requestId=?',b.requestId);
    requireThat(!pending || pending.commandDigest===key,'CONFLICT');
    const prior=get('SELECT * FROM universe_commands WHERE requestId=?',b.requestId);
    const save=result=>{write('INSERT INTO universe_commands VALUES(?,?,?)',b.requestId,key,JSON.stringify(result));return result;};
    if (op==='world/proposal' || op==='world/transfer' || op==='world/transfer/resume') {
      checkScope(h.row,{scope:headers['x-ema-scope'],runGeneration:Number(headers['x-ema-generation'])});
      requireThat(handles.get(h.id)===h && !h.busy && running(h.row.mode),'STALE_VERSION');
      if (prior) {
        requireThat(prior.commandDigest===key,'CONFLICT');
        if (op==='world/proposal') return JSON.parse(prior.result);
        const {transferId}=JSON.parse(prior.result);
        const status=transfers.status(transferId,h.id);
        if (Object.hasOwn(b,'deliveryProof')) {
          if (status.version!==b.version+1 || status.issue!=='PENDING_DELIVERY') return status;
          if (status.review && status.review.proof!==b.deliveryProof) return status;
          return transfers.advance(transferId,status.review?.proof);
        }
        return transfers.advance(transferId);
      }
      if (op==='world/proposal') {
        // Reserve the global command key before the separate source commit.
        // If the ACK is lost, only an identical proposal can recover the receipt.
        const result=transfers.propose(h,b,key,()=>{
          if (!pending) store.tx(()=>write('INSERT INTO choice_requests VALUES(?,?)',b.requestId,key));
        });
        return store.tx(()=>save(result));
      }
      const {transferId}=store.tx(()=>save({transferId:op==='world/transfer'?transfers.start(h,b,key):transfers.resume(h,b)}));
      return transfers.advance(transferId,op==='world/transfer/resume'?b.deliveryProof:undefined);
    }
    if (prior) {
      requireThat(prior.commandDigest===key,'CONFLICT');
      const result=JSON.parse(prior.result);
      const id=result.worldInstanceId;
      if (op==='world/create' && lookup(id)?.lifecycle==='CREATING') await start(lookup(id));
      if (op==='world/mode' && issues.has(id) && !handles.has(id) && lookup(id)?.mode!=='archived') await start(lookup(id));
      return result;
    }
    if (op==='app/budget') {
      requireThat(exact(b,['requestId','version','dayCap']) || exact(b,['requestId','version','dayCap','confirm']));
      return store.tx(()=>save(budget.configure(b)));
    }
    if (op==='world/mode') return mode(b,save);
    let pack;
    if (exact(b,['requestId','presetId','version'])) {
      pack=WORLD_PRESETS.find(p=>p.id===b.presetId && p.version===b.version);
      requireThat(pack,'STALE_VERSION');
    } else {
      requireThat(exact(b,['requestId','worldPack','summary','confirmed']));
      requireThat(design && design.summary===b.summary && typeof b.confirmed==='boolean' && (!design.warnings.some(w=>w.requiresConfirmation) || b.confirmed));pack=design.pack;
    }
    const id=randomUUID();
    const result=store.tx(()=>{insert(id,pack);return save({worldInstanceId:id});});
    try {await start(lookup(id));} catch(e) {issues.add(id);throw e;}
    return result;
  }
  async function applyMods(h,b,target) {
    requireThat(!closing && authorized()===true,'FORBIDDEN');
    requireThat(handles.get(h.id)===h && !h.busy,'STALE_VERSION');
    checkScope(h.row,target);
    requireThat(!transfers.active(h.id),'CONFLICT');
    // Use the same per-world barrier as mode changes. No await between the
    // final authority/epoch check inside the writer and publishing its catalog.
    h.busy=true;
    try {
      await Promise.allSettled([...h.requests]);
      await h.api.idle();
      return h.api.mods.apply(b);
    } finally {h.busy=false;}
  }
  async function dispatch(req) {
    const {method,path,headers={},body:b,query={}}=req;
    try {
      requireThat(!closing && authorized()===true && (!Object.keys(query).length || (method==='GET' && path==='/town/world/transfer/status' &&
        (Object.getPrototypeOf(query)===null || Object.getPrototypeOf(query)===Object.prototype) &&
        Object.keys(query).length===1 && Object.hasOwn(query,'transferId') && uuid(query.transferId))) &&
        [undefined,'none','same-origin'].includes(headers['sec-fetch-site']),'FORBIDDEN');
      try {privateDir(folder);privateFile(file);} catch {throw Error('FORBIDDEN');}
      if (method==='POST') requireThat(/^application\/json(?:\s*;|$)/i.test(headers['content-type']),'FORBIDDEN');
      requireThat(typeof path==='string' && path.startsWith('/town/'),'NOT_FOUND');
      const op=path.slice(6);
      requireThat((options.viewer??'owner')==='owner','FORBIDDEN');
      if (method==='GET' && op==='worlds') return reply(list());
      if (method==='GET' && op==='app/budget') return reply(appBudget());
      if (method==='POST' && op==='world-pack/validate') return reply(designPreview(b));
      if (method==='POST' && op==='world/ai-draft') {
        requireThat(exact(b,['requestId','idea']) && uuid(b.requestId));
        requireThat(!ledgerIssue && draft,'NEEDS_ATTENTION');
        const result=await draft(b);
        if (result.error) return reply(result,errorStatus[result.error]??503);
        return reply({...result,...designPreview(result)});
      }
      if (method==='POST' && op==='world/template') return reply({worldPack:template(b)});
      if (method==='POST' && op==='world/export') {
        requireThat(b && ['rules','initial'].includes(b.mode));
        const {mode,texture,...source}=b;
        const image=texture===undefined?undefined:decodeBytes(texture,2*1024*1024);
        const pack=exact(source,['worldPack'])?validateDesign(source).pack:template(source);
        return reply({archive:exportWorldPack(pack,mode,image).toString('base64')});
      }
      if (method==='POST' && op==='world/import') {
        requireThat(exact(b,['archive']),'INVALID_WORLD_PACK');
        const {texture,...draft}=importWorldPack(decodeBytes(b.archive,16*1024*1024));
        return reply({...draft,...designPreview(draft),...(texture && {texture:texture.toString('base64')})});
      }
      if (method==='POST' && ['world/create','world/mode','app/budget'].includes(op)) {
        const task=management.then(()=>manage(op,b));management=task.catch(()=>{});
        return reply(await task);
      }
      if (op==='budget') return reply({error:'NOT_FOUND'},404);
      const id=headers['x-ema-world']??(method==='GET' && op==='state'?legacy:null);
      if (!headers['x-ema-world'] && method==='GET' && op==='state' && !lookup(legacy)) return reply(list());
      const h=handles.get(id);
      requireThat(h && !h.busy,'STALE_VERSION');
      if (headers['x-ema-world'] || method!=='GET') checkScope(h.row,{scope:headers['x-ema-scope'],runGeneration:Number(headers['x-ema-generation'])});
      if ((op==='world/mods'&&method==='GET') || (method==='POST'&&['world/mods/preview','world/mods/apply'].includes(op))) {
        requireThat(h.api.mods && typeof modAuthority==='function','FORBIDDEN');
        if (method==='GET') return reply(h.api.mods.list());
        if (op==='world/mods/preview') return reply(h.api.mods.preview(b));
        const target={scope:headers['x-ema-scope'],runGeneration:Number(headers['x-ema-generation'])};
        // A read-only replay must not interrupt work or enter the writer queue.
        const prior=h.api.mods.replay(b);
        if (prior) return reply(prior);
        const task=management.then(()=>applyMods(h,b,target));management=task.catch(()=>{});
        return reply(await task);
      }
      const scene=method==='GET' && op==='world/scene';
      requireThat(running(h.row.mode) || (method==='GET' && op==='state') || (scene && h.row.mode==='paused'),'PAUSED');
      if (method==='POST' && op==='world/history') return reply(history(h,b));
      if (method==='POST' && op==='world/growth') return reply({error:'CLIENT_UPDATE_REQUIRED'},409);
      if (method==='GET' && op==='world/transfer/preview') return reply(transfers.preview(h));
      if (method==='GET' && op==='world/transfer/status' && uuid(query.transferId)) return reply(transfers.status(query.transferId,id));
      if (method==='POST' && ['world/proposal','world/transfer','world/transfer/resume'].includes(op)) {
        const task=management.then(()=>manage(op,b,h,{...headers}));management=task.catch(()=>{});
        return reply(await task);
      }
      const request=h.api.handle(req);h.requests.add(request);
      try {
        const response=await request;
        if (scene && response.status===200) {
          requireThat(!closing && !h.busy && handles.get(id)===h && authorized()===true &&
            h.row.runGeneration===response.body.runGeneration && h.api.sceneCurrent(response.body),'STALE_VERSION');
          return response;
        }
        if (response.status===200 && method==='POST' && op==='growth') {
          requireThat(!closing && !h.busy && handles.get(id)===h && authorized()===true &&
            h.api.passage.growthValid(b.id,response.body),'STALE_VERSION');
        }
        if (response.status===200 && Array.isArray(response.body?.people)) {
          for (const p of response.body.people) p.historyVersion=history.version(h,p.id);
        }
        if (response.status===200 && response.body?.recoveryScope) response.body.appBudget=appBudget({history:false});
        if (response.status===200 && ['message','channel'].includes(op) && automatic)
          setImmediate(()=>{if (!closing && handles.get(id)===h && !h.busy && running(h.row.mode)) h.api.pulse(false);});
        return response;
      } finally {h.requests.delete(request);}
    } catch(e) {
      if (Object.hasOwn(modStatus,e.code)) return reply({error:e.code,...(e.diagnostic&&{diagnostic:e.diagnostic}),
        ...(e.code==='MOD_BUSY'&&{hint:e.message})},modStatus[e.code]);
      const code=Object.hasOwn(errorStatus,e.message)?e.message:'NEEDS_ATTENTION';
      return reply({error:code},errorStatus[code]);
    }
  }
  function handle(req) {
    const task=dispatch(req);inflight.add(task);
    return task.finally(()=>inflight.delete(task));
  }
  function pulse() {
    if (!ready || closing) return;
    const batch=[...handles.values()].filter(h=>!h.busy && running(h.row.mode));
    const offset=cursor++%Math.max(1,batch.length);
    return Promise.allSettled([...batch.slice(offset),...batch.slice(0,offset)].map(h=>{
      const t=now(),autonomy=h.row.mode==='normal'||t>=h.lastEco+60000;
      if (autonomy) h.lastEco=t;
      return h.api.pulse(autonomy);
    }));
  }
  function close() {
    closing=true;clearInterval(timer);
    return stop??=(async()=>{
      try {
        await Promise.allSettled([...inflight]);
        const results=await Promise.allSettled([...handles.values()].map(detach));
        for (const result of results) if (result.status==='rejected') throw result.reason;
      } finally {try {store?.close();} finally {unlock();}}
    })();
  }
  try {
    privateDir(folder);
    let layout;
    try {layout=archiveLayout(folder);} catch {throw Error('NEEDS_ATTENTION');}
    if (exists(worlds)) {
      privateDir(worlds);
      requireThat(exists(file) || !readdirSync(worlds).length,'NEEDS_ATTENTION');
    }
    checkMemoryStartup({folder,projectId});
    const original=layout==='legacy' && inspectWorld(rootFile,legacy,projectId);
    store=openStore({file,worldInstanceId:'ema-universe-v1',projectId,clock});
    store.tx(()=>{
      const initialized=get("SELECT 1 FROM sqlite_schema WHERE name='world_registry'");
      store.db.exec(schema);
      if (exists(rootFile) && !lookup(legacy)) {
        requireThat(!initialized,'NEEDS_ATTENTION');
        insert(legacy,seaside,original || inspectWorld(rootFile,legacy,projectId));
      }
    });
    memory=personalMemory({store,folder,create:layout!=='universe'});
    grant=choiceGrant(store,options.choiceCatalog==='ema-tools/10');
    transfers=soulTransfers({store,handles,scope,registry});
    history=soulHistory({store,handles,lookup,scope,inspect(row,read) {
      const id=row.worldInstanceId;
      requireThat((id===legacy || uuid(id)) && row.databaseId && !issues.has(id),'NEEDS_ATTENTION');
      const dir=id===legacy?folder:join(worlds,id);
      if (id!==legacy) privateDir(worlds);
      privateDir(dir);
      let result;
      inspectWorld(join(dir,'town.sqlite'),id,projectId,row.databaseId,{verify(db){result=read(db);}});
      return result;
    }});
    budget=applicationBudget(store);
    // Reconcile owner receipts before checking both sides of the ledger. A
    // missing management receipt disables sends but must leave manual editing available.
    try {
      draft=worldDrafts({store,budget,route:draftRoute,authorized:()=>{
        if (!ready || closing || ledgerIssue || (options.viewer??'owner')!=='owner' || authorized()!==true) return false;
        privateDir(folder);privateFile(file);return true;
      }});
    } catch (e) {
      if (!['MISSING_ATTEMPT','ATTEMPT_CONFLICT','INVALID_METER'].includes(e.message)) throw e;
      ledgerIssue='INCOMPLETE_LEDGER';
    }
    verify(store.db,null);
    if (get(`SELECT 1 FROM universe_attempts a LEFT JOIN world_registry w USING(worldInstanceId)
      WHERE a.worldInstanceId IS NOT NULL AND w.worldInstanceId IS NULL LIMIT 1`)) ledgerIssue='INCOMPLETE_LEDGER';
    if (exists(worlds)) for (const name of readdirSync(worlds)) requireThat(uuid(name) && lookup(name),'NEEDS_ATTENTION');
    const startup=rows();
    if (memory.pendingIntent) {
      // The independent intent may be one fsync ahead of the registry. Only
      // the endpoint with that exact pending journal may move it forward.
      const endpoints=[];
      for (const row of startup) {
        if (row.mode==='archived' || row.lifecycle!=='READY') continue;
        const id=row.worldInstanceId,dir=id===legacy?folder:join(worlds,id);
        privateDir(dir);
        inspectWorld(join(dir,'town.sqlite'),id,projectId,row.databaseId,{verify:db=>{
          if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='memory_commands'").get()) return;
          for (const {commandId} of db.prepare("SELECT commandId FROM memory_commands WHERE state='pending'").iterate()) {
            if (digest(['barrier',commandId])===memory.pendingIntent) endpoints.push(row);
          }
        }});
      }
      requireThat(endpoints.length===1,'PROTECTION_REVIEW_REQUIRED');
      startup.splice(startup.indexOf(endpoints[0]),1);startup.unshift(endpoints[0]);
    }
    for (const row of startup) {
      try {
        if (row.mode!=='archived') await start(row);
        else {
          const id=row.worldInstanceId,dir=id===legacy?folder:join(worlds,id);
          privateDir(dir);
          const release=id===legacy?()=>{}:acquireWriter(dir);
          try {inspectWorld(join(dir,'town.sqlite'),id,projectId,row.databaseId,{verify});}
          finally {release();}
        }
      } catch(e) {
        if ((row.worldInstanceId===legacy && layout==='legacy') || (memory.pendingIntent && row===startup[0])) throw e;
        if (row.lifecycle==='READY') ledgerIssue='INCOMPLETE_LEDGER';
        issues.add(row.worldInstanceId);
      }
    }

    memory.verifyStartup();
    {
      const originDbs=new Map();
      const openOrigin=origin=>{
        if (originDbs.has(origin)) return originDbs.get(origin);
        const file=origin==='seaside-town-1'?join(folder,'town.sqlite'):join(folder,'worlds',origin,'town.sqlite');
        if (!databaseExists(file)) { originDbs.set(origin,null); return null; }
        const db=new DatabaseSync(file,{readOnly:true});
        db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
        originDbs.set(origin,db);
        return db;
      };
      const msToSec=v=>Number.isSafeInteger(v) && v>=0?Math.floor(v/1000):null;
      const resolveOrigin=(origin,kind,arg)=>{
        const db=openOrigin(origin);
        if (!db) return null;
        if (kind==='cognitionTick') {
          const r=db.prepare('SELECT updatedAt,createdAt FROM persona_cognitions WHERE cognitionId=?').get(arg);
          return r?msToSec(r.updatedAt??r.createdAt):null;
        }
        if (kind==='summaryTick') {
          const r=db.prepare('SELECT createdAt FROM cognition_summaries WHERE summaryId=?').get(arg);
          return r?msToSec(r.createdAt):null;
        }
        if (kind==='noteTick') {
          return db.prepare('SELECT at FROM town_notes WHERE noteId=?').get(arg)?.at??null;
        }
        if (kind==='exchangeTick') {
          return db.prepare('SELECT at FROM town_messages WHERE seq=?').get(Number(arg))?.at??null;
        }
        if (kind==='momentTick') {
          return db.prepare('SELECT at FROM town_moments WHERE seq=?').get(Number(arg))?.at??null;
        }
        if (kind==='goalTick') {
          const {sourceId,body}=arg??{};
          if (body?.category==='intention') {
            return db.prepare(`SELECT f.occurredAt FROM intentions i JOIN facts f ON f.streamId=i.intentId AND f.streamSeq=i.revision AND f.receiptId=i.receiptId WHERE i.intentId=?`).get(sourceId)?.occurredAt??null;
          }
          if (body?.commitmentId!=null && body?.revision!=null) {
            return db.prepare(`SELECT coalesce(e.occurredAt,f.occurredAt) AS at FROM commitments k JOIN facts f ON f.eventId=k.source LEFT JOIN commitment_effects e ON e.commitmentId=k.commitmentId AND EXISTS(SELECT 1 FROM commitment_actions x WHERE x.receipt=e.receipt AND x.commitmentId=k.commitmentId AND x.revision=k.revision) WHERE k.commitmentId=? AND k.revision=?`).get(body.commitmentId,body.revision)?.at??null;
          }
          return null;
        }
        if (kind==='formedTick') {
          const {sourceId,supersedesId,createdAt}=arg??{};
          let minMs=Number.isSafeInteger(createdAt) && createdAt>=0?createdAt:Infinity;
          let foundPrev=false;
          const seen=new Set([sourceId]);
          let cur=supersedesId;
          const stmt=db.prepare('SELECT createdAt,supersedesId FROM persona_cognitions WHERE cognitionId=?');
          while (cur!=null && !seen.has(cur)) {
            seen.add(cur);
            const prev=stmt.get(cur);
            if (!prev) break;
            foundPrev=true;
            if (Number.isSafeInteger(prev.createdAt) && prev.createdAt>=0 && prev.createdAt<minMs) minMs=prev.createdAt;
            cur=prev.supersedesId;
          }
          return foundPrev && Number.isFinite(minMs)?Math.floor(minMs/1000):null;
        }
        return null;
      };
      try {
        memory.remediateMigrationTimestamps({resolveOrigin,apply:true});
      } finally {
        for (const db of originDbs.values()) db?.close();
      }
    }
    if (handover) {
      // No externally accessible handles or timers yet. A failed open must
      // never leave only a prefix of the worlds at the new generation.
      requireThat(['advance','resume'].includes(handover) && !issues.size && !ledgerIssue &&
        rows().every(row=>row.lifecycle==='READY' && (row.mode==='archived' ||
          handles.get(row.worldInstanceId)?.api.healthy()===true)) && authorized()===true &&
        !get("SELECT 1 FROM soul_transfers WHERE stage!='DONE' LIMIT 1"),'HANDOVER_UNHEALTHY');
      if (handover==='advance') store.tx(()=>{
        requireThat(write("UPDATE world_registry SET runGeneration=runGeneration+1 WHERE mode!='archived'").changes===handles.size,
          'HANDOVER_UNHEALTHY');
      });
      for (const h of handles.values()) h.row=lookup(h.id);
    } else transfers.recover();
    ready=true;schedule();
    // Local readiness only. This cannot impersonate a logged-in viewer or
    // make any API request on behalf of a user.
    const healthy=()=>ready && !closing && !issues.size && !ledgerIssue &&
      rows().every(row=>row.lifecycle==='READY' && (row.mode==='archived' ||
        handles.get(row.worldInstanceId)?.api.healthy()===true));
    return {handle,pulse,close,healthy};
  } catch(e) {await close();throw e;}
}
