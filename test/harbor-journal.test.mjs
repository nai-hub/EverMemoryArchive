import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { labWorld, settleLab } from '../src/harbor-world.mjs';
import { harborMap, harborLanding, harborFriend, harborMeeting } from '../src/harbor-path.mjs';
import { inReach, course } from '../src/coast-path.mjs';

function fixture(t, file, host) {
  let now=1000;
  const lab=labWorld({file,clock:()=>now,coast:true,harbor:true,host});
  const {player,store,core}=lab;
  t.after(async()=>{if(store.db.isOpen){await lab.life?.close();core.close();}});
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
  return {see,move,walk,land,store,player,core,send,life:lab.life,authority:lab.authority};
}

test('Harbor · first meeting requires a committed directed greeting, survives reopening and respects reauthorization',t=>{
  const temp=mkdtempDisposableSync(join(tmpdir(),'harbor-journal-'));
  const file=join(temp.path,'town.sqlite');
  const {see,send,move,core,player}=fixture(t,file);
  const first=see().listeners[0];
  assert.deepEqual(see().album,[]);
  move('beach');send(first.ref,{text:'迟到的招呼'},'blocked');
  assert.deepEqual(see().album,[]);
  const say=send(see().listeners[0].ref,{text:'一只只有我知道名字的海螺'});
  assert.equal(player.act(say).status,'committed');
  send(see().listeners[0].ref,{text:'第二次打招呼'});
  const one=[{look:'tide',name:'小潮',place:'潮池海岸',day:1,greetings:2,days:1,lastPlace:'潮池海岸',lastDay:1}];
  assert.deepEqual(see().album,one);
  move('terrace');
  assert.deepEqual(see().album,one);
  send(see().listeners[0].ref,{text:'你好'});
  const two=[...one,{look:'sage',name:'缪缪',place:'海景露台',day:1,greetings:1,days:1,lastPlace:'海景露台',lastDay:1}];
  assert.deepEqual(see().album,two);
  send(see().leave);assert.equal(see().album,undefined);
  core.close();
  const f=fixture(t,file);
  t.after(()=>temp.remove());
  assert.equal(f.player.act(say).status,'committed');
  assert.deepEqual(f.see().album,two);
  f.store.tx(()=>f.store.db.prepare("UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='sage'").run());
  assert.deepEqual(f.see().album,one);
  f.authority.subject='another-player';
  assert.throws(f.see,/FORBIDDEN/);
});

test('Harbor · distinct days follow the harbor clock, count no skipped days and lose revoked evidence',t=>{
  const {see,send,core,store}=fixture(t);
  const greet=()=>send(see().listeners[0].ref,{text:'晚安'});
  core.advance(57599);assert.equal(see().sky.time,'23:59');greet();
  core.advance(57600);assert.equal(see().sky.time,'00:00');greet();greet();
  core.advance(57600+2*86400);greet();
  const entry={look:'sage',name:'缪缪',place:'海景露台',day:1,greetings:4,days:3,lastPlace:'海景露台',lastDay:4};
  assert.deepEqual(see().album,[entry]);
  core.drain();
  assert.deepEqual(see().album,[entry]);
  store.tx(()=>store.db.prepare("UPDATE people SET runtimeGeneration=runtimeGeneration+1 WHERE personaId='sage'").run());
  assert.deepEqual(see().album,[]);
  greet();
  assert.deepEqual(see().album,[{...entry,day:4,greetings:1,days:1}]);
});

test('Harbor · meeting again after a native move retains the first place, excludes bystanders and uses commit order',async t=>{
  const {sdk,tool,data,result}=await import('./ab-fixture.mjs');
  const temp=mkdtempDisposableSync(join(tmpdir(),'harbor-reunion-'));
  // Synthetic choice only. The SDK, native receipt, movement and audience are real.
  const requests=[];
  const host={sdk,authorized:()=>true,model:{id:'demo/harbor',provider:'demo',modelId:'harbor',
    thinking:['low'],contextWindow:131072,inputPrice:142857,outputPrice:285714},async generate(req){
    assert.equal(req.permit(Buffer.byteLength(req.wire)),true);
    const input=JSON.parse(req.wire);requests.push(input);
    const event=requests.length===1?tool('move',{
      destinationRef:data(input).scene.destinations.find(d=>d.name==='灯塔广场').destinationRef
    }):sdk.assistantText('');
    return {inputUnits:1000,outputUnits:100,value:[event]};
  }};
  const {see,send,move,core,player,life,store}=fixture(t,join(temp.path,'town.sqlite'),host);
  t.after(()=>temp.remove());
  const greet=id=>send(see().listeners.find(p=>p.look===id).ref,{text:'海风吹过来了'});
  life.start({confirmed:true,player});
  greet('sage');core.drain();await life.pulse(core);life.stop();
  assert.equal(result(requests[1]).status,'committed');
  assert.equal(result(requests[1]).to,'灯塔广场');
  assert.equal(see().listeners.length,0);
  const first={look:'sage',name:'缪缪',place:'海景露台',day:1,greetings:1,days:1,lastPlace:'海景露台',lastDay:1};
  assert.deepEqual(see().album,[first]);
  core.advance(57600);move('square');greet('sage');
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM social_hearing WHERE listenerId='star'").get().n,1);
  const second={...first,greetings:2,days:2,lastPlace:'灯塔广场',lastDay:2};
  assert.deepEqual(see().album,[second]);
  greet('star');greet('sage');
  assert.deepEqual(see().album,[{...second,greetings:3},
    {look:'star',name:'星渡',place:'灯塔广场',day:2,greetings:1,days:1,lastPlace:'灯塔广场',lastDay:2}]);
  assert.equal(requests.length,2);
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
