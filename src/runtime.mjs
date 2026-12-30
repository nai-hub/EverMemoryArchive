import {isResident} from './residents.mjs';
import {turnJobs} from './cleanup.mjs';
import {penguinCallLimits,resolveCallLimits} from './gate.mjs';
import {turnControl,currentQueuedTurn} from './turn-control.mjs';
import { createHash, randomUUID as uid } from 'node:crypto';
import {configuredToolPolicy,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion,choiceCatalogVersion,coastCatalogVersion,toolCatalogVersion,validToolSet,currentPolicy} from './tool-catalog.mjs';

export const id = s => typeof s === 'string' && /^[\w.:-]{1,128}$/u.test(s);

// Detection only: never decode a request, extract arguments or rewrite prose.
// Callers join assistant fragments first. Plain XML and terminology are data.
export function containsToolProtocol(text) {
  if (typeof text!=='string' || !text) return false;
  const compact=text.normalize('NFKC').replace(/[\s\p{Cf}]/gu,'').replace(/\|{2,}/gu,'|');
  return /<\/?\|DSML\||\|DSML\|\/?(?:function_calls?|tool_calls?|invoke|parameter|calls?>)|<\|tool[_▁]calls?[_▁](?:begin|end)\|>/iu.test(compact);
}

export function digest(value) {
  return createHash('sha256').update(JSON.stringify(value, (_,v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v)).digest('hex');
}

export const sessionKey = route => digest([route.channelPluginId,route.accountRef,route.ownerId,route.scope,
  route.externalConversationRef,route.audienceRef,route.bindingVersion]);

// The I06 preflight and the authoritative I02 consumption use the same
// descendant limits. A preflight never reserves a new turn or resets a root.
export function canDeriveTurn(db,parent,limits=penguinCallLimits) {
  return !!parent && parent.depth<limits.rootDepth &&
    db.prepare('SELECT count(*) n FROM turns WHERE rootEventId=?').get(parent.rootEventId).n<limits.rootTasks &&
    db.prepare('SELECT count(*) n FROM turns WHERE parentTaskRef=?').get(parent.turnId).n<limits.rootFanout;
}

export function previewPolicy({projectId,worldInstanceId},current,expected,{enabled=true,tools,catalogVersion}) {
  const personaId=current?.personaId;
  if (!current || current.permissionVersion!==expected || typeof enabled!=='boolean') return null;
  const proposed=configuredToolPolicy(tools,{catalogVersion});
  const before=JSON.parse(current.tools),added=proposed.tools.filter(name=>!before.includes(name));
  const removed=before.filter(name=>!proposed.tools.includes(name));
  const previewDigest=digest([projectId,worldInstanceId,personaId,expected,current.runtimeGeneration,current.toolCatalogVersion,current.toolCatalogDigest,before,enabled,proposed.catalogVersion,proposed.catalogDigest,proposed.tools]);
  return Object.freeze({personaId,permissionVersion:expected,catalogVersion:proposed.catalogVersion,
    currentTools:Object.freeze([...before]),proposedTools:Object.freeze([...proposed.tools]),
    added:Object.freeze(added),removed:Object.freeze(removed),objectGrant:proposed.objectGrant,previewDigest});
}

// Trusted ingress only. A source is not an authorization to act.
export function runtime({db,tx,now,projectId,worldInstanceId,validReminder,authority,rootIntact=()=>true,policyChanged,choicePort,coastGrant,callLimits=penguinCallLimits}) {
  const limits=resolveCallLimits(callLimits);
  db.exec(`
    CREATE TABLE IF NOT EXISTS people(
      personaId TEXT PRIMARY KEY, profile TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL, enabled INTEGER NOT NULL, tools TEXT NOT NULL,
      toolCatalogVersion TEXT, toolCatalogDigest TEXT);
    CREATE TABLE IF NOT EXISTS stimuli(
      sourceKey TEXT PRIMARY KEY, payloadDigest TEXT NOT NULL, wakeId TEXT UNIQUE NOT NULL,
      personaId TEXT NOT NULL REFERENCES people, permissionVersion INTEGER, runtimeGeneration INTEGER,
      parentTaskRef TEXT, deadline INTEGER, contentRef TEXT NOT NULL, confirmed INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS wake_scope(wakeId TEXT PRIMARY KEY REFERENCES stimuli(wakeId),
      sessionId TEXT, bindingVersion INTEGER, reminderId TEXT);
    CREATE TABLE IF NOT EXISTS scope_proof(wakeId TEXT PRIMARY KEY REFERENCES stimuli(wakeId),proof TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS turns(
      turnId TEXT PRIMARY KEY, wakeId TEXT UNIQUE NOT NULL REFERENCES stimuli(wakeId),
      rootEventId TEXT NOT NULL, parentTaskRef TEXT REFERENCES turns, depth INTEGER NOT NULL,
      rootDeadline INTEGER NOT NULL, traceId TEXT NOT NULL, state TEXT NOT NULL, personaId TEXT REFERENCES people,
      expiresAt INTEGER NOT NULL, leaseId TEXT UNIQUE, revision INTEGER NOT NULL DEFAULT 1);
    CREATE INDEX IF NOT EXISTS turn_root ON turns(rootEventId);
    CREATE INDEX IF NOT EXISTS turn_actor ON turns(personaId,state);
    CREATE UNIQUE INDEX IF NOT EXISTS one_writer ON turns(personaId) WHERE state='running';
    CREATE TABLE IF NOT EXISTS consumption(wakeId TEXT PRIMARY KEY REFERENCES stimuli(wakeId),
      outcome TEXT NOT NULL, turnId TEXT REFERENCES turns, commitRef TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS tool_migrations(
      personaId TEXT REFERENCES people NOT NULL,permissionVersion INTEGER NOT NULL,runtimeGeneration INTEGER NOT NULL,
      source TEXT NOT NULL,authorizedAtMs INTEGER NOT NULL,previewDigest TEXT UNIQUE NOT NULL,
      previousTools TEXT NOT NULL,approvedTools TEXT NOT NULL,catalogVersion TEXT NOT NULL,catalogDigest TEXT NOT NULL,
      PRIMARY KEY(personaId,permissionVersion)) STRICT;
    CREATE TABLE IF NOT EXISTS turn_tool_sets(turnId TEXT PRIMARY KEY REFERENCES turns,
      catalogVersion TEXT NOT NULL, setDigest TEXT NOT NULL, summary TEXT NOT NULL);
  `);
  // Additive metadata only. Legacy identities remain unversioned and therefore
  // never receive object capabilities merely because this catalog is installed.
  const extend=(table,fields)=>{
    const present=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row=>row.name));
    for (const [name,type] of Object.entries(fields)) if (!present.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  };
  extend('people',{toolCatalogVersion:'TEXT',toolCatalogDigest:'TEXT'});
  const control=turnControl(db);
  const get = (sql,...args) => db.prepare(sql).get(...args);
  const run = (sql,...args) => db.prepare(sql).run(...args);
  const write = fn => db.isTransaction ? fn() : tx(fn);
  const person = key => get('SELECT * FROM people WHERE personaId=?',key);
  function register({personaId,profile,tools,catalogVersion=null}) {
    let policy;
    try { policy=configuredToolPolicy(tools,{catalogVersion,newIdentity:true}); } catch { throw Error('INVALID_IDENTITY'); }
    if (!id(personaId) || personaId === 'world_agent' || personaId === 'world-agent' ||
        typeof profile !== 'string' || !profile || profile.length > 2048) throw Error('INVALID_IDENTITY');
    tx(() => run(`INSERT INTO people(personaId,profile,permissionVersion,runtimeGeneration,enabled,tools,toolCatalogVersion,toolCatalogDigest)
      VALUES(?,?,1,1,1,?,?,?)`,personaId,profile,JSON.stringify(policy.tools),policy.catalogVersion,policy.catalogDigest));
  }
  // I11 handover only. Keep source policy semantics and never acquire a
  // tool absent from the local catalog or an earlier local authorization.
  function stageIdentity(personaId,source,supported,returning) {
    const prior=person(personaId),policy=currentPolicy({...source,enabled:1});
    if (!db.isTransaction || !policy || !!prior!==returning || (prior && prior.profile!==source.profile)) throw Error('INVALID_IDENTITY');
    const old=prior && currentPolicy({...prior,enabled:1});
    const tools=policy.tools.filter(t=>supported.includes(t) && (!prior || old?.tools.includes(t)));
    if (!returning) {
      register({personaId,profile:source.profile,tools,catalogVersion:policy.catalogVersion});
      if (!source.enabled) run('UPDATE people SET enabled=0 WHERE personaId=?',personaId);
    } else {
      if (!old || old.catalogVersion!==policy.catalogVersion) throw Error('INVALID_POLICY');
      run(`UPDATE people SET runtimeGeneration=runtimeGeneration+1,enabled=?,tools=? WHERE personaId=?`,
        +(!!prior.enabled && !!source.enabled),JSON.stringify(tools),personaId);
    }
  }
  function retireIdentity(personaId) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    control.invalidate(personaId);
    run('UPDATE people SET runtimeGeneration=runtimeGeneration+1 WHERE personaId=?',personaId);
  }
  function applyPolicy(personaId,expected,{enabled,tools,catalogVersion=null}) {
    if (typeof enabled !== 'boolean') throw Error('INVALID_POLICY');
    const policy=configuredToolPolicy(tools,{catalogVersion});
    return write(() => {
      const changed = run(`UPDATE people SET permissionVersion=permissionVersion+1,
        runtimeGeneration=runtimeGeneration+1,enabled=?,tools=?,toolCatalogVersion=?,toolCatalogDigest=?
        WHERE personaId=? AND permissionVersion=?`,+enabled,JSON.stringify(policy.tools),policy.catalogVersion,policy.catalogDigest,personaId,expected);
      if (!changed.changes) return false;
      control.invalidate(personaId);
      policyChanged?.(personaId);
      return true;
    });
  }
  function rotate(personaId,expected,policy) {
    try {
      const current=person(personaId);
      if(!Array.isArray(policy?.tools)) throw Error('INVALID_POLICY');
      if (current && (policy?.catalogVersion || policy?.tools?.some(name=>['open','close','use','focus','remember'].includes(name))) &&
          (!current.toolCatalogVersion || !currentPolicy({...current,enabled:1}))) throw Error('CATALOG_VERSION_REQUIRED');
      if (policy.catalogVersion===lifeCatalogVersion && current?.toolCatalogVersion!==lifeCatalogVersion) throw Error('INVALID_POLICY');
      if (policy.catalogVersion===sceneCatalogVersion && ![sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion].includes(current?.toolCatalogVersion)) throw Error('INVALID_POLICY');
      if (policy.catalogVersion===chatCatalogVersion && ![chatCatalogVersion,bionicCatalogVersion].includes(current?.toolCatalogVersion)) throw Error('INVALID_POLICY');
      if (policy.catalogVersion===bionicCatalogVersion && current?.toolCatalogVersion!==bionicCatalogVersion) throw Error('INVALID_POLICY');
      if (policy.catalogVersion===ecologyCatalogVersion && current?.toolCatalogVersion!==ecologyCatalogVersion) throw Error('INVALID_POLICY');
      if (policy.catalogVersion===culinaryCatalogVersion && current?.toolCatalogVersion!==culinaryCatalogVersion) throw Error('INVALID_POLICY');
      if (policy.catalogVersion===perceptionCatalogVersion && current?.toolCatalogVersion!==perceptionCatalogVersion) throw Error('INVALID_POLICY');
      return applyPolicy(personaId,expected,policy);
    } catch (error) { if (error.message.startsWith('INVALID_') || error.message==='CATALOG_VERSION_REQUIRED') throw Error('INVALID_POLICY'); throw error; }
  }
  function previewToolMigration(personaId,expected,policy) {
    return previewPolicy({projectId,worldInstanceId},person(personaId),expected,policy);
  }
  const catalogRank=new Map([[null,0],[toolCatalogVersion,1],[lifeCatalogVersion,2],[sceneCatalogVersion,3],[chatCatalogVersion,4],[bionicCatalogVersion,5],[ecologyCatalogVersion,6],[culinaryCatalogVersion,7],[perceptionCatalogVersion,8]]);
  function authorizeToolMigration(personaId,expected,{enabled=true,tools,catalogVersion,previewDigest}) {
    if (![toolCatalogVersion,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(catalogVersion) || typeof previewDigest!=='string') throw Error('INVALID_POLICY');
    // This is a trusted host operation. No model or HTTP request can approve a migration.
    return write(()=>{
      const current=person(personaId);
      if (current && (catalogRank.get(catalogVersion)??0)<(catalogRank.get(current.toolCatalogVersion??null)??0)) throw Error('INVALID_POLICY');
      const preview=previewToolMigration(personaId,expected,{enabled,tools,catalogVersion});
      if (!preview || preview.previewDigest!==previewDigest) return false;
      if (!applyPolicy(personaId,expected,{enabled,tools:preview.proposedTools,catalogVersion})) return false;
      const next=person(personaId);
      if(run(`INSERT INTO tool_migrations VALUES(?,?,?,'host',?,?,?,?,?,?)`,personaId,next.permissionVersion,
        next.runtimeGeneration,now(),previewDigest,JSON.stringify(preview.currentTools),next.tools,catalogVersion,
        next.toolCatalogDigest).changes!==1) throw Error('MISSING_AUTHORIZATION');
      return true;
    });
  }
  function signal({personaId,sourceId,contentRef,deadline,parentTaskRef=null,route=null,reminder=null,worldCausal=false}) {
    if (![personaId,sourceId,contentRef].every(id) || !Number.isSafeInteger(deadline) ||
        (parentTaskRef !== null && !id(parentTaskRef)) || typeof worldCausal !== 'boolean' ||
        (worldCausal && (route || reminder))) throw Error('INVALID_SIGNAL');
    if (route && (!['channelPluginId','accountRef','externalConversationRef','ownerId','audienceRef','scope','senderRef'].every(k => id(route[k])) ||
      !Number.isSafeInteger(route.bindingVersion) || route.bindingVersion < 1 ||
      (parentTaskRef && route.scope!=='public'))) throw Error('INVALID_ROUTE');
    const sourceKey = digest(route ? ['inbox',route.channelPluginId,route.accountRef,route.externalConversationRef,sourceId]
      : ['wake',personaId,sourceId]);
    if (reminder && (!id(reminder.itemId) || !parentTaskRef || route)) throw Error('INVALID_REMINDER');
    const hash = digest({personaId,contentRef,deadline,parentTaskRef,route,...(reminder && {reminder}),...(worldCausal && {worldCausal:true})});
    return write(() => {
      const p = person(personaId);
      if (!p?.enabled || !isResident(db,personaId)) throw Error('FORBIDDEN');
      const prior = get('SELECT * FROM stimuli WHERE sourceKey=?',sourceKey);
      if (prior) {
        if (prior.payloadDigest !== hash) throw Error('CONFLICT');
        return prior.wakeId;
      }
      const parent = parentTaskRef && scopeOf(parentTaskRef);
      if (parentTaskRef && !parent) return null;
      // A routed public delivery has its own recipient binding. Its parent is
      // only causal evidence, never a session, reminder or acting grant.
      if (route && parent && route.bindingVersion!==p.permissionVersion) return null;
      if (!worldCausal && !route && parent && (parent.sessionId || parent.reminderId)) {
        // A causal edge may cross actors, a private session grant may not.
        const source=get(`SELECT t.personaId,s.permissionVersion,s.runtimeGeneration FROM turns t
          JOIN stimuli s USING(wakeId) WHERE t.turnId=?`,parentTaskRef);
        if (source.personaId!==personaId || source.permissionVersion!==p.permissionVersion ||
            source.runtimeGeneration!==p.runtimeGeneration) return null;
      }
      if (reminder && (p.permissionVersion!==reminder.permissionVersion || p.runtimeGeneration!==reminder.runtimeGeneration ||
          !validReminder?.(reminder.itemId,personaId,parentTaskRef))) return null;
      const sessionId = worldCausal ? null : (route ? sessionKey(route) : parent?.sessionId);
      const bindingVersion = worldCausal ? null : (route?.bindingVersion ?? parent?.bindingVersion ?? null);
      const reminderId = worldCausal || route ? null : (reminder?.itemId ?? parent?.reminderId ?? null);
      const wakeId = uid();
      run('INSERT INTO stimuli VALUES(?,?,?,?,?,?,?,?,?,0)',sourceKey,hash,wakeId,personaId,p.permissionVersion,
        p.runtimeGeneration,parentTaskRef,deadline,contentRef);
      run('INSERT INTO wake_scope VALUES(?,?,?,?)',wakeId,sessionId??null,bindingVersion,reminderId);
      run('INSERT INTO scope_proof VALUES(?,?)',wakeId,digest(get('SELECT * FROM wake_scope WHERE wakeId=?',wakeId)));
      return wakeId;
    });
  }
  const turn = key => get('SELECT * FROM turns WHERE turnId=?',key);
  function scopeFor(wakeId) {
    const row=get('SELECT * FROM wake_scope WHERE wakeId=?',wakeId);
    if (row && get('SELECT proof FROM scope_proof WHERE wakeId=?',wakeId)?.proof===digest(row)) return row;
  }
  function scopeOf(turnId) {
    const t=turn(turnId);
    return t && scopeFor(t.wakeId);
  }
  function permitted(s) {
    const row=scopeFor(s.wakeId);
    const original=get(`SELECT 1 FROM stimuli s JOIN people p USING(personaId) WHERE s.wakeId=? AND p.enabled=1
      AND p.permissionVersion=s.permissionVersion AND p.runtimeGeneration=s.runtimeGeneration`,s.wakeId);
    return !!original && !!row && isResident(db,s.personaId) && (!row.reminderId || !!validReminder?.(row.reminderId,s.personaId,s.parentTaskRef));
  }
  function consume(wakeId) {
    return write(() => {
      const previous = get('SELECT * FROM consumption WHERE wakeId=?',wakeId);
      if (previous) return {...previous};
      const s = get('SELECT * FROM stimuli WHERE wakeId=?',wakeId);
      if (!s) throw Error('UNKNOWN_WAKE');
      const p = person(s.personaId);
      const time = now();
      const parent = s.parentTaskRef && turn(s.parentTaskRef);
      const rootDeadline = parent?.rootDeadline ?? time + limits.rootMs;
      let outcome = 'queued';
      if (!p.enabled || p.permissionVersion !== s.permissionVersion || p.runtimeGeneration !== s.runtimeGeneration) outcome = 'FORBIDDEN';
      else if (!permitted(s) || Math.min(rootDeadline,s.deadline) <= time) outcome = 'EXPIRED';
      else if (s.parentTaskRef && (!canDeriveTurn(db,parent,limits) || !rootIntact(parent.rootEventId))) outcome = 'ROOT_LIMIT';
      const turnId = outcome === 'queued' ? uid() : null;
      if (turnId) run(`INSERT INTO turns(turnId,wakeId,rootEventId,parentTaskRef,depth,rootDeadline,traceId,state,personaId,expiresAt,leaseId,revision)
        VALUES(?,?,?,?,?,?,?,'queued',?,?,NULL,1)`,turnId,wakeId,parent?.rootEventId ?? wakeId,s.parentTaskRef,
        parent ? parent.depth+1 : 0,rootDeadline,parent?.traceId ?? uid(),s.personaId,Math.min(s.deadline,rootDeadline));
      const commitRef = uid();
      run('INSERT INTO consumption VALUES(?,?,?,?)',wakeId,outcome,turnId,commitRef);
      return {wakeId,outcome,turnId,commitRef};
    });
  }
  const confirm = ({wakeId,commitRef}) => write(() => !!run(`UPDATE stimuli SET confirmed=1 WHERE wakeId=? AND
    EXISTS(SELECT 1 FROM consumption WHERE wakeId=stimuli.wakeId AND commitRef=?)`,wakeId,commitRef).changes);
  function claim(personaId,expectedTurn=null,eligible=null) {
    return tx(() => {
      const time = now();
      // The town and solo schedulers already expired a bounded page before
      // selecting an exact turn. A direct runtime claimant has no scheduler.
      if (!expectedTurn) control.expire(time,personaId);
      const p = person(personaId);
      if (!p?.enabled || !isResident(db,personaId)) return null;
      const current=get("SELECT * FROM turns WHERE personaId=? AND state='running'",personaId);
      if (current) {
        if (current.expiresAt<=time || permitted(current)) return null;
        control.reject([current.turnId],time);
        if (turn(current.turnId).state==='running') return null;
      }
      const queue=db.prepare(`SELECT t.*,s.contentRef,s.confirmed FROM turns t JOIN stimuli s USING(wakeId)
        WHERE ${currentQueuedTurn} AND t.personaId=? AND state='queued' AND expiresAt>? AND (? IS NULL OR t.turnId=?)
        AND NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE f.job IN ${turnJobs} AND f.source=t.turnId
          AND (f.state='NEEDS_ATTENTION' OR f.retryAt>?))
        ORDER BY t.rowid LIMIT 32`).all(personaId,time,expectedTurn,expectedTurn,time);
      const t=queue.find(next=>{
        if (!rootIntact(next.rootEventId) || (eligible && !eligible(next))) {
          control.reject([next.turnId],time);
          return false;
        }
        if (next.rootDeadline>time && control.current(next.turnId) && permitted(next)) return next.confirmed || !scopeFor(next.wakeId).reminderId;
        control.transition(next.turnId,time,()=>run("UPDATE turns SET state='EXPIRED',revision=revision+1 WHERE turnId=?",next.turnId));
        return false;
      });
      if (!t) return null;
      const scope=scopeOf(t.turnId);
      const leaseId = uid(), expiresAt = Math.min(t.rootDeadline,t.expiresAt,time+60000);
      if (!control.transition(t.turnId,time,()=>run(`UPDATE turns SET state='running',leaseId=?,expiresAt=?,revision=revision+1
        WHERE turnId=? AND revision=? AND state='queued'`,leaseId,expiresAt,t.turnId,t.revision))) return null;
      return Object.freeze({schemaVersion:1,projectId,worldInstanceId,subjectKind:'persona',subjectId:personaId,personaId,
        permissionVersion:p.permissionVersion,runtimeGeneration:p.runtimeGeneration,leaseId,expiresAt,
        ...(scope.sessionId && {sessionId:scope.sessionId,bindingVersion:scope.bindingVersion}),
        turnId:t.turnId,triggerRef:t.wakeId,contentRef:t.contentRef,rootEventId:t.rootEventId,rootDeadline:t.rootDeadline,
        parentTaskRef:t.parentTaskRef,depth:t.depth,traceId:t.traceId,messageId:t.turnId,causedBy:t.wakeId});
    });
  }
  function authorize(c) {
    if (!c || (authority && !authority(c)) || c.projectId !== projectId || c.worldInstanceId !== worldInstanceId || c.schemaVersion !== 1 ||
        c.subjectKind !== 'persona' || c.subjectId !== c.personaId) return false;
    const t=turn(c.turnId);
    const scope=t && scopeOf(t.turnId);
    if (!scope || (scope.sessionId??undefined)!==c.sessionId || (scope.bindingVersion??undefined)!==c.bindingVersion || !permitted(t)) return false;
    return !!get(`SELECT 1 FROM turns t JOIN people p USING(personaId) WHERE personaId=? AND turnId=?
      AND leaseId=? AND rootEventId=? AND state='running' AND enabled=1 AND permissionVersion=?
      AND runtimeGeneration=? AND expiresAt=? AND expiresAt>? AND expiresAt<=rootDeadline`,c.personaId,c.turnId,c.leaseId,c.rootEventId,
    c.permissionVersion,c.runtimeGeneration,c.expiresAt,now());
  }
  // The extension comes from this runtime's installation, not a context
  // flag or a caller-provided argument to bindToolSet/toolSetAllows.
  function authorizedSet(c,snapshot) {
    return authorize(c) && validToolSet(person(c.personaId),snapshot,c,
      snapshot.catalogVersion===choiceCatalogVersion && typeof choicePort==='function' ? choicePort() : null,coastGrant);
  }
  function bindToolSet(c,snapshot) {
    if (!snapshot || ![toolCatalogVersion,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion,choiceCatalogVersion,coastCatalogVersion].includes(snapshot.catalogVersion) || typeof snapshot.setDigest!=='string' || !Array.isArray(snapshot.summary)) return false;
    return write(()=>{
      if (!authorizedSet(c,snapshot)) return false;
      const summary=JSON.stringify(snapshot.summary);
      const row=get('SELECT * FROM turn_tool_sets WHERE turnId=?',c.turnId);
      if (row) return row.catalogVersion===snapshot.catalogVersion && row.setDigest===snapshot.setDigest && row.summary===summary;
      return !!run(`INSERT INTO turn_tool_sets VALUES(?,?,?,?)`,c.turnId,snapshot.catalogVersion,snapshot.setDigest,summary).changes;
    });
  }
  function toolSetAllows(c,snapshot,name) {
    if (!snapshot?.names?.includes(name) || !authorizedSet(c,snapshot)) return false;
    const row=get('SELECT * FROM turn_tool_sets WHERE turnId=?',c.turnId);
    return row?.catalogVersion===snapshot.catalogVersion && row.setDigest===snapshot.setDigest && row.summary===JSON.stringify(snapshot.summary);
  }
  function finish(c,outcome,onCommit) {
    if (!['completed','silent','BUDGET_DENIED','CAPABILITY_UNAVAILABLE','NEEDS_ATTENTION','failed'].includes(outcome)) throw Error('INVALID_OUTCOME');
    return tx(() => {
      if (!authorize(c)) {
        const row=c && turn(c.turnId);
        if (row?.state==='running' && row.leaseId===c.leaseId && !permitted(row)) {
          run("UPDATE turns SET state='STALE_VERSION',revision=revision+1 WHERE turnId=? AND leaseId=?",c.turnId,c.leaseId);
        }
        return false;
      }
      onCommit?.();
      return !!run(`UPDATE turns SET state=?,revision=revision+1 WHERE turnId=? AND leaseId=? AND state='running'`,
        outcome,c.turnId,c.leaseId).changes;
    });
  }
  return {stageIdentity,retireIdentity,register,rotate,previewToolMigration,authorizeToolMigration,bindToolSet,toolSetAllows,signal,consume,confirm,claim,authorize,finish,person,turn,scopeOf};
}
