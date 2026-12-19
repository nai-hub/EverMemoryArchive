import {turnJobs} from './cleanup.mjs';
import {turnControl} from './turn-control.mjs';
import { createHash, randomUUID as uid } from 'node:crypto';

export const id = s => typeof s === 'string' && /^[\w.:-]{1,128}$/u.test(s);
export function digest(value) {
  return createHash('sha256').update(JSON.stringify(value, (_,v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v)).digest('hex');
}

export const sessionKey = route => digest([route.channelPluginId,route.accountRef,route.ownerId,route.scope,
  route.externalConversationRef,route.audienceRef,route.bindingVersion]);

// The I06 preflight and the authoritative I02 consumption use the same
// descendant limits. A preflight never reserves a new turn or resets a root.
export function canDeriveTurn(db,parent) {
  return !!parent && parent.depth<3 &&
    db.prepare('SELECT count(*) n FROM turns WHERE rootEventId=?').get(parent.rootEventId).n<5 &&
    db.prepare('SELECT count(*) n FROM turns WHERE parentTaskRef=?').get(parent.turnId).n<2;
}

// Trusted ingress only. A source is not an authorization to act.
export function runtime({db,tx,now,projectId,worldInstanceId,validReminder,authority}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS people(
      personaId TEXT PRIMARY KEY, profile TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL, enabled INTEGER NOT NULL, tools TEXT NOT NULL);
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
  `);
  const control=turnControl(db);
  const get = (sql,...args) => db.prepare(sql).get(...args);
  const run = (sql,...args) => db.prepare(sql).run(...args);
  const write = fn => db.isTransaction ? fn() : tx(fn);
  const person = key => get('SELECT * FROM people WHERE personaId=?',key);
  function register({personaId,profile,tools}) {
    if (!id(personaId) || personaId === 'world_agent' || personaId === 'world-agent' ||
        typeof profile !== 'string' || !profile || profile.length > 2048 ||
        !Array.isArray(tools) || !tools.every(id)) throw Error('INVALID_IDENTITY');
    tx(() => run('INSERT INTO people VALUES(?,?,1,1,1,?)',personaId,profile,JSON.stringify([...new Set(tools)])));
  }
  function rotate(personaId,expected,{enabled,tools}) {
    if (typeof enabled !== 'boolean' || !Array.isArray(tools) || !tools.every(id)) throw Error('INVALID_POLICY');
    return write(() => {
      const changed = run(`UPDATE people SET permissionVersion=permissionVersion+1,
        runtimeGeneration=runtimeGeneration+1,enabled=?,tools=? WHERE personaId=? AND permissionVersion=?`,
      +enabled,JSON.stringify([...new Set(tools)]),personaId,expected);
      if (!changed.changes) return false;
      const stale=db.prepare(`SELECT turnId FROM turns WHERE personaId=? AND state IN ('queued','running')
        ORDER BY state='running' DESC,rowid LIMIT 32`).all(personaId);
      control.reject(stale.map(row=>row.turnId),now());
      return true;
    });
  }
  function signal({personaId,sourceId,contentRef,deadline,parentTaskRef=null,route=null,reminder=null,worldCausal=false}) {
    if (![personaId,sourceId,contentRef].every(id) || !Number.isSafeInteger(deadline) ||
        (parentTaskRef !== null && !id(parentTaskRef)) || typeof worldCausal !== 'boolean' ||
        (worldCausal && (route || reminder))) throw Error('INVALID_SIGNAL');
    if (route && (!['channelPluginId','accountRef','externalConversationRef','ownerId','audienceRef','scope','senderRef'].every(k => id(route[k])) ||
      !Number.isSafeInteger(route.bindingVersion) || route.bindingVersion < 1 || parentTaskRef)) throw Error('INVALID_ROUTE');
    const sourceKey = digest(route ? ['inbox',route.channelPluginId,route.accountRef,route.externalConversationRef,sourceId]
      : ['wake',personaId,sourceId]);
    if (reminder && (!id(reminder.itemId) || !parentTaskRef || route)) throw Error('INVALID_REMINDER');
    const hash = digest({personaId,contentRef,deadline,parentTaskRef,route,...(reminder && {reminder}),...(worldCausal && {worldCausal:true})});
    return write(() => {
      const p = person(personaId);
      if (!p?.enabled) throw Error('FORBIDDEN');
      const prior = get('SELECT * FROM stimuli WHERE sourceKey=?',sourceKey);
      if (prior) {
        if (prior.payloadDigest !== hash) throw Error('CONFLICT');
        return prior.wakeId;
      }
      const parent = parentTaskRef && scopeOf(parentTaskRef);
      if (parentTaskRef && !parent) return null;
      if (!worldCausal && parent && (parent.sessionId || parent.reminderId)) {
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
      const reminderId = worldCausal ? null : (reminder?.itemId ?? parent?.reminderId ?? null);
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
    return !!original && !!row && (!row.reminderId || !!validReminder?.(row.reminderId,s.personaId,s.parentTaskRef));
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
      const rootDeadline = parent?.rootDeadline ?? time + 600000;
      let outcome = 'queued';
      if (!p.enabled || p.permissionVersion !== s.permissionVersion || p.runtimeGeneration !== s.runtimeGeneration) outcome = 'FORBIDDEN';
      else if (!permitted(s) || Math.min(rootDeadline,s.deadline) <= time) outcome = 'EXPIRED';
      else if (s.parentTaskRef && !canDeriveTurn(db,parent)) outcome = 'ROOT_LIMIT';
      const turnId = outcome === 'queued' ? uid() : null;
      if (turnId) run(`INSERT INTO turns VALUES(?,?,?,?,?,?,?,'queued',?,?,NULL,1)`,turnId,wakeId,
        parent?.rootEventId ?? wakeId,s.parentTaskRef,parent ? parent.depth+1 : 0,rootDeadline,
        parent?.traceId ?? uid(),s.personaId,Math.min(s.deadline,rootDeadline));
      const commitRef = uid();
      run('INSERT INTO consumption VALUES(?,?,?,?)',wakeId,outcome,turnId,commitRef);
      return {wakeId,outcome,turnId,commitRef};
    });
  }
  const confirm = ({wakeId,commitRef}) => write(() => !!run(`UPDATE stimuli SET confirmed=1 WHERE wakeId=? AND
    EXISTS(SELECT 1 FROM consumption WHERE wakeId=stimuli.wakeId AND commitRef=?)`,wakeId,commitRef).changes);
  function claim(personaId,expectedTurn=null) {
    return tx(() => {
      const time = now();
      // The town and solo schedulers already expired a bounded page before
      // selecting an exact turn. A direct runtime claimant has no scheduler.
      if (!expectedTurn) control.expire(time,personaId);
      const p = person(personaId);
      if (!p?.enabled) return null;
      const current=get("SELECT * FROM turns WHERE personaId=? AND state='running'",personaId);
      if (current) {
        if (current.expiresAt<=time || permitted(current)) return null;
        control.reject([current.turnId],time);
        if (turn(current.turnId).state==='running') return null;
      }
      const queue=db.prepare(`SELECT t.*,s.contentRef,s.confirmed FROM turns t JOIN stimuli s USING(wakeId)
        WHERE t.personaId=? AND state='queued' AND expiresAt>? AND (? IS NULL OR t.turnId=?)
        AND NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE f.job IN ${turnJobs} AND f.source=t.turnId
          AND (f.state='NEEDS_ATTENTION' OR f.retryAt>?))
        ORDER BY t.rowid LIMIT 32`).all(personaId,time,expectedTurn,expectedTurn,time);
      const t=queue.find(next=>{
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
  return {register,rotate,signal,consume,confirm,claim,authorize,finish,person,turn,scopeOf};
}
