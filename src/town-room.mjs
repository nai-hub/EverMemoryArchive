import {activityFactMatch} from './material.mjs';
import {randomUUID} from 'node:crypto';
import {isResident,residentSQL} from './residents.mjs';
import {sessionKey,digest,id,containsToolProtocol} from './runtime.mjs';
import {requireThat,exact,text} from './town-identity.mjs';
import {tools,idleNotebook,chatTools} from './conversation-tools.mjs';
import {townGrowth,validNote} from './town-growth.mjs';
import {publicFloorEntities as publicFloorObjects} from './object-rules.mjs';
import {toolHandler,currentPolicy,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion} from './tool-catalog.mjs';
import {penguinCallLimits} from './gate.mjs';

const seconds=t=>Math.floor(t/1000);
const optionalInt=(v,min,max)=>Number.isSafeInteger(v) && v>=min && v<=max;
const valid=(name,a)=>{
  if (name==='notebook') return validNote(a);
  if (name==='readRoom') {
    if (!a || Object.getPrototypeOf(a)!==Object.prototype) return false;
    const keys=Object.keys(a);
    if (keys.some(k=>!['page','beforeSeq','limit'].includes(k)) || new Set(keys).size!==keys.length) return false;
    if (Object.hasOwn(a,'page') && !optionalInt(a.page,0,99999)) return false;
    if (Object.hasOwn(a,'beforeSeq') && !optionalInt(a.beforeSeq,1,999999999)) return false;
    if (Object.hasOwn(a,'limit') && !optionalInt(a.limit,1,32)) return false;
    return true;
  }
  if (name==='readChat') {
    if (!a || Object.getPrototypeOf(a)!==Object.prototype) return false;
    const keys=Object.keys(a);
    if (keys.some(k=>!['room','beforeSeq','limit'].includes(k)) || new Set(keys).size!==keys.length) return false;
    if (Object.hasOwn(a,'room') && !id(a.room)) return false;
    if (Object.hasOwn(a,'beforeSeq') && !optionalInt(a.beforeSeq,1,999999999)) return false;
    if (Object.hasOwn(a,'limit') && !optionalInt(a.limit,1,32)) return false;
    return true;
  }
  if (name==='sendChat') {
    if (!a || Object.getPrototypeOf(a)!==Object.prototype) return false;
    const keys=Object.keys(a);
    if (!Object.hasOwn(a,'room') || !Object.hasOwn(a,'text') || keys.some(k=>!['room','text','mention','mentions','replyToSeq'].includes(k))) return false;
    if (!id(a.room) || !text(a.text,1024) || containsToolProtocol(a.text)) return false;
    if (Object.hasOwn(a,'mention') && !text(a.mention,128)) return false;
    if (Object.hasOwn(a,'mentions') && (!Array.isArray(a.mentions) || a.mentions.length<1 || a.mentions.length>8 || a.mentions.some(x=>!text(x,128)))) return false;
    if (Object.hasOwn(a,'replyToSeq') && !optionalInt(a.replyToSeq,1,999999999)) return false;
    return true;
  }
  if (name==='readMoments') return exact(a,['page']) && Number.isSafeInteger(a.page) && a.page>=0 && a.page<=99999;
  if (name==='declineReply'||name==='browseFeed') return exact(a,[]);
  if (name==='compose') return (exact(a,['text']) || exact(a,['text','illustration']) && ['sea','garden'].includes(a.illustration)) && text(a.text,256) && !containsToolProtocol(a.text);
  return name==='share' && exact(a,['audienceRef','contentRef','purpose']) && id(a.contentRef) && id(a.audienceRef) && ['moments','qq'].includes(a.purpose);
};
const unavailable=()=>({status:'rejected',reasonCode:'NOT_AVAILABLE'});
const route=(room,bindingVersion)=>({channelPluginId:'ema-town',accountRef:'local',ownerId:'owner',scope:room==='public'?'public':'private',
  senderRef:'owner',externalConversationRef:room,audienceRef:room==='public'?'members':'owner',bindingVersion});

export const FOCUS_WINDOW_MS = 120_000;

export function backfillChatThreadState(db, ms = Date.now()) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  db.exec(`CREATE TABLE IF NOT EXISTS chat_thread_state(
      personaId TEXT NOT NULL REFERENCES town_people(id),
      room TEXT NOT NULL,
      lastReadSeq INTEGER NOT NULL DEFAULT 0,
      unreadCount INTEGER NOT NULL DEFAULT 0,
      hasPendingMention INTEGER NOT NULL DEFAULT 0,
      lastMentionSeq INTEGER NOT NULL DEFAULT 0,
      focusUntilMs INTEGER NOT NULL DEFAULT 0,
      focusTurnId TEXT,
      updatedAt INTEGER NOT NULL,
      PRIMARY KEY(personaId, room)) STRICT`);
  const people = all(`SELECT id, session FROM town_people WHERE ${residentSQL(db,'id')} ORDER BY rowid`);
  const maxPublic = one(`SELECT coalesce(max(seq),0) s FROM town_messages WHERE room='public'`).s;
  let inserted = 0;
  for (const p of people) {
    const readPublic = one(`SELECT coalesce(max(r.seq),0) s FROM town_readings r JOIN turns t USING(turnId)
      JOIN town_messages m USING(seq) WHERE t.personaId=? AND m.room='public'`, p.id).s;
    inserted += run(`INSERT OR IGNORE INTO chat_thread_state(personaId,room,lastReadSeq,unreadCount,hasPendingMention,lastMentionSeq,focusUntilMs,focusTurnId,updatedAt)
      VALUES(?, 'public', ?, 0, 0, 0, 0, NULL, ?)`, p.id, Math.max(maxPublic, readPublic), ms).changes;
    if (p.session) {
      const maxDm = one(`SELECT coalesce(max(seq),0) s FROM town_messages WHERE room=?`, p.session).s;
      const readDm = one(`SELECT coalesce(max(r.seq),0) s FROM town_readings r JOIN turns t USING(turnId)
        JOIN town_messages m USING(seq) WHERE t.personaId=? AND m.room=?`, p.id, p.session).s;
      inserted += run(`INSERT OR IGNORE INTO chat_thread_state(personaId,room,lastReadSeq,unreadCount,hasPendingMention,lastMentionSeq,focusUntilMs,focusTurnId,updatedAt)
        VALUES(?, ?, ?, 0, 0, 0, 0, NULL, ?)`, p.id, p.session, Math.max(maxDm, readDm), ms).changes;
    }
  }
  const total = one(`SELECT count(*) n FROM chat_thread_state`).n;
  return { inserted, total };
}

export function roomMemoryKey(room,version) {
  if (!room) throw Error('INVALID_ROOM');
  return digest([sessionKey(route(room,version)),version]);
}

// I11 owner projection. A historical town need not be running. In particular,
// do not construct townRoom (DDL, backfills) or use the persona read tools.
export function ownerLetters(db,{personaId,soulId,generation,transferId},project) {
  const actor=db.prepare(`SELECT p.permissionVersion,p.runtimeGeneration FROM town_presence r
    JOIN people p USING(personaId) JOIN town_people t ON t.id=r.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id AND s.id!='public'
    WHERE r.personaId=? AND r.soulId=? AND r.generation=? AND r.transferId IS ?
      AND p.enabled=1 AND p.permissionVersion>0 AND p.runtimeGeneration>0 AND r.state=?`).get(
    personaId,soulId,generation,transferId,transferId===null?'PRESENT':'AWAY');
  if (!actor) return null;
  // As in the migration, the original departure must still have the same
  // authority. Leaving retires the runtime, not the owner's Web transcript.
  if (transferId!==null && !db.prepare(`SELECT 1 FROM town_passages p JOIN outbox o USING(eventId)
    WHERE p.transferId=? AND p.personaId=? AND p.stage='DEPARTED' AND o.recipientRef=p.personaId
      AND o.consumerId='personal' AND o.purpose='memory' AND o.permissionVersion=?
      AND json_extract(o.payload,'$.self')=1`).get(transferId,personaId,actor.permissionVersion)) return null;

  // Only town_sessions binds the local Web account to the installation
  // owner. Never look up an external account or infer a room from its name.
  const rooms=db.prepare(`SELECT id FROM town_sessions WHERE persona=? AND id!='public' ORDER BY id`).all(personaId)
    .filter(r=>id(r.id)).map(r=>r.id);
  const authority=digest([actor,rooms.map(room=>sessionKey(route(room,actor.permissionVersion)))]);
  return project(authority,function read(before,limit,observe) {
    const rows=db.prepare(`SELECT m.seq,m.at,m.sender,m.text FROM town_messages m
      WHERE m.room IN (SELECT value FROM json_each(?)) AND m.seq BETWEEN 1 AND ?
        AND (m.sender IS NULL OR m.sender=?)
        AND NOT EXISTS(SELECT 1 FROM town_inputs i WHERE i.seq=m.seq AND i.persona<>?)
      ORDER BY m.seq DESC`).iterate(JSON.stringify(rooms),before??Number.MAX_SAFE_INTEGER,personaId,personaId);
    const ceiling=seconds(db.prepare('SELECT host_ms FROM ema_store WHERE singleton=1').get().host_ms);
    const messages=[];
    let previous=ceiling;
    for (const {seq,at,sender,text} of rows) {
      if (sender!==null && containsToolProtocol(text)) continue;
      // Only the first page checks host ordering over the snapshot. Following
      // pages seek by source sequence, even if later inserts are backdated.
      if (before===undefined) observe(at,at>0 && at<=previous);
      previous=at;
      if (messages.length<limit) messages.push({seq,at,sender:sender===null?'owner':'friend',text});
      if (before!==undefined && messages.length===limit) break;
    }
    return messages;
  });
}

