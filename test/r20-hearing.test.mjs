import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {labWorld} from '../scripts/resident-lab.mjs';
import {delivery} from '../src/delivery.mjs';
import {socialDirectory} from '../src/social-directory.mjs';

const text='明天有空看潮水吗？';
function fixture(t) {
  const {core,player,store}=labWorld({clock:()=>1000});
  t.after(()=>core.close());
  const {db,tx}=store;
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const write=sql=>tx(()=>db.exec(sql));
  const person=id=>one('SELECT * FROM people WHERE personaId=?',id);
  const events=delivery({...store,person,residentLab:true,scopeOf:()=>null});
  const act=(ref,text)=>player.act({ref,text,requestId:randomUUID()});
  act(player.state().join);
  act(player.state().exits[0].ref);
  core.advance(102);player.settle();
  const speak=()=>{
    const cmd={ref:player.state().listeners.find(r=>r.name==='缪缪').ref,text,requestId:randomUUID()};
    const result=player.act(cmd);
    assert.equal(result.status,'committed');
    assert.deepEqual(player.act(cmd),result);
    return one('SELECT eventId FROM player_receipts WHERE requestId=?',cmd.requestId).eventId;
  };
  return {core,store,player,one,write,events,act,speak};
}

test('R20-04 · hearing survives departure, not a late arrival; only the original target heard a directed speech',t=>{
  const {core,store,player,one,write,events,act,speak}=fixture(t);
  for (const id of ['peer','late']) {
    core.register({personaId:id,profile:'演练',tools:['observe']});
    store.tx(db=>{
      db.prepare('INSERT INTO world_actors(id,place) VALUES(?,?)').run(id,id==='peer'?'terrace':'beach');
      socialDirectory(db).joinActor(id,id);
    });
  }
  core.setActorState('peer',{occluded:true});
  const eventId=speak();
  const fact=one('SELECT * FROM facts JOIN fact_scope USING(eventId)');
  assert.deepEqual([fact.kind,fact.eventId,fact.rootEventId,fact.turnId,fact.sessionId,fact.bindingVersion],
    ['social.spoken',eventId,eventId,'','',0]);
  assert.equal(events.confirmedResident(eventId,'sage'),null);
  assert.equal(events.batch().length,2);
  const b=one('SELECT b.*,a.revision FROM player_binding b JOIN world_actors a ON a.id=b.actorId');
  act(player.state().leave);
  write(`UPDATE world_places SET name='新地名' WHERE id='terrace';
    UPDATE world_actors SET place='terrace',revision=revision+1 WHERE id='late';
    UPDATE world_actors SET place='beach',revision=revision+1 WHERE id='sage'`);
  assert.equal(core.drain(),2);
  assert.equal(core.drain(),0);
  for(const id of ['sage','peer']) {
    assert.deepEqual(core.memories(id),[{eventId,occurredAt:102,source:'social.spoken',description:{status:'heard',
      speaker:'居民',place:'海景露台',text,muffled:false,directed:id==='sage'}}]);
    assert.deepEqual(events.confirmedResident(eventId,id),{speakerId:b.actorId,placeId:'terrace',targetId:'sage',
      atMs:1000,generation:b.generation,position:b.revision,listenerRevision:1,lease:b.lease});
  }
  assert.equal(events.confirmedResident(eventId,'late'),null);
  assert.deepEqual(core.memories('late'),[]);
  assert.equal(one('SELECT count(*) n FROM cognition_history').n,2);
  for(const table of ['turns','social_wakes','gate_attempt']) assert.equal(one(`SELECT count(*) n FROM ${table}`).n,0);
});

test('R20-04 · muffled views contain no transcript, including after a lost acknowledgement',t=>{
  const {core,events,speak,write,one}=fixture(t);
  core.setPlaceMeta('terrace',{acoustic:'muffled'});
  const eventId=speak();
  write(`CREATE TEMP TRIGGER miss BEFORE UPDATE ON outbox WHEN NEW.state='confirmed' AND OLD.attempts=0
    BEGIN SELECT RAISE(IGNORE); END`);
  core.drain();
  assert.equal(events.confirmedResident(eventId,'sage'),null);
  core.drain();
  assert.ok(events.confirmedResident(eventId,'sage'));
  assert.equal(core.memories('sage')[0].description.muffled,true);
  assert.equal(one('SELECT count(*) n FROM cognition_history').n,1);
  const row=one(`SELECT payload,description,projection FROM outbox JOIN inbox USING(eventId,consumerId,recipientRef,purpose)
    JOIN experiences USING(commitRef) JOIN cognition_history USING(commitRef)`);
  assert.ok(row && !JSON.stringify(row).includes(text));
});

