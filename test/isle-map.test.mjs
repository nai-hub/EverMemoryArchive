import test from 'node:test';
import assert from 'node:assert/strict';
import {LANDINGS,SIZE,newIsland,validIsland,friendAt,regionAt,isleReach,isleRoute,paintIsland,canStand,canStep,tileAt} from '../src/isle-map.mjs';
const map=newIsland(), {terrace,square}=LANDINGS;
test('潮见岛 · 六处落脚点、室内门和居民席位可达',()=>{
  assert.equal(map.length,SIZE**2);assert.ok(validIsland(map));
  for(const [place,p] of Object.entries(LANDINGS)){
    assert.equal(regionAt(p),place);
    const route=isleRoute(map,terrace,p);
    assert.deepEqual(route[0],terrace);assert.deepEqual(route.at(-1),p);
    if(place==='home')assert.ok(route.some(p=>p.x===11&&p.y===19));
    for(const look of ['sage','star','tide']){
      const actor=friendAt(place,look);
      assert.ok(isleReach(map,p,actor));assert.ok(isleRoute(map,p,actor));
      assert.equal(paintIsland(map,'water',[actor]),map);
    }
  }
});
test('潮见岛 · 拆桥阻断两岸，架桥恢复，只能在水面架桥',()=>{
  const gap=[{x:20,y:22}];
  const cut=paintIsland(map,'erase',gap);
  assert.equal(isleRoute(cut,terrace,square),null);
  assert.equal(paintIsland(cut,'bridge',gap),map);
  assert.equal(paintIsland(map,'bridge',[{x:18,y:22}]),map);
  assert.equal(isleReach(map,{x:19,y:22},{x:20,y:22}),false);
});
test('潮见岛 · 拒绝切角、悬崖和错误布局，同一笔不会堆叠地势',()=>{
  const a={x:16,y:23},b={x:17,y:24};
  assert.ok(canStand(map,b));
  const wall=paintIsland(map,'water',[{x:16,y:24}]);
  assert.equal(canStep(wall,a,b),false);assert.equal(isleReach(wall,a,b),false);
  const up=paintIsland(map,'raise',[b,b]);
  assert.equal(tileAt(up,b.x,b.y).h,2);assert.ok(canStep(up,a,b));
  assert.equal(canStep(paintIsland(up,'raise',[b]),a,b),false);
  for(const bad of [map.slice(1),'h'+map.slice(1),map.replace('=','#'),map.replace('=','?'),{},null])assert.equal(validIsland(bad),false);
  for(const bad of [[],[null],[{x:-1,y:0}],[{x:1,y:1.2}],[{...a,script:1}],Array(65).fill(a)])assert.throws(()=>paintIsland(map,'tree',bad),/BLOCKED/);
});
