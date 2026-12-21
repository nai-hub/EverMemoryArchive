import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start,seed} from './c-object-fixture.mjs';
import {setup,tool,result,data,sdk,world} from './ab-fixture.mjs';

function fixture(t,initial=seed){
  const f=start(':memory:',initial);t.after(f.close);
  const c=f.actor('reader'),refs=()=>f.refs(c);
  const call=(name,args)=>f.world.dispatch(c,f.action(name,args));
  const change=(name,item)=>call(name,{targetRef:refs()[item].itemRef});
  return {...f,c,items:refs,call,change};
}
const rejected=r=>assert.equal(r.visible.status,'rejected');
const committed=r=>assert.equal(r.visible.status,'committed');
const supply=f=>f.db.prepare(`SELECT batch,ordinal,vesselId AS vessel,consumedBy IS NOT NULL spent FROM entity_portions ORDER BY batch,ordinal`).all().map(x=>({...x}));

test('G07/10 S-DET · openTown native tools, same controls on window and cabinet, finite water and I08',async t=>{
  const f=setup(t),p=(await f.add('reader')).people[0];
  const ask=async fn=>{
    let answer;await f.say(p.session,'test');
    f.reply.push(i=>fn(data(i).scene,i.tools),i=>{answer=result(i);return sdk.assistantText('OK');});
    assert.equal(await f.pulse(),'completed');assert.ok(answer);return answer;
  };
  const find=(scene,name)=>scene.items.find(i=>i.name===name);
  const moved=await ask(s=>tool('move',{destinationRef:s.destinations.find(x=>x.name==='小厨房').destinationRef}));
  assert.equal(moved.status,'committed');
  for(const name of ['朝海的窗','木柜']) for(const operation of ['open','close']) {
    const answer=await ask((s,tools)=>{
      assert.ok(tools.some(t=>t.name===operation));
      assert.equal(!!find(s,'蓝杯'),name==='木柜'&&operation==='close');
      return tool(operation,{targetRef:find(s,name).itemRef});
    });
    assert.equal(answer.opened,operation==='open');assert.doesNotMatch(JSON.stringify(answer),/蓝杯|cup-blue/);
  }
  const poured=await ask(s=>{const v=find(s,'白杯');return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[find(s,'玻璃水壶').itemRef]});});
  assert.equal(poured.portions,1);await f.restart();
  const drank=await ask(s=>tool('drink',{itemRef:find(s,'白杯').itemRef}));
  assert.equal(drank.portions,0);assert.equal(drank.body.thirst,'low');assert.equal(drank.body.temperature,'comfortable');
  assert.equal(f.one("SELECT count(*) n FROM cognition_history WHERE source='object.changed'").n,6);
  assert.equal(f.one(`SELECT count(*) n FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
    JOIN facts f ON f.receiptId=n.receiptId JOIN inbox i USING(eventId) JOIN experiences x USING(commitRef)
    WHERE n.state='returned' AND f.kind='object.changed' AND n.callId=json_extract(w.origin,'$.callId')`).n,6);
  assert.equal(f.one("SELECT count(*) n FROM outbox WHERE state!='confirmed'").n,0);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,14);
  assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n,0);
  assert.equal(f.one('SELECT count(*) n FROM entity_portions WHERE consumedBy IS NOT NULL').n,1);
});

test('G07 native observe pagination keeps observation and interrupt; partial pages give no empty-room claim',async t=>{
  const items=Array.from({length:40},(_,i)=>({id:'a'+i,placeId:'study',name:'物件'+i}));
  const f=setup(t,{world:{...world,items}}),p=(await f.add('reader')).people[0],seen=[];
  await f.say(p.session,'{"name":"open"}');
  f.reply.push(i=>{const v=data(i).scene;seen.push(...v.items);
    assert.ok(i.tools.some(x=>x.name==='controlActivity'));assert.ok(i.tools.some(x=>x.name==='observe'));
    return tool('observe',{areaRef:v.nextAreaRef});},i=>{
    const v=result(i);seen.push(...v.items);return tool('observe',{areaRef:v.nextAreaRef});
  },i=>{seen.push(...result(i).items);return sdk.assistantText('{"tool":"take"}');});
  assert.equal(await f.pulse(),'completed');assert.equal(new Set(seen.map(v=>v.name)).size,40);
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n,0);
  assert.equal(f.one("SELECT count(*) n FROM cognition_history WHERE source='perception.local' AND claimKey IS NULL").n,2);
});

