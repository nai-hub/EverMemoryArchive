// R17-16 / V-B16,17,28 · S-DET. Only the provider and clock are synthetic.
// Branch a closed installation (including the protection log), never a live DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFileSync,readdirSync,mkdirSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {checkLedger} from '../src/gate.mjs';
import {originalModel} from '../src/town-models.mjs';
import {card,create,data,result,sdk,tool,world} from './ab-fixture.mjs';

const hour=3600,day=24*hour,start=new Date(2026,5,1).getTime()/1000;
const [first,peer,second]=['first','peer','second'].map(modelId=>({...originalModel,provider:'test',modelId,id:`test/${modelId}`}));
const noon=start-12*hour,returnAt=start+7*day;
const wish='想辨认海边的鸟类',temporary='琥珀标本编号',separateWish='整理橙色藏品卡',hope='我期待再合作',doubt='我也担心进度';
const recall=(query,scope='cognitions')=>tool('recall',{query,scope,depth:'deep'});
const change=operation=>({plan})=>tool('rememberIntent',{operation,intentRef:plan.intentions.find(i=>i.text===wish).intentRef});

function branchFrom(base,dir) {
  mkdirSync(dir,{mode:0o700});
  for (const e of readdirSync(base,{withFileTypes:true})) {
    const src=join(base,e.name),dst=join(dir,e.name);
    if (e.isDirectory()) branchFrom(src,dst);
    else {assert.ok(e.isFile());copyFileSync(src,dst);}
  }
}

async function installation(folder,now,initial=[]) {
  let api,w,error;
  const attempts=[...initial],steps={aa:[],bb:[]},outputs=[];
  const config={folder,projectId:'test',automatic:false,clock:()=>now*1000,options:{card,world,models:[first,peer,second],
    sdk:{...sdk,toolCallOutput(args){const event=sdk.toolCallOutput(args);outputs.push(event.payload);return event;}},
    async generate({wire,permit,model}) {
      try {
        assert.ok(permit(Buffer.byteLength(wire)));
        const request=JSON.parse(wire),actor=model.id===peer.id?'bb':'aa';
        const turn=request.sessionId,previous=attempts.at(-1);
        if (previous?.turn===turn) {
          assert.ok(previous.callId);
          assert.deepEqual(request.messages.findLast(m=>m.payload.type==='tool_call_output').payload,outputs.at(-1));
          assert.equal(outputs.at(-1).tool_call_id,previous.callId);
        }
        if (actor==='bb') assert.ok(!wire.includes(hope) && !wire.includes(doubt));
        else assert.ok(!wire.includes(temporary) && !wire.includes(separateWish));
        const step=request.tools.length && steps[actor].shift();
        const value=!request.tools.length?sdk.assistantText(JSON.stringify({coveredRefs:['E01']})):
          typeof step==='function'?step(data(request),request):step||sdk.assistantText('');
        const {name,tool_call_id:callId}=value.payload;
        if (callId) assert.ok(request.tools.some(t=>t.name===name));
        attempts.push({time:now,model:model.id,turn,actor,name,callId});
        return {inputUnits:100,outputUnits:30,value:[value]};
      } catch(e) {error=e;throw e;}
    }}};
  async function req(op,body,scoped=true) {
    const headers={'content-type':'application/json'};
    if (scoped) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const r=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && {requestId:randomUUID(),...body}});
    assert.equal(r.status,200,`${op}: ${r.body.error}`);return r.body;
  }
  const refresh=async()=>{[w]=(await req('worlds',null,false)).worlds;};
  async function boot() {
    const n=attempts.length;
    api=await openUniverse(config);
    await refresh();assert.equal(attempts.length,n);
  }
  async function close() {if (api) await api.close();api=null;}
  async function mode(mode) {
    const {worldInstanceId,scope,revision,runGeneration}=w;
    await req('world/mode',{worldInstanceId,scope,revision,runGeneration,mode},false);await refresh();
    assert.equal(w.mode,mode);
  }
  async function edit(op,body) {await req(op,{version:(await req('state')).version,...body});}
  const route=(id,m)=>edit('settings',{id,chatModel:m.id,lifeModel:m.id,thinking:'low',sharing:false});
  async function letter(id,text='最近过得怎么样？') {
    const {version,people}=await req('state');
    await req('message',{version,room:people.find(p=>p.id===id).session,text,mention:null});
  }
  async function pulse(at,id,...choices) {
    assert.ok(at>=now);now=at;
    if (id) steps[id].push(...choices);
    const offset=outputs.length;
    const batch=await api.pulse();
    // At most two eligible residents. The other one can get the first slot.
    if (id && steps[id].length && !error) batch.push(...await api.pulse());
    if (error) throw error;
    for (const p of batch) {assert.equal(p.status,'fulfilled');assert.notEqual(p.value,'NEEDS_ATTENTION');}
    assert.equal(steps.aa.length+steps.bb.length,0,`${id} at ${now-start}: ${JSON.stringify(batch)}`);
    const visible=outputs.slice(offset).map(o=>JSON.parse(o.output));
    assert.equal(visible.length,choices.length);
    return visible;
  }
  function read(fn) {
    const reg=new DatabaseSync(join(folder,'universe.sqlite'),{readOnly:true});
    const db=new DatabaseSync(join(folder,'worlds',w.worldInstanceId,'town.sqlite'),{readOnly:true});
    try {
      checkLedger(db,reg,w.worldInstanceId);
      const rows=d=>(sql,...args)=>d.prepare(sql).all(...args);
      return fn(rows(db),rows(reg));
    } finally {db.close();reg.close();}
  }
  await boot();
  if (!w) {
    await req('world/create',{presetId:'preset.seaside',version:'1.0.0'},false);await refresh();
    for (const id of ['aa','bb']) await edit('create',create(id));
    await route('bb',peer);
  }
  return {attempts,boot,close,mode,route,letter,pulse,read,
    advance:at=>{assert.ok(at>=now);now=at;}};
}