export function townRoom({db,now,clock,worldInstanceId,core,turns,geography,identity,channels,active,available,changed,cleanup,growth,onChatCommitted,focusWindowMs=FOCUS_WINDOW_MS,callLimits=penguinCallLimits}) {
  const one=(q,...a)=>db.prepare(q).get(...a),all=(q,...a)=>db.prepare(q).all(...a),run=(q,...a)=>db.prepare(q).run(...a);
  // Hide legacy role output before pagination and before building model context.
  // No migration: user messages and the original stored evidence stay untouched.
  db.function('town_protocol',{deterministic:true,directOnly:true},value=>Number(containsToolProtocol(value)));
  db.exec(`CREATE TABLE IF NOT EXISTS town_messages(seq INTEGER PRIMARY KEY, room TEXT NOT NULL,at INTEGER NOT NULL,
      sender TEXT REFERENCES town_people, text TEXT NOT NULL,mention TEXT REFERENCES town_people,mentions TEXT,
      receipt TEXT UNIQUE NOT NULL, replyTo INTEGER REFERENCES town_messages, UNIQUE(replyTo,sender)) STRICT;
    CREATE INDEX IF NOT EXISTS town_messages_room ON town_messages(room,seq);
    CREATE TABLE IF NOT EXISTS town_inputs(seq INTEGER REFERENCES town_messages,persona TEXT REFERENCES town_people,
      generation INTEGER NOT NULL,permissionVersion INTEGER NOT NULL,runtimeGeneration INTEGER NOT NULL,deadline INTEGER NOT NULL,turnId TEXT UNIQUE REFERENCES turns,seenAt INTEGER,
      status TEXT NOT NULL, PRIMARY KEY(seq,persona)) STRICT;
    CREATE INDEX IF NOT EXISTS town_pending ON town_inputs(status,deadline);
    CREATE TABLE IF NOT EXISTS town_readings(turnId TEXT REFERENCES turns,seq INTEGER REFERENCES town_messages,
      at INTEGER NOT NULL,PRIMARY KEY(turnId,seq)) STRICT;
    CREATE INDEX IF NOT EXISTS town_read_by_message ON town_readings(seq,turnId);
    CREATE TABLE IF NOT EXISTS town_tools(turnId TEXT REFERENCES turns,callId TEXT,receipt TEXT UNIQUE NOT NULL,
      result TEXT NOT NULL,PRIMARY KEY(turnId,callId)) STRICT;
    CREATE TABLE IF NOT EXISTS town_drafts(content TEXT PRIMARY KEY,turnId TEXT UNIQUE REFERENCES turns,
      author TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,art TEXT,targets TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_moments(seq INTEGER PRIMARY KEY,at INTEGER NOT NULL,sender TEXT NOT NULL,
      content TEXT UNIQUE REFERENCES town_drafts,receipt TEXT UNIQUE NOT NULL, audience TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_rate(persona TEXT PRIMARY KEY,nextAt INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS chat_thread_state(
      personaId TEXT NOT NULL REFERENCES town_people(id),
      room TEXT NOT NULL,
      lastReadSeq INTEGER NOT NULL DEFAULT 0,
      unreadCount INTEGER NOT NULL DEFAULT 0,
      hasPendingMention INTEGER NOT NULL DEFAULT 0,
      lastMentionSeq INTEGER NOT NULL DEFAULT 0,
      focusUntilMs INTEGER NOT NULL DEFAULT 0,
      focusTurnId TEXT,
      updatedAt INTEGER NOT NULL,
      PRIMARY KEY(personaId, room)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS chat_thread_mention ON chat_thread_state(personaId, hasPendingMention, room);`);
  if (!all('PRAGMA table_info(town_messages)').some(c=>c.name==='mentions')) {
    db.exec('ALTER TABLE town_messages ADD COLUMN mentions TEXT');
  }
  // A membership boundary is not a read receipt. Legacy threads have no gap.
  if (!all('PRAGMA table_info(chat_thread_state)').some(c=>c.name==='joinedAfterSeq')) {
    db.exec('ALTER TABLE chat_thread_state ADD COLUMN joinedAfterSeq INTEGER DEFAULT 0');
  }
  const parseMentions=row=>{
    if (!row) return [];
    if (typeof row.mentions==='string' && row.mentions.trim()) {
      try {
        const parsed=JSON.parse(row.mentions);
        if (Array.isArray(parsed)) {
          const out=[],seenIds=new Set();
          for (const x of parsed) {
            if (id(x) && !seenIds.has(x)) {seenIds.add(x);out.push(x);}
          }
          return out;
        }
      } catch {}
    }
    return row.mention && id(row.mention)?[row.mention]:[];
  };
  const mentionMatchSql=(msgAlias,personaExpr)=>`(${msgAlias}.mention=${personaExpr} OR (${msgAlias}.mentions IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(${msgAlias}.mentions) mj WHERE mj.value=${personaExpr})))`;
  // Reject a conflicting partial installation inside the host boot transaction.
  for (const [name,ddl] of [
    ['town_action_views',`CREATE TABLE town_action_views(receipt TEXT PRIMARY KEY REFERENCES world_calls(receipt_id),
      turnId TEXT NOT NULL REFERENCES turns,place TEXT NOT NULL,proof TEXT NOT NULL) STRICT`],
    ['town_action_turn','CREATE INDEX town_action_turn ON town_action_views(turnId)'],
  ]) {
    const existing=one('SELECT sql FROM sqlite_schema WHERE name=?',name);
    if (!existing) db.exec(ddl);
    else if (existing.sql!==ddl) throw Error('UNKNOWN_ACTION_VIEW_SCHEMA');
  }
  const resolveArchive=(()=>{
    if (typeof growth==='function') return growth;
    const g=growth??townGrowth({db,now,active,changed});
    return ()=>g;
  })();
  const list=()=>all(`SELECT t.id,t.version,p.permissionVersion,p.runtimeGeneration FROM town_people t JOIN people p ON p.personaId=t.id
    WHERE p.enabled=1 AND ${residentSQL(db,'t.id')} ORDER BY t.rowid`);
  const source=turn=>one(`SELECT i.*,m.room,m.sender,m.text,m.mention,m.mentions,m.at FROM town_inputs i JOIN town_messages m USING(seq) WHERE turnId=?`,turn);
  const sourceOk=(c,r)=>!!r && r.status!=='STALE_VERSION' && r.persona===c.personaId && permitted(c) &&
    r.permissionVersion===c.permissionVersion && r.runtimeGeneration===c.runtimeGeneration &&
    r.permissionVersion===c.bindingVersion && r.generation===identity.person(c.personaId)?.version &&
    sessionKey(route(r.room,r.permissionVersion))===c.sessionId && c.contentRef===`letter:${r.seq}`;
  const isChatV4=personaId=>[chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(currentPolicy(one('SELECT * FROM people WHERE personaId=?',personaId))?.catalogVersion);
  const isSleeping=personaId=>!!one("SELECT 1 FROM mat_activities WHERE personaId=? AND status='active' AND action='sleep'",personaId);
  const isHardBusy=personaId=>!!one("SELECT 1 FROM mat_activities WHERE personaId=? AND status='active' AND action='sleep'",personaId);
  const inFocusWindow=(personaId,room,t=now())=>{
    const row=one('SELECT focusUntilMs FROM chat_thread_state WHERE personaId=? AND room=?',personaId,room);
    return !!row && row.focusUntilMs>t && isResident(db,personaId) && !isHardBusy(personaId);
  };
  function clearFocus(personaId,t=now()) {
    run('UPDATE chat_thread_state SET focusUntilMs=0,focusTurnId=NULL,updatedAt=? WHERE personaId=? AND focusUntilMs>0',t,personaId);
  }
  function ensureThread(personaId,room,initialReadSeq=0,t=now()) {
    run(`INSERT OR IGNORE INTO chat_thread_state(personaId,room,lastReadSeq,unreadCount,hasPendingMention,lastMentionSeq,focusUntilMs,focusTurnId,updatedAt)
      VALUES(?,?,?,?,0,0,0,NULL,?)`,personaId,room,initialReadSeq,0,t);
  }
  function initMember(personaId,at=now()) {
    const maxSeq=one("SELECT coalesce(max(seq),0) s FROM town_messages WHERE room='public'").s;
    ensureThread(personaId,'public',maxSeq,at);
  }
  // Called by the I11 transfer transaction, even when residence is already
  // fenced. Keep messages, actual readings and the last real read cursor.
  function depart(personaId) {
    requireThat(db.isTransaction,'TRANSACTION_REQUIRED');
    requireThat(id(personaId));
    const t=now();
    ensureThread(personaId,'public',0,t);
    const session=identity.person(personaId)?.session;
    if (session) ensureThread(personaId,session,0,t);
    run(`UPDATE chat_thread_state SET joinedAfterSeq=NULL,unreadCount=0,hasPendingMention=0,
      lastMentionSeq=0,focusUntilMs=0,focusTurnId=NULL,updatedAt=?
      WHERE personaId=? AND joinedAfterSeq IS NOT NULL`,t,personaId);
    run(`UPDATE town_inputs SET status='STALE_VERSION' WHERE persona=? AND status IN ('pending','queued')`,personaId);
  }
  function returnMember(personaId) {
    requireThat(db.isTransaction,'TRANSACTION_REQUIRED');
    requireThat(id(personaId));
    // Only an explicit history read may cross the gap. Replaying arrival
    // cannot swallow messages received since the first successful return.
    run(`UPDATE chat_thread_state SET joinedAfterSeq=(SELECT coalesce(max(seq),0) FROM town_messages),updatedAt=?
      WHERE personaId=? AND joinedAfterSeq IS NULL`,now(),personaId);
  }
  function touchFocus(personaId,room,turnId,t=now()) {
    const maxSeq=one('SELECT coalesce(max(seq),0) s FROM town_messages WHERE room=?',room).s;
    ensureThread(personaId,room,maxSeq,t);
    const focusUntilMs=isHardBusy(personaId)?0:t+focusWindowMs;
    run('UPDATE chat_thread_state SET focusUntilMs=?,focusTurnId=?,updatedAt=? WHERE personaId=? AND room=?',
      focusUntilMs,focusUntilMs?turnId:null,t,personaId,room);
  }
  function sleepDeadline(personaId,t) {
    const sleepAct=one("SELECT due FROM mat_activities WHERE personaId=? AND status='active' AND action='sleep' ORDER BY rowid DESC LIMIT 1",personaId);
    const remMs=sleepAct?.due!=null?Math.max(0,(sleepAct.due-clock())*1000):0;
    return t+remMs+600000;
  }
  // I11 can describe only public, observable changes made during this private
  // exchange. An actor's self-only I08 payload never becomes a message.
  const actions=new Set(['open','close','move','read','sleep','rest','focus','startJoint']);
  const publicActor=persona=>one(`SELECT a.place FROM world_actors a
    JOIN town_public_places p ON p.id=a.place AND p.lit=1
    JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
    WHERE a.id=? AND ${residentSQL(db,'a.id')}`,persona)?.place;
  const actionEvidence=`SELECT n.turnId,n.callId,n.attemptId,n.digest,w.receipt_id receipt,w.origin,w.response,
    t.rootEventId,i.seq,i.persona,i.generation,i.permissionVersion,i.runtimeGeneration,m.room,
    f.eventId,f.kind,f.streamId,f.streamSeq,fs.sessionId,fs.bindingVersion,e.fact objectFact,b.fact activityFact
    FROM town_inputs i JOIN town_messages m USING(seq) JOIN turns t USING(turnId)
    JOIN town_readings r USING(turnId,seq) JOIN native_calls n USING(turnId)
    JOIN world_calls w ON w.payload_digest=n.digest AND json_extract(w.origin,'$.turnId')=n.turnId
      AND json_extract(w.origin,'$.callId')=n.callId AND json_extract(w.origin,'$.attemptId')=n.attemptId
    LEFT JOIN facts f ON f.eventId=json_extract(w.response,'$.eventIds[0]') AND f.receiptId=w.receipt_id
      AND f.turnId=t.turnId AND f.rootEventId=t.rootEventId AND f.schemaVersion=1
    LEFT JOIN fact_scope fs ON fs.eventId=f.eventId
    LEFT JOIN world_effects e ON e.event_id=f.eventId AND e.receipt_id=f.receiptId
      AND e.evidence_id=json_extract(w.response,'$.evidenceIds[0]') AND e.stream_id=f.streamId AND e.seq=f.streamSeq
    LEFT JOIN mat_effects b ON ${activityFactMatch}
      AND b.revision=json_extract(w.response,'$.afterRevision') AND b.revision-1=json_extract(w.response,'$.beforeRevision')
    WHERE i.seenAt IS NOT NULL AND i.persona=t.personaId AND m.sender IS NULL AND m.room!='public'`;
  function actionResult(row,place,floor) {
    const origin=JSON.parse(row.origin),response=JSON.parse(row.response),name=origin.name;
    const status=response.outcome;
    if (!actions.has(name) || origin.worldInstanceId!==worldInstanceId || origin.rootEventId!==row.rootEventId ||
        origin.personaId!==row.persona || origin.permissionVersion!==row.permissionVersion || origin.runtimeGeneration!==row.runtimeGeneration ||
        response.receiptId!==row.receipt || response.callId!==row.callId || response.payloadDigest!==row.digest ||
        response.visible.status!==status) return;
    if (status==='rejected') return {status};
    if (name==='startJoint') {
      // The shared start fact has no private binding. Check the original
      // private call separately, and reuse the map's own participation proof.
      if (status==='accepted' && row.kind==='activity.started' && row.sessionId==='' && row.bindingVersion===0 &&
          row.streamId===digest([worldInstanceId,'joint',response.activityId]) &&
          geography.currentJoint(row.persona,place,response.activityId)) return {status,label:'共同活动已受理'};
      return;
    }
    if (row.sessionId!==sessionKey(route(row.room,row.permissionVersion)) || row.bindingVersion!==row.permissionVersion) return;
    if (status==='accepted' && row.kind==='activity.started' && row.activityFact && ['read','sleep','rest','focus'].includes(name)) {
      if (response.activityId===row.streamId && response.visible.action===name) return {status,label:name==='focus'?'专注观察已受理':'持续活动已受理'};
      return;
    }
    if (status!=='committed' || !row.objectFact) return;
    const fact=JSON.parse(row.objectFact);
    if (fact.effectKind!==name || fact.personaId!==row.persona || fact.eventId!==row.eventId) return;
    if (name==='move' && row.kind==='presence.moved' && fact.to.place===place &&
        one('SELECT 1 FROM town_public_places WHERE id=? AND lit=1',fact.from.place)) return {status,label:'已到达新地点'};
    if (!['open','close'].includes(name) || row.kind!=='object.changed' || fact.changes?.from?.place!==place) return;
    const target=floor().find(o=>o.id===fact.objectRef && o.placeId===place && ['panel','storage'].includes(o.kind));
    if (target && target.name===fact.visible.item && fact.visible.opened===(name==='open')) {
      return {status,label:target.name+(name==='open'?'已打开':'已关闭')};
    }
  }
  // Freeze the scope and evidence in the same transaction as the command.
  // Old receipts with no grant cannot acquire an audience retroactively.
  function freezeAction(c,call,response) {
    if (!actions.has(call.name) || !response.receiptId || response.replayed || !privateLetter(c)) return;
    const place=publicActor(c.personaId);
    if (!place) return;
    const row=one(actionEvidence+` AND w.receipt_id=? AND n.turnId=? AND n.callId=? AND n.state='pending'`,response.receiptId,c.turnId,call.callId);
    if (row && actionResult(row,place,()=>publicFloorObjects(db))) {
      run('INSERT INTO town_action_views VALUES(?,?,?,?)',row.receipt,row.turnId,place,digest([place,row]));
    }
  }
  function projectActions(room,bySeq) {
    const current=one(`SELECT p.personaId,p.permissionVersion,p.runtimeGeneration,t.version FROM people p
      JOIN town_people t ON t.id=p.personaId WHERE t.session=? AND p.enabled=1`,room);
    if (!current) return;
    const place=publicActor(current.personaId);
    if (!place) return;
    const grants=all(`SELECT g.* FROM town_action_views g JOIN town_inputs i USING(turnId)
      WHERE i.seq IN (SELECT value FROM json_each(?)) AND g.place=? AND i.persona=? AND i.generation=?
        AND i.permissionVersion=? AND i.runtimeGeneration=?`,JSON.stringify([...bySeq.keys()]),place,current.personaId,
      current.version,current.permissionVersion,current.runtimeGeneration);
    if (!grants.length) return;
    const proofs=new Map(grants.map(g=>[g.receipt,g]));
    let items;
    const floor=()=>items??=publicFloorObjects(db);
    // The world receipt and frozen proof survive interruption between I07
    // commit and I05 completion. A conflicting native link is never usable.
    for (const row of all(actionEvidence+` AND w.receipt_id IN (SELECT value FROM json_each(?))
      AND ((n.state='returned' AND n.receiptId=w.receipt_id) OR
        (n.state IN ('pending','NEEDS_ATTENTION') AND n.receiptId IS NULL)) ORDER BY n.rowid`,JSON.stringify([...proofs.keys()]))) {
      const grant=proofs.get(row.receipt);
      if (row.room!==room || grant.turnId!==row.turnId || grant.proof!==digest([place,row]) || !turns.current(row.turnId)) continue;
      const scope=core.scopeOf(row.turnId);
      if (scope?.sessionId!==sessionKey(route(room,row.permissionVersion)) || scope.bindingVersion!==row.permissionVersion) continue;
      const action=actionResult(row,place,floor);
      if (action) bySeq.get(row.seq)?.feedback.actions.push(action);
    }
  }
  let hasGateDiagColumn = false;
  function gateDiagCode(turnId) {
    if (!turnId) return null;
    if (!hasGateDiagColumn) {
      hasGateDiagColumn = all("PRAGMA table_info(gate_attempt)").some(col => col.name === "diag_code");
      if (!hasGateDiagColumn) return null;
    }
    const row = one("SELECT diag_code FROM gate_attempt WHERE task=? ORDER BY seq DESC LIMIT 1", digest([turnId]));
    return typeof row?.diag_code === "string" && row.diag_code.length > 0 ? row.diag_code : null;
  }
  function feedback(messages,room) {
    const shared=room==='public',bySeq=new Map();
    for (const m of messages) if (m.sender===null) {
      bySeq.set(m.seq,m);
      if (shared) m.attention={offered:0,read:0,replied:0,failed:0,pending:false};
      else m.feedback={read:false,reply:'unknown',actions:[]};
    }
    if (!bySeq.size) return;
    const rows=all(`SELECT i.seq,i.turnId,
      CASE WHEN i.status='pending' AND i.deadline<=max(?,(SELECT host_ms FROM ema_store))
        AND NOT (EXISTS(SELECT 1 FROM mat_activities mat WHERE mat.personaId=i.persona AND mat.status='active' AND mat.action='sleep')
          AND EXISTS(SELECT 1 FROM town_messages msg WHERE msg.seq=i.seq AND (msg.room!='public' OR ${mentionMatchSql('msg','i.persona')})))
        THEN 'EXPIRED'
        WHEN i.status IN ('silent','STALE_VERSION') THEN i.status
        ELSE coalesce(t.state,i.status) END state,
      i.seenAt IS NOT NULL AND r.seq IS NOT NULL seen,
      EXISTS(SELECT 1 FROM town_messages a WHERE a.sender=i.persona AND a.room=?
        AND (a.replyTo=i.seq OR a.replyTo IS NULL)
        AND (a.receipt=i.turnId OR EXISTS(SELECT 1 FROM town_tools tt WHERE tt.turnId=i.turnId AND tt.receipt=a.receipt))
        AND NOT town_protocol(a.text)) answered,
      i.status='TOOL_PROTOCOL_TEXT' OR EXISTS(SELECT 1 FROM town_messages a WHERE a.sender=i.persona AND a.room=?
        AND (a.replyTo=i.seq OR a.replyTo IS NULL)
        AND (a.receipt=i.turnId OR EXISTS(SELECT 1 FROM town_tools tt WHERE tt.turnId=i.turnId AND tt.receipt=a.receipt))
        AND town_protocol(a.text)) blocked,
      EXISTS(SELECT 1 FROM town_tools d JOIN native_calls n USING(turnId,callId)
        WHERE d.turnId=i.turnId AND d.receipt=n.receiptId AND n.state='returned' AND n.digest=?
          AND json_extract(d.result,'$.status')='silent') declined
      FROM town_inputs i LEFT JOIN turns t USING(turnId) LEFT JOIN town_readings r USING(turnId,seq)
      WHERE i.seq IN (SELECT value FROM json_each(?))`,clock(),room,room,digest(['declineReply',{}]),JSON.stringify([...bySeq.keys()]));
    for (const {seq,turnId,state,seen,answered,blocked,declined} of rows) {
      const m=bySeq.get(seq);
      const reply=blocked?'failed':answered?'delivered':state==='silent'?(declined?'declined':'silent'):
        ({pending:'waiting',queued:'waiting',running:'processing',EXPIRED:'expired',CAPABILITY_UNAVAILABLE:'unavailable',
          BUDGET_DENIED:'limited',ROOT_LIMIT:'limited',STALE_VERSION:'unavailable',failed:'failed',completed:'failed'})[state]??'unknown';
      if (!shared) {
        if (blocked) m.status='failed';
        Object.assign(m.feedback,{read:!!seen,reply});
        if (reply==='unknown' && turnId) {
          const diagCode=gateDiagCode(turnId);
          if (diagCode) m.feedback.diagCode=diagCode;
        }
        continue;
      }
      const a=m.attention;
      a.pending ||= reply==='waiting' || reply==='processing';
      if (!turnId) continue;
      a.offered++;a.read+=seen;a.replied+=answered;
      if (reply==='unknown') a.unknown=(a.unknown??0)+1;
      if (['failed','unavailable','limited','expired'].includes(reply)) a.failed++;
    }
    if (!shared) projectActions(room,bySeq);
  }
  function history(room,before=0,publicOnly=false) {
    requireThat(room==='public' || id(room) && one('SELECT 1 FROM town_sessions s JOIN people p ON p.personaId=s.persona WHERE s.id=? AND p.enabled=1',room),'NOT_AVAILABLE');
    if (publicOnly) {
      requireThat(room==='public','FORBIDDEN');
      const items=all(`SELECT * FROM (SELECT row_number() OVER (ORDER BY seq) seq,at,room,sender,text,mention,mentions,'CONFIRMED' status
        FROM town_messages WHERE room='public' AND (sender IS NULL OR NOT town_protocol(text))) WHERE ?=0 OR seq<? ORDER BY seq DESC LIMIT 81`,before,before);
      const page=items.slice(0,80).reverse().map(({mentions,...m})=>{
        const list=parseMentions({mention:m.mention,mentions});
        return {...m,mention:list[0]??null,mentions:list};
      });
      return {messages:page,more:items.length>80};
    }
    const messages=all(`SELECT m.seq,m.at,m.room,m.sender,m.text,m.mention,m.mentions,
      CASE WHEN m.sender IS NOT NULL OR m.room='public' THEN 'CONFIRMED'
        WHEN i.status='STALE_VERSION' THEN i.status ELSE coalesce(t.state,i.status) END status
      FROM town_messages m LEFT JOIN town_inputs i ON m.room!='public' AND i.seq=m.seq
      LEFT JOIN turns t ON t.turnId=i.turnId WHERE room=? AND (m.sender IS NULL OR NOT town_protocol(m.text)) AND (?=0 OR m.seq<?) ORDER BY m.seq DESC LIMIT 81`,room,before,before);
    const page=messages.slice(0,80).reverse().map(({mentions,...m})=>{
      const list=parseMentions({mention:m.mention,mentions});
      return {...m,mention:list[0]??null,mentions:list};
    });
    feedback(page,room);
    if (page.length) {
      const readers=all(`SELECT r.seq,t.id,t.name FROM town_readings r JOIN turns u USING(turnId)
        JOIN town_people t ON t.id=u.personaId JOIN people p ON p.personaId=t.id
        WHERE p.enabled=1 AND r.seq IN (SELECT value FROM json_each(?))
        GROUP BY r.seq,t.id ORDER BY t.rowid`,JSON.stringify(page.map(m=>m.seq)));
      const bySeq=new Map();
      for (const {seq,id:pid,name} of readers) {
        let list=bySeq.get(seq);
        if (!list) {list=[];bySeq.set(seq,list);}
        list.push({id:pid,name});
      }
      for (const m of page) m.readBy=bySeq.get(m.seq)??[];
    }
    return {messages:page,more:messages.length>80};
  }
  function threadStates(ms=now()) {
    const actors=all(`SELECT t.id,t.name,t.session FROM town_people t JOIN people p ON p.personaId=t.id
      WHERE p.enabled=1 AND ${residentSQL(db,'t.id')} ORDER BY t.rowid`);
    const rows=all(`SELECT personaId,room,lastReadSeq,unreadCount,hasPendingMention,lastMentionSeq,focusUntilMs
      FROM chat_thread_state WHERE personaId IN (SELECT value FROM json_each(?))`,JSON.stringify(actors.map(p=>p.id)));
    const map=new Map(rows.map(r=>[`${r.personaId}\0${r.room}`,r]));
    const out=[];
    for (const p of actors) {
      const rooms=['public',...(p.session?[p.session]:[])];
      for (const r of rooms) {
        const row=map.get(`${p.id}\0${r}`);
        out.push({
          personaId:p.id,
          name:p.name,
          room:r,
          roomKind:r==='public'?'public':'private',
          lastReadSeq:row?row.lastReadSeq:0,
          unreadCount:row?row.unreadCount:0,
          hasPendingMention:row?Boolean(row.hasPendingMention):false,
          lastMentionSeq:row?row.lastMentionSeq:0,
          inFocusWindow:row?row.focusUntilMs>ms:false,
        });
      }
    }
    return out;
  }
  // Display a historical author, not a current audience candidate.
  const display=persona=>persona?(one('SELECT name FROM town_people WHERE id=?',persona)?.name??persona):'来信人';
  const chatSpeaker=(sender,reader)=>sender===null?reader.address:display(sender);
  const feed=(before=0)=>{
    const moments=all(`SELECT m.seq,m.at,m.sender,d.body text,d.art FROM town_moments m JOIN town_drafts d USING(content)
      WHERE NOT town_protocol(d.body) AND (?=0 OR m.seq<?) ORDER BY m.seq DESC LIMIT 41`,before,before);
    return {moments:moments.slice(0,40).map(({art,...m})=>({...m,...(art && {image:`town-${art}.svg`})})),more:moments.length>40};
  };
  // Same owner access as history and feed. Project only the published fields,
  // never an agent's drafts, private reasoning, platform records or credentials.
  function personalExport() {
    const people=all(`SELECT t.id,t.name FROM town_people t JOIN people p ON p.personaId=t.id WHERE p.enabled=1 ORDER BY t.rowid`);
    const sessions=all(`SELECT s.id,s.persona,s.at FROM town_sessions s JOIN people p ON p.personaId=s.persona
      WHERE p.enabled=1 ORDER BY s.rowid`);
    const messages=all(`SELECT m.seq,m.at,m.room,m.sender,m.text,m.mention,m.mentions FROM town_messages m
      WHERE (m.sender IS NULL OR NOT town_protocol(m.text)) AND (m.room='public' OR EXISTS(SELECT 1 FROM town_sessions s JOIN people p ON p.personaId=s.persona
        WHERE s.id=m.room AND p.enabled=1)) ORDER BY m.seq`).map(({mentions,...m})=>{
      const list=parseMentions({mention:m.mention,mentions});
      return {...m,mention:list[0]??null,mentions:list};
    });
    const moments=all(`SELECT m.seq,m.at,m.sender,d.body text,d.art FROM town_moments m JOIN town_drafts d USING(content) WHERE NOT town_protocol(d.body) ORDER BY m.seq`);
    return {people,sessions,messages,moments};
  }
  function message(b) {
    requireThat(text(b.text,500) && id(b.room));
    const shared=b.room==='public';
    const recipients=list().filter(p=>shared || identity.person(p.id).session===b.room);
    requireThat(shared || recipients.length===1,'NOT_AVAILABLE');
    if (!shared) requireThat(available(recipients[0].id),'CAPABILITY_UNAVAILABLE');
    let mentions=[];
    requireThat(b.mention===undefined || b.mention===null || id(b.mention));
    if (b.mentions!==undefined && b.mentions!==null) {
      requireThat(Array.isArray(b.mentions) && b.mentions.length<=32 && b.mentions.every(x=>id(x)));
      const seenIds=new Set();
      for (const m of b.mentions) if (!seenIds.has(m)) {seenIds.add(m);mentions.push(m);}
      if (b.mention) requireThat(mentions.includes(b.mention));
    } else if (b.mention) {
      mentions=[b.mention];
    }
    requireThat(mentions.length===0 || (shared && mentions.every(m=>recipients.some(p=>p.id===m))));
    const primaryMention=mentions[0]??null;
    const mentionsJson=mentions.length?JSON.stringify(mentions):null;
    const t=now();
    requireThat(one(`SELECT count(*) n FROM town_messages WHERE sender IS NULL AND at>?`,seconds(t)-60).n<30,'LIMIT');
    const prevMaxSeq=one('SELECT coalesce(max(seq),0) s FROM town_messages WHERE room=?',b.room).s;
    const seq=run(`INSERT INTO town_messages(room,at,text,mention,mentions,receipt) VALUES(?,?,?,?,?,?)`,b.room,seconds(t),b.text,primaryMention,mentionsJson,b.requestId).lastInsertRowid;
    // P07: update unread/mention state for all recipients; zero model calls for unmentioned public posts
    // unless a member is actively in a non-sleeping/non-busy 'public' focusWindow.
    for (const p of recipients) {
      ensureThread(p.id,b.room,prevMaxSeq,t);
      const isMentionOrDm=!shared || mentions.includes(p.id);
      run(`UPDATE chat_thread_state SET unreadCount=unreadCount+1,
        hasPendingMention=CASE WHEN ? THEN 1 ELSE hasPendingMention END,
        lastMentionSeq=CASE WHEN ? THEN ? ELSE lastMentionSeq END,
        updatedAt=? WHERE personaId=? AND room=?`,+isMentionOrDm,+isMentionOrDm,seq,t,p.id,b.room);
      const focused=shared && inFocusWindow(p.id,'public',t);
      if (isMentionOrDm || focused) {
        const deadline=isMentionOrDm && isSleeping(p.id) ? sleepDeadline(p.id,t) : t+90000;
        run('INSERT INTO town_inputs VALUES(?,?,?,?,?,?,NULL,NULL,?)',
          seq,p.id,p.version,p.permissionVersion,p.runtimeGeneration,deadline,available(p.id)?'pending':'CAPABILITY_UNAVAILABLE');
      }
    }
  }
  function expireInputs(t) {
    // Sleeping recipients preserve pending DMs and @mentions across sleep.
    run(`UPDATE town_inputs SET deadline=max(deadline,?+90000)
      WHERE status='pending' AND deadline<=?+30000 AND ${residentSQL(db,'town_inputs.persona')}
        AND EXISTS(SELECT 1 FROM mat_activities a WHERE a.personaId=town_inputs.persona AND a.status='active' AND a.action='sleep')
        AND EXISTS(SELECT 1 FROM town_messages m WHERE m.seq=town_inputs.seq AND (m.room!='public' OR ${mentionMatchSql('m','town_inputs.persona')}))`,t,t);
    const inputs=(job,condition,params)=>cleanup(job,t,`SELECT CAST(rowid AS TEXT) source,rowid priority
      FROM town_inputs WHERE status='pending' AND ${condition}`,params,
      key=>run('UPDATE town_inputs SET status=? WHERE rowid=?',job,key));
    inputs('EXPIRED',`deadline<=? AND NOT (
      EXISTS(SELECT 1 FROM mat_activities a WHERE a.personaId=town_inputs.persona AND a.status='active' AND a.action='sleep')
      AND EXISTS(SELECT 1 FROM town_messages m WHERE m.seq=town_inputs.seq AND (m.room!='public' OR ${mentionMatchSql('m','town_inputs.persona')}))
    )`,[t]);
    inputs('STALE_VERSION',`deadline>? AND NOT EXISTS(SELECT 1 FROM town_people t JOIN people p ON t.id=p.personaId
      WHERE t.id=town_inputs.persona AND p.enabled=1 AND t.version=town_inputs.generation
      AND p.permissionVersion=town_inputs.permissionVersion AND p.runtimeGeneration=town_inputs.runtimeGeneration)`,[t]);
  }
  // Only a committed native send can cause another actor's public reminder.
  // A missing or mismatched receipt must never fall back to a fresh user root.
  function mentionParent(r) {
    if (r.room!=='public' || !parseMentions(r).includes(r.persona)) return;
    const row=one(`SELECT t.turnId,t.rootEventId,d.result,g.task,g.root FROM town_tools d
      JOIN turns t USING(turnId) JOIN native_calls n USING(turnId,callId)
      JOIN gate_attempt g ON g.id=n.attemptId
      WHERE d.receipt=? AND n.receiptId=d.receipt AND n.state='returned' AND t.personaId=?
        AND g.state='settled' AND g.eligible=1`,r.receipt,r.sender);
    if (!row || row.task!==digest([row.turnId]) || row.root!==digest([row.rootEventId])) return;
    let sent;
    try {sent=JSON.parse(row.result);} catch {return;}
    if (sent?.status==='sent' && sent.room===r.room && sent.seq===r.seq &&
        (Array.isArray(sent.mentions)?sent.mentions.includes(r.persona):sent.mention===r.persona)) return row.turnId;
  }
  // Pre-M6 role mentions could consume sibling slots without parent links.
  // Once that happened, neither the remaining fan-out nor the deadline can
  // be proved. Fence this root only, without repairing history or reading mail.
  function rootIntact(root) {
    return !one(`SELECT 1 FROM turns t JOIN town_inputs i USING(turnId) JOIN town_messages m USING(seq)
      WHERE t.rootEventId=? AND t.parentTaskRef IS NULL AND m.room='public' AND m.sender IS NOT NULL LIMIT 1`,root);
  }
  function signalOffer(r,t) {
    const finish=status=>{
      run("UPDATE town_inputs SET status=? WHERE seq=? AND persona=? AND status='pending'",status,r.seq,r.persona);
    };
    let parentTaskRef=null,root;
    if (r.sender!==null) {
      parentTaskRef=mentionParent(r);
      if (!parentTaskRef) return finish('FORBIDDEN');
    } else {
      root=digest(['town-message',one('SELECT database_id FROM ema_store').database_id,r.seq]);
      if (!rootIntact(root) || one('SELECT count(*) n FROM turns WHERE rootEventId=?',root).n>=Math.min(callLimits.rootTasks,5)) return finish('ROOT_LIMIT');
    }
    // Ordinary offers and cooldown recovery share the same atomic I02 check.
    // A limited offer is terminal, but does not acknowledge reading the post.
    const wake=core.signal({personaId:r.persona,sourceId:digest([r.seq,r.persona]),contentRef:`letter:${r.seq}`,
      route:route(r.room,r.permissionVersion),deadline:r.deadline,parentTaskRef});
    if (!wake) return finish('FORBIDDEN');
    const ack=core.consume(wake);
    if (!core.confirm(ack)) throw Error('UNCONFIRMED_WAKE');
    if (ack.outcome!=='queued') return finish(ack.outcome);
    const {turnId}=ack;
    if (!parentTaskRef) turns.bindSource(turnId,root,r.deadline+510000);
    if (r.room==='public') {
      for (const [key,wait] of [[r.persona,15000],['*',5000]]) run('INSERT OR REPLACE INTO town_rate VALUES(?,?)',key,t+wait);
      if (r.sender) run('INSERT OR REPLACE INTO town_rate VALUES(?,?)',`pair:${r.sender}:${r.persona}`,t+60000);
    }
    run("UPDATE town_inputs SET turnId=?,status='queued' WHERE seq=? AND persona=?",turnId,r.seq,r.persona);
    return turnId;
  }
  function offer(t) {
    const r=one(`SELECT i.*,m.room,m.sender,m.mention,m.mentions,m.receipt FROM town_inputs i JOIN town_messages m USING(seq)
      JOIN town_people p ON p.id=i.persona AND p.version=i.generation
      JOIN people u ON u.personaId=i.persona AND u.enabled=1 AND u.permissionVersion=i.permissionVersion AND u.runtimeGeneration=i.runtimeGeneration
      LEFT JOIN town_rate a ON a.persona=i.persona
      WHERE i.status='pending' AND i.deadline>? AND ${residentSQL(db,'i.persona')}
        AND (m.room!='public' OR (
          (${mentionMatchSql('m','i.persona')} OR EXISTS(SELECT 1 FROM chat_thread_state cs WHERE cs.personaId=i.persona AND cs.room='public' AND cs.focusUntilMs>?))
          AND coalesce(a.nextAt,0)<=?
          AND NOT EXISTS(SELECT 1 FROM town_rate WHERE persona='*' AND nextAt>?)
          AND (m.sender IS NULL OR NOT EXISTS(SELECT 1 FROM town_rate WHERE persona=('pair:'||m.sender||':'||i.persona) AND nextAt>?))
        ))
        AND NOT EXISTS(SELECT 1 FROM turns WHERE personaId=i.persona AND state='running')
        AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE personaId=i.persona AND status='active' AND action='sleep')
      ORDER BY m.room='public',(${mentionMatchSql('m','i.persona')}) DESC,i.seq,i.persona LIMIT 1`,t,t,t,t,t);
    if (!r) return;
    return signalOffer(r,t);
  }
  function wakePendingMentions(t) {
    const row=one(`SELECT cs.personaId persona,cs.room,m.seq,m.sender,m.receipt,m.mention,m.mentions,p.version generation,
        u.permissionVersion,u.runtimeGeneration
      FROM chat_thread_state cs
      JOIN town_messages m ON m.seq=cs.lastMentionSeq AND m.room=cs.room
      JOIN town_people p ON p.id=cs.personaId
      JOIN people u ON u.personaId=cs.personaId AND u.enabled=1
      LEFT JOIN town_rate a ON a.persona=cs.personaId
      WHERE cs.hasPendingMention=1 AND cs.lastMentionSeq>cs.lastReadSeq AND ${residentSQL(db,'cs.personaId')}
        AND (cs.room='public' OR cs.room=p.session)
        AND NOT EXISTS(SELECT 1 FROM town_inputs i WHERE i.seq=m.seq AND i.persona=cs.personaId)
        AND NOT EXISTS(SELECT 1 FROM turns WHERE personaId=cs.personaId AND state='running')
        AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE personaId=cs.personaId AND status='active' AND action='sleep')
        AND (cs.room!='public' OR (
          coalesce(a.nextAt,0)<=?
          AND NOT EXISTS(SELECT 1 FROM town_rate WHERE persona='*' AND nextAt>?)
          AND (m.sender IS NULL OR NOT EXISTS(SELECT 1 FROM town_rate WHERE persona=('pair:'||m.sender||':'||cs.personaId) AND nextAt>?))
        ))
      ORDER BY cs.room='public',m.seq,cs.personaId LIMIT 1`,t,t,t);
    if (!row || !available(row.persona)) return;
    const deadline=t+90000;
    run('INSERT INTO town_inputs VALUES(?,?,?,?,?,?,NULL,NULL,?)',
      row.seq,row.persona,row.generation,row.permissionVersion,row.runtimeGeneration,deadline,'pending');
    return signalOffer({...row,deadline},t);
  }
  function seen(c) {
    const r=source(c.turnId);
    if (!r || r.seenAt!==null) return;
    requireThat(sourceOk(c,r),'FORBIDDEN');
    const t=now();
    run('UPDATE town_inputs SET seenAt=? WHERE turnId=?',t,c.turnId);
    const focused=inFocusWindow(c.personaId,r.room,t);
    if (!isChatV4(c.personaId) || focused) {
      run('INSERT OR IGNORE INTO town_readings VALUES(?,?,?)',c.turnId,r.seq,t);
      core.received(c,r.text,chatSpeaker(r.sender,identity.must(c.personaId)));
      if (focused) {
        const mentionsList=parseMentions(r);
        onChatCommitted?.({kind:'seen',room:r.room,seq:r.seq,sender:r.sender??null,text:r.text,mention:mentionsList[0]??null,mentions:mentionsList,personaId:c.personaId,turnId:c.turnId,at:t});
      }
    }
  }
  function commitOutgoing(room,sender,textBody,mentionInput,receipt,replyTo,t) {
    const mentionsList=Array.isArray(mentionInput)?mentionInput:(mentionInput?[mentionInput]:[]);
    const primaryMention=mentionsList[0]??null;
    const mentionsJson=mentionsList.length?JSON.stringify(mentionsList):null;
    const prevMaxSeq=one('SELECT coalesce(max(seq),0) s FROM town_messages WHERE room=?',room).s;
    const seq=run(`INSERT INTO town_messages(room,at,sender,text,mention,mentions,receipt,replyTo) VALUES(?,?,?,?,?,?,?,?)`,
      room,seconds(t),sender,textBody,primaryMention,mentionsJson,receipt,replyTo??null).lastInsertRowid;
    ensureThread(sender,room,prevMaxSeq,t);
    run(`UPDATE chat_thread_state SET lastReadSeq=max(lastReadSeq,?),unreadCount=0,
      hasPendingMention=CASE WHEN lastMentionSeq<=? THEN 0 ELSE hasPendingMention END,updatedAt=?
      WHERE personaId=? AND room=?`,seq,seq,t,sender,room);
    if (room==='public') {
      for (const other of list()) if (other.id!==sender) {
        ensureThread(other.id,'public',prevMaxSeq,t);
        const isMentioned=mentionsList.includes(other.id);
        run(`UPDATE chat_thread_state SET unreadCount=unreadCount+1,
          hasPendingMention=CASE WHEN ? THEN 1 ELSE hasPendingMention END,
          lastMentionSeq=CASE WHEN ? THEN ? ELSE lastMentionSeq END,
          updatedAt=? WHERE personaId=? AND room='public'`,+isMentioned,+isMentioned,seq,t,other.id);
      }
    }
    return seq;
  }
  function finish(c,result) {
    const r=source(c.turnId);
    if (!r) return;
    requireThat(sourceOk(c,r),'FORBIDDEN');
    const blocked=containsToolProtocol(result.reply);
    const t=now();
    const v4=isChatV4(c.personaId);
    const sends=v4 ? all(`SELECT json_extract(d.result,'$.room') room FROM town_tools d JOIN native_calls n USING(turnId,callId)
      WHERE d.turnId=? AND d.receipt=n.receiptId AND n.state='returned' AND json_extract(d.result,'$.status')='sent'`,c.turnId) : [];
    const declinedViaTool=v4 && !!one(`SELECT 1 FROM town_tools d JOIN native_calls n USING(turnId,callId)
      WHERE d.turnId=? AND d.receipt=n.receiptId AND n.state='returned' AND json_extract(d.result,'$.status')='silent'`,c.turnId);
    // Only the input room authorizes a direct reply. Reading a different
    // thread neither grants nor cancels that room's existing focus.
    const focus=v4 ? one('SELECT focusUntilMs,focusTurnId FROM chat_thread_state WHERE personaId=? AND room=?',c.personaId,r.room) : null;
    const focused=!!focus && focus.focusUntilMs>t && !isHardBusy(c.personaId);
    const priorFocus=focused && focus.focusTurnId!==c.turnId;
    const finalRead=focused && (result.finalOnly===true || one('SELECT count(*) n FROM native_calls WHERE turnId=?',c.turnId).n>=callLimits.toolCalls) &&
      !!one(`SELECT 1 FROM town_tools WHERE turnId=? AND json_extract(result,'$.status')='history' AND json_extract(result,'$.room')=?`,c.turnId,r.room);
    const allowImplicit=!v4 || (!sends.length && !declinedViaTool && (priorFocus || finalRead));
    // A successful send elsewhere is neither a reply nor a failure here.
    let finalStatus=result.endReason??result.outcome;
    if (blocked) finalStatus='TOOL_PROTOCOL_TEXT';
    else if (v4 && !allowImplicit && ['completed','silent'].includes(finalStatus)) {
      finalStatus=sends.some(s=>s.room===r.room)?'completed':'silent';
    }
    requireThat(run('UPDATE town_inputs SET status=? WHERE turnId=?',finalStatus,c.turnId).changes===1,'NEEDS_ATTENTION');
    if (allowImplicit && !blocked && result.outcome==='completed' && text(result.reply,8192) && r.seenAt!==null) {
      const seq=commitOutgoing(r.room,c.personaId,result.reply,null,c.turnId,r.seq,t);
      if (v4) touchFocus(c.personaId,r.room,c.turnId,t);
      onChatCommitted?.({kind:'send',room:r.room,seq,sender:c.personaId,text:result.reply,mention:null,mentions:[],turnId:c.turnId,at:t});
    }
  }
  function messageView(entry,room,reader) {
    const {seq,sender,text,at}=entry;
    const mentionsList=parseMentions(entry);
    return {...(seq!==undefined && {seq}),source:room==='public'?'publicRoom':'privateLetter',speaker:chatSpeaker(sender,reader),at,
      assertion:sender===reader.id?'ownWords':'reportedOnly',text:text.slice(0,1000),
      ...(mentionsList.length && {to:mentionsList.map(display).join('、'),mentions:mentionsList})};
  }
  function resolve(c) {
    const m=source(c.turnId),p=identity.must(c.personaId);
    requireThat(sourceOk(c,m),'FORBIDDEN');
    const focused=!isChatV4(p.id) || inFocusWindow(p.id,m.room,now());
    const prior=focused?all(`SELECT seq,at,text,sender,mention,mentions FROM town_messages m WHERE room=? AND seq<?
      AND (m.sender IS NULL OR NOT town_protocol(m.text))
      AND seq>(SELECT joinedAfterSeq FROM chat_thread_state WHERE personaId=? AND room=m.room)
      ORDER BY seq DESC LIMIT 8`,m.room,m.seq,p.id)
      .reverse().map(entry=>messageView(entry,m.room,p)):[];
    const mMentions=parseMentions(m);
    const text=focused?m.text:(m.room==='public'?'你在公开聊天室收到了新的@提醒，请根据当前感知与忙碌程度决定是否使用 readRoom 查看。':'你的聊天软件收到了新的私聊提醒，请根据当前状态决定是否使用 readChat 查看。');
    return {text,prior,background:false,thinking:p.thinking,scope:m.room==='public'?'public':'private',
      identity:{displayName:p.name,letterAt:m.at,...(m.room==='public'?{to:mMentions.length?mMentions.map(display).join('、'):null,mentioned:mMentions.includes(p.id),mentions:mMentions}:{address:p.address})}};
  }
  function inboxSnapshot(c) {
    if (!permitted(c)) return [];
    const p=identity.person(c.personaId);
    if (!p) return [];
    const t=now(),busy=isHardBusy(c.personaId);
    const rows=all(`SELECT room,lastReadSeq,unreadCount,hasPendingMention,lastMentionSeq,focusUntilMs,focusTurnId,joinedAfterSeq
      FROM chat_thread_state WHERE personaId=? AND joinedAfterSeq IS NOT NULL AND (room='public' OR room=?)
      ORDER BY room!='public',updatedAt DESC`,c.personaId,p.session);
    return rows.map(row=>{
      const title=row.room==='public'?'公开聊天室':'私聊会话';
      const inFocus=row.focusUntilMs>t && !busy;
      let mentionPreview;
      if (row.hasPendingMention && row.lastMentionSeq>0) {
        const mm=one('SELECT sender FROM town_messages WHERE seq=? AND (sender IS NULL OR NOT town_protocol(text))',row.lastMentionSeq);
        if (mm) mentionPreview=chatSpeaker(mm.sender,p)+(row.room==='public'?'在公开聊天室@了你':'发来一条私聊消息');
      }
      const recentMessages=inFocus?all(`SELECT seq,at,text,sender,mention,mentions FROM town_messages
        WHERE room=? AND seq>? AND (sender IS NULL OR NOT town_protocol(text)) ORDER BY seq DESC LIMIT 8`,row.room,row.joinedAfterSeq)
        .reverse().map(entry=>messageView(entry,row.room,p)):undefined;
      return {
        room:row.room,
        title,
        unreadCount:row.unreadCount,
        hasPendingMention:Boolean(row.hasPendingMention),
        ...(mentionPreview && {mentionPreview}),
        inFocusWindow:inFocus,
        ...(inFocus && {recentMessages}),
      };
    });
  }
  function permitted(c) {
    return active() && isResident(db,c.personaId) && !!identity.person(c.personaId) && !!one('SELECT 1 FROM people WHERE personaId=? AND enabled=1 AND permissionVersion=? AND runtimeGeneration=?',c.personaId,c.permissionVersion,c.runtimeGeneration);
  }
  function destinations(c) {
    // I09b uses the actor's current grants, never the route that triggered I05.
    if (c.subjectKind!=='persona' || c.subjectId!==c.personaId || c.worldInstanceId!==worldInstanceId) return [];
    const p=identity.person(c.personaId),targets=[];
    if (p.sharing) targets.push({purpose:'moments',label:'本世界当前朋友圈成员'});
    if (channels.view(p.id).some(v=>v.channel==='qq' && v.connected && v.sharing)) targets.push({purpose:'qq',label:'已授权的 QQ 受众'});
    return targets;
  }
  function privateLetter(c) {
    if (!c.sessionId || c.subjectKind!=='persona' || c.subjectId!==c.personaId) return false;
    const r=source(c.turnId);
    return sourceOk(c,r) && r.room!=='public' && r.room===identity.person(c.personaId).session;
  }
  function definitions(c) {
    if (!permitted(c)) return [];
    const publishing=destinations(c).length?[tools.compose,tools.share]:[];
    // An independent publishing grant does not open any local conversation or record.
    if (c.contentRef?.startsWith('life-change:')) return publishing;
    if (channels.owns(c.turnId)) return [tools.declineReply,...publishing];
    const browse=!c.sessionId && c.contentRef!=='plan-due' && channels.view(c.personaId).some(v=>v.channel==='bilibili' && v.connected && v.browse!==false);
    if (isChatV4(c.personaId)) {
      return [
        chatTools.readRoom,
        chatTools.readChat,
        chatTools.sendChat,
        tools.notebook,
        tools.readMoments,
        ...(browse?[tools.browseFeed]:[]),
        ...(c.sessionId?[tools.declineReply]:[]),
        ...publishing,
      ];
    }
    return [tools.readRoom,tools.readMoments,...(browse?[tools.browseFeed]:[]),...(c.sessionId?[tools.declineReply]:[]),
      ...(privateLetter(c)?[tools.notebook]:!c.sessionId && c.contentRef==='initiative'?[idleNotebook]:[]),...publishing];
  }
  function readThread(c,targetRoom,args) {
    const v4=isChatV4(c.personaId);
    const limit=args.limit??(v4?12:6);
    const offset=args.beforeSeq===undefined && Number.isSafeInteger(args.page)?args.page*limit:0;
    const rows=args.beforeSeq!==undefined
      ? all(`SELECT seq,at,text,sender,mention,mentions FROM town_messages WHERE room=? AND (sender IS NULL OR NOT town_protocol(text)) AND seq<? ORDER BY seq DESC LIMIT ?`,targetRoom,args.beforeSeq,limit)
      : all(`SELECT seq,at,text,sender,mention,mentions FROM town_messages WHERE room=? AND (sender IS NULL OR NOT town_protocol(text)) ORDER BY seq DESC LIMIT ? OFFSET ?`,targetRoom,limit,offset);
    const readAt=now();
    const ingestedSeqs=new Set();
    for (const {seq} of rows) {
      if (one(`SELECT 1 FROM town_inputs i JOIN town_readings tr ON tr.turnId=i.turnId AND tr.seq=i.seq
        WHERE i.persona=? AND i.seq=? AND i.seenAt IS NOT NULL`,c.personaId,seq)) {
        ingestedSeqs.add(seq);
      }
    }
    for (const {seq} of rows) run('INSERT OR IGNORE INTO town_readings VALUES(?,?,?)',c.turnId,seq,readAt);
    const ordered=rows.slice().reverse();
    const maxSeq=ordered.length?ordered.at(-1).seq:0;
    ensureThread(c.personaId,targetRoom,0,readAt);
    const cur=one('SELECT lastReadSeq,hasPendingMention,lastMentionSeq,joinedAfterSeq FROM chat_thread_state WHERE personaId=? AND room=?',c.personaId,targetRoom);
    const nextReadSeq=Math.max(cur.lastReadSeq,maxSeq);
    const unread=one(`SELECT count(*) n FROM town_messages WHERE room=? AND seq>? AND (sender IS NULL OR NOT town_protocol(text)) AND coalesce(sender,'')!=?`,targetRoom,Math.max(cur.joinedAfterSeq,nextReadSeq),c.personaId).n;
    const keepMention=cur.hasPendingMention && cur.lastMentionSeq>nextReadSeq?1:0;
    const focusUntilMs=isHardBusy(c.personaId)?0:readAt+focusWindowMs;
    // Refresh an unbroken window without replacing the turn that opened it.
    // A first read or a read after expiry cannot create a prior focus.
    run(`UPDATE chat_thread_state SET lastReadSeq=?,unreadCount=?,hasPendingMention=?,focusUntilMs=?,
      focusTurnId=CASE WHEN ?=0 THEN NULL WHEN focusUntilMs>? THEN coalesce(focusTurnId,?) ELSE ? END,
      updatedAt=? WHERE personaId=? AND room=?`,
      nextReadSeq,unread,keepMention,focusUntilMs,focusUntilMs,readAt,c.turnId,c.turnId,readAt,c.personaId,targetRoom);
    const reader=identity.must(c.personaId);
    const entries=ordered.map(entry=>messageView(entry,targetRoom,reader));
    onChatCommitted?.({kind:'read',room:targetRoom,personaId:c.personaId,turnId:c.turnId,
      entries:ordered.map((entry,i)=>({...entry,speaker:entries[i].speaker,mentions:parseMentions(entry),...(ingestedSeqs.has(entry.seq) && {ingestedBySeen:true})})),at:readAt});
    return {status:'history',room:targetRoom,readAt:seconds(readAt),entries};
  }
  function execute(c,{name,args,callId},external) {
    const receiptId=randomUUID();
    const done=visible=>{
      run('INSERT INTO town_tools VALUES(?,?,?,?)',c.turnId,callId,receiptId,JSON.stringify(visible));
      return {receiptId,visible};
    };
    if (!definitions(c).some(t=>t.name===name)) return done(unavailable());
    if (name==='notebook') {
      // A thrown SDK tool error may invite another model round. Roll back the
      // note and its receipt together and let core.complete stop this turn on
      // the missing receipt. Only core reconciles the pending native call.
      if (!db.isTransaction) return null;
      db.exec('SAVEPOINT town_notebook');
      try {
        const result=done(resolveArchive().execute(c,{name,args,callId},receiptId));
        db.exec('RELEASE town_notebook');
        return result;
      } catch {
        db.exec('ROLLBACK TO town_notebook; RELEASE town_notebook');
        return null;
      }
    }
    if (name==='browseFeed') return done(external??unavailable());
    if (name==='declineReply') return done({status:'silent'});
    if (name==='readRoom') {
      if (!isChatV4(c.personaId) && !Number.isSafeInteger(args.page)) return done(unavailable());
      return done(readThread(c,'public',args));
    }
    if (name==='readChat') {
      const p=identity.person(c.personaId);
      const targetRoom=args.room??p?.session;
      if (!p || !targetRoom || targetRoom!==p.session) return done(unavailable());
      return done(readThread(c,targetRoom,args));
    }
    if (name==='sendChat') {
      if (!permitted(c) || containsToolProtocol(args.text)) return done(unavailable());
      const p=identity.person(c.personaId);
      const shared=args.room==='public';
      if (!p || (!shared && args.room!==p.session)) return done(unavailable());
      const actors=list();
      const resolveTarget=raw=>{
        const matches=actors.filter(x=>x.id===raw || identity.person(x.id)?.name===raw);
        return matches.length===1 && matches[0].id!==c.personaId?matches[0].id:null;
      };
      const mentionList=[];
      if (args.mentions!==undefined) {
        if (!shared || !Array.isArray(args.mentions) || args.mentions.length<1 || args.mentions.length>8) return done(unavailable());
        for (const raw of args.mentions) {
          const tid=resolveTarget(raw);
          if (!tid) return done(unavailable());
          if (!mentionList.includes(tid)) mentionList.push(tid);
        }
        if (args.mention!==undefined) {
          const singleTid=resolveTarget(args.mention);
          if (!singleTid || !mentionList.includes(singleTid)) return done(unavailable());
        }
      } else if (args.mention!==undefined) {
        if (!shared) return done(unavailable());
        const tid=resolveTarget(args.mention);
        if (!tid) return done(unavailable());
        mentionList.push(tid);
      }
      if (args.replyToSeq!==undefined) {
        if (!one('SELECT 1 FROM town_messages WHERE seq=? AND room=?',args.replyToSeq,args.room)) return done(unavailable());
        if (one('SELECT 1 FROM town_messages WHERE replyTo=? AND sender=?',args.replyToSeq,c.personaId)) return done(unavailable());
      }
      const t=now();
      const seq=commitOutgoing(args.room,c.personaId,args.text,mentionList,receiptId,args.replyToSeq,t);
      touchFocus(c.personaId,args.room,c.turnId,t);
      if (shared && mentionList.length) {
        for (const mid of mentionList) {
          const other=actors.find(x=>x.id===mid);
          if (!other) continue;
          const cooldownOk=(one('SELECT nextAt FROM town_rate WHERE persona=?',other.id)?.nextAt??0)<=t &&
            (one("SELECT nextAt FROM town_rate WHERE persona='*'")?.nextAt??0)<=t &&
            (one('SELECT nextAt FROM town_rate WHERE persona=?',`pair:${c.personaId}:${other.id}`)?.nextAt??0)<=t;
          const sleeping=isSleeping(other.id);
          if (cooldownOk || sleeping) {
            const deadline=sleeping?sleepDeadline(other.id,t):t+90000;
            run('INSERT INTO town_inputs VALUES(?,?,?,?,?,?,NULL,NULL,?)',
              seq,other.id,other.version,other.permissionVersion,other.runtimeGeneration,deadline,available(other.id)?'pending':'CAPABILITY_UNAVAILABLE');
          }
        }
      }
      onChatCommitted?.({kind:'send',room:args.room,seq,sender:c.personaId,text:args.text,mention:mentionList[0]??null,mentions:mentionList,turnId:c.turnId,at:t});
      return done({status:'sent',room:args.room,seq,at:seconds(t),...(mentionList.length && {mention:mentionList[0],mentions:mentionList})});
    }
    if (name==='readMoments') {
      const entries=all(`SELECT m.at,m.sender,d.body text FROM town_moments m JOIN town_drafts d USING(content)
        WHERE NOT town_protocol(d.body) AND EXISTS(SELECT 1 FROM json_each(m.audience) a WHERE json_extract(a.value,'$.id')=? AND json_extract(a.value,'$.permissionVersion')=? AND json_extract(a.value,'$.runtimeGeneration')=?)
        ORDER BY m.seq DESC LIMIT 6 OFFSET ?`,c.personaId,c.permissionVersion,c.runtimeGeneration,args.page*6);
      return done({status:'feed',entries:entries.map(({sender,...r})=>({...r,speaker:display(sender)}))});
    }
    const p=identity.person(c.personaId);
    if (name==='compose') {
      if (containsToolProtocol(args.text) || one('SELECT 1 FROM town_drafts WHERE turnId=?',c.turnId)) return done(unavailable());
      const targets=destinations(c).map(d=>({...d,audienceRef:randomUUID(),members:d.purpose==='moments'?list():channels.shareTarget(p.id)}));
      const contentRef=randomUUID();
      run('INSERT INTO town_drafts VALUES(?,?,?,?,?,?,?)',contentRef,c.turnId,p.id,p.version,args.text,args.illustration??null,JSON.stringify(targets));
      return done({status:'draft',contentRef,targets:targets.map(({members,...target})=>target)});
    }
    const d=one('SELECT * FROM town_drafts WHERE content=? AND author=? AND turnId=? AND version=? AND NOT town_protocol(body)',args.contentRef,p.id,c.turnId,p.version);
    const target=d && JSON.parse(d.targets).find(t=>t.audienceRef===args.audienceRef && t.purpose===args.purpose);
    if (!target || !destinations(c).some(t=>t.purpose===target.purpose)) return done(unavailable());
    if (target.purpose==='qq') {
      try {
        const r=channels.share(c,{channel:'qq',callId,targetRef:target.audienceRef,contentRef:d.content,purpose:'qq'});
        return done({status:r.status});
      } catch {return done(unavailable());}
    }
    const current=list();
    const recipients=target.members.filter(r=>current.some(n=>n.id===r.id && n.permissionVersion===r.permissionVersion && n.runtimeGeneration===r.runtimeGeneration));
    run('INSERT INTO town_moments(at,sender,content,receipt,audience) VALUES(?,?,?,?,?)',seconds(now()),p.id,d.content,receiptId,JSON.stringify(recipients));
    return done({status:'confirmed',purpose:'moments'});
  }
  const reads=new Map();
  async function browse(c,{callId},guard) {
    const targetRef=digest(['bilibili-home',c.turnId,callId]);
    reads.set(targetRef,{c,guard});
    try {
      const item=await channels.browse(c,{channel:'bilibili',callId,targetRef});
      return {status:'metadata',...item};
    } catch {return unavailable();}
    finally {reads.delete(targetRef);}
  }
  function grant(e) {
    if (!permitted(e)) return false;
    if (e.operation==='browse') {
      const read=reads.get(e.targetRef);
      return !!read && read.c.turnId===e.turnId && read.c.personaId===e.personaId && read.guard() &&
        e.targetRef===digest(['bilibili-home',e.turnId,e.callId]) &&
        !!one(`SELECT 1 FROM native_calls WHERE turnId=? AND callId=? AND digest=? AND state='pending' AND attemptId=?`,
          e.turnId,e.callId,digest(['browseFeed',{}]),read.c.attemptId);
    }
    const call=one(`SELECT n.state,n.digest,d.author,d.targets,d.version FROM native_calls n JOIN town_drafts d USING(turnId)
      WHERE n.turnId=? AND n.callId=? AND d.content=? AND NOT town_protocol(d.body)`,e.turnId,e.callId,e.contentRef);
    return !!call && call.author===e.personaId && call.version===identity.person(e.personaId)?.version &&
      call.state===(e.phase==='call'?'pending':'returned') && e.operation==='share' && e.purpose==='qq' &&
      call.digest===digest(['share',{contentRef:e.contentRef,audienceRef:e.targetRef,purpose:e.purpose}]) &&
      JSON.parse(call.targets).some(t=>t.audienceRef===e.targetRef && t.purpose==='qq' && t.members && t.members===e.policyRef);
  }
  function lookup(c,k) {
    if (!permitted(c)) return null;
    const r=one(`SELECT r.result FROM town_tools r JOIN turns t USING(turnId) JOIN native_calls n USING(turnId,callId)
      WHERE r.turnId=? AND r.callId=? AND t.personaId=? AND t.leaseId=? AND t.state='running'
        AND n.state='returned' AND n.receiptId=r.receipt`,c.turnId,k,c.personaId,c.leaseId);
    if (!r) return null;
    const value=JSON.parse(r.result);
    // A child may inherit a session without owning the original letter. Only
    // replay its own I09b receipts here, never chat history or notebook data.
    if (c.sessionId && !channels.owns(c.turnId) && source(c.turnId)?.room!=='public' && !privateLetter(c)) {
      if (c.contentRef!=='plan-due' && !c.contentRef?.startsWith('life-change:')) return null;
      if (!['draft','confirmed','ACCEPTED'].includes(value.status)) return null;
    }
    return value;
  }
  function editExchange({userSeq,replySeq,userText,replyText}) {
    requireThat(db.isTransaction && active(),'FORBIDDEN');
    requireThat(Number.isSafeInteger(userSeq) && userSeq>=1 && Number.isSafeInteger(replySeq) && replySeq>=1,'INVALID_ARGUMENT');
    requireThat(text(userText,500) && !containsToolProtocol(userText),'INVALID_ARGUMENT');
    requireThat(text(replyText,1024) && !containsToolProtocol(replyText),'INVALID_ARGUMENT');
    const row=one(`SELECT x.seq userSeq,m.seq replySeq,m.room,m.sender
      FROM town_messages m JOIN town_messages x ON x.seq=m.replyTo AND x.room=m.room AND x.sender IS NULL
      WHERE x.seq=? AND m.seq=? AND m.sender IS NOT NULL`,userSeq,replySeq);
    requireThat(row,'NOT_AVAILABLE');
    const cleanUserText=userText.trim(),cleanReplyText=replyText.trim();
    requireThat(run('UPDATE town_messages SET text=? WHERE seq=? AND room=? AND sender IS NULL',cleanUserText,row.userSeq,row.room).changes===1,'NOT_AVAILABLE');
    requireThat(run('UPDATE town_messages SET text=? WHERE seq=? AND room=? AND sender=?',cleanReplyText,row.replySeq,row.room,row.sender).changes===1,'NOT_AVAILABLE');
    return {userSeq:row.userSeq,replySeq:row.replySeq,room:row.room,sender:row.sender,userText:cleanUserText,replyText:cleanReplyText};
  }
  function editMoment({content,body}) {
    requireThat(db.isTransaction && active(),'FORBIDDEN');
    requireThat(text(content,256),'INVALID_ARGUMENT');
    requireThat(text(body,1000) && !containsToolProtocol(body),'INVALID_ARGUMENT');
    const cleanBody=body.trim();
    requireThat(run('UPDATE town_drafts SET body=? WHERE content=?',cleanBody,content).changes===1,'NOT_AVAILABLE');
    return {content,body:cleanBody};
  }
  return {expireInputs,message,history,feed,personalExport,source,sourceOk,rootIntact,offer,wakePendingMentions,resolve,finish,seen,grant,
    initMember,depart,returnMember,inboxSnapshot,clearFocus,inFocusWindow,isChatV4,threadStates,editExchange,editMoment,growth:(...a)=>resolveArchive().growth(...a),
    port:{freezeAction,privateLetter,definitions,execute,valid,lookup,browse,
      supports:name=>toolHandler(name,'persona')==='conversation' && (Object.hasOwn(tools,name) || Object.hasOwn(chatTools,name))}};
}
