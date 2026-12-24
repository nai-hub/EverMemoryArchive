import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {runtime,digest} from '../src/runtime.mjs';
import {soulProvenance} from '../src/soul-provenance.mjs';
import {townGrowth} from '../src/town-growth.mjs';

// Synthetic trusted host: real local SQLite, runtime turns, native-call fencing
// and note owner. No SDK, conversation provider, registry file or external I/O.
function fixture(t) {
  const soulId='traveller', worlds=new Map();
  function open(worldInstanceId,personaId) {
    let ms=1700000000000;
    const store=openStore({file:':memory:',projectId:'notes',worldInstanceId,clock:()=>ms++});
    t.after(store.close);
    const {db,tx,now}=store,actors=runtime(store);
    const get=(q,...a)=>db.prepare(q).get(...a),run=(q,...a)=>db.prepare(q).run(...a);
    actors.register({personaId,profile:'synthetic',tools:['observe']});
    db.exec(`CREATE TABLE town_people(id TEXT PRIMARY KEY,name TEXT,address TEXT,trainingSource TEXT);
      CREATE TABLE town_sessions(persona TEXT,at INTEGER);
      CREATE TABLE town_messages(sender TEXT,at INTEGER);
      CREATE TABLE town_moments(sender TEXT,at INTEGER);
      CREATE TABLE town_tools(turnId TEXT,callId TEXT,receipt TEXT UNIQUE,result TEXT,PRIMARY KEY(turnId,callId));
      CREATE TABLE native_calls(turnId TEXT,callId TEXT,digest TEXT,attemptId TEXT,state TEXT,receiptId TEXT,PRIMARY KEY(turnId,callId));
    `);
    const provenance=soulProvenance(db);
    run('INSERT INTO town_people VALUES(?,?,?,NULL)',personaId,'旅人','主人');
    const soulAccess={soulFor:id=>id===personaId?soulId:null,soulAuthority:r=>{
      const source=worlds.get(r.worldInstanceId);
      return !!source && r.soulId===soulId && source.growth.permitsSoul(source.personaId,r.permissionVersion,r);
    }};
    const growth=townGrowth({db,now,worldInstanceId,soulAccess,active:()=>true,changed:()=>{}});
    const owner=()=>tx(()=>growth.growth({id:personaId,tab:'diary',before:0}).items.map(i=>i.text));
    function note(args,source='portable') {
      const route=source==='dm'?{channelPluginId:'web',accountRef:'local',ownerId:'owner',audienceRef:personaId,
        scope:'private',senderRef:'user',externalConversationRef:'dm',bindingVersion:1}:null;
      const wake=actors.signal({personaId,contentRef:'initiative',sourceId:randomUUID(),deadline:ms+60000,route});
      actors.confirm(actors.consume(wake));
      const c=actors.claim(personaId),callId=randomUUID(),receipt=randomUUID(),attemptId=randomUUID();
      const result=tx(()=>{
        if (source!=='legacy') provenance.begin(c,{chatInbox:[],scene:{},plan:{},memoryCues:[]},{background:true,portableBackground:true});
        if (source==='tainted') provenance.returned(c,'readChat',{status:'history'});
        run("INSERT INTO native_calls VALUES(?,?,?,?,'pending',NULL)",c.turnId,callId,digest(['notebook',args]),attemptId);
        const out=growth.execute({...c,attemptId,chatV4:true},{name:'notebook',callId,args},receipt);
        run('INSERT INTO town_tools VALUES(?,?,?,?)',c.turnId,callId,receipt,JSON.stringify(out));
        run("UPDATE native_calls SET state='returned',receiptId=? WHERE turnId=? AND callId=?",receipt,c.turnId,callId);
        provenance.returned(c,'notebook',out);
        return out;
      });
      assert.ok(actors.finish(c,'completed'));
      return result;
    }
    const review=()=>note({operation:'review',page:0}).entries;
    const snapshot=()=>tx(()=>growth.soulSnapshot({personaId,soulId}));
    const stage=packet=>tx(()=>growth.stageSoul({personaId,soulId,returning:true},packet));
    const w={personaId,growth,get,run,tx,note,review,owner,snapshot,stage,
      rotate:()=>run('UPDATE people SET runtimeGeneration=runtimeGeneration+1')};
    worlds.set(worldInstanceId,w);
    return w;
  }
  const a=open('world-a','aa'),b=open('world-b','bb');
  const move=(from,to)=>{
    const packet=from.snapshot();
    from.rotate();to.rotate();to.stage(JSON.parse(JSON.stringify(packet)));
    return packet;
  };
  return {a,b,move};
}
const create=(text,audience='owner')=>({operation:'create',kind:'diary',title:'笔记',text,audience});
const update=(noteRef,text,audience='owner')=>({...create(text,audience),operation:'update',noteRef});
const withdraw=noteRef=>({operation:'withdraw',noteRef});

