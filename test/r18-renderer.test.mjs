import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../examples/scene-lab/renderer.js';

function fixture() {
  const draws = [], reads = [], shadows = [];
  const surface = {
    paint(camera,layers) {
      this.camera = camera;
      draws.length = shadows.length = 0;
      for (const {image,alpha,x,y,width,height,sx,sy,sw,sh} of layers) {
        if (image.name === 'contact') shadows.push([x,y,width,height]);
        else draws.push([image.name,alpha,sx,sy,sw,sh,x,y,width,height]);
      }
    },
    destroy() { draws.length = shadows.length = 0; }
  };
  const renderer = globalThis.emaPixelRenderer(surface);
  const actor = {id:'a', place:'road', assetRef:'strip'};
  const scene = {
    schema:'ema.scene/v1', watermark:{complete:true}, actors:[actor],
    places:[{id:'road'}, {id:'den'}], edges:[{from:'road',to:'den'},{from:'den',to:'road'}],
    objects:[{id:'contact',place:'road',assetRef:'contact'},
      {id:'sun', place:'road', assetRef:'tiles'}, {id:'top', place:'road', assetRef:'roof'},
      {id:'room', place:'den', assetRef:'floor'}, {id:'tree', place:'road', assetRef:'leaves'}
    ]
  };
  const assets = new Map(['strip','tiles','roof','floor','leaves','other','contact'].map(name =>
    [name, {name, width:64, height:64}]));
  assets.get = ref => { reads.push(ref); return Map.prototype.get.call(assets, ref); };
  const box = {x:0, y:0, width:100, height:100};
  const sprite = {x:40, y:50, height:16, size:32, columns:2, frames:4, pivotX:16, pivotY:28,
    contact:'contact',route:[[0,0],[10,0],[10,0],[10,30]]};
  const layout = {...box, sprites:{a:sprite}, layers:[
    {...box, id:'top', kind:'roof', room:'den'}, {...box, id:'sun'},
    {...box, id:'room', kind:'interior', room:'den'}, {...box, id:'tree', depth:40}
  ]};
  const render = view => {
    reads.length = 0;
    return renderer.render(scene, assets, layout, {width:300,height:200,...view});
  };
  return {surface, draws, reads, shadows, actor, scene, assets, layout, render, destroy:renderer.destroy};
}

test('R18-18 · cover, camera offsets, contacts, stable depth and atlas sampling', () => {
  const {surface, draws, shadows, scene, layout, render} = fixture();
  scene.actors.push({id:'b', place:'road', assetRef:'other'});
  layout.sprites.b = {...layout.sprites.a, x:55};
  const result = render({x:5, y:7, zoom:2, frame:7});
  assert.deepEqual(surface.camera, {width:300,height:200,x:-145,y:-193,scale:6});
  assert.deepEqual(result.feet, [{id:'a',x:95,y:107,frame:3}, {id:'b',x:185,y:107,frame:3}]);
  assert.deepEqual(shadows, [40,55].map(x=>[x-16*.28,50-16*.097,16*.53,16*.15]));
  assert.deepEqual(draws.map(d => d[0]), ['tiles','leaves','strip','other','roof']);
  assert.deepEqual(draws[2], ['strip',1,32,32,32,32,32,36,16,16]);
});

test('R18-18 · distance, pause, wait for arrival, reverse from confirmed side only', () => {
  const {actor, draws, reads, render} = fixture();
  delete actor.place;
  actor.motion = {ref:'leg', from:'road', to:'den', state:'paused', version:1, remaining:1, progress:.5};
  const auto = () => render({focus:'a'}).feet[0];
  assert.deepEqual(auto(), {id:'a', x:30, y:-20, frame:0});
  assert.deepEqual(draws.map(d => d[0]), ['tiles','strip','leaves','roof']);
  Object.assign(actor.motion, {state:'moving', progress:1, remaining:0});
  const waiting = auto();
  assert(waiting.y > 38 && waiting.y < 40);
  assert(!reads.includes('floor'));
  Object.assign(actor.motion, {from:'den', to:'road', progress:.2});
  auto();
  assert(draws.some(d => d[0] === 'floor'));
  assert(!draws.some(d => d[0] === 'roof'));
  actor.motion.state = 'cancelled';
  actor.place = 'road';
  assert.equal(auto(), undefined);
  delete actor.motion;
  assert.equal(auto().x, 120);
  assert(!reads.includes('floor'));
});

