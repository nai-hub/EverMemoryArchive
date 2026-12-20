import {randomUUID} from 'node:crypto';
import {sessionKey,digest,id,containsToolProtocol} from './runtime.mjs';
import {requireThat,exact,text} from './town-identity.mjs';
import {tools,idleNotebook} from './conversation-tools.mjs';
import {townGrowth,validNote} from './town-growth.mjs';
import {publicFloorObjects} from './object-rules.mjs';
import {toolHandler} from './tool-catalog.mjs';
import {penguinCallLimits} from './gate.mjs';

const seconds=t=>Math.floor(t/1000);
const valid=(name,a)=>{
  if (name==='notebook') return validNote(a);
  if (name==='readRoom'||name==='readMoments') return exact(a,['page']) && Number.isSafeInteger(a.page) && a.page>=0 && a.page<=99999;
  if (name==='declineReply'||name==='browseFeed') return exact(a,[]);
  if (name==='compose') return (exact(a,['text']) || exact(a,['text','illustration']) && ['sea','garden'].includes(a.illustration)) && text(a.text,256) && !containsToolProtocol(a.text);
  return name==='share' && exact(a,['audienceRef','contentRef','purpose']) && id(a.contentRef) && id(a.audienceRef) && ['moments','qq'].includes(a.purpose);
};
const unavailable=()=>({status:'rejected',reasonCode:'NOT_AVAILABLE'});
const route=(room,bindingVersion)=>({channelPluginId:'ema-town',accountRef:'local',ownerId:'owner',scope:room==='public'?'public':'private',
  senderRef:'owner',externalConversationRef:room,audienceRef:room==='public'?'members':'owner',bindingVersion});

export function roomMemoryKey(room,version) {
  if (!room) throw Error('INVALID_ROOM');
  return digest([sessionKey(route(room,version)),version]);
}

