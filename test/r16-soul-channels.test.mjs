import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {turnControl} from '../src/turn-control.mjs';
import {chatCatalogVersion} from '../src/tool-catalog.mjs';
import {bindResidents} from '../src/residents.mjs';
import {townRoom} from '../src/town-room.mjs';
import {townChannels} from '../src/town-channels.mjs';

// Real I01 queue and SQLite, synthetic registry and connector. No model or network.
function fixture(t) {
  let ms=Date.UTC(2026,11,23);
  const worldInstanceId='home',projectId='isolated',clock=()=>ms;
  const store=openStore({file:':memory:',worldInstanceId,projectId,clock});
  t.after(()=>store.close());
  const {db,now}=store,tx=fn=>db.isTransaction?fn():store.tx(fn);
  const one=(q,...p)=>db.prepare(q).get(...p);
  const shared={db,tx,now,worldInstanceId,active:()=>true};
  const actors=runtime({...shared,projectId});
  const incoming=wake=>{
    const ack=actors.consume(wake);
    assert.ok(actors.confirm(ack));
    return ack.turnId;
  };
  db.exec(`CREATE TABLE town_people(id TEXT PRIMARY KEY,name TEXT,address TEXT,session TEXT,version INTEGER,sharing INTEGER);
    CREATE TABLE town_presence(personaId TEXT PRIMARY KEY,soulId TEXT,generation INTEGER,state TEXT);
    CREATE TABLE mat_activities(personaId TEXT,status TEXT,action TEXT);
    INSERT INTO town_people VALUES('aa','甲','老师','private-a',1,1),('bb','乙','船长','private-b',1,1);
    INSERT INTO town_presence VALUES('aa','s1',1,'PRESENT'),('bb','s2',1,'PRESENT')`);
  const registry=new Map([['s1',1],['s2',1]]);
  bindResidents(db,({soulId,generation})=>registry.get(soulId)===generation);
  const person=id=>one('SELECT * FROM town_people WHERE id=?',id);
  const identity={person,must(id){const p=person(id);assert.ok(p);return p;}};
  for (const personaId of ['aa','bb']) actors.register({personaId,profile:'fixture',tools:[],catalogVersion:chatCatalogVersion});
  const controls=[],sends=[],queries=[];
  const qq={worldId:'mock-qq',exclusiveSender:true,authorize:()=>true,verify:event=>event,
    control(c) {
      controls.push(c);
      return c.action==='disconnect'?{status:'DISCONNECTED'}:{status:'CONNECTED',accountRef:`account-${c.personaId}`,ownerId:'owner'};
    },
    send(c) {sends.push(c.deliveryKey);},query(c) {queries.push(c.deliveryKey);},
    audience:()=>({externalConversationRef:'dm',scope:'private',audienceRef:'pair'})};
  const build=()=>townChannels({...shared,adapters:{qq},incoming:s=>incoming(actors.signal(s)),grant:()=>true});
  const channels=build();
  const room=townRoom({...shared,clock,core:{signal:actors.signal,consume:actors.consume,confirm:actors.confirm},turns:turnControl(db),identity,channels,
    available:()=>true,growth:()=>null});
  const message=(roomId,mention)=>tx(()=>room.message({room:roomId,mention,text:'fixture',requestId:randomUUID()}));
  const tool=(c,name,args)=>tx(()=>room.port.execute(c,{name,args,callId:randomUUID()}).visible);
  const configure=(action,personaId='aa')=>channels.configure({personaId,channel:'qq',action,requestId:randomUUID(),version:1});
  const event=sourceMessageId=>({schemaVersion:1,worldInstanceId,worldId:qq.worldId,personaId:'aa',accountRef:'account-aa',
    bindingVersion:one("SELECT bindingVersion FROM town_channel_links WHERE personaId='aa'").bindingVersion,
    ownerId:'owner',senderRef:'friend',externalConversationRef:'dm',scope:'private',audienceRef:'pair',sourceMessageId,at:ms,text:'fixture'});
  const reply=key=>{
    const {turnId}=channels.receive('qq',event(key));
    const c=actors.claim('aa',turnId);
    let delivery;
    assert.ok(actors.finish(c,'completed',()=>{delivery=channels.reply(c,'response');}));
    return {c,...delivery};
  };
  const depart=()=>{
    registry.delete('s1');
    tx(()=>{
      room.depart('aa');channels.depart('aa');actors.retireIdentity('aa');
      db.exec("UPDATE town_presence SET state='AWAY' WHERE personaId='aa'");
    });
  };
  const arrive=()=>{
    registry.set('s1',3);
    tx(()=>{
      db.exec("UPDATE town_presence SET state='PRESENT',generation=3 WHERE personaId='aa'");
      room.returnMember('aa');
    });
  };
  return {db,tx,one,room,actors,registry,channels,build,qq,controls,sends,queries,configure,event,reply,message,tool,depart,arrive,
    now:clock,advance:()=>{ms+=60000;}};
}

