import * as T from 'three';
import {cast,doll,dollMaterial} from './dolls.js';
import {el,button,round} from './widgets.js';

// A separate studio with no game session. The same meshes and joint animation are used in town.
export function gallery(root,signal,back){
  const sheet=el('section','ti-gallery'),canvas=el('canvas'),top=el('header'),bar=el('nav'),labels=el('div','ti-captions');
  const exit=round('close','返回标题',back);
  const name=el('h2','','春日衣装'),caption=el('p','','造型预览　·　拖动旋转');
  const group=el('div');group.append(name,caption);top.append(group,exit);
  canvas.tabIndex=0;canvas.setAttribute('aria-label','五款角色造型，可拖动查看背面');
  sheet.append(canvas,top,labels,bar);root.append(sheet);
  const studio=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,60),material=dollMaterial();
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  const sun=new T.DirectionalLight(0xfff4df,2.13);sun.position.set(-5,8,6);studio.add(sun,new T.HemisphereLight(0xfffdff,0xf9cbca,1.94));
  const figures=Object.keys(cast).map(key=>{
    const f=doll(key,material);studio.add(f.rig);
    const tag=button(cast[key],()=>select(key));labels.append(tag);return {...f,key,tag};
  });
  let yaw=0,pace=0,selected=null,drag,previous=0,raf,w,h,elapsed=0;
  function select(key){selected=key;yaw=0;w=0;name.textContent=cast[key]??'春日衣装';}
  bar.append(button('全部',()=>select(null)),button('左转',()=>yaw-=Math.PI/4),button('正面',()=>yaw=0),button('右转',()=>yaw+=Math.PI/4),
    button('走动',e=>{pace=(pace+1)%3;e.currentTarget.ariaLabel=e.currentTarget.title=e.currentTarget.textContent=['走动','跑步','站好'][pace];},'ti-primary'));
  canvas.addEventListener('pointerdown',e=>{drag=e.clientX;canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove',e=>{if(drag!=null){yaw+=(e.clientX-drag)*.013;drag=e.clientX;}});
  canvas.addEventListener('lostpointercapture',()=>drag=null);
  function resize(){
    w=canvas.clientWidth;h=canvas.clientHeight;if(!w||!h)return;
    renderer.setPixelRatio(Math.min(2,devicePixelRatio));renderer.setSize(w,h,false);
    const cols=selected?1:w/h>1.19?5:w/h<.71?2:3,rows=selected?1:Math.ceil(5/cols);
    const width=Math.max(2.04*cols+.37,(selected?3.38:rows*3.1+1.6)*w/h),height=width*h/w;
    Object.assign(camera,{left:-width/2,right:width/2,top:height/2,bottom:-height/2});camera.updateProjectionMatrix();
    camera.position.set(0,3.01,18);camera.lookAt(0,1.031,0);camera.updateMatrixWorld();
    for(const [i,f] of figures.entries()){
      f.rig.visible=!selected||selected===f.key;f.tag.hidden=!f.rig.visible;
      const j=selected?0:i,row=Math.floor(j/cols),n=selected?1:Math.min(cols,5-row*cols);
      f.x=(j%cols-(n-1)/2)*2.04;f.y=((rows-1)/2-row)*3.06+.179;
      const p=new T.Vector3(f.x,f.y-.184,0).project(camera);
      f.tag.style.left=(p.x+1)*50+'%';f.tag.style.top=(1-p.y)*50+'%';
    }
  }
  function frame(t){
    if(signal.aborted)return;raf=requestAnimationFrame(frame);
    const dt=Math.min((t-previous)/1000,.075);previous=t;elapsed+=dt;
    if(canvas.clientWidth!==w||canvas.clientHeight!==h)resize();
    for(const [i,f] of figures.entries())if(f.rig.visible)f.update(f.x,f.y,0,yaw,elapsed+i*.73,dt,pace,false,.057);
    renderer.render(studio,camera);
  }
  function dispose(){cancelAnimationFrame(raf);for(const f of figures)f.dispose();material.dispose();renderer.dispose();renderer.forceContextLoss();sheet.remove();}
  canvas.focus();raf=requestAnimationFrame(frame);
  return {dispose,get state(){return {selected,pace,yaw,outfits:Object.fromEntries(figures.map(f=>[f.key,f.source??f.key]))};}};
}
