import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {sampleSource} from '../examples/reading-room/build.mjs';

const read=file=>readFileSync(new URL('../examples/reading-room/'+file,import.meta.url),'utf8');
const window={};
for(const file of ['sample.js','scene.js']) runInNewContext(read(file),{window});
const {emaSample:sample,emaScene:{frame,readScene}}=window;
const {fixture,layout}=sample;
const scene=patch=>readScene(sample,{...fixture.initial,...patch});
const actor=patch=>scene(patch).objects.at(-1);

test('R18-14 · generated local adapter is current; separate map, chair, actor and occluding desk',()=>{
  assert.equal(read('sample.js'),sampleSource());
  assert.deepEqual(Array.from(layout.layers,l=>l.id),['land','architecture','actors','front']);
  const idle=actor({}),seat=actor({action:'read'});
  assert.equal(idle.anchor.entityId,fixture.stand);assert.equal(seat.anchor.entityId,fixture.usingFacilityId);
  assert.equal(seat.anchor.purpose,'seat');
  const objects=scene({action:'read'}).objects;
  assert.equal(objects.find(o=>o.label==='木椅').anchor.layer,'architecture');
  assert.equal(objects.find(o=>o.label==='书桌').anchor.layer,'front');
  for(const [obj,top,left] of [[idle,398,577],[seat,393,517]]) {
    const f=frame(obj.sprite,{width:512,height:256},'S',0);
    assert.equal(obj.anchor.x-f.pivot.x,left);assert.equal(obj.anchor.y-f.pivot.y,top);
  }
  assert.equal(actor({action:'idle'}).anchor,idle.anchor);
  const other=structuredClone(sample);other.fixture.usingFacilityId='unrelated';
  assert.equal(readScene(other,{...fixture.initial,action:'read'}).objects.at(-1).anchor.entityId,fixture.stand);
});

test('R18-14 · declared four-way order, non-64 frame, static replacement, fallback and interruption',()=>{
  const walk=actor({action:'walk'}).sprite;
  for(const [j,dir] of Array.from('SENW').entries()) for(let i=0;i<=8;i++) {
    const f=frame(walk,{width:512,height:256},dir,i*walk.frameDurationMs);
    assert.deepEqual([f.x,f.y],[i%8*64,j*64]);
  }
  const small={frameWidth:24,frameHeight:32,frames:[3,1],directions:{W:[0,2]},frameDurationMs:100,loop:false};
  const f=frame(small,{width:48,height:64},'W',300);
  assert.deepEqual([f.x,f.y,f.pivot.x,f.pivot.y,f.animated],[0,32,12,32,false]);
  const other=structuredClone(sample);other.bindings=other.bindings.filter(b=>b.slot!=='walk');
  other.bindings.find(b=>b.id==='classic-idle').default='assets/characters/alternate.png';
  const still=readScene(other,{...fixture.initial,action:'walk'}).objects.at(-1);
  assert.equal(still.sprite,'assets/characters/alternate.png');
  const staticFrame=frame(still.sprite,{width:34,height:52},'N',2000);
  assert.deepEqual([staticFrame.w,staticFrame.h,staticFrame.pivot.x,staticFrame.pivot.y],[34,52,17,52]);
  assert.notEqual(actor({skin:'mint'}).sprite.sheet,walk.sheet);
  assert.equal(actor({missing:true}).sprite,null);assert.match(scene({missing:true}).description,/缺图/);
});

test('R18-14 · on, off, unknown, hidden have distinct text and resources',()=>{
  const lamp=state=>scene({lamp:state}).objects.find(o=>o.anchor.entityId===fixture.lampId);
  assert.match(lamp('on').sprite,/amber.png$/);assert.match(lamp('off').sprite,/lamp.png$/);
  assert.equal(lamp('unknown').sprite,null);assert.match(lamp('unknown').label,/未知/);
  assert.equal(lamp('hidden'),undefined);assert.doesNotMatch(scene({lamp:'hidden'}).description,/灯/);
});
