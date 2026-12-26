import {planInput,portableTurn} from './soul-provenance.mjs';
import {createHmac,randomUUID} from 'node:crypto';
import {digest,id} from './runtime.mjs';
import {soulMemoryPolicy} from './cognition.mjs';
import {isResident} from './residents.mjs';

function initializeGoals(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS commitments(
    commitmentId TEXT, revision INTEGER, owner TEXT NOT NULL, scope TEXT NOT NULL,
    source TEXT NOT NULL, peer TEXT NOT NULL, goal TEXT NOT NULL, description TEXT NOT NULL,
    deadline INTEGER NOT NULL, withdrawn INTEGER NOT NULL, receipt TEXT UNIQUE NOT NULL,
    PRIMARY KEY(commitmentId,revision)) STRICT;
    CREATE TABLE IF NOT EXISTS goal_soul(
      personaId TEXT NOT NULL,soulId TEXT NOT NULL,origin TEXT NOT NULL,category TEXT NOT NULL,sourceId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,localPermission INTEGER NOT NULL,body TEXT NOT NULL,
      PRIMARY KEY(soulId,origin,category,sourceId)) STRICT;
    CREATE TABLE IF NOT EXISTS goal_soul_stages(
      soulId TEXT PRIMARY KEY,personaId TEXT NOT NULL,generation INTEGER NOT NULL,digest TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS commitment_owner ON commitments(owner,scope,deadline);
    CREATE TABLE IF NOT EXISTS commitment_actions(
      receipt TEXT PRIMARY KEY,commitmentId TEXT NOT NULL,revision INTEGER NOT NULL,activityId TEXT UNIQUE,
      FOREIGN KEY(commitmentId,revision) REFERENCES commitments) STRICT;
    CREATE TABLE IF NOT EXISTS commitment_effects(
      commitmentId TEXT PRIMARY KEY,receipt TEXT UNIQUE NOT NULL REFERENCES commitment_actions,
      evidenceId TEXT UNIQUE NOT NULL,eventId TEXT UNIQUE NOT NULL,occurredAt INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS personal_interpretations(
      owner TEXT NOT NULL, scope TEXT NOT NULL,peer TEXT NOT NULL,version INTEGER NOT NULL,
      receipt TEXT UNIQUE NOT NULL,PRIMARY KEY(owner,scope,peer,version)) STRICT`);
  const stageCols=new Set(db.prepare('PRAGMA table_info(goal_soul_stages)').all().map(r=>r.name));
  if (!stageCols.has('transferId')) db.exec('ALTER TABLE goal_soul_stages ADD COLUMN transferId TEXT');
  if (!stageCols.has('stagedTick')) db.exec('ALTER TABLE goal_soul_stages ADD COLUMN stagedTick INTEGER');
  if (!stageCols.has('activatedTick')) db.exec('ALTER TABLE goal_soul_stages ADD COLUMN activatedTick INTEGER');
  if (!db.prepare('PRAGMA table_info(goal_soul)').all().some(r=>r.name==='authority')) {
    db.exec('ALTER TABLE goal_soul ADD COLUMN authority TEXT');
  }
}

// I06 personal cognition. Each revision retains its original source and target.
// Only the world can supply an effect. Its receipt, the association and the
// projection commit together, including terminal pages after a restart.
export function personalGoals(options) { return buildGoals(options); }
export function legacyGoalProof(options) { return buildGoals(options,true); }
function buildGoals({db,worldInstanceId,clock,person,scopeOf,memory,opportunities,soulFor,localFor,soulAuthority,personal},readOnly=false) {
  const soul=soulMemoryPolicy({db,worldInstanceId,person,soulFor,localFor,soulAuthority},'goals');
  if (!readOnly) initializeGoals(db);
  const rows=(q,...a)=>db.prepare(q).all(...a);
  const get=(q,...a)=>db.prepare(q).get(...a);
  function write(q,...a) {
    if (!db.isTransaction || db.prepare(q).run(...a).changes!==1) throw Error('PERSONAL_EVIDENCE_FENCE');
  }
  const scope=c=>digest([worldInstanceId,c.personaId,c.permissionVersion,c.runtimeGeneration,c.sessionId??'',c.bindingVersion??0]);
  const has=name=>!!get(`SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?`,name);
  // A personal opt-in for local planning is not a transfer grant. Verify
  // both the original and the latest scope; no letter, route or goalRef.
  function solo(turnId) {
    const source=turnId && scopeOf?.(turnId);
    return !!source && !source.sessionId && !source.bindingVersion && portableTurn(db,turnId);
  }
  function selfReceipt(origin,personaId,permissionVersion) {
    return origin.worldInstanceId===worldInstanceId && origin.personaId===personaId &&
      origin.permissionVersion===permissionVersion && origin.name==='rememberIntent' && solo(origin.turnId);
  }
  function priorGoals(personaId,soulId,permissionVersion,purpose) {
    if (!soulId) return [];
    return rows(`SELECT rowid,origin,category,sourceId,permissionVersion,authority FROM goal_soul
      WHERE soulId=? AND personaId=? AND localPermission=? ORDER BY rowid`,soulId,personaId,permissionVersion)
      .filter(r=>(purpose!=='transfer' || r.origin!==worldInstanceId) && soul.permits(soulId,r,purpose))
      .map(({rowid,authority,...key})=>({...key,body:JSON.parse(get('SELECT body FROM goal_soul WHERE rowid=?',rowid).body)}))
      .filter(r=>soul.sources(soulId,r,purpose));
  }
  // Use the immutable command receipt and the *then-current* generation in
  // its scope digest, not today's generation (retirement advances it).
  const commitmentQuery=`SELECT k.*,w.origin,w.response,e.evidenceId,e.eventId,e.occurredAt,e.receipt AS effectReceipt
    FROM commitments k JOIN world_calls w ON w.receipt_id=k.receipt
    JOIN facts f ON f.eventId=k.source JOIN social_event_peers p ON p.eventId=f.eventId AND p.personaId=k.owner AND p.peerId=k.peer
    LEFT JOIN commitment_effects e ON e.commitmentId=k.commitmentId AND EXISTS(
      SELECT 1 FROM commitment_actions x WHERE x.receipt=e.receipt AND x.commitmentId=k.commitmentId AND x.revision=k.revision)
    WHERE k.owner=? AND f.kind IN ('social.spoken','invitation.changed') AND f.seq<=?`;
  const intentionQuery=`SELECT i.intentId,i.sourceEventId,i.revision,i.text,i.active,i.expiresAt,i.receiptId,w.origin,w.response,
      f.eventId,f.turnId,first.turnId AS creator FROM intentions i JOIN intent_scope s USING(intentId)
    JOIN world_calls w ON w.receipt_id=i.receiptId
    JOIN facts f ON f.streamId=i.intentId AND f.streamSeq=i.revision AND f.receiptId=i.receiptId
    JOIN facts first ON first.streamId=i.intentId AND first.streamSeq=1 AND first.kind='intent.changed'
    WHERE i.personaId=? AND i.permissionVersion=? AND i.scope='personal' AND s.sessionId=''
      AND f.kind='intent.changed' AND f.seq<=?`;
  function sourceBody(category,r,personaId,pv,purpose,tick,seq) {
    if (!r) return null;
    const origin=JSON.parse(r.origin),response=JSON.parse(r.response);
    if (!selfReceipt(origin,personaId,pv) || response.outcome!=='committed' || response.visible?.status!=='committed' ||
        response.receiptId!==(r.receiptId??r.receipt)) return null;
    const history=sourceId=>memory.permitsSoul(personaId,pv,{category:'history',sourceId,purpose});
    if (category==='intention') {
      if (r.creator!==r.sourceEventId || !solo(r.creator) || origin.turnId!==r.turnId ||
          !response.eventIds?.includes(r.eventId) || !history(r.eventId)) return null;
      return {revision:r.revision,text:r.text,expiresAt:r.expiresAt,
        status:!r.active?'withdrawn':r.active===2?'suspended':r.expiresAt!=null && r.expiresAt<=tick?'expired':'open'};
    }
    const peerSoul=soul.bound(r.peer);
    if (response.visible.revision!==r.revision || !peerSoul || scope(origin)!==r.scope || !history(r.source)) return null;
    if (r.revision>1) {
      const originals=rows(`SELECT w.origin FROM commitments k JOIN world_calls w ON w.receipt_id=k.receipt
        WHERE k.commitmentId=? AND k.owner=? AND k.revision<?`,r.commitmentId,personaId,r.revision);
      if (originals.length!==r.revision-1 || originals.some(k=>!selfReceipt(JSON.parse(k.origin),personaId,pv))) return null;
    }
    const {action}=JSON.parse(r.goal);
    if (r.evidenceId) {
      const effect=get(`SELECT f.receiptId FROM facts f WHERE f.eventId=? AND f.occurredAt=? AND f.seq<=?`,r.eventId,r.occurredAt,seq);
      if (!effect || !history(r.eventId)) return null;
      if (action==='read') {
        if (!get(`SELECT 1 FROM mat_effects m JOIN commitment_actions x ON x.activityId=m.activityId WHERE
          x.receipt=? AND m.receiptId=? AND m.eventId=? AND m.evidenceId=?`,r.effectReceipt,effect.receiptId,r.eventId,r.evidenceId)) return null;
      } else {
        const receipt=JSON.parse(get('SELECT response FROM world_calls WHERE receipt_id=?',r.effectReceipt).response);
        if (effect.receiptId!==r.effectReceipt || receipt.outcome!=='committed' ||
            receipt.eventIds?.[0]!==r.eventId || receipt.evidenceIds?.[0]!==r.evidenceId) return null;
      }
    }
    return {commitmentId:r.commitmentId,revision:r.revision,action,peerSoul,source:r.source,text:r.description,deadline:r.deadline,
      status:r.evidenceId?'fulfilled':r.withdrawn?'withdrawn':r.deadline>tick?'open':'expired',
      ...(r.evidenceId && {evidenceId:r.evidenceId,eventId:r.eventId,occurredAt:r.occurredAt})};
  }
  function permitsSoul(personaId,pv,r) {
    try {
      if (!soul.valid(personaId,pv,r)) return false;
      const {category,sourceId,commitmentId,revision,purpose}=r;
      const upper=Number.MAX_SAFE_INTEGER;
      let row;
      if (category==='intention') {
        row=get(`${intentionQuery} AND i.intentId=?`,personaId,pv,upper,sourceId);
      } else if (category==='commitment' && id(commitmentId) && Number.isSafeInteger(revision) && revision>0 &&
          sourceId===digest([commitmentId,revision])) {
        row=get(`${commitmentQuery} AND k.commitmentId=? AND k.revision=?`,personaId,upper,commitmentId,revision);
      } else return false;
      return soul.matches(r,sourceBody(category,row,personaId,pv,purpose,clock(),upper));
    } catch { return false; }
  }
  // Migration uses the same joins, scope, expiry and source checks as export.
  if (readOnly) return (personaId,pv,category,key,tick,seq,returned)=>{
    const intention=category==='intention';
    const sourceId=intention?key.intentId:digest([key.commitmentId,key.revision]);
    const candidates=intention?rows(`${intentionQuery} AND i.intentId=?`,personaId,pv,seq,sourceId):
      rows(`${commitmentQuery} AND k.commitmentId=? AND k.revision=?`,personaId,seq,key.commitmentId,key.revision);
    if (candidates.length!==1) return null;
    const [r]=candidates,body=sourceBody(category,r,personaId,pv,'transfer',tick,seq);
    if (!body || !permitsSoul(personaId,pv,{category,sourceId,purpose:'transfer',...soul.evidence(category,body)})) return null;
    const chain=intention?rows(`SELECT streamSeq revision,receiptId receipt,turnId FROM facts WHERE streamId=?
      AND kind='intent.changed' AND streamSeq<=? AND seq<=? ORDER BY streamSeq`,sourceId,r.revision,seq):
      rows(`SELECT revision,receipt FROM commitments WHERE commitmentId=? AND owner=? AND revision<=? ORDER BY revision`,
        r.commitmentId,personaId,r.revision);
    if (chain.length!==r.revision || chain.some((v,i)=>v.revision!==i+1 || !returned(v.receipt,v.turnId,v.revision))) return null;
    const factTick=rows('PRAGMA table_info(facts)').some(c=>c.name==='occurredAt')?get('SELECT occurredAt FROM facts WHERE eventId=?',intention?r.eventId:r.source)?.occurredAt:null;
    const goalTick=intention?factTick:(r.occurredAt??factTick);
    return {body:{category,...body},sources:intention?[r.eventId]:[r.source,...(r.evidenceId?[r.eventId]:[])],...(Number.isSafeInteger(goalTick) && goalTick>=0?{tick:goalTick}:{})};
  };
  function soulSnapshot(ctx) {
    soul.header(ctx,false);
    const {personaId,soulId,seq}=ctx;
    const {permissionVersion}=person(personaId);
    const records=priorGoals(personaId,soulId,permissionVersion,'transfer');
    const add=(category,sourceId,r)=>{
      const body=sourceBody(category,r,personaId,permissionVersion,'transfer',ctx.sourceTick,seq);
      if (!body) return;
      const record={origin:worldInstanceId,category,sourceId,permissionVersion,body};
      if (soul.permits(soulId,record,'transfer') && soul.sources(soulId,record,'transfer')) records.push(record);
    };
    if (has('world_calls') && has('facts')) {
      if (has('social_event_peers')) for (const r of rows(`${commitmentQuery} ORDER BY k.rowid`,personaId,seq)) {
        add('commitment',digest([r.commitmentId,r.revision]),r);
      }
      if (has('intent_scope') && rows('PRAGMA table_info(intentions)').some(col=>col.name==='scope')) {
        for (const r of rows(`${intentionQuery} ORDER BY i.rowid`,personaId,permissionVersion,seq)) add('intention',r.intentId,r);
      }
    }
    return soul.seal(ctx,records);
  }
  function stageSoul(ctx,data) {
    const {personaId,soulId,generation}=ctx;
    if (!soul.verify(ctx,data,get('SELECT * FROM goal_soul_stages WHERE soulId=?',soulId))) return;
    const {permissionVersion}=person(personaId);
    db.prepare('DELETE FROM goal_soul WHERE soulId=?').run(soulId);
    for (const r of data.records) {
      const {category,origin,sourceId,body}=r;
      if (!['commitment','intention'].includes(category) || typeof body?.text!=='string' ||
          !Number.isSafeInteger(body.revision) || body.revision<1 ||
          !['open','expired','suspended','withdrawn','fulfilled'].includes(body.status) ||
          (category==='commitment' && (!id(body.peerSoul) || !['read','put','say'].includes(body.action)))) throw Error('INVALID_ARGUMENT');
      const allowed=category==='commitment'
        ? ['commitmentId','revision','action','peerSoul','source','text','deadline','status','evidenceId','eventId','occurredAt']
        : ['revision','text','expiresAt','status'];
      if (Object.keys(body).some(key=>!allowed.includes(key))) throw Error('INVALID_ARGUMENT');
      // The original commitment scope includes a retired runtime generation.
      // Keep history on return, without reinstating executable authority.
      if (origin===worldInstanceId && (category!=='commitment' || r.permissionVersion!==permissionVersion)) continue;
      if (!soul.permits(soulId,r,'transfer') || !soul.sources(soulId,r,'transfer')) continue;
      write('INSERT INTO goal_soul VALUES(?,?,?,?,?,?,?,?,?)',personaId,soulId,origin,category,sourceId,
        r.permissionVersion,permissionVersion,JSON.stringify(body),JSON.stringify(soul.evidence(category,body)));
    }
    write(`INSERT INTO goal_soul_stages VALUES(?,?,?,?,?,?,NULL) ON CONFLICT(soulId) DO UPDATE SET
      generation=excluded.generation,digest=excluded.digest,transferId=excluded.transferId,
      stagedTick=excluded.stagedTick,activatedTick=NULL`,soulId,personaId,generation,data.digest,ctx.transferId,ctx.tick);
  }
  function activateSoul(ctx) {
    if (!soul.activation(ctx,get('SELECT * FROM goal_soul_stages WHERE soulId=?',ctx.soulId))) return;
    write(`UPDATE goal_soul_stages SET activatedTick=? WHERE soulId=? AND transferId=? AND generation=?
      AND activatedTick IS NULL`,ctx.tick,ctx.soulId,ctx.transferId,ctx.generation);
  }
  function goalHistory(c) {
    if (personal) return personal.list(c,'goal',{purpose:'context',limit:32}).filter(r=>r.pastWorld).slice(0,16)
      .map(r=>{
        const {body}=r;
        return planInput({category:body.category,text:body.text,pastWorld:true,revision:body.revision,
          ...(body.detached?{status:body.status}:{statusAtDeparture:body.status}),...(body.action && {action:body.action})},r);
      });
    if (!soulFor || c.worldInstanceId!==worldInstanceId || !isResident(db,c.personaId) || c.sessionId || c.route || c.bindingVersion ||
        c.isPublicRoom || ['public','group'].includes(c.scope) || c.room==='public' ||
        (c.subjectId && c.subjectId!==c.personaId)) return [];
    const p=person(c.personaId),key=soul.bound(c.personaId);
    if (!p?.enabled || p.permissionVersion!==c.permissionVersion || p.runtimeGeneration!==c.runtimeGeneration ||
        (c.soulId && c.soulId!==key)) return [];
    if (!key || get('SELECT 1 FROM goal_soul_stages WHERE soulId=? AND activatedTick IS NULL',key)) return [];
    return priorGoals(c.personaId,key,c.permissionVersion,'context').slice(-16).map(({category,body})=>({
      category,pastWorld:true,text:body.text,revision:body.revision,statusAtDeparture:body.status,
      ...(body.action && {action:body.action}),
    }));
  }
  const privateScope=c=>c.lifeV2 && (!c.sessionId || c.privateLifeRecall===true);
  const ref=(c,kind,...fields)=>createHmac('sha256',get('SELECT ref_key FROM world_seed').ref_key)
    .update(JSON.stringify([scope(c),c.turnId,c.leaseId,kind,...fields])).digest('base64url');
  const reference=(c,r)=>ref(c,'commitment',r.commitmentId,r.revision);
  const current=`NOT EXISTS(SELECT 1 FROM commitments later WHERE later.commitmentId=k.commitmentId AND later.revision>k.revision)`;
  function list(c) {
    return rows(`SELECT k.*,e.evidenceId FROM commitments k LEFT JOIN commitment_effects e USING(commitmentId)
      WHERE owner=? AND scope=? AND ${current} ORDER BY (withdrawn=0 AND deadline>? AND e.evidenceId IS NULL) DESC,
      k.rowid DESC LIMIT 16`,c.personaId,scope(c),clock());
  }
  const pending=r=>!r.withdrawn && !r.evidenceId && r.deadline>clock();
  const resolveRef=(c,key)=>list(c).find(r=>pending(r) && reference(c,r)===key);
  // A timed closeout has no world_calls entry. For both completion and exit
  // the kernel records a separate terminal receipt for each actual participant.
  function jointEvidence(c,r,d) {
    if (d.action!=='joint' || !['completed','stopped'].includes(d.status)) return null;
    const end=get(`SELECT j.activityId,j.endEvidenceId,j.state,j.endReason,j.leftAt,a.endAt
      FROM joint_participants j JOIN joint_activities a USING(activityId)
      JOIN joint_participants peer ON peer.activityId=j.activityId AND peer.personaId=?
        AND peer.personaId<>j.personaId AND peer.joinReceiptId=j.joinReceiptId
        AND peer.invitationRevision=a.invitationRevision
      WHERE j.personaId=? AND j.permissionVersion=? AND j.invitationRevision=a.invitationRevision
        AND j.endEventId=? AND j.endReceiptId=? AND j.joinedAt=?`,
      r.peerId,c.personaId,c.permissionVersion,r.eventId,r.receiptId,d.joinedAt);
    if (!end || r.streamId!==digest([worldInstanceId,'joint',end.activityId,c.personaId])) return null;
    const valid=d.status==='completed'
      ? end.state==='completed' && end.endReason==='completed' && end.endAt===d.endedAt && d.endedAt===r.occurredAt
      : end.state==='left' && end.endReason==='left' && end.leftAt===d.leftAt && d.leftAt===r.occurredAt;
    return valid && id(end.endEvidenceId) ? end.endEvidenceId : null;
  }
  function interactions(c) {
    // Only confirmed personal views of addressed, world-shared interactions.
    // A listener never receives the speaker's private command or context.
    return rows(`SELECT h.eventId,h.source,h.occurredAt,h.projection,p.peerId,w.response,f.seq,f.receiptId,f.streamId
      FROM cognition_history h JOIN social_event_peers p USING(eventId,personaId)
      JOIN facts f USING(eventId) LEFT JOIN world_calls w ON h.source<>'activity.ended' AND w.receipt_id=f.receiptId
      JOIN inbox i ON i.commitRef=h.commitRef AND i.eventId=h.eventId AND i.recipientRef=h.personaId
      JOIN outbox o ON o.eventId=i.eventId AND o.consumerId=i.consumerId AND o.recipientRef=i.recipientRef AND o.purpose=i.purpose
      WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=''
        AND h.source IN ('social.spoken','invitation.changed','activity.ended') AND h.source=f.kind AND f.schemaVersion=1
        AND h.occurredAt=f.occurredAt AND (w.receipt_id IS NOT NULL OR h.source='activity.ended')
        AND o.consumerId='personal' AND o.purpose='memory' AND o.state='confirmed' AND o.permissionVersion=h.permissionVersion
        AND i.filtered=0 AND i.cursor=f.seq ORDER BY h.version DESC LIMIT 8`,worldInstanceId,c.personaId,c.permissionVersion)
      .flatMap(r=>{
        const description=JSON.parse(r.projection).description;
        if (r.source==='activity.ended') {
          const evidenceId=jointEvidence(c,r,description);
          return evidenceId ? [{...r,evidenceId,description,sourceRef:ref(c,'joint',r.peerId,r.eventId,evidenceId)}] : [];
        }
        const w=JSON.parse(r.response),i=w.eventIds?.indexOf(r.eventId),evidenceId=w.evidenceIds?.[i];
        if (w.outcome!=='committed' || !evidenceId) return [];
        return [{...r,evidenceId,description,sourceRef:ref(c,'interaction',r.eventId,evidenceId)}];
      });
  }
  function relations(c) {
    return rows(`SELECT r.*,f.seq FROM personal_interpretations p JOIN relationship_evidence r ON p.owner=r.ownerPersonaId
      AND p.peer=r.targetSubjectId AND p.version=r.version JOIN facts f USING(eventId)
      WHERE r.worldInstanceId=? AND r.ownerPersonaId=? AND r.permissionVersion=? AND p.scope=? AND r.clarifiedByVersion IS NULL
      ORDER BY p.rowid DESC LIMIT 8`,worldInstanceId,c.personaId,c.permissionVersion,scope(c))
      .map(r=>({...r,priorRef:ref(c,'prior',r.targetSubjectId,r.version)}));
  }
  const habitRef=(c,h)=>ref(c,'habit',h.habitRef,h.revision);
  function view(c) {
    if (!c.lifeV2) return {};
    const habits=memory.habits(c).map(h=>({...h,habitRef:habitRef(c,h)}));
    if (!privateScope(c)) return {habits};
    const sources=interactions(c).map(({sourceRef,source,description,occurredAt})=>({sourceRef,source,description,occurredAt,
      ...(source==='activity.ended' && {interpretationOnly:true})}));
    if (c.privateLifeRecall) sources.push({source:'currentLetter',sourceRef:ref(c,'letter',c.triggerRef)});
    const history=goalHistory(c);
    const earlier=memory.soulRelations?.(c).filter(r=>r.clarifiedByVersion==null) ?? [];
    return {habits,sources,...(history.length && {goalHistory:history}),
      relations:[...(personal?[]:relations(c)),...earlier].slice(0,8).map(r=>({dimension:r.dimension,polarity:r.polarity,
      text:r.interpretation,uncertain:!!r.uncertain,...(r.cognitionRef && {cognitionRef:r.cognitionRef}),...(r.pastWorld && {pastWorld:true}),...(r.uncertain && r.priorRef && {priorRef:r.priorRef})})),
      commitments:list(c).map(r=>({action:JSON.parse(r.goal).action,text:r.description,deadline:r.deadline,revision:r.revision,
        status:r.evidenceId?'fulfilled':r.withdrawn?'withdrawn':pending(r)?'open':'expired',
        ...(pending(r) && {commitmentRef:reference(c,r)})}))};
  }
  function resolve(c,a,s) {
    if (a.operation==='declineOpportunity') return opportunities.offered(c,a.opportunityRef)?{personal:true}:null;
    if (a.operation==='stopHabit') {
      const habit=memory.habits(c).find(h=>h.state!=='stopped' && habitRef(c,h)===a.habitRef);
      return habit && {personal:true,habitKey:habit.habitRef};
    }
    if (!privateScope(c)) return null;
    if (a.deadline!==undefined && a.deadline<=clock()) return null;
    if (a.commitmentRef) {
      const old=resolveRef(c,a.commitmentRef);
      return old && {personal:true,old};
    }
    const interaction=interactions(c).find(i=>i.sourceRef===a.sourceRef);
    if (a.operation==='interpret' || a.operation==='clarify') {
      if (!interaction) return null;
      const prior=a.priorRef && relations(c).find(r=>r.priorRef===a.priorRef && r.uncertain &&
        r.targetSubjectId===interaction.peerId && r.seq<interaction.seq && r.dimension===a.dimension);
      if (a.priorRef && (!prior || personal && !memory.soulRelations(c).some(r=>r.priorRef===a.priorRef &&
          r.uncertain && !r.clarifiedByVersion))) return null;
      return {personal:true,interaction,prior};
    }
    if (interaction?.source==='activity.ended') return null; // Participation cannot authorize a commitment.
    const letter=c.privateLifeRecall && a.sourceRef===ref(c,'letter',c.triggerRef) && get(`SELECT 1 FROM facts
      WHERE eventId=? AND turnId=? AND kind='message.received' AND rootEventId=?`,c.triggerRef,c.turnId,c.rootEventId);
    if (!letter && !interaction || list(c).filter(pending).length>=16) return null;
    const goal={action:a.action};
    if (a.action==='say') {
      if (!interaction || interaction.description.muffled) return null;
    } else {
      const local=[...s.items,...s.inventory],item=local.find(i=>i.itemRef===a.itemRef);
      if (!item) return null;
      goal.itemId=item.id;
      if (a.action==='read') {
        const book=get(`SELECT contentRevision,total FROM entity_readables WHERE entityId=?`,item.id);
        if (!book) return null;
        Object.assign(goal,book);
      } else {
        const dest=[...local,...(s.facilities??[])].find(i=>(i.info?.destinationRef??i.destinationRef)===a.destinationRef);
        if (!dest || item.id===dest.id || item.fixed) return null;
        goal.storageId=dest.id;
      }
    }
    return {personal:true,goal,source:interaction?.eventId??c.triggerRef,peer:interaction?.peerId??c.sessionId};
  }
  function apply(c,a,t,receipt) {
    const ok={visible:{status:'committed',operation:a.operation}};
    const reject={visible:{status:'rejected',reasonCode:'NOT_AVAILABLE'}};
    if (a.operation==='declineOpportunity') return ok;
    if (a.operation==='stopHabit') return memory.stopHabit(c,t.habitKey,receipt)?ok:reject;
    if (t.interaction) {
      const {eventId,evidenceId,source,occurredAt,peerId}=t.interaction;
      const input={targetSubjectId:peerId,eventId,evidenceId,source,occurredAt,interpretation:a.text,
        polarity:a.polarity,dimension:a.dimension,uncertain:a.uncertain,targetVersion:t.prior?.version};
      let result;
      try { result=t.prior?memory.clarifyRelation(c,input):memory.recordRelation(c,input); }
      catch (error) {
        if (['FORBIDDEN','INVALID_EVIDENCE','CONFLICT'].includes(error.message)) return reject;
        throw error;
      }
      if (!result.replayed) write('INSERT INTO personal_interpretations VALUES(?,?,?,?,?)',c.personaId,scope(c),peerId,result.version,receipt);
      return ok;
    }
    const old=t.old,commitmentId=old?.commitmentId??randomUUID(),revision=(old?.revision??0)+1;
    const withdrawn=a.operation==='withdrawCommitment';
    write('INSERT INTO commitments VALUES(?,?,?,?,?,?,?,?,?,?,?)',commitmentId,revision,c.personaId,scope(c),
      old?.source??t.source,old?.peer??t.peer,old?.goal??JSON.stringify(t.goal),a.text??old.description,a.deadline??old.deadline,+withdrawn,receipt);
    if (personal) {
      const peer=old?.peer??t.peer,peerSoul=soul.bound(peer);
      const independent=!!peerSoul && solo(c.turnId);
      personal.put(c,{category:'goal',sourceId:commitmentId,independent,session:c.sessionId??'',
        sources:independent?[old?.source??t.source]:[],proof:digest([receipt,c.turnId]),
        body:{category:'commitment',revision,text:a.text??old.description,deadline:a.deadline??old.deadline,
          status:withdrawn?'withdrawn':'open',action:(old?JSON.parse(old.goal):t.goal).action,...(peerSoul && {peerSoul})}});
    }
    if (!withdrawn) ok.visible.commitmentRef=reference(c,{commitmentId,revision});
    ok.visible.revision=revision;
    return ok;
  }
  function associate(c,call,t) {
    if (!t || !privateScope(c)) return null;
    const r=resolveRef(c,call.args.commitmentRef);
    if (!r) return null;
    if (call.name==='changePlan') {
      const goal=t.itemId?JSON.parse(t.goal):t.goal;
      if (call.args.timeWindow.startAt>=r.deadline || !['move','route'].includes(goal.kind)) return null;
      if (t.itemId) return goal.commitmentId===r.commitmentId && goal.commitmentRevision===r.revision?t:null;
      Object.assign(goal,{commitmentId:r.commitmentId,commitmentRevision:r.revision});
      return t;
    }
    const goal=JSON.parse(r.goal);
    if (goal.action!==call.name || (goal.action==='say' && r.peer!==t.target?.personaId) ||
        (goal.action==='put' && (t.o?.id!==goal.itemId || t.other?.id!==goal.storageId)) ||
        (goal.action==='read' && (t.args?.itemId!==goal.itemId ||
         !get('SELECT 1 FROM entity_readables WHERE entityId=? AND contentRevision=? AND total=?',goal.itemId,goal.contentRevision,goal.total)))) return null;
    return {...t,commitment:r};
  }
  function fulfill(r,receipt,evidenceId,eventId,at) {
    if (!evidenceId || !eventId || at>=r.deadline) throw Error('INVALID_FULFILLMENT');
    write('INSERT INTO commitment_effects VALUES(?,?,?,?,?)',r.commitmentId,receipt,evidenceId,eventId,at);
    if (personal) {
      const c={personaId:r.owner,permissionVersion:person(r.owner).permissionVersion};
      const old=personal.list(c,'goal').find(g=>g.sourceId===r.commitmentId && !g.pastWorld);
      if (old) personal.put(c,{category:'goal',memoryId:old.memoryId,expectedRevision:old.revision,
        body:{...old.body,status:'fulfilled',evidenceId,eventId,occurredAt:at},independent:old.independent,proof:digest([receipt,evidenceId,eventId]),tick:at});
    }
  }
  function record(c,r,response,effect) {
    if (!r || !['accepted','committed'].includes(response.outcome)) return;
    const {receiptId,activityId,eventIds,evidenceIds}=response,goal=JSON.parse(r.goal);
    write('INSERT INTO commitment_actions VALUES(?,?,?,?)',receiptId,r.commitmentId,r.revision,activityId??null);
    if (goal.action==='read') return;
    if (goal.action==='put' && (effect?.objectRef!==goal.itemId || effect.changes?.to?.inside!==goal.storageId)) throw Error('INVALID_STORAGE');
    if (goal.action==='say' && !get(`SELECT 1 FROM social_event_peers WHERE eventId=? AND personaId=? AND peerId=?`,
      eventIds[0],c.personaId,r.peer)) throw Error('INVALID_PEER');
    fulfill(r,receiptId,evidenceIds[0],eventIds[0],clock());
  }
  function endReading(a,event) {
    const r=get(`SELECT k.*,x.receipt AS start FROM commitment_actions x JOIN commitments k USING(commitmentId,revision)
      JOIN mat_grants g ON g.activityId=x.activityId AND g.generation=1 AND g.sourceReceipt=x.receipt
      WHERE x.activityId=? AND k.owner=? AND k.withdrawn=0 AND ${current}
        AND NOT EXISTS(SELECT 1 FROM commitment_effects WHERE commitmentId=k.commitmentId)`,a.activityId,a.personaId);
    if (!r || event.occurredAt>=r.deadline) return;
    const goal=JSON.parse(r.goal),p=person(a.personaId),origin=scopeOf(event.turnId);
    if (!origin || !p?.enabled || p.permissionVersion!==a.permissionVersion || p.runtimeGeneration!==a.runtimeGeneration ||
        scope({...a,...origin})!==r.scope || goal.action!=='read' || goal.itemId!==event.effect.itemId ||
        goal.contentRevision!==event.effect.contentRevision || goal.total!==event.effect.page || goal.total!==a.progress) return;
    fulfill(r,r.start,event.evidenceId,event.eventId,event.occurredAt);
  }
  function permits(entry,at=clock()) {
    const goal=JSON.parse(entry.goal);
    if (!goal.commitmentId) return true;
    return !!get(`SELECT 1 FROM commitments k WHERE commitmentId=? AND revision=? AND owner=? AND scope=?
      AND withdrawn=0 AND deadline>? AND ${current} AND NOT EXISTS(SELECT 1 FROM commitment_effects WHERE commitmentId=k.commitmentId)`,
      goal.commitmentId,goal.commitmentRevision,entry.personaId,scope(entry),Math.max(at,clock()));
  }
  return {view,resolve,apply,associate,record,endReading,permits,soulSnapshot,stageSoul,activateSoul,permitsSoul};
}