test('G10 atomic movement of a portion, 100 duplicates, stale/full, empty and wrong affordances',t=>{
  const f=fixture(t),{c,world:w}=f;
  const before=supply(f);assert.deepEqual(before,[{batch:'jug',ordinal:1,vessel:'jug',spent:0}]);
  const cmd=f.pour(c),bad={...cmd,args:{...cmd.args,affordanceRef:'other'}};
  rejected(w.dispatch(c,{...bad,callId:'wrong'}));assert.deepEqual(supply(f),before);
  const answer=w.dispatch(c,cmd);committed(answer);
  for(let i=0;i<100;i++) assert.equal(w.dispatch(c,cmd).receiptId,answer.receiptId);
  assert.equal(w.dispatch(c,bad).visible.reasonCode,'CONFLICT');
  assert.deepEqual(supply(f),[{...before[0],vessel:'cup'}]);
  rejected(w.dispatch(c,{...cmd,callId:'stale'}));
  rejected(w.dispatch(c,f.pour(c,'小杯')));
  const cup=f.items()['杯'];assert.equal(cup.affordanceRef,undefined);
  const event=f.call('drink',{itemRef:cup.itemRef});committed(event);
  assert.deepEqual(supply(f),[{...before[0],vessel:null,spent:1}]);
  assert.equal(f.one('SELECT consumedBy FROM entity_portions').consumedBy,event.receiptId);
  assert.equal(f.one("SELECT thirst FROM mat_bodies WHERE personaId='reader'").thirst,300);
  rejected(f.call('drink',{itemRef:f.items()['杯'].itemRef}));
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n,2);
  assert.equal(f.one('SELECT count(*) n FROM entity_transient_occupancy').n,0);
});

test('G10 blocked cabinet, nested take and put, closed ABA, cyclic containment and one slot',t=>{
  const f=fixture(t);assert.equal(f.items()['笔'],undefined);
  committed(f.change('open','柜'));const pen=f.items()['笔'];assert.equal(pen.inside,'柜');
  committed(f.change('close','柜'));rejected(f.call('inspect',{targetRef:pen.itemRef}));
  committed(f.change('open','柜'));rejected(f.call('take',{itemRef:pen.itemRef}));
  const take=name=>f.call('take',{itemRef:f.items()[name].itemRef});
  const put=(name,to)=>f.call('put',{itemRef:f.items()[name].itemRef,destinationRef:f.items()[to].destinationRef});
  committed(take('笔'));committed(put('笔','盒'));assert.equal(f.items()['盒'].destinationRef,undefined);
  committed(take('盒'));committed(put('盒','柜'));committed(take('柜'));
  rejected(put('柜','柜'));committed(take('笔'));rejected(put('柜','盒'));
  assert.equal(f.one("SELECT holderId FROM world_entities WHERE id='storage'").holderId,'reader');
  assert.equal(f.refs(f.actor('other'))['盒'],undefined);
  rejected(take('窗'));
});

for(const protection of ['owner','occupancy','darkness','unsupported']) test(`G10 denied ${protection}, no fallback`,t=>{
  const custom=structuredClone(seed);
  if(protection==='owner') custom.objects[0].owner='other';
  const f=fixture(t,custom),before=supply(f),{c}=f;
  const cmd=f.pour(c);
  if(protection==='occupancy') f.db.exec("INSERT INTO entity_transient_occupancy VALUES('jug','other','temporary',5000)");
  if(protection==='darkness') f.db.exec('UPDATE mat_lights SET lit=0,revision=revision+1');
  if(protection==='unsupported') f.db.exec("UPDATE world_entities SET rule=99 WHERE id='jug'");
  rejected(f.world.dispatch(c,cmd));assert.deepEqual(supply(f),before);
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n,0);
  if(protection==='owner') committed(f.world.dispatch(f.actor('other'),f.pour(f.actor('other'))));
});

