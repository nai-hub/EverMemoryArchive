// WorldPack v1 is data, not a module loader. Paths and executable rules are never supplied by a pack.
import { types } from 'node:util';
import seaside from '../plugin/workbenches/ema-friends/lib/presets/seaside.pack.json' with {type:'json'};
import cyberLoft from '../plugin/workbenches/ema-friends/lib/presets/cyber-loft.pack.json' with {type:'json'};
import arcaneCourtyard from '../plugin/workbenches/ema-friends/lib/presets/arcane-courtyard.pack.json' with {type:'json'};
import seed from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
import {containsToolProtocol, digest} from './runtime.mjs';
import {validTemperature} from './body-dimensions.mjs';
import {WORLD_REGIONS, WORLD_SIGHT_CATALOG, createRegionRegistry} from './world-regions.mjs';
import {catalogList, fixtureTemplatesList, SPAWN_POOL, CULINARY_TAG_GROUPS} from './item-catalog.mjs';
import {craftRecipeList, SEASIDE_COOKBOOK_PAGES} from './craft-recipes.mjs';

export const SEASIDE_INSTANCE = 'seaside-town-1';
function freeze(v) {
  if (v && typeof v === 'object') {
    for (const item of Object.values(v)) freeze(item);
    Object.freeze(v);
  }
  return v;
}
// Only the pinned built-in may use historical recipe predicates. Persist stable
// data, not function source, and never accept overrides under the reserved ID.
export const SEASIDE_PACK = freeze(JSON.parse(JSON.stringify({
  ...seaside, regions:Object.values(WORLD_REGIONS), sights:Object.values(WORLD_SIGHT_CATALOG),
  catalog:{...seaside.catalog, templates:fixtureTemplatesList().map(t=>t.id), defs:catalogList(),
    tagGroups:CULINARY_TAG_GROUPS, cookbook:{entityId:'cookbook',placeId:'kitchen',name:'《海边小厨实用食谱》',pages:SEASIDE_COOKBOOK_PAGES}},
  recipes:craftRecipeList(), ecology:{...seaside.ecology,spawnPool:SPAWN_POOL},
  seed:{...seed,craftItems:[
    {id:'cookbook',defId:'book.seaside_cookbook',name:'《海边小厨实用食谱》',kind:'book',placeId:'kitchen',pages:SEASIDE_COOKBOOK_PAGES},
    {id:'dried-fish',defId:'ingredient.dried_fish',name:'鱼干',kind:'ingredient',portions:2,parentId:'cupboard'},
    {id:'seaweed',defId:'ingredient.seaweed',name:'海藻',kind:'ingredient',portions:2,parentId:'cupboard'},
  ]},
}, (k,v)=> k==='matchGuard' ? 'seaside.rice-seafood.v1' : v)));
export const SEASIDE_DIGEST = digest(SEASIDE_PACK);
// The shipped descriptor is an exact, pinned shorthand, not an overlay. Both
// forms resolve to the same complete snapshot before persistence or comparison.
const descriptorDigest = digest(seaside);
// Keep the stable protocol error code. Only the owner editor presents the diagnostic.
function check(ok,path,message,hint) {
  if (ok) return;
  const error=TypeError('INVALID_WORLD_PACK');
  if (path) error.diagnostic={path,message,hint};
  throw error;
}
function section(path,hint,validate) {
  try {return validate();} catch(error) {
    if (!error.diagnostic) error.diagnostic={path,message:'字段缺失、格式错误或含不支持的内容',hint};
    throw error;
  }
}
const reserved = new Set(['__proto__','constructor','prototype']);
const token = s => typeof s==='string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(s) && !reserved.has(s);
const text = (s,max=64) => typeof s==='string' && s.trim() && s.length<=max;
const int = (n,min,max) => Number.isSafeInteger(n) && n>=min && n<=max;
const bool = v => typeof v==='boolean';
function fields(obj, required, optional='') {
  const keys=required.split(' '), allowed=new Set([...keys,...optional.split(' ').filter(Boolean)]);
  check(obj && typeof obj==='object' && !Array.isArray(obj) && keys.every(k=>Object.hasOwn(obj,k)) && Object.keys(obj).every(k=>allowed.has(k)));
}
function list(rows, max, min=0) { check(Array.isArray(rows) && int(rows.length,min,max)); }
function tokens(rows,max=32,min=0) {
  list(rows,max,min);
  check(rows.every(token) && new Set(rows).size===rows.length);
}
function index(rows,max,path,key='id',min=0) {
  check(Array.isArray(rows) && int(rows.length,min,max),path,`应包含 ${min} 至 ${max} 项`,'请调整列表数量');
  const map=new Map();
  for (const [i,row] of rows.entries()) {
    const id=row?.[key],field=`${path}[${i}].${key}`;
    check(token(id),field,'标识格式无效','使用 1 至 64 个字母、数字或下划线，后续可含点和连字符');
    check(!map.has(id),field,'标识重复','请修改此项标识，并同步更新引用');
    map.set(id,row);
  }
  return map;
}
function jsonCopy(input) {
  let nodes=0, units=0;
  function walk(value,depth,path) {
    check(++nodes<=100000 && depth<=14);
    if (typeof value==='string') {
      units+=value.length;
      check(units<=2000000 && value.length<=8192 && value.isWellFormed() && !value.includes('\0') && !containsToolProtocol(value));
    } else if (value && typeof value==='object') {
      check(!types.isProxy(value));
      const arr=Array.isArray(value);
      check(arr ? Object.getPrototypeOf(value)===Array.prototype : [Object.prototype,null].includes(Object.getPrototypeOf(value)));
      const keys=Reflect.ownKeys(value);
      check(keys.length<=4097 && (!arr || keys.length===value.length+1));
      for (const [i,key] of keys.entries()) {
        if (arr && key==='length') continue;
        const d=Object.getOwnPropertyDescriptor(value,key);
        if (path==='catalog.tagGroups') check(token(key),`catalog.tagGroups[${i}].tag`,'原标签格式无效','请使用字母、数字或下划线开头的标识');
        if (path==='ecology.weatherWeights') check(token(key),'environment.weatherKinds','天气标识格式无效','请检查已设置权重的天气标识');
        check(token(key) && d.enumerable && Object.hasOwn(d,'value') && (!arr || String(+key)===key && int(+key,0,value.length-1)));
        walk(d.value,depth+1,depth===0?key:depth===1?`${path}.${key}`:undefined);
      }
    } else check(value===null || bool(value) || Number.isFinite(value));
  }
  walk(input,0);
  const json=JSON.stringify(input);
  check(Buffer.byteLength(json)<=4*1024*1024);
  return JSON.parse(json);
}

