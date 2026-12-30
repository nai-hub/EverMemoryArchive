import {portableTurn} from './soul-provenance.mjs';
import {isResident} from './residents.mjs';
import {randomUUID} from 'node:crypto';
import {digest,sessionKey,containsToolProtocol,id as validId} from './runtime.mjs';
const publicMemoryKey=bindingVersion=>digest([sessionKey({channelPluginId:'ema-town',accountRef:'local',ownerId:'owner',scope:'public',
  senderRef:'owner',externalConversationRef:'public',audienceRef:'members',bindingVersion}),bindingVersion]);
import {exact,requireThat,text} from './town-identity.mjs';

import {kinds,progress,idleKinds} from './conversation-tools.mjs';
export {notebook,idleNotebook} from './conversation-tools.mjs';

export function validNote(a) {
  if (a?.operation==='review') return Number.isSafeInteger(a.page) && a.page>=0 && a.page<=99999 &&
    (exact(a,['operation','page']) || exact(a,['operation','page','kind']) && kinds.includes(a.kind));
  if (a?.operation==='withdraw') return exact(a,['operation','noteRef']) && validId(a.noteRef);
  if (!['create','update'].includes(a?.operation) || !kinds.includes(a.kind) || !['self','owner'].includes(a.audience) ||
      !text(a.title,64) || !text(a.text,1024) || containsToolProtocol(a.title) || containsToolProtocol(a.text)) return false;
  const keys=['operation','kind','audience','title','text'];
  if (a.operation==='update') {
    if (!validId(a.noteRef)) return false;
    keys.push('noteRef');
  }
  if (a.kind==='plans') {
    if (typeof a.progress!=='string' || !Object.hasOwn(progress,a.progress)) return false;
    keys.push('progress');
    if (Object.hasOwn(a,'dueAt')) {
      if (!Number.isSafeInteger(a.dueAt) || a.dueAt<1 || a.dueAt>253402300799) return false;
      keys.push('dueAt');
    }
  }
  return exact(a,keys);
}