for (const field of ['runtimeGeneration','permissionVersion']) {
  test(`R20-04 · ${field} change invalidates confirmation and filters unconsumed hearing`,t=>{
    const {core,events,speak,write,one}=fixture(t);
    const first=speak();core.drain();
    assert.ok(events.confirmedResident(first,'sage'));
    const second=speak();
    write(`UPDATE people SET ${field}=${field}+1 WHERE personaId='sage'`);
    core.drain();
    assert.equal(events.confirmedResident(first,'sage'),null);
    assert.equal(events.confirmedResident(second,'sage'),null);
    assert.equal(one('SELECT filtered FROM inbox WHERE eventId=?',second).filtered,1);
    assert.equal(one('SELECT count(*) n FROM cognition_history').n,1);
  });
}

test('R20-04 · missing outbox or mismatched speech aborts the whole player action',t=>{
  const {events,speak,write,one}=fixture(t);
  assert.throws(()=>events.publishResident('none'),/TRANSACTION_REQUIRED/);
  write(`CREATE TEMP TRIGGER no_delivery BEFORE INSERT ON outbox BEGIN SELECT RAISE(IGNORE); END`);
  assert.throws(speak,/MISSING_DELIVERY/);
  write(`CREATE TEMP TRIGGER changed AFTER INSERT ON player_receipts WHEN NEW.kind='say'
    BEGIN UPDATE social_speeches SET text='另一句' WHERE eventId=NEW.eventId; END`);
  assert.throws(speak,/INVALID_RESIDENT_SOURCE/);
  assert.equal(one("SELECT count(*) n FROM player_receipts WHERE kind='say'").n,0);
  for(const table of ['facts','fact_scope','outbox','social_speeches','social_hearing','player_hearing_pending'])
    assert.equal(one(`SELECT count(*) n FROM ${table}`).n,0,table);
});

test('R20-04 · neither pending rows alone, altered payload nor a forged revision authorize a hearing',t=>{
  const {core,store,events,speak,write,one}=fixture(t);
  const first=speak();core.drain();
  const second=speak();
  const third=speak();
  write(`UPDATE player_hearing_pending SET listenerRevision=listenerRevision+1 WHERE eventId='${first}';
    UPDATE outbox SET payload=json_set(payload,'$.directed',0) WHERE eventId='${second}';
    UPDATE player_receipts SET evidence='{}' WHERE eventId='${third}'`);
  assert.throws(()=>store.tx(()=>events.publishResident(third)),/INVALID_RESIDENT_SOURCE/);
  core.drain();
  for(const id of [first,second,third]) assert.equal(events.confirmedResident(id,'sage'),null);
  assert.equal(one('SELECT count(*) n FROM inbox').n,1);
  assert.equal(one("SELECT count(*) n FROM outbox WHERE state='NEEDS_ATTENTION'").n,2);
});

test('R20-04 · resident evidence requires explicit opt-in and cannot authorize ordinary publish',t=>{
  const {core,store,events,speak}=fixture(t);
  const eventId=speak();core.drain();
  const off=delivery({...store,scopeOf:()=>null});
  assert.equal(off.confirmedResident(eventId,'sage'),null);
  assert.throws(()=>store.tx(()=>off.publishResident(eventId)),/INVALID_RESIDENT_SOURCE/);
  assert.throws(()=>store.tx(()=>events.publish({eventId:'other',type:'social.spoken',worldShared:true,
    personaId:'sage',worldInstanceId:store.worldInstanceId,receiptId:'other',rootEventId:eventId,
    occurredAt:102,turnId:'',schemaVersion:1,visible:{}})),/MISSING_SCOPE/);
});
