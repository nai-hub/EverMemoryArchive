import {createHmac,randomUUID} from 'node:crypto';
import {digest} from './runtime.mjs';

// I06 personal cognition. Each revision retains its original source and target.
// Only the world can supply an effect. Its receipt, the association and the
// projection commit together, including terminal pages after a restart.
export function personalGoals({db,worldInstanceId,clock,person,scopeOf,memory,opportunities}) {
  db.exec(`CREATE TABLE IF NOT EXISTS commitments(
    commitmentId TEXT, revision INTEGER, owner TEXT NOT NULL, scope TEXT NOT NULL,
    source TEXT NOT NULL, peer TEXT NOT NULL, goal TEXT NOT NULL, description TEXT NOT NULL,
    deadline INTEGER NOT NULL, withdrawn INTEGER NOT NULL, receipt TEXT UNIQUE NOT NULL,
    PRIMARY KEY(commitmentId,revision)) STRICT;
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
  const rows=(q,...a)=>db.prepare(q).all(...a);
  const get=(q,...a)=>db.prepare(q).get(...a);
  function write(q,...a) {
    if (!db.isTransaction || db.prepare(q).run(...a).changes!==1) throw Error('PERSONAL_EVIDENCE_FENCE');
  }
  const scope=c=>digest([worldInstanceId,c.personaId,c.permissionVersion,c.runtimeGeneration,c.sessionId??'',c.bindingVersion??0]);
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
  function interactions(c) {
    // Only confirmed personal views of addressed, world-shared interactions.
    // A listener never receives the speaker's private command or context.
    return rows(`SELECT h.eventId,h.source,h.occurredAt,h.projection,p.peerId,w.response,f.seq
      FROM cognition_history h JOIN social_event_peers p USING(eventId,personaId)
      JOIN facts f USING(eventId) JOIN world_calls w ON w.receipt_id=f.receiptId
      JOIN inbox i ON i.commitRef=h.commitRef AND i.eventId=h.eventId AND i.recipientRef=h.personaId
      JOIN outbox o ON o.eventId=i.eventId AND o.consumerId=i.consumerId AND o.recipientRef=i.recipientRef AND o.purpose=i.purpose
      WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=''
        AND h.source IN ('social.spoken','invitation.changed') AND h.source=f.kind AND f.schemaVersion=1
        AND o.consumerId='personal' AND o.purpose='memory' AND o.state='confirmed' AND o.permissionVersion=h.permissionVersion
        AND i.filtered=0 AND i.cursor=f.seq ORDER BY h.version DESC LIMIT 8`,worldInstanceId,c.personaId,c.permissionVersion)
      .flatMap(r=>{
        const w=JSON.parse(r.response),i=w.eventIds?.indexOf(r.eventId),evidenceId=w.evidenceIds?.[i];
        if (w.outcome!=='committed' || !evidenceId) return [];
        const description=JSON.parse(r.projection).description;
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
    const sources=interactions(c).map(({sourceRef,source,description,occurredAt})=>({sourceRef,source,description,occurredAt}));
    if (c.privateLifeRecall) sources.push({source:'currentLetter',sourceRef:ref(c,'letter',c.triggerRef)});
    return {habits,sources,relations:relations(c).map(r=>({dimension:r.dimension,polarity:r.polarity,
      text:r.interpretation,uncertain:!!r.uncertain,...(r.uncertain && {priorRef:r.priorRef})})),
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
      if (a.priorRef && !prior) return null;
      return {personal:true,interaction,prior};
    }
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
  return {view,resolve,apply,associate,record,endReading,permits};
}
