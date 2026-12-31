// All costume data is bundled at build time. The studio and the island share geometry and motion.
import * as T from 'three';
import hero from './wayfarer.js';
const guests=typeof __ISLE_WARDROBE__==='undefined'?{}:__ISLE_WARDROBE__;
const wardrobe={...guests,hero};
const textures=new Map();
function unpack(raw,Kind){
  const str=atob(raw),bytes=new Uint8Array(str.length);
  for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i);
  return new Kind(bytes.buffer);
}
function fabric(key,src){
  if(!textures.has(key)){
    const map=new T.TextureLoader().load('data:image/webp;base64,'+src.webp);
    map.colorSpace=T.SRGBColorSpace;map.flipY=false;map.anisotropy=4;
    textures.set(key,{map,count:0});
  }
  const entry=textures.get(key);entry.count++;
  return {map:entry.map,release(){if(!--entry.count){entry.map.dispose();textures.delete(key);}}};
}
// Authoring coordinates have +X forward and +Y up. Rotate in the sagittal plane.
// The traveller has individually modelled limbs. Other costumes have a smooth
// transition at the knees so the hem stays with the body when a shoe swings.
const pose=`
  vec3 transformed=position;
  float h=position.y;
  float sway=stepPose.x, rise=stepPose.y, nod=stepPose.z, turn=stepPose.w;
  float head=1.-smoothstep(.1,.2,abs(joint-1.));
  if(joint==7.)head=1.;
  float stepAngle=0., pivot=.204;
  if(joint<0.){
    head=smoothstep(.47,.65,h);
    stepAngle=sign(position.z)*sway*(1.-smoothstep(.076,.187,h))*(1.-smoothstep(.12,.182,abs(position.z)));
    pivot=.16;
  }else if(joint==2.||joint==3.){
    stepAngle=(joint==2.?1.:-1.)*sway;
  }else if(joint==4.||joint==5.){
    stepAngle=(joint==4.?-1.:1.)*sway*.74;
    pivot=.398;
  }else if(joint==6.){
    transformed.x-=abs(sway)*max(0.,.43-h)*.16;
  }
  vec2 limb=position.xy-vec2(0,pivot);
  float a=stepAngle;
  transformed.xy+=mat2(cos(a),sin(a),-sin(a),cos(a))*limb-limb;
  vec2 skull=transformed.xy-vec2(0.,.543);
  transformed.xy+=head*(mat2(cos(nod),sin(nod),-sin(nod),cos(nod))*skull-skull);
  transformed.xz+=head*(mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*transformed.xz-transformed.xz);
  transformed.y+=rise*smoothstep(.015,.43,h);
`;
export function costume(key){
  const src=wardrobe[key];if(!src)return;
  const geo=new T.BufferGeometry(),rig=new T.Group(),body=new T.Group();rig.add(body);
  const positions=Float32Array.from(unpack(src.xyz,Int16Array),v=>v/30000);
  geo.setAttribute('position',new T.BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.BufferAttribute(unpack(src.uv,Uint16Array),2,true));
  geo.setIndex(new T.BufferAttribute(unpack(src.tri,Uint16Array),1));
  const joints=src.parts?unpack(src.parts,Uint8Array):new Int8Array(positions.length/3).fill(-1);
  geo.setAttribute('joint',new T.BufferAttribute(joints,1));
  if(src.rgb)geo.setAttribute('color',new T.BufferAttribute(unpack(src.rgb,Uint8Array),3,true));
  if(src.srgb){
    const linear=Float32Array.from(unpack(src.srgb,Uint8Array),x=>x<=10?x/3294.6:((x/255+.055)/1.055)**2.4);
    geo.setAttribute('color',new T.BufferAttribute(linear,3));
  }
  const cloth=fabric(key,src),stepPose=new T.Vector4();
  const mat=new T.MeshBasicMaterial({map:cloth.map,vertexColors:!!geo.attributes.color,side:T.DoubleSide});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.stepPose={value:stepPose};
    shader.vertexShader='attribute float joint; uniform vec4 stepPose;\n'+shader.vertexShader.replace('#include <begin_vertex>',pose);
  };
  const mesh=new T.Mesh(geo,mat);mesh.scale.setScalar(2.16);mesh.rotation.y=-Math.PI/2;body.add(mesh);
  const shadow=new T.Mesh(new T.CircleGeometry(1,24),new T.MeshBasicMaterial({transparent:true,opacity:.24,depthWrite:false,color:0x512f46}));
  shadow.geometry.rotateX(-Math.PI/2);shadow.position.set(.04,.018,-.06);shadow.scale.set(.479,1,.28);rig.add(shadow);
  let yaw=key==='hero'?-.56:key==='sage'?.19:0,phase=0,swing=0;body.rotation.y=yaw;
  function update(x,y,z,heading,t,dt,pace=0,rest=false,plate){
    rig.position.set(x,y,z);if(heading!=null)yaw=heading;
    const diff=yaw-body.rotation.y;body.rotation.y+=Math.atan2(Math.sin(diff),Math.cos(diff))*(1-Math.exp(-dt*19));
    const studio=typeof plate==='number',breath=Math.sin(t*2.13);
    const tilt=studio?.012:rest?-.087:.309,run=pace===2;
    phase+=dt*(run?15:10.6);swing+=((pace?(run?.61:.39):0)-swing)*(1-Math.exp(-dt*22));
    const stride=Math.sin(phase)*swing;
    stepPose.set(stride,Math.abs(stride)*.039+breath*.004,tilt+.009*breath,Math.sin(t*.86)*.027);
    body.rotation.z=stride*.055;
    mat.color.setHex(plate?.clock==='moon'?0xbfc8f3:plate?.clock==='amber'?0xffdebf:0xffffff);
  }
  return {rig,update,source:src.source,dispose(){shadow.material.dispose();shadow.geometry.dispose();geo.dispose();mat.dispose();cloth.release();}};
}
