import {canStep} from '../../../../../src/isle-map.mjs';
function between(a,b,visit){
  const n=Math.max(Math.abs(b.x-a.x),Math.abs(b.y-a.y));
  for(let i=1;i<=n;i++)visit({x:Math.round(a.x+(b.x-a.x)*i/n),y:Math.round(a.y+(b.y-a.y)*i/n)});
}
export function controls(canvas,scene,signal,game){
  const touches=new Map(),keys=new Set(),stroke=new Map();
  let drag,pinch,hold=0;
  const bind=(target,event,cb,opt)=>target.addEventListener(event,cb,{signal,...opt});
  const lookup=e=>{const b=canvas.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top};};
  function add(p){if(stroke.size<64)stroke.set(p.x+40*p.y,p);}
  function draw(pos){
    const next=scene.pick(pos.x,pos.y);if(!next)return;
    if(drag.last)between(drag.last,next,add);else add(next);
    drag.last=next;scene.preview([...stroke.values()]);
  }
  function pair(){
    const [a,b]=touches.values();
    return {length:Math.hypot(a.x-b.x,a.y-b.y),angle:Math.atan2(b.y-a.y,b.x-a.x),x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  }
  function reset(){drag=pinch=null;stroke.clear();touches.clear();keys.clear();scene.preview([]);}
  bind(canvas,'contextmenu',e=>e.preventDefault());
  bind(canvas,'pointerdown',e=>{
    if(!game.ready())return;
    canvas.setPointerCapture(e.pointerId);canvas.focus({preventScroll:true});
    const pos=lookup(e);touches.set(e.pointerId,pos);
    if(touches.size===2){pinch=pair();drag=null;stroke.clear();scene.preview([]);return;}
    const pen=game.tool();
    drag={origin:pos,pos,far:false,mode:e.button===2||e.altKey?'orbit':pen&&pen!=='pan'&&!e.shiftKey&&e.button===0?'paint':'pan'};
    if(drag.mode==='paint')draw(pos);
  });
  bind(canvas,'pointermove',e=>{
    if(!game.ready())return;
    const pos=lookup(e);
    if(!touches.has(e.pointerId)){
      if(game.tool()&&game.tool()!=='pan'){
        const p=scene.pick(pos.x,pos.y);scene.preview(p?[p]:[]);
      }
      return;
    }
    touches.set(e.pointerId,pos);
    if(pinch&&touches.size===2){
      const next=pair();
      if(next.length>8&&pinch.length>8){scene.scale(pinch.length/next.length);scene.rotate(pinch.angle-next.angle);scene.adjust(next.x-pinch.x,next.y-pinch.y);}
      pinch=next;return;
    }
    if(!drag)return;
    const dx=pos.x-drag.pos.x,dy=pos.y-drag.pos.y;
    drag.pos=pos;if(Math.hypot(pos.x-drag.origin.x,pos.y-drag.origin.y)>5)drag.far=true;
    if(drag.mode==='paint')draw(pos);
    else if(drag.far){if(drag.mode==='orbit')scene.rotate(-dx*.008,dy*.004);else scene.adjust(dx,dy);}
  });
  bind(canvas,'pointerup',e=>{
    scene.endTurn();touches.delete(e.pointerId);if(touches.size<2)pinch=null;
    const d=drag;drag=null;if(!d||!game.ready())return;
    if(d.mode==='paint'){
      const points=[...stroke.values()];stroke.clear();scene.preview([]);
      if(points.length)game.paint(points);
    }else if(!d.far&&!game.tool()&&e.button===0)game.click(lookup(e),e.shiftKey);
  });
  bind(canvas,'pointercancel',reset);bind(canvas,'pointerleave',()=>{if(!drag)scene.preview([]);});
  bind(canvas,'wheel',e=>{e.preventDefault();if(game.ready())scene.scale(Math.exp(Math.max(-.42,Math.min(.42,e.deltaY*.0015))));},{passive:false});
  const vectors={w:[0,-1],a:[-1,0],s:[0,1],d:[1,0],arrowup:[0,-1],arrowleft:[-1,0],arrowdown:[0,1],arrowright:[1,0]};
  function move(){
    if(!game.ready()||!keys.size||game.moving()||game.tool()||performance.now()<hold)return;
    let h=0,v=0;for(const k of keys)if(Object.hasOwn(vectors,k)){h+=vectors[k][0];v+=vectors[k][1];}
    if(!h&&!v)return;
    const {angle}=scene.info,a=Math.round((Math.atan2(v,h)-angle)*4/Math.PI)*Math.PI/4;
    const f=game.position(),p={x:f.x+Math.round(Math.cos(a)),y:f.y+Math.round(Math.sin(a))};
    if(!canStep(game.map(),f,p)){hold=performance.now()+95;return;}
    game.walk(p,keys.has('shift'));
  }
  bind(window,'keydown',e=>{
    if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.closest?.('input,textarea,[contenteditable]'))return;
    const key=e.key.toLowerCase();
    if(!game.ready())return;
    if(Object.hasOwn(vectors,key)||key==='shift'){
      e.preventDefault();keys.add(key);if(!e.repeat)move();return;
    }
    if(e.repeat)return;
    if(key==='q'||key==='r')scene.rotate((key==='q'?-1:1)*Math.PI/6,0,true);
    else if(key==='-'||key==='=')scene.scale(key==='-'?1.22:.82);
    else if(key===' '&&e.target.tagName==='BUTTON')return;
    else if(!game.shortcut(key))return;
    e.preventDefault();
  });
  bind(window,'keyup',e=>keys.delete(e.key.toLowerCase()));bind(window,'blur',reset);
  return {move,reset};
}
