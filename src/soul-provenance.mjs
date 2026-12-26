// P03/P07/P08, I03/I05. A sessionless wake is not an authorization to
// export everything seen later in a turn. Store only the input class, never
// the conversation, a tool argument, message body or a temporary reference.
import {digest,sessionKey} from './runtime.mjs';

// Same route as town-room. A room name alone is not a session, especially
// when the incoming turn belongs to an external account or group.
export function townSession(room,bindingVersion) {
  return sessionKey({channelPluginId:'ema-town',accountRef:'local',ownerId:'owner',
    scope:room==='public'?'public':'private',externalConversationRef:room,
    audienceRef:room==='public'?'members':'owner',bindingVersion});
}

export function focusedInbox(c,rows) {
  return rows.map(row=>{
    if (c.sessionId && row.room && c.sessionId===townSession(row.room,c.bindingVersion)) return row;
    const {recentMessages,...metadata}=row;
    return {...metadata,inFocusWindow:false};
  });
}

// One SDK session retains its entire tool history. Intersect audiences as
// originals enter it; never treat personal beliefs or a reminder as originals.
export function turnDisclosure(c,channel,view) {
  let ownerSession=c.privateLifeRecall ? c.sessionId : null;
  let audience; // undefined: unrestricted, null: no common recipient
  function narrow(key) {
    if (!key || (audience!==undefined && audience!==key)) audience=null;
    else audience=key;
  }
  const restrictSession=()=>narrow(c.sessionId);
  const roomKey=room=>room && townSession(room,c.permissionVersion);
  if (channel?.scope==='group' || (channel?.scope==='private' &&
      (!c.privateLifeRecall || !c.chatV4 || channel.inFocusWindow || channel.prior?.length))) restrictSession();
  for (const row of view.chatInbox??[]) {
    if (row.room!=='public' && row.recentMessages?.length) narrow(roomKey(row.room));
  }
  function material(item) {
    if (item.category==='cognition' || item.source==='persona_cognitions') return;
    if (item.category==='note' || item.source==='town_notes') {
      narrow(item.audience==='owner' ? ownerSession : null);
    } else if (item.scope==='session' && !c.isPublicRoom) restrictSession();
  }
  for (const item of view.memories??[]) material(item);
  function returned(name,value) {
    if (value?.status==='rejected') return;
    if (name==='readChat' && value?.status==='history' && value.entries?.length!==0) {
      // The town port only returns the bound owner's room for readChat.
      ownerSession=value.room!=='public' && roomKey(value.room);
      narrow(ownerSession);
    } else if (name==='notebook' && value?.status==='notes') {
      for (const note of value.entries) material({category:'note',audience:note.audience});
    } else if (name==='recall' && value?.status==='recalled') {
      for (const item of [...value.memories,...(value.associatedMemories??[])]) material(item);
    } else if (name==='readMoments' && value?.entries?.length) narrow(null);
  }
  function allows({name,args}) {
    if (audience===undefined) return true;
    if (name==='sendChat') return !!audience && audience===roomKey(args?.room);
    if (name==='notebook' && args?.audience==='owner') return !!audience && audience===ownerSession;
    return !['say','compose','share'].includes(name) && !(name==='invite' && args?.text);
  }
  return {returned,allows,material,canReply:()=>audience===undefined || (!!audience && audience===c.sessionId)};
}

export function portableTurn(db,turnId) {
  if (!turnId) return false;
  try {
    const w=db.prepare(`SELECT w.* FROM soul_turn_inputs i
      JOIN turns t ON t.turnId=i.turnId AND t.wakeId=i.wakeId AND t.personaId=i.personaId
      JOIN stimuli s ON s.wakeId=t.wakeId AND s.personaId=t.personaId AND s.permissionVersion=i.permissionVersion
      JOIN wake_scope w ON w.wakeId=t.wakeId
      WHERE i.turnId=? AND i.portable=1 AND i.restrictedBy IS NULL AND w.sessionId IS NULL
        AND w.bindingVersion IS NULL AND w.reminderId IS NULL`).get(turnId);
    return !!w && db.prepare('SELECT proof FROM scope_proof WHERE wakeId=?').get(w.wakeId)?.proof===digest(w);
  } catch { return false; } // Unknown turn, unavailable evidence or a pre-ledger record.
}

// These are structured fields of trusted scene/tool projections, not a
// search of prose. Notes can appear on fixtures, in books and inside items.
function includesNotes(value) {
  if (!value || typeof value!=='object') return false;
  if (value.notes?.length || value.bulletins?.length) return true;
  return Object.values(value).some(includesNotes);
}
const physical=new Set(['observe','inspect','move','take','put','use','open','close','eat','drink','sleep',
  'read','rest','focus','controlActivity','startJoint','leaveJoint','say','invite','respond','changePlan',
  'rememberIntent','declineReply']);
