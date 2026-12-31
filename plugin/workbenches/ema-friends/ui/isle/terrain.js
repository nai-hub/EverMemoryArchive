import * as T from 'three';
import {meadow,channel} from './spring.js';
import { SIZE,tileAt } from '../../../../../src/isle-map.mjs';
import { Paint,random,TAU } from './forms.js';
export const level=h=>.2+h*.44;
export const bridgeArch=(x,z)=>z===22?Math.max(0,.182-.111*Math.abs(x-20)):0;
export function surface(map,x,z){
  const t=tileAt(map,Math.round(x),Math.round(z));
  return t.kind==='water'?0:t.kind==='bridge'?level(1)+.08+bridgeArch(Math.round(x),Math.round(z)):t.kind==='deck'?.37:level(t.h);
}
function data(pixels,w,wrap){
  const tex=new T.DataTexture(pixels,w,w,T.RGBAFormat);
  tex.magFilter=tex.minFilter=T.LinearFilter;tex.needsUpdate=true;
  if(wrap)tex.wrapS=tex.wrapT=T.RepeatWrapping;
  return tex;
}
function paper(){
  // Four frequency bands of seamless, slightly streaky watercolour grain.
  const r=random(804),w=256,pixels=new Uint8Array(w*w*4);
  for(let channel=0;channel<4;channel++){
    const n=[8,32,96,256][channel],noise=Float32Array.from({length:n*n},r);
    const sample=(x,y)=>noise[x%n+(y%n)*n];
    for(let j=0;j<w;j++)for(let i=0;i<w;i++){
      const x=i*n/w,y=j*n/w,a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b;
      pixels[(i+j*w)*4+channel]=255*((1-v)*((1-u)*sample(a,b)+u*sample(a+1,b))+v*((1-u)*sample(a,b+1)+u*sample(a+1,b+1)));
    }
  }
  return data(pixels,w,true);
}
function field(map){
  const pixels=new Uint8Array(SIZE*SIZE*4);
  const land=(x,y)=>!['water','bridge','deck'].includes(tileAt(map,x,y).kind);
  for(let y=0;y<SIZE;y++)for(let x=0;x<SIZE;x++){
    const {kind}=tileAt(map,x,y),i=(x+y*SIZE)*4;
    pixels[i]=kind==='path'||kind==='bridge'?255:0;
    pixels[i+1]=kind==='sand'?255:0;
    let d=5;
    for(let j=-5;j<=5;j++)for(let k=-5;k<=5;k++)if(land(x+k,y+j))d=Math.min(d,Math.hypot(j,k));
    pixels[i+2]=Math.round(255*d/5);pixels[i+3]=255;
  }
  return data(pixels,SIZE);
}
const groundShader=`
  vec2 st = islandPos.xz;
  vec4 grain = texture2D(granulation, st * vec2(.082,.105));
  vec4 place = texture2D(chart, (st + vec2(.5) + (grain.bg-.5)*.21)/40.);
  vec3 green = mix(vec3(.118,.46,.245),vec3(.605,.82,.195),clamp(.02+grain.r*.60+grain.g*.39+grain.b*.18,0.,1.));
  vec3 dirt = mix(vec3(.73,.438,.215),vec3(1.,.848,.525),.3+.55*grain.g+.2*grain.b);
  float trail = smoothstep(.29,.47,place.r+(grain.a-.5)*.06);
  vec3 soil = mix(green,mix(vec3(.51,.48,.16),dirt,smoothstep(.06,.53,place.r)),smoothstep(.13,.4,place.r));
  soil=mix(soil, dirt,trail);
  soil=mix(soil,vec3(1.,.825,.555),smoothstep(.23,.64,place.g));
  diffuseColor.rgb *= soil * (.92 + grain.a*.12 + grain.b*.08);
`;
const seaShader=`
  vec2 st=islandPos.xz;
  vec4 ink=texture2D(granulation,st*vec2(.052,.114)+vec2(time*.008,-time*.013));
  vec4 foam=texture2D(granulation,st*vec2(.105,.29)+vec2(time*-.013,time*.021));
  float shore=texture2D(chart,(st+.5)/40.).b*5.;
  float d=shore+.17*(ink.g-.5)+.12*(foam.g-.5);
  vec3 lagoon=mix(vec3(.24,.91,.735),vec3(.038,.605,.67),smoothstep(.4,1.95,d+.4*ink.r));
  vec3 sea=mix(lagoon,vec3(.034,.347,.623),smoothstep(1.1,5.6,d));
  float roll=sin(5.3*d-time*1.33+ink.r*4.);
  float edge=1.-smoothstep(.54,.66,d+.07*roll);
  float wave=smoothstep(.945,.996,roll)*(1.-smoothstep(.9,2.4,d))*smoothstep(.34,.68,foam.r);
  float shines=smoothstep(.76,.91,ink.g*.5+foam.b*.5);
  sea*=.88+ink.r*.17+ink.g*.08;
  diffuseColor.rgb=mix(sea,vec3(.9,1.,.96),min(1.,edge*.85+wave*.51+shines));
`;
export function colours(){
  const silhouettes={value:Array.from({length:4},()=>new T.Vector3(0,0,1))};
  const spring={value:false},granulation=paper(), time={value:0}, chart={value:null};
  const opaque=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
  const ground=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
  const sea=new T.MeshLambertMaterial();
  function insert(material,body,key){
    material.customProgramCacheKey=()=>key;
    material.onBeforeCompile=s=>{
      Object.assign(s.uniforms,{granulation:{value:granulation},time,chart,silhouettes,spring});
      s.vertexShader='varying vec3 islandPos;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n islandPos=position;');
      s.fragmentShader='uniform bool spring; uniform vec3 silhouettes[4]; varying vec3 islandPos; uniform sampler2D granulation,chart; uniform float time;\n'+s.fragmentShader
        .replace('#include <color_fragment>','#include <color_fragment>\n'+body);
    };
  }
  insert(ground,`if(spring){${meadow}}else{${groundShader}}`,'grass');
  insert(sea,`if(spring){${channel}}else{${seaShader}}`,'sea');
  insert(opaque,`
    // Clip only fragments nearer than a visible traveller, never the floor
    // below them. The halftone rim is expressed in the same print pixels.
    for(int i=0;i<4;i++){
      vec3 s=silhouettes[i];
      if(s.z<0. && -vViewPosition.z>s.z+.38){
        vec2 offset=(-vViewPosition.xy-s.xy)*vec2(1.34,.817);
        float d=dot(offset,offset);
        if(d<1.0 || (d<1.28 && mod(gl_FragCoord.x+gl_FragCoord.y,2.)<1.))discard;
      }
    }
    vec4 n=texture2D(granulation, (islandPos.xy+islandPos.z*vec2(.4,.97))*.21);
    if(spring){
      vec2 grain=floor(vec2(islandPos.x+islandPos.z,islandPos.y)*vec2(30.,44.));
      float line=texture2D(granulation,grain*vec2(.0013,.009)).a;
      diffuseColor.rgb *= .95+.088*step(.6,line)-.116*step(line,.26);
    }else diffuseColor.rgb *= .894 + n.b*.102 + n.a*.08 + n.g*.045;`,'ink');
  function cutaway(player,ground,people,camera,map,height,playing){
    const points=silhouettes.value;
    for(let i=0;i<points.length;i++){
      const p=i?people[i-1]:player;
      if(!playing||!p||Math.hypot(p.x-player.x,p.y-player.y)>5.25){points[i].z=1;continue;}
      points[i].set(p.x,(i?height(map,p.x,p.y):ground)+.94,p.y).applyMatrix4(camera.matrixWorldInverse);
    }
  }
  return {opaque,ground,sea,time,spring,cutaway,setMap(map){chart.value?.dispose();chart.value=field(map);},
    dispose(){for(const item of [granulation,chart.value,opaque,ground,sea])item?.dispose();}};
}
const corners=[[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]];
const banks=['#cf9271','#d7a178','#f5c790','#e3b289'];
export function groundMesh(map,inks){
  const tops=new Paint(),cliff=new Paint(),r=random(708);
  const height=(x,z)=>{const t=tileAt(map,x,z);return ['water','bridge','deck'].includes(t.kind)?-1:t.h;};
  for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){
    const h=height(x,z);if(h<0)continue;
    const top=level(h),low=(x,z)=>height(x,z)<h;
    const pairs=corners.map(([dx,dz])=>{
      const cut=low(x+2*dx,z)&&low(x,z+2*dz)?.24:0;
      const a=[x+dx*(1-2*cut),top,z+dz],b=[x+dx,top,z+dz*(1-2*cut)];
      return dx===dz?[b,a]:[a,b];
    });
    const rim=(a,b,bot)=>{
      const profile=[[0,top],[.026,top-.072],[-.018,top-.122],[.014,bot]];
      const coords=([px,,pz],[s,y])=>[px+(px-x)*s,y,pz+(pz-z)*s];
      for(let i=0;i<3;i++){
        const p=profile[i],q=profile[i+1];
        cliff.quad(coords(a,p),coords(b,p),coords(b,q),coords(a,q),i===0?(h?'#99c35a':'#ffe1a5'):i===1?(h?'#829853':'#edb884'):banks[Math.floor(r()*4)]);
      }
    };
    for(let i=0;i<4;i++){
      const [a,b]=pairs[i],c=pairs[(i+1)%4][0];
      const [dx,dz]=corners[i], [ox,oz]=corners[(i+1)%4];
      const next=height(x+dx+ox,z+dz+oz);
      tops.tri([x,top,z],c,b,'#ffffff');
      if(a[0]!==b[0]){
        tops.tri([x,top,z],b,a,'#ffffff');
        rim(a,b,-.22);
      }
      if(next<h)rim(b,c,next<0?-.2:level(next)-.018);
    }
  }
  if(inks.spring.value)shoreline(map,cliff);
  const ocean=new T.PlaneGeometry(256,256);ocean.rotateX(-Math.PI/2);ocean.translate(20,0,20);
  const water=new T.Mesh(ocean,inks.sea);water.receiveShadow=true;
  return [tops.mesh(inks.ground,false),cliff.mesh(inks.opaque),water];
}

