// R20-10 • isolated coast, layout 1. Fixed world units; neither camera nor skin
// determines contact, reach, entry or elapsed time. Standing points are feet.
const anchors={home:[332,280],terrace:[377,405],square:[610,480],beach:[866,510],garden:[748,320],market:[310,692]};
export function landing(id){const [x,y]=anchors[id];return {x,y};}
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const areas=[
  ['home',292,246,403,320],['home',228,239,303,265],['home',321,320,352,347],
  ['terrace',318,348,357,401],['terrace',270,385,443,438],['terrace',347,413,490,497],
  ['square',480,416,751,535],['square',422,475,553,587],['square',675,365,782,476],
  ['beach',742,452,927,550],['beach',902,501,1132,546],['beach',823,520,936,602],
  ['market',408,570,494,723],['market',195,681,454,732],['market',337,624,470,711],
  ['garden',716,315,768,380],['garden',641,282,815,327]
];
// A solid fence with an open gate. Hearing and line of sight are not reach.
const blocks=[[648,309,712,356],[773,312,822,355],[361,608,390,636],[529,392,564,420],[434,357,481,392],
  [244,267,310,313],[379,234,405,266]];
function inside({x,y},a,b,c,d){return x>=a && x<=c && y>=b && y<=d;}
export function region(p){
  if(blocks.some(b=>inside(p,...b)))return null;
  return areas.find(([,a,b,c,d])=>inside(p,a,b,c,d))?.[0]??null;
}
const lerp=(a,b,t)=>({x:Math.round(a.x+(b.x-a.x)*t),y:Math.round(a.y+(b.y-a.y)*t)});
function clear(a,b,allowed,locate=region){
  const n=Math.ceil(distance(a,b));
  for(let i=0;i<=n;i++) if(!allowed.has(locate(lerp(a,b,i/(n||1)))))return false;
  return true;
}
export function inReach(a,b,layout){
  if(layout?.reach)return layout.reach(a,b);
  const locate=layout?.region??region;
  return distance(a,b)<=80 && clear(a,b,new Set([locate(a),locate(b)].filter(Boolean)),locate);
}
const bends=[[336,326],[336,391],[378,431],[442,476],[502,468],[527,520],[457,543],[452,615],
  [421,698],[347,698],[602,480],[704,480],[729,418],[748,376],[748,320],[748,295],
  [834,510],[920,524],[350,277],[298,257],[321,271]].map(([x,y])=>({x,y}));
const delta={N:[0,-1],S:[0,1],E:[1,0],W:[-1,0]};
export function validWalk(w){
  if(!w || typeof w!=='object' || typeof w.run!=='boolean')return false;
  if(Object.hasOwn(w,'direction'))return Object.keys(w).length===2 && typeof w.direction==='string' && Object.hasOwn(delta,w.direction);
  return Object.keys(w).length===3 && Number.isSafeInteger(w.x) && Number.isSafeInteger(w.y) && w.x>=0 && w.x<=1360 && w.y>=0 && w.y<=765;
}
export function course(from,command,allowed,layout){
  const locate=layout?.region??region;
  if(!validWalk(command) || !allowed.has(locate(from)))return null;
  const start={x:from.x,y:from.y};
  let end={x:command.x,y:command.y};
  if(command.direction){
    const [dx,dy]=delta[command.direction];end=start;
    for(let n=1;n<=(command.run?44:26);n++){
      const p={x:start.x+dx*n,y:start.y+dy*n};if(!allowed.has(locate(p)))break;end=p;
    }
  }
  if(!allowed.has(locate(end)) || distance(start,end)<1)return null;
  // Bounded visibility graph. Clicks may turn at a gate; direction keys never
  // auto-steer around a blocked step. Each tested line stays on admitted land.
  const points=[start,end,...(layout?.bends??bends).filter(p=>allowed.has(locate(p)))];
  const costs=points.map(()=>Infinity),via=[],visited=new Set();costs[0]=0;
  while(visited.size<points.length){
    let u=-1;
    for(let i=0;i<points.length;i++) if(!visited.has(i) && costs[i]<(u<0?Infinity:costs[u]))u=i;
    if(u<0)return null;
    if(u===1)break;
    visited.add(u);
    for(let v=1;v<points.length;v++){
      const next=costs[u]+distance(points[u],points[v]);
      if(!visited.has(v) && next<costs[v] && clear(points[u],points[v],allowed,locate)){
        costs[v]=next;via[v]=u;
      }
    }
    if(via[1]===0)break;
  }
  const path=[];
  for(let index=1;index!=null;index=via[index])path.unshift(points[index]);
  if(!Number.isFinite(costs[1]))return null;
  return {path,durationMs:Math.ceil(costs[1]*1000/(command.run?(layout?.runSpeed??232):(layout?.speed??138))),run:command.run};
}
export function sample(path,ratio){
  let length=0;
  for(let i=1;i<path.length;i++)length+=distance(path[i-1],path[i]);
  let remaining=length*Math.max(0,Math.min(1,ratio));
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],len=distance(a,b);
    if(remaining<=len || i===path.length-1){
      const dx=b.x-a.x,dy=b.y-a.y;
      return {...lerp(a,b,Math.min(1,remaining/(len||1))),facing:Math.abs(dx)>Math.abs(dy)?(dx>0?'E':'W'):(dy>0?'S':'N')};
    }
    remaining-=len;
  }
}

