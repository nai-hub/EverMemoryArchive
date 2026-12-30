import assert from 'node:assert/strict';
import test from 'node:test';
import {validate,seen,portrait,beachcombing} from '../plugin/workbenches/ema-friends/ui/town-tales.js';

const world={worldInstanceId:'isolated',runGeneration:4};
const place={id:'kitchen',label:'小厨房',light:true};
const actor=n=>({id:n.repeat(64),label:'游客'+n,place:place.id});
const snapshot=(names,seq=1,permissions=1)=>({...world,permissionVersion:permissions,visualRevision:1,
  schema:'ema.scene/v1',watermark:{tick:19,version:seq,seq,complete:true,generatedAt:200+seq},
  preset:'preset.seaside',clock:{paused:false,rate:1},places:[place],objects:[],edges:[],
  actors:names.map(actor)});

test('harbor view · keep silhouettes when the visible crowd changes, never carry over to a new grant',()=>{
  const a=validate(snapshot(['a','b','c']),world);
  const first=portrait(a,actor('b').id);
  const b=validate(snapshot(['c','b'],2),world,a);
  assert.equal(portrait(b,actor('b').id),first);
  assert.equal(portrait(b,actor('a').id),'guest');
  const c=validate(snapshot(['e','b','c'],3),world,b);
  assert.equal(portrait(c,actor('b').id),first);
  const actors=seen(c,place).draw.actors;
  assert.equal(new Set(actors.map(a=>a.look)).size,3);
  for(const a of actors){assert.ok(!('id' in a));assert.ok(!('label' in a));}
  const reset=validate(snapshot(['b'],4,2),world,c);
  assert.notEqual(portrait(reset,actor('b').id),first);
  assert.throws(()=>validate(snapshot(['a','a']),world),/SCENE_UNAVAILABLE/);
});

test('harbor view · only an authorized seaside object in its own room is drawn',()=>{
  const scene=snapshot([]);
  scene.objects=[{id:'cup-white',label:'白杯',place:'kitchen'},{id:'shell',label:'扇贝',place:'kitchen'}];
  const {draw,items}=seen(validate(scene,world),place);
  assert.equal(draw.plate,'kitchen');assert.equal(items.length,2);assert.equal(draw.objects.length,1);
  assert.equal(seen({...scene,preset:undefined},place).draw,undefined);
  assert.equal(seen({...scene,objects:[]},place).draw.objects.length,0);
});

test('harbor view · separate neighboring shells without exchanging anchors or pickup rights',()=>{
  const visibleFloor=Array.from({length:8},(_,i)=>({name:i===1?'白贝壳':'粉贝壳',x:i===2?467:466,y:728}));
  const floor=[{...visibleFloor[1],ref:'white'},{...visibleFloor[0],ref:'pink'},{...visibleFloor[4],ref:'second'}];
  const items=beachcombing({visibleFloor,floor});
  assert.deepEqual(items.map(({name,x,y})=>({name,x,y})),visibleFloor);
  assert.deepEqual(items.map(a=>a.ref).slice(0,4),['pink','white',undefined,'second']);
  assert.equal(items.filter(a=>a.ref).length,3);
  for(const a of items){
    assert.ok(a.cy>=16&&a.cy<=749);
    for(const b of items)if(a!==b)assert.ok(Math.abs(a.cx-b.cx)>=30||Math.abs(a.cy-b.cy)>=28);
  }
});
