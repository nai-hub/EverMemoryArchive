// Render real volumes to a small, nearest-sampled colour plate. Compare depth
// in world units so a one-pixel ink line stays fine when the camera zooms.
import * as T from 'three';
// Integer display pixels per sample, including when the viewport has odd edges.
export function plateSize(width,height,style){
  if(style==='spring'){
    const n=Math.max(1,Math.round(Math.min(width/640,height/390)));
    const scale=width<650&&height>700?2:n;
    return [Math.ceil(width/scale),Math.ceil(height/scale),scale];
  }
  const ratio=style==='fine'?1:Math.min(1,(style==='pixel'?480:632)/height);
  return [Math.round(width*ratio),Math.round(height*ratio),0];
}
export function printPass(renderer){
  const sheet=new T.WebGLRenderTarget(1,1,{minFilter:T.NearestFilter,magFilter:T.NearestFilter,
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType),samples:0});
  const stage=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={image:{value:sheet.texture},distanceMap:{value:sheet.depthTexture},stepUV:{value:new T.Vector2()},
    span:{value:.15},ink:{value:.38},grain:{value:0},sheetScale:{value:0}};
  const paper=new T.ShaderMaterial({uniforms,depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 paperUV;
      void main(){ paperUV=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`
      uniform sampler2D image,distanceMap;
      uniform vec2 stepUV;
      uniform float span,ink,grain,sheetScale;
      varying vec2 paperUV;
      vec2 sampleUV;
      float depthAt(vec2 offset){ return texture2D(distanceMap,sampleUV+offset*stepUV).r*171.9; }
      void main(){
        sampleUV=sheetScale>0.?(floor(gl_FragCoord.xy/sheetScale)+.5)*stepUV:paperUV;
        float d=depthAt(vec2(0));
        float a=depthAt(vec2(1,0)),b=depthAt(vec2(-1,0));
        float c=depthAt(vec2(0,1)),e=depthAt(vec2(0,-1));
        float jump=max(max(a,b),max(c,e))-d;
        float edge=smoothstep(span,span*2.35,jump);
        vec3 paint=texture2D(image,sampleUV).rgb;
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
  let style='spring';
  return {draw(scene,camera,width,height){
    const [w,h,scale]=plateSize(width,height,style);uniforms.sheetScale.value=scale;
    if(w!==sheet.width||h!==sheet.height){sheet.setSize(w,h);uniforms.stepUV.value.set(1/w,1/h);}
    uniforms.span.value=Math.max(.073,5.85*camera.top/h);
    renderer.setRenderTarget(sheet);renderer.render(scene,camera);
    const counts={triangles:renderer.info.render.triangles,draws:renderer.info.render.calls,plate:[w,h]};
    renderer.setRenderTarget(null);renderer.render(stage,eye);return counts;
  },setStyle(mode){style=mode;uniforms.ink.value=mode==='spring'?.38:mode==='fine'?.55:.85;uniforms.grain.value=mode==='spring'?0:mode==='fine'?.25:.87;},
    get style(){return style;},dispose(){sheet.depthTexture.dispose();sheet.dispose();paper.dispose();panel.geometry.dispose();}};
}