test('R16-06 · residence is checked before selecting the next DM or deferred mention',t=>{
  const f=fixture(t);
  f.message('private-a');f.message('private-b');
  // Registry fenced the source but local departure has not committed yet.
  f.registry.set('s1',2);
  const turn=f.tx(()=>f.room.offer(f.now()));
  assert.equal(f.actors.turn(turn).personaId,'bb');
  assert.deepEqual(f.room.threadStates().map(x=>x.personaId),['bb','bb']);
  assert.throws(()=>f.message('private-a'),/NOT_AVAILABLE/);
  assert.throws(()=>f.message('public','aa'),/INVALID_ARGUMENT/);
  f.registry.set('s1',1);
  f.message('public','aa');f.message('public','bb');
  // A throttled mention has a notification but no individual input yet.
  f.db.exec("DELETE FROM town_inputs WHERE seq IN (SELECT seq FROM town_messages WHERE room='public')");
  f.registry.delete('s1');
  const wake=f.tx(()=>f.room.wakePendingMentions(f.now()));
  assert.equal(f.actors.turn(wake).personaId,'bb');
});

test('R16-06 · returning with sharing on does not revive drafts, old turns, or external routes',t=>{
  const f=fixture(t),{room,tool,one,tx}=f;
  const open=()=>{
    f.message('public','aa');return f.actors.claim('aa',tx(()=>room.offer(f.now())));
  };
  const draft=c=>{
    const {contentRef,targets}=tool(c,'compose',{text:'local draft'});
    assert.deepEqual(targets.map(target=>target.purpose),['moments']);
    return {contentRef,audienceRef:targets[0].audienceRef,purpose:'moments'};
  };
  const previous=open(),old=draft(previous);
  f.depart();f.arrive();f.advance();
  assert.equal(one("SELECT sharing FROM town_people WHERE id='aa'").sharing,1);
  assert.equal(tool(previous,'share',old).reasonCode,'NOT_AVAILABLE');
  const current=open();
  assert.equal(tool(current,'share',old).reasonCode,'NOT_AVAILABLE');
  const fresh=draft(current);
  assert.equal(tool(current,'share',{...fresh,audienceRef:old.audienceRef}).reasonCode,'NOT_AVAILABLE');
  assert.equal(one('SELECT count(*) n FROM town_moments').n,0);
  f.registry.delete('s2'); // The audience can only shrink after composition.
  assert.equal(tool(current,'share',fresh).status,'confirmed');
  assert.deepEqual(JSON.parse(one('SELECT audience FROM town_moments').audience).map(a=>a.id),['aa']);
  assert.deepEqual(f.sends,[]);
});