const check=ok=>{if(!ok) throw Error('BLOCKED');};
// player_travel fences presence for both types of motion. This table carries
// the additional geometry, never a second actor or an independent clock.
export function coastTravel({db,now}, maps, anchor=landing){
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const write=(sql,...args)=>check(db.prepare(sql).run(...args).changes===1);
  db.exec(`CREATE TABLE IF NOT EXISTS coast_position(actorId TEXT PRIMARY KEY REFERENCES world_actors,
    x INTEGER NOT NULL,y INTEGER NOT NULL,facing TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS coast_ground(id TEXT PRIMARY KEY,place TEXT NOT NULL,revision INTEGER NOT NULL,
    x INTEGER NOT NULL,y INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS coast_course(receiptId TEXT PRIMARY KEY REFERENCES player_receipts(receiptId),
    started INTEGER NOT NULL, duration INTEGER NOT NULL, running INTEGER NOT NULL, path TEXT NOT NULL) STRICT;`);
  function position(row){
    const p=get('SELECT x,y,facing FROM coast_position WHERE actorId=?',row.actorId)??{...anchor(row.place),facing:'S'};
    check((maps?.(row.place)?.region??region)(p)===row.place);return {...p};
  }
  function spot(row,item){
    const p=get('SELECT x,y FROM coast_ground WHERE id=? AND place=? AND revision=?',item.id,row.place,item.revision)??anchor(row.place);
    return (maps?.(row.place)?.region??region)(p)===row.place?{...p}:null;
  }
  function ground(row,item){
    const p=spot(row,item);
    return p&&inReach(position(row),p,maps?.(row.place))?p:null;
  }
  function drop(row,item){
    const {x,y}=position(row);
    write(`INSERT INTO coast_ground VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      place=excluded.place,revision=excluded.revision,x=excluded.x,y=excluded.y`,item.id,row.place,item.revision+1,x,y);
  }
  function authorized(row,layout){
    check(get(`SELECT 1 FROM world_place_meta WHERE placeId=? AND isolatedZone IS NULL AND isPrivate=?`,
      row.place,Number(row.place===row.homeId)));
    if(layout?.admitted)return layout.admitted(row);
    return new Set([row.place,...db.prepare(`SELECT e.dst FROM world_edges e JOIN world_place_meta m ON m.placeId=e.dst
      WHERE e.src=? AND m.isolatedZone IS NULL AND ((m.isPrivate=0 AND m.placeId<>?) OR (m.placeId=? AND m.isPrivate=1))`)
      .all(row.place,row.homeId,row.homeId).map(x=>x.dst)]);
  }
  function plan(row,walk){
    const layout=maps?.(row.place);
    const route=(layout?.course??course)(position(row),walk,authorized(row,layout),layout);
    check(route);return {...route,destination:(layout?.region??region)(route.path.at(-1))};
  }
  function start(receiptId,route){
    write('INSERT INTO coast_course VALUES(?,?,?,?,?)',receiptId,now(),route.durationMs,+route.run,JSON.stringify(route.path));
  }
  function motion(receiptId){
    const c=get('SELECT * FROM coast_course WHERE receiptId=?',receiptId);check(c);
    return {path:JSON.parse(c.path),remainingMs:Math.max(0,c.started+c.duration-now()),durationMs:c.duration,run:!!c.running};
  }
  function land(row,trip,stop=false){
    const layout=maps?.(row.place);
    const m=motion(trip.receiptId),allowed=authorized(row,layout);
    const locate=layout?.region??region;
    const p=sample(m.path,stop?1-m.remainingMs/m.durationMs:1),place=locate(p);
    check(allowed.has(place) && allowed.has(trip.destination) && locate(m.path.at(-1))===trip.destination);
    check(distance(m.path[0],position(row))===0 && (layout?.validPath
      ? layout.validPath(m.path,allowed)
      : m.path.slice(1).every((v,i)=>clear(m.path[i],v,allowed,locate))));
    write(`UPDATE world_actors SET place=?,revision=revision+1 WHERE id=? AND place=? AND revision=?`,place,row.actorId,trip.origin,trip.revision);
    write(`INSERT INTO coast_position VALUES(?,?,?,?) ON CONFLICT(actorId) DO UPDATE SET
      x=excluded.x,y=excluded.y,facing=excluded.facing`,row.actorId,p.x,p.y,p.facing);
  }
  const reset=row=>db.prepare('DELETE FROM coast_position WHERE actorId=?').run(row.actorId);
  return {plan,start,position,motion,land,reset,ground,spot,drop};
}
