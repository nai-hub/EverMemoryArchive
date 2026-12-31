import {TAU,random} from './forms.js';
const ink='#543346',bark='#804339',wood='#bd7650',light='#edb576';
const stems=['#4c8959','#296856','#7aaf44','#acc747'];
export const ornaments=Object.freeze({bench:'木长椅',fence:'篱笆',lamp:'石灯',planter:'花箱'});
export function furnish(p,type,x,y,z,side=false){
  const a=(u,h,v)=>[x+(side?v:u),y+h,z+(side?u:v)];
  const box=(u,h,v,w,b,d,c)=>p.box(...a(u,h,v),side?d:w,b,side?w:d,c);
  const seed=random(Math.floor(x*21157+z*63951));
  if(type==='bench'||type==='fence'){
    const bench=type==='bench';
    for(const s of [-1,1]){
      const u=s*(bench?.36:.42);
      box(u,.398,-.14,.094,.795,.094,bark);box(u,.814,-.14,.116,.057,.116,light);
      if(bench)box(u,.166,.14,.095,.32,.092,ink);
    }
    if(bench){
      box(0,.272,0,.91,.081,.413,bark);
      for(let j=-1;j<=1;j++)box(0,.34,j*.14,.98,.069,.129,j===0?wood:light);
    }
    for(let j=0;j<2;j++){
      const h=(bench?.55:.24)+j*(bench?.15:.33);
      box(0,h,-.085,.994,.12,.071,wood);box(0,h+.056,-.08,.992,.022,.074,light);
      for(const u of [-.36,.36])box(u,h,-.04,.031,.031,.02,ink);
    }
  }else if(type==='planter'){
    box(0,.123,0,.831,.246,.355,wood);box(0,.243,0,.926,.066,.403,bark);
    box(0,.267,0,.91,.049,.392,light);box(0,.296,0,.821,.016,.345,ink);
    for(let i=0;i<10;i++){
      const u=seed()*.813-.407,h=.33+seed()*.16,v=seed()*.29-.144;
      p.lump(...a(u,h,v),.117,.113,.106,stems[i%4],i,0);
      if(i%3===0)continue;
      for(let j=0;j<5;j++)p.lump(...a(u+Math.sin(j*TAU/5)*.052,h+.095+Math.cos(j*TAU/5)*.045,v+.07),.05,.041,.04,i%2?'#ff8290':'#fff5ca',j,0);
      p.lump(...a(u,h+.088,v+.09),.032,.034,.034,'#ffbe40');
    }
  }else if(type==='mail'){
    p.post(x,y+.41,z,.077,.815,bark);box(0,.836,0,.442,.428,.311,'#bd363b');
    box(0,1.063,0,.502,.069,.383,'#ec5741');box(0,.913,.172,.325,.051,.032,ink);
    box(0,.777,.177,.152,.024,.034,'#fff4bd');box(0,.737,.177,.024,.115,.034,'#fff4bd');
    box(0,.83,.177,.153,.023,.034,'#fff4bd');
  }else if(type==='board'){
    for(const s of [-1,1])box(.75*s,.89,0,.113,1.78,.126,bark);
    box(0,1.18,0,1.75,1.01,.149,wood);box(0,1.18,.078,1.56,.835,.05,'#f4d791');
    for(let i=-1;i<=1;i++)box(i*.45,1.19,.124,.324,.48,.032,i===1?'#ffe2ca':'#fff6da');
    box(0,1.77,0,1.98,.162,.43,'#517880');
  }else if(type==='lamp'){
    p.post(x,y+.095,z,.29,.19,'#6e6b70',.91,6);p.post(x,y+.42,z,.112,.55,'#948a78',.82,6);
    p.post(x,y+.73,z,.26,.13,'#615c64',1,6);p.post(x,y+.926,z,.176,.31,'#ffe295',1,6);
    p.post(x,y+1.155,z,.32,.19,'#688380',.42,6);p.post(x,y+1.274,z,.091,.159,'#4d595e',.74,6);
    for(const s of [-.137,.137])box(s,.916,.116,.035,.316,.045,ink);
  }
}