function shoreline(map,p){
  const granite=['#938084','#b67a66','#d99067','#ac6c5b','#b88c76','#a67b6b'];
  for(let z=1;z<SIZE-1;z++)for(let x=1;x<SIZE-1;x++){
    const {kind,h}=tileAt(map,x,z);
    if(['water','bridge','deck','building','floor'].includes(kind))continue;
    const y=level(h),r=random(9113*(x+SIZE*z)+119);
    if(kind==='path'||kind==='sand'){
      for(let j=0;j<12;j++){
        const a=x+.95*(r()-.5),b=z+.94*(r()-.5),w=.017+.06*r();
        p.quad([a-w,y+.007,b],[a-w*.4,y+.007,b+w*.65],[a+w,y+.007,b+w*.4],[a+w*.8,y+.007,b-w*.39],j%3?'#ffe5a4':'#d59f71');
      }
    }
    if(kind==='path'&&r()<.38){
      for(let j=0;j<3;j++){
        const a=x+(j-1)*.25,b=z+.48*(r()-.5),w=.094+r()*.116;
        p.lump(a,y+.009,b,w,.017,w*.644,'#cf9564',r(),0);
        p.lump(a-.008,y+.016,b-.042,w*.97,.019,w*.636,'#efd09c',r(),0);
      }
    }
    for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const other=tileAt(map,x+u,z+v);
      if(other.kind!=='water'&&other.kind!=='bridge')continue;
      if(h===0)continue;
      const pt=(along,out,at)=>[x+u*out+v*along,at,z+v*out-u*along];
      for(let j=0;j<4;j++){
        const a=(j-1.5)*.235,w=r()*.055+.064;
        const [px,py,pz]=pt(a,.504,.028);
        p.lump(px,py,pz,w*1.37,w*1.12,w*1.33,granite[Math.floor(r()*6)],r(),0);
        const height=.146+r()*.22;
        p.quad(pt(a-.062,.514,height),pt(a-.121,.517,height+.025),pt(a+.061,.519,height+.025),pt(a+.13,.517,height),'#c48364');
        const l=.11+r()*.15,shade=j%2?'#4d9458':'#70a343';
        p.tri(pt(a-.101,.517,y-.01),pt(a,.537,y-l),pt(a+.09,.517,y-.025),shade);
        if(r()<.37){
          const q=pt(a,.45,y+.01);
          for(let k=0;k<3;k++)p.tri(q,pt(a-.04,.453,y),pt(a+(k-1)*.135,.461,y+.175+r()*.123),k===1?'#428965':'#91be40');
        }
      }
    }
  }
}