for(const table of ['entity_portions','mat_bodies','world_entities','world_calls','world_effects','outbox']) test(`G10 fault after ${table} rolls back resources, body and receipts`,t=>{
  const f=fixture(t),{c}=f;
  const isDrink=table==='mat_bodies';if(isDrink) committed(f.world.dispatch(c,f.pour(c)));
  const cmd=isDrink?f.action('drink',{itemRef:f.items()['杯'].itemRef}):f.pour(c);
  const snap=()=>['world_entities','entity_portions','mat_bodies','entity_transient_occupancy','world_calls','world_effects','facts','outbox']
    .map(k=>f.db.prepare('SELECT * FROM '+k+' ORDER BY rowid').all());
  const before=snap();
  const operation=['world_entities','entity_portions','mat_bodies'].includes(table)?'UPDATE':'INSERT';
  f.db.exec(`CREATE TRIGGER fail AFTER ${operation} ON ${table} BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  assert.throws(()=>f.world.dispatch(c,cmd),/interrupted/);assert.deepEqual(snap(),before);
  f.db.exec('DROP TRIGGER fail');committed(f.world.dispatch(c,cmd));assert.equal(supply(f).length,1);
});

test('G10 two independent writers observe one remaining portion, only one commits', {timeout:15000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ema-c-water-')),file=join(dir,'test.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));start(file).close();
  const procs=['reader','other'].map(persona=>fork(new URL('./c-object-fixture.mjs',import.meta.url),['c-object-race',file,persona],{execArgv:[]}));
  t.after(()=>{for(const p of procs) if(p.exitCode===null) p.kill();});
  const nextMessage=p=>once(p,'message').then(([value])=>value);
  const closed=procs.map(p=>once(p,'exit'));
  assert.deepEqual(await Promise.all(procs.map(nextMessage)),['ready','ready']);
  const statuses=procs.map(nextMessage);for(const p of procs)p.send('go');
  assert.deepEqual((await Promise.all(statuses)).flat().sort(),['committed','rejected']);
  assert.deepEqual(await Promise.all(closed),[[0,null],[0,null]]);
  for(let i=0;i<3;i++) {
    const f=start(file,null);
    try {assert.equal(supply(f).length,1);assert.ok(['cup','small'].includes(supply(f)[0].vessel));
      assert.equal(f.one('SELECT count(*) n FROM world_effects').n,1);assert.equal(f.one('SELECT count(*) n FROM facts').n,1);
    }finally{f.close();}
  }
});

test('G07 I03 → I05 · a window on the second page can be opened within the same turn',async t=>{
  const items=Array.from({length:16},(_,i)=>({id:'a'+i,placeId:'study',name:'物件'+i}));
  const objects=[{...world.objects[0],placeId:'study'}];
  const f=setup(t,{world:{...world,items,objects,facilities:[]}}),p=(await f.add('reader')).people[0];
  await f.say(p.session,'test');
  f.reply.push(i=>{
    const v=data(i).scene;
    assert.equal(v.items.length,16);assert.ok(v.nextAreaRef);
    assert.doesNotMatch(JSON.stringify(v),/朝海的窗|casement/);
    assert.ok(i.tools.some(x=>x.name==='open'));
    assert.ok(!i.tools.some(x=>x.name==='close'||x.name==='use'));
    return tool('observe',{areaRef:v.nextAreaRef});
  },i=>{
    const v=result(i);assert.equal(v.items[0].name,'朝海的窗');
    return tool('open',{targetRef:v.items[0].itemRef});
  },i=>{assert.equal(result(i).opened,true);return sdk.assistantText('OK');});
  assert.equal(await f.pulse(),'completed');assert.equal(f.one("SELECT opened FROM entity_containers WHERE entityId='casement'").opened,1);
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n,1);
});

test('G10 full destination with remaining water, expired occupancy, permitted non-owner and fresh references',t=>{
  const initial=structuredClone(seed);Object.assign(initial.objects[0],{owner:'other',users:['reader'],water:2});
  const f=fixture(t,initial),{c}=f,first=f.pour(c);
  f.db.exec("INSERT INTO entity_transient_occupancy VALUES('jug','other','expired',1000)");
  committed(f.world.dispatch(c,first));const before=supply(f);
  assert.deepEqual(before.map(x=>x.vessel),['cup','jug']);
  const full=f.items()['杯'];assert.equal(full.portions,1);
  rejected(f.call('use',{...first.args,targetRef:full.itemRef,inputRefs:[f.items()['壶'].itemRef]}));
  assert.deepEqual(supply(f),before);assert.equal(f.one('SELECT count(*) n FROM entity_transient_occupancy').n,0);
  const taken=f.call('take',{itemRef:full.itemRef});committed(taken);
  assert.equal(taken.visible.itemRef,f.items()['杯'].itemRef);
  committed(f.call('drink',{itemRef:taken.visible.itemRef}));
  assert.deepEqual(supply(f).map(x=>[x.vessel,x.spent]),[[null,1],['jug',0]]);
});

test('G10 moving a container cannot bypass permissions on its contents or a child reservation',t=>{
  const initial=structuredClone(seed);initial.objects[4].owner='other';
  const f=fixture(t,initial);committed(f.change('open','柜'));
  rejected(f.call('take',{itemRef:f.items()['柜'].itemRef}));
  const other=f.actor('other'),cmd=f.action('take',{itemRef:f.refs(other)['柜'].itemRef});
  f.db.exec("INSERT INTO entity_transient_occupancy VALUES('pencil','reader','reserved',2000)");
  rejected(f.world.dispatch(other,cmd));
  assert.equal(f.one("SELECT placeId FROM world_entities WHERE id='storage'").placeId,'desk');
  assert.equal(f.one("SELECT parentId FROM world_entities WHERE id='pencil'").parentId,'storage');
});

test('G10 reject invalid seed and full mixed floor without losing the held cup',t=>{
  for(const corrupt of [
    o=>{o[0].water=-1;},o=>{o[0].water=4;},o=>{o[0].rule=9;},o=>{o[0].users=['other'];},
    o=>{o[1].id='jug';},o=>{o[2].inside='storage';},o=>{o[2].script='action';},
    o=>{delete o[3].placeId;o[3].inside='box';delete o[5].placeId;o[5].inside='storage';},
  ]) {
    const initial=structuredClone(seed);corrupt(initial.objects);assert.throws(()=>start(':memory:',initial));
  }
  const initial=structuredClone(seed);delete initial.objects[1].placeId;initial.objects[1].holder='reader';
  initial.items=Array.from({length:59},(_,i)=>({id:'loose-'+i,name:'石头'+i,placeId:'desk'}));
  const f=fixture(t,initial),s=f.world.snapshot(f.c);
  assert.equal(s.items.length,64);rejected(f.call('put',{itemRef:f.items()['杯'].itemRef,destinationRef:s.place.destinationRef}));
  assert.equal(f.one("SELECT holderId FROM world_entities WHERE id='cup'").holderId,'reader');
  initial.items.push({id:'more',name:'第65件',placeId:'desk'});assert.throws(()=>start(':memory:',initial));
});

for(const table of ['world_calls','world_effects','facts','fact_scope','outbox']) test(`G10 silent zero-row ${table} aborts the whole transfer`,t=>{
  const f=fixture(t),before=supply(f);
  f.db.exec(`CREATE TRIGGER fail BEFORE INSERT ON ${table} BEGIN SELECT RAISE(IGNORE); END`);
  assert.throws(()=>f.world.dispatch(f.c,f.pour(f.c)),/MISSING/);
  assert.deepEqual(supply(f),before);
  for(const k of ['world_calls','world_effects','facts','fact_scope','outbox','entity_transient_occupancy'])
    assert.equal(f.one('SELECT count(*) n FROM '+k).n,0);
});

test('G10 absent or unsupported batch provenance cannot be used to create water',t=>{
  const f=fixture(t),cmd=f.pour(f.c),before=supply(f);
  f.db.exec("UPDATE entity_origins SET initialPortions=0 WHERE entityId='jug'");
  rejected(f.world.dispatch(f.c,cmd));assert.deepEqual(supply(f),before);
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n,0);
});

test('G10 two water origins remain distinct in one vessel through transfer and consumption',t=>{
  const initial=structuredClone(seed);initial.objects[1].capacity=2;initial.objects[2].water=1;
  const f=fixture(t,initial),{c}=f;
  const verify=()=>{
    const rows=f.db.prepare(`SELECT b.entityId AS id,b.initialPortions,count(p.vesselId) remaining,count(p.consumedBy) spent
      FROM entity_origins b JOIN entity_portions p ON b.entityId=p.batch GROUP BY b.entityId ORDER BY b.entityId`).all();
    assert.equal(rows.length,2);
    for(const r of rows) assert.equal(r.initialPortions,r.remaining+r.spent);
    return rows.map(r=>r.spent);
  };
  for(const source of ['小杯','壶']) {
    committed(f.world.dispatch(c,f.pour(c,'杯',source)));assert.deepEqual(verify(),[0,0]);
  }
  assert.deepEqual(supply(f).map(x=>x.vessel),['cup','cup']);
  committed(f.call('drink',{itemRef:f.items()['杯'].itemRef}));assert.deepEqual(verify(),[1,0]);
  committed(f.call('drink',{itemRef:f.items()['杯'].itemRef}));assert.deepEqual(verify(),[1,1]);
});

test('G07 explicit open alone does not authorize close, transfer, take or drinking',t=>{
  const f=fixture(t),before=supply(f);
  const policy={enabled:true,tools:['observe','open'],catalogVersion:'ema-tools/1'};
  const preview=f.rt.previewToolMigration('reader',1,policy);
  assert.ok(f.rt.authorizeToolMigration('reader',1,{...policy,previewDigest:preview.previewDigest}));
  const c={...f.c,permissionVersion:2,runtimeGeneration:2};
  const call=(name,args)=>f.world.dispatch(c,f.action(name,args));
  committed(call('open',{targetRef:f.refs(c)['窗'].itemRef}));
  const v=f.refs(c);assert.deepEqual(v['窗'].uses,[]);assert.deepEqual(v['壶'].uses,[]);
  rejected(call('close',{targetRef:v['窗'].itemRef}));
  rejected(call('drink',{itemRef:v['壶'].itemRef}));rejected(call('take',{itemRef:v['壶'].itemRef}));
  assert.deepEqual(supply(f),before);
});

test('W01/G10 public map reads live placements, including new definitions and duplicate names, without granting actor access',async t=>{
  const custom=structuredClone(world);
  custom.objects.push({id:'new-model',rule:1,shape:'solid',placeId:'kitchen',name:'海螺标本'},
    {id:'another-model',rule:1,shape:'solid',placeId:'study',name:'海螺标本'});
  const f=setup(t,{world:custom}),p=(await f.add('reader')).people[0];
  const items=async()=> (await f.state()).world.items;
  const kitchen=async()=> (await items()).filter(i=>i.placeId==='kitchen');
  const find=async name=>(await kitchen()).find(i=>i.name===name);
  const initial=await items();
  assert.deepEqual(initial.filter(i=>i.name==='海螺标本').map(i=>i.placeId).sort(),['kitchen','study']);
  assert.equal((await find('蟹肉饭团')).kind,'food');
  assert.equal((await find('木柜')).opened,false);
  assert.equal((await find('白杯')).portions,0);
  assert.equal((await find('玻璃水壶')).portions,2);
  assert.equal(await find('蓝杯'),undefined);
  assert.doesNotMatch(JSON.stringify(initial),/itemRef|destinationRef|affordance|sourceEvent|definitionDigest|holder|owner|users|receipt|batch/);
  assert.deepEqual(await items(),initial);assert.equal(f.requests.length,0);
  async function ask(fn) {
    f.wait();await f.say(p.session,'test');
    f.reply.push(i=>fn(data(i).scene));assert.equal(await f.pulse(false),'completed');
    assert.equal(result(f.requests.at(-1)).status,'committed');
  }
  await ask(s=>{
    assert.ok(!s.items.some(i=>i.name==='木柜'));
    return tool('move',{destinationRef:s.destinations.find(d=>d.name==='小厨房').destinationRef});
  });
  await ask(s=>tool('open',{targetRef:s.items.find(i=>i.name==='木柜').itemRef}));
  assert.equal((await find('木柜')).opened,true);
  assert.equal(await find('蓝杯'),undefined);
  await ask(s=>tool('take',{itemRef:s.items.find(i=>i.name==='蓝杯').itemRef}));
  assert.equal(await find('蓝杯'),undefined);
  await ask(s=>tool('put',{itemRef:s.inventory.find(i=>i.name==='蓝杯').itemRef,destinationRef:s.place.destinationRef}));
  assert.equal((await find('蓝杯')).portions,0);
  await ask(s=>{
    const cup=s.items.find(i=>i.name==='蓝杯');
    return tool('use',{targetRef:cup.itemRef,affordanceRef:cup.affordanceRef,inputRefs:[s.items.find(i=>i.name==='玻璃水壶').itemRef]});
  });
  await f.restart();
  assert.equal((await find('蓝杯')).portions,1);assert.equal((await find('玻璃水壶')).portions,1);
  assert.equal((await items()).length,initial.length+1);
});

test('W01/G10 public map excludes restricted, dark, invalid and unsupported placements',async t=>{
  const f=setup(t);await f.add('reader');
  const kitchen=async()=> (await f.state()).world.items.filter(i=>i.placeId==='kitchen').map(i=>i.name);
  assert.ok((await kitchen()).includes('木柜'));
  f.db.exec(`UPDATE mat_lights SET lit=0 WHERE place='kitchen'`);
  assert.deepEqual(await kitchen(),[]);
  f.db.exec(`UPDATE mat_lights SET lit=1 WHERE place='kitchen';
    UPDATE world_place_meta SET isPrivate=1 WHERE placeId='kitchen'`);
  assert.deepEqual(await kitchen(),[]);
  f.db.exec(`UPDATE world_place_meta SET isPrivate=0 WHERE placeId='kitchen';
    UPDATE world_entities SET owner='reader' WHERE id='cup-white';
    UPDATE world_entities SET rule=99 WHERE id='cupboard';
    UPDATE entity_origins SET sourceEvent='invalid' WHERE entityId='casement';
    UPDATE entity_origins SET initialPortions=0 WHERE entityId='jug'`);
  assert.deepEqual((await kitchen()).sort(),[...world.items,...world.facilities].filter(i=>i.placeId==='kitchen').map(i=>i.name).sort());
  assert.equal(f.requests.length,0);
});

test('EO-03 · depleted vessels refill from matWater sources (ground, held, depletion, CONTAINER_FULL, dish reject) keeping entity_origins/entity_portions/restock conservation',async t=>{
  const f=setup(t),p=(await f.add('reader')).people[0];
  const ask=async fn=>{
    let answer;await f.say(p.session,'test');
    f.reply.push(i=>fn(data(i).scene),i=>{answer=result(i);return sdk.assistantText('OK');});
    assert.equal(await f.pulse(),'completed');assert.ok(answer);return answer;
  };
  const find=(scene,name)=>[...scene.items,...scene.inventory].find(i=>i.name===name);

  // Restock creates 补给饮用水 (no entity_origins row) when water < 96
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='water'").portions,96);
  // Drink 5 portions from 一壶凉水 (study, 6 -> 1) and take it into inventory
  for (let n=5;n>=1;n--) assert.equal((await ask(s=>tool('drink',{itemRef:find(s,'一壶凉水').itemRef}))).portions,n);
  assert.equal((await ask(s=>tool('take',{itemRef:find(s,'一壶凉水').itemRef}))).status,'committed');
  // Move to kitchen and open cupboard
  assert.equal((await ask(s=>tool('move',{destinationRef:s.destinations.find(d=>d.name==='小厨房').destinationRef}))).status,'committed');
  assert.equal((await ask(s=>tool('open',{targetRef:find(s,'木柜').itemRef}))).opened,true);

  // Consume 1 portion of 饮水桶 so restock produces a 1-portion 补给饮用水, then restock
  assert.equal((await ask(s=>tool('drink',{itemRef:find(s,'饮水桶').itemRef}))).portions,95);
  const restock1=await f.send('restock',{});
  assert.deepEqual(restock1.restocked,{food:0,water:1});
  const supplyRow=f.one("SELECT e.id FROM world_entities e LEFT JOIN entity_origins o ON o.entityId=e.id WHERE e.name='补给饮用水' AND o.entityId IS NULL");
  assert.ok(supplyRow);

  // Deplete 玻璃水壶 (2 -> 0) by pouring into 白杯 and 蓝杯 and drinking both
  assert.equal((await ask(s=>{const v=find(s,'白杯');return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[find(s,'玻璃水壶').itemRef]});})).portions,1);
  assert.equal((await ask(s=>tool('drink',{itemRef:find(s,'白杯').itemRef}))).portions,0);
  assert.equal((await ask(s=>{const v=find(s,'蓝杯');return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[find(s,'玻璃水壶').itemRef]});})).portions,1);
  assert.equal((await ask(s=>tool('drink',{itemRef:find(s,'蓝杯').itemRef}))).portions,0);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions,0);

  // 1) Refill depleted 玻璃水壶 from ground 补给饮用水 (last drop depletes 补给饮用水 & clears it from scene)
  const fillJug=await ask(s=>{
    const v=find(s,'玻璃水壶'),src=find(s,'补给饮用水');
    assert.match(v.affordance,/water source or vessel/);
    return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[src.itemRef]});
  });
  assert.equal(fillJug.status,'committed');
  assert.equal(fillJug.portion,1);
  assert.equal(fillJug.portions,1);
  assert.equal(f.one("SELECT placeId,holderId,parentId FROM world_entities WHERE id=?",supplyRow.id).placeId,null);
  assert.equal(f.one("SELECT count(*) n FROM entity_origins WHERE entityId=?",supplyRow.id).n,0);

  // restock() accounting remains accurate (95 in 饮水桶 => restocks 1)
  const restock2=await f.send('restock',{});
  assert.deepEqual(restock2.restocked,{food:0,water:1});

  // 2) Refill depleted 白杯 from HELD 一壶凉水 (last drop clears 一壶凉水 from hand & scene)
  const fillCupFromHeld=await ask(s=>{
    const v=find(s,'白杯'),src=find(s,'一壶凉水');
    assert.ok(s.inventory.some(i=>i.name==='一壶凉水'));
    return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[src.itemRef]});
  });
  assert.equal(fillCupFromHeld.status,'committed');
  assert.equal(fillCupFromHeld.portions,1);
  assert.equal(f.one("SELECT placeId,holderId,parentId FROM world_entities WHERE id='glass'").holderId,null);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='glass'").portions,0);

  // 3) Full vessel (白杯 capacity=1, portions=1) rejects refill with CONTAINER_FULL without wasting source water
  const fullReject=await ask(s=>{
    const v=find(s,'白杯'),src=find(s,'饮水桶');
    return tool('use',{targetRef:v.itemRef,affordanceRef:'stale-or-fill',inputRefs:[src.itemRef]});
  });
  assert.deepEqual(fullReject,{status:'rejected',reasonCode:'CONTAINER_FULL'});
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='water'").portions,95);

  // 4) Refill 玻璃水壶 from ground 饮水桶, pour to 蓝杯, and drink both 白杯 and 蓝杯
  const fillJugBucket=await ask(s=>{
    const v=find(s,'玻璃水壶'),src=find(s,'饮水桶');
    return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[src.itemRef]});
  });
  assert.equal(fillJugBucket.status,'committed');
  assert.equal(fillJugBucket.portions,2);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='water'").portions,94);
  assert.equal((await ask(s=>{
    const v=find(s,'蓝杯');
    return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[find(s,'玻璃水壶').itemRef]});
  })).portions,1);
  assert.equal((await ask(s=>tool('drink',{itemRef:find(s,'蓝杯').itemRef}))).portions,0);
  assert.equal((await ask(s=>tool('drink',{itemRef:find(s,'白杯').itemRef}))).portions,0);

  // 5) Flavored/quality dish.* water (e.g. 热薄荷茶 / 温热白开水) is rejected with INCOMPATIBLE
  f.db.exec(`
    INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES('tea-dish','dish.hot_mint_tea','热薄荷茶',1,0,NULL,'[]','kitchen',NULL,NULL,'{}',1);
    INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags,recovery,quality,flavor,sensation,temperatureDelta)
    VALUES('tea-dish','water',1,2,2,'["dish","prepared","beverage","non_cookable"]',1500,'fine','["cool_mint"]','温热',240);
    INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions)
    VALUES('tea-dish','env:craft:tea-dish',1,1000,'d1',2);
  `);
  const dishReject=await ask(s=>{
    const v=find(s,'白杯'),src=find(s,'热薄荷茶');
    return tool('use',{targetRef:v.itemRef,affordanceRef:v.affordanceRef,inputRefs:[src.itemRef]});
  });
  assert.deepEqual(dishReject,{status:'rejected',reasonCode:'INCOMPATIBLE'});
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='tea-dish'").portions,2);

  // 6) Verify entity_origins.initialPortions === remaining + spent & supported() keeps all vessels visible
  const originRows=f.db.prepare(`SELECT o.entityId,o.initialPortions,count(p.vesselId) remaining,count(p.consumedBy) spent
    FROM entity_origins o LEFT JOIN entity_portions p ON p.batch=o.entityId
    WHERE o.entityId IN ('jug','cup-white','cup-blue') GROUP BY o.entityId ORDER BY o.entityId`).all();
  assert.equal(originRows.length,3);
  for (const r of originRows) assert.equal(r.initialPortions,r.remaining+r.spent);
  const stateItems=(await f.state()).world.items.filter(i=>i.placeId==='kitchen');
  assert.equal(stateItems.find(i=>i.id==='jug')?.portions,1);
  assert.equal(stateItems.find(i=>i.id==='cup-white')?.portions,0);
  assert.equal((await ask(s=>{const b=find(s,'蓝杯');assert.equal(b.portions,0);return tool('observe',{});})).items.some(i=>i.name==='玻璃水壶'),true);
});

test('EO-03 · matWater inside open container refills outside & co-located vessels, increments ancestor revision once, clears locks, and rolls back on ancestor occupancy',t=>{
  const custom=structuredClone(seed);
  custom.items=[{id:'bucket',placeId:'desk',name:'水桶',kind:'water',portions:3}];
  custom.objects=[
    {rule:1,shape:'vessel',placeId:'desk',name:'壶',id:'jug',capacity:3,water:0},
    {rule:1,shape:'vessel',inside:'storage',name:'杯',id:'cup',capacity:1,water:0},
    {rule:1,shape:'vessel',placeId:'desk',name:'小杯',id:'small',capacity:1,water:0},
    {rule:1,shape:'storage',placeId:'desk',name:'柜',id:'storage',capacity:4,opened:true},
  ];
  const f=fixture(t,custom),{c}=f;
  // Move 水桶 into opened 柜
  committed(f.call('take',{itemRef:f.items()['水桶'].itemRef}));
  committed(f.call('put',{itemRef:f.items()['水桶'].itemRef,destinationRef:f.items()['柜'].destinationRef}));

  const revBefore1=f.one("SELECT revision FROM world_entities WHERE id='storage'").revision;
  // 1) Refill outside 小杯 from 水桶 inside 柜
  const outRes=f.world.dispatch(c,f.pour(c,'小杯','水桶'));
  committed(outRes);
  assert.equal(outRes.visible.portions,1);
  assert.equal(f.one("SELECT revision FROM world_entities WHERE id='storage'").revision,revBefore1+1);
  assert.equal(f.one("SELECT count(*) n FROM entity_transient_occupancy").n,0);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bucket'").portions,2);

  // 2) Refill co-located 杯 (also inside 柜) from 水桶 (inside 柜); 柜 revision increments once (not twice)
  const revBefore2=f.one("SELECT revision FROM world_entities WHERE id='storage'").revision;
  const inRes=f.world.dispatch(c,f.pour(c,'杯','水桶'));
  committed(inRes);
  assert.equal(inRes.visible.portions,1);
  assert.equal(f.one("SELECT revision FROM world_entities WHERE id='storage'").revision,revBefore2+1);
  assert.equal(f.one("SELECT count(*) n FROM entity_transient_occupancy").n,0);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bucket'").portions,1);

  // Conservation check on entity_origins / entity_portions
  for (const r of f.db.prepare(`SELECT o.entityId,o.initialPortions,count(p.vesselId) remaining,count(p.consumedBy) spent
    FROM entity_origins o LEFT JOIN entity_portions p ON p.batch=o.entityId
    WHERE o.entityId IN ('small','cup') GROUP BY o.entityId`).all()) {
    assert.equal(r.initialPortions,r.remaining+r.spent);
  }

  // 3) Unexpired occupancy on ancestor container 柜 intercepts refill without partial water deduction
  const staleCmd=f.pour(c,'壶','水桶');
  f.db.exec("INSERT INTO entity_transient_occupancy VALUES('storage','other','busy',5000)");
  rejected(f.world.dispatch(c,staleCmd));
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bucket'").portions,1);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions,0);
  f.db.exec("DELETE FROM entity_transient_occupancy WHERE receiptId='busy'");

  // 4) Commit-time OBJECT_FENCE on ancestor container 柜 after consumeWaterPortion rolls back water atomically
  const snap=()=>['world_entities','entity_consumables','entity_origins','entity_portions','entity_transient_occupancy','world_calls','world_effects','facts']
    .map(k=>f.db.prepare('SELECT * FROM '+k+' ORDER BY rowid').all());
  const raceCmd=f.pour(c,'壶','水桶');
  const before=snap();
  f.db.exec(`CREATE TRIGGER race_storage AFTER UPDATE OF revision ON world_entities WHEN NEW.id='bucket' BEGIN
    INSERT INTO entity_transient_occupancy VALUES('storage','other','race',5000);
  END`);
  assert.throws(()=>f.world.dispatch(c,raceCmd),/OBJECT_FENCE/);
  assert.deepEqual(snap(),before);
  f.db.exec('DROP TRIGGER race_storage');
  committed(f.world.dispatch(c,raceCmd));
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='jug'").portions,1);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE id='bucket' AND placeId IS NULL AND holderId IS NULL AND parentId IS NULL").n,1);
});
