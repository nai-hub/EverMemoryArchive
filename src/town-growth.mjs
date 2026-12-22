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
export function townGrowth({db,now,active,changed,onNoteSaved,cognition:defaultCognition,roomOps:defaultRoomOps,identityOps:defaultIdentityOps,editExchange:defaultEditExchange,editMoment:defaultEditMoment,renameIdentity:defaultRenameIdentity}) {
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
    if (!gateOk) return unavailable();
    const scope=[c.personaId,c.permissionVersion,c.runtimeGeneration];
    const own='persona=? AND permissionVersion=? AND runtimeGeneration=?';
    if (a.operation==='review') {
      const rows=all(`SELECT noteRef,at,kind,audience,title,text,progress,dueAt FROM town_notes WHERE ${own}
        AND (? IS NULL OR kind=?) ORDER BY at DESC,rowid DESC LIMIT ? OFFSET ?`,
        ...scope,a.kind??null,a.kind??null,reviewSize+1,reviewSize*a.page);
      return {status:'notes',entries:rows.slice(0,reviewSize).filter(r=>!containsToolProtocol(r.title) && !containsToolProtocol(r.text)),more:rows.length>reviewSize};
    }
    const noteRef=randomUUID(),at=Math.floor(ms/1000);
    const old=a.operation==='create'?null:one(`SELECT noteId,kind,audience FROM town_notes WHERE ${own} AND noteRef=?`,...scope,a.noteRef);
    const withdraw=a.operation==='withdraw';
    if (a.operation!=='create' && (!old || (withdraw?old.audience!=='owner':old.kind!==a.kind))) return unavailable();
    if (!old) {
      run('INSERT INTO town_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',randomUUID(),noteRef,...scope,a.kind,a.audience,
        a.title,a.text,a.progress??null,a.dueAt??null,at,receipt);
    } else if (withdraw) {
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
  const moments=`SELECT m.at,2 rank,m.seq ord,'发布朋友圈动态' title,d.body text,
      '本人发布 · 朋友圈 #' || m.seq source,NULL progress,NULL dueAt,NULL room,NULL seq,NULL tags,
      'moment' rawKind,CAST(m.seq AS TEXT) rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    FROM town_moments m JOIN town_drafts d ON m.content=d.content AND d.author=m.sender
    JOIN town_tools r ON r.receipt=m.receipt AND r.turnId=d.turnId
    JOIN native_calls k ON k.receiptId=m.receipt AND k.turnId=d.turnId AND k.callId=r.callId AND k.state='returned'
    JOIN turns t ON t.turnId=d.turnId AND t.personaId=m.sender JOIN stimuli s USING(wakeId)
    WHERE m.sender=$id AND s.permissionVersion=$pv AND s.runtimeGeneration=$rg
      AND json_extract(r.result,'$.status')='confirmed' AND json_extract(r.result,'$.purpose')='moments'`;
  const sessions=`SELECT at,1 rank,rowid ord,'建立私聊会话' title,'可回看此会话中的通信记录。' text,
      '小镇会话档案' source,NULL progress,NULL dueAt,id room,NULL seq,NULL tags,
      NULL rawKind,NULL rawId,NULL noteKind,NULL cogKind,NULL cogSubject,NULL cogValue,NULL userText,NULL replyText
    FROM town_sessions WHERE persona=$id`;
  // Establish milestones only within the authorized history. A first visible
  // reply says nothing about the author's personality or the other party.
  const earliest=scope=>`SELECT at,rank,ord,'最早可回查的' || title title,text,source,progress,dueAt,room,seq,NULL tags,
      rawKind,rawId,noteKind,cogKind,cogSubject,cogValue,userText,replyText
    FROM (${exchanges} AND m.room${scope==='public'?'=':'!='}'public' ORDER BY m.seq LIMIT 1)`;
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
  const sources={memory:[exchanges,moments],relations:[exchanges,sessions],growth:[moments,earliest('private'),earliest('public')]};

  const makeEditRef=(nonce,personaId,targetKind,rawId)=>digest([nonce,personaId,targetKind,String(rawId)]);

  function groupedCognitionsFor(personaId, editSession) {
    const grouped = {
      aliases: [],
      preferences: [],
      traits: [],
      boundaries: [],
      relationships: [],
      wishes: [],
      facts: [],
    };
    if (!hasTable('persona_cognitions')) return grouped;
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
    for (const r of rows) {
      if (typeof r.subject !== 'string' || typeof r.value !== 'string') continue;
      if (containsToolProtocol(r.subject) || containsToolProtocol(r.value)) continue;
      const defaultSalience = ['self_alias', 'owner_alias'].includes(r.kind) ? 0.95 : 0.8;
      const item = {
        kind: r.kind,
        subject: r.subject,
        value: r.value,
        salience: hasSalience && typeof r.salience === 'number' ? r.salience : defaultSalience,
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

  function growth({id,tab,before,editSession}) {
    requireThat(db.isTransaction && active(),'FORBIDDEN');
    requireThat(validId(id) && (tab==='profile' || kinds.includes(tab)) && Number.isSafeInteger(before) && before>=0);
    const nonce = typeof editSession?.nonce === 'string' && editSession.nonce ? editSession.nonce : null;
    const person=one(`SELECT t.name,t.address,t.trainingSource,p.permissionVersion pv,p.runtimeGeneration rg,
      (SELECT min(at) FROM town_sessions WHERE persona=t.id) created
      FROM town_people t JOIN people p ON p.personaId=t.id AND p.enabled=1 WHERE t.id=?`,id);
    requireThat(person,'NOT_AVAILABLE');
    const {name,address,trainingSource,pv,rg,created}=person;
    const streams=tab==='profile'?[]:[notes,...(sources[tab]??[])];
    const params={};
    if (tab!=='profile') Object.assign(params,{id,tab,pv,rg});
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
    requireThat(person,'NOT_AVAILABLE');
    const {pv,rg}=person;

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
    const norm = s => s.normalize('NFKC').toLowerCase();
    const q = norm(query.trim());
    const terms = q.split(/\s+/).filter(Boolean);
    const rows = all(`SELECT noteRef,at,kind,audience,title,text,progress,dueAt FROM town_notes
      WHERE persona=? AND permissionVersion=? AND runtimeGeneration=? AND (?=0 OR audience='owner')
      ORDER BY at DESC,rowid DESC LIMIT 256`,
      personaId, permissionVersion, runtimeGeneration, publicOnly ? 1 : 0);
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

  return {execute,growth,searchNotes,edit};
}
