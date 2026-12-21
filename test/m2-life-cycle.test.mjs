import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,data,result,sdk} from './ab-fixture.mjs';
import {sceneCatalogVersion} from '../src/tool-catalog.mjs';

const opts={bodyRule:2,catalogVersion:sceneCatalogVersion};
test('059 · floor food is directly usable; take invalidates the old reference and only the new one consumes',async t=>{
  const f=setup(t,opts);const room=(await f.add('sea')).people[0].session;
  await f.say(room,'fixture');let old,current;
  f.reply.push(i=>{
    const bread=data(i).scene.items.find(v=>v.uses?.includes('eat'));
    return tool('take',{itemRef:old=bread.itemRef});
  },i=>{
    assert.equal(result(i).status,'committed');current=result(i).itemRef;
    assert.ok(current && old!==current);return tool('eat',{itemRef:old});
  },i=>{
    assert.equal(result(i).reasonCode,'NOT_AVAILABLE');return tool('eat',{itemRef:current});
  },i=>{
    assert.equal(result(i).status,'committed');
    return tool('drink',{itemRef:data(i).scene.items.find(v=>v.uses?.includes('drink')).itemRef});
  },i=>{assert.equal(result(i).status,'committed');return sdk.assistantText('ok');});
  assert.equal(await f.pulse(false),'completed');
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n,2);
  assert.equal(f.one("SELECT portions FROM entity_consumables WHERE entityId='bread'").portions,3);
});

test('059 · two synthetic days of meals, idle decisions, night sleep and restart stay on one ledger',async t=>{
  let tick=43200;const f=setup(t,{...opts,worldClock:()=>tick});
  const room=(await f.add('sea')).people[0].session;
  await f.say(room,'fixture');
  f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations.find(v=>v.name==='小厨房').destinationRef}));
  assert.equal(await f.pulse(false),'completed');
  const count=()=>f.one('SELECT count(*) n FROM gate_attempt').n;
  const stock=()=>f.one("SELECT sum(portions) n FROM entity_consumables c LEFT JOIN entity_origins o ON o.entityId=c.entityId WHERE o.entityId IS NULL AND c.kind IN ('food','water')").n;
  const supply=stock(),start=count(),initialRequests=f.requests.length;let meals=0,sleeps=0,free=0,turns=0;
  for(let step=1;step<=96;step++) {
    f.wait(1800);tick+=1800;
    if ([12,26,60,74].includes(step)) {
      const n=count();await f.restart();assert.equal(count(),n);
    }
    const first=f.requests.length;const choices=[];
    const decide=i=>{
      if (f.requests.length===first+1) {
        turns++;
        const {life,scene}=data(i);
        for(const [name,key] of [['eat','hunger'],['drink','thirst']]) if(life.body[key]==='high') {
          const food=scene.items.find(v=>v.uses?.includes(name)&&v.portions>0&&(name!=='drink'||v.name==='饮水桶'))??scene.items.find(v=>v.uses?.includes(name)&&v.portions>0);
          assert.ok(food);choices.push(tool(name,{itemRef:food.itemRef}));meals++;
        }
        if (tick%86400===22*3600) {choices.push(tool('sleep',{duration:8*3600-30}));sleeps++;}
        if (!choices.length) free++;
      } else assert.ok(['committed','accepted'].includes(result(i).status));
      return choices.shift()??sdk.assistantText('');
    };
    f.reply.push(decide,decide,decide,decide);await f.pulse();f.reply.length=0;
    assert.equal(choices.length,0);
  }
  assert.deepEqual({turns,free,meals,sleeps,attempts:count()-start},{turns:64,free:37,meals:31,sleeps:2,attempts:97});
  assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE action='sleep' AND status='completed' AND progress=total").n,2);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='item.consumed'").n,meals);
  assert.equal(supply-stock(),meals);assert.equal(count()-start,f.requests.length-initialRequests);
  assert.equal(f.one("SELECT count(*) n FROM gate_attempt WHERE state!='settled'").n,0);
  assert.equal(f.one('SELECT count(*) n FROM appointments').n,0);
  assert.equal(f.one('PRAGMA foreign_key_check'),undefined);
  t.diagnostic(JSON.stringify({turns,free,meals,sleeps,attempts:count()-start}));
});
