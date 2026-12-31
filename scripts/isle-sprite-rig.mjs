// Project the exported Blender meshes onto the same pixel grid as the sprite
// paint-over. Node only. The atlas is the only part used by the game.
import {character} from '../plugin/workbenches/ema-friends/ui/isle/characters.js';
const actors={};
for(const who of ['hero','sage','tide','star']){
  const pieces={};
  character(who,(id,origin,a,b,c,color)=>{
    (pieces[id]??={origin,tri:[]}).tri.push([a,b,c,parseInt(color.slice(1),16)]);
  });
  const views=actors[who]=[];
  for(let dir=0;dir<8;dir++){
    const rad=dir*Math.PI/4,s=Math.sin(rad),c=Math.cos(rad),poses=[];
    views.push(poses);
    for(let frame=0;frame<10;frame++){
      const phase=(frame-2)*Math.PI/4, stride=frame<2?0:Math.cos(phase);
      const step=frame<2?0:Math.sin(phase),lift=Math.round(Math.abs(step)*1.5);
      const pose={lift,anchors:{}};
      poses.push(pose);
      // Render one bind-pose turnaround as the underdrawing. Walk frames
      // reuse the joint pivots but re-articulate the arms and legs.
      const zbuf=new Float64Array(48*72).fill(-Infinity),rgb=new Uint32Array(48*72);
      for(const [name,{origin,tri}] of Object.entries(pieces)){
        const sign=name.endsWith('L')?1:-1,arm=name.startsWith('arm'),leg=name.startsWith('leg');
        const roll=sign*stride*(arm?.34:leg?-.352:0),sr=Math.sin(roll),cr=Math.cos(roll);
        function project([x,y,z]){
          const ay=y-origin[1],az=z-origin[2];
          y=origin[1]+ay*cr-az*sr;z=origin[2]+ay*sr+az*cr;
          const depth=z*c-x*s;
          return [23.5+66*(x*c+z*s),66-61*y+depth*18-lift,depth+.3*y];
        }
        if(arm||leg){
          const [x,y]=project(origin),[u,v,d]=project([origin[0],arm?.284:.05,.023]);
          pose.anchors[name]=[x,y,u,v,d].map(q=>Math.round(q*100)/100);
        }
        if(frame)continue;
        for(const [a,b,k,col] of tri){
          const [ax,ay,az]=project(a),[bx,by,bz]=project(b),[cx,cy,cz]=project(k);
          const abx=bx-ax,aby=by-ay,acx=cx-ax,acy=cy-ay,det=abx*acy-aby*acx;
          if(Math.abs(det)<1e-7)continue;
          const left=Math.ceil(Math.min(ax,bx,cx)),right=Math.floor(Math.max(ax,bx,cx));
          const top=Math.ceil(Math.min(ay,by,cy)),bot=Math.floor(Math.max(ay,by,cy));
          for(let y=top;y<=bot;y++)for(let x=left;x<=right;x++){
            const u=((x-ax)*acy-(y-ay)*acx)/det,v=(abx*(y-ay)-aby*(x-ax))/det;
            if(u<0||v<0||u+v>1)continue;
            const z=az+u*(bz-az)+v*(cz-az),i=y*48+x;
            if(z>zbuf[i]){zbuf[i]=z;rgb[i]=col;}
          }
        }
      }
      if(!frame)pose.model=[...rgb];
    }
  }
}
console.log(JSON.stringify(actors));