function validateGeography(pack) {
  const regions=index(pack.regions,32,'regions','id',1), sights=index(pack.sights,128,'sights'), places=index(pack.places,64,'places','id',1);
  const registry=createRegionRegistry(pack);
  pack.regions.forEach((r,i)=>section(`regions[${i}]`,'请检查区域名称、相邻区域和可见景物',()=>{
    fields(r,'id name allowedNeighbors availableSights','description');
    check(text(r.name) && (r.description===undefined || text(r.description,512)));
    tokens(r.allowedNeighbors); tokens(r.availableSights,128);
    check(r.allowedNeighbors.every(n=>regions.has(n)) && r.availableSights.every(id=>sights.has(id)));
  }));
  pack.sights.forEach((s,i)=>section(`sights[${i}]`,'请检查景物名称和可观景的区域',()=>{
    fields(s,'id name allowedRegions focusable');
    tokens(s.allowedRegions,32,1);
    check(text(s.name) && bool(s.focusable) && s.allowedRegions.every(id=>regions.has(id)));
  }));
  pack.regions.forEach((r,i)=>section(`regions[${i}]`,'相邻许可和观景许可必须双向对应',()=>{
    check(r.allowedNeighbors.every(id=>regions.get(id).allowedNeighbors.includes(r.id)));
    check(r.availableSights.every(id=>sights.get(id).allowedRegions.includes(r.id)));
  }));
  pack.sights.forEach((s,i)=>check(s.allowedRegions.every(id=>regions.get(id).availableSights.includes(s.id)),
    `sights[${i}].allowedRegions`,'区域未声明该景物','请检查区域的可见景物列表'));
  for (const [i,p] of pack.places.entries()) {
    const path=`places[${i}]`;
    check(regions.has(p.regionId),path+'.regionId','地点引用的区域不存在','请重新选择所在区域');
    fields(p,'id name regionId sheltered connectIds','temperature sightIds');
    check(text(p.name) && bool(p.sheltered) && (p.temperature===undefined || validTemperature(p.temperature)),
      path+'.name','地点信息不完整','请填写名称并检查遮蔽和气温');
    section(path+'.connectIds','检查双向连路并去除重复连接',()=>tokens(p.connectIds,63));
    check(p.connectIds.every(id=>id!==p.id && Array.isArray(places.get(id)?.connectIds) && places.get(id).connectIds.includes(p.id)),
      path+'.connectIds','连接缺少对应地点或返程','请使用不同地点建立双向连路');
    check(registry.canPlaceUseRegion(p.regionId,p.connectIds.map(id=>places.get(id).regionId)),
      path+'.regionId','区域之间不允许相邻','请在地图中允许两端区域彼此相邻');
    const views='sightIds' in p ? p.sightIds : [];
    tokens(views,64);
    check(views.every(id=>!p.sheltered && registry.canObserveSightInRegion(id,p.regionId)),
      path+'.sightIds','当前地点不能看到此景物','请检查露天设置与景物所属区域');
  }
  const reached=new Set([pack.places[0].id]);
  for (const id of reached) for (const neighbor of places.get(id).connectIds) reached.add(neighbor);
  const disconnected=pack.places.findIndex(p=>!reached.has(p.id));
  if (disconnected>=0) check(false,`places[${disconnected}].connectIds`,`${pack.places[disconnected].name} 无法到达出生点`,'请在地图中补全双向连路');
  return places;
}
function validateEnvironment(env,ecology) {
  fields(env,'enabled cycleMode weatherKinds','cycleSeconds lightCurve');
  check(bool(env.enabled) && ['solar_24h','perpetual_day','perpetual_night','custom_cycle'].includes(env.cycleMode));
  if (env.cycleSeconds!==undefined) check(int(env.cycleSeconds,1,31536000));
  const custom=env.cycleMode==='custom_cycle';
  const curve='lightCurve' in env ? env.lightCurve : [];
  section('environment.lightCurve','自定义周期需要 1 至 64 段光照',()=>list(curve,64,custom?1:0));
  let at=0;
  for (const [i,segment] of curve.entries()) {
    const path=`environment.lightCurve[${i}]`;
    fields(segment,'startSec endSec phase naturalLit sleepFactor');
    check(segment.startSec===at && int(segment.endSec,at+1,env.cycleSeconds),path+'.startSec','光照分段存在缺口、重叠或越界',`此段应从第 ${at} 秒开始，结束时间须在周期内`);
    check(token(segment.phase) && bool(segment.naturalLit),path+'.phase','分段名称或明暗设置无效','请检查分段标识和自然光选项');
    check(Number.isFinite(segment.sleepFactor) && segment.sleepFactor>=0 && segment.sleepFactor<=1,path+'.sleepFactor','睡眠系数越界','请输入 0 至 1 的数值');
    at=segment.endSec;
  }
  if (curve.length) check(at===env.cycleSeconds,'environment.lightCurve','光照曲线未覆盖整个周期','请把最后一段延伸到周期终点');
  const kinds=index(env.weatherKinds,16,'environment.weatherKinds','kind');
  env.weatherKinds.forEach((w,i)=>section(`environment.weatherKinds[${i}]`,'请检查天气标识、名称和每小时湿度变化',()=>{
    fields(w,'kind label wetDeltaPerHour','shelteredOnly dampensOutdoor');
    check(!['plan','intent','relationship','force_meet','appointment','persona_action','spawn_item','tide_drop','blackout','noise','restore_light','revert_effect','natural_decay'].includes(w.kind));
    check(text(w.label) && int(w.wetDeltaPerHour,-1000,1000));
    for (const flag of ['shelteredOnly','dampensOutdoor']) if (flag in w) check(bool(w[flag]));
  }));
  fields(ecology,'weatherWeights spawnPool');
  const weights=ecology.weatherWeights;
  check(weights && typeof weights==='object' && !Array.isArray(weights));
  for (const [kind,n] of Object.entries(weights)) check(kinds.has(kind) && int(n,0,100000),'ecology.weatherWeights','天气标识未定义或权重越界','请检查天气种类和 0 至 100000 的权重');
}