async function seed(f) {
  const act=async(id,at,...calls)=>{
    await f.letter(id,'近况如何？');return f.pulse(at,id,...calls);
  };
  const [invite]=await act('aa',noon-180,({scene,plan})=>tool('invite',{targetRef:scene.actors[0].actorRef,
    goalRef:scene.place.destinationRef,timeWindow:{startAt:plan.observedAt+12,endAt:plan.observedAt+100,timeZone:'UTC'}}));
  assert.equal(invite.state,'open');
  const [response]=await act('bb',noon-174,({scene})=>tool('respond',{invitationRef:scene.invitations[0].invitationRef,decision:'accept'}));
  assert.equal(response.state,'accepted');
  const [joint]=await act('aa',noon-168,({scene})=>tool('startJoint',{invitationRef:scene.invitations[0].invitationRef}));
  assert.equal(joint.status,'accepted');await f.pulse(noon-60);
  const interpret=(polarity,text)=>({plan})=>tool('rememberIntent',{operation:'interpret',dimension:'trust',polarity,
    uncertain:polarity==='negative',text,sourceRef:plan.sources.find(s=>s.interpretationOnly).sourceRef});
  const choices=await act('aa',noon-48,interpret('positive',hope),interpret('negative',doubt),tool('readChat'));
  assert.deepEqual(choices.map(c=>c.status),['committed','committed','history']);
  await f.pulse(noon);
  const [goal]=await f.pulse(start-4*hour,'aa',tool('rememberIntent',{operation:'create',scope:'personal',text:wish}));
  assert.equal(goal.status,'committed');
  const notes=await f.pulse(start-2*hour,'bb',tool('remember',{operation:'store',kind:'fact',subject:'自己',value:temporary}),
    recall(temporary),tool('remember',{operation:'store',kind:'wish',subject:'自己',value:separateWish}));
  assert.deepEqual(notes.map(r=>r.status),['remembered','recalled','remembered']);
  await f.pulse(start-6);
  const [chat,sleep]=await act('bb',start,tool('readChat'),tool('sleep',{duration:hour}));
  assert.equal(chat.status,'history');
  assert.equal(sleep.status,'accepted');
}

