// Small static meshes are painted and joined once per section. Coordinates are
// world XYZ, Y up. Every local colour is authored in sRGB, lit in linear space.
import * as T from 'three';
export function random(seed){
  let n=seed|0;
  return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};
}
export const TAU=Math.PI*2;
const cube=new T.BoxGeometry(),gem=new T.DodecahedronGeometry(1),bud=new T.IcosahedronGeometry(1),
  round=new T.IcosahedronGeometry(1,1),cy=new Map(),paints=new Map();
function tint(code){
  if(typeof code!=='string')return code;
  if(!paints.has(code))paints.set(code,new T.Color(code));return paints.get(code);
}
const pos=new T.Vector3(), scale=new T.Vector3(),rot=new T.Quaternion(),angles=new T.Euler(),
  v=new T.Vector3(),matrix=new T.Matrix4(),axis=new T.Vector3(0,1,0);
function shaft(taper,sides){
  const key=taper+'/'+sides;
  if(!cy.has(key))cy.set(key,new T.CylinderGeometry(taper,1,1,sides));
  return cy.get(key);
}
export class Paint {
  xyz=[]; rgb=[]; ids=[];
  add(shape,x,y,z,w,h,d,color,rx=0,ry=0,rz=0,shade=0){
    const c=tint(color),vert=shape.attributes.position,index=shape.index,base=this.xyz.length/3;
    if(rx!==null)rot.setFromEuler(angles.set(rx,ry,rz,'YXZ'));
    matrix.compose(pos.set(x,y,z),rot,scale.set(w,h,d));
    for(let i=0;i<vert.count;i++){
      v.fromBufferAttribute(vert,i).applyMatrix4(matrix);
      const k=1+(vert.getY(i)-.3)*shade;
      this.xyz.push(v.x,v.y,v.z);this.rgb.push(c.r*k,c.g*k,c.b*k);
    }
    if(index)for(let i=0;i<index.count;i++)this.ids.push(base+index.array[i]);
    else for(let i=0;i<vert.count;i++)this.ids.push(base+i);
  }
  box(x,y,z,w,h,d,c,rx,ry,rz){this.add(cube,x,y,z,w,h,d,c,rx,ry,rz);}
  lump(x,y,z,w,h,d,c,angle=0,detail=1){this.add(detail===2?round:detail?gem:bud,x,y,z,w,h,d,c,.1,angle,.065,.31);}
  post(x,y,z,r,h,c,taper=1,sides=8){this.add(shaft(taper,sides),x,y,z,r,h,r,c);}
  rod(a,b,r,c,taper=1,sides=6){
    v.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]);const l=v.length();
    rot.setFromUnitVectors(axis,v.normalize());
    this.add(shaft(taper,sides),(b[0]+a[0])/2,(b[1]+a[1])/2,(b[2]+a[2])/2,r,l,r,c,null);
  }
  tri(a,b,d,color){
    const c=tint(color),i=this.xyz.length/3;
    this.xyz.push(...a,...b,...d);this.rgb.push(c.r,c.g,c.b,c.r,c.g,c.b,c.r,c.g,c.b);this.ids.push(i,i+1,i+2);
  }
  quad(a,b,c,d,t){this.tri(a,b,c,t);this.tri(a,c,d,t);}
  mesh(material,cast=true){
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(this.xyz,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(this.rgb,3));
    geo.setIndex(this.ids);geo.computeVertexNormals();geo.computeBoundingSphere();
    const model=new T.Mesh(geo,material);
    model.castShadow=cast;model.receiveShadow=true;return model;
  }
}
