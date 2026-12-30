import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { labWorld, settleLab } from '../src/harbor-world.mjs';
import { harborMap, harborLanding, harborFriend, harborMeeting } from '../src/harbor-path.mjs';
import { inReach, course } from '../src/coast-path.mjs';

function fixture(t, file) {
  let now=1000;
  const lab=labWorld({file,clock:()=>now,coast:true,harbor:true});
  const {player,store,core}=lab;
  t.after(()=>{if(store.db.isOpen)core.close();});
  const send=(ref,extra={},status='committed')=>{
    const input={ref,...extra,requestId:randomUUID()};
    assert.equal(player.act(input).status,status);
    return input;
  };
  const see=player.state;
  const move=id=>{
    send(see().exits.find(e=>e.id===id).ref,{},'moving');
    core.advance(store.db.prepare('SELECT tick FROM world_clock').get().tick+2);settleLab(lab);
  };
  const walk=point=>send(see().walk.ref,{walk:{...point,run:true}},'moving');
  const land=()=>{now+=see().walk.motion.remainingMs;settleLab(lab);};
  send(see().join);
  return {see,move,walk,land,store,player,core,send};
}

test('Harbor · first meeting requires a committed directed greeting, survives reopening and respects reauthorization',t=>{
  const temp=mkdtempDisposableSync(join(tmpdir(),'harbor-journal-'));
  t.after(()=>temp.remove());
  const file=join(temp.path,'town.sqlite');
  const {see,send,move,core,player}=fixture(t,file);
  const first=see().listeners[0];
  assert.deepEqual(see().album,[]);
  move('beach');send(first.ref,{text:'迟到的招呼'},'blocked');
  assert.deepEqual(see().album,[]);
  const say=send(see().listeners[0].ref,{text:'一只只有我知道名字的海螺'});
  assert.equal(player.act(say).status,'committed');
  send(see().listeners[0].ref,{text:'第二次打招呼'});
  const one=[{look:'tide',name:'小潮',place:'潮池海岸',day:1}];
  assert.deepEqual(see().album,one);
  move('terrace');
  assert.deepEqual(see().album,one);
  send(see().listeners[0].ref,{text:'你好'});
  const two=[...one,{look:'sage',name:'缪缪',place:'海景露台',day:1}];
  assert.deepEqual(see().album,two);
  send(see().leave);assert.equal(see().album,undefined);
  core.close();
  const f=fixture(t,file);
  assert.deepEqual(f.see().album,two);
  f.store.tx(()=>f.store.db.prepare("UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='sage'").run());
  assert.deepEqual(f.see().album,one);
});

test('Harbor · walking preserves visible ground and public poses but cannot pick up or speak on the way',t=>{
  const {see,send,walk,land}=fixture(t);
  const before=see();assert.equal(before.listeners[0].near,false);
  walk(before.listeners[0].approach);
  assert.deepEqual(see().visibleFloor,before.visibleFloor);
  assert.equal(see().sights[0].look,'sage');
  assert.deepEqual(see().listeners,[]);assert.deepEqual(see().floor,[]);
  send(before.floor[0].ref,{},'blocked');
  send(before.listeners[0].ref,{text:'不在场'},'blocked');
  land();
  assert.equal(see().listeners[0].near,true);
  assert.equal(see().floor.length,0);assert.equal(see().visibleFloor[0].name,'白贝壳');
  assert.deepEqual(see().album,[]);
  walk(harborLanding('terrace'));land();send(see().floor[0].ref);
  assert.deepEqual(see().visibleFloor,[]);
});

test('Harbor · fixtures remain visible but never usable while walking in the same room',t=>{
  const {see,send,move,walk,land}=fixture(t);
  move('square');move('garden');
  send(see().life.actions.find(a=>a.kind==='sow').ref);
  const water=see().life.actions.find(a=>a.kind==='water');
  walk({x:742,y:319});
  assert.equal(see().life.garden.stage,'seeded');assert.deepEqual(see().life.actions,[]);
  send(water.ref,{},'blocked');land();assert.equal(see().life.garden.stage,'seeded');
  move('square');move('terrace');move('home');
  walk({x:740,y:524});assert.equal(see().life.vase,false);land();
});

test('Harbor · all fifteen adjacent meeting points stay on the surveyed paths and within reach',()=>{
  for(const place of ['terrace','square','garden','market','beach']){
    const map=harborMap(place);
    for(let i=0;i<3;i++){
      const at=harborFriend(place,i),to=harborMeeting(place,i);
      assert.equal(map.region(to),place);assert.equal(map.region(at),place);
      assert.ok(inReach(at,to,map));
      assert.ok(course(harborLanding(place),{...to,run:false},new Set([place]),map));
    }
  }
});