test('R18-18 · only selected room, current projection and usable art can reveal a roof', () => {
  const {actor, draws, reads, render, scene, assets, layout} = fixture();
  const inside = {mode:'inside', room:'den', fade:.25};
  actor.place = 'den';
  for (const view of [{}, {mode:'outside',focus:'a'}, {mode:'inside'}, {focus:'a',fade:0}]) {
    render(view);
    assert(!reads.includes('floor'));
    assert.equal(draws.at(-1)[1], 1);
  }
  render({focus:'a'});
  assert(!draws.some(d => d[0] === 'roof'));
  actor.place = 'road';
  render(inside);
  assert.deepEqual(draws.at(-1).slice(0,2), ['roof',.75]);
  assets.set('floor', {complete:true, naturalWidth:0, width:64, height:64});
  assert.deepEqual(render(inside).missing, ['room']);
  assert.deepEqual(draws.at(-1).slice(0,2), ['roof',1]);
  assets.set('floor', assets.get('other'));
  render(inside);
  scene.places.pop();
  render(inside);
  assert(!reads.includes('floor'));
  assert.deepEqual(draws.at(-1).slice(0,2), ['roof',1]);
  layout.layers[2].room = 'road';
  scene.places.push({id:'den'});
  render({mode:'inside',room:'road'});
  assert(!reads.includes('floor'));
});

test('R18-18 · missing art, clipped objects, invalidation and destroy leave no stale frame', () => {
  const {scene, assets, reads, draws, render, destroy} = fixture();
  scene.objects.pop();
  assets.set('strip', {width:32, height:32});
  assert.deepEqual(render({frame:3}), {feet:[], missing:['a']});
  assets.delete('strip');
  assert.deepEqual(render(), {feet:[], missing:['a']});
  assert.deepEqual(reads.sort(), ['roof','strip','tiles']);
  // Restore the visible actor before invalidating the whole projection.
  assets.set('strip', assets.get('other'));
  assert.equal(render().feet.length, 1);
  scene.watermark.complete = false;
  assert.deepEqual(render(), {feet:[], missing:[]});
  assert.equal(draws.length, 0);
  scene.watermark.complete = true;
  render();
  destroy(); destroy(); render();
  assert.equal(draws.length, 0);
});

test('R18-18 · no silhouette, shadow or asset read for an actor without one authorized location', () => {
  const {actor, reads, scene, render, layout} = fixture();
  const hidden = () => {
    assert.deepEqual(render().feet, []);
    assert(!reads.includes('strip') && !reads.includes('contact'));
  };
  delete actor.place;
  hidden();
  actor.motion = {ref:'leg', from:'road', to:'den', state:'moving', version:1, remaining:2, progress:.4};
  actor.place = 'road';
  hidden();
  delete actor.place;
  scene.edges.shift();
  hidden();
  scene.edges.push({from:'road',to:'den'});
  assert.equal(render().feet.length,1);
  layout.sprites.a.route = [];
  hidden();
});

test('R18-18 · device pixels only affect output resolution, not CSS foot anchors', () => {
  const {surface,render} = fixture();
  const before = render({frame:2});
  assert.deepEqual(render({resolution:2,frames:{a:2}}),before);
  assert.deepEqual(surface.camera,{width:600,height:400,x:0,y:-100,scale:6});
  assert.deepEqual(render({zoom:0}).feet,[]);
});
