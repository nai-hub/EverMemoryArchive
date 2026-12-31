// Tidewatch layout v1. A cell is centred on (east, south), not its NW corner.
// The renderer and the isolated world use the same alphabet, never renderer hits as authority.
export const SIZE = 40;
export const ISLE_TOOLS = Object.freeze(['grass','path','water','bridge','raise','lower','tree','sakura','flower','stone','erase']);
const point = (x,y) => ({x,y});
export const LANDINGS = Object.freeze({home:point(11,17), terrace:point(15,22), beach:point(12,30),
  square:point(26,22), garden:point(26,13), market:point(30,28)});
const seats = {
  home:[[10,17],[12,17],[11,18]], terrace:[[13,22],[16,22],[15,23]], beach:[[11,30],[13,31],[13,30]],
  square:[[25,22],[27,22],[26,23]], garden:[[25,13],[27,13],[26,14]], market:[[29,28],[31,28],[30,29]]
};
export function friendAt(place,look){
  const seat=Object.hasOwn(seats,place) && seats[place][['sage','star','tide'].indexOf(look)];
  if(!seat) return null;
  return point(...seat);
}
const index = (x,y) => x+SIZE*y;
const inside = p => Number.isInteger(p?.x) && Number.isInteger(p.y) && p.x>=0 && p.y>=0 && p.x<SIZE && p.y<SIZE;
export function regionAt(p){
  if(!inside(p))return null;
  const {x,y}=p;
  if(x>=8 && x<=14 && y>=14 && y<=19)return 'home';
  if(x<20)return y>=27?'beach':'terrace';
  if(y<=15)return 'garden';
  return y>=25 && x>=26?'market':'square';
}
const kinds=['grass','path','tree','sakura','flower','stone','sand'];
const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN';
const codes=new Map();
for(let h=0;h<5;h++) for(const [i,kind] of kinds.entries()) codes.set(alphabet[h*7+i],{kind,h});
const encode=(kind,h=1)=>alphabet[h*7+kinds.indexOf(kind)];
for(const [key,kind,h] of [['~','water',0],['=','bridge',1],['#','building',1],['.','floor',1],[':','deck',0]]) codes.set(key,{kind,h});
for(const tile of codes.values())Object.freeze(tile);
export function tileAt(map,x,y){return x>=0&&x<SIZE&&y>=0&&y<SIZE?codes.get(map[index(x,y)]):codes.get('~');}
const solid=new Set(['building','water','tree','sakura','stone']);
export function canStand(map,p){
  if(!inside(p))return false;
  const t=tileAt(map,p.x,p.y);
  return !!t && !solid.has(t.kind);
}
const locked=new Set();
function makeMap(){
  const out=Array(SIZE*SIZE).fill('~');
  function set(x,y,v,fixed=false){out[index(x,y)]=v;if(fixed)locked.add(index(x,y));}
  function rect(x1,y1,x2,y2,v){for(let y=y1;y<=y2;y++)for(let x=x1;x<=x2;x++)set(x,y,v,true);}
  const ellipse=(x,y,a,b,rx,ry)=>((x-a)/rx)**2+((y-b)/ry)**2;
  for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
    if(x<2||x>37||y<2||y>37){locked.add(index(x,y));continue;}
    const coast=Math.min(ellipse(x,y,12,20,9.6,15.4),ellipse(x,y,27,19,9.8,14.7),ellipse(x,y,19,14,13.9,10.8))
      +.058*Math.cos(.88*x+.4*y)+.061*Math.sin(y*1.1-.28*x)+.045*Math.cos(1.49*x+.92*y);
    const channel=20+(y<18?Math.round(1.6*Math.sin(.44*y)):(y>25?Math.round(.6*(y-25)):0));
    if(coast>1 || Math.abs(x-channel)<(y<12||y>27?2.3:1.6))continue;
    const hill=Math.min(ellipse(x,y,11,9,8,5.8),ellipse(x,y,30,9,6.5,4.2));
    const h=hill<.29?4:hill<.56?3:hill<1?2:coast>.87||y>=29 && x<20?0:1;
    set(x,y,encode(h?'grass':'sand',h));
  }
  function road(x,y,ax,ay,h=1){
    const n=Math.max(Math.abs(ax-x),Math.abs(ay-y));
    for(let i=0;i<=n;i++)set(Math.round(x+(ax-x)*i/n),Math.round(y+(ay-y)*i/n),encode('path',h));
  }
  road(6,22,30,22);road(11,20,11,24);road(11,24,13,27);road(13,27,12,29);
  road(26,12,26,22);road(26,22,26,26);road(26,26,28,28);road(28,28,32,28);
  road(16,22,16,17);road(16,17,15,14);road(7,22,6,20);
  for(let x=19;x<=21;x++)set(x,22,'=');
  rect(8,14,14,19,'#');rect(9,15,13,18,'.');rect(11,19,11,19,'.');rect(11,20,11,20,encode('path'));
  rect(9,15,10,15,'#');rect(13,15,13,16,'#'); // chest and low bed
  rect(28,24,32,26,'#');rect(29,16,31,18,'#'); // workshop and lighthouse
  rect(23,10,24,12,'#');rect(28,10,29,12,'#'); // raised garden beds
  rect(11,32,12,36,':');rect(10,35,13,36,':');
  for(const [kind,locations] of Object.entries({
    sakura:[[6,17],[16,16],[18,19],[7,25],[24,19],[33,21],[24,26],[6,28],[15,29],[31,12],[8,10],[12,11],[27,8],[8,20]],
    tree:[[5,20],[5,15],[7,13],[10,12],[14,12],[5,23],[17,26],[8,28],[32,14],[33,17],[34,19],[33,26],[24,15],[28,15],[23,17],[16,12],[12,8],[14,7],[9,8],[9,6],[6,12],[29,7],[31,9],[25,8],[15,9],[12,6],[26,30],[29,31],[8,31]],
    stone:[[17,18],[7,17],[16,25],[23,20],[24,11],[5,26],[8,30],[15,32],[17,31],[25,29],[32,19],[30,14],[32,11],[10,9],[13,10],[17,14],[6,14]],
    flower:[[14,20],[15,19],[10,20],[9,21],[8,24],[7,24],[6,23],[15,25],[14,25],[17,23],[23,23],[24,18],[25,16],[27,16],[32,27],[27,24],[14,28],[8,26],[9,27],[25,14],[30,13],[28,21],[15,13]]
  }))for(const [x,y] of locations){
    const t=tileAt(out,x,y);
    if(!locked.has(index(x,y)) && t.kind!=='water')set(x,y,encode(kind,t.h));
  }
  for(const [place,p] of Object.entries(LANDINGS))for(const {x,y} of [p,...seats[place].map(s=>point(...s))]){
    const t=tileAt(out,x,y);
    set(x,y,place==='home'?'.':place==='beach'?encode('sand',0):encode(t.kind==='path'?'path':'grass'),true);
  }
  return out.join('');
}
const original=makeMap();
export const newIsland=()=>original;
export const protectedAt=({x,y})=>locked.has(index(x,y));
export function validIsland(map){
  if(typeof map!=='string'||map.length!==SIZE*SIZE)return false;
  for(let i=0;i<map.length;i++){
    if(locked.has(i)?map[i]!==original[i]:!codes.has(map[i])||'#.:'.includes(map[i]))return false;
  }
  return true;
}
export function paintIsland(map,tool,points){
  if(!validIsland(map)||!ISLE_TOOLS.includes(tool)||!Array.isArray(points)||!points.length||points.length>64)throw Error('BLOCKED');
  const next=map.split('');
  for(const p of points){
    if(!inside(p)||Object.keys(p).length!==2)throw Error('BLOCKED');
    if(protectedAt(p))continue;
    const i=index(p.x,p.y),{kind,h}=codes.get(map[i]);
    if(tool==='water')next[i]='~';
    else if(tool==='bridge'){if(kind==='water')next[i]='=';}
    else if(tool==='erase')next[i]=kind==='bridge'?'~':kind==='water'?map[i]:encode('grass',h);
    else if(tool==='raise'||tool==='lower'){
      if(kind==='bridge')continue;
      const level=h+(tool==='raise'?1:-1);
      if(level<=4)next[i]=level<0?'~':encode(kind==='water'?'grass':kind,level);
    }else if(tool==='grass'||(kind!=='water'&&kind!=='bridge'))next[i]=encode(tool,kind==='water'?1:h);
  }
  return next.join('');
}
export function canStep(map,a,b){
  const dx=b.x-a.x,dy=b.y-a.y;
  if(Math.max(Math.abs(dx),Math.abs(dy))!==1||!canStand(map,a)||!canStand(map,b))return false;
  const level=p=>tileAt(map,p.x,p.y).h;
  if(Math.abs(level(a)-level(b))>1)return false;
  if(dx&&dy)for(const p of [point(a.x,b.y),point(b.x,a.y)]){
    if(!canStand(map,p)||Math.abs(level(a)-level(p))>1||Math.abs(level(b)-level(p))>1)return false;
  }
  return true;
}
export function isleReach(map,a,b){
  if(!canStand(map,a)||!canStand(map,b)||regionAt(a)!==regionAt(b)||Math.hypot(a.x-b.x,a.y-b.y)>2.3)return false;
  const steps=Math.max(Math.abs(b.x-a.x),Math.abs(b.y-a.y));
  if(steps<2)return !steps||canStep(map,a,b);
  const mid=point(Math.round((a.x+b.x)/2),Math.round((a.y+b.y)/2));
  return canStep(map,a,mid)&&canStep(map,mid,b);
}
export function isleRoute(map,from,to){
  if(!canStand(map,from)||!canStand(map,to))return null;
  const cost=new Float64Array(SIZE*SIZE).fill(Infinity),parent=new Int16Array(SIZE*SIZE).fill(-1);
  const start=index(from.x,from.y),end=index(to.x,to.y);
  const open=[{...from,i:start,rank:0,cost:0}];cost[start]=0;
  while(open.length){
    let best=0;
    for(let k=1;k<open.length;k++)if(open[k].rank<open[best].rank)best=k;
    const a=open[best];open[best]=open.at(-1);open.pop();
    if(a.cost!==cost[a.i])continue;
    if(a.i===end){
      const path=[];
      for(let n=end;n!==-1;n=parent[n])path.push(point(n%SIZE,Math.floor(n/SIZE)));
      return path.reverse();
    }
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      const x=a.x+dx,y=a.y+dy,i=index(x,y),g=a.cost+(dx&&dy?Math.SQRT2:1);
      if(g>=cost[i]||!canStep(map,a,point(x,y)))continue;
      parent[i]=a.i;cost[i]=g;
      open.push({x,y,i,rank:g+Math.hypot(to.x-x,to.y-y),cost:g});
    }
  }
  return null;
}
