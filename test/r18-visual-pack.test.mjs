import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {loadMod,packMod,satisfies} from '../src/mod-loader.mjs';
import {reviewVisualTargets,validateVisualPack,visualLimits} from '../src/visual-pack.mjs';
import {modZip,readModFiles} from '../src/mod-archive.mjs';
import {sha256} from '../src/world-pack-archive.mjs';

const room=resolve('examples/mods/reading-room'),logic=resolve('examples/mods/tide-notes');
const mod=loadMod(room),files=readModFiles(room);
files.delete('mod.json');
const bytes=x=>Buffer.from(JSON.stringify(x));
function change(edit) {
  const f=new Map(files),visuals=JSON.parse(f.get('visuals.json'));
  const get=id=>visuals.bindings.find(b=>b.id===id);
  edit({get,visuals,f});
  f.set('visuals.json',bytes(visuals));
  return validateVisualPack(f,mod.manifest);
}
function rejects(edit,file,path) {
  assert.throws(()=>change(edit),e=>{
    const d=e.diagnostic;
    assert.equal(d.file,file);assert.match(d.path,path);assert.ok(d.hint&&d.message);assert.equal(d.modId,mod.manifest.id);
    return true;
  });
}

test('R18-04a · pure art, mixed and no art; immutable canonical round trip',()=>{
  const zip=loadMod(packMod(room));assert.deepEqual(zip,mod);assert.ok(!mod.content);
  assert.ok(Object.isFrozen(zip.visual.maps['assets/maps/bay.json'].layers[0].tiles));
  const content=loadMod(packMod(logic));assert.equal(content.visual,null);
  const both=new Map(files);both.set('content.json',readFileSync(resolve(logic,'content.json')));
  const manifest={...mod.manifest,files:[...both].map(([path,b])=>({path,size:b.length,sha256:sha256(b)}))};
  const mixed=loadMod(modZip(manifest,both));assert.deepEqual(mixed.visual,mod.visual);assert.deepEqual(mixed.content,content.content);
  assert.notEqual(mixed.digest,mod.digest);
});

test('R18-04a · bounded sprite, variant and state grammar; no script, undeclared source or remote data',()=>{
  const file='visuals.json';
  for(const id of ['lamp','classic-walk','shore']) for(const first of [true,false]) {
    rejects(({visuals,get})=>{
      const copy={...get(id),id:'another'};
      if(id==='lamp') copy.default='assets/objects/amber.png';
      if(first) visuals.bindings.unshift(copy);else visuals.bindings.push(copy);
    },file,/slot/);
  }
  for(const [edit,path] of [
    [s=>s.frameWidth=63,/frameWidth/],[s=>s.frames=[],/frames/],[s=>s.frames=[32],/frames/],
    [s=>s.frames=Array(visualLimits.frames+1).fill(0),/frames/],[s=>s.directions.E=[-1],/directions/],
    [s=>s.directions.X=[0],/directions.X/],[s=>s.pivot.x=64,/pivot/],
    [s=>s.frameDurationMs=0,/frameDurationMs/],[s=>s.loop='yes',/frameDurationMs/],
    [s=>s.sheet='https://example.invalid/walk.png',/sheet/],[s=>s.onclick='run()',/onclick/],
  ]) rejects(({get})=>edit(get('classic-walk').default),file,path);
  const valid=change(({get})=>{const s=get('classic-walk').default;s.frames=Array(visualLimits.frames).fill(31);s.frameDurationMs=visualLimits.minDuration;});
  assert.ok(valid.visuals);
  for(const [edit,path] of [
    [b=>b.modId='other',/modId/],[b=>b.id='desk',/id/],[b=>b.default='assets/objects/missing.png',/default/],
    [b=>b.variants[0].when={'state.lit':true},/when/],[b=>b.variants[0].when={unknown:true},/unknown/],
    [b=>b.variants.push({...b.variants[0],when:{opened:true}}),/when/],
    [b=>b.variants[0].when={lit:'true'},/lit/],[b=>b.variants[0].when={},/when/],
    [b=>b.css='url(unsupported)',/css/],
  ]) rejects(({get})=>edit(get('lamp')),file,path);
});

test('R18-04a · map references, tile/anchor limits, static PNG checks and aggregate decode budget',()=>{
  const map='assets/maps/bay.json';
  for(const [edit,path] of [
    [m=>m.tileSize=0,/width/],[m=>m.width=513,/width/],[m=>m.height=0,/width/],
    [m=>m.layers[0].tiles[0]=99999,/tiles/],[m=>m.layers[0].tiles.pop(),/tiles/],
    [m=>m.layers[1].id=m.layers[0].id,/id/],[m=>m.anchors[0].x=m.width*m.tileSize,/x/],
    [m=>m.anchors[0].layer='not-found',/anchors/],[m=>m.anchors.push(m.anchors[0]),/anchors/],
    [m=>m.anchors[0].purpose='run',/anchors/],[m=>m.script='',/script/],
  ]) rejects(({f})=>{const m=JSON.parse(f.get(map));edit(m);f.set(map,bytes(m));},map,path);
  const path='assets/objects/lamp.png';
  rejects(({f})=>f.set(path,Buffer.alloc(40)),path,/png/);
  const tile=files.get('assets/tilesets/harbor.png');
  const single=tile.readUInt32BE(16)*tile.readUInt32BE(20);
  const budget=Math.floor(visualLimits.pixels/single);
  const images=new Map(),bindings=[];
  for(let i=0;i<=budget;i++) {
    const file=`assets/icons/${i}.png`;images.set(file,tile);
    bindings.push({kind:'object',id:`item${i}`,defId:`item${i}`,slot:'icon',default:file});
    images.set('visuals.json',bytes({schema:'ema.visual/v1',bindings}));
    if(i===budget-1) assert.ok(validateVisualPack(images,mod.manifest));
  }
  assert.throws(()=>validateVisualPack(images,mod.manifest),e=>e.diagnostic.path==='pixels');
});

test('R18-04a · offline targets pending; verify source, version, state and stable ID without live instances',()=>{
  const pending=reviewVisualTargets(mod);assert.ok(pending.pending.includes('lamp'));
  const context={packId:'sample.bay',version:'1.1.0',definitions:[{placeId:'bay'},
    ...new Set(mod.visual.maps['assets/maps/bay.json'].anchors.map(a=>a.entityId))].map(id=>typeof id==='string'?
      {entityId:id,states:id==='lamp'?['lit']:[]}:id)};
  const review=c=>reviewVisualTargets(mod,c,satisfies);
  assert.deepEqual(review(context),{pending:[]});
  for(const change of [{packId:'other.bay'},{version:'2.0.0'}]) assert.throws(()=>review({...context,...change}),/INVALID_VISUAL_TARGET/);
  const lamp=context.definitions.find(d=>d.entityId==='lamp');lamp.states=[];
  assert.throws(()=>review(context),e=>e.diagnostic.path.endsWith('.when.lit'));
  lamp.states=['lit'];lamp.modId='same.name';
  assert.throws(()=>review(context),e=>e.diagnostic.file==='assets/maps/bay.json');
});
