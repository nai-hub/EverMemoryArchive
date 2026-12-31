import {SIZE,tileAt} from '../../../../../src/isle-map.mjs';
import {Paint,TAU,random} from './forms.js';
import {level} from './terrain.js';
const pink=['#ce6481','#ed7f99','#ffa5b3','#ffbecc','#ffd6d8','#fff1df'];
const tea=['#236762','#348668','#4ca359','#7abd53','#a7d552','#d8e869'];
const spruce=['#206261','#277a67','#469963','#69b663','#8bce65','#c3df6c'];
const stone=['#7c8b92','#89979a','#a3ada8','#babdb0','#a2a697'];
const flowers=['#fff7cf','#ffa9bb','#ffe063','#ff8568','#bab0ff','#fffffc'];
function petals(p,x,y,z,w,c,angle){
  const dx=Math.cos(angle)*w,dz=Math.sin(angle)*w;
  p.quad([x-dx,y,z-dz],[x-dz*.62,y+w*.25,z+dx*.62],[x+dx,y+w*.52,z+dz],[x+dz*.62,y+w*.25,z-dx*.62],c);
}
function spray(p,x,y,z,c,r,n,size){
  for(let i=0;i<n;i++){
    const u=x+(r()-.5)*size,v=z+(r()-.5)*size,h=.12+r()*.19;
    const a=r()*TAU,dx=Math.cos(a)*.034,dz=Math.sin(a)*.034;
    p.tri([u-dx,y,v-dz],[u,y+h,v],[u+dx,y,v+dz],'#589633');
    p.lump(u,y+h,v,.073,.055,.074,c,a,0);
    p.tri([u-.03,y+h+.049,v-.03],[u+.03,y+h+.049,v],[u,y+h+.06,v+.03],'#fda926');
  }
}
function canopy(p,x,y,z,r,isPink,size){
  const colors=isPink?pink:r()<.34?spruce:tea;
  const bark=isPink?'#76404a':'#78523b',light=isPink?'#96545a':'#9b6442';
  const root=[x,y-.05,z],fork=[x+(r()-.5)*.42,y+size*.35,z+(r()-.5)*.38];
  p.rod(root,fork,.069*size,bark,.64,8);
  for(let i=0;i<4;i++){
    const a=TAU*(i+r()*.48)/4;
    p.rod([x,y+.42,z],[x+Math.cos(a)*.4,y,z+Math.sin(a)*.4],.133,light,.32);
  }
  const phase=r()*TAU;
  for(let i=0;i<8;i++){
    const a=i*2.399+phase,layer=i<5?.53+(i%2)*.1:.74+(i-5)*.085;
    const radius=size*(i<5?.247:i<7?.143:.035),w=size*(.19+r()*.092),h=w*(isPink?.76:.89);
    const X=fork[0]+Math.cos(a)*radius,Z=fork[2]+Math.sin(a)*radius,Y=y+size*layer;
    const bend=[(fork[0]+X)/2,y+size*(.3+.16*r()),(fork[2]+Z)/2];
    p.rod(fork,bend,.102,bark,.84);p.rod(bend,[X,Y,Z],.085,light,.48);
    const j=i<3?1:i<6?2:3;
    p.lump(X,Y,Z,w,h,w,colors[j],a,2);
    for(let k=0;k<8;k++){
      const b=k*2.39+a,off=(k+1)/10,s=Math.sqrt(1-off*off),m=.26+r()*.18;
      const u=X+Math.sin(b)*w*s*.91,v=Z+Math.cos(b)*w*s*.91,l=Y+h*(off-.14);
      p.lump(u,l,v,w*m,h*m,w*m,colors[Math.min(4,j+(k>3?1:0))],b,0);
    }
    for(let k=0;k<34;k++){
      const b=k*2.39+a,s=r()*1.16-.18,m=Math.sqrt(1-s*s);
      const u=X+w*m*Math.sin(b),v=Z+w*m*Math.cos(b),l=Y+h*s;
      petals(p,u,l,v,(.04+r()*.088)*size*.32,colors[Math.min(5,j+(r()<.66?1:2))],b);
    }
  }
}
export function landscape(map,material){
  const undergrowth=new Paint(),wood=[],petalSources=[],chunks=new Map();
  for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){
    const {kind,h}=tileAt(map,x,z),r=random((x+z*SIZE)*13871+70),y=level(h),p=undergrowth;
    if(kind==='tree'||kind==='sakura'){
      const sakura=kind==='sakura';
      // Dwarf pines at the workshop and the kitchen garden leave a view
      // between the front gate and the path, even at a low camera pitch.
      const dwarf=(x===29&&z===31)||((x===24||x===28)&&z===15)||(x===33&&z===26)||(x===8&&z===20);
      const height=dwarf?1.23:(sakura?2.94:2.76)+r()*.96;
      const key=Math.floor(x/4)+'/'+Math.floor(z/4);
      if(!chunks.has(key))chunks.set(key,new Paint());
      canopy(chunks.get(key),x,y,z,r,sakura,height);
      if(sakura)petalSources.push([x,y+height*.88,z]);
      for(let i=0;i<(sakura?70:13);i++){
        const a=r()*TAU,d=r()*2.34,px=x+Math.cos(a)*d,pz=z+Math.sin(a)*d;
        const t=tileAt(map,Math.round(px),Math.round(pz));
        if(['tree','sakura','grass','path','flower','sand'].includes(t.kind))petals(p,px,level(t.h)+.012,pz,r()*.04+.022,(sakura?pink:tea)[3+Math.floor(r()*3)],r()*TAU);
      }
      for(let i=0;i<4;i++)p.lump(x+r()*.72-.36,y+.19,z+r()*.72-.36,.35,.18+r()*.32,.35,tea[1+i%3],r()*TAU);
    }
    if(kind==='stone')for(let i=0;i<4;i++){
      const size=i===0?.51:.15+r()*.19;
      p.lump(x+r()*.6-.3,y+size*.36,z+r()*.62-.31,size,size*.87,size*.85,stone[Math.floor(r()*5)],r()*TAU);
    }
    if(kind==='flower'){
      spray(p,x,y,z,flowers[Math.floor(r()*6)],r,13,.94);
      spray(p,x,y,z,'#fffbd8',r,5,.92);
    }
    if(kind==='grass'||kind==='flower'||kind==='sakura'||kind==='tree'){
      if(kind==='grass'&&r()<.28)spray(p,x,y,z,r()<.72?'#fffcda':'#ffdd6b',r,3,.65);
      for(let j=0;j<5;j++){
        const u=x+r()-.5,v=z+r()-.5,angle=TAU*r(),c=['#80b149','#b5d251','#d4de5a','#699f49','#d0e974'][Math.floor(r()*5)];
        for(let k=-1;k<=1;k++){
          const dx=.032*Math.cos(angle),dz=.032*Math.sin(angle),l=.035+r()*.12;
          p.tri([u-dx,y,v-dz],[u+l*k+.034,y+l,v-.034*k],[u+dx,y,v+dz],c);
        }
      }
    }
    if(kind==='sand'||kind==='path')for(let j=0;j<6;j++){
      const w=r()*.074+.02;
      petals(p,x+r()-.5,y+.01,z+r()-.5,w,r()<.55?'#d8a568':'#fff0bb',r()*TAU);
    }
    if(kind==='water'&&r()<.061&&[[-1,0],[1,0],[0,-1],[0,1]].some(([u,v])=>tileAt(map,x+u,z+v).kind==='grass')){
      for(let i=0;i<3;i++)p.lump(x+r()-.5,.04,z+r()-.5,.19+r()*.23,.14+r()*.24,.23,stone[i],r()*TAU);
    }
  }
  for(const p of chunks.values())wood.push(p.mesh(material));
  return {wood,petalSources,low:undergrowth.mesh(material,false)};
}
