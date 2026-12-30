import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHarborLife} from '../src/harbor-life.mjs';
import {openCore} from '../src/core.mjs';
import {openStore} from '../src/store.mjs';
import {isolatedPlayer} from '../src/player.mjs';
import {legacyPenguinPolicy} from '../src/gate.mjs';
import {labWorld,home} from '../scripts/resident-lab.mjs';
import {sdk,tool,data,result} from './ab-fixture.mjs';

// Real Penguin SDK, I04 live-policy accounting and I05–08. Only the selected
// model and its provider events are synthetic. No account or network access.
const ids={projectId:'ema-resident-lab',worldInstanceId:'coast-fixture'};
const model={id:'demo/harbor',provider:'demo',modelId:'harbor',thinking:['low'],
  contextWindow:131072,inputPrice:142857,outputPrice:285714};
function isolated(t) {
  const dir=mkdtempSync(join(tmpdir(),'ema-harbor-life-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'trial.sqlite');
}
function setup(t,{file=isolated(t),clockStart=1000,price=model.inputPrice,generate}={}) {
  let time=clockStart,trusted=true;
  const clock=()=>time;
  // Reuse the exact six-place resident seed. No synthetic gate attempts are
  // made during initialization. The live adapter gets its own fresh writer.
  labWorld({coast:true,clock,file}).core.close();
  const store=openStore({...ids,file,clock});
  const one=(sql,...args)=>store.db.prepare(sql).get(...args);
  const requests=[],replies=[],routes=[];
  const life=createHarborLife({store,sdk,model:{...model,inputPrice:price},authorized:()=>trusted,
    generate:generate??(async req=>{
      routes.push([req.route,req.maxRetries,req.fallback,req.model.id]);
      assert.equal(req.permit(Buffer.byteLength(req.wire)),true);
      const input=JSON.parse(req.wire);
      requests.push(input);
      const value=await replies.shift()?.(input)??sdk.assistantText('');
      return {value:Array.isArray(value)?value:[value],inputUnits:1000,outputUnits:100};
    })});
  const authority={...ids,purpose:'resident',subject:'local-player',session:randomUUID(),
    runGeneration:1,permissionVersion:1,writable:true,mode:'running',expires:time+3600000};
  const core=openCore({...ids,store,residentLab:true,residentPresent:source=>player.presentAt(source),...life.options});
  const player=isolatedPlayer(store,{...home,coast:true,authorize:()=>authority,
    allowLife:life.active,publishResident:core.publishResident});
  const close=async()=>{await life.close();core.close();};
  t.after(close);
  const act=(ref,text)=>player.act({ref,text,requestId:randomUUID()});
  const start=()=>life.start({confirmed:true,player});
  const join=()=>act(player.state().join);
  const leave=()=>act(player.state().leave);
  function terrace() {
    join();
    if (player.state().place.id==='home') {
      act(player.state().exits.find(p=>p.id==='terrace').ref);
      core.advance(one('SELECT tick FROM world_clock').tick+2);
      player.settle();
    }
  }
  function say(text) {
    const request={ref:player.state().listeners.find(p=>p.name==='缪缪').ref,text,requestId:randomUUID()};
    const receipt=player.act(request);
    assert.deepEqual(receipt,player.act(request));
    return receipt;
  }
  function pulse() {core.drain();return life.pulse(core);}
  return {store,core,life,player,start,join,leave,terrace,say,one,authority,requests,replies,routes,
    pulse,close,file,elapse:ms=>{time+=ms;},trust:value=>{trusted=value;}};
}

test('harbor · disk, isolated world, selected model, SDK, boot lease, trusted host and positive consent required',async t=>{
  const opts={sdk,model,generate:assert.fail,authorized:()=>true};
  for (const overrides of [{file:':memory:'},{worldInstanceId:'other'},{projectId:'production'}]) {
    const store=openStore({...ids,file:isolated(t),...overrides});
    assert.throws(()=>createHarborLife({...opts,store}),/FORBIDDEN/);
    store.close();
  }
  const store=openStore({...ids,file:isolated(t)});
  for (const change of [{model:undefined},{model:{...model,extra:1}},{sdk:null},{generate:null},{authorized:null}]) {
    assert.throws(()=>createHarborLife({...opts,store,...change}),/FORBIDDEN/);
  }
  store.close();
  assert.throws(()=>openCore({...ids,file:':memory:',residentLab:true,policy:legacyPenguinPolicy}),/FORBIDDEN/);
  const f=setup(t);
  assert.throws(f.start,/FORBIDDEN/);
  f.terrace();
  assert.throws(()=>f.life.start({confirmed:false,player:f.player}),/FORBIDDEN/);
  assert.throws(()=>f.life.start({confirmed:true,player:{state:()=>({present:true})}}),/FORBIDDEN/);
  f.trust(false);assert.throws(f.start,/FORBIDDEN/);f.trust(true);
  assert.match(f.say('清晨好。').message,/未接模型/);
  f.elapse(20000);await f.pulse();
  assert.equal(f.start().active,true);
  assert.throws(f.start,/FORBIDDEN/);
  await f.pulse();
  assert.equal(f.requests.length,0);
  assert.equal(f.one('SELECT count(*) n FROM turns').n,0);
  assert.equal((await f.core.run('sage',opts)).outcome,'CAPABILITY_UNAVAILABLE');
});

test('harbor · directed speech, personal hearing, native say, actor receipt and current resident hearing',async t=>{
  const f=setup(t);f.terrace();f.start();
  const question='今天海边潮水退了吗？',answer='我也想去看一眼。';
  const receipt=f.say(question);
  assert.equal(receipt.status,'committed');
  assert.doesNotMatch(receipt.message,/未接模型|已回复/);
  f.say('我带了一个小桶。');
  assert.equal(f.requests.length,0);
  f.replies.push(input=>tool('say',{targetRef:data(input).scene.residents[0].targetRef,text:answer},'coast-say'));
  await f.pulse();
  assert.equal(f.requests.length,2,JSON.stringify(f.life.status()));
  assert.deepEqual(f.routes,Array(2).fill(['penguin',0,false,model.id]));
  const heard=data(f.requests[0]).memories.filter(m=>m.source==='social.spoken');
  assert.deepEqual(heard.map(m=>m.description.text).sort(),[question,'我带了一个小桶。'].sort());
  assert.ok(heard.every(m=>m.category==='reported' && m.description.directed && m.description.speaker==='居民'));
  assert.doesNotMatch(JSON.stringify(f.requests),/local-player|resident-[a-f0-9]{8}-|speechHash|player_binding/);
  assert.deepEqual(result(f.requests[1]),{status:'committed',action:'say',place:'海景露台',target:'居民',text:answer});
  const row=f.one(`SELECT w.response,h.eventId FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
    JOIN social_speeches s ON s.receiptId=n.receiptId JOIN player_heard h ON h.eventId=s.eventId
    JOIN gate_attempt g ON n.attemptId=g.id JOIN gate_handoff a ON g.id=a.id JOIN gate_model m ON m.id=g.id
    WHERE n.callId='coast-say' AND n.state='returned' AND g.state='settled' AND g.eligible=1 AND m.model=?`,model.id);
  assert.deepEqual(JSON.parse(row.response).eventIds,[row.eventId]);
  assert.deepEqual(f.player.state().heard,[{name:'缪缪',text:answer,validForMs:30000}]);
  await f.pulse();assert.equal(f.requests.length,2);
  assert.equal(f.core.memories('sage').filter(m=>m.description.action==='say').length,1);
  assert.equal(f.life.status().microUSD,2*(143+29));
  f.elapse(30000);assert.deepEqual(f.player.state().heard,[]);
});

test('harbor · no player speech needed for a native move, observable next decision and rest',async t=>{
  const f=setup(t);f.terrace();f.start();
  f.elapse(14999);await f.pulse();assert.equal(f.requests.length,0);
  f.elapse(1);
  f.replies.push(input=>tool('move',{destinationRef:data(input).scene.destinations.find(d=>d.name==='灯塔广场').destinationRef}),
    ()=>tool('rest',{duration:60}));
  await f.pulse();
  assert.equal(f.requests.length,2,JSON.stringify(f.life.status()));
  assert.equal(result(f.requests[1]).to,'灯塔广场');
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='sage'").place,'square');
  assert.equal(f.one("SELECT status FROM mat_activities WHERE personaId='sage' AND action='rest'").status,'active');
  assert.equal(f.player.state().listeners.length,0);
  f.elapse(75000);await f.pulse();
  assert.equal(f.requests.length,3);
  assert.deepEqual(data(f.requests[2]).scene.actors.map(a=>[a.name,a.posture]),[['缪缪','rest']]);
  await f.pulse();assert.equal(f.requests.length,3);
});

test('harbor · a blank choice is silent, text is not a command, and scopes never include external communication',async t=>{
  const f=setup(t);f.terrace();f.start();
  f.say('我们一起去看潮水吗？');
  await f.pulse();
  assert.equal(f.one('SELECT state FROM turns').state,'silent');
  f.elapse(6000);f.say('我再等等。');
  f.replies.push(()=>sdk.assistantText('我已经说了「去广场」，也把风铃送出去了。'));
  await f.pulse();await f.pulse();
  assert.equal(f.requests.length,2);
  for (const input of f.requests) {
    assert.deepEqual(input.tools.map(t=>t.name).sort(),['listen','move','observe','rest','say']);
  }
  assert.equal(f.one('SELECT count(*) n FROM native_calls').n,0);
  assert.equal(f.one("SELECT count(*) n FROM social_speeches WHERE speakerId='sage'").n,0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='sage'").place,'terrace');
  assert.deepEqual(f.player.state().heard,[]);
});

test('harbor · role-to-role interaction derives from an independent root and never implies player hearing',async t=>{
  const f=setup(t);f.join();f.start();
  const moveToSquare=input=>tool('move',{destinationRef:data(input).scene.destinations.find(d=>d.name==='灯塔广场').destinationRef});
  const ask='有人看见海鸥了吗？';
  f.replies.push(moveToSquare,input=>tool('say',{text:ask,targetRef:result(input).scene.actors[0].actorRef}));
  f.elapse(15000);await f.pulse();await f.pulse();
  assert.equal(f.requests.length,3,JSON.stringify(f.life.status()));
  assert.ok(data(f.requests[2]).memories.some(m=>m.description.text===ask && m.description.directed));
  assert.equal(f.one('SELECT count(DISTINCT root) n FROM gate_attempt').n,1);
  assert.equal(f.one("SELECT count(*) n FROM turns WHERE personaId='star' AND parentTaskRef IS NOT NULL").n,1);
  assert.deepEqual(f.player.state().heard,[]);
  await f.pulse();assert.equal(f.requests.length,3);
});

for (const revoke of ['stop','leave','rejoin','expired','host','session','permission','role']) {
  test('harbor · in-flight '+revoke+' settles the meter without dispatching or retrying',async t=>{
    const f=setup(t);f.terrace();f.start();f.say('天晴了吗？');
    f.replies.push(()=>{
      if (revoke==='stop') f.life.stop();
      if (revoke==='leave' || revoke==='rejoin') f.leave();
      if (revoke==='rejoin') f.join();
      if (revoke==='expired') f.elapse(180000);
      if (revoke==='host') f.trust(false);
      if (revoke==='session') f.authority.session=randomUUID();
      if (revoke==='permission') f.authority.permissionVersion++;
      if (revoke==='role') f.core.rotate('sage',1,{enabled:false,tools:[]});
      return tool('say',{text:'过期内容。'});
    });
    await f.pulse();
    assert.equal(f.life.status().active,false);
    assert.deepEqual({...f.one('SELECT state,eligible,reason FROM gate_attempt')},{state:'settled',eligible:0,reason:'stale'});
    assert.equal(f.one('SELECT count(*) n FROM native_calls').n,0);
    assert.equal(f.one("SELECT count(*) n FROM turns WHERE state IN ('running','queued')").n,0);
    f.trust(true);f.elapse(60000);await f.pulse();
    assert.equal(f.requests.length,1);
  });
}

test('harbor · concurrent pulses share one turn; shutdown denies a late worker permit and waits for it',async t=>{
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  let permit,settled=false,calls=0;
  const f=setup(t,{generate:async req=>{
    calls++;started.resolve();await finish.promise;
    permit=req.permit(Buffer.byteLength(req.wire));
    throw Error('NO_HANDOFF');
  }});
  f.terrace();f.start();f.say('还在吗？');
  const running=Promise.all(Array.from({length:8},()=>f.pulse()));
  await started.promise;
  const closing=f.life.close().then(()=>settled=true);
  assert.equal(f.life.status().active,false);assert.equal(settled,false);
  assert.throws(f.start,/FORBIDDEN/);
  finish.resolve();await running;await closing;
  assert.equal(calls,1);assert.equal(permit,false);assert.equal(settled,true);
  assert.equal(f.one('SELECT state FROM gate_attempt').state,'released');
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,0);
});

test('harbor · provider handoff uncertainty is terminal even after a restart',async t=>{
  const f=setup(t,{generate:async req=>{
    if (req.permit(Buffer.byteLength(req.wire))) throw Error('TRANSPORT');
  }});
  f.terrace();f.start();f.say('还有信号吗？');
  await f.pulse();assert.equal(f.life.status().reason,'failed');
  assert.equal(f.one('SELECT state FROM gate_attempt').state,'unknown');
  assert.ok(f.life.status().microUSD>0);
  await f.close();
  const again=setup(t,{file:f.file});
  again.terrace();assert.equal(again.start().reason,'failed');
  again.elapse(15000);await again.pulse();
  assert.equal(again.requests.length,0);
  assert.equal(again.one('SELECT count(*) n FROM gate_attempt').n,1);
});

test('harbor · reboot discards consent, old stimuli and pending hearings while preserving the original experience',async t=>{
  const f=setup(t);f.terrace();f.start();f.say('原来在这里。');
  f.core.drain();
  assert.equal(f.core.dispatchResidentWakes().signaled,1);
  assert.equal(f.one("SELECT count(*) n FROM turns WHERE state='queued'").n,1);
  f.core.close(); // Abrupt exit, without waiting for life.close() to retire the queue.
  const again=setup(t,{file:f.file,clockStart:2000});
  assert.equal(again.life.status().active,false);
  assert.equal(again.player.state().present,false);
  assert.throws(again.start,/FORBIDDEN/);
  again.terrace();await again.pulse();
  again.start();await again.pulse();
  assert.equal(again.requests.length,0);
  assert.equal(again.one('SELECT state FROM turns').state,'STALE_VERSION');
  assert.ok(again.core.memories('sage').some(m=>m.description.text==='原来在这里。'));
  again.elapse(15000);await again.pulse();
  assert.equal(again.requests.length,1);
  assert.equal(again.one("SELECT count(*) n FROM turns t JOIN stimuli s USING(wakeId) WHERE t.state='silent' AND s.contentRef='initiative'").n,1);
});

test('harbor · both initial quote and the final Penguin body resize respect the consent price cap',async t=>{
  for (const price of [50000000,1500000]) {
    let calls=0,allowed;
    const f=setup(t,{price,generate:async req=>{
      calls++;
      allowed=req.permit(120000);
      throw Error('BODY_TOO_LARGE');
    }});
    f.join();f.start();f.elapse(15000);await f.pulse();
    assert.equal(f.life.status().reason,'budget');
    assert.equal(calls,price===50000000?0:1);
    if (calls) assert.equal(allowed,false);
    assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,0);
    assert.equal(f.life.status().microUSD,0);
  }
});

test('harbor · no more than 12 attempts per grant across midnight, then explicit consent and no catch-up',async t=>{
  const f=setup(t,{clockStart:86400000-31000});f.terrace();
  const initial=f.start();
  assert.equal(initial.budget,100000);assert.equal(initial.remainingMs,180000);
  for (let i=0;i<12;i++) {
    f.elapse(6000);
    f.say('还在露台吗？');
    await f.pulse();
  }
  assert.equal(f.requests.length,12);
  assert.equal(f.one('SELECT count(DISTINCT bucket) n FROM gate_attempt').n,2);
  assert.equal(f.life.status().reason,'budget');
  assert.equal(f.life.status().attempts,12);
  f.elapse(6000);f.say('这句话不会继续唤醒。');await f.pulse();
  assert.equal(f.requests.length,12);
  f.start();await f.pulse();
  assert.equal(f.requests.length,12);
  assert.equal(f.life.status().attempts,0);
  f.elapse(180000);await f.pulse();
  assert.equal(f.life.status().reason,'expired');
  assert.equal(f.requests.length,12);
});

test('harbor · UTC daily ceiling remains durable across fresh consents and reopens',async t=>{
  const file=isolated(t);
  for (let i=0;i<3;i++) {
    const f=setup(t,{file,clockStart:1000+i*100000});f.terrace();f.start();
    for (let k=0;k<12;k++) {
      f.elapse(6000);f.say('你好。');await f.pulse();
    }
    assert.equal(f.life.status().reason,'budget');
    // The existing background runner leaves the final text-only slot unused.
    assert.equal(f.requests.length,i===2?11:12);
    await f.close();
  }
  const f=setup(t,{file,clockStart:301000});f.terrace();
  assert.equal(f.start().reason,'budget');
  f.elapse(15000);await f.pulse();
  assert.equal(f.requests.length,0);
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,35);
});