test('P1-03 · private, contaminated and unproven turns stay home; fresh review refs work on return',t=>{
  const {a,b,move}=fixture(t);
  const old=a.note(create('原域私聊'),'dm');
  a.note(create('无证明','self'),'legacy');
  a.note(create('无会话但已读私信','self'),'tainted');
  assert.deepEqual(move(a,b),[]);
  assert.deepEqual(b.review(),[]);
  move(b,a);
  const entries=a.review();
  assert.deepEqual(entries.map(n=>n.text).sort(),['原域私聊','无证明','无会话但已读私信'].sort());
  const ref=entries.find(n=>n.text==='原域私聊').noteRef;
  assert.notEqual(ref,old.noteRef);
  assert.deepEqual(a.owner(),['原域私聊']);
  assert.equal(a.note(withdraw(old.noteRef)).reasonCode,'NOT_AVAILABLE');
  const edit=a.note(update(ref,'只留原域'),'dm');
  assert.equal(edit.status,'saved');
  assert.equal(a.note(withdraw(edit.noteRef),'dm').status,'withdrawn');
  assert.deepEqual(a.owner(),[]);
  assert.deepEqual(move(a,b),[]);
  move(b,a);
  assert.ok(a.review().some(n=>n.text==='只留原域' && n.audience==='self'));
});

test('P1-03 · portable revisions replace by origin; withdrawn owner entries never resurrect across round trips',t=>{
  const {a,b,move}=fixture(t);
  const original=a.note(create('初版'));
  const evidence=a.get('SELECT * FROM town_notes');
  const packet=move(a,b);
  assert.equal(packet.length,1);
  assert.doesNotMatch(JSON.stringify(packet),/noteRef|turnId|receipt|bindingVersion|sessionId/);
  assert.equal(b.get('SELECT count(*) n FROM town_tools').n,0);
  const first=b.review()[0];
  assert.notEqual(first.noteRef,original.noteRef);
  assert.equal(b.note(withdraw(original.noteRef)).reasonCode,'NOT_AVAILABLE');
  const revised=b.note(update(first.noteRef,'修订版'));
  assert.equal(revised.status,'saved');
  assert.deepEqual(b.owner(),['修订版']);
  assert.equal(b.note(withdraw(first.noteRef)).reasonCode,'NOT_AVAILABLE');
  const back=move(b,a);
  assert.deepEqual(a.owner(),['修订版']);
  const home=a.review()[0];
  assert.equal(home.text,'修订版');
  assert.notEqual(home.noteRef,revised.noteRef);
  const withdrawn=a.note(withdraw(home.noteRef),'dm');
  assert.equal(withdrawn.status,'withdrawn');
  assert.deepEqual(a.owner(),[]);
  assert.deepEqual(a.get('SELECT * FROM town_notes'),evidence);
  for (const [from,to] of [[a,b],[b,a],[a,b]]) {
    move(from,to);
    to.stage(packet);to.stage(back);
    assert.deepEqual(to.owner(),[]);
    const notes=to.review();
    assert.deepEqual(notes.map(n=>[n.text,n.audience]),[['修订版','self']]);
    assert.equal(to.note(update(home.noteRef,'无效')).reasonCode,'NOT_AVAILABLE');
  }
  assert.equal(b.get('PRAGMA foreign_key_check'),undefined);
});

