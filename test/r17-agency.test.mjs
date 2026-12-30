import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {digest,runtime} from '../src/runtime.mjs';
import {cognition} from '../src/cognition.mjs';
import {perceptionCatalogVersion,perceptionTownTools} from '../src/tool-catalog.mjs';
import {setup,tool,data,sdk,result} from './ab-fixture.mjs';

// P03/07/08: synthetic frozen I08 views; actual I07 delivery is covered in R15-06.
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'r17-agency-'));
  const options={file:join(dir,'agency.sqlite'),worldInstanceId:'bay',projectId:'agency',clock:()=>1000000};
  const peers=new Map();
  const f={};
  function open() {
    const store=openStore(options),people=runtime(store);
    const memory=cognition({...store,person:people.person,clock:()=>1000,relationPeer:(id,owner)=>peers.get(`${id}/${owner}`)});
    Object.assign(f,store,{memory,people});
  }
  open();
  t.after(()=>{f.close();rmSync(dir,{recursive:true,force:true});});
  for (const personaId of ['aa','bb']) f.people.register({personaId,profile:personaId,tools:perceptionTownTools,catalogVersion:perceptionCatalogVersion});
  f.restart=()=>{f.close();open();};
  f.view=(owner,peer)=>f.memory.relationView(context(owner),peer);
  f.receive=(personaId,eventId,source,description,peer)=>{
    if (peer) peers.set(`${eventId}/${personaId}`,peer);
    f.tx(()=>f.memory.ingest({personaId,permissionVersion:1,eventId,source,description,occurredAt:1000,commitRef:`${eventId}-${personaId}`}));
  };
  return f;
}
const context=personaId=>({worldInstanceId:'bay',personaId,permissionVersion:1,runtimeGeneration:1,turnId:`turn-${personaId}`,leaseId:'lease',bionicMemory:true});
const heard={status:'heard',speaker:'乙',place:'屋内',text:'我不同意！',muffled:false,directed:true};

test('R17-04 · directed dispute, muffled speech, shared activity and silent use are contacts, not judgments',t=>{
  const f=fixture(t);
  const joint={status:'completed',action:'joint',goal:'整理书架',place:'屋内',joinedAt:900,endedAt:1000};
  for (let repeat=0;repeat<2;repeat++) {
    f.receive('aa','dispute','social.spoken',heard,'bb');
    f.receive('aa','noise','social.spoken',{...heard,muffled:true,text:'模糊声'},'bb');
    f.receive('aa','work','activity.ended',joint,'bb');
    f.receive('bb','work','activity.ended',joint,'aa');
    f.receive('aa','silent','object.changed',{status:'committed',action:'use',item:'茶壶',place:'屋内'},'bb');
  }
  assert.equal(f.db.prepare('SELECT count(*) n FROM cognition_history').get().n,5);
  assert.equal(f.db.prepare('SELECT count(*) n FROM relationship_evidence').get().n,0);
  assert.equal(f.view('aa','bb').status,'unknown');
  assert.equal(f.view('aa','bb').dimensions.familiarity.polarity,null);
  assert.equal(JSON.parse(f.db.prepare("SELECT projection FROM cognition_history WHERE eventId='noise'").get().projection).description.uncertain,true);
  // Exercise the trusted interpretation writer independently of delivery.
  f.tx(()=>f.memory.recordRelation(context('aa'),{targetSubjectId:'bb',eventId:'work',evidenceId:'own',source:'activity.ended',
    polarity:'negative',dimension:'warmth',uncertain:false,occurredAt:1000,interpretation:'不想再一起整理'}));
  f.restart();
  assert.deepEqual(f.view('aa','bb').evidence.map(e=>e.interpretation),['不想再一起整理']);
  assert.equal(f.view('bb','aa').status,'unknown');
});

