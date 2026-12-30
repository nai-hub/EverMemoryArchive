// L1 is data. A successful check proves that the art is self-contained, not
// that a particular viewer may see the objects it describes.
import {parseJson,validatePng} from './world-pack-archive.mjs';

export const visualLimits=Object.freeze({images:128, pixels:8*1024*1024, maps:16, cells:65536,
  layers:12, anchors:512, bindings:512, variants:32, frames:256, minDuration:40});
const token=s=>typeof s==='string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(s) && !Object.hasOwn(Object.prototype,s) && s!=='prototype';
const int=(v,low,high)=>Number.isSafeInteger(v) && v>=low && v<=high;
const record=v=>v!==null && typeof v==='object' && !Array.isArray(v);
const list=(v,max,min=1)=>Array.isArray(v) && int(v.length,min,max);
const slots={scene:['map'],object:['sprite','icon'],character:['idle','walk','read','sleep'],weather:['effect'],theme:['surface']};
const targets={scene:['placeId'],object:['defId','template','entityId'],character:['appearanceId'],weather:['weatherKind'],theme:['surface']};
const bool=v=>typeof v==='boolean';
const stateTypes={lit:bool,opened:bool,stage:v=>token(v)||int(v,0,65535),surfaceState:token};
const limit=visualLimits;