test('harbor · 101 statements in a single hearing window preserve all sources and coalesce across pages',async t=>{
  const f=setup(t);f.terrace();f.start();
  for (let i=0;i<101;i++) f.say('海边的一句话'+i);
  for (let i=0;i<10;i++) await f.pulse();
  assert.equal(f.one("SELECT count(*) n FROM social_speeches").n,101);
  assert.equal(f.one("SELECT count(*) n FROM social_wakes").n,101);
  assert.equal(f.one("SELECT count(*) n FROM social_wakes WHERE outcome='queued'").n,1);
  assert.equal(f.one("SELECT count(*) n FROM turns").n,1);
  assert.equal(f.requests.length,1);
});

test('harbor · losing host authority at the final I07 write rolls back the move and its publication',async t=>{
  const f=setup(t);f.terrace();f.start();
  f.store.db.function('withdraw_harbor',()=>{f.trust(false);return 1;});
  f.store.tx(db=>db.exec(`CREATE TEMP TRIGGER revoke_at_commit AFTER INSERT ON world_calls
    BEGIN SELECT withdraw_harbor(); END`));
  f.replies.push(input=>tool('move',{destinationRef:data(input).scene.destinations.find(d=>d.name==='灯塔广场').destinationRef}));
  f.elapse(15000);await f.pulse();
  assert.equal(f.life.status().active,false);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='sage'").place,'terrace');
  for (const table of ['world_calls','world_effects','facts']) assert.equal(f.one('SELECT count(*) n FROM '+table).n,0,table);
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,1);
  assert.equal(f.one("SELECT count(*) n FROM native_calls WHERE state='pending'").n,0);
});

test('harbor · model cannot add a chat, player action or transfer tool to a locked profile',async t=>{
  const f=setup(t);f.join();f.start();
  f.replies.push(()=>tool('sendChat',{text:'越权消息'}),()=>tool('handoff',{ref:'fake'}));
  f.elapse(15000);await f.pulse();
  assert.equal(f.requests.length,2);
  assert.equal(result(f.requests[1]).reasonCode,'CAPABILITY_UNAVAILABLE');
  assert.equal(f.one("SELECT count(*) n FROM native_calls WHERE state='CAPABILITY_UNAVAILABLE'").n,2);
  assert.equal(f.one('SELECT count(*) n FROM world_calls').n,0);
  assert.equal(f.one('SELECT count(*) n FROM social_speeches').n,0);
});
