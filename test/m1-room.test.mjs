import test from 'node:test';
import assert from 'node:assert/strict';
import {openTown} from '../src/town.mjs';
import {setup,tool,data,result,sdk,settings} from './ab-fixture.mjs';

const count=(f,from)=>f.one(`SELECT count(*) n FROM ${from}`).n;
const attention=async(f,text)=>(await f.call('history',{room:'public',before:0})).messages.find(m=>m.text===text).attention;
const empty={offered:0,read:0,replied:0,failed:0,pending:false};

test('UX04 · targeted mentions, zero-call unmentioned posts, restart, and late public reading without retrospective offers',async t=>{
  const f=setup(t);
  const room=(await f.add('aa')).people[0].session;
  await f.add('bb');await f.add('cc');
  await f.say(room,'仅用于私聊');await f.pulse(false);
  await f.say('public','先前广播');await f.say('public','第三位在吗','cc');
  assert.deepEqual(await attention(f,'先前广播'),empty);
  assert.equal(count(f,'town_inputs WHERE seq=2'),0);
  assert.equal(count(f,"town_inputs WHERE status='COALESCED'"),0);
  assert.deepEqual(await attention(f,'第三位在吗'),{...empty,pending:true});
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='aa' AND room='public'").unreadCount,2);
  assert.equal(f.one("SELECT hasPendingMention FROM chat_thread_state WHERE personaId='aa' AND room='public'").hasPendingMention,0);
  assert.equal(f.one("SELECT hasPendingMention FROM chat_thread_state WHERE personaId='cc' AND room='public'").hasPendingMention,1);
  f.reply.push(()=>tool('declineReply'));
  assert.equal(await f.pulse(false),'silent');
  assert.deepEqual(await attention(f,'第三位在吗'),{...empty,offered:1,read:1});
  await f.restart();f.wait(4);await f.pulse(false);
  assert.equal(f.requests.length,2);
  assert.equal(count(f,"town_inputs WHERE status='NOT_OFFERED'"),0);
  await f.say('public','再问','aa');f.wait(5);await f.pulse(false);
  const returning=data(f.requests.at(-1));
  assert.equal(returning.identity.displayName,'aa');
  assert.equal(returning.identity.mentioned,true);
  assert.deepEqual(returning.prior.map(x=>[x.source,x.assertion,x.text]),[
    ['publicRoom','reportedOnly','先前广播'],
    ['publicRoom','reportedOnly','第三位在吗'],
  ]);
  assert.doesNotMatch(JSON.stringify(f.requests.slice(1)),/仅用于私聊/);
  await f.say('public','已过期','bb');f.wait(90);await f.pulse(false);
  assert.equal(count(f,"town_inputs WHERE status='EXPIRED'"),1);
  assert.deepEqual(await attention(f,'已过期'),empty);
  const late=(await f.add('late')).people.at(-1).session;
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='late' AND room='public'").unreadCount,0);
  await f.say(late,'看看公开历史');f.reply.push(()=>tool('readRoom',{page:0}));
  await f.pulse(false);
  const read=result(f.requests.at(-1));
  assert.equal(read.status,'history');assert.equal(read.readAt,f.args.clock()/1000);
  assert.ok(read.entries.every(e=>e.assertion==='reportedOnly' && e.source==='publicRoom' && e.at<read.readAt));
  assert.ok(read.entries.some(e=>e.text==='第三位在吗'));
  assert.doesNotMatch(JSON.stringify(read),/仅用于私聊|feedback|attention|turnId/);
  assert.deepEqual(await attention(f,'第三位在吗'),{...empty,offered:1,read:1});
  assert.deepEqual(await attention(f,'已过期'),empty);
  assert.equal(count(f,"town_inputs i JOIN town_messages m USING(seq) WHERE persona='late' AND room='public'"),0);
  await f.restart(120);await f.pulse(false);assert.equal(f.requests.length,5);
  const member=openTown({...f.args,viewer:'member'});
  try {
    const res=await member.handle({method:'GET',path:'/town/state'});
    assert.equal(res.status,200);assert.ok(res.body.messages.length);
    assert.doesNotMatch(JSON.stringify(res.body),/仅用于私聊|feedback|attention|turnId|permissionVersion/);
  } finally {await member.close();}
});