test('P1-03 · non-portable update suppresses prior sharing without exporting the private replacement',t=>{
  const {a,b,move}=fixture(t);
  a.note(create('先前分享'));
  move(a,b);
  assert.equal(b.note(update(b.review()[0].noteRef,'含新的私聊内容','self'),'tainted').status,'saved');
  const packet=move(b,a);
  assert.doesNotMatch(JSON.stringify(packet),/含新的私聊内容|先前分享/);
  assert.deepEqual(a.owner(),[]);
  assert.deepEqual(a.review(),[]);
  move(a,b);
  assert.equal(b.review()[0].text,'含新的私聊内容');
});

test('P1-03 · recheck original and revising turn permissions for reads, native mutations and later exports',t=>{
  const {a,b,move}=fixture(t);
  a.note(create('首次授权'));
  move(a,b);
  const entry=b.review()[0];
  a.run('UPDATE soul_turn_inputs SET portable=0');
  assert.deepEqual(b.owner(),[]);assert.deepEqual(b.review(),[]);
  assert.equal(b.note(update(entry.noteRef,'不应成功')).reasonCode,'NOT_AVAILABLE');
  a.run('UPDATE soul_turn_inputs SET portable=1');
  assert.equal(b.note(update(entry.noteRef,'第二次授权')).status,'saved');
  move(b,a);
  assert.deepEqual(a.owner(),['第二次授权']);
  b.run('UPDATE people SET permissionVersion=permissionVersion+1');
  assert.deepEqual(a.review(),[]);assert.deepEqual(a.owner(),[]);
  assert.doesNotMatch(JSON.stringify(a.snapshot()),/第二次授权/);
});

test('P1-03 · withdraw on the destination narrows only the audience and keeps real evidence at the source',t=>{
  const {a,b,move}=fixture(t);
  a.note(create('可撤回'));
  const before=a.get('SELECT * FROM town_notes');
  const oldPacket=move(a,b);
  const {noteRef}=b.review()[0];
  const result=b.note(withdraw(noteRef),'dm');
  assert.equal(result.status,'withdrawn');
  assert.notEqual(result.noteRef,noteRef);
  assert.equal(b.note(update(noteRef,'过期')).reasonCode,'NOT_AVAILABLE');
  assert.deepEqual(b.owner(),[]);
  assert.equal(b.get(`SELECT count(*) n FROM town_note_revisions JOIN town_tools USING(receipt)
    JOIN native_calls USING(turnId,callId) WHERE state='returned' AND receipt=receiptId`).n,1);
  for (const [from,to] of [[b,a],[a,b],[b,a]]) {
    move(from,to);to.stage(oldPacket);
    assert.deepEqual(to.owner(),[]);
    assert.deepEqual(to.review().map(r=>[r.text,r.audience]),[['可撤回','self']]);
    assert.equal(to.note(update(result.noteRef,'旧域')).reasonCode,'NOT_AVAILABLE');
  }
  assert.deepEqual(a.get('SELECT * FROM town_notes'),before);
});

test('P1-03 · loss of revision authority between snapshot and staging fences older shared copies',t=>{
  const {a,b,move}=fixture(t);
  a.note(create('先前可见'));
  const oldPacket=move(a,b);
  move(b,a);move(a,b);
  assert.equal(b.note(update(b.review()[0].noteRef,'新内容','self')).status,'saved');
  const packet=b.snapshot();
  assert.equal(packet[0].body.text,'新内容');
  b.rotate();a.rotate();
  b.run('UPDATE people SET permissionVersion=permissionVersion+1');
  a.stage(packet);a.stage(oldPacket);
  assert.deepEqual(a.owner(),[]);
  assert.deepEqual(a.review(),[]);
  assert.doesNotMatch(JSON.stringify(a.snapshot()),/先前可见|新内容/);
});