// Check the physical handoff independently of the two durable ledgers. Every
// SDK continuation has its own meter; neither a silent turn nor a read is free.
function verifyCalls(local,attempts) {
  const rows=local(`SELECT g.*,m.model,s.persona,s.source FROM gate_attempt g JOIN gate_model m USING(id)
    JOIN gate_handoff h USING(id) JOIN town_spending s ON s.attemptId=g.id ORDER BY g.seq`);
  assert.equal(local('SELECT count(*) n FROM gate_attempt')[0].n,attempts.length);
  assert.equal(rows.length,attempts.length);
  const calls=local(`SELECT n.*,t.personaId,s.permissionVersion,s.runtimeGeneration,w.origin,w.response,k.result
    FROM native_calls n JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
    LEFT JOIN world_calls w ON n.receiptId=w.receipt_id AND w.payload_digest=n.digest
    LEFT JOIN town_tools k ON k.receipt=n.receiptId AND k.turnId=n.turnId AND k.callId=n.callId`);
  assert.equal(calls.length,attempts.filter(a=>a.callId).length);
  for (const [i,g] of rows.entries()) {
    const {time,actor,model,turn,name,callId}=attempts[i];
    assert.deepEqual([g.opened,g.persona,g.model,g.kind,g.state,g.input_units,g.output_units,g.actual],
      [time*1000,actor,model,'text','settled',100,30,24]);
    assert.ok(g.actual<=g.worst && g.round<=13 && g.eligible===1);
    if (!callId) continue;
    const n=calls.find(r=>r.callId===callId && r.turnId===turn);
    assert.ok(n?.receiptId && n.state==='returned' && n.attemptId===g.id && n.personaId===actor);
    if (name==='readChat') assert.equal(JSON.parse(n.result).status,'history');
    else {
      const o=JSON.parse(n.origin),r=JSON.parse(n.response);
      assert.deepEqual([o.personaId,o.turnId,o.callId,o.name,o.attemptId,o.runtimeGeneration,o.permissionVersion],
        [actor,turn,callId,name,g.id,n.runtimeGeneration,n.permissionVersion]);
      assert.equal(r.receiptId,n.receiptId);
      assert.equal(r.callId,callId);
    }
  }
  assert.deepEqual(local('SELECT 1 FROM gate_attempt GROUP BY root HAVING count(*)>26'),[]);
  return rows.reduce((sum,g)=>sum+g.actual,0);
}