// A deduplication or forget receipt can disclose the old local value.
const asserted = r=>r?.status==='remembered' || (r?.status==='revised' && !r.targetHint);

// The projection and its pages retain object identity up to the input
// boundary. No internal id or authority is serialized into the prompt.
const planInputs=new WeakMap();
export function planInput(item,source) {
  if (source) planInputs.set(item,source);
  return item;
}
export function planSources(plan) {
  return ['intentions','items','goalHistory','commitments','relations'].flatMap(key=>
    (plan?.[key]??[]).map(item=>planInputs.get(item)).filter(Boolean));
}
const unproven=items=>items?.some(item=>!planInputs.get(item)?.independent);

// Keep only structured references to inputs actually admitted to this turn.
export function turnSources(db,turnId,rows=[]) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const add=db.prepare(`INSERT OR IGNORE INTO soul_turn_sources VALUES(?,?,?,?,?)`);
  for (const row of rows) if (row) add.run(turnId,row.memoryId,row.origin,row.category,row.sourceId);
  return db.prepare('SELECT memoryId,origin,category,sourceId FROM soul_turn_sources WHERE turnId=?').all(turnId);
}

export function soulProvenance(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS soul_turn_inputs(
    turnId TEXT PRIMARY KEY REFERENCES turns,personaId TEXT NOT NULL,wakeId TEXT NOT NULL,
    permissionVersion INTEGER NOT NULL,portable INTEGER NOT NULL CHECK(portable IN (0,1)),
    restrictedBy TEXT) STRICT;
    CREATE TABLE IF NOT EXISTS soul_recall_proofs(
      turnId TEXT NOT NULL REFERENCES turns,callId TEXT NOT NULL,fingerprint TEXT NOT NULL,
      PRIMARY KEY(turnId,callId)) STRICT;
    CREATE TABLE IF NOT EXISTS soul_turn_grants(
      turnId TEXT NOT NULL REFERENCES turns,memoryId TEXT NOT NULL,revision INTEGER NOT NULL,
      category TEXT NOT NULL,PRIMARY KEY(turnId,memoryId)) STRICT;
    CREATE TABLE IF NOT EXISTS soul_turn_sources(
      turnId TEXT NOT NULL REFERENCES turns,memoryId TEXT NOT NULL,origin TEXT NOT NULL,
      category TEXT NOT NULL,sourceId TEXT NOT NULL,PRIMARY KEY(turnId,memoryId)) STRICT`);
  const beginRow=db.prepare(`INSERT INTO soul_turn_inputs VALUES(?,?,?,?,?,?)
    ON CONFLICT(turnId) DO UPDATE SET portable=0,restrictedBy='repeat'`);
  const restrict=db.prepare(`UPDATE soul_turn_inputs SET portable=0,restrictedBy=? WHERE turnId=? AND portable=1`);
  function begin(c,view,channel,restrictedMemory=Object.keys(view.memoryCues??{}).length>0) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const reason=c.sessionId || c.bindingVersion || c.privateLifeRecall || channel?.background!==true ||
        channel.portableBackground!==true || channel.scope || channel.identity || channel.prior?.length ? 'channel'
      : channel.inFocusWindow || !Array.isArray(view.chatInbox) ||
        view.chatInbox.some(row=>row.inFocusWindow || row.recentMessages?.length) ? 'focus'
      : !view.scene || includesNotes(view.scene) || includesNotes(view.sceneChanges) || includesNotes(view.life) ? 'scene'
      : !view.plan || unproven(view.plan.intentions) || view.plan.commitments?.length || unproven(view.plan.goalHistory) ||
        view.plan.relations?.length || view.plan.items?.length || view.plan.sources?.some(r=>
          r.source==='currentLetter' || r.description?.text) ? 'plan'
      : restrictedMemory || !view.memoryCues || view.memories?.length ? 'memory' : null;
    if (beginRow.run(c.turnId,c.personaId,c.triggerRef,c.permissionVersion,Number(!reason),reason).changes!==1) {
      throw Error('INPUT_PROVENANCE_FENCE');
    }
  }
  function returned(c,name,value) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    // A rejected call carries no content. Successful reads, including
    // notebook review and unclassified future tools, narrow permanently.
    if (value?.status==='rejected' && Object.keys(value).every(key=>key==='status' || key==='reasonCode')) return;
    if (name==='recall' && c.callId && db.prepare(`SELECT 1 FROM soul_recall_proofs
      WHERE turnId=? AND callId=? AND fingerprint=?`).get(c.turnId,c.callId,digest(value))) return;
    if (name==='notebook' && value?.status==='saved') return;
    if (name==='remember' && (asserted(value) || (value?.status==='batch' && value.results?.every(asserted)))) return;
    if (physical.has(name) && value && !includesNotes(value)) return;
    restrict.run(name??'unknown',c.turnId);
  }
  return {begin,returned};
}