export function townRoom({db,now,clock,worldInstanceId,core,turns,geography,cleanup,identity,channels,active,available,changed,callLimits=penguinCallLimits}) {
  const one=(q,...a)=>db.prepare(q).get(...a),all=(q,...a)=>db.prepare(q).all(...a),run=(q,...a)=>db.prepare(q).run(...a);
  // Hide legacy role output before pagination and before building model context.
  // No migration: user messages and the original stored evidence stay untouched.
  db.function('town_protocol',{deterministic:true,directOnly:true},value=>Number(containsToolProtocol(value)));
  db.exec(`CREATE TABLE IF NOT EXISTS town_messages(seq INTEGER PRIMARY KEY, room TEXT NOT NULL,at INTEGER NOT NULL,
      sender TEXT REFERENCES town_people, text TEXT NOT NULL,mention TEXT REFERENCES town_people,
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
    CREATE TABLE IF NOT EXISTS town_rate(persona TEXT PRIMARY KEY,nextAt INTEGER NOT NULL) STRICT;`);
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
  const archive=townGrowth({db,now,active,changed});
  const list=()=>all(`SELECT t.id,t.version,p.permissionVersion,p.runtimeGeneration FROM town_people t JOIN people p ON p.personaId=t.id WHERE p.enabled=1 ORDER BY t.rowid`);
  const source=turn=>one(`SELECT i.*,m.room,m.text,m.mention,m.at FROM town_inputs i JOIN town_messages m USING(seq) WHERE turnId=?`,turn);
  const sourceOk=(c,r)=>!!r && r.persona===c.personaId && r.permissionVersion===c.permissionVersion && r.runtimeGeneration===c.runtimeGeneration && r.permissionVersion===c.bindingVersion && r.generation===identity.person(c.personaId)?.version &&
    sessionKey(route(r.room,r.permissionVersion))===c.sessionId && c.contentRef===`letter:${r.seq}`;
  // I11 can describe only public, observable changes made during this private
  // exchange. An actor's self-only I08 payload never becomes a message.
  const actions=new Set(['open','close','move','read','sleep','rest','focus','startJoint']);
  const publicActor=persona=>one(`SELECT a.place FROM world_actors a
    JOIN town_public_places p ON p.id=a.place AND p.lit=1
    JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
    WHERE a.id=?`,persona)?.place;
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
    LEFT JOIN mat_effects b ON b.eventId=f.eventId AND b.receiptId=f.receiptId AND b.activityId=f.streamId AND b.revision=f.streamSeq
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
  function feedback(messages,room) {
    const shared=room==='public',bySeq=new Map();
    for (const m of messages) if (m.sender===null) {
      bySeq.set(m.seq,m);
      if (shared) m.attention={offered:0,read:0,replied:0,failed:0,pending:false};
      else m.feedback={read:false,reply:'unknown',actions:[]};
    }
    if (!bySeq.size) return;
    const rows=all(`SELECT i.seq,i.turnId,
      CASE WHEN i.status='pending' AND i.deadline<=max(?,(SELECT host_ms FROM ema_store)) THEN 'EXPIRED'
        ELSE coalesce(t.state,i.status) END state,
      i.seenAt IS NOT NULL AND r.seq IS NOT NULL seen,a.seq IS NOT NULL AND NOT town_protocol(a.text) answered,
      i.status='TOOL_PROTOCOL_TEXT' OR town_protocol(a.text) blocked,
      EXISTS(SELECT 1 FROM town_tools d JOIN native_calls n USING(turnId,callId)
        WHERE d.turnId=i.turnId AND d.receipt=n.receiptId AND n.state='returned' AND n.digest=?
          AND json_extract(d.result,'$.status')='silent') declined
      FROM town_inputs i LEFT JOIN turns t USING(turnId) LEFT JOIN town_readings r USING(turnId,seq)
      LEFT JOIN town_messages a ON a.replyTo=i.seq AND a.sender=i.persona AND a.receipt=i.turnId AND a.room=?
      WHERE i.seq IN (SELECT value FROM json_each(?))`,clock(),digest(['declineReply',{}]),room,JSON.stringify([...bySeq.keys()]));
    for (const {seq,turnId,state,seen,answered,blocked,declined} of rows) {
      const m=bySeq.get(seq);
      const reply=blocked?'failed':answered?'delivered':state==='silent'?(declined?'declined':'silent'):
        ({pending:'waiting',queued:'waiting',running:'processing',EXPIRED:'expired',CAPABILITY_UNAVAILABLE:'unavailable',
          BUDGET_DENIED:'limited',ROOT_LIMIT:'limited',STALE_VERSION:'unavailable',failed:'failed',completed:'failed'})[state]??'unknown';
      if (!shared) {
        if (blocked) m.status='failed';
        Object.assign(m.feedback,{read:!!seen,reply});continue;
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
      const items=all(`SELECT * FROM (SELECT row_number() OVER (ORDER BY seq) seq,at,room,sender,text,mention,'CONFIRMED' status
        FROM town_messages WHERE room='public' AND (sender IS NULL OR NOT town_protocol(text))) WHERE ?=0 OR seq<? ORDER BY seq DESC LIMIT 81`,before,before);
      return {messages:items.slice(0,80).reverse(),more:items.length>80};
    }
    const messages=all(`SELECT m.seq,m.at,m.room,m.sender,m.text,m.mention,
      CASE WHEN m.sender IS NOT NULL OR m.room='public' THEN 'CONFIRMED' ELSE coalesce(t.state,i.status) END status
      FROM town_messages m LEFT JOIN town_inputs i ON m.room!='public' AND i.seq=m.seq
      LEFT JOIN turns t ON t.turnId=i.turnId WHERE room=? AND (m.sender IS NULL OR NOT town_protocol(m.text)) AND (?=0 OR m.seq<?) ORDER BY m.seq DESC LIMIT 81`,room,before,before);
    const page=messages.slice(0,80).reverse();
    feedback(page,room);
    return {messages:page,more:messages.length>80};
  }
  const display=persona=>persona?identity.person(persona)?.name:'来信人';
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
    const messages=all(`SELECT m.seq,m.at,m.room,m.sender,m.text,m.mention FROM town_messages m
      WHERE (m.sender IS NULL OR NOT town_protocol(m.text)) AND (m.room='public' OR EXISTS(SELECT 1 FROM town_sessions s JOIN people p ON p.personaId=s.persona
        WHERE s.id=m.room AND p.enabled=1)) ORDER BY m.seq`);
    const moments=all(`SELECT m.seq,m.at,m.sender,d.body text,d.art FROM town_moments m JOIN town_drafts d USING(content) WHERE NOT town_protocol(d.body) ORDER BY m.seq`);
    return {people,sessions,messages,moments};
  }
  function message(b) {
    requireThat(text(b.text,500) && id(b.room));
    const shared=b.room==='public';
    const recipients=list().filter(p=>shared || identity.person(p.id).session===b.room);
    requireThat(shared || recipients.length===1,'NOT_AVAILABLE');
    if (!shared) requireThat(available(recipients[0].id),'CAPABILITY_UNAVAILABLE');
    requireThat(b.mention===null || shared && recipients.some(p=>p.id===b.mention));
    const t=now();
    requireThat(one(`SELECT count(*) n FROM town_messages WHERE sender IS NULL AND at>?`,seconds(t)-60).n<30,'LIMIT');
    const seq=run(`INSERT INTO town_messages(room,at,text,mention,receipt) VALUES(?,?,?,?,?)`,b.room,seconds(t),b.text,b.mention,b.requestId).lastInsertRowid;
    if (shared) run(`UPDATE town_inputs SET status='COALESCED' WHERE rowid IN
      (SELECT i.rowid FROM town_inputs i JOIN town_messages m USING(seq) WHERE m.room='public' AND i.status='pending' ORDER BY i.rowid LIMIT 32)`);
    // A post stores one message and the eligible audience, not a model call per member.
    for (const p of recipients) {
      run('INSERT INTO town_inputs VALUES(?,?,?,?,?,?,NULL,NULL,?)',seq,p.id,p.version,p.permissionVersion,p.runtimeGeneration,t+90000,available(p.id)?'pending':'CAPABILITY_UNAVAILABLE');
    }
  }
  function expireInputs(t) {
    const inputs=(job,condition,params)=>cleanup(job,t,`SELECT CAST(rowid AS TEXT) source,rowid priority
      FROM town_inputs WHERE status='pending' AND ${condition}`,params,
      key=>run('UPDATE town_inputs SET status=? WHERE rowid=?',job,key));
    inputs('EXPIRED','deadline<=?',[t]);
    inputs('STALE_VERSION',`deadline>? AND NOT EXISTS(SELECT 1 FROM town_people t JOIN people p ON t.id=p.personaId
      WHERE t.id=town_inputs.persona AND p.enabled=1 AND t.version=town_inputs.generation
      AND p.permissionVersion=town_inputs.permissionVersion AND p.runtimeGeneration=town_inputs.runtimeGeneration)`,[t]);
  }
  function offer(t) {
    // A newer unread broadcast coalesces earlier stimuli; the archive remains intact.
    const r=one(`SELECT i.*,m.room FROM town_inputs i JOIN town_messages m USING(seq)
      JOIN town_people p ON p.id=i.persona AND p.version=i.generation
      JOIN people u ON u.personaId=i.persona AND u.enabled=1 AND u.permissionVersion=i.permissionVersion AND u.runtimeGeneration=i.runtimeGeneration
      LEFT JOIN town_rate a ON a.persona=i.persona
      WHERE i.status='pending' AND i.deadline>? AND (m.room!='public' OR (i.seq=(SELECT max(seq) FROM town_messages WHERE room='public' AND sender IS NULL) AND coalesce(a.nextAt,0)<=? AND
        NOT EXISTS(SELECT 1 FROM town_rate WHERE persona='*' AND nextAt>?)))
      AND NOT EXISTS(SELECT 1 FROM turns WHERE personaId=i.persona AND state='running')
      AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE personaId=i.persona AND status='active' AND action='sleep')
      ORDER BY m.room='public',CASE WHEN m.room='public' THEN coalesce(a.nextAt,0) ELSE i.seq END,i.seq,i.persona LIMIT 1`,t,t,t);
    if (!r) return;
    // Bind every recipient and all causal descendants to one I04 root before
    // any turn can be claimed. The archive sequence is never sent to members.
    const root=digest(['town-message',one('SELECT database_id FROM ema_store').database_id,r.seq]);
    if (one('SELECT count(*) n FROM turns WHERE rootEventId=?',root).n>=callLimits.rootTasks) {
      run("UPDATE town_inputs SET status='ROOT_LIMIT' WHERE seq=? AND status='pending'",r.seq);
      return;
    }
    if (r.room==='public') {
      for (const [key,wait] of [[r.persona,15000],['*',5000]]) run('INSERT OR REPLACE INTO town_rate VALUES(?,?)',key,t+wait);
    }
    const wake=core.signal({personaId:r.persona,sourceId:digest([r.seq,r.persona]),contentRef:`letter:${r.seq}`,
      route:route(r.room,r.permissionVersion),deadline:r.deadline});
    // Do not turn a candidate notification into a memory of having read it.
    const turnId=core.incoming(wake);
    turns.bindSource(turnId,root,r.deadline+510000);
    run("UPDATE town_inputs SET turnId=?,status='queued' WHERE seq=? AND persona=?",turnId,r.seq,r.persona);
    // Fair attention slots are independent of mentions. Every member can
    // still choose to read the archive. No automatic backfill of missed posts.
    if (r.room==='public' && one('SELECT count(*) n FROM town_inputs WHERE seq=? AND turnId IS NOT NULL',r.seq).n>=callLimits.publicOffers) {
      run("UPDATE town_inputs SET status='NOT_OFFERED' WHERE seq=? AND status='pending'",r.seq);
    }
    return turnId;
  }
  function seen(c) {
    const r=source(c.turnId);
    if (!r || r.seenAt!==null) return;
    requireThat(sourceOk(c,r),'FORBIDDEN');
    run('UPDATE town_inputs SET seenAt=? WHERE turnId=?',now(),c.turnId);
    run('INSERT OR IGNORE INTO town_readings VALUES(?,?,?)',c.turnId,r.seq,now());
    core.received(c,r.text);
  }
  function finish(c,result) {
    const r=source(c.turnId);
    if (!r) return;
    requireThat(sourceOk(c,r),'FORBIDDEN');
    const blocked=containsToolProtocol(result.reply);
    requireThat(run('UPDATE town_inputs SET status=? WHERE turnId=?',blocked?'TOOL_PROTOCOL_TEXT':result.endReason??result.outcome,c.turnId).changes===1,'NEEDS_ATTENTION');
    if (!blocked && result.outcome==='completed' && text(result.reply,8192) && r.seenAt!==null) {
      requireThat(run('INSERT INTO town_messages(room,at,sender,text,receipt,replyTo) VALUES(?,?,?,?,?,?)',
        r.room,seconds(now()),c.personaId,result.reply,c.turnId,r.seq).changes===1,'NEEDS_ATTENTION');
    }
  }
  function messageView({sender,text,at,mention},room,reader) {
    return {source:room==='public'?'publicRoom':'privateLetter',speaker:display(sender),at,
      assertion:sender===reader?'ownWords':'reportedOnly',text:text.slice(0,1000),...(mention && {to:display(mention)})};
  }
  function resolve(c) {
    const m=source(c.turnId),p=identity.must(c.personaId);
    requireThat(sourceOk(c,m),'FORBIDDEN');
    // Previously unread public history is available through readRoom only.
    const prior=all(`SELECT seq,at,text,sender,mention FROM town_messages m WHERE room=? AND seq<?
      AND (m.sender IS NULL OR NOT town_protocol(m.text))
      AND (m.room!='public' OR m.sender=? OR EXISTS(SELECT 1 FROM town_readings r JOIN turns t USING(turnId)
        JOIN stimuli s USING(wakeId) WHERE r.seq=m.seq AND t.personaId=? AND s.permissionVersion=? AND s.runtimeGeneration=?))
      ORDER BY seq DESC LIMIT 8`,m.room,m.seq,p.id,p.id,c.permissionVersion,c.runtimeGeneration)
      .reverse().map(entry=>messageView(entry,m.room,p.id));
    return {text:m.text,prior,background:false,thinking:p.thinking,scope:m.room==='public'?'public':'private',
      identity:{displayName:p.name,letterAt:m.at,...(m.room==='public'?{to:m.mention?display(m.mention):null,mentioned:m.mention===p.id}:{address:p.address})}};
  }
  function permitted(c) {
    return active() && !!identity.person(c.personaId) && !!one('SELECT 1 FROM people WHERE personaId=? AND enabled=1 AND permissionVersion=? AND runtimeGeneration=?',c.personaId,c.permissionVersion,c.runtimeGeneration);
  }
  function destinations(c) {
    if (c.sessionId && source(c.turnId)?.room!=='public' || c.contentRef==='plan-due') return [];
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
    if (!permitted(c) || c.contentRef?.startsWith('life-change:')) return [];
    if (channels.owns(c.turnId)) return [tools.declineReply];
    const browse=!c.sessionId && c.contentRef!=='plan-due' && channels.view(c.personaId).some(v=>v.channel==='bilibili' && v.connected && v.browse!==false);
    return [tools.readRoom,tools.readMoments,...(browse?[tools.browseFeed]:[]),...(c.sessionId?[tools.declineReply]:[]),
      ...(privateLetter(c)?[tools.notebook]:!c.sessionId && c.contentRef==='initiative'?[idleNotebook]:[]),...(destinations(c).length?[tools.compose,tools.share]:[])];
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
        const result=done(archive.execute(c,{name,args,callId},receiptId));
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
      const entries=all(`SELECT seq,at,text,sender,mention FROM town_messages WHERE room='public' AND (sender IS NULL OR NOT town_protocol(text)) ORDER BY seq DESC LIMIT 6 OFFSET ?`,args.page*6);
      const readAt=now();
      for (const {seq} of entries) run('INSERT OR IGNORE INTO town_readings VALUES(?,?,?)',c.turnId,seq,readAt);
      return done({status:'history',readAt:seconds(readAt),entries:entries.reverse().map(entry=>messageView(entry,'public',c.personaId))});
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
    if (!active()) return false;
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
    if (c.sessionId && !channels.owns(c.turnId) && source(c.turnId)?.room!=='public' && !privateLetter(c)) return null;
    const r=one(`SELECT r.result FROM town_tools r JOIN turns t USING(turnId) JOIN native_calls n USING(turnId,callId)
      WHERE r.turnId=? AND r.callId=? AND t.personaId=? AND t.leaseId=? AND t.state='running'
        AND n.state='returned' AND n.receiptId=r.receipt`,c.turnId,k,c.personaId,c.leaseId);
    return r?JSON.parse(r.result):null;
  }
  return {expireInputs,message,history,feed,personalExport,source,sourceOk,offer,resolve,finish,seen,grant,growth:archive.growth,
    port:{freezeAction,privateLetter,definitions,execute,valid,lookup,browse,supports:name=>toolHandler(name,'persona')==='conversation' && Object.hasOwn(tools,name)}};
}