function snapshot(f) {
  return f.read((local,reg)=>{
    const count=table=>local(`SELECT count(*) n FROM ${table}`)[0].n;
    const microUSD=verifyCalls(local,f.attempts);
    const people=local(`SELECT personaId,soulId,generation,profile,revisionId,baselineDigest,permissionVersion,
      runtimeGeneration,toolCatalogVersion,place FROM people JOIN town_presence USING(personaId)
      JOIN town_baselines USING(personaId) JOIN world_actors ON id=personaId WHERE state='PRESENT' ORDER BY personaId`);
    const segments=reg(`SELECT l.* FROM life_segments l JOIN soul_residency r USING(soulId,generation,worldInstanceId)
      WHERE r.state='RESIDENT' AND l.endTick IS NULL ORDER BY l.personaId`);
    assert.deepEqual(people.map(p=>p.personaId),['aa','bb']);
    assert.deepEqual(segments.map(s=>[s.personaId,s.soulId,s.generation]),people.map(p=>[p.personaId,p.soulId,p.generation]));
    assert.equal(reg('SELECT count(*) n FROM life_segments')[0].n,2);
    const [a,b]=people;
    // Same joint activity, two personal endpoints. Only A interpreted hers.
    const ends=local(`SELECT j.personaId,j.activityId,j.endEvidenceId,j.endEventId FROM joint_participants j
      JOIN facts f ON j.endReceiptId=f.receiptId AND j.endEventId=f.eventId
      JOIN social_event_peers p ON p.eventId=f.eventId AND p.personaId=j.personaId AND p.peerId<>j.personaId
      WHERE j.state='completed' AND f.kind='activity.ended' ORDER BY j.personaId`);
    assert.deepEqual(ends.map(e=>e.personaId),['aa','bb']);
    assert.equal(ends[0].activityId,ends[1].activityId);
    assert.notEqual(ends[0].endEvidenceId,ends[1].endEvidenceId);
    assert.equal(count('relationship_evidence'),2);
    assert.equal(count(`personal_interpretations p JOIN native_calls n ON p.receipt=n.receiptId
      WHERE p.owner='aa' AND p.peer='bb' AND n.state='returned'`),2);
    const relations=reg(`SELECT e.soulId,r.body FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
      JOIN memory_grants g USING(soulId,memoryId,revision) WHERE e.category='relation' AND e.status='active' AND g.self=1 ORDER BY e.rowid`);
    assert.deepEqual(relations.map(r=>{
      const x=JSON.parse(r.body);
      assert.ok(r.soulId===a.soulId && x.peerSoul===b.soulId && x.eventId===ends[0].endEventId && x.evidenceId===ends[0].endEvidenceId);
      return x.polarity;
    }),['positive','negative']);
    const goals=reg(`SELECT e.memoryId,e.soulId,e.revision,r.body FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
      JOIN memory_grants g USING(soulId,memoryId,revision) WHERE e.category='goal' AND e.status='active' AND g.self=1`);
    assert.equal(goals.length,1);
    const [{memoryId,soulId,revision,body}]=goals,goal=JSON.parse(body);
    assert.ok(soulId===a.soulId && goal.text===wish && goal.revision===revision);
    assert.equal(local(`SELECT 1 FROM intentions i JOIN facts f USING(receiptId) JOIN native_calls n USING(receiptId)
      WHERE i.receiptId=? AND i.revision=? AND i.personaId='aa' AND f.kind='intent.changed'`,goal.choice.receiptId,revision).length,1);
    assert.deepEqual(reg('SELECT parent FROM memory_revisions WHERE memoryId=? ORDER BY revision',memoryId).map(r=>r.parent),[null,1,2].slice(0,revision));
    for (const table of ['appointments','commitments','reconsider','schedule_index',"turns WHERE state IN ('queued','running')",
      "memory_commands WHERE state='pending'","stimuli WHERE contentRef='plan-due'",'town_moments']) assert.equal(count(table),0,table);

    // Match all live I08 history, not just the entries found by a keyword.
    const history=local(`SELECT h.personaId,h.eventId,h.commitRef,h.source,h.occurredAt,json_extract(h.projection,'$.description.status') status
      FROM cognition_history h JOIN facts f USING(eventId,occurredAt) JOIN inbox i USING(eventId,commitRef)
      JOIN outbox o USING(eventId,consumerId,recipientRef,purpose) WHERE h.source=f.kind AND h.personaId=i.recipientRef
      AND i.filtered=0 AND o.state='confirmed' AND o.consumerId='personal' AND o.purpose='memory' ORDER BY h.eventId,h.personaId`);
    const live=reg(`SELECT l.personaId,i.eventId,i.commitRef FROM memory_entries e JOIN life_segments l USING(soulId,generation)
      JOIN memory_grants g USING(soulId,memoryId,revision) JOIN memory_inbox i ON i.origin=e.origin AND i.eventId=e.sourceId
        AND i.recipientRef=l.personaId AND i.consumerId='personal' AND i.purpose='memory' AND i.filtered=0
      WHERE e.category='history' AND e.status='active' AND g.self=1 ORDER BY i.eventId,l.personaId`);
    // A native read is local to the session; it must not become an I08 world fact.
    const messages=count("cognition_history WHERE source='message.received' AND session<>''");
    assert.equal(messages,count('town_readings'));
    assert.equal(history.length+messages,count('cognition_history'));
    assert.equal(live.length,reg("SELECT count(*) n FROM memory_entries WHERE category='history'")[0].n);
    assert.deepEqual(history.map(h=>[h.personaId,h.eventId,h.commitRef]),live.map(h=>[h.personaId,h.eventId,h.commitRef]));
    for (const end of ends) assert.ok(history.some(h=>h.eventId===end.endEventId && h.personaId===end.personaId && h.status==='completed'));
    const sleep=local(`SELECT m.revision,f.kind,f.occurredAt,m.evidenceId,m.receiptId,g.sourceReceipt,
      json_extract(m.fact,'$.sourceReceipt') upstream FROM mat_effects m JOIN mat_grants g USING(activityId)
      JOIN native_calls n ON n.receiptId=g.sourceReceipt JOIN facts f ON f.eventId=m.eventId AND f.receiptId=m.receiptId ORDER BY m.revision`);
    assert.equal(sleep.length,count('mat_effects'));
    assert.equal(sleep[0].receiptId,sleep[0].sourceReceipt);
    for (const e of sleep.slice(1)) assert.ok(e.evidenceId && e.upstream===sleep[0].receiptId);
    const activity=local('SELECT activityId,action,personaId,stage,status,since,due,progress FROM mat_activities');
    assert.equal(activity.length,1);assert.equal(activity[0].action,'sleep');assert.equal(activity[0].personaId,'bb');
    const notes=reg(`SELECT e.status,e.soulId,e.memoryId FROM memory_entries e WHERE e.category='cognition' ORDER BY e.rowid`);
    assert.equal(notes.length,2);assert.ok(notes.every(n=>n.soulId===b.soulId));
    assert.equal(reg(`SELECT 1 FROM memory_sources WHERE memoryId=? AND dependsOn=?`,notes[1].memoryId,notes[0].memoryId).length,0);
    const merges=reg(`SELECT json_extract(commitRef,'$.result.mergedCount') n FROM memory_receipts WHERE json_valid(commitRef)`);
    // Environment buckets can vary with the generated world ID; never count
    // public weather/spawn records as a resident making a choice.
    const env=count("facts WHERE kind IN ('environment.applied','environment.expired','object.changed')");
    const stats={events:count('facts'),env,plans:count('appointments'),activities:activity.length,effects:sleep.length,
      calls:count('native_calls'),turns:count('turns'),attempts:f.attempts.length,microUSD,history:live.length,
      active:notes.filter(n=>n.status==='active').length,merges:merges.reduce((n,r)=>n+r.n,0),
      jobs:count('cognition_sleep_jobs'),messages:count('town_messages'),inputs:count('town_inputs'),
      unread:local('SELECT sum(unreadCount) n FROM chat_thread_state')[0].n};
    assert.equal(stats.jobs,merges.length);
    assert.equal(stats.jobs,count("cognition_sleep_jobs WHERE status='completed' AND scopesCompleted=1"));
    return {fixed:{people,segments,ends,relations,memoryId,sources:notes.map(n=>n.memoryId),activityId:activity[0].activityId},
      stats,activity:activity[0],sleep,history,revision,status:goal.status,sources:notes.map(n=>n.status),tick:local('SELECT tick FROM world_clock')[0].tick};
  });
}