test('R16-06 · departure closes windows and reminders, not history; return fabricates no reads',t=>{
  const f=fixture(t),{room,tx,tool,one}=f;
  f.message('private-a');
  const c=f.actors.claim('aa',tx(()=>room.offer(f.now())));
  const old=tool(c,'sendChat',{room:'public',text:'before'});
  assert.equal(old.status,'sent');
  const read=tool(c,'readChat',{});
  assert.equal(read.status,'history');
  assert.equal(read.entries[0].speaker,'老师');
  f.message('public','aa');f.message('private-a');
  assert.equal(room.inFocusWindow('aa','public'),true);
  assert.throws(()=>room.depart('aa'),/TRANSACTION_REQUIRED/);
  assert.throws(()=>room.returnMember('aa'),/TRANSACTION_REQUIRED/);
  f.depart();
  assert.equal(tx(()=>room.offer(f.now())),undefined);
  assert.equal(tx(()=>room.wakePendingMentions(f.now())),undefined);
  assert.equal(one("SELECT count(*) n FROM town_inputs WHERE persona='aa' AND status IN ('pending','queued')").n,0);
  assert.deepEqual(room.inboxSnapshot(c),[]);
  assert.throws(()=>tx(()=>room.finish(c,{outcome:'completed',reply:'late'})),/FORBIDDEN/);
  f.message('public','bb');
  const b=f.actors.claim('bb',tx(()=>room.offer(f.now())));
  assert.equal(tool(b,'sendChat',{room:'public',text:'late mention',mention:'aa'}).reasonCode,'NOT_AVAILABLE');
  assert.equal(tool(b,'readRoom',{}).entries.find(x=>x.seq===old.seq).speaker,'甲');
  assert.equal(room.history('public',0,true).messages[0].sender,'aa');
  const gap=tool(b,'sendChat',{room:'public',text:'in absence'});
  f.message('public');
  const draft=tool(b,'compose',{text:'moment'});
  const {purpose,audienceRef}=draft.targets[0];
  assert.equal(tool(b,'share',{purpose,audienceRef,contentRef:draft.contentRef}).status,'confirmed');
  assert.deepEqual(JSON.parse(one('SELECT audience FROM town_moments').audience).map(p=>p.id),['bb']);
  const state=()=>one("SELECT * FROM chat_thread_state WHERE personaId='aa' AND room='public'");
  assert.equal(state().unreadCount,0);
  f.arrive();
  assert.equal(state().lastReadSeq,old.seq);
  assert.equal(room.inFocusWindow('aa','public'),false);
  assert.equal(room.inFocusWindow('aa','private-a'),false);
  assert.equal(tx(()=>room.wakePendingMentions(f.now())),undefined);
  assert.equal(one('SELECT count(*) n FROM town_readings WHERE seq=?',gap.seq).n,0);
  f.message('private-a');
  const back=f.actors.claim('aa',tx(()=>room.offer(f.now())));
  assert.equal(room.sourceOk(c,room.source(c.turnId)),false);
  assert.equal(tool(back,'readRoom',{beforeSeq:gap.seq,limit:1}).status,'history');
  assert.equal(state().unreadCount,0);
  assert.deepEqual(room.inboxSnapshot(back).find(x=>x.room==='public').recentMessages,[]);
  assert.ok(tool(back,'readRoom',{}).entries.some(x=>x.seq===gap.seq && x.assertion==='reportedOnly'));
  f.message('public');
  tx(()=>room.returnMember('aa'));
  assert.equal(state().unreadCount,1);
  assert.equal(room.inboxSnapshot(back).find(x=>x.room==='public').recentMessages.length,1);
});

