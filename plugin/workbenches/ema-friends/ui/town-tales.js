// What a person can see, expressed in the same place names as the text view.
// Art choices never create an exit, inventory entry, witness or relationship.
export const title='EMA~异世界朋友收集';
export const names={home:'红瓦小屋',terrace:'海景露台',square:'灯塔广场',beach:'潮池海岸',market:'风铃工坊',garden:'篱笆菜园'};
export const locations={home:'room',study:'room',bedroom:'attic',kitchen:'kitchen',terrace:'quay',square:'hill',garden:'hill',market:'hill',beach:'tide'};
export const landmarks={
  terrace:{home:[436,304,458,346],square:[768,123,763,131],beach:[730,580,705,548]},
  home:{terrace:[838,464,784,510]},
  beach:{terrace:[469,250,469,249],square:[436,663,433,651]},
  square:{terrace:[317,365,329,398],beach:[978,493,892,484],market:[236,632,351,698],garden:[737,288,730,305]},
  market:{square:[471,533,610,490]},garden:{square:[644,489,609,491]}
};
export const site={
  garden:[811,273,730,305,'海风花圃'],home:[595,480,676,538,'小屋布置'],square:[574,405,609,491,'公共风铃架'],
  market:[311,610,351,698,'手作台'],beach:[953,472,884,493,'赶海']
};
export const tile=name=>name==='海风花'?39:name==='白贝壳'?1:name==='贝壳风铃'?2:0;
export const doing={read:'阅读',sleep:'睡觉',rest:'休息',preparing:'准备中',focus:'专注',joint_activity:'一起活动'};
export const sky={dawn:'清晨',day:'白天',dusk:'黄昏',night:'夜间',clear:'晴',rain:'雨',cloudy:'多云',post_rain:'雨后'};

// Sprite centers are deliberately offset from their ground anchors so a
// dropped shell remains visible beneath the player's feet. Keep the hit boxes
// on those exact centers, even when only some of the objects are in reach.
export function beachcombing(view) {
  const nearby=[...view.floor],placed=[];
  function freeSlot(x,y){
    // Two drops can be one world pixel apart. Move only the display point,
    // trying a row above the anchors when near the edge of the stage.
    for(const dy of [0,32,-32,64,-64,96,-96]){
      const cy=y-4+dy;
      if(cy<16||cy>749)continue;
      for(const cx of [x+34,x+68,x+102]){
        if(!placed.some(p=>Math.abs(p.cx-cx)<30&&Math.abs(p.cy-cy)<28))return {cx,cy};
      }
    }
    return {cx:x-34,cy:y-4};
  }
  return (view.visibleFloor??view.floor).slice(0,8).map(({name,x,y})=>{
    const i=nearby.findIndex(o=>o.x===x&&o.y===y&&o.name===name);
    const slot=freeSlot(x,y);placed.push(slot);
    return {name,x,y,...slot,ref:i<0?undefined:nearby.splice(i,1)[0].ref};
  });
}

export function playing(view,interlocutor) {
  const here=view.area;
  const {x,y,facing,motion}=view.walk;
  const actors=(view.listeners.length?view.listeners:view.sights??[]).map(({x,y,look,activity})=>({x,y,look,activity}));
  const facingPeer=view.listeners.find(a=>a.look===interlocutor);
  const turn=facingPeer&&!motion?(facingPeer.x<x?'W':'E'):facing;
  return {plate:here==='home'&&!view.sky?.night?'day':locations[here],resident:true,actors,player:{x,y,facing:turn,motion,look:'traveler'},
    phase:view.sky?.night?'night':'day',floor:beachcombing(view).map(({name,cx,cy})=>({tile:tile(name),x:cx,y:cy})),rack:view.life?.rack,hanging:view.life?.hanging,garden:view.life?.garden?.stage,vase:view.life?.vase};
}

function verify(ok){if(!ok)throw Error('SCENE_UNAVAILABLE');}
const word=s=>typeof s==='string'&&s.length>0&&s.length<1025;
const counter=n=>Number.isSafeInteger(n)&&n>=0;
export function validate(data,world,prior){
  verify(data?.schema==='ema.scene/v1'&&data.worldInstanceId===world.worldInstanceId&&data.runGeneration===world.runGeneration);
  const w=data.watermark;
  verify(w?.complete===true&&[w.tick,w.seq,w.version,w.generatedAt,data.visualRevision,data.permissionVersion].every(counter));
  verify(typeof data.clock?.paused==='boolean'&&data.clock.rate===(data.clock.paused?0:1));
  const all=['places','actors','objects','edges'];
  verify(all.every(k=>Array.isArray(data[k])&&data[k].length<=8192));
  const ids=new Set(data.places.map(p=>p.id));
  verify(ids.size===data.places.length&&data.places.every(p=>word(p.id)&&word(p.label)));
  verify(data.edges.every(e=>ids.has(e.from)&&ids.has(e.to)));
  verify(new Set(data.actors.map(a=>a.id)).size===data.actors.length);
  verify(data.actors.every(e=>/^[a-f0-9]{64}$/.test(e.id)&&word(e.label)&&
    (e.motion?e.place==null&&data.edges.some(r=>r.from===e.motion.from&&r.to===e.motion.to)&&
      ['moving','paused'].includes(e.motion.state)&&e.motion.progress>=0&&e.motion.progress<=1:ids.has(e.place))));
  verify(data.objects.every(e=>ids.has(e.place)&&word(e.label)&&word(e.id)));
  if(prior){
    verify(data.permissionVersion>=prior.permissionVersion&&data.visualRevision>=prior.visualRevision);
    if(prior.permissionVersion===data.permissionVersion&&prior.visualRevision===data.visualRevision){
      verify(['tick','seq','version','generatedAt'].every(k=>w[k]>=prior.watermark[k]));
    }
  }
  const same=prior&&prior.worldInstanceId===data.worldInstanceId&&prior.runGeneration===data.runGeneration&&
    prior.visualRevision===data.visualRevision&&prior.permissionVersion===data.permissionVersion;
  assignLooks(data,same?portraits.get(prior):null);
  return data;
}