async function runningDay(f,d) {
  const end=start+d*day;
  if (d===1) {await f.pulse(start+60);await f.pulse(start+66);}
  if (d===4) await f.route('aa',second);
  const choices={
    2:['aa',({scene})=>tool('say',{targetRef:scene.actors[0].actorRef,text:'我想了解斑尾鹬'})],
    3:['aa',change('suspend')],
    5:['bb',recall(temporary),(_,r)=>tool('remember',{operation:'forget',cognitionRef:result(r).memories[0].cognitionRef})],
    6:['aa',change('resume')],
    7:['bb',recall(temporary),recall(separateWish),recall('aa','personal')],
  };
  const [a,b,heard]=await f.pulse(end-12*hour,...(choices[d]??[]));
  if (d===2) assert.equal(a.status,'committed');
  if (d===3 || d===6) assert.equal(a.state,d===3?'suspended':'active');
  if (d===5) assert.deepEqual([a.memories[0].value,b.status],[temporary,'forgotten']);
  if (d===7) {
    assert.deepEqual(a.memories,[]);
    assert.deepEqual(b.memories.map(m=>m.value),[separateWish]);
    assert.ok(heard.memories.some(m=>m.source==='social.spoken' && m.description.status==='heard'));
  }
  await f.pulse(end-12*hour+6);
  await f.pulse(end-1);
}

function verifyDay(s,base,branch,d) {
  const running=branch==='running',awake=running || branch==='closed' && d===8;
  assert.deepEqual(s.fixed,base.fixed);
  assert.equal(s.revision,running && d>=3 ? d>=6?3:2 : 1);
  assert.equal(s.status,s.revision===2?'suspended':'open');
  const expected=(awake?2:0)+Number(running && d>=2)+s.revision-1;
  assert.equal(s.stats.events-s.stats.env,base.stats.events-base.stats.env+expected);
  assert.equal(s.stats.history,base.stats.history+expected+Number(running && d>=2));
  assert.deepEqual(s.sources,running && d>=5?['forgotten','active']:['active','active']);
  assert.equal(s.stats.jobs,Number(running));assert.equal(s.stats.merges,0);
  assert.equal(s.stats.messages,base.stats.messages+Number(d===8));
  assert.equal(s.stats.inputs,base.stats.inputs+Number(d===8));
  assert.equal(s.stats.unread,0);
  assert.deepEqual(s.sleep.map(e=>[e.revision,e.kind,e.occurredAt-start]),
    [[1,'activity.started',0],[2,'activity.progressed',30],[3,'activity.ended',hour+30]].slice(0,awake?3:1));
  assert.deepEqual([s.activity.stage,s.activity.progress,s.activity.status],awake?['awake',hour,'completed']:['preparing',0,'active']);
  const speech=s.history.filter(h=>h.source==='social.spoken');
  assert.deepEqual(speech.map(h=>[h.personaId,h.status]),running && d>=2?[['aa','committed'],['bb','heard']]:[]);
  if (speech.length) assert.equal(speech[0].eventId,speech[1].eventId);
  if (!running) {
    const newHistory=s.history.filter(h=>!base.history.some(old=>old.commitRef===h.commitRef));
    assert.deepEqual(newHistory.sort((a,b)=>a.occurredAt-b.occurredAt).map(h=>[h.personaId,h.source,h.occurredAt-start]),
      awake?[['bb','activity.progressed',30],['bb','activity.ended',hour+30]]:[]);
  }
}