const unavailable=()=>({status:'rejected',reasonCode:'NOT_AVAILABLE'});
const pageSize=20;
const reviewSize=4;
export function townGrowth({db,now,active,worldInstanceId,soulAccess,changed,onNoteSaved,cognition:defaultCognition,roomOps:defaultRoomOps,identityOps:defaultIdentityOps,editExchange:defaultEditExchange,editMoment:defaultEditMoment,renameIdentity:defaultRenameIdentity}) {
  const personal=soulAccess?.personal;
  // Notes are authored by the notebook. The registry issues the current
  // revision; a reference from a superseded or another person's note fails.
  function records(c,options={}) {
    const {kind,query='',publicOnly=false}=options;
    return personal.list({...c,public:publicOnly},'note',{purpose:'notebook',limit:512,query})
      .filter(r=>!kind || r.body.kind===kind);
  }
  function noteView(r) {
    const {noteRef,kind,audience,title,text,progress,dueAt,at}=r.body;
    return {noteRef,kind,audience,title,text,progress,dueAt:r.pastWorld?null:dueAt,at};
  }
  function personalNotes(c,opts={}) {
    return records(c,opts).slice(0,opts.limit??16).map(noteView).filter(r=>!containsToolProtocol(r.title) && !containsToolProtocol(r.text));
  }
  function notebookCommand(c,callId,a,receipt,ms) {
    if (a.operation==='review') {
      const rows=personalNotes(c,{kind:a.kind,limit:512});
      const start=a.page*reviewSize;
      return {status:'notes',entries:rows.slice(start,start+reviewSize),more:rows.length>start+reviewSize};
    }
    const old=a.operation==='create'?null:records(c).find(r=>r.body.noteRef===a.noteRef);
    const withdraw=a.operation==='withdraw';
    if (a.operation!=='create' && (!old || (withdraw?old.body.audience!=='owner':old.body.kind!==a.kind))) return unavailable();
    if (old && !old.owner && a.audience==='owner') return unavailable();
    const noteRef=randomUUID(),at=Math.floor(ms/1000);
    const body=withdraw?{...old.body,noteRef,audience:'self'}:{noteRef,at,kind:a.kind,audience:a.audience,
      title:a.title,text:a.text,progress:a.progress??null,dueAt:a.dueAt??null};
    // This tool writes an authored note, not a copy of the reading list.
    // The note's own session and prior revision still fence its grants.
    const independent=withdraw?old.independent:!c.sessionId && !c.bindingVersion;
    personal.put({...c,callId},{category:'note',sourceId:old?.sourceId??randomUUID(),memoryId:old?.memoryId,
      expectedRevision:old?.revision??0,body,independent,owner:body.audience==='owner',ownerProof:receipt,
      session:withdraw?old.session:c.sessionId??'',proof:digest([receipt,c.turnId,callId,body]),administrative:withdraw});
    if (old?.owner || body.audience==='owner') changed();
    if (!withdraw) onNoteSaved?.(c,body);
    return {status:withdraw?'withdrawn':'saved',noteRef,at,kind:body.kind,audience:body.audience};
  }
  const one=(q,...a)=>db.prepare(q).get(...a),all=(q,...a)=>db.prepare(q).all(...a),run=(q,...a)=>db.prepare(q).run(...a);
  db.exec(`CREATE TABLE IF NOT EXISTS town_notes(
    noteId TEXT PRIMARY KEY, noteRef TEXT UNIQUE NOT NULL, persona TEXT NOT NULL REFERENCES town_people,
    permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL, kind TEXT NOT NULL,
    audience TEXT NOT NULL CHECK(audience IN ('self','owner')), title TEXT NOT NULL, text TEXT NOT NULL,
    progress TEXT, dueAt INTEGER, at INTEGER NOT NULL,
    receipt TEXT UNIQUE NOT NULL REFERENCES town_tools(receipt) DEFERRABLE INITIALLY DEFERRED) STRICT;
    CREATE INDEX IF NOT EXISTS town_notes_author ON town_notes(persona,permissionVersion,runtimeGeneration,at DESC);
    CREATE INDEX IF NOT EXISTS town_notes_shared ON town_notes(persona,kind,at DESC) WHERE audience='owner';
    CREATE INDEX IF NOT EXISTS town_sessions_author ON town_sessions(persona,at DESC);
    CREATE INDEX IF NOT EXISTS town_messages_author ON town_messages(sender,at DESC);
    CREATE INDEX IF NOT EXISTS town_moments_author ON town_moments(sender,at DESC);`);

  // Stable origin + monotonically increasing personal revision; neither town's
  // clock is a version. Original receipts stay put. A new native edit is
  // certified by its own local receipt, never by a synthetic imported call.
  if (soulAccess) {
    db.exec(`CREATE TABLE IF NOT EXISTS town_soul_notes(
      soulId TEXT NOT NULL,origin TEXT NOT NULL,sourceId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,
      persona TEXT NOT NULL,localPermission INTEGER NOT NULL,noteRef TEXT UNIQUE NOT NULL,body TEXT NOT NULL,
      PRIMARY KEY(soulId,origin,sourceId)) STRICT;
      CREATE TABLE IF NOT EXISTS town_note_revisions(
        soulId TEXT NOT NULL,origin TEXT NOT NULL,sourceId TEXT NOT NULL,revision INTEGER NOT NULL,
        receipt TEXT UNIQUE NOT NULL REFERENCES town_tools(receipt) DEFERRABLE INITIALLY DEFERRED,
        proof TEXT NOT NULL, PRIMARY KEY(soulId,origin,sourceId,revision)) STRICT`);
    const cols=new Set(all('PRAGMA table_info(town_soul_notes)').map(r=>r.name));
    for (const [key,type] of Object.entries({revision:'INTEGER NOT NULL DEFAULT 1',basis:'TEXT',localGeneration:'INTEGER',localDue:'INTEGER'})) {
      if (!cols.has(key)) db.exec(`ALTER TABLE town_soul_notes ADD COLUMN ${key} ${type}`);
    }
  }
  const original=`SELECT n.noteId,n.kind,n.audience,n.title,n.text,n.progress,n.at,n.dueAt,r.turnId FROM town_notes n
    JOIN town_tools r ON r.receipt=n.receipt JOIN native_calls k USING(turnId,callId)
    JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
    WHERE n.persona=? AND t.personaId=n.persona AND n.permissionVersion=? AND s.personaId=n.persona
      AND s.permissionVersion=n.permissionVersion AND s.runtimeGeneration=n.runtimeGeneration
      AND k.state='returned' AND k.receiptId=n.receipt AND json_extract(r.result,'$.noteRef')=n.noteRef
      AND json_extract(r.result,'$.kind')=n.kind AND json_extract(r.result,'$.audience')=n.audience
      AND (json_extract(r.result,'$.status')='saved' OR (n.audience='self' AND json_extract(r.result,'$.status')='withdrawn'))`;
  const author=id=>one('SELECT permissionVersion pv,runtimeGeneration rg FROM people WHERE personaId=? AND enabled=1',id);
  function localNote({noteId,turnId,dueAt,...body},permissionVersion) {
    return {origin:worldInstanceId,sourceId:noteId,permissionVersion,revision:1,body,
      basis:{root:digest({noteId,...body}),audience:body.audience}};
  }
  // Source callbacks verify evidence locally. They must never recurse through
  // soulAuthority, require the writer still to reside here, or return text.
  function verify(id,pv,{origin,sourceId,revision,proof,purpose},local) {
    if (purpose!=='notebook' || author(id)?.pv!==pv) return false;
    if (revision===1) {
      const row=one(`${original} AND n.noteId=?`,id,pv,sourceId);
      return !!row && origin===worldInstanceId && localNote(row,pv).basis.root===proof &&
        (portableTurn(db,row.turnId) || local);
    }
    const row=one(`SELECT r.turnId FROM town_note_revisions e JOIN town_tools r USING(receipt)
      JOIN native_calls k USING(turnId,callId) JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
      WHERE e.soulId=? AND e.origin=? AND e.sourceId=? AND e.revision=? AND e.proof=?
        AND k.state='returned' AND k.receiptId=e.receipt AND t.personaId=? AND s.personaId=t.personaId
        AND s.permissionVersion=? AND json_extract(r.result,'$.status')='saved'`,
      soulAccess.soulFor(id),origin,sourceId,revision,proof,id,pv);
    return !!row && (portableTurn(db,row.turnId) || local);
  }
  const permitsSoul=(id,pv,r)=>verify(id,pv,r,false);
  function permitted(id,soulId,r,exporting=false) {
    const {origin,sourceId,permissionVersion,body,basis}=r;
    if (!body || !basis || (body.audience!=='self' && body.audience!==basis.audience)) return false;
    const check=(world,pv,revision,proof)=>{
      const req={category:'note',purpose:'notebook',origin,sourceId,revision,proof};
      return world===worldInstanceId ? verify(id,pv,req,!exporting) :
        soulAccess.soulAuthority({...req,worldInstanceId:world,soulId,permissionVersion:pv})===true;
    };
    // A withdrawal only narrows the certified audience. No text from the
    // withdrawing turn is needed or forwarded, even in a private conversation.
    const proof=digest({noteId:sourceId,...body,audience:basis.audience});
    if (!check(origin,permissionVersion,1,basis.root)) return false;
    return basis.writer ? check(basis.writer,basis.pv,basis.revision,proof) : proof===basis.root;
  }
  function projections(id,pv,rg,soulId,ref=null) {
    return all(`SELECT origin,sourceId,permissionVersion,revision,noteRef,body,basis,localDue FROM town_soul_notes
      WHERE soulId=? AND persona=? AND localPermission=? AND localGeneration=? AND (? IS NULL OR noteRef=?)
      ORDER BY rowid DESC`,soulId,id,pv,rg,ref,ref)
      .map(r=>({...r,body:JSON.parse(r.body),basis:JSON.parse(r.basis)}));
  }
  // Recheck on both sides of the handoff. A replacement whose proof was
  // lost in transit must still suppress any older shared projection.
  function portableCopy(id,soulId,r) {
    const {origin,sourceId,permissionVersion,revision}=r;
    const key={origin,sourceId,permissionVersion,revision};
    if (!r.basis?.homeOnly && permitted(id,soulId,r,true)) return {...key,body:r.body,basis:r.basis};
    return {...key,body:null,basis:null};
  }
  function soulSnapshot({personaId:id,soulId}) {
    const p=author(id);
    if (!p || soulAccess.soulFor(id)!==soulId) return [];
    const out=[];
    for (const row of all(`${original} AND n.runtimeGeneration=?`,id,p.pv,p.rg)) {
      if (portableTurn(db,row.turnId)) out.push(localNote(row,p.pv));
    }
    for (const r of projections(id,p.pv,p.rg,soulId)) {
      if (!r.basis?.homeOnly) out.push(portableCopy(id,soulId,r));
    }
    return out;
  }
  function stageSoul({personaId:id,soulId},notes) {
    const p=author(id);
    if (!p) return;
    requireThat(db.isTransaction && soulAccess.soulFor(id)===soulId,'CONFLICT');
    const save=(r,due=null)=>run(`INSERT INTO town_soul_notes
      (soulId,origin,sourceId,permissionVersion,persona,localPermission,noteRef,body,revision,basis,localGeneration,localDue)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(soulId,origin,sourceId) DO UPDATE SET
        noteRef=excluded.noteRef,body=excluded.body,revision=excluded.revision,basis=excluded.basis,
        localGeneration=excluded.localGeneration,localDue=excluded.localDue
      WHERE persona=excluded.persona AND localPermission=excluded.localPermission
        AND (revision<excluded.revision OR (localGeneration IS NULL AND basis IS NULL))`,
      soulId,r.origin,r.sourceId,r.permissionVersion,id,p.pv,randomUUID(),JSON.stringify(r.body),r.revision,
      JSON.stringify(r.basis),p.rg,due);
    for (const r of notes) {
      requireThat(Number.isSafeInteger(r.revision) && r.revision>0,'CONFLICT');
      save(portableCopy(id,soulId,r));
    }
    // A non-portable original has never left this store. Reauthorize it
    // against its own receipt and current permission, not an old turn lease.
    for (const row of all(`${original} AND n.runtimeGeneration<?`,id,p.pv,p.rg)) {
      if (portableTurn(db,row.turnId)) continue;
      const r=localNote(row,p.pv);
      r.basis.homeOnly=true;
      save(r,row.dueAt);
    }
    for (const r of all(`SELECT sourceId,origin FROM town_soul_notes WHERE soulId=? AND persona=? AND localPermission=?
        AND localGeneration<>?`,soulId,id,p.pv,p.rg)) {
      run(`UPDATE town_soul_notes SET localGeneration=?,noteRef=? WHERE soulId=? AND origin=? AND sourceId=?`,
        p.rg,randomUUID(),soulId,r.origin,r.sourceId);
    }
  }
  function carried(id,pv,kind) {
    const soulId=soulAccess?.soulFor(id);
    if (!soulId || !isResident(db,id)) return [];
    const p=author(id);
    if (p?.pv!==pv) return [];
    return projections(id,pv,p.rg,soulId).filter(r=>(!kind || r.body?.kind===kind) && permitted(id,soulId,r))
      .map(r=>({...r.body,noteRef:r.noteRef,dueAt:r.localDue}));
  }
  function revise(c,a,noteRef,at,receipt) {
    const {personaId:id,permissionVersion:pv,runtimeGeneration:rg}=c;
    const soulId=soulAccess?.soulFor(id);
    if (!soulId) return null;
    const [r]=projections(id,pv,rg,soulId,a.noteRef);
    const withdraw=a.operation==='withdraw';
    if (!r || !permitted(id,soulId,r) || (withdraw?r.body.audience!=='owner':r.body.kind!==a.kind)) return null;
    const revision=r.revision+1;
    const body=withdraw?{...r.body,audience:'self'}:
      {kind:a.kind,audience:a.audience,title:a.title,text:a.text,progress:a.progress??null,at};
    const basis=withdraw?r.basis:{root:r.basis.root,writer:worldInstanceId,pv,revision,audience:a.audience,
      ...(r.basis.homeOnly && {homeOnly:true})};
    if (!run(`UPDATE town_soul_notes SET noteRef=?,revision=?,body=?,basis=?,localDue=?
      WHERE soulId=? AND origin=? AND sourceId=? AND noteRef=? AND revision=?`,noteRef,revision,JSON.stringify(body),
      JSON.stringify(basis),withdraw?r.localDue:a.dueAt??null,soulId,r.origin,r.sourceId,a.noteRef,r.revision).changes) return null;
    run('INSERT INTO town_note_revisions VALUES(?,?,?,?,?,?)',soulId,r.origin,r.sourceId,revision,receipt,digest({noteId:r.sourceId,...body}));
    return r.body;
  }

  // core.handle checks the live gate before dispatch. The mutation, town_tools
  // receipt and native_calls completion share that same write transaction.
  function execute(c,{name,callId,args:a},receipt) {
    if (name!=='notebook' || !db.isTransaction || !validNote(a) || !active()) return unavailable();
    const fullNotebook = c.chatV4 === true || c.allowAllNotebook === true;
    const idle=!c.sessionId && c.contentRef==='initiative';
    if (!fullNotebook && idle && (a.operation!=='create' || !idleKinds.includes(a.kind))) return unavailable();
    const ms=now();
    const gateOk = fullNotebook
      ? one(`SELECT 1 FROM native_calls n
          JOIN turns t USING(turnId) JOIN people p USING(personaId) JOIN stimuli s ON s.wakeId=t.wakeId
          WHERE n.turnId=? AND n.callId=? AND n.digest=? AND n.state='pending' AND n.attemptId=?
            AND t.personaId=? AND t.state='running' AND t.leaseId=? AND t.expiresAt>?
            AND p.enabled=1 AND p.permissionVersion=? AND p.runtimeGeneration=?`,
          c.turnId,callId,digest([name,a]),c.attemptId,c.personaId,c.leaseId,ms,c.permissionVersion,c.runtimeGeneration)
      : one(`SELECT 1 FROM native_calls n
          JOIN turns t USING(turnId) JOIN people p USING(personaId) JOIN stimuli s ON s.wakeId=t.wakeId LEFT JOIN town_inputs i ON i.turnId=t.turnId
          WHERE n.turnId=? AND n.callId=? AND n.digest=? AND n.state='pending' AND n.attemptId=?
            AND t.personaId=? AND t.state='running' AND t.leaseId=? AND t.expiresAt>?
            AND p.enabled=1 AND p.permissionVersion=? AND p.runtimeGeneration=?
            AND ((?=1 AND s.contentRef='initiative' AND s.confirmed=1 AND i.turnId IS NULL)
              OR (?=0 AND i.seenAt IS NOT NULL))`,
          c.turnId,callId,digest([name,a]),c.attemptId,c.personaId,c.leaseId,ms,c.permissionVersion,c.runtimeGeneration,+idle,+idle);
    if (!gateOk || !isResident(db,c.personaId)) return unavailable();
    if (personal) return notebookCommand(c,callId,a,receipt,ms);
    const scope=[c.personaId,c.permissionVersion,c.runtimeGeneration];
    const own='persona=? AND permissionVersion=? AND runtimeGeneration=?';
    if (a.operation==='review') {
      const rows=all(`SELECT noteRef,at,kind,audience,title,text,progress,dueAt FROM town_notes WHERE ${own}
        AND (? IS NULL OR kind=?) ORDER BY at DESC,rowid DESC LIMIT ? OFFSET ?`,
        ...scope,a.kind??null,a.kind??null,reviewSize+1,reviewSize*a.page);
      const offset=reviewSize*a.page;
      const extra=carried(c.personaId,c.permissionVersion,a.kind);
      if (extra.length && rows.length<=reviewSize) {
        const count=one(`SELECT count(*) n FROM town_notes WHERE ${own} AND (? IS NULL OR kind=?)`,...scope,a.kind??null,a.kind??null).n;
        rows.push(...extra.slice(Math.max(0,offset-count)));
      }
      return {status:'notes',entries:rows.slice(0,reviewSize).filter(r=>!containsToolProtocol(r.title) && !containsToolProtocol(r.text)),more:rows.length>reviewSize};
    }
    const noteRef=randomUUID(),at=Math.floor(ms/1000);
    let old=a.operation==='create'?null:one(`SELECT noteId,kind,audience FROM town_notes WHERE ${own} AND noteRef=?`,...scope,a.noteRef);
    const withdraw=a.operation==='withdraw';
    if (!old && a.operation!=='create') {
      old=revise(c,a,noteRef,at,receipt);
      if (!old) return unavailable();
    } else if (!old) {
      run('INSERT INTO town_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',randomUUID(),noteRef,...scope,a.kind,a.audience,
        a.title,a.text,a.progress??null,a.dueAt??null,at,receipt);
    } else if (withdraw?old.audience!=='owner':old.kind!==a.kind) return unavailable();
    else if (withdraw) {
      run(`UPDATE town_notes SET audience='self',noteRef=?,at=?,receipt=? WHERE noteId=?`,noteRef,at,receipt,old.noteId);
    } else {
      run(`UPDATE town_notes SET noteRef=?,audience=?,title=?,text=?,progress=?,dueAt=?,at=?,receipt=? WHERE noteId=?`,
        noteRef,a.audience,a.title,a.text,a.progress??null,a.dueAt??null,at,receipt,old.noteId);
    }
    // Invalidate an open owner view on changes to its projection only.
    if (old?.audience==='owner' || a.audience==='owner') changed();
    const savedKind = old?.kind ?? a.kind;
    if (!withdraw) {
      onNoteSaved?.(c, { noteRef, kind: savedKind, audience: a.audience, title: a.title, text: a.text, at });
    }
    return {status:withdraw?'withdrawn':'saved',noteRef,at,kind:savedKind,audience:withdraw?'self':a.audience};
  }

  // I11. Only the visible streams are paginated. No cursor or revision exposes
  // the number of private notes. A reply must point back to the actual input,
  // accepted turn and room. An addressed, unread or silent letter is no exchange.
  const hasTable=name=>!!one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",name);
  const notes=`SELECT n.at,4 rank,n.rowid ord,n.title,n.text,'本人主动分享 · 个人记录' source,
      n.progress,n.dueAt,NULL room,NULL seq,NULL tags,
      'note' rawKind,n.noteId rawId,n.kind noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    FROM town_notes n
    JOIN town_tools r ON r.receipt=n.receipt JOIN native_calls k USING(turnId,callId)
    JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
    WHERE n.persona=$id AND n.kind=$tab AND n.audience='owner' AND n.permissionVersion=$pv AND n.runtimeGeneration=$rg
      AND t.personaId=$id AND s.permissionVersion=$pv AND s.runtimeGeneration=$rg
      AND k.receiptId=n.receipt AND k.state='returned' AND json_extract(r.result,'$.status')='saved'
      AND json_extract(r.result,'$.audience')='owner' AND json_extract(r.result,'$.noteRef')=n.noteRef
      AND json_extract(r.result,'$.kind')=n.kind`;
  const exchanges=`SELECT m.at,3 rank,m.seq ord,
      CASE WHEN m.room='public' THEN '公开聊天室回复' ELSE '私聊回复' END title,
      '主人来信' || char(10) || x.text || char(10) || '本人回复' || char(10) || m.text text,
      '消息 #' || x.seq || ' → #' || m.seq || ' · 对话原文' source,NULL progress,NULL dueAt,
      CASE WHEN m.room!='public' THEN m.room END room,m.seq,NULL tags,
      'exchange' rawKind,CAST(x.seq AS TEXT) || ':' || CAST(m.seq AS TEXT) rawId,NULL noteKind,
      NULL cogKind,NULL cogSubject,NULL cogValue,x.text userText,m.text replyText
    FROM town_messages m JOIN town_messages x ON x.seq=m.replyTo AND x.room=m.room AND x.sender IS NULL
    JOIN town_inputs i ON i.seq=x.seq AND i.persona=m.sender AND i.turnId=m.receipt
    JOIN turns t ON t.turnId=i.turnId AND t.personaId=m.sender
    WHERE m.sender=$id AND i.permissionVersion=$pv AND i.runtimeGeneration=$rg AND i.seenAt IS NOT NULL
      AND i.status='completed' AND t.state='completed' AND (m.room='public' OR EXISTS(
        SELECT 1 FROM town_sessions h WHERE h.id=m.room AND h.persona=$id))`;
  // sendChat may omit replyTo. Only show the confirmed interaction, never
  // infer a quotation, publish the private text or issue an edit handle.
  const nativeExchanges=`SELECT m.at,3 rank,m.seq ord,
      CASE WHEN m.room='public' THEN '公开聊天室交流' ELSE '私聊交流' END title,
      '读过主人的来信，并在同一会话中发了消息。' text,'已读与发送回执 · 只读' source,NULL progress,NULL dueAt,
      CASE WHEN m.room!='public' THEN m.room END room,m.seq,NULL tags,
      NULL rawKind,NULL rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    FROM town_messages m JOIN town_tools u ON u.receipt=m.receipt
    JOIN native_calls k ON k.turnId=u.turnId AND k.callId=u.callId AND k.receiptId=m.receipt AND k.state='returned'
    JOIN town_inputs i ON i.turnId=u.turnId AND i.persona=m.sender
    JOIN town_messages x ON x.seq=i.seq AND x.room=m.room AND x.sender IS NULL
    JOIN town_readings rd ON rd.seq=x.seq AND rd.turnId=i.turnId AND rd.at/1000<=m.at
    JOIN turns t ON t.turnId=i.turnId AND t.personaId=m.sender
    JOIN stimuli s ON s.wakeId=t.wakeId AND s.personaId=m.sender AND s.permissionVersion=i.permissionVersion
      AND s.runtimeGeneration=i.runtimeGeneration
    WHERE m.sender=$id AND i.permissionVersion=$pv AND i.runtimeGeneration=$rg AND i.seenAt IS NOT NULL
      AND i.status='completed' AND t.state='completed' AND (m.room='public' OR EXISTS(
        SELECT 1 FROM town_sessions h WHERE h.id=m.room AND h.persona=$id))
      AND m.seq>x.seq AND (m.replyTo IS NULL OR m.replyTo=x.seq) AND json_extract(u.result,'$.status')='sent'
      AND json_extract(u.result,'$.seq')=m.seq AND json_extract(u.result,'$.room')=m.room AND json_extract(u.result,'$.at')=m.at`;
  const interactions=hasTable('town_readings')?[exchanges,nativeExchanges]:[exchanges];
  const confirmedMoment=`FROM town_moments m JOIN town_drafts d ON m.content=d.content AND d.author=m.sender
    JOIN town_tools r ON r.receipt=m.receipt AND r.turnId=d.turnId
    JOIN native_calls k ON k.receiptId=m.receipt AND k.turnId=d.turnId AND k.callId=r.callId AND k.state='returned'
    JOIN turns t ON t.turnId=d.turnId AND t.personaId=m.sender JOIN stimuli s USING(wakeId)
    WHERE m.sender=$id AND s.permissionVersion=$pv AND s.runtimeGeneration=$rg
      AND json_extract(r.result,'$.status')='confirmed' AND json_extract(r.result,'$.purpose')='moments'`;
  const moments=`SELECT m.at,2 rank,m.seq ord,'发布朋友圈动态' title,d.body text,
      '本人发布 · 朋友圈 #' || m.seq source,NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
      'moment' rawKind,CAST(m.seq AS TEXT) rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    ${confirmedMoment}`;
  const sessions=`SELECT at,1 rank,rowid ord,'建立私聊会话' title,'可回看此会话中的通信记录。' text,
      '小镇会话档案' source,NULL progress,NULL dueAt,id room,NULL seq,NULL tags,
      NULL rawKind,NULL rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    FROM town_sessions WHERE persona=$id`;
  // Establish milestones only within the authorized history. A first visible
  // reply says nothing about the author's personality or the other party.
  const earliest=scope=>`SELECT at,rank,ord,'最早可回查的' || title title,text,source,progress,dueAt,room,seq,NULL tags,
      rawKind,rawId,noteKind,cogKind,cogSubject,cogValue,userText,replyText
    FROM (${interactions.map(sql=>`${sql} AND m.room${scope==='public'?'=':'!='}'public'`).join(' UNION ALL ')} ORDER BY ord LIMIT 1)`;
  const profileCognitions=`SELECT CAST(updatedAt/1000 AS INTEGER) at,2 rank,rowid ord,
      CASE kind
        WHEN 'self_alias' THEN '本人稳定认知 · 自我称呼'
        WHEN 'owner_alias' THEN '本人稳定认知 · 主人称呼'
        WHEN 'preference' THEN '本人稳定认知 · 偏好'
        WHEN 'growth_trait' THEN '本人稳定认知 · 成长特征'
        WHEN 'habit' THEN '本人稳定认知 · 习惯'
        ELSE '本人稳定认知'
      END title,
      CASE WHEN kind!='self_alias' AND subject!='' AND subject!='self' THEN subject || '：' || value ELSE value END text,
      '跨场景稳定认知 · 只读' source,NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
      'cognition' rawKind,cognitionId rawId,NULL noteKind,kind cogKind,subject cogSubject,value cogValue,NULL userText,NULL replyText
    FROM persona_cognitions
    WHERE personaId=$id AND status='active' AND kind IN ('self_alias','owner_alias','preference','growth_trait','habit')`;
  const relationCognitions=`SELECT CAST(updatedAt/1000 AS INTEGER) at,2 rank,rowid ord,
      '本人关系认知' title,
      CASE WHEN subject!='' THEN subject || '：' || value ELSE value END text,
      '跨场景关系认知 · 只读' source,NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
      'cognition' rawKind,cognitionId rawId,NULL noteKind,kind cogKind,subject cogSubject,value cogValue,NULL userText,NULL replyText
    FROM persona_cognitions
    WHERE personaId=$id AND status='active' AND kind IN ('relation_fact','relationship_note')`;
  const sleepSummaries=`SELECT CAST(createdAt/1000 AS INTEGER) at,2 rank,rowid ord,
      '入睡记忆整理摘要' title,summaryText text,
      '入睡阶段摘要 · 只读' source,NULL progress,NULL dueAt,NULL room,NULL seq,semanticTags tags,
      'summary' rawKind,summaryId rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    FROM cognition_summaries
    WHERE personaId=$id AND permissionVersion=$pv AND session IN ('', $pubKey)`;
  const sources={memory:[...interactions,moments],relations:[...interactions,sessions],growth:[moments,earliest('private'),earliest('public')]};

  const makeEditRef=(nonce,personaId,targetKind,rawId)=>digest([nonce,personaId,targetKind,String(rawId)]);

  function groupedCognitionsFor(personaId, editSession) {
    if (!hasTable('persona_cognitions')) return groupCognitions([]);
    const nonce = typeof editSession?.nonce === 'string' && editSession.nonce ? editSession.nonce : null;
    const cols = new Set(all(`PRAGMA table_info('persona_cognitions')`).map(r => r.name));
    const hasSalience = cols.has('salience');
    const rows = hasSalience
      ? all(`SELECT cognitionId, kind, subject, value, salience, visibility, updatedAt
          FROM persona_cognitions
          WHERE personaId = ? AND status = 'active'
          ORDER BY coalesce(salience, 0.8) DESC, updatedAt DESC, rowid DESC`, personaId)
      : all(`SELECT cognitionId, kind, subject, value, confidence, visibility, updatedAt
          FROM persona_cognitions
          WHERE personaId = ? AND status = 'active'
          ORDER BY updatedAt DESC, rowid DESC`, personaId);
    return groupCognitions(rows,nonce,personaId);
  }
  function groupCognitions(rows,nonce,personaId) {
    const grouped = {
      aliases: [],
      preferences: [],
      traits: [],
      boundaries: [],
      relationships: [],
      wishes: [],
      facts: [],
    };
    for (const r of rows) {
      if (typeof r.subject !== 'string' || typeof r.value !== 'string') continue;
      if (containsToolProtocol(r.subject) || containsToolProtocol(r.value)) continue;
      const defaultSalience = ['self_alias', 'owner_alias'].includes(r.kind) ? 0.95 : 0.8;
      const item = {
        kind: r.kind,
        subject: r.subject,
        value: r.value,
        salience: typeof r.salience === 'number' ? r.salience : defaultSalience,
        visibility: r.visibility === 'public' ? 'public' : 'personal',
        updatedAt: r.updatedAt,
      };
      if (nonce) {
        item.editable = true;
        item.editTarget = {
          editRef: makeEditRef(nonce, personaId, 'cognition', r.cognitionId),
          kind: 'cognition',
          cognitionKind: r.kind,
          subject: r.subject,
          value: r.value,
          editableSubject: !['self_alias', 'owner_alias'].includes(r.kind),
        };
      }
      if (r.kind === 'self_alias' || r.kind === 'owner_alias') grouped.aliases.push(item);
      else if (r.kind === 'preference') grouped.preferences.push(item);
      else if (r.kind === 'growth_trait' || r.kind === 'habit' || r.kind === 'trait') grouped.traits.push(item);
      else if (r.kind === 'boundary') grouped.boundaries.push(item);
      else if (r.kind === 'relation_fact' || r.kind === 'relationship_note') grouped.relationships.push(item);
      else if (r.kind === 'wish') grouped.wishes.push(item);
      else if (r.kind === 'fact') grouped.facts.push(item);
    }
    return grouped;
  }

  // I11 reads a single time domain per request. No editing nonce, local
  // references, raw event descriptions or model-facing recall handles.
  function pastPage(tab,rows,next,archive) {
    const page={items:[],more:next!==null,next:next??0};
    if (tab==='profile') page.groupedCognitions=groupCognitions(rows);
    else for (const row of rows) {
      let {at,title,text}=row;
      if (tab==='relations') {
        at=Math.floor(row.updatedAt/1000);title='本人关系认知';
        text=row.subject ? `${row.subject}：${row.value}` : row.value;
      } else if (tab==='growth') {
        at=Math.floor(row.createdAt/1000);title='入睡记忆整理摘要';
        const tags=row.semanticTags;
        text=row.summaryText+(Array.isArray(tags) && tags.length ? `\n标签：${tags.join('、')}` : '');
      }
      if (typeof text!=='string' || containsToolProtocol(text) || containsToolProtocol(title)) continue;
      page.items.push({at,title,text,source:archive?'原世界档案 · 只读':'随身记录 · 只读'});
    }
    return page;
  }
  function pastGrowth({id,tab,before,origin,departure,archive,excluded,independentOnly}) {
    requireThat(db.isTransaction && active(),'FORBIDDEN');
    const person=author(id);
    requireThat(person && isResident(db,id)===!archive,'STALE_VERSION');
    const {pv,rg}=person;
    if (!archive) {
      // Only the confirmed management action is shared with the owner.
      // Personal history (including the traveller's impressions) stays private.
      if (tab==='memory') return pastPage(tab,before?[]:[{at:departure,title:'离开原世界',text:'穿越已完成。'}],null,false);
      const {rows,nextBefore}=defaultCognition.growthProjection({personaId:id,permissionVersion:pv,origin,tab,before,limit:pageSize,independentOnly});
      return pastPage(tab,rows,nextBefore,false);
    }
    // Same source-world audience as the local page. The departure retired
    // exactly one runtime generation. Never reopen a foreign notebook here.
    const params={id,before,limit:pageSize+1};
    let sql;
    if (tab==='memory') {
      Object.assign(params,{pv,rg:rg-1});
      sql=`SELECT at,title,CASE WHEN rank=3 THEN '读过主人的来信，并在同一会话中发了消息。' ELSE text END text
        FROM (${sources.memory.join(' UNION ALL ')}) ORDER BY at DESC,rank DESC,ord DESC`;
    } else if (tab==='growth') {
      Object.assign(params,{pv,pubKey:publicMemoryKey(pv),world:worldInstanceId});
      sql=`SELECT createdAt,summaryText,semanticTags FROM cognition_summaries WHERE worldInstanceId=$world
        AND personaId=$id AND permissionVersion=$pv AND session IN ('', $pubKey) ORDER BY createdAt DESC,rowid DESC`;
    } else {
      // A correction or withdrawal made after leaving wins over the older
      // active row, including across intermediate residences.
      params.excluded=JSON.stringify(excluded);
      sql=`SELECT kind,subject,value,salience,visibility,updatedAt FROM persona_cognitions
        WHERE personaId=$id AND status='active' AND cognitionId NOT IN (SELECT value FROM json_each($excluded))
        ${tab==='relations'?"AND kind IN ('relation_fact','relationship_note')":''}
        ORDER BY coalesce(salience,0.8) DESC,updatedAt DESC,rowid DESC`;
    }
    const rows=all(`${sql} LIMIT $limit OFFSET $before`,params);
    if (tab==='growth') for (const r of rows) r.semanticTags=JSON.parse(r.semanticTags);
    return pastPage(tab,rows.slice(0,pageSize),rows.length>pageSize?before+pageSize:null,true);
  }

  function growth({id,tab,before,editSession}) {
    requireThat(db.isTransaction && active(),'FORBIDDEN');
    requireThat(validId(id) && (tab==='profile' || kinds.includes(tab)) && Number.isSafeInteger(before) && before>=0);
    const nonce = typeof editSession?.nonce === 'string' && editSession.nonce ? editSession.nonce : null;
    const person=one(`SELECT t.name,t.address,t.trainingSource,p.permissionVersion pv,p.runtimeGeneration rg,
      (SELECT min(at) FROM town_sessions WHERE persona=t.id) created
      FROM town_people t JOIN people p ON p.personaId=t.id AND p.enabled=1 WHERE t.id=?`,id);
    requireThat(person && isResident(db,id),'NOT_AVAILABLE');
    const {name,address,trainingSource,pv,rg,created}=person;
    const streams=tab==='profile'?[]:[notes,...(sources[tab]??[])];
    const params={};
    if (tab!=='profile') {
      Object.assign(params,{id,tab,pv,rg});
      const shared=carried(id,pv,tab).filter(n=>n.audience==='owner');
      if (shared.length) {
        params.shared=JSON.stringify(shared);
        streams.push(`SELECT value->>'at' at,4 rank,-1-key ord,value->>'title' title,value->>'text' text,
          '本人主动分享 · 过往记录' source,value->>'progress' progress,NULL dueAt,NULL room,NULL seq,NULL tags,
          NULL rawKind,NULL rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
          FROM json_each($shared)`);
      }
    }
    if (tab==='profile' && hasTable('persona_cognitions')) {
      params.id=id;
      streams.push(profileCognitions);
    }
    if (tab==='relations' && hasTable('persona_cognitions')) {
      streams.push(relationCognitions);
    }
    if (tab==='growth' && hasTable('cognition_summaries')) {
      params.pubKey=publicMemoryKey(pv);
      streams.push(sleepSummaries);
    }
    if ((tab==='profile' || tab==='growth') && created!==null) {
      params.created=created;
      params.identity=tab==='profile'?`当前名字为${name}，称呼小镇主人为${address}。`:'首次建立小镇私聊会话。';
      if (tab==='profile') {
        params.id=id;
        streams.push(`SELECT $created at,0 rank,0 ord,'小镇角色档案' title,$identity text,'首次会话 · 角色登记' source,
          NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
          'persona_identity' rawKind,$id rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText`);
      } else {
        streams.push(`SELECT $created at,0 rank,0 ord,'小镇角色档案' title,$identity text,'首次会话 · 角色登记' source,
          NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
          NULL rawKind,NULL rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText`);
      }
      if (/^town-style-\d+:[a-f0-9]{64}$/.test(trainingSource)) {
        params.style=trainingSource.split(':')[1].slice(0,12);
        streams.push(`SELECT $created at,0 rank,1 ord,'创建时的表达风格参考' title,'仅供表达参考，不构成个人经历或关系。' text,
          '本地训练 · ' || $style source,NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
          NULL rawKind,NULL rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText`);
      }
    }
    const rows=streams.length?all(`${streams.join(' UNION ALL ')} ORDER BY at DESC,rank DESC,ord DESC LIMIT $limit OFFSET $before`,
      {...params,limit:pageSize+1,before}):[];
    // Quarantine historical assistant output at read time, not in the ledger.
    // Preserve offsets and don't filter a user's own quoted protocol examples.
    const items=rows.slice(0,pageSize).map(row=>{
      const {rank,ord,title,tags}=row;
      const rawText=row.text;
      let text=rawText;
      let parsedTags=[];
      if (tags!==null && tags!==undefined) {
        try {
          const arr=JSON.parse(tags);
          if (Array.isArray(arr)) parsedTags=arr.map(x=>typeof x==='string'?x.trim():'').filter(Boolean);
        } catch {}
        if (parsedTags.length) text=`${text}\n标签：${parsedTags.join('、')}`;
      }
      const body=rank===3?one('SELECT text FROM town_messages WHERE seq=?',ord)?.text:text;
      if (rank>=2 && (containsToolProtocol(body) || containsToolProtocol(title))) {
        return {...row,title:'历史记录',text:'异常输出已隐藏',source:'未作为行动依据',room:null,seq:null,rawText,parsedTags,quarantined:true};
      }
      return {...row,text,rawText,parsedTags,quarantined:false};
    }).map(({at,title,text,source,rank,progress:state,dueAt,room,seq,rawKind,rawId,noteKind,cogKind,cogSubject,cogValue,userText,replyText,rawText,parsedTags,quarantined})=>{
      const item={
        at,title,text:dueAt?`${text}\n期限（UTC） ${new Date(dueAt*1000).toISOString()}`:text,source,
        ...(rank===4 && {status:progress[state]??'本人自述'}),...(room && {room}),...(seq && {seq})
      };
      if (nonce) {
        if (!quarantined && rawKind && rawId) {
          let editTarget=null;
          const editRef=makeEditRef(nonce,id,rawKind,rawId);
          if (rawKind==='note') {
            editTarget={editRef,kind:'note',tab:noteKind,title,text:rawText,...(noteKind==='plans'?{progress:state}:{})};
          } else if (rawKind==='cognition') {
            editTarget={editRef,kind:'cognition',cognitionKind:cogKind,subject:cogSubject,value:cogValue,editableSubject:!['self_alias','owner_alias'].includes(cogKind)};
          } else if (rawKind==='summary') {
            editTarget={editRef,kind:'summary',text:rawText,tags:parsedTags};
          } else if (rawKind==='exchange') {
            editTarget={editRef,kind:'exchange',userText,replyText};
          } else if (rawKind==='moment') {
            editTarget={editRef,kind:'moment',text:rawText};
          } else if (rawKind==='persona_identity') {
            editTarget={editRef,kind:'persona_identity',name,address};
          }
          item.editable=true;
          item.editTarget=editTarget;
        } else {
          item.editable=false;
        }
      }
      return item;
    });
    const more=rows.length>pageSize;
    requireThat(active(),'FORBIDDEN');
    return {
      items,
      more,
      next:more?before+items.length:0,
      ...(tab==='profile' && {groupedCognitions:groupedCognitionsFor(id,editSession)}),
    };
  }

  // Never migrate the quoted chat text or a session handle into the timeline.
  function exchange(c,result) {
    if (!personal || !['completed','silent'].includes(result.outcome)) return;
    // Runtime.finish calls us before closing the lease. A silent final answer
    // can still follow a successful share or sendChat.
    const params={$id:c.personaId,$pv:c.permissionVersion,$rg:c.runtimeGeneration,$turn:c.turnId,$lease:c.leaseId};
    const current=`t.turnId=$turn AND t.state='running' AND t.leaseId=$lease AND s.personaId=$id`;
    const post=one(`SELECT m.seq,d.body,m.receipt,r.callId ${confirmedMoment} AND ${current}`,params);
    if (post && !containsToolProtocol(post.body)) personal.put(c,{
      category:'moment',sourceId:String(post.seq),self:false,owner:true,
      proof:digest([c.turnId,post.callId,post.receipt,post.seq,post.body]),
      body:{title:'发布朋友圈动态',text:post.body,source:'本人发布 · 朋友圈'}});

    const rows=all(`SELECT DISTINCT m.seq,m.room FROM town_inputs i
      JOIN turns t ON t.turnId=i.turnId AND t.personaId=i.persona
      JOIN stimuli s ON s.wakeId=t.wakeId AND s.permissionVersion=i.permissionVersion AND s.runtimeGeneration=i.runtimeGeneration
      JOIN town_messages x ON x.seq=i.seq AND x.sender IS NULL
      JOIN town_messages m ON m.sender=i.persona AND m.room=x.room AND m.seq>x.seq
      JOIN town_readings rd ON rd.turnId=i.turnId AND rd.seq=x.seq AND rd.at/1000<=m.at
      LEFT JOIN town_tools u ON u.receipt=m.receipt AND u.turnId=i.turnId
      LEFT JOIN native_calls k ON k.turnId=u.turnId AND k.callId=u.callId AND k.state='returned' AND k.receiptId=u.receipt
      WHERE ${current} AND i.persona=$id AND i.seenAt IS NOT NULL AND i.status='completed'
      AND i.permissionVersion=$pv AND i.runtimeGeneration=$rg
      AND (m.room='public' OR EXISTS (SELECT 1 FROM town_sessions h WHERE h.id=m.room AND h.persona=$id))
      AND (m.receipt=i.turnId AND m.replyTo=x.seq OR k.receiptId IS NOT NULL AND (m.replyTo IS NULL OR m.replyTo=x.seq)
        AND json_extract(u.result,'$.status')='sent' AND json_extract(u.result,'$.seq')=m.seq
        AND json_extract(u.result,'$.room')=m.room AND json_extract(u.result,'$.at')=m.at) ORDER BY m.seq`,params);
    for (const r of rows) personal.put(c,{category:'exchange',sourceId:String(r.seq),self:false,owner:true,
      body:{title:r.room==='public'?'公开聊天室交流':'私聊交流',text:'读过主人的来信，并在同一会话中发了消息。',source:'已读与发送回执'}});
  }
  function edit({personaId,targetKind,editRef,nonce,cognition,roomOps,identityOps,editExchange,editMoment,renameIdentity,...fields}) {
    requireThat(db.isTransaction && active(),'FORBIDDEN');
    requireThat(typeof nonce==='string' && nonce.length>0,'FORBIDDEN');
    requireThat(validId(personaId) && validId(editRef) && ['cognition','note','summary','exchange','moment','persona_identity'].includes(targetKind),'INVALID_ARGUMENT');
    const cog=cognition??defaultCognition;
    const doEditExchange=editExchange??roomOps?.editExchange??defaultEditExchange??defaultRoomOps?.editExchange;
    const doEditMoment=editMoment??roomOps?.editMoment??defaultEditMoment??defaultRoomOps?.editMoment;
    const doRenameIdentity=renameIdentity??identityOps?.renameIdentity??defaultRenameIdentity??defaultIdentityOps?.renameIdentity;
    const person=one(`SELECT t.id,t.name,t.address,p.permissionVersion pv,p.runtimeGeneration rg
      FROM town_people t JOIN people p ON p.personaId=t.id AND p.enabled=1 WHERE t.id=?`,personaId);
    requireThat(person && isResident(db,personaId),'NOT_AVAILABLE');
    const {pv,rg}=person;
    if (personal) {
      // Timeline receipts confer no authority over the original communication.
      requireThat(targetKind!=='exchange' && targetKind!=='moment','NOT_AVAILABLE');
      const prior=personal.editTarget({personaId,nonce,targetKind,editRef});
      requireThat(prior.owner && prior.category===(targetKind==='persona_identity'?'identity':targetKind),'NOT_AVAILABLE');
      const body={...prior.body};
      const clean=(v,n)=>{requireThat(text(v,n) && !containsToolProtocol(v));return v.trim();};
      if (targetKind==='cognition') {
        const alias=['self_alias','owner_alias'].includes(body.kind);
        if (fields.subject!==undefined && fields.subject!==body.subject) {
          requireThat(!alias && typeof fields.subject==='string' && fields.subject.length<=64 && fields.subject.isWellFormed() &&
            !fields.subject.includes('\0') && !containsToolProtocol(fields.subject) && !['self','owner'].includes(fields.subject.trim().toLowerCase()));
          body.subject=fields.subject.trim();
        }
        body.value=clean(fields.value,alias?128:512);
      } else if (targetKind==='summary') {
        body.summaryText=clean(fields.text,1024);
        if (fields.tags!==undefined) {requireThat(Array.isArray(fields.tags) && fields.tags.length<=12);body.semanticTags=fields.tags.map(v=>clean(v,32));}
      } else if (targetKind==='note') {
        body.title=clean(fields.title,64);body.text=clean(fields.text,1024);body.noteRef=randomUUID();
        if (fields.progress!==undefined) {requireThat(body.kind==='plans' && Object.hasOwn(progress,fields.progress));body.progress=fields.progress;}
      } else if (targetKind==='persona_identity') {
        requireThat(typeof doRenameIdentity==='function','CAPABILITY_UNAVAILABLE');
        doRenameIdentity({id:personaId,name:fields.name,address:fields.address});
        body.name=fields.name;body.address=fields.address;
      } else throw Error('NOT_AVAILABLE');
      const {category,sourceId,memoryId,expectedRevision,session,independent,owner,self,scopeWorld}=prior;
      personal.put({personaId,permissionVersion:pv,runtimeGeneration:rg,requestId:fields.requestId},
        {category,sourceId,memoryId,expectedRevision,session,independent,owner,self,scopeWorld,public:!!prior.public,
          ownerProof:editRef,body,administrative:true,author:'owner'});
      changed?.();return {edited:true,targetKind};
    }

    if (targetKind==='cognition') {
      requireThat(hasTable('persona_cognitions'),'NOT_AVAILABLE');
      const rows=all(`SELECT cognitionId,kind,subject,value FROM persona_cognitions WHERE personaId=? AND status='active'`,personaId);
      const row=rows.find(r=>makeEditRef(nonce,personaId,'cognition',r.cognitionId)===editRef);
      requireThat(row,'NOT_AVAILABLE');
      requireThat(typeof cog?.editCognition==='function','CAPABILITY_UNAVAILABLE');
      if (['self_alias','owner_alias'].includes(row.kind)) {
        if (Object.hasOwn(fields,'subject') && fields.subject!==undefined) {
          requireThat(fields.subject===row.subject,'INVALID_ARGUMENT');
        }
        requireThat(text(fields.value,128) && !containsToolProtocol(fields.value),'INVALID_ARGUMENT');
        cog.editCognition({cognitionId:row.cognitionId,personaId,subject:row.subject,value:fields.value.trim()});
      } else {
        const nextSubject=Object.hasOwn(fields,'subject') && fields.subject!==undefined?fields.subject:row.subject;
        requireThat(typeof nextSubject==='string' && nextSubject.length<=64 && nextSubject.isWellFormed() &&
          !nextSubject.includes('\0') && !containsToolProtocol(nextSubject),'INVALID_ARGUMENT');
        const cleanSubject=nextSubject.trim();
        if (cleanSubject!==row.subject) {
          requireThat(!(['self','owner'].includes(cleanSubject.toLowerCase())),'INVALID_ARGUMENT');
        }
        requireThat(text(fields.value,512) && !containsToolProtocol(fields.value),'INVALID_ARGUMENT');
        cog.editCognition({cognitionId:row.cognitionId,personaId,subject:cleanSubject,value:fields.value.trim()});
      }
    } else if (targetKind==='note') {
      const rows=all(`SELECT n.noteId,n.kind,n.progress FROM town_notes n
        JOIN town_tools r ON r.receipt=n.receipt JOIN native_calls k USING(turnId,callId)
        JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
        WHERE n.persona=? AND n.audience='owner' AND n.permissionVersion=? AND n.runtimeGeneration=?
          AND t.personaId=? AND s.permissionVersion=? AND s.runtimeGeneration=?
          AND k.receiptId=n.receipt AND k.state='returned' AND json_extract(r.result,'$.status')='saved'
          AND json_extract(r.result,'$.audience')='owner' AND json_extract(r.result,'$.noteRef')=n.noteRef
          AND json_extract(r.result,'$.kind')=n.kind`,personaId,pv,rg,personaId,pv,rg);
      const row=rows.find(r=>makeEditRef(nonce,personaId,'note',r.noteId)===editRef);
      requireThat(row,'NOT_AVAILABLE');
      requireThat(text(fields.title,64) && !containsToolProtocol(fields.title),'INVALID_ARGUMENT');
      requireThat(text(fields.text,1024) && !containsToolProtocol(fields.text),'INVALID_ARGUMENT');
      let nextProgress=row.progress;
      if (row.kind==='plans') {
        if (Object.hasOwn(fields,'progress') && fields.progress!==undefined) {
          requireThat(typeof fields.progress==='string' && Object.hasOwn(progress,fields.progress),'INVALID_ARGUMENT');
          nextProgress=fields.progress;
        }
        requireThat(typeof nextProgress==='string' && Object.hasOwn(progress,nextProgress),'INVALID_ARGUMENT');
      } else {
        requireThat(!Object.hasOwn(fields,'progress') || fields.progress===undefined,'INVALID_ARGUMENT');
      }
      run(`UPDATE town_notes SET title=?,text=?,progress=? WHERE noteId=? AND persona=? AND audience='owner' AND permissionVersion=? AND runtimeGeneration=?`,
        fields.title.trim(),fields.text.trim(),nextProgress,row.noteId,personaId,pv,rg);
    } else if (targetKind==='summary') {
      requireThat(hasTable('cognition_summaries'),'NOT_AVAILABLE');
      const rows=all(`SELECT summaryId,semanticTags FROM cognition_summaries
        WHERE personaId=? AND permissionVersion=? AND session IN ('',?)`,personaId,pv,publicMemoryKey(pv));
      const row=rows.find(r=>makeEditRef(nonce,personaId,'summary',r.summaryId)===editRef);
      requireThat(row,'NOT_AVAILABLE');
      requireThat(text(fields.text,1024) && !containsToolProtocol(fields.text),'INVALID_ARGUMENT');
      let cleanTags;
      if (Object.hasOwn(fields,'tags') && fields.tags!==undefined) {
        requireThat(Array.isArray(fields.tags) && fields.tags.length<=12,'INVALID_ARGUMENT');
        cleanTags=[];
        for (const tag of fields.tags) {
          requireThat(typeof tag==='string' && tag.trim().length>=1 && tag.trim().length<=32 &&
            tag.isWellFormed() && !tag.includes('\0') && !containsToolProtocol(tag),'INVALID_ARGUMENT');
          cleanTags.push(tag.trim());
        }
      }
      requireThat(typeof cog?.editSummary==='function','CAPABILITY_UNAVAILABLE');
      cog.editSummary({summaryId:row.summaryId,personaId,summaryText:fields.text.trim(),...(cleanTags!==undefined && {semanticTags:cleanTags})});
    } else if (targetKind==='exchange') {
      const rows=all(`SELECT x.seq userSeq,m.seq replySeq,m.room,m.text replyText
        FROM town_messages m JOIN town_messages x ON x.seq=m.replyTo AND x.room=m.room AND x.sender IS NULL
        JOIN town_inputs i ON i.seq=x.seq AND i.persona=m.sender AND i.turnId=m.receipt
        JOIN turns t ON t.turnId=i.turnId AND t.personaId=m.sender
        WHERE m.sender=? AND i.permissionVersion=? AND i.runtimeGeneration=? AND i.seenAt IS NOT NULL
          AND i.status='completed' AND t.state='completed' AND (m.room='public' OR EXISTS(
            SELECT 1 FROM town_sessions h WHERE h.id=m.room AND h.persona=?))`,personaId,pv,rg,personaId);
      const row=rows.find(r=>!containsToolProtocol(r.replyText) &&
        makeEditRef(nonce,personaId,'exchange',`${r.userSeq}:${r.replySeq}`)===editRef);
      requireThat(row,'NOT_AVAILABLE');
      requireThat(text(fields.userText,500) && !containsToolProtocol(fields.userText),'INVALID_ARGUMENT');
      requireThat(text(fields.replyText,1024) && !containsToolProtocol(fields.replyText),'INVALID_ARGUMENT');
      requireThat(typeof doEditExchange==='function','CAPABILITY_UNAVAILABLE');
      const cleanUserText=fields.userText.trim();
      const cleanReplyText=fields.replyText.trim();
      doEditExchange({userSeq:row.userSeq,replySeq:row.replySeq,userText:cleanUserText,replyText:cleanReplyText});
      cog?.syncEditedChatEvent?.({personaId,room:row.room,seq:row.userSeq,newText:cleanUserText});
      cog?.syncEditedChatEvent?.({personaId,room:row.room,seq:row.replySeq,newText:cleanReplyText});
    } else if (targetKind==='moment') {
      const rows=all(`SELECT m.seq,d.content,d.body FROM town_moments m JOIN town_drafts d ON m.content=d.content AND d.author=m.sender
        JOIN town_tools r ON r.receipt=m.receipt AND r.turnId=d.turnId
        JOIN native_calls k ON k.receiptId=m.receipt AND k.turnId=d.turnId AND k.callId=r.callId AND k.state='returned'
        JOIN turns t ON t.turnId=d.turnId AND t.personaId=m.sender JOIN stimuli s USING(wakeId)
        WHERE m.sender=? AND s.permissionVersion=? AND s.runtimeGeneration=?
          AND json_extract(r.result,'$.status')='confirmed' AND json_extract(r.result,'$.purpose')='moments'`,personaId,pv,rg);
      const row=rows.find(r=>!containsToolProtocol(r.body) && makeEditRef(nonce,personaId,'moment',r.seq)===editRef);
      requireThat(row,'NOT_AVAILABLE');
      requireThat(text(fields.text,1000) && !containsToolProtocol(fields.text),'INVALID_ARGUMENT');
      requireThat(typeof doEditMoment==='function','CAPABILITY_UNAVAILABLE');
      doEditMoment({content:row.content,body:fields.text.trim()});
    } else if (targetKind==='persona_identity') {
      requireThat(makeEditRef(nonce,personaId,'persona_identity',personaId)===editRef,'NOT_AVAILABLE');
      requireThat([fields.name,fields.address].every(v=>text(v,24) && v.trim()===v && !/[\r\n]/.test(v) && !containsToolProtocol(v)),'INVALID_ARGUMENT');
      requireThat(typeof doRenameIdentity==='function','CAPABILITY_UNAVAILABLE');
      doRenameIdentity({id:personaId,name:fields.name,address:fields.address});
    }
    changed?.();
    return {edited:true,targetKind};
  }
  function searchNotes(personaId, permissionVersion, runtimeGeneration, query, {publicOnly=false}={}) {
    if ((typeof active === 'function' && !active()) || !validId(personaId) ||
        !Number.isSafeInteger(permissionVersion) || !Number.isSafeInteger(runtimeGeneration) ||
        typeof query !== 'string' || !query.trim()) return [];
    if (soulAccess) {
      const p=author(personaId);
      if (p?.pv!==permissionVersion || p.rg!==runtimeGeneration || !isResident(db,personaId)) return [];
    }
    const norm = s => s.normalize('NFKC').toLowerCase();
    const q = norm(query.trim());
    const terms = q.split(/\s+/).filter(Boolean);
    const rows = all(`SELECT noteRef,at,kind,audience,title,text,progress,dueAt FROM town_notes
      WHERE persona=? AND permissionVersion=? AND runtimeGeneration=? AND (?=0 OR audience='owner')
      ORDER BY at DESC,rowid DESC LIMIT 256`,
      personaId, permissionVersion, runtimeGeneration, publicOnly ? 1 : 0);
    rows.push(...carried(personaId,permissionVersion).filter(n=>!publicOnly || n.audience==='owner'));
    const hits = [];
    for (const r of rows) {
      if (containsToolProtocol(r.title) || containsToolProtocol(r.text)) continue;
      const hay = norm(`${r.title}\n${r.text}`);
      const matched = hay.includes(q) || (terms.length > 1 && terms.every(t => hay.includes(t)));
      if (!matched) continue;
      hits.push({
        noteRef: r.noteRef,
        at: r.at,
        kind: r.kind,
        audience: r.audience,
        title: r.title,
        text: r.text,
        ...(r.progress != null && { progress: r.progress }),
        ...(r.dueAt != null && { dueAt: r.dueAt }),
      });
      if (hits.length >= 16) break;
    }
    return hits;
  }

  return {execute,growth,pastGrowth,exchange,notes:personalNotes,searchNotes,edit,permitsSoul,soulSnapshot,stageSoul,carried};
}
