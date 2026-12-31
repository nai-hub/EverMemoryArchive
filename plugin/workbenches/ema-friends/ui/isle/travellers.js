import * as T from 'three';
import {spriteAtlas} from './sprite-atlas.js';

const order=['hero','sage','tide','star'];
const tones={day:0xffffff,amber:0xffdbb3,moon:0xbcc8f3};
// Direction zero faces the viewer. A change of camera never turns a world actor.
export const viewDirection=(yaw,angle)=>((Math.round((yaw-angle)*4/Math.PI)%8)+8)%8;
export function travellers(){
  const {width,height,data}=spriteAtlas();
  const tex=new T.DataTexture(data,width,height);
  tex.colorSpace=T.SRGBColorSpace;tex.magFilter=tex.minFilter=T.NearestFilter;tex.needsUpdate=true;
  const plane=new T.PlaneGeometry(48,72);plane.translate(0,32,0);
  const daylight=new T.Color();
  function figure(look){
    const frame=new T.Vector2(),side=order.indexOf(look)*8;
    const uniforms={textureMap:{value:tex},tint:{value:daylight},cell:{value:frame},density:{value:38}};
    const material=new T.ShaderMaterial({uniforms,
      vertexShader:`varying vec2 tile; uniform vec2 cell; uniform float density;
        void main(){
          tile=(cell+vec2(uv.x,1.-uv.y))/vec2(10.,32.);
          vec3 anchor=(modelViewMatrix*vec4(0.,0.,0.,1.)).xyz;
          anchor.xy=floor(anchor.xy*density+.5)/density;
          // Depth follows the upright plane, so railings can occlude feet.
          vec2 offset=position.xy/38.;
          anchor+=vec3(offset,offset.y*clamp(viewMatrix[1][2],.3,.72)+.047);
          gl_Position=projectionMatrix*vec4(anchor,1.);
        }`,
      fragmentShader:`varying vec2 tile; uniform sampler2D textureMap; uniform vec3 tint;
        void main(){vec4 albedo=texture2D(textureMap,tile);if(albedo.a<.5)discard;
          gl_FragColor=vec4(albedo.rgb*tint,1.);
          #include <colorspace_fragment>
        }`});
    const mesh=new T.Mesh(plane,material);mesh.frustumCulled=false;
    let yaw=look==='hero'?-.81:look==='sage'?.3:0;
    return {mesh,update(heading,time,pace,rest,{angle,clock,density}){
      if(heading!=null)yaw=heading;
      const cell=pace?2+Math.floor(time*(pace===2?14:10))%8:rest||time%4.27>4.12?1:0;
      frame.set(cell,side+viewDirection(yaw,angle));
      uniforms.density.value=density;daylight.setHex(tones[clock]);
    },get pose(){return [frame.y-side,frame.x];},dispose(){material.dispose();}};
  }
  return {figure,dispose(){tex.dispose();plane.dispose();}};
}
