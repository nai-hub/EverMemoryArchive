// Owner-side diagnostics. A potential source never authorizes an action or reserves stock.
import {createCatalogRegistry} from './item-catalog.mjs';
import {digest} from './runtime.mjs';
import {validateWorldPack,WORLD_PRESETS} from './world-pack.mjs';

export function validateDesign(body) {
  const pack=validateWorldPack(body?.worldPack);
  if (WORLD_PRESETS.some(p=>p.id===pack.id)) throw Object.assign(Error('INVALID_WORLD_PACK'),{
    diagnostic:{path:'id',message:'官方预设标识已保留',hint:'请从预设创建副本或更改设计标识'},
  });
  const warnings=[],info=[];
  const warn=(path,message,hint,requiresConfirmation=true)=>warnings.push({path,message,hint,requiresConfirmation});
  const note=(path,message,hint)=>info.push({path,message,hint});
  const {getDef}=createCatalogRegistry(pack);
  const placed=[...pack.catalog.systemFixtures,...pack.entities??[]];
  // System beacons illuminate a place but have no usable actions at runtime.
  const fixtures=(pack.entities??[]).map(e=>getDef(e.defId)).filter(d=>d.template);
  const places=new Map(pack.places.map(p=>[p.id,p.name]));
  note('places[0]',`出生点为${pack.places[0].name}，共 ${places.size} 个可达地点`,'地图与出生点');

  // Process each new definition/tag once, including chains in reverse order.
  const available=new Set(),tags=new Set(),pending=[],waiting=new Map();
  const add=id=>{
    const def=getDef(id);
    if (available.has(id) || !['material','consumable','item'].includes(def.kind)) return;
    available.add(id);
    for (const tag of def.defaultTags) if (!tags.has(tag)) {tags.add(tag);pending.push(tag);}
  };
  for (const e of placed) add(e.defId);
  for (const [i,row] of pack.ecology.spawnPool.entries()) {
    const path=`ecology.spawnPool[${i}]`,name=getDef(row.defId).name;
    if (!pack.environment.enabled || row.limit===0 || row.placeIds?.length===0) {
      note(path,`${name} 的投放未启用`,'请核对环境、投放地点和库存上限');continue;
    }
    add(row.defId);
    note(path,`${name} 可投放到${row.placeIds?.map(id=>places.get(id)).join('、')??'公共地点'}`,'资源池按权重与库存择机补充');
  }
  const recipes=pack.recipes.map(r=>({
    station:fixtures.some(d=>r.applianceTemplates.includes(d.template) && d.affordances.includes(r.affordance)),
    missing:new Set(r.requiredTags),
  }));
  for (const [i,{station,missing}] of recipes.entries()) if (station) for (const tag of missing) {
    if (!waiting.has(tag)) waiting.set(tag,[]);
    waiting.get(tag).push(i);
  }
  for (const tag of pending) for (const i of waiting.get(tag)??[]) {
    const {missing}=recipes[i];missing.delete(tag);
    if (!missing.size) add(pack.recipes[i].outputDefId);
  }
  const {enabled,cycleMode,lightCurve}=pack.environment;
  const darkCurve=cycleMode==='custom_cycle' && lightCurve.every(s=>!s.naturalLit);
  if (enabled && (cycleMode==='perpetual_night' || darkCurve) && !placed.some(e=>getDef(e.defId).template==='lamp' && e.lit!==false))
    warn(darkCurve?'environment.lightCurve':'environment.cycleMode','永夜世界没有点亮的灯','请在目录与摆放中添加一盏点亮的灯');
  if (![...available].some(id=>getDef(id).consumable?.kind==='water'))
    warn('entities','没有饮水来源','请检查初始摆放、资源池或可制作的饮品');
  if (!fixtures.some(d=>d.template==='bed' && d.affordances.includes('lie_down') ||
    ['seat','desk'].includes(d.template) && d.affordances.includes('sit')))
    warn('entities','没有休息设施','请摆放可躺下的床或可坐下的座椅');
  for (const [i,r] of pack.recipes.entries()) {
    const {station,missing}=recipes[i],path=`recipes[${i}]`;
    if (!station) warn(path,`${r.name} 缺少工位`,'请摆放对应设施',false);
    else if (missing.size) warn(path,`${r.name} 缺少材料来源`, `请检查标签 ${[...missing].join('、')} 的来源`,false);
    else note(path,`${r.name} 可产出${getDef(r.outputDefId).name}`, '材料标签和工位有来源，实际制作还需满足数量与现场条件');
  }
  return {pack,warnings,info,summary:digest(pack)};
}

export function designPreview(body) {
  try {
    const {summary,warnings,info}=validateDesign(body);
    return {summary,warnings,info,errors:[]};
  } catch (error) {
    if (error.message!=='INVALID_WORLD_PACK') throw error;
    return {errors:[error.diagnostic??{path:'worldPack',message:'世界设计格式无效',hint:'请检查标识、版本、名称、背景和字段格式'}],warnings:[],info:[]};
  }
}
