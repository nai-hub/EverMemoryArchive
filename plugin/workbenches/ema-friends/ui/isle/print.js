// Render real volumes to a small, nearest-sampled colour plate. Compare depth
// in world units so a one-pixel ink line stays fine when the camera zooms.
import * as T from 'three';
export function printPass(renderer){
  const sheet=new T.WebGLRenderTarget(1,1,{minFilter:T.NearestFilter,magFilter:T.NearestFilter,
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType),samples:0});
  const stage=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={image:{value:sheet.texture},distanceMap:{value:sheet.depthTexture},stepUV:{value:new T.Vector2()},
    span:{value:.15},ink:{value:1},grain:{value:1}};
  const paper=new T.ShaderMaterial({uniforms,depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 paperUV;
      void main(){ paperUV=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`
      uniform sampler2D image,distanceMap;
      uniform vec2 stepUV;
      uniform float span,ink,grain;
      varying vec2 paperUV;
      float depthAt(vec2 offset){ return texture2D(distanceMap,paperUV+offset*stepUV).r*171.9; }
      void main(){
        float d=depthAt(vec2(0));
        float a=depthAt(vec2(1,0)),b=depthAt(vec2(-1,0));
        float c=depthAt(vec2(0,1)),e=depthAt(vec2(0,-1));
        float jump=max(max(a,b),max(c,e))-d;
        float edge=smoothstep(span,span*2.35,jump);
        vec3 paint=texture2D(image,paperUV).rgb;
        float lum=dot(paint,vec3(.24,.63,.13));
        paint=mix(vec3(lum),paint,1.055);
        paint=paint*vec3(.987,.983,.971)+vec3(.008,.005,.012);
        paint=mix(paint,paint*vec3(.34,.27,.34)+vec3(.015,.006,.016),edge*ink);
        vec2 offset=paperUV-.5;
        paint*=1.055-.19*dot(offset,offset);
        gl_FragColor=vec4(max(vec3(0),paint),1.);
        #include <colorspace_fragment>
        vec3 rgb=gl_FragColor.rgb;
        gl_FragColor.rgb=mix(rgb,floor(rgb*36.+.5)/36.,grain);
      }`});
  const panel=new T.Mesh(new T.PlaneGeometry(2,2),paper);stage.add(panel);
  let style='paper';
  return {draw(scene,camera,width,height){
    const scale=style==='fine'?1:style==='pixel'?Math.min(1,480/height):Math.min(1,632/height);
    const w=Math.round(width*scale),h=Math.round(height*scale);
    if(w!==sheet.width||h!==sheet.height){sheet.setSize(w,h);uniforms.stepUV.value.set(1/w,1/h);}
    uniforms.span.value=Math.max(.073,5.85*camera.top/h);
    renderer.setRenderTarget(sheet);renderer.render(scene,camera);
    const counts={triangles:renderer.info.render.triangles,draws:renderer.info.render.calls};
    renderer.setRenderTarget(null);renderer.render(stage,eye);return counts;
  },setStyle(mode){style=mode;uniforms.ink.value=mode==='fine'?.55:.85;uniforms.grain.value=mode==='fine'?.25:.87;},
    get style(){return style;},dispose(){sheet.depthTexture.dispose();sheet.dispose();paper.dispose();panel.geometry.dispose();}};
}