const objectShapes=new Set(['storage','vessel','panel']);
function validateCatalog(pack,places) {
  const c=pack.catalog;
  fields(c,'templates defs tagGroups systemFixtures','protectedEntityIds cookbook');
  tokens(c.templates,64);
  const defs=index(c.defs,1024,'catalog.defs','defId');
  check(c.tagGroups && typeof c.tagGroups==='object' && !Array.isArray(c.tagGroups));
  Object.values(c.tagGroups).forEach((tags,i)=>section(`catalog.tagGroups[${i}]`,'请检查标签格式并删除重复项',()=>tokens(tags)));
  c.defs.forEach((d,i)=>section(`catalog.defs[${i}]`,'请检查名称、种类、模板、标签与初始份数',()=>{
    fields(d,'defId kind name tags salienceTier affordances','template consumable category pages');
    check(text(d.name) && ['fixture','item','material','book','consumable'].includes(d.kind) && int(d.salienceTier,1,4));
    tokens(d.tags); tokens(d.affordances,8);
    if ('category' in d) {
      const category=d.consumable?.kind ?? (d.kind==='material' ? 'ingredient' : d.kind);
      check(d.category===category || (d.kind==='item' && ['solid','plant'].includes(d.category)));
    }
    if (d.kind==='fixture') check(c.templates.includes(d.template) && (!objectShapes.has(d.template) || !d.affordances.length));
    else check(!('template' in d) && !d.affordances.length);
    if (d.kind==='book') {
      list(d.pages,256,1); check(d.pages.every(page=>text(page,1024)),`catalog.defs[${i}].pages`,'书页为空或过长','每页请填写 1 至 1024 字');
    } else check(!('pages' in d));
    if ('consumable' in d) {
      const v=d.consumable;
      fields(v,'kind total portions');
      check((d.kind==='material' && v.kind==='ingredient' || d.kind==='consumable' && ['ingredient','food','water'].includes(v.kind)) &&
        int(v.total,1,1000) && v.portions===v.total);
    } else check(d.kind!=='consumable');
  }));
  check(c.templates.every(t=>c.defs.some(d=>d.template===t)));
  const roles=new Set(), instances=new Set(), stock=new Map();
  function place(row,path) {
    check(token(row.id) && !instances.has(row.id),path+'.'+(path==='catalog.cookbook'?'entityId':'id'),'实例标识无效或重复','请为每个初始实例设置不同的标识');
    check(places.has(row.placeId),path+'.placeId','摆放地点不存在','请重新选择初始摆放地点');
    instances.add(row.id);
    const count=(stock.get(row.placeId)??0)+1;
    check(count<=64,path+'.placeId','一个地点最多摆放 64 件','请分配到其他地点'); stock.set(row.placeId,count);
  }
  list(c.systemFixtures,64);
  c.systemFixtures.forEach((f,i)=>section(`catalog.systemFixtures[${i}]`,'请检查系统设施的名称、模板与角色',()=>{
    fields(f,'id defId name placeId role','lit'); place(f,`catalog.systemFixtures[${i}]`);
    const bulletin=f.role==='bulletin';
    check(text(f.name) && (bulletin ? !roles.has(f.role) && !('lit' in f) : f.role==='eternal_lamp' && (f.lit===undefined || f.lit===true)));
    check(defs.get(f.defId)?.template===(bulletin?'bulletin':'lamp'));
    roles.add(f.role);
  }));
  if ('cookbook' in c) {
    fields(c.cookbook,'entityId name placeId pages');
    const b=c.cookbook;
    place({id:b.entityId,placeId:b.placeId},'catalog.cookbook'); list(b.pages,256,1);
    check(text(b.name),'catalog.cookbook.name','食谱书名无效','请填写 1 至 64 字的书名');
    b.pages.forEach((page,i)=>check(text(page,1024),`catalog.cookbook.pages[${i}]`,`食谱书第 ${i+1} 页为空或过长`,'每页请填写 1 至 1024 字'));
  }
  const entities='entities' in pack ? pack.entities : [];
  list(entities,1024);
  entities.forEach((e,i)=>section(`entities[${i}]`,'请检查摆放实例和设施属性',()=>{
    fields(e,'id defId placeId','name capacity lit'); place(e,`entities[${i}]`);
    const d=defs.get(e.defId);
    check(d,`entities[${i}].defId`,'物品定义不存在','请先定义物品，再选择摆放');
    check(d.template!=='bulletin' && (!('name' in e) || text(e.name)));
    if ('capacity' in e) check(d.kind==='fixture' && d.template!=='panel' && int(e.capacity,1,16));
    if ('lit' in e) check(d.template==='lamp' && bool(e.lit));
  }));
  if ('protectedEntityIds' in c) {
    tokens(c.protectedEntityIds,1024);
    check(c.protectedEntityIds.every(id=>instances.has(id)),'catalog.protectedEntityIds','受保护的实例不存在','请检查保护引用和摆放实例');
  }
  const portable=id=>['item','material','consumable'].includes(defs.get(id)?.kind);
  index(pack.recipes,1024,'recipes');
  pack.recipes.forEach((r,i)=>section(`recipes[${i}]`,'请检查配方名称、材料标签、输入上限和耗时',()=>{
    fields(r,'id name applianceTemplates affordance durationSec minInputs maxInputs requiredTags outputDefId outputPortions','flavorTags');
    check(text(r.name) && token(r.affordance) && int(r.durationSec,0,604800) && int(r.maxInputs,1,5) && int(r.minInputs,1,r.maxInputs));
    tokens(r.applianceTemplates,16,1); tokens(r.requiredTags,32,1); if ('flavorTags' in r) tokens(r.flavorTags);
    check(r.applianceTemplates.every(t=>t!=='bulletin' && c.defs.some(d=>d.template===t && d.affordances.includes(r.affordance))),
      `recipes[${i}].applianceTemplates`,'找不到可执行此操作的工位定义','请核对工位模板和操作');
    check(portable(r.outputDefId) && int(r.outputPortions,1,defs.get(r.outputDefId).consumable?1000:64),
      `recipes[${i}].outputDefId`,'产物类型、标识或数量错误','请核对产物定义及份数');
  }));
  list(pack.ecology.spawnPool,256);
  pack.ecology.spawnPool.forEach((s,i)=>section(`ecology.spawnPool[${i}]`,'请检查资源池权重、地点和库存上限',()=>{
    fields(s,'defId weight','placeIds limit');
    check(portable(s.defId) && int(s.weight,1,100000),`ecology.spawnPool[${i}]`,'投放物品或权重无效','请选择可携带物品并设置正整数权重');
    if ('placeIds' in s) { tokens(s.placeIds,64); check(s.placeIds.every(id=>places.has(id)),`ecology.spawnPool[${i}].placeIds`,'资源地点不存在','请重新选择投放地点'); }
    if ('limit' in s) check(int(s.limit,0,64));
  }));
}