test('R16-06 · retire only this binding, preserve unknown evidence, never resubmit after return',async t=>{
  const f=fixture(t),s=f.channels;
  f.configure('connect');await s.tick();f.configure('allow');
  const old=f.event('late');
  const unknown=f.reply('one');await s.tick();
  const queued=f.reply('two');
  const row=({deliveryKey})=>f.one('SELECT * FROM town_channel_outbox WHERE deliveryKey=?',deliveryKey);
  assert.throws(()=>s.depart('aa'),/TRANSACTION_REQUIRED/);
  assert.throws(()=>f.tx(()=>{s.depart('aa');throw Error('rollback');}),/rollback/);
  assert.ok(s.authorize(queued.c));
  f.depart();
  const link=()=>f.one("SELECT * FROM town_channel_links WHERE personaId='aa'");
  const retired=link();
  f.tx(()=>s.depart('aa'));
  assert.deepEqual(link(),retired);
  assert.equal(link().retiredVersion,old.bindingVersion);
  assert.ok(link().bindingVersion>old.bindingVersion);
  assert.equal(link().audience,null);
  assert.equal(row(queued).status,'REJECTED');
  assert.equal(row(unknown).status,'DELIVERY_UNKNOWN');
  assert.equal(row(unknown).due,null);
  assert.equal(s.authorize(queued.c),false);
  assert.deepEqual(s.sessions('aa'),[]);
  assert.throws(()=>s.receive('qq',old),/FORBIDDEN/);
  assert.throws(()=>f.configure('connect'),/FORBIDDEN/);
  assert.equal(f.controls.length,1);
  f.advance();
  const reopened=f.build();
  await reopened.tick();
  assert.deepEqual(f.controls.map(x=>[x.action,x.bindingVersion]),[['connect',old.bindingVersion],['disconnect',old.bindingVersion]]);
  f.arrive();
  assert.equal(reopened.view('aa')[0].connected,false);
  assert.throws(()=>reopened.reply(queued.c,'response'),/FORBIDDEN/);
  assert.equal(await reopened.tick(),false);
  f.configure('connect');await reopened.tick();
  assert.throws(()=>reopened.receive('qq',old),/FORBIDDEN/);
  assert.throws(()=>reopened.receive('qq',f.event('one')),/FORBIDDEN/);
  assert.equal(reopened.shareTarget('aa'),null);
  assert.deepEqual(f.sends,[unknown.deliveryKey]);
  assert.deepEqual(f.queries,[]);
});

test('R16-06 · a lost registry proof prevents dispatch and departure fences deferred submit',async t=>{
  const f=fixture(t),s=f.channels;
  f.configure('connect');f.configure('connect','bb');
  f.registry.delete('s1');
  await s.tick();
  assert.deepEqual(f.controls.map(c=>c.personaId),['bb']);
  f.registry.set('s1',1);await s.tick();
  const {deliveryKey}=f.reply('one');
  const ready=Promise.withResolvers();
  let submit;
  f.qq.deferredSubmit=true;
  f.qq.send=c=>{submit=c.submit;return ready.promise;};
  const work=s.tick();
  assert.equal(f.db.isTransaction,false);
  f.depart();
  assert.throws(()=>submit(()=>f.sends.push(deliveryKey)),/FORBIDDEN/);
  ready.resolve();await work;
  assert.equal(f.one('SELECT status FROM town_channel_outbox').status,'DELIVERY_UNKNOWN');
  assert.deepEqual(f.sends,[]);
  assert.equal(s.view('bb')[0].connected,true);
});

test('R16-06 · only the original in-flight delivery can settle its key after departure',async t=>{
  const f=fixture(t),s=f.channels;
  f.configure('connect');await s.tick();
  const {deliveryKey}=f.reply('before');
  const ready=Promise.withResolvers();
  f.qq.send=c=>{f.sends.push(c.deliveryKey);return ready.promise;};
  const work=s.tick();
  f.depart();
  const row=()=>f.one('SELECT status,receiptRef,due FROM town_channel_outbox WHERE deliveryKey=?',deliveryKey);
  assert.equal(row().status,'DELIVERY_UNKNOWN');
  ready.resolve({status:'CONFIRMED',deliveryKey,receiptRef:'proof'});await work;
  f.tx(()=>s.depart('aa'));
  assert.deepEqual({...row()},{status:'CONFIRMED',receiptRef:'proof',due:null});
  assert.deepEqual(f.sends,[deliveryKey]);
});

test('R16-06 · a late login cannot overwrite the retired binding',async t=>{
  const f=fixture(t),s=f.channels,ready=Promise.withResolvers();
  const control=f.qq.control;
  f.qq.control=()=>ready.promise;
  f.configure('connect');
  const work=s.tick();
  f.depart();
  f.qq.control=control;
  await s.tick();f.arrive();
  ready.resolve({status:'CONNECTED',accountRef:'account-aa',ownerId:'owner'});
  await work;
  assert.equal(s.view('aa')[0].status,'DISCONNECTED');
  assert.equal(f.one('SELECT accountRef FROM town_channel_links').accountRef,null);
});