const slots={
  kitchen:[[585,569],[797,588],[381,553],[957,640],[475,674],[227,626]],
  attic:[[584,580],[801,562],[415,621],[994,630],[696,675],[231,561]],
  quay:[[545,302],[718,421],[841,320],[480,469],[939,366],[342,528],[734,166],[608,489]],
  room:[[636,543],[295,583],[766,506],[463,621],[181,542],[830,600]],
  hill:[[518,478],[686,455],[362,446],[750,310],[817,477],[454,623],[891,522],[295,407]],
  tide:[[875,515],[760,446],[948,562],[785,268],[411,291],[466,582],[628,190],[298,415]]
};
// Room-local anchors for things that actually appear in the public scene.
// A moved object has no right to use the old room's art or position.
const propTable={
  study:{glass:[47,472,490,40],pool:[21,394,503,52],bread:[30,509,507,39]},
  terrace:{'terrace-bench':[17,1011,374,113,.76],plant:[22,448,366,53]},
  square:{'square-board':[12,581,421,114],'town-bulletin':[11,784,420,94],'square-lamp':[9,844,434,85],
    wind:[20,642,503,48]},
  beach:{shell:[0,940,535,37]},
  bedroom:{'attic-bed-1':[25,350,498,216,.99],'attic-bed-2':[25,680,498,216,.99],
    'attic-bed-3':[25,1010,498,216,.99],'bedside-lamp':[24,518,368,84,.99]},
  kitchen:{casement:[44,619,306,196,.99],cupboard:[45,910,462,187,.931],'kitchen-stove':[14,296,464,178,.99],
    'tea-kettle':[27,451,367,70,.85],jug:[19,554,360,75,.99],'cup-white':[29,609,373,44,.85],
    'cup-blue':[28,506,381,37,.87],rice:[46,679,367,48,.95],apple:[32,756,367,63,.99],water:[31,1000,504,82,.99]}
};
const portraits=new WeakMap();
function assignLooks(data,previous){
  // Keep a look only while this person remains visible under the same grant.
  // The renderer receives silhouettes, never the public actor identifiers.
  const looks=['sage','star','tide','guest'],counts=new Map(looks.map(look=>[look,0]));
  const current=new Map(),unassigned=[];
  for(const {id} of data.actors){
    const look=previous?.get(id);
    if(!look){unassigned.push(id);continue;}
    current.set(id,look);counts.set(look,counts.get(look)+1);
  }
  for(const id of unassigned.sort()){
    const look=looks.reduce((a,b)=>counts.get(a)<=counts.get(b)?a:b);
    current.set(id,look);counts.set(look,counts.get(look)+1);
  }
  portraits.set(data,current);
}
export function portrait(data,id){
  if(!portraits.has(data))assignLooks(data);
  return portraits.get(data).get(id)??'guest';
}
export function seen(data,place){
  const id=place?.id,plate=data.preset==='preset.seaside'&&Object.hasOwn(locations,id)?locations[id]:null;
  const visible=data.actors.filter(p=>p.place===id);
  const items=data.objects.filter(p=>p.place===id);
  if(!plate)return {visible,items};
  const spots=slots[plate];
  const actors=visible.slice(0,spots.length).map((a,i)=>{
    const [x,y]=spots[i];
    const look=portrait(data,a.id);
    return {x,y,look,activity:a.activity};
  });
  const table=propTable[id]??{};
  const objects=items.filter(o=>Object.hasOwn(table,o.id)).map(o=>{
    const [tile,x,y,size,base]=table[o.id];
    return [tile,x,y,size,base,o.lit];
  });
  const draw={plate:plate==='room'&&data.phase==='day'?'day':plate,actors,objects,dark:place.light===false,phase:data.phase,weather:data.weather,
    center:actors[0]??{x:plate==='tide'?812:618,y:396},paused:data.clock.paused};
  return {draw,visible,items};
}