export function validateWorldPack(input) {
  const p=jsonCopy(input);
  if (p?.id===SEASIDE_PACK.id) {
    const hash=digest(p);
    check(hash===SEASIDE_DIGEST || hash===descriptorDigest);
    return SEASIDE_PACK;
  }
  fields(p,'schema id version meta environment regions sights places catalog recipes ecology','entities');
  check(p.schema===SEASIDE_PACK.schema);
  check(token(p.id),'id','世界标识无效','请使用字母、数字或下划线开头的标识');
  check(typeof p.version==='string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(p.version),'version','版本格式无效','请使用三段数字版本号');
  fields(p.meta,'name loreSummary','tagline theme');
  check(text(p.meta.name),'meta.name','世界名称为空或过长','请填写 1 至 64 字的名称');
  check(text(p.meta.loreSummary,512),'meta.loreSummary','客观背景为空或过长','请填写 1 至 512 字的背景');
  if ('tagline' in p.meta) check(text(p.meta.tagline,160),'meta.tagline','简介为空或过长','请填写 1 至 160 字或移除简介');
  if ('theme' in p.meta) {
    fields(p.meta.theme,'accent surface');
    check(typeof p.meta.theme.accent==='string' && /^#[a-f0-9]{6}$/i.test(p.meta.theme.accent) && token(p.meta.theme.surface),
      'meta.theme','主题格式无效','请检查主题色和样式标识');
  }
  section('environment','请检查昼夜、天气与权重设置',()=>validateEnvironment(p.environment,p.ecology));
  const places=section('regions','请检查区域相邻关系、景物许可和地点设置',()=>validateGeography(p));
  section('catalog','请检查物品、初始摆放、工位和配方设置',()=>validateCatalog(p,places));
  return freeze(p);
}

// Only new worlds use this catalog. Existing worlds reopen their own manifest.
export const WORLD_PRESETS = Object.freeze([SEASIDE_PACK, validateWorldPack(cyberLoft), validateWorldPack(arcaneCourtyard)]);

// Logical v1 JSON files, never filesystem paths. The archive/ZIP boundary is
// separate. A section cannot override a header field, or another section.
const sections = ['regions','sights','places','catalog','recipes','ecology'];
export function splitWorldPack(input) {
  const header={...validateWorldPack(input)};
  const parts={'world.json':header};
  for (const key of sections) {
    parts[`${key}.json`]=header[key];
    delete header[key];
  }
  return freeze(parts);
}

export function joinWorldPack(input) {
  const parts=jsonCopy(input);
  fields(parts,['world.json', ...sections.map(key=>`${key}.json`)].join(' '));
  const pack=parts['world.json'];
  fields(pack,'schema id version meta environment','entities seed');
  for (const key of sections) pack[key]=parts[`${key}.json`];
  return validateWorldPack(pack);
}

export function worldSeed(pack) {
  if (pack===SEASIDE_PACK) return pack.seed;
  const places=pack.places.map(p=>({...p,temperature:p.temperature??'mild',neighbors:p.connectIds}));
  const items=[], facilities=[], objects=[];
  const defs=new Map(pack.catalog.defs.map(d=>[d.defId,d]));
  for (const e of pack.entities??[]) {
    const d=defs.get(e.defId);
    const base={id:e.id,placeId:e.placeId,defId:d.defId,name:e.name??d.name};
    if (objectShapes.has(d.template)) objects.push({...base,rule:1,shape:d.template,
      capacity:d.template==='panel'?0:e.capacity??(d.template==='storage'?4:1),fixed:d.template!=='vessel',transparent:d.template==='panel'});
    else if (d.kind==='fixture') facilities.push({...base,template:d.template,capacity:e.capacity??1,
      ...(d.template==='lamp' && {state:{lit:e.lit??true}})});
    else if (d.kind==='book') items.push({...base,kind:'book',pages:d.pages});
    else items.push({...base,kind:d.consumable?.kind??'item',portions:d.consumable?.portions});
  }
  const b=pack.catalog.cookbook;
  if (b) items.push({id:b.entityId,name:b.name,placeId:b.placeId,kind:'book',pages:b.pages});
  return {places,items,facilities,objects};
}
