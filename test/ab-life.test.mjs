import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,world,data,result,sdk} from './ab-fixture.mjs';

async function fixture(t,seed=world) {
  const f=setup(t,{world:seed});
  const person=(await f.add('reader')).people[0];
  f.ask=async op=>{
    let reply;
    await f.say(person.session,'test');
    f.reply.push(i=>op(data(i)),i=>{reply=result(i);return sdk.assistantText('OK');});
    await f.pulse();
    assert.ok(reply);
    return reply;
  };
  return f;
}
for (const action of ['rest','sleep']) test(`G02 paused read releases body for ${action}, explicit continuation only`,async t=>{
  const f=await fixture(t);
  const progress=()=>f.one('SELECT progress FROM mat_cursors').progress;
  const start=await f.ask(({scene})=>tool('read',{itemRef:scene.items.find(i=>i.pages===5).itemRef}));
  assert.equal(start.status,'accepted');
  f.wait(185);await f.pulse();
  assert.equal(progress(),3);
  assert.equal(f.one('SELECT reasonCode FROM mat_activities').reasonCode,'GRANT_LIMIT');
  const r=await f.ask(()=>tool(action,{duration:3600}));
  assert.equal(r.status,'accepted');
  await f.restart();f.wait(60);await f.pulse();
  assert.equal(progress(),3);
  assert.equal(f.one("SELECT action FROM mat_activities WHERE status='active'").action,action);
  f.wait(3600);await f.pulse();await f.restart();
  assert.equal(f.one('SELECT status FROM mat_activities WHERE action=?',action).status,'completed');
  assert.equal(progress(),3);
  const resumed=await f.ask(({life})=>tool('controlActivity',{operation:'resume',activityRef:life.activity.activityRef}));
  assert.equal(resumed.status,'committed');
  f.wait(60);await f.pulse();assert.equal(progress(),4);
  f.wait(60);await f.pulse();assert.equal(progress(),5);
  assert.equal(f.one("SELECT count(*) n FROM mat_effects WHERE json_extract(fact,'$.effect.page') IS NOT NULL").n,5);
  assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE action='read' AND status='completed'").n,1);
});
for(const lit of [false,true]) for(const here of [true,false]) test(`G03 visual evidence lit=${lit} local=${here}`,async t=>{
  const seed=structuredClone(world);
  seed.places.find(p=>p.id==='study').lit=lit;
  const book=seed.items.find(i=>i.id==='pool');
  if(!here) book.placeId='bedroom';
  const f=await fixture(t,seed);
  let snapshot,view,details;
  await f.say((await f.state()).people[0].session,'test');
  f.reply.push(i=>{snapshot=data(i);return tool('observe');},i=>{
    view=result(i);
    return tool('inspect',{targetRef:view.items.find(x=>x.pages===5)?.itemRef??'absent'});
  },i=>{details=result(i);return sdk.assistantText('OK');});
  await f.pulse();
  assert.equal(snapshot.life.lit,lit);
  for(const scene of [snapshot.scene,view]) assert.equal(scene.items.some(i=>i.name===book.name),lit&&here);
  if (lit&&here) assert.equal(details.pages,5);
  else assert.equal(details.reasonCode,'NOT_AVAILABLE');
  if(!lit) {
    assert.equal(view.visibility,'limited');
    for(const row of f.db.prepare("SELECT projection,claimKey FROM cognition_history WHERE source='perception.local'").all()) {
      assert.equal(row.claimKey,null);
      assert.equal(row.projection.includes(book.name),false);
    }
    assert.equal(f.one("SELECT count(*) n FROM cognition_history WHERE source='perception.local'").n,1);
  }
});

test('G03 darkness and visual occlusion remove actor refs but do not replace hearing with sight',async t=>{
  const seed=structuredClone(world);seed.places.find(p=>p.id==='study').lit=false;
  const f=await fixture(t,seed);const peer=(await f.add('speaker')).people.find(p=>p.id==='speaker');
  f.db.exec("UPDATE social_actor_state SET occluded=1 WHERE personaId='speaker'");
  await f.say(peer.session,'test');
  f.reply.push(()=>tool('say',{text:'hello'}),()=>sdk.assistantText(''));
  await f.pulse();
  const heard=await f.ask(({scene})=>{assert.equal(scene.actors,undefined);return tool('listen');});
  assert.equal(heard.status,'listened');assert.ok(heard.sounds.some(s=>s.text==='hello'));
  assert.equal(f.one("SELECT count(*) n FROM experiences WHERE personaId='reader' AND source='social.spoken' AND json_extract(description,'$.status')='heard'").n,1);
  assert.equal(f.one("SELECT count(*) n FROM experiences WHERE personaId='reader' AND source='perception.local'").n,0);
});
