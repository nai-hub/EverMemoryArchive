import {Paint,TAU,random} from './forms.js';
import {ornament} from './ornaments.js';
import {level} from './terrain.js';
import {SIZE,tileAt} from '../../../../../src/isle-map.mjs';
const oak='#794336',cedar='#a45637',gold='#eca952',dark='#533139',cream='#ffe8ac',red='#d84126';
const y=level(1);
function lantern(p,x,h,z,w=.22){
  p.post(x,h,z,w*.62,w*2.7,dark);
  for(let i=-2;i<=2;i++)p.post(x,h+i*w*.414,z,w*(1-.064*i*i),w*.39,i%2===0?'#fc5b32':'#ff8552',1,10);
  p.post(x,h-w*1.6,z,w*.12,w*.69,gold);
  p.box(x,h,z+w*.987,w*.23,w*1.44,.019,'#822638');
}
function rail(p,a,b,h,z){
  for(let x=a;x<=b+.02;x+=.84){
    p.box(x,h+.37,z,.104,.74,.104,cedar);
    p.box(x,h+.752,z,.144,.074,.144,gold);
  }
  for(const l of [.16,.57])p.box((a+b)/2,h+l,z,b-a+.12,.077,.11,cedar);
}
// The ridges lift at each corner. Short overlapping courses give the two
// pitches a tiled edge and a dark visible underside, also from a low camera.
function roof(p,x,h,z,w,d,rise,blue=false){
  const edge=blue?'#27475a':'#87382e',cap=blue?'#518099':'#ef7340';
  const colors=blue?['#3c6881','#537892','#45758b','#457181']:['#da4c32','#ce422b','#ed6136','#dd5136'];
  const r=random(Math.round(w*317)),n=Math.ceil(w/.32),m=Math.ceil(d/.63);
  function pt(f,t,dir,shift=0){
    const lift=.26*Math.pow(Math.abs(f),4)*(.38+t*.62);
    return [x+f*w*.5,h+rise*(1-t)**1.43+lift+shift,z+t*dir*d*.5];
  }
  for(const dir of [1,-1]){
    for(let i=0;i<n;i++)for(let j=0;j<m;j++){
      const a=i/n*2-1,b=(i+1)/n*2-1,u=j/m,v=(j+1)/m;
      const a1=pt(a,u,dir),a2=pt(a,v,dir,.037),b1=pt(b,u,dir),b2=pt(b,v,dir,.037);
      p.quad(a1,a2,b2,b1,colors[Math.floor(r()*4)]);
      p.quad(a2,pt(a,v,dir,-.054),pt(b,v,dir,-.054),b2,edge);
      p.rod(a1,a2,.031,cap,1,5);
      if(j===m-1){
        p.quad(pt(a,v,dir,-.048),pt(a,v,dir,-.21),pt(b,v,dir,-.21),pt(b,v,dir,-.048),dark);
        p.rod(pt(a,v,dir,-.13),pt(b,v,dir,-.13),.037,gold,1,5);
      }
    }
    for(const f of [-1,1])for(let j=0;j<m;j++){
      const u=j/m,v=(j+1)/m;
      p.rod(pt(f,u,dir),pt(f,v,dir),.095,edge);
      p.rod(pt(f,u,dir,-.141),pt(f,v,dir,-.141),.076,cedar);
    }
    for(let i=0;i<n;i++){
      const a=2*i/n-1,b=2*(i+1)/n-1;
      for(let j=0;j<m;j++){
        const u=j/m,v=(j+1)/m;
        p.quad(pt(a,u,dir,-.16),pt(b,u,dir,-.16),pt(b,v,dir,-.16),pt(a,v,dir,-.16),oak);
      }
    }
  }
  for(let i=0;i<n;i++){
    const a=2*i/n-1,b=2*(i+1)/n-1;
    p.rod(pt(a,0,1,.05),pt(b,0,1,.05),.15,edge,1,8);
    p.rod(pt(a,0,1,.16),pt(b,0,1,.16),.084,cap,1,8);
  }
  for(const f of [-1,1])p.lump(...pt(f,0,1,.164),.15,.224,.16,cap);
}
function shoji(p,x,h,z,w,height,side=0){
  const beam=(a,b,width,t,c,d=.08)=>p.box(x+(side?0:a),h+b,z+(side?a:0),side?d:width,t,side?width:d,c);
  beam(0,0,w+.14,height+.13,oak,.087);beam(0,0,w,height,'#ffe298',.091);
  for(let j=-2;j<=2;j++)beam(w*j/6,0,.035,height,cedar,.122);
  for(let j=-1;j<=1;j++)beam(0,j*height*.233,w,j===0?.066:.036,oak,.128);
  beam(0,-height*.5,w+.19,.096,cedar,.23);
}
function noren(p,x,h,z,c){
  for(let i=-1;i<=1;i++){
    p.box(x+i*.452,h+.044*Math.abs(i),z,.43,.62,.053,c,0,0,-i*.043);
    p.box(x+i*.452,h-.22+.044*Math.abs(i),z+.03,.39,.024,.012,cream);
  }
  p.rod([x-.84,h+.35,z],[x+.84,h+.35,z],.044,oak);
  for(let j=0;j<5;j++){
    const a=TAU*j/5;p.lump(x+.082*Math.sin(a),h+.025+.082*Math.cos(a),z+.03,.048,.061,.018,'#fff4c4',a,0);
  }
}
function house(p,x,z,w,d,blue){
  const base=y+.27,h=y+2.53,front=z+d*.5;
  for(const side of [-1,1]){
    p.box(x+side*w*.5,y+1.34,z,.168,2.42,d,cream);
    p.tri([x+side*w*.5,h-.035,front],[x+side*w*.5,h+1.69,z],[x+side*w*.5,h-.035,z-d*.5],cream);
    for(let j=-1;j<=1;j++){
      p.box(x+side*(w*.5+.062),y+1.43,z+d*.48*j,.174,2.38,.16,oak);
      if(j)shoji(p,x+side*(w*.5+.12),y+1.49,z+d*.24*j,d*.34,1.23,1);
    }
    p.box(x+side*(w*.5+.09),y+2.55,z,.2,.17,d+.35,oak);
    p.box(x+side*(w*.5+.08),y+3.08,z,.12,1.31,.16,cedar);
    p.box(x+side*(w*.5+.08),y+2.97,z,.14,.13,d*.51,cedar);
    for(let j=0;j<5;j++)p.box(x+side*(w*.5+.08),y+.22+j*.108,z,.12,.095,d,cedar);
    const half=(w-1.43)/2,xx=x+side*(.715+half/2);
    p.box(xx,y+1.38,front,half,2.3,.15,cream);
    shoji(p,xx,y+1.478,front+.094,half*.74,1.188);
    for(let i=0;i<5;i++)p.box(xx,base+i*.104,front+.076,half,.094,.13,i%2?cedar:oak);
    p.box(x+side*.74,y+1.36,front+.03,.153,2.38,.23,oak);
    p.box(x+side*(w*.5-.04),y+1.34,front+.45,.16,2.36,.16,cedar);
    lantern(p,x+side*1.055,y+1.953,front+.387);
  }
  p.box(x,y+1.33,z-d*.5,w,2.49,.18,cream);
  for(let i=-2;i<=2;i++)p.box(x+i*w*.236,y+1.36,z-d*.5-.045,.14,2.46,.16,oak);
  p.box(x,y+2.37,front+.15,w+.39,.21,.31,oak);
  p.box(x,y+2.49,front+.53,w+.53,.156,.17,cedar);
  p.box(x,y+1.2,front-.23,1.46,2.28,.11,'#482d35');
  for(let i=-3;i<=3;i++)p.box(x+i*.163,y+1.05,front-.161,.043,1.86,.039,'#824434');
  noren(p,x,y+2.046,front+.207,blue?'#b73732':'#237b83');
  for(let i=0;i<6;i++)p.box(x,y+.158,front+.09+i*.157,w+.55,.159,.148,i%2?'#bf7448':'#ae5a3b');
  p.box(x,y+.096,front+1.054,1.93,.164,.478,oak);
  for(const side of [-1,1])rail(p,x+side*w*.247-.84,x+side*w*.247+.84,y+.22,front+.92);
  roof(p,x,h+.029,z,w+1.43,d+1.99,blue?1.39:1.91,blue);
  // Vent, plaster collar and copper flashing.
  p.box(x+w*.265,h+1.36,z-d*.17,.67,1.37,.73,'#bd7656');
  p.box(x+w*.265,h+2.098,z-d*.17,.83,.15,.91,dark);
  p.box(x+w*.265,h+2.19,z-d*.17,.61,.14,.676,cedar);
}
function interior(p){
  p.box(11,y-.003,16.74,6.875,.051,5.62,oak);
  for(let a=0;a<3;a++)for(let b=0;b<4;b++){
    p.box(9+a*2,y+.039,15.3+b*1.14,1.944,.06,1.092,(a+b)%2?'#dbca83':'#efe0a1');
    p.box(9+a*2,y+.074,14.827+b*1.14,1.921,.014,.041,'#507052');
  }
  for(const a of [-1,1])p.box(11+a*3.115,y+.268,16.7,.19,.53,5.66,cedar);
  p.box(11,y+1.02,14.086,6.62,2.06,.14,cream);
  for(const x of [8,10,12,14])p.box(x,y+1.06,14.203,.128,2.16,.132,oak);
  for(const x of [9,13])shoji(p,x,y+1.36,14.21,1.45,.96);
  p.box(11,y+1.19,14.211,1.05,1.57,.08,'#346457');
  p.box(11,y+1.2,14.258,.86,1.18,.03,'#fff0c5');
  p.lump(11.13,y+1.376,14.28,.203,.203,.026,'#e9653a');
  for(let j=0;j<2;j++)p.tri([10.6+j*.28,y+.87,14.28],[10.87+j*.2,y+1.31-j*.11,14.29],[11.2+j*.2,y+.87,14.28],'#5d887e');
  for(let i=0;i<5;i++)p.box(9.5,y+.192+i*.138,15,1.74,.134,.856,i%2?cedar:'#b97642');
  for(const x of [8.91,10.09])p.box(x,y+.493,15,.11,.86,.96,oak);
  p.box(9.5,y+.556,15.469,.196,.208,.079,gold);
  p.box(13,y+.233,15.64,1.218,.274,2.152,oak);p.box(13,y+.433,15.64,1.16,.203,2.11,'#fff1d3');
  p.box(13,y+.556,15.91,1.195,.206,1.544,'#48969a');p.box(13,y+.635,14.878,.796,.201,.461,'#fffcdf');
  for(const x of [8.21,13.81])lantern(p,x,y+1.34,17.2,.25);
}
function beacon(p){
  const x=30,z=17;
  p.post(x,y+.243,z,1.68,.48,'#879391',.895,12);
  p.post(x,y+2.513,z,1.278,4.27,'#fff4df',.613,12);
  p.post(x,y+2.385,z,1.126,.8,red,.919,12);
  p.post(x,y+4.754,z,1.148,.316,dark,1,12);
  p.post(x,y+5.424,z,.704,1.078,'#ffdf82',1,10);
  for(let i=0;i<12;i++){
    const a=TAU*i/12,dx=Math.cos(a),dz=Math.sin(a);
    p.post(x+dx*.719,y+5.372,z+dz*.719,.052,1.001,dark);
    p.post(x+dx*1.048,y+5.128,z+dz*1.048,.036,.568,oak);
    p.rod([x+dx*1.048,y+5.417,z+dz*1.048],[x+Math.cos(a+TAU/12)*1.048,y+5.417,z+Math.sin(a+TAU/12)*1.048],.038,dark);
  }
  p.post(x,y+6.346,z,1.093,.884,red,.094,12);p.post(x,y+6.984,z,.066,.682,dark);
  p.lump(x,y+7.337,z,.139,.14,.139,gold);
  for(let i=0;i<3;i++)p.box(x,y+1.19+i*1.348,z+1.18-i*.15,.387,.61,.183,'#345064');
}
function farm(p){
  for(const x of [23.5,28.5]){
    p.box(x,y+.104,11,1.92,.219,2.974,'#8b573a');
    for(const a of [-1,1]){
      p.box(x+a*.953,y+.208,11,.096,.28,2.987,cedar);p.box(x,y+.211,11+a*1.451,1.91,.27,.088,cedar);
    }
    for(let j=0;j<4;j++)for(let k of [-1,1]){
      const u=x+k*.458,z=10+j*.65;
      p.lump(u,y+.271,z,.28,.12,.276,'#663e39');
      for(let i=0;i<4;i++)p.lump(u+Math.cos(i*1.57)*.128,y+.449,z+Math.sin(i*1.57)*.128,.168,.22,.179,i%2?'#81be50':'#429655',i,0);
    }
  }
  rail(p,22.54,25.06,y,13.755);rail(p,27.3,29.82,y,13.755);
}
function bridge(p,map,x,z){
  const wet=(x,z)=>tileAt(map,x,z).kind==='water',along=tileAt(map,x-1,z).kind==='bridge'||tileAt(map,x+1,z).kind==='bridge'||(wet(x,z+1)&&wet(x,z-1));
  const draw=(u,h,v,w,b,d,c)=>p.box(x+(along?u:v),h,z+(along?v:u),along?w:d,b,along?d:w,c);
  const arch=along&&z===22?Math.max(0,.182-.111*Math.abs(x-20)):0;
  for(let i=0;i<5;i++)draw(i*.2-.4,y+.012+arch,0,.195,.117,1.23,i%2?'#d88357':'#c67744');
  for(const s of [-1,1]){
    if(!wet(x+(along?0:s),z+(along?s:0)))continue;
    draw(0,y-.132+arch,.542*s,1.008,.272,.161,oak);
    draw(0,y+.414+arch,.557*s,.133,.899,.137,red);
    draw(0,y+.838+arch,.557*s,.183,.083,.187,dark);
    draw(0,y+.926+arch,.557*s,.109,.099,.113,gold);
    for(const k of [.34,.652])draw(0,y+k+arch,.557*s,1.018,.107,.115,red);
    for(const i of [-1,1])draw(i*.294,y+.474+arch,.557*s,.049,.369,.072,'#b83824');
    draw(0,.238,.557*s,.152,.72,.162,oak);
  }
}
export function architecture(map,material){
  const p=new Paint(),shell=new Paint(),inside=new Paint();
  house(shell,11,16.575,6.22,5.036,false);interior(inside);
  house(p,30,24.895,4.68,2.978,true);beacon(p);farm(p);
  ornament(shell,'cat',13.66,y+.24,19.74,.963,-.31);
  ornament(p,'cat',28.2,y+.24,26.91,.845,.28);
  ornament(shell,'koi',14.1,y+.24,19.14,4.68,-.245);
  ornament(p,'koi',32.21,y+.22,26.41,4.144,.12);
  for(const [x,z] of [[9.37,19.89],[28.07,18.46],[30.9,18.39],[23.43,12.32],[28.64,12.32]])ornament(p,'lamp',x,y,z,1.43);
  // The hanging rack sits at the northern edge of the square.
  for(const x of [25.18,26.82]){
    p.post(x,y+1.13,20.51,.087,2.26,cedar);p.post(x,y+.134,20.51,.204,.274,'#808f92');
  }
  p.box(26,y+2.204,20.51,2.346,.141,.157,oak);
  p.box(26,y+1.826,20.51,1.764,.084,.136,cedar);
  for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){
    const kind=tileAt(map,x,z).kind;
    if(kind==='bridge')bridge(p,map,x,z);
    if(kind==='deck'){
      for(let i=-2;i<=2;i++)p.box(x,.302,z+i*.2,1,.127,.187,i%2?'#ae5d38':'#d58d52');
      if(x===11||x===12)p.post(x+(x===11?-.425:.425),.238,z,.1,.772,oak);
    }
  }
  return {outside:p.mesh(material),shell:shell.mesh(material),inside:inside.mesh(material)};
}
