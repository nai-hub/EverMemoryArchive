import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,settings,create,sdk} from './ab-fixture.mjs';
import {digest} from '../src/runtime.mjs';
import {originalModel} from '../src/town-models.mjs';
import {trainStyle} from '../src/town-training.mjs';
import {characterCards} from '../plugin/workbenches/ema-friends/lib/cards.mjs';
import {avatar} from '../src/town-identity.mjs';

test('G21 Q2 · I11 creation pins template, fields and approved projection across rebinding and restarts',async t=>{
  const cards=characterCards(sdk,avatar),other={...originalModel,provider:'demo',id:'demo/variant',modelId:'variant'};
  const qq={worldId:'qqbot',exclusiveSender:true,authorize:()=>true,verify:e=>e,
    control:()=>({status:'CONNECTED',accountRef:'fixture',ownerId:'owner'}),send:()=>assert.fail('unexpected send')};
  const f=setup(t,{cards,models:[originalModel,other],adapters:{qq}}),id='reader';
  const template=(await f.state()).cards[0],corpus='不应成为亲历的语料。',requestId=randomUUID();
  const {training}=await f.send('train',{id,corpus,requestId});
  const input={...create(id),profile:template.profile,training,templateRef:template.templateRef};
  await f.send('create',{...input,templateRef:'stale'},409);
  const created=await f.send('create',input),p=created.people[0];
  const record=()=>f.one(`SELECT b.*,p.profile FROM town_baselines b JOIN people p USING(personaId)`);
  const before=record();assert.equal(before.authorization,created.receiptId);
  assert.equal(before.lockVersion,1);assert.equal(before.source,'bundled');
  assert.equal(before.trainingDigest,trainStyle(corpus,id).source);
  assert.equal(before.templateDigest,digest(cards[0]));assert.equal(before.baselineDigest,digest([id,before.profile]));
  assert.equal(JSON.parse(before.fields).profile.source,'bundled');assert.equal(JSON.parse(before.fields).name.source,'owner');
  assert.doesNotMatch(JSON.stringify(before),/不应成为亲历的语料/);
  assert.equal(f.one('SELECT count(*) n FROM experiences').n,0);
  await f.send('train',{id,corpus,requestId,version:0},409);
  await f.send('create',input,409);
  const edit={name:'新名',id,address:'小雨',avatar:cards[1].avatar};
  await f.send('profile',{...edit,profile:'改写'},400);
  await f.send('profile',edit);
  await f.send('settings',settings(id,{chatModel:other.id,lifeModel:other.id}));
  await f.send('channel',{personaId:id,channel:'qq',action:'connect'});await f.pulse();
  assert.equal(f.one('SELECT status FROM town_channel_links').status,'CONNECTED');
  await f.say(p.session,'改写人格基线');await f.pulse();
  const history=f.one('SELECT commitRef,personaId FROM experiences');assert.equal(history.personaId,id);
  await f.send('session',{id});cards[0].profile='更新的模板';await f.restart();
  const next=(await f.state()).people[0];assert.equal(next.id,id);assert.equal(next.name,edit.name);
  assert.equal(next.avatar,edit.avatar);assert.notEqual(next.session,p.session);assert.equal(next.settings.chatModel,other.id);
  assert.deepEqual(f.one('SELECT commitRef,personaId FROM experiences WHERE commitRef=?',history.commitRef),history);
  assert.throws(()=>f.db.exec("UPDATE people SET profile='changed'"),/LOCKED_PROFILE/);
  assert.throws(()=>f.db.exec("UPDATE town_baselines SET source='changed'"),/LOCKED_BASELINE/);
  assert.throws(()=>f.db.exec('DELETE FROM town_baselines'),/LOCKED_BASELINE/);
  assert.deepEqual(before,record());assert.equal(f.one('SELECT count(*) n FROM town_baselines').n,1);
});

test('G21 missing pre-version evidence stays unknown on reopen, no fabricated origin',async t=>{
  const f=setup(t);await f.add('reader');
  const old=f.one('SELECT * FROM people');f.db.exec('DROP TABLE town_baselines');
  for(let i=0;i<3;i++){
    await f.restart();assert.deepEqual((await f.state()).people[0].baseline,{source:'unknown',lockVersion:null});
    assert.deepEqual(f.one('SELECT * FROM people'),old);assert.equal(f.one('SELECT count(*) n FROM town_baselines').n,0);
  }
});
