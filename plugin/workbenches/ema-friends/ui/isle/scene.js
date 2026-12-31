import * as T from 'three';
import {townActor,actorMaterial} from './actors.js';
import {plateSize,printPass} from './print.js';
import {grove} from './grove.js';
import {doll,dollMaterial,cast} from './dolls.js';
import {travellers} from './travellers.js';
import {SIZE,newIsland,regionAt,protectedAt,canStand} from '../../../../../src/isle-map.mjs';
import {groundMesh,colours,surface,level} from './terrain.js';
import {architecture} from './buildings.js';
import {landscape} from './flora.js';
import {Paint,random,TAU} from './forms.js';
const clamp=T.MathUtils.clamp;
const vector=(...args)=>new T.Vector3(...args);
const bases={sage:0,star:1,tide:2};
const range=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const skyModes={day:[0xfff3cf,2.07,0xfffcff,0xffdcc7,1.91],amber:[0xffbe7b,2.58,0xf7deec,0xe99983,1.54],moon:[0xb1dbff,1.09,0x7e9ce8,0x987293,1.28]};
function onPath(motion,t){
  const path=motion.path;
  let d=0;for(let i=1;i<path.length;i++)d+=range(path[i],path[i-1]);
  let left=d*clamp(t,0,1);
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],l=range(a,b);
    if(left<=l||i===path.length-1)return {x:a.x+(b.x-a.x)*left/l,y:a.y+(b.y-a.y)*left/l,dx:b.x-a.x,dy:b.y-a.y};
    left-=l;
  }
}
function movingLeaves(sources){
  const r=random(32312),g=new T.BufferGeometry(),n=sources.length*13,pts=new Float32Array(n*3),colors=new Float32Array(n*3);
  const params=Array.from({length:n},(_,i)=>{
    const c=new T.Color(i%3===0?'#fff8e6':'#ffb4c3');c.toArray(colors,i*3);
    return [sources[Math.floor(i/13)],r(),r()*TAU,r()];
  });
  g.setAttribute('position',new T.BufferAttribute(pts,3));g.setAttribute('color',new T.BufferAttribute(colors,3));
  const mat=new T.PointsMaterial({size:3.1,sizeAttenuation:false,vertexColors:true,transparent:true,opacity:.9,depthWrite:false});
  const falling=new T.Points(g,mat);falling.frustumCulled=false;
  return {falling,update(time,zoom){
    mat.size=clamp(zoom*.049,1.2,5.6);
    for(let i=0;i<n;i++){
      const [[x,y,z],delay,angle,speed]=params[i],t=(delay+time*(.106+speed*.062))%1;
      pts[3*i]=x+Math.cos(angle)+t*2+Math.sin(time*1.7+angle)*.35;
      pts[3*i+1]=y-t*3.22+Math.cos(angle+time*2.15)*.105;
      pts[3*i+2]=z+Math.sin(angle)*1.26+Math.cos(time*1.57+angle)*.42;
    }
    g.attributes.position.needsUpdate=true;
  },dispose(){g.dispose();mat.dispose();}};
}
export async function createScene(canvas,signal){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,172),picker=new T.Raycaster();
  const inks=colours(),print=printPass(renderer);let counts={};scene.background=new T.Color('#52accf');
  const sun=new T.DirectionalLight(),sky=new T.HemisphereLight();scene.add(sun,sky,sun.target);
  sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.normalBias=.022;sun.shadow.bias=-.00024;sun.shadow.radius=2;
  Object.assign(sun.shadow.camera,{left:-22,right:22,bottom:-22,top:22,near:.1,far:96});
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
  let chart,build,objects=[],people={},leaves,actorAt,started=0,elapsed=0,clock,look='auto',view,angle=-.235,pitch=.552,
    zoom=10.7,center=vector(15,1,21),target=center.clone(),follow=true,houseOpen=false,width=0,height=0;
  const atlas=travellers(),porcelain=actorMaterial(),enamel=dollMaterial();
  const figures={};let chibi=true;
  for(const look of Object.keys(cast)){
    const figure=figures[look]=doll(look,enamel);scene.add(figure.rig);figure.rig.visible=false;
    figure.rig.scale.setScalar(look==='hero'?.917:.884);
  }
  function showCast(){
    for(const [key,f] of Object.entries(figures)){
      const visible=!!view?.present&&(key==='hero'||view.isle.people.some(p=>p.look===key));
      f.rig.visible=chibi&&visible;people[key]?.show(!chibi&&visible);
    }
  }
  const spring=()=>print.style==='spring';
  let groveLayer,editing=false,density=38,turn=0,rotateDelta=0;
  const baseAngle=-Math.atan(.25),basePitch=Math.asin(.55);
  function setStyle(mode){
    const was=spring();print.setStyle(mode);if(was===spring())return;
    width=0;rotateDelta=0;
    if(spring()&&!editing){turn=0;angle=baseAngle;pitch=basePitch;}
    if(chart)drawMap(chart);
  }
  function rotate(rad,elevation=0,step=false){
    if(!spring()||editing){angle=(angle+rad)%TAU;pitch=clamp(pitch+elevation,.39,1.319);return;}
    rotateDelta+=step?Math.sign(rad)*.73:rad;
    if(Math.abs(rotateDelta)<.72)return;
    turn=(turn+Math.sign(rotateDelta)+4)%4;rotateDelta=0;
    angle=baseAngle+turn*Math.PI/2;pitch=basePitch;
  }
  function edit(value){
    if(editing===value)return;
    editing=value;rotateDelta=0;
    if(!value&&spring()){
      turn=(Math.round((angle-baseAngle)*2/Math.PI)+4)%4;
      angle=baseAngle+turn*Math.PI/2;pitch=basePitch;
    }
  }
  for(const look of ['hero',...Object.keys(bases)]){
    const a=people[look]=townActor(look,porcelain,atlas.figure(look));scene.add(a.rig);a.show(false);
  }
  const marker=new T.Mesh(new T.RingGeometry(.267,.337,32),new T.MeshBasicMaterial({color:0xfff9cc,side:T.DoubleSide,transparent:true,opacity:.96,depthWrite:false}));
  marker.rotation.x=-Math.PI/2;marker.visible=false;scene.add(marker);
  const brush=new T.InstancedMesh(new T.BoxGeometry(.967,.085,.967),new T.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.64,depthWrite:false}),64);
  brush.frustumCulled=false;brush.count=0;scene.add(brush);
  let groundItems=[],garden;
  function light(){
    const mode=look!=='auto'?look:view?.sky?.night?'moon':Number(view?.sky?.time?.slice(0,2))>=17?'amber':'day';
    if(mode===clock)return;
    clock=mode;
    const [sunshine,energy,high,low,ambient]=skyModes[mode];
    sun.color.setHex(sunshine);sun.intensity=energy;sky.color.setHex(high);sky.groundColor.setHex(low);sky.intensity=ambient;
    sun.target.position.set(19,0,19);sun.position.set(mode==='amber'?49:-7,mode==='day'?38:22,36);
    renderer.shadowMap.needsUpdate=true;
  }
  function clearMap(){
    if(groveLayer){scene.remove(...groveLayer.objects);groveLayer.dispose();groveLayer=null;}
    for(const o of objects){scene.remove(o);o.geometry.dispose();}
    if(leaves){scene.remove(leaves.falling);leaves.dispose();}
    objects=[];
  }
  function drawMap(map){
    clearMap();chart=map;inks.spring.value=spring();inks.setMap(map);
    const land=groundMesh(map,inks),forest=spring()?grove(map,inks):landscape(map,inks.opaque);
    if(spring()){groveLayer=forest;scene.add(...forest.objects);}
    build=architecture(map,inks.opaque,spring());
    objects=[...land,...(groveLayer?[]:[forest.low,...forest.wood]),build.outside,build.shell,build.inside];
    leaves=movingLeaves(forest.petalSources);scene.add(...objects,leaves.falling);
    build.shell.visible=!houseOpen;build.inside.visible=houseOpen;renderer.shadowMap.needsUpdate=true;
  }
  function trinkets(){
    const key=JSON.stringify([view.visibleFloor,view.life?.garden?.stage,view.life?.hanging,view.life?.rack,view.life?.vase]);
    if(garden===key)return;garden=key;
    for(const m of groundItems){scene.remove(m);m.geometry.dispose();}groundItems=[];
    const p=new Paint();
    for(const {x,y:z,name} of view.visibleFloor??[]){
      const y=surface(chart,x,z)+.156;
      if(name.includes('风铃')){
        p.lump(x-.28,y+.11,z+.18,.15,.145,.15,'#ffc277');p.box(x-.28,y,z+.18,.116,.18,.057,'#6fd2d3');
      }else if(name.includes('花')){
        for(let i=0;i<5;i++)p.lump(x-.28+Math.sin(i*TAU/5)*.113,y,z+.18+Math.cos(i*TAU/5)*.113,.091,.099,.096,'#ffefdc');
        p.lump(x-.28,y+.04,z+.18,.088,.094,.096,'#ffac44');
      }else for(let i=-3;i<=3;i++)p.lump(x-.31+i*.043,y,z+.225-Math.abs(i)*.023,.055,.089,.134,i%2?'#f3ab94':name==='粉贝壳'?'#ff8f9f':'#fffaf3',i*.228,0);
    }
    if(view.life?.hanging){p.rod([11.6,2.69,14.5],[11.6,2.21,14.5],.018,'#644043');p.lump(11.6,2.2,14.5,.2,.19,.2,'#fcb846');}
    if(view.life?.vase!==undefined){p.post(10.1,1.65,15,.145,.34,'#568b9f',.65);if(view.life.vase)p.lump(10.1,1.98,15,.24,.21,.22,'#ffaaba');}
    for(let j=0;j<(view.life?.rack??0);j++){
      const x=25.69+j*.62;
      p.post(x,2.286,20.51,.021,.42,'#744439');p.lump(x,2.04,20.51,.158,.171,.158,'#e9bf8a');
      p.box(x,1.747,20.51,.104,.329,.04,'#67bfd0');
    }
    const stage=['empty','seeded','sprout','bud','bloom'].indexOf(view.life?.garden?.stage);
    if(stage>0)for(const x of [23.5,28.5])for(let i=-1;i<=1;i++){
      p.post(x,1.02+stage*.082,11+i*.78,.038,.24+stage*.205,'#6d983a');
      if(stage>1)p.lump(x,1.18+stage*.201,11+i*.78,.19,.19,.21,stage===4?'#fff3c6':'#ff9c91');
    }
    if(p.ids.length){const mesh=p.mesh(inks.opaque,false);scene.add(mesh);groundItems.push(mesh);}
  }
  function clearView(){
    view=chart=actorAt=garden=null;
    clearMap();leaves=null;build=null;
    showCast();
    for(const m of groundItems){scene.remove(m);m.geometry.dispose();}
    groundItems=[];marker.visible=false;brush.count=0;
    renderer.clear();
  }
  function title(){
    editing=false;turn=rotateDelta=0;houseOpen=false;look='auto';view={isle:{people:[]},walk:{x:15,y:22}};
    if(chart!==newIsland())drawMap(newIsland());
    showCast();
    follow=false;angle=-.41;pitch=.636;zoom=canvas.clientWidth<690?13:15.8;
    center.set(canvas.clientWidth<690?13.8:10.85,1.05,20.6);target.copy(center);light();
  }
  function accept(v){
    view=v;if(chart!==v.isle.map){drawMap(v.isle.map);garden=null;}
    const motion=v.walk.motion;
    started=performance.now()-(motion?motion.durationMs-motion.remainingMs:0);
    showCast();
    light();trinkets();
  }
  function framing(){
    const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
    if(width!==w||height!==h){width=w;height=h;renderer.setPixelRatio(spring()?1:Math.min(1.5,devicePixelRatio,Math.sqrt(2300000/(w*h))));renderer.setSize(w,h,false);}
    const [sw,sh]=plateSize(w,h,print.style);
    const ideal=zoom*Math.max(1,.82*h/w);
    density=spring()?Math.max(2,Math.round(sh/ideal)):sh/ideal;
    const ys=sh/density,xs=spring()?sw/density:ys*w/h;
    Object.assign(camera,{left:-xs/2,right:xs/2,top:ys/2,bottom:-ys/2});camera.updateProjectionMatrix();
    camera.position.set(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(80).add(center);
    camera.lookAt(center);camera.updateMatrixWorld();
    if(spring()){
      const origin=vector(0,0,0).applyMatrix4(camera.matrixWorldInverse);
      camera.translateX(origin.x-Math.round(origin.x*density)/density);
      camera.translateY(origin.y-Math.round(origin.y*density)/density);
      camera.updateMatrixWorld();
    }
  }
  function frame(dt){
    if(!view||signal.aborted)return;
    elapsed+=dt;inks.time.value=elapsed;
    const m=view.walk.motion,walk=m?onPath(m,(performance.now()-started)/m.durationMs):view.walk;
    actorAt=walk;
    const ground=surface(chart,walk.x,walk.y),room=regionAt({x:Math.round(walk.x),y:Math.round(walk.y)})==='home';
    if(houseOpen!==room){
      houseOpen=room;build.shell.visible=!room;build.inside.visible=room;renderer.shadowMap.needsUpdate=true;
    }
    if(follow){
      const offset=room?.18:spring()?1.6:1.13;
      target.set(walk.x-(spring()?Math.sin(turn*Math.PI/2)*offset:0),ground+(spring()&&!room?1.18:.73),walk.y-offset*(spring()?Math.cos(turn*Math.PI/2):1));
    }
    center.lerp(target,1-Math.exp(-dt*8.4));framing();
    const heading=m?Math.atan2(walk.dx,walk.dy):null;
    const u=Math.floor(walk.x),v=Math.floor(walk.y),a=walk.x-u,b=walk.y-v;
    const h=m?((1-a)*surface(chart,u,v)+a*surface(chart,u+1,v))*(1-b)+
      ((1-a)*surface(chart,u,v+1)+a*surface(chart,u+1,v+1))*b:ground;
    // Keep both silhouettes visible during a pass or a simultaneous arrival.
    const close=view.isle.people.find(f=>range(f,walk)<.71);
    const sidestep=close ? .51*(1-range(close,walk)/.71):0;
    const plate=spring()&&!editing&&zoom<24?{angle,clock,density}:null;
    groveLayer?.update({camera,time:elapsed,clock,player:view.present?walk:null,people:view.isle.people,pixelsPerUnit:density});
    const actors=chibi?figures:people;
    actors.hero.update(walk.x+sidestep*Math.cos(angle),Math.max(h,ground)+(room?.08:0),walk.y-sidestep*Math.sin(angle),heading,elapsed,dt,m?(m.run?2:1):0,false,plate);
    for(const r of view.isle.people){
      const n=bases[r.look];if(n===undefined)continue;
      const face=range(r,walk)<2.6?Math.atan2(walk.x-r.x,walk.y-r.y)*.22:null;
      actors[r.look].update(r.x,surface(chart,r.x,r.y),r.y,face,elapsed+n*2.16,dt,0,r.activity==='休息'||r.activity==='睡眠',plate);
    }
    marker.visible=!!m;
    if(m){const to=m.path.at(-1);marker.position.set(to.x,surface(chart,to.x,to.y)+.076,to.y);marker.scale.setScalar(1+Math.sin(elapsed*6)*.11);}
    inks.cutaway(walk,ground,view.isle.people,camera,chart,surface,!!view.present);
    leaves.update(elapsed,Math.min(630,height)/camera.top*.5);counts=print.draw(scene,camera,width,height);
  }
  function screen(x,y,offset=0){
    const p=vector(x,surface(chart,x,y)+offset,y).project(camera);
    return {x:(p.x+1)*width/2,y:(1-p.y)*height/2};
  }
  function pick(px,py){
    picker.setFromCamera({x:px/width*2-1,y:1-py/height*2},camera);
    const {origin,direction}=picker.ray;
    for(const h of [level(4),level(3),level(2),level(1)+.262,level(1)+.151,level(1)+.08,level(1),.37,level(0),0]){
      const slope=(h-origin.y)/direction.y,x=Math.round(origin.x+slope*direction.x),y=Math.round(origin.z+slope*direction.z);
      if(x>=0&&y>=0&&x<SIZE&&y<SIZE&&Math.abs(surface(chart,x,y)-h)<.001)return {x,y};
    }
    return null;
  }
  function adjust(dx,dy){
    const units=camera.top*2/height,a=-dx*units,b=-dy*units/Math.sin(pitch);
    follow=false;target.x=clamp(target.x+a*Math.cos(angle)+b*Math.sin(angle),1,38);
    target.z=clamp(target.z-a*Math.sin(angle)+b*Math.cos(angle),1,38);
  }
  function preview(points,edit=true){
    brush.count=points.length;
    for(const [i,p] of points.entries()){
      const y=surface(chart,p.x,p.y);
      brush.setMatrixAt(i,new T.Matrix4().makeTranslation(p.x,y+.058,p.y));
      brush.setColorAt(i,new T.Color((edit?protectedAt(p):!canStand(chart,p))?'#fd7158':'#b4ffce'));
    }
    brush.instanceMatrix.needsUpdate=true;if(brush.instanceColor)brush.instanceColor.needsUpdate=true;
  }
  function dispose(){
    clearMap();print.dispose();inks.dispose();porcelain.dispose();atlas.dispose();sun.shadow.dispose();
    for(const a of Object.values(people))a.dispose();
    for(const f of Object.values(figures))f.dispose();enamel.dispose();
    for(const o of groundItems)o.geometry.dispose();
    for(const m of [marker,brush]){m.geometry.dispose();m.material.dispose();}brush.dispose();renderer.dispose();
  }
  return {title,clearView,accept,screen,pick,preview,adjust,frame,dispose,
    focus(x,y){follow=false;target.set(x,surface(chart,x,y),y);},
    track(){follow=true;},
    scale(ratio){zoom=clamp(zoom*ratio,6.4,50);},
    rotate,edit,endTurn(){rotateDelta=0;},
    reset(){follow=true;turn=rotateDelta=0;zoom=spring()?10.25:10.7;angle=spring()?baseAngle:-.235;pitch=spring()?basePitch:.552;},
    overview(){follow=false;target.set(19.5,.8,19.5);zoom=clamp(36/Math.min(1.15,Math.max(.82,width/height)),30,46);angle=0;pitch=1.04;},
    setStyle,figures(on){chibi=on;showCast();},tint(mode){look=mode;light();},
    get info(){return {angle,pitch,zoom,center:[center.x,center.z],follow,clock,houseOpen,outfits:chibi?Object.fromEntries(Object.entries(figures).filter(([,f])=>f.rig.visible).map(([k,f])=>[k,f.source??k])):null,...counts,style:print.style,density,editing,chibi,pose:view?.present&&!chibi?people.hero.pose:null};},
    get actor(){return actorAt;}};
}