test('R17-04 · exact legacy auto key excluded, same text under a different key preserved',t=>{
  const f=fixture(t);
  const auto=digest(['auto-co-presence','bay','aa',1,'bb','old']);
  const insert=f.db.prepare(`INSERT INTO relationship_evidence VALUES('bay','aa',1,'bb',?,'old',?,'social.spoken',
    'positive','familiarity',0,1000,1000000,'多了一分熟悉感',NULL,NULL)`);
  f.tx(()=>insert.run(1,auto));
  assert.equal(f.view('aa','bb').status,'unknown');
  f.tx(()=>insert.run(2,'authored'));
  assert.deepEqual(f.view('aa','bb').evidence.map(e=>e.evidenceId),['authored']);
  assert.equal(f.view('aa','bb').dimensions.familiarity.count,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM relationship_evidence').get().n,2);
});

test('R17-05 · wording, food, object, name and language do not set importance or retention',t=>{
  const f=fixture(t);
  const weights=[];
  for (const [i,word] of ['梨子','草莓蛋糕','秘密','喜欢','约定','call me','your name','梨'].entries()) {
    f.receive('aa',`food-${i}`,'item.consumed',{status:'committed',action:'eat',item:word,portions:0});
    f.receive('aa',`item-${i}`,'item.transferred',{status:'committed',action:'take',item:word,place:'屋内'});
    f.receive('aa',`name-${i}`,'social.spoken',{...heard,speaker:word});
    f.receive('aa',`text-${i}`,'social.spoken',{...heard,text:word});
    weights.push(f.db.prepare('SELECT importance,stabilityDays FROM cognition_memory_meta WHERE eventId LIKE ? ORDER BY eventId').all(`%-${i}`));
  }
  assert.equal(weights[0].length,4);
  for (const other of weights.slice(1)) assert.deepEqual(other,weights[0]);
  assert.equal(f.db.prepare('SELECT sum(recallCount) n FROM cognition_memory_meta').get().n,0);
});

for (const choice of ['say','sendChat','remember','none']) test(`R17-06 · same scene, independent native choice: ${choice}`,async t=>{
  const f=setup(t,{catalogVersion:perceptionCatalogVersion,bodyRule:2});
  await f.add('aa');await f.add('bb');
  await f.say('public','在吗','aa');
  f.reply.push(input=>{
    const peer=data(input).scene.actors.find(a=>a.name==='bb');
    assert.ok(peer);
    for (const name of ['say','sendChat','remember','sleep','use','controlActivity']) assert.ok(input.tools.some(d=>d.name===name),name);
    if (choice==='say') return tool('say',{targetRef:peer.actorRef,text:'在这里'});
    if (choice==='sendChat') return tool('sendChat',{room:'public',text:'在这里'});
    if (choice==='remember') return tool('remember',{operation:'store',kind:'wish',subject:'梨子',value:'改天想尝梨子',salience:9});
    return sdk.assistantText('');
  },()=>sdk.assistantText(''));
  assert.equal(await f.pulse(false),choice==='sendChat'?'completed':'silent');
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='social.spoken'").n,Number(choice==='say'));
  assert.equal(f.one("SELECT count(*) n FROM town_messages WHERE sender='aa' AND text='在这里'").n,Number(choice==='sendChat'));
  assert.equal(f.one("SELECT count(*) n FROM native_calls WHERE state='returned'").n,Number(choice!=='none'));
  if (choice==='remember') {
    assert.equal(f.one("SELECT count(*) n FROM persona_cognitions WHERE personaId='aa' AND kind='wish' AND subject='梨子' AND status='active'").n,1);
    await f.restart();
    const next=f.requests.length;
    await f.say(f.one("SELECT session FROM town_people WHERE id='aa'").session,'今天如何');
    f.reply.push(()=>sdk.assistantText(''));
    assert.equal(await f.pulse(false),'silent');
    assert.ok(data(f.requests[next]).memoryCues.personaCognitions.wishes.some(w=>w.subject==='梨子'));
  }
  for (const request of f.requests) {
    const prompt=request.systemPrompt.split('\n').slice(0,-1).join('\n');
    assert.doesNotMatch(prompt,/请直接用 say|不要再去公开聊天室|先用 use 关灯|务必调用|请优先|先调用 controlActivity|先调 recall/);
    assert.doesNotMatch(prompt+' '+request.tools.map(t=>t.description).join(' '),
      /不得披露私聊|勿泄露隐私|勿记录私聊|勿直接抄录私聊|not other conversations|禁止复述|不得复述/);
    assert.match(prompt,/光照/);
    assert.match(prompt,/targetRef/);
    assert.match(prompt,/成功回执/);
  }
});


test('R17-22 D · 未开放、参数不符与本人沉默分开；正文里的工具名不是调用',async t=>{
  const f=setup(t,{catalogVersion:perceptionCatalogVersion,bodyRule:2});
  await f.add('aa');await f.say('public','在吗','aa');
  const text='我看到了 say 和 sendChat，暂时不想发言。';
  f.reply.push(()=>tool('compose',{text}),()=>tool('say',{text,extra:true}),
    ()=>tool('sendChat',{room:'public',text}),()=>sdk.assistantText(''));
  assert.equal(await f.pulse(false),'completed');
  const [missing,bad,sent]=f.requests.slice(1).map(result);
  assert.equal(missing.reasonCode,'CAPABILITY_UNAVAILABLE');assert.match(missing.reasonHint,/未开放/);
  assert.equal(bad.reasonCode,'INVALID_ARGUMENT');assert.match(bad.reasonHint,/参数/);
  assert.equal(sent.status,'sent');
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='social.spoken'").n,0);
  assert.equal(f.one("SELECT count(*) n FROM town_messages WHERE sender='aa' AND text=?",text).n,1);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,4);
});