test('UX04 · sleeping addressee preserves mention until waking; reading a self-report is not a visual observation',async t=>{
  const f=setup(t);
  const room=(await f.add('aa')).people[0].session;await f.add('bb');await f.add('cc');
  await f.say(room,'合成睡眠');f.reply.push(()=>tool('sleep',{duration:180}));await f.pulse(false);
  f.wait(35);await f.pulse(false);
  const beforeSleepMention = f.requests.length;
  await f.say('public','问候','aa');
  await f.pulse(false);
  // While aa is sleeping: 0 wakes generated, aa keeps pending mention in chat_thread_state.
  assert.equal(f.requests.length, beforeSleepMention);
  assert.equal(f.one("SELECT hasPendingMention FROM chat_thread_state WHERE personaId='aa' AND room='public'").hasPendingMention,1);
  assert.equal(f.one("SELECT status FROM town_inputs WHERE persona='aa' AND seq=3").status,'pending');
  await f.say('public','先问另一位','bb');
  f.reply.push(()=>sdk.assistantText('我醒了。'));await f.pulse(false);
  assert.deepEqual(await attention(f,'先问另一位'),{...empty,offered:1,read:1,replied:1});
  f.db.exec("UPDATE social_actor_state SET isolatedZone='other' WHERE personaId='cc'");
  f.wait(16);await f.say('public','查阅','cc');
  f.reply.push(()=>tool('readRoom',{page:0}));await f.pulse(false);
  const scene=data(f.requests.at(-1));
  assert.equal(scene.identity.displayName,'cc');assert.equal(scene.scene.actors,undefined);
  assert.deepEqual(result(f.requests.at(-1)).entries.filter(e=>e.speaker==='bb').map(e=>[e.text,e.assertion]),[['我醒了。','reportedOnly']]);
  assert.equal(count(f,"cognition_history WHERE source='perception.local'"),0);
  // Once aa wakes up (220s > 180s), aa immediately receives the preserved '问候' mention.
  const beforeWake = f.requests.length;
  f.wait(220);await f.pulse(false);
  assert.equal(f.requests.length, beforeWake + 1);
  assert.equal(data(f.requests.at(-1)).identity.displayName,'aa');
  assert.equal(data(f.requests.at(-1)).identity.mentioned,true);
  assert.equal(f.one("SELECT count(*) n FROM town_messages WHERE room='public' AND sender='aa'").n,1);
});

test('UX02/04 · an offer denied by the local gate is unread. Rendering pages does not spend or read',async t=>{
  const f=setup(t,{budgetMode:'enforced'});
  const room=(await f.add('aa')).people[0].session;
  await f.send('settings',settings('aa',{limit:0}));
  await f.say(room,'私聊');await f.pulse(false);
  await f.say('public','公开','aa');await f.pulse(false);
  const m=(await f.state()).messages;
  assert.deepEqual(m[0].feedback,{read:false,reply:'limited',actions:[]});
  assert.deepEqual(m[1].attention,{...empty,offered:1,failed:1});
  const facts=count(f,'facts');
  for(let i=0;i<100;i++) await f.call('history',{room:i%2?room:'public',before:0});
  assert.equal(count(f,'facts'),facts);assert.equal(count(f,'town_readings'),0);
  assert.equal(count(f,'gate_handoff'),0);assert.equal(count(f,'native_calls'),0);
  assert.equal(count(f,'town_channel_outbox'),0);
});

test('M1 · boot rejects conflicting view schemas without changing an old archive, retries are idempotent',async t=>{
  const f=setup(t);
  const room=(await f.add('aa')).people[0].session;
  await f.say(room,'旧记录');await f.pulse(false);
  const before=await f.state();
  f.db.exec('DROP TABLE town_action_views; CREATE TABLE town_action_views(turnId TEXT)');
  for(let i=0;i<2;i++) assert.throws(()=>openTown(f.args),/UNKNOWN_ACTION_VIEW_SCHEMA/);
  assert.equal(count(f,"sqlite_schema WHERE name='town_action_turn'"),0);
  f.db.exec('DROP TABLE town_action_views; CREATE INDEX town_action_turn ON town_inputs(turnId)');
  assert.throws(()=>openTown(f.args),/UNKNOWN_ACTION_VIEW_SCHEMA/);
  assert.equal(count(f,"sqlite_schema WHERE name='town_action_views'"),0);
  f.db.exec('DROP INDEX town_action_turn');
  for(let i=0;i<3;i++) {
    await f.restart();const state=await f.state();
    assert.deepEqual(state.messages,before.messages);assert.deepEqual(state.people,before.people);
    assert.deepEqual(state.world,before.world);assert.equal(count(f,'town_action_views'),0);
    assert.equal(f.one('PRAGMA integrity_check').integrity_check,'ok');
    assert.equal(f.one('PRAGMA foreign_key_check'),undefined);
  }
});
