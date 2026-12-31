// Spring ink plates. All anchors come from the currently authorised island.
import * as T from 'three';
import {SIZE,tileAt} from '../../../../../src/isle-map.mjs';
import {level,surface} from './terrain.js';
import {Paint,random,TAU} from './forms.js';
import {groveAtlas} from './grove-atlas.js';

const sky={day:0xffffff,amber:0xffc28d,moon:0x8d9fce};
// A single batch of textured quads. Each plate faces the view, with the
// projected depth of a vertical object, so its roots stay behind the walker.
const vertex=`
  attribute vec2 extent;
  varying vec2 atlasUV;
  varying vec3 viewPoint;
  uniform float density;
  void main(){
    vec3 origin=(modelViewMatrix*vec4(position,1.)).xyz;
    vec2 span=extent;
    origin.xy=floor(origin.xy*density+.5)/density;
    viewPoint=origin+vec3(span,span.y*clamp(viewMatrix[1][2],.3,.72)+.045);
    gl_Position=projectionMatrix*vec4(viewPoint,1.);
    atlasUV=uv;
  }`;
const fragment=`
  uniform sampler2D sheet;
  uniform vec3 daylight;
  uniform vec3 nearPeople[4];
  varying vec2 atlasUV;
  varying vec3 viewPoint;
  void main(){
    vec4 c=texture2D(sheet,atlasUV);
    if(c.a<.5) discard;
    for(int i=0;i<4;i++){
      vec3 p=nearPeople[i];
      if(p.z<0. && viewPoint.z>p.z-.08){
        vec2 dv=(viewPoint.xy-p.xy)*vec2(1.55,.931);
        float d=dot(dv,dv);
        if(d<1. || (d<1.28 && mod(gl_FragCoord.x+gl_FragCoord.y,2.)<1.))discard;
      }
    }
    gl_FragColor=vec4(c.rgb*daylight,1.);
    #include <colorspace_fragment>
  }`;

// Decoded bytes are immutable art. Each live map owns its GPU resources.
let atlas;
export function grove(map,inks){
  const {width,height,data}=atlas??=groveAtlas();
  const sheet=new T.DataTexture(data,width,height,T.RGBAFormat);
  sheet.magFilter=sheet.minFilter=T.NearestFilter;sheet.colorSpace=T.SRGBColorSpace;sheet.needsUpdate=true;
  const petalSources=[],xyz=[],extent=[],uv=[],indices=[];
  const inkShadow=new Paint(),litter=new Paint();
  function plate(x,y,z,u,v,w,h,feet,scale){
    const start=xyz.length/3;
    for(const [s,t] of [[0,0],[0,1],[1,1],[1,0]]){
      xyz.push(x,y,z);extent.push((s-.5)*w*scale,(feet-t*h)*scale);
      uv.push((u+w*s)/width,(v+h*t)/height);
    }
    indices.push(start,start+1,start+2,start,start+2,start+3);
  }
  for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){
    const {kind,h}=tileAt(map,x,z),y=level(h),r=random((x+z*SIZE)*13871+70);
    const which=n=>Math.floor(n*r());
    if(kind==='tree'||kind==='sakura'){
      const pink=kind==='sakura';
      const small=(x===29&&z===31)||((x===24||x===28)&&z===15)||(x===33&&z===26)||(x===8&&z===20);
      const size=small?1.69:(pink?3.35:3.08)+r()*.46;
      plate(x,y,z,which(4)*160,pink?0:152,160,152,138,size/130);
      // Shadow volumes are tied to the trunk, independent of camera rotation.
      inkShadow.post(x,y+size*.24,z,.17,size*.48,'#ffffff',.77,6);
      for(let i=0;i<3;i++){
        const a=TAU*i/3,b=size*.175;
        inkShadow.lump(x+Math.sin(a)*b,y+size*(.58+.05*i),z+Math.cos(a)*b,size*.28,size*.23,size*.29,'#ffffff',a,1);
      }
      if(pink)petalSources.push([x,y+size*.89,z]);
      for(let i=0;i<(pink?49:8);i++){
        const a=r()*TAU,d=r()*1.98,px=x+Math.cos(a)*d,pz=z+Math.sin(a)*d;
        const land=tileAt(map,Math.round(px),Math.round(pz));
        if(!['grass','path','flower','sakura','tree','sand'].includes(land.kind))continue;
        const dy=level(land.h)+.011,w=.029+r()*.045;
        const c=pink?(r()<.41?'#fff2d7':'#ff98ad'):'#d8ea72';
        litter.quad([px-w,dy,pz],[px,dy,pz-w],[px+w,dy,pz],[px+w*.35,dy,pz+w*.76],c);
      }
      for(const s of [-1,1])if(r()<.7)plate(x+s*.42,y,z+.05,which(4)*48,304,48,40,34,.012+r()*.007);
    }else if(kind==='stone'){
      plate(x,y,z,192+which(4)*48,304,48,40,31,.022+r()*.007);
      inkShadow.lump(x,y+.14,z,.41,.34,.36,'#ffffff',r()*TAU,1);
    }else if(kind==='flower'){
      plate(x,y,z,384+which(5)*32,304,32,24,20,.027);
      plate(x+(r()-.5)*.58,y,z+.29,384,304,32,24,20,.017);
    }else if(kind==='grass'){
      const tufts=1+which(4);
      for(let i=0;i<tufts;i++){
        const n=i===0&&r()<.28?5+which(2):8+which(8);
        plate(x+r()*.76-.38,y,z+r()*.76-.38,384+(n%8)*32,n<8?304:328,32,24,20,.013+r()*.014);
      }
    }
  }
  const nearPeople=Array.from({length:4},()=>new T.Vector3(0,0,1)),daylight=new T.Color();
  const uniforms={sheet:{value:sheet},nearPeople:{value:nearPeople},daylight:{value:daylight},density:{value:38}};
  const paint=new T.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:fragment});
  const geo=new T.BufferGeometry();geo.setIndex(indices);
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setAttribute('extent',new T.Float32BufferAttribute(extent,2));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  const plants=new T.Mesh(geo,paint);plants.frustumCulled=false;
  const shade=new T.MeshBasicMaterial({colorWrite:false,depthWrite:false});
  const objects=[plants];
  if(inkShadow.ids.length)objects.push(inkShadow.mesh(shade));
  if(litter.ids.length)objects.push(litter.mesh(inks.opaque,false));
  function update({camera,clock,player,people,pixelsPerUnit}){
    daylight.setHex(sky[clock]??sky.day);
    uniforms.density.value=pixelsPerUnit||38;
    for(let i=0;i<4;i++){
      const p=i?people?.[i-1]:player;
      if(!player||!p||Math.hypot(p.x-player.x,p.y-player.y)>5.25){nearPeople[i].z=1;continue;}
      nearPeople[i].set(p.x,surface(map,p.x,p.y)+.94,p.y).applyMatrix4(camera.matrixWorldInverse);
    }
  }
  return {objects,petalSources,update,dispose(){
    for(const obj of objects)obj.geometry.dispose();
    sheet.dispose();paint.dispose();shade.dispose();
  }};
}
