import * as T from 'three';
import {character} from './characters.js';
import {Paint} from './forms.js';
const proportions={hero:1.89,sage:1.805,star:1.85,tide:1.72};
export function actorMaterial(){
  const ink=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
  ink.onBeforeCompile=s=>{
    // Retain the local palette in shadow. Avoid specular plastic skin and
    // keep small face markings legible in the palette pass.
    s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
      float lightness=clamp(dot(normal,normalize(vec3(-.4,.67,.47))),-.5,1.);
      float band=.79+.14*smoothstep(-.05,.05,lightness)+.08*smoothstep(.62,.78,lightness);
      outgoingLight=mix(outgoingLight,diffuseColor.rgb*band,.48);
      #include <opaque_fragment>`);
  };return ink;
}
export function townActor(who,material,sprite){
  const groups={},parts={},rig=new T.Group(),model=new T.Group(),height=proportions[who];
  character(who,(part,pivot,a,b,c,color)=>{
    const {paint}=groups[part]??={pivot,paint:new Paint()};paint.tri(a,b,c,color);
  });
  for(const [part,{paint,pivot}] of Object.entries(groups)){
    const joint=parts[part]=paint.mesh(material,false);
    joint.geometry.translate(-pivot[0],-pivot[1],-pivot[2]);joint.position.fromArray(pivot);
    joint.frustumCulled=false;
    if(part!=='eye')model.add(joint);
  }
  parts.head.add(parts.eye);parts.eye.position.sub(parts.head.position);
  const eyeDepth=parts.eye.position.z;
  model.scale.setScalar(height);rig.add(model,sprite.mesh);
  const shadow=new T.Mesh(new T.CircleGeometry(1,22),new T.MeshBasicMaterial({color:0x522f43,transparent:true,opacity:.26,depthWrite:false}));
  shadow.geometry.rotateX(-Math.PI/2);shadow.position.set(.051,.018,-.061);shadow.scale.set(.405,1,.281);rig.add(shadow);
  const feet=new T.Mesh(shadow.geometry,shadow.material);feet.position.set(0,.021,0);feet.scale.set(.229,1,.134);rig.add(feet);
  let yaw=who==='hero'?-.46:who==='sage'?.26:-.21;
  model.rotation.y=yaw;
  function update(x,y,z,heading,t,dt,pace=0,rest=false,plate){
    rig.position.set(x,y,z);
    sprite.mesh.visible=!!plate;model.visible=!plate;
    if(heading!=null)yaw=heading;
    if(plate){sprite.update(heading,t,pace,rest,plate);return;}
    const arc=yaw-model.rotation.y;
    model.rotation.y+=Math.atan2(Math.sin(arc),Math.cos(arc))*(1-Math.exp(-dt*18));
    const cycle=t*(pace===2?15:10.5),stride=pace?Math.sin(cycle):0,sway=Math.sin(2.38*t);
    model.position.y=pace?Math.abs(Math.sin(cycle))*(pace===2?.106:.069):.006+.005*sway;
    model.rotation.x=pace===2?.092:0;
    parts.legL.rotation.x=stride*(pace===2?.55:.4);parts.legR.rotation.x=-parts.legL.rotation.x;
    parts.armR.rotation.x=stride*.51+.045*sway-.063;parts.armL.rotation.x=-stride*.51-.046*sway+.024;
    parts.armL.rotation.z=.054+.026*sway;parts.armR.rotation.z=-.059-.033*sway;
    parts.head.rotation.x=(rest?.14:-.256)+.015*sway+Math.abs(stride)*.041;
    parts.head.rotation.y=pace?0:Math.sin(t*.81)*.067;
    parts.head.rotation.z=pace?stride*.034:Math.sin(t*1.22)*.024;
    const scale=rest?.07:Math.max(.073,Math.min(1,Math.abs(t%4.28-3.7)*13));
    parts.eye.scale.y=scale;parts.eye.position.z=eyeDepth+(1-scale)*.006;
  }
  function dispose(){sprite.dispose();for(const o of Object.values(parts))o.geometry.dispose();shadow.geometry.dispose();shadow.material.dispose();}
  return {rig,update,get pose(){return sprite.mesh.visible?sprite.pose:null;},show(on){rig.visible=on;},dispose};
}