export function validateVisualPack(files,manifest) {
  const images=new Map(), maps=Object.create(null), used=new Set(), ids=new Set(), bound=new Set();
  let file='visuals.json', pixels=0;
  function check(ok,path,hint='核对字段、类型、引用和资源上限') {
    if(!ok) throw Object.assign(Error('INVALID_VISUAL_PACK'),{diagnostic:{modId:manifest.id,file,path,message:'无效的视觉资源',hint}});
  }
  function fields(v,path,required,optional=[]) {
    check(record(v),path);
    for(const k of required) check(Object.hasOwn(v,k),`${path}.${k}`,'补齐必填字段');
    for(const k of Object.keys(v)) check(required.includes(k)||optional.includes(k),`${path}.${k}`,'删除未支持字段');
  }
  function json(name) {
    file=name;
    try{return parseJson(files.get(name));}catch{check(false,'$','提供不含重复键的有界 UTF-8 JSON');}
  }
  function image(name,path) {
    check(images.has(name),path,'引用清单内的静态 PNG');used.add(name);return images.get(name);
  }
  for(const [name,bytes] of files) if(name.startsWith('assets/')) {
    file=name;
    if(/^assets\/maps\/[a-zA-Z0-9_.-]+\.json$/.test(name)) continue;
    check(/^assets\/(tilesets|characters|objects|effects|icons)\/[a-zA-Z0-9_.-]+\.png$/.test(name),'path');
    check(images.size<limit.images && bytes.length>=33,'size');
    const w=bytes.readUInt32BE(16), h=bytes.readUInt32BE(20);
    pixels+=w*h;check(pixels<=limit.pixels,'pixels');
    try{validatePng(bytes);}catch{check(false,'png','使用非交错 8 位 RGB/RGBA 静态 PNG，每边不超过 1024');}
    images.set(name,{w,h});
  }
  function sprite(s,path) {
    if(typeof s==='string') return image(s,path);
    fields(s,path,['sheet','frameWidth','frameHeight','frames','frameDurationMs','loop'],['directions','pivot']);
    const {w,h}=image(s.sheet,path+'.sheet'), fw=s.frameWidth, fh=s.frameHeight;
    check(int(fw,1,w)&&int(fh,1,h)&&!(w%fw)&&!(h%fh),path+'.frameWidth','按整帧切分图集');
    check(int(s.frameDurationMs,limit.minDuration,60000)&&bool(s.loop),path+'.frameDurationMs');
    const seq=a=>list(a,limit.frames)&&a.every(i=>int(i,0,(w/fw)*(h/fh)-1));
    check(seq(s.frames),path+'.frames','帧从 0 开始，不能超出图集');
    if(s.directions!==undefined) {
      fields(s.directions,path+'.directions',[],['N','S','E','W']);
      check(Object.keys(s.directions).length>0 && Object.values(s.directions).every(seq),path+'.directions');
    }
    if(s.pivot!==undefined) {
      fields(s.pivot,path+'.pivot',['x','y']);
      check(int(s.pivot.x,0,fw-1)&&int(s.pivot.y,0,fh-1),path+'.pivot');
    }
  }
  function layout(name,path) {
    check(typeof name==='string'&&name.startsWith('assets/maps/')&&name.endsWith('.json')&&files.has(name),path);
    if(maps[name]) return;
    check(Object.keys(maps).length<limit.maps,path);
    const m=json(name), {width:w,height:h,tileSize:t}=m??{};
    fields(m,'$',['width','height','tileSize','tileset','layers','anchors']);
    check(int(t,1,256)&&int(w,1,512)&&int(h,1,512)&&w*h<=limit.cells,'width');
    const atlas=image(m.tileset,'tileset');
    check(m.tileset.startsWith('assets/tilesets/')&&!(atlas.w%t)&&!(atlas.h%t),'tileset');
    const count=atlas.w*atlas.h/(t*t),layers=new Set(),anchors=new Set();
    check(list(m.layers,limit.layers),'layers');
    for(const [i,l] of m.layers.entries()) {
      const key=`layers[${i}]`;fields(l,key,['id','tiles']);
      check(token(l.id)&&!layers.has(l.id),key+'.id');layers.add(l.id);
      check(list(l.tiles,w*h,w*h)&&l.tiles.every(v=>int(v,0,count)),key+'.tiles','每格一个索引，0 留空，其余从 1 开始');
    }
    check(list(m.anchors,limit.anchors,0),'anchors');
    for(const [i,a] of m.anchors.entries()) {
      const key=`anchors[${i}]`;fields(a,key,['entityId','x','y','layer'],['purpose']);
      const ref=`${a.entityId}/${a.purpose??'stand'}`;
      check(token(a.entityId)&&!anchors.has(ref)&&layers.has(a.layer)&&['stand','seat','entry'].includes(a.purpose??'stand'),key);
      check(int(a.x,0,w*t-1)&&int(a.y,0,h*t-1),key+'.x');anchors.add(ref);
    }
    maps[name]=m;used.add(name);file='visuals.json';
  }
  const visuals=json('visuals.json');
  fields(visuals,'$',['schema','bindings'],['target']);
  check(visuals.schema==='ema.visual/v1','schema');
  if(visuals.target!==undefined) {
    fields(visuals.target,'target',['packId','versionRange']);
    const {packId,versionRange}=visuals.target;
    check(token(packId)&&typeof versionRange==='string'&&/^\^?(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}$/.test(versionRange),'target');
  }
  check(list(visuals.bindings,limit.bindings),'bindings');
  for(const [i,b] of visuals.bindings.entries()) {
    const key=`bindings[${i}]`;
    check(record(b)&&typeof b.kind==='string'&&Object.hasOwn(slots,b.kind),key+'.kind');
    const refs=targets[b.kind].filter(k=>Object.hasOwn(b,k));
    fields(b,key,['id','kind','slot','default',...refs],['variants','modId']);
    check(token(b.id)&&!ids.has(b.id),key+'.id');ids.add(b.id);
    check(refs.length===1&&token(b[refs[0]])&&slots[b.kind].includes(b.slot),key+'.slot');
    if(b.modId!==undefined) check(token(b.modId)&&(b.modId===manifest.id||manifest.requires.some(d=>d.id===b.modId)),key+'.modId','跨包须声明 requires');
    const identity=[b.modId??(b.kind==='character'||b.kind==='theme'?manifest.id:''),b.kind,refs[0],b[refs[0]],b.slot].join('/');
    check(!bound.has(identity),key+'.slot','同一来源、目标和用途只能有一条绑定；状态变化请用 variants');
    bound.add(identity);
    if(b.kind==='scene') layout(b.default,key+'.default');
    else if(b.kind==='theme') check(typeof b.default==='string'&&/^#[a-fA-F0-9]{6}$/.test(b.default),key+'.default');
    else sprite(b.default,key+'.default');
    if(b.variants===undefined) continue;
    check(b.kind==='object'&&list(b.variants,limit.variants),key+'.variants');
    const previous=[];
    for(const [j,v] of b.variants.entries()) {
      const p=`${key}.variants[${j}]`;fields(v,p,['when','sprite']);
      check(record(v.when)&&Object.keys(v.when).length,p+'.when');
      for(const [k,x] of Object.entries(v.when)) check(Object.hasOwn(stateTypes,k)&&stateTypes[k](x),p+'.when.'+k);
      // No expression language or implicit first-match precedence.
      check(previous.every(q=>Object.keys(q).some(k=>Object.hasOwn(v.when,k)&&v.when[k]!==q[k])),p+'.when','不同变体的条件须互斥');
      previous.push(v.when);sprite(v.sprite,p+'.sprite');
    }
  }
  for(const name of files.keys()) if(name.startsWith('assets/')) check(used.has(name),name,'删除没有绑定的资源');
  return {visuals,maps};
}

// Review against *design* declarations, never a scan of live instances.
// Appearances and surfaces are declared by the art pack itself. A local ID
// and its source stay paired; matching a translated name is not an option.
export function reviewVisualTargets(mod,context,satisfies) {
  const {manifest,visual:{visuals:{bindings,target},maps}}=mod;
  if(!context) return {pending:bindings.map(b=>b.id)};
  function check(ok,path,file='visuals.json') {
    if(!ok) throw Object.assign(Error('INVALID_VISUAL_TARGET'),{diagnostic:{modId:manifest.id,file,path,
      message:'目标来源、版本或状态不匹配',hint:'按目标设计与已声明依赖核对稳定标识和可用字段'}});
  }
  if(target) check(target.packId===context.packId&&satisfies(context.version,target.versionRange),'target');
  const find=(key,id,modId)=>context.definitions.find(d=>d[key]===id&&d.modId===modId);
  for(const [i,b] of bindings.entries()) {
    const path=`bindings[${i}]`;
    if(b.kind==='character'||b.kind==='theme') {
      check(!b.modId||b.modId===manifest.id,path+'.modId');continue;
    }
    const key=targets[b.kind].find(k=>Object.hasOwn(b,k));
    const def=find(key,b[key],b.modId);
    check(def&&(target||b.modId||def.generic===true),path+'.'+key);
    for(const [j,v] of (b.variants??[]).entries()) for(const k of Object.keys(v.when)) {
      check(def.states?.includes(k),`${path}.variants[${j}].when.${k}`);
    }
    if(b.kind==='scene') for(const [j,a] of maps[b.default].anchors.entries()) {
      check(find('entityId',a.entityId,b.modId),`anchors[${j}].entityId`,b.default);
    }
  }
  return {pending:[]};
}