test('R17-16 · seven days away, world paused, service closed; one ordinary letter on day eight',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-week-'));
  t.after(()=>tmp.remove());
  const folder=join(tmp.path,'seed'),original=await installation(folder,noon-200);
  let base;
  try {await seed(original);base=snapshot(original);} finally {await original.close();}
  t.diagnostic(`S-DET baseline ${JSON.stringify(base.stats)}`);
  for (const branch of ['running','paused','closed']) await t.test(branch,async t=>{
    const dir=join(tmp.path,branch);
    branchFrom(folder,dir);
    const f=await installation(dir,start,original.attempts);
    t.after(f.close);
    assert.deepEqual(snapshot(f),base);
    if (branch==='paused') await f.mode('paused');
    if (branch==='closed') await f.close();
    let previous=base.stats;
    function report(d,s) {
      verifyDay(s,base,branch,d);
      const delta=Object.fromEntries(Object.keys(previous).filter(k=>previous[k]!==s.stats[k]).map(k=>[k,s.stats[k]-previous[k]]));
      t.diagnostic(`D${d} goal v${s.revision} ${s.status} Δ ${JSON.stringify(delta)}`);
      previous=s.stats;
    }
    for (let d=1;d<=7;d++) {
      if (branch==='closed') f.advance(start+d*day);
      if (branch==='paused') await f.pulse(start+d*day);
      if (branch==='running') await runningDay(f,d);
      const s=snapshot(f);
      if (branch!=='running') assert.deepEqual(s,base);
      else {
        assert.equal(s.tick,start+d*day-1);
        if (d===4) {
          assert.ok(s.stats.attempts>previous.attempts);
          for (const k of ['calls','effects','history','plans']) assert.equal(s.stats[k],previous[k]);
          const quiet=f.attempts.slice(previous.attempts).find(a=>a.model===second.id && !a.callId);
          assert.ok(quiet);
          f.read(local=>assert.equal(local(`SELECT 1 FROM turns JOIN stimuli USING(wakeId) WHERE turnId=?
            AND turns.personaId='aa' AND state='silent' AND contentRef='initiative'`,quiet.turn).length,1));
        }
      }
      report(d,s);
    }
    if (branch==='closed') {
      await f.boot();
      assert.deepEqual(snapshot(f),base);
    }
    if (branch==='paused') await f.mode('normal');
    if (branch!=='running') {
      await f.pulse(returnAt);await f.pulse(returnAt);
      const recovered=snapshot(f);
      assert.equal(recovered.tick,branch==='closed'?returnAt:start);
      assert.equal(recovered.stats.history,base.stats.history+(branch==='closed'?2:0));
      for (const k of ['attempts','microUSD','turns','calls','messages','inputs','jobs']) assert.equal(recovered.stats[k],base.stats[k]);
    }
    f.advance(returnAt);
    const before=f.attempts.length;
    await f.letter('aa');
    const [chat,answer]=await f.pulse(returnAt+6,'aa',({plan})=>{
      assert.deepEqual(plan.relations.map(r=>r.text).sort(),[hope,doubt].sort());
      return tool('readChat',{limit:1});
    },recall('bb','personal'));
    assert.equal(chat.status,'history');
    assert.ok(chat.entries.some(e=>e.text==='最近过得怎么样？'));
    assert.ok(answer.memories.some(m=>m.source==='invitation.changed'));
    assert.equal(answer.memories.some(m=>m.source==='social.spoken' && m.description.status==='committed'),branch==='running');
    const letter=f.attempts.slice(before);
    assert.equal(letter.length,3);
    assert.ok(letter.every(a=>a.turn===letter[0].turn && a.model===(branch==='running'?second:first).id));
    f.read(local=>assert.equal(local(`SELECT 1 FROM town_inputs i JOIN town_messages m USING(seq) JOIN town_readings r USING(turnId,seq)
      JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId) WHERE i.turnId=? AND m.at=? AND m.sender IS NULL
      AND t.personaId='aa' AND t.state='silent' AND s.contentRef='letter:'||m.seq`,letter[0].turn,returnAt).length,1));
    const s=snapshot(f);
    report(8,s);
    t.diagnostic(`D8 recall slots ${answer.memories.length}, total ${JSON.stringify(s.stats)}`);
  });
});
