// Tidewatch figure studies. See examples/isle/CREDITS.md for the visual references.
// All volumes use the same Y-up coordinates and articulation points in Blender and in town.
import * as T from 'three';
import {costume as fitted} from './wardrobe.js';
import {Paint,TAU} from './forms.js';
const {sin,cos,PI}=Math;
export const cast={sage:'DeepSeek',star:'Claude',hero:'旅人',tide:'GPT',guest:'Gemini'};
const palettes={
  // hair root, middle, light, glint, fabric, shade, trim, eyes, bright iris
  sage:['#24295d','#37499b','#6686dd','#a1d2ff','#294582','#20244e','#76ceef','#1859b9','#64d6ff'],
  star:['#803842','#c95330','#f58b42','#ffcf86','#f8e3c9','#843534','#ec8646','#ad4120','#ffb42e'],
  tide:['#7776aa','#c8c6e9','#f6f1ff','#fffefe','#f5f2ff','#7976ac','#c7bdfa','#7651bb','#dca0ff'],
  guest:['#44358f','#7054d5','#a484fc','#72e9ff','#5d49b6','#303170','#73d4fc','#b03c83','#ffc962'],
  hero:['#502c40','#884239','#be6140','#f9a35f','#2e827d','#17445b','#ffc359','#187469','#76e8ca']
};
const cream='#fff6dc',white='#fffaf6',gold='#ffc852',ink='#34233f',skin='#ffe1ce';
const sphere=new T.SphereGeometry(1,14,10),pearl=new T.SphereGeometry(1,8,6);
const pivot={body:[0,0,0],head:[0,1.31,0],eyes:[0,1.323,.4],left:[-.123,.43,0],right:[.123,.43,0],
  sleeveL:[-.18,.87,0],sleeveR:[.18,.87,0],locks:[0,1.43,-.17],trim:[0,.674,0]};
const mix=(a,b,f)=>new T.Color(a).lerp(new T.Color(b),f);
function workshop(){
  const groups={};let p;
  function part(name){p=groups[name]??=new Paint();}
  function oval(x,y,z,w,h,d,c,r=0,yaw=0,pitch=0){
    p.add(Math.max(w,h,d)>.143?sphere:pearl,x,y,z,w,h,d,c,pitch,yaw,r,.07);
  }
  // Surface of a curved lock, braid, cuff or seam. Each ring has its own elliptical profile.
  function strand(knots,colors,side=9,detail=2){
    const curve=new T.CatmullRomCurve3(knots.map(k=>new T.Vector3(...k)),false,'catmullrom',.48);
    const n=(knots.length-1)*detail;
    let prev,axis=new T.Vector3(0,0,1);
    for(let i=0;i<=n;i++){
      const j=Math.min(knots.length-2,Math.floor(i/detail)),f=i/detail-j;
      const width=k=>T.MathUtils.lerp(knots[j][k]??knots[j][3],knots[j+1][k]??knots[j+1][3],f);
      const v=curve.getPoint(i/n),t=curve.getTangent(i/n);
      if(Math.abs(axis.dot(t))>.996)axis=new T.Vector3(0,1,0);
      const u=new T.Vector3().crossVectors(t,axis).normalize();axis.crossVectors(u,t).normalize();
      const cur=[];
      for(let q=0;q<side;q++){
        const a=q*TAU/side;
        cur.push(v.clone().addScaledVector(u,cos(a)*width(3)).addScaledVector(axis,sin(a)*width(4)).toArray());
      }
      if(prev)for(let q=0;q<side;q++){
        const k=(q+1)%side,c=typeof colors==='function'?colors(i/n,(q+.5)*TAU/side):colors;
        p.quad(prev[q],cur[q],cur[k],prev[k],c);
      }
      prev=cur;
    }
  }
  function panel(rings,c,n=32,folds=0,depth=.02,apron=false){
    function point([y,r,d=r,offset=0],a){
      const w=folds?1+depth*cos(folds*a):1;
      return [r*sin(a)*w,y+offset*cos(folds*a),d*cos(a)*w];
    }
    for(let j=1;j<rings.length;j++)for(let i=0;i<n;i++){
      const a=(i/n-.5)*(apron?1.75:TAU),b=((i+1)/n-.5)*(apron?1.75:TAU);
      p.quad(point(rings[j-1],a),point(rings[j-1],b),point(rings[j],b),point(rings[j],a),typeof c==='function'?c(j,(a+b)/2):c);
    }
  }
  function star(x,y,z,r,c,points=5,twist=0){
    const pt=i=>[x+sin(PI*i/points+twist)*r*(i%2?.45:1),y+cos(PI*i/points+twist)*r*(i%2?.45:1),z];
    for(let i=0;i<points*2;i++)p.tri(pt(i),pt(i+1),[x,y,z+r*.35],c);
  }
  function bow(x,y,z,r,c,trim=gold){
    for(const s of [-1,1]){
      oval(x+s*.48*r,y+.08*r,z,.54*r,.39*r,.22*r,c,s*.43);
      strand([[x,y,z,.12*r],[x+s*.4*r,y-r*.49,z,.26*r,.1*r],[x+s*.69*r,y-r*1.15,z-.02,.18*r,.07*r]],c,6);
    }
    oval(x,y,z+.16*r,.235*r,.26*r,.17*r,trim);
  }
  function flower(x,y,z,size,c,n=10){
    for(let i=0;i<n;i++){
      const a=i*TAU/n;oval(x+cos(a)*size*.62,y+sin(a)*size*.62,z,.41*size,.196*size,.2*size,c,a);
    }
    oval(x,y,z+size*.16,size*.399,size*.399,size*.21,'#92462e');
    oval(x-size*.09,y+size*.105,z+size*.36,.09*size,.09*size,.04*size,gold);
  }
  return {part,groups,oval,strand,panel,star,bow,flower,get paint(){return p;}};
}
function face(w,who,pal){
  const {part,oval}=w;
  part('head');
  // All features lie on the same round surface, including when seen in profile.
  const rx=.475,ry=.402,rz=.441,cy=1.408;
  const on=(x,y,d=0)=>[x,y,d+rz*Math.sqrt(Math.max(0,1-(x/rx)**2-((y-cy)/ry)**2))];
  const pt=(a,b)=>[rx*sin(a)*cos(b),cy+ry*sin(b),rz*cos(a)*cos(b)];
  const n=48,m=32;
  for(let i=0;i<n;i++)for(let j=0;j<m;j++){
    const a=TAU*i/n,b=TAU*(i+1)/n,u=(j/m-.5)*PI,v=((j+1)/m-.5)*PI;
    w.paint.quad(pt(a,u),pt(b,u),pt(b,v),pt(a,v),j<5?'#ffc2ab':skin);
  }
  function decal(x,y,width,height,color,d,r=0){
    const edge=(i,k)=>{
      const v=TAU*i/20,a=cos(v)*k*width,b=sin(v)*k*height;
      return on(x+a*cos(r)-b*sin(r),y+b*cos(r)+a*sin(r),d);
    };
    const steps=width>.049?5:2;
    for(let j=0;j<steps;j++)for(let i=0;i<20;i++){
      const f=j/steps,g=(j+1)/steps;
      const a=edge(i,g),b=edge(i+1,g),c=edge(i+1,f);
      if(j)w.paint.quad(a,b,c,edge(i,f),color);else w.paint.tri(a,b,c,color);
    }
  }
  function line(knots,c,d){
    const pp=knots.map(([x,y])=>new T.Vector3(x,y,0));
    const curve=new T.CatmullRomCurve3(pp,false,'catmullrom',.4);
    let prev;
    for(let i=0;i<=16;i++){
      const t=i/16,u=t*(knots.length-1),j=Math.min(Math.floor(u),knots.length-2);
      const r=T.MathUtils.lerp(knots[j][2],knots[j+1][2],u-j),v=curve.getPoint(t),dir=curve.getTangent(t);
      const a=on(v.x-dir.y*r,v.y+dir.x*r,d),b=on(v.x+dir.y*r,v.y-dir.x*r,d);
      if(prev)w.paint.quad(prev[0],prev[1],b,a,c);prev=[a,b];
    }
  }
  for(const s of [-1,1]){
    oval(.436*s,1.317,.013,.063,.079,.05,'#ffb6a3');
    const x=.175*s,h=1.323;
    const dot=(u,v,a,b,c,d,r=0)=>decal(x+s*u,h+v,a,b,c,d,r*s);
    dot(.088,-.099,.071,.029,'#ffb7af',.004,.08);
    for(let i=0;i<3;i++)dot(.057+i*.022,-.10,.004,.014,'#ed877f',.007,-.3);
    line([[s*.073,1.465,.002],[s*.155,1.493,.01],[s*.24,1.48,.002]],pal[0],.005);
    part('eyes');
    dot(-.002,.003,.106,.108,ink,.004,-.035);
    dot(-.005,-.004,.104,.104,'#fffcfa',.006);
    const iris=who==='guest'&&s>0?'#d37724':pal[7];
    dot(-.007,.001,.078,.102,ink,.008);
    dot(-.007,-.009,.07,.093,iris,.01);
    dot(-.007,-.054,.059,.041,pal[8],.012);
    dot(-.009,.018,.041,.064,'#291f48',.014);
    dot(-.008,-.04,.032,.026,iris,.016);
    dot(-.04*s,.052,.026,.027,white,.017);
    dot(.028*s,-.041,.013,.013,white,.018);
    dot(-.029*s,-.073,.009,.006,cream,.018);
    line([[s*.067,h+.029,.004],[s*.113,h+.098,.014],[s*.194,h+.111,.019],[s*.253,h+.085,.015],[s*.305,h+.103,.001]],ink,.021);
    line([[s*.247,h+.093,.011],[s*.273,h+.129,.001]],ink,.019);
    part('head');
  }
  if(who==='sage'||who==='guest'){
    decal(0,1.195,.048,.04,'#953c50',.005);decal(0,1.183,.034,.021,'#fe8b86',.008);
  }else line([[-.048,1.198,.004],[0,1.182,.008],[.044,1.199,.003]],'#ad5260',.009);
}
function hair(w,who,pal){
  const {part,oval,strand,flower,bow,star}=w;
  const [base,mid,lit,glint,main,deep,accent]=pal;
  const hero=who==='hero',cat=who==='guest',whale=who==='sage',sun=who==='star',snow=who==='tide';
  const shade=(t,a)=>{
    const n=sin(a);
    if(n<-.2)return base;
    if(t>.86)return mix(mid,lit,.53);
    if(n<.42)return mix(base,mid,.45);
    if(t>.48&&t<.6&&n>.8)return mix(lit,glint,.48);
    return n>.88?mix(mid,lit,.53):mid;
  };
  part('head');oval(0,1.521,-.092,.539,.486,.485,mid);
  // Separate clumps meet at the hair whorl and part above the eyebrows.
  for(let k=0;k<12;k++){
    const a=(k+.5)*TAU/12,s=sin(a),c=cos(a);
    if(c>.56)continue;
    strand([[s*.075,1.975,c*.08-.06,.07],[s*.37,1.886,c*.37-.06,.148,.106],[s*.475,1.598,c*.48-.059,.157,.114],
      [s*.483,1.321,c*.44-.039,.126,.096],[s*.404+(k%2?.053:-.05),hero?1.09:1.025,c*.369-.062,.005]],shade,9,3);
  }
  if(!hero){
    part('locks');
    for(const s of [-1,1]){
      const end=cat?.38:snow?.24:sun?.32:.298;
      for(let j=0;j<4;j++){
        const u=.162+j*.088,v=-.35+j*.083,a=.49+.093*j;
        strand([[s*u,1.656,v,.115],[s*(u+.046),1.31,v-.051,.201,.15],[s*(a-.11),.946,v,.205,.143],
          [s*(a+.022*cos(j)),.658+j*.034,v+.09,.148,.108],[s*(a-.105),end+.112+j*.064,v+.116,.099,.071],
          [s*(a+.041),end+.188+j*.08,v+.098,.002]],(t,angle)=>t>.53?mix(shade(t,angle),cat?'#f597ff':lit,Math.min(.64,(t-.53)*1.22)):shade(t,angle),9,3);
      }
      strand([[s*.44,1.38,.088,.068],[s*.51,1.07,.091,.059],[s*.662,.867,.184,.048],[s*.661,.66,.202,.025],[s*.554,.596,.2,.001]],lit,7,3);
      if(cat){oval(s*.481,1.659,-.145,.192,.185,.225,mid);oval(s*.511,1.699,-.155,.157,.156,.19,lit);}
    }
    part('head');
  }
  const off=sun?-.114:cat?.08:hero?.125:-.036;
  for(const s of [-1,1]){
    strand([[off,1.959,.03,.09],[s*.289,1.849,.255,.178,.121],[s*.444,1.612,.245,.13,.104],[s*.435,1.355,.241,.102,.083],
      [s*(hero?.395:.424),1.16,.264,hero?.002:.058],[s*.362,hero?1.153:1.007,.254,.002]],shade,11,3);
  }
  for(let i=-2;i<=2;i++){
    const x=i*.145+off*.3,s=i<0?-1:1,tip=[1.455,1.507,1.43,1.531,1.454][i+2]-(hero?.024:0);
    const end=x+s*(i===0?.068:.079),z=.455-.69*x*x;
    strand([[off+i*.035,1.97,.058,.075],[x*.77+off*.34,1.883,.29-.39*x*x,.148,.1],
      [x,1.705,z-.056,.13,.079],[x+s*.021,1.561,z,.086,.055],[end,tip,z+.012,.003]],shade,10,3);
    strand([[x-.032,1.729,z+.022,.003],[x-.023,1.702,z+.029,.019,.004],[x-.012,1.678,z+.038,.002]],glint,6);
  }
  if(whale){
    for(let i=-6;i<=6;i++){
      const a=i*.192;oval(.553*sin(a),1.532+.55*cos(a),.161,.093,.092,.085,white,-a);
      oval(.557*sin(a),1.522+.55*cos(a),.21,.067,.077,.066,'#e1e4ff',-a);
    }
    for(const s of [-1,1]){
      strand([[s*.442,1.473,.095,.094],[s*.587,1.478,.092,.075],[s*.749,1.536,.063,.002]],deep,9,3);
      strand([[s*.447,1.433,.111,.051],[s*.582,1.432,.101,.039],[s*.725,1.50,.079,.002]],white,8);
    }
    bow(.443,1.619,.324,.137,lit);star(.446,1.622,.362,.048,cream);
    part('locks');
    strand([[0,.518,-.15,.133],[.266,.346,-.414,.148],[.693,.475,-.426,.109],[.769,.654,-.387,.052]],mid,9,3);
    for(const s of [-1,1])strand([[.765,.627,-.39,.041],[.794+s*.089,.759,-.375,.084,.04],[.803+s*.159,.888,-.35,.001]],mid,10,3);
  }else if(sun){
    bow(.439,1.582,.297,.149,deep);flower(.41,1.68,.376,.133,gold,13);
    strand([[-.174,1.936,.125,.023],[-.314,2.012,.06,.02],[-.377,1.938,.091,.001]],lit);
  }else if(snow){
    for(const s of [-1,1]){
      strand([[s*.376,1.742,.055,.118],[s*.527,1.899,.078,.112],[s*.535,2.048,.082,.067],[s*.453,2.184,.073,.002]],
        (t,a)=>t>.92?base:t<.28?mid:sin(a)>.03?white:'#bbacd6',12,4);
      for(let i=0;i<3;i++)oval(s*(.528-.024*(i===2)),1.927+i*.067,.078,.103-.019*i,.019,.105-.02*i,'#b5a4c8',s*i*.083);
    }
    flower(.449,1.565,.343,.108,'#dac9f0');bow(.47,1.468,.262,.081,white,accent);
    strand([[.05,1.971,.073,.024],[-.082,2.074,.097,.029],[-.194,2.047,.103,.001]],lit);
    part('locks');for(const s of [-1,1])for(let i=0;i<3;i++)strand([[s*.261,.828,-.282,.067],[s*.617,.923-i*.112,-.166,.123,.046],[s*(.84-.052*i),1.106-i*.182,-.184,.001]],i===0?lit:mid,8,3);
  }else if(cat){
    for(const s of [-1,1]){
      strand([[s*.301,1.808,-.03,.199,.133],[s*.413,1.996,-.001,.127,.088],[s*.498,2.201,.032,.003]],mid,10,3);
      strand([[s*.329,1.873,.103,.108,.024],[s*.42,2.002,.086,.073,.019],[s*.477,2.144,.076,.001]],'#ffb4c2',8);
      for(let i=0;i<3;i++)oval(s*(.41+.024*i),1.921+i*.033,.122,.052,.022,.028,white,s*.658);
    }
    star(.399,1.698,.372,.154,gold,5,.28);star(.4,1.701,.409,.106,accent,5,.28);
    strand([[.046,1.975,.075,.04],[-.081,2.076,.079,.032],[-.171,2.053,.085,.001]],lit);
    part('locks');strand([[-.087,.479,-.3,.06],[-.495,.275,-.35,.069],[-.773,.409,-.343,.068],[-.79,.641,-.308,.071],[-.689,.734,-.304,.012]],mid,8,4);
  }else{
    oval(-.023,1.967,-.057,.586,.221,.54,'#21605f',.105);
    oval(-.046,2.043,-.087,.574,.182,.5,main,.104);
    oval(0,2.213,-.086,.055,.047,.05,deep);
    oval(0,1.863,.299,.515,.065,.252,'#1a5058',.04);
    oval(0,1.876,.306,.503,.049,.247,main,.04);
    star(.299,1.996,.415,.083,gold,4);
    strand([[.288,1.997,.419,.014],[.396,2.057,.311,.043,.021],[.427,2.186,.225,.001]],cream,7,3);
  }
}
function costume(w,who,pal){
  const {part,oval,strand,panel,star,bow}=w;
  const [base,mid,lit,,main,deep,accent]=pal;
  const hero=who==='hero',cat=who==='guest',whale=who==='sage',sun=who==='star',snow=who==='tide';
  part('body');
  oval(0,.97,0,.105,.131,.105,skin);
  panel([[.5,.204,.17],[.689,.169,.129],[.838,.223,.164],[.941,.127,.116]],main);
  if(hero){
    oval(0,.478,0,.231,.15,.17,deep);
    panel([[.431,.27,.218],[.507,.281,.207],[.738,.209,.151],[.862,.207,.161]],main,24,10,.014);
    panel([[.444,.275,.22],[.477,.28,.215]],'#ecaa53');
    for(let i=0;i<3;i++)oval(.004,.521+i*.119,.206-i*.019,.022,.022,.02,gold);
    strand([[-.161,.868,.089,.038],[0,.711,.178,.039],[.216,.497,.151,.041]],'#7d4233',8);
    w.paint.box(.222,.472,.113,.253,.221,.204,'#683436',0,.18,-.145);
    w.paint.box(.222,.502,.137,.264,.146,.196,'#b65935',0,.18,-.145);
    oval(.23,.466,.241,.043,.033,.015,gold);
    oval(0,.886,.026,.269,.099,.207,'#ef613a',.051);
    oval(0,.94,.023,.23,.071,.202,'#ff9550',-.078);
    strand([[-.113,.924,-.119,.063],[-.31,.876,-.162,.11,.033],[-.47,.91,-.144,.06,.024],[-.537,.967,-.129,.014]],'#fd8145',7,2);
  }else{
    part('trim');
    const hem=sun?.29:cat?.365:.319;
    const mat=(j,a)=>j===1?deep:j===2?white:j===3?accent:j===4?main:mix(main,deep,.16+.12*cos(a*14));
    panel([[hem,.416,.348,.018],[hem+.034,.443,.359,.016],[hem+.079,.439,.352,.014],[hem+.098,.43,.343,.011],
      [.551,.357,.284,.004],[.695,.181,.144]],mat,56,14,.04);
    panel([[hem+.037,.407,.332,.018],[hem+.121,.315,.279],[.578,.159,.154]],deep,42,14,.04);
    if(whale||sun){
      panel([[hem+.13,.432,.351,.007],[hem+.154,.42,.343,.007],[.566,.344,.292],[.703,.188,.161]],
        (j,a)=>j===1?cream:mix(white,'#ccb9dc',.07+.08*cos(a*10)),24,10,.028,true);
      for(let i=-3;i<=3;i++)oval(sin(i*.265)*.423,hem+.134,.344*cos(i*.265),.043,.033,.029,white);
      if(whale){oval(0,.524,.324,.058,.038,.026,mid);oval(.052,.545,.322,.033,.014,.013,mid,.58);}
    }
    if(cat||snow)for(let i=-3;i<=3;i++){
      const a=.427*i;star(.406*sin(a),hem+.134,.34*cos(a)+.012,.031,i%2?gold:white,4);
    }
    part('body');panel([[.627,.224,.182],[.682,.197,.166]],deep);
    for(const s of [-1,1]){
      oval(.085*s,.869,.13,.136,.067,.044,white,s*.413);
      oval(.099*s,.782,.149,.064,.114,.03,snow?'#e1d5ff':white,s*.14);
    }
    bow(0,.815,.211,.109,cat?accent:deep,gold);bow(0,.65,-.144,.225,accent,main);
    if(sun){
      w.paint.box(-.012,.733,.249,.272,.305,.066,'#763535',.079,0,.16);
      w.paint.box(-.012,.733,.285,.246,.284,.018,gold,.079,0,.16);
      w.paint.box(-.012,.733,.297,.221,.262,.018,'#803b30',.079,0,.16);star(-.012,.741,.308,.065,gold,4,.15);
    }
    if(snow)star(0,.591,.265,.06,'#9c88c3',6);
  }
  for(const s of [-1,1]){
    part(s<0?'left':'right');
    const x=s*.124;
    oval(x,.327,0,.089,.169,.09,hero?'#47425b':skin);
    oval(x,.2,.007,.083,.146,.088,hero?'#494563':white);
    oval(x,.274,0,.091,.042,.091,hero?'#343b51':accent);
    oval(x,.075,.038,.106,.075,.158,hero?ink:deep);
    oval(x,.104,.052,.102,.078,.149,hero?'#914139':main);
    oval(x,.129,.122,.089,.028,.057,hero?accent:white);
    oval(x,.162,.11,.026,.021,.016,gold);
    part(s<0?'sleeveL':'sleeveR');
    const sleeve=sun||cat?white:main;
    const hand=sun?[.111*s,.706,.329]:hero?[s*.283,.572,.087]:cat&&s>0?[.398,.998,.251]:[s*.408,.777,.198];
    const elbow=[s*(sun?.263:hero?.251:.308),sun?.651:hero?.716:.713,.069];
    const wrist=hand.map((x,i)=>elbow[i]*.235+x*.765);
    strand([[s*.145,.866,0,.063],[s*.221,.819,.037,.107],[...elbow,.093],[...wrist,.111]],sleeve,10,2);
    oval(s*.219,.801,.026,.11,.132,.11,sleeve,s*.36);
    const border=hand.map((x,i)=>x*.86+elbow[i]*.14);
    strand([[...wrist,.112],[...border,.104]],hero?accent:deep,10);
    oval(...border,.094,.085,.088,white);
    oval(...hand,.069,.073,.066,skin);oval(hand[0]-s*.051,hand[1]+.024,hand[2]+.031,.032,.037,.031,skin);
  }
}
export function sculpt(who){
  const w=workshop(),pal=palettes[who];
  face(w,who,pal);hair(w,who,pal);costume(w,who,pal);
  return Object.entries(w.groups).map(([name,p])=>({name,p,pivot:pivot[name]}));
}
export function dollMaterial(){
  const mat=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true});
  mat.onBeforeCompile=s=>{
    s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 key=normalize(vec3(-.46,.65,.59));
      float ndl=dot(normal,key);
      float shade=.77+.15*smoothstep(-.25,.04,ndl)+.08*smoothstep(.37,.53,ndl);
      vec3 alabaster=diffuseColor.rgb*shade;
      outgoingLight=mix(outgoingLight,alabaster,.71);
      if(normal.z<.19)outgoingLight*=vec3(.80,.73,.81);
      #include <opaque_fragment>`);
  };return mat;
}
export function doll(who,material){
  const local=fitted(who);if(local)return local;
  const rig=new T.Group(),body=new T.Group(),joints={};rig.add(body);
  for(const {name,p,pivot} of sculpt(who)){
    const mesh=joints[name]=p.mesh(material,false);
    mesh.position.fromArray(pivot);mesh.geometry.translate(...pivot.map(v=>-v));body.add(mesh);
  }
  const {eyes,head,locks,trim}=joints;head.add(eyes);eyes.position.sub(head.position);
  const shadow=new T.Mesh(new T.CircleGeometry(1,28),new T.MeshBasicMaterial({transparent:true,opacity:.25,depthWrite:false,color:0x512f46}));
  shadow.geometry.rotateX(-PI/2);shadow.position.set(.046,.02,-.01);shadow.scale.set(.473,1,.32);rig.add(shadow);
  const contact=shadow.clone();contact.scale.set(.241,1,.151);contact.position.set(0,.024,.013);rig.add(contact);
  let yaw=who==='hero'?-.85:who==='sage'?.19:0;body.rotation.y=yaw;
  function update(x,y,z,heading,t,dt,pace=0,rest=false,tilt=.313){
    rig.position.set(x,y,z);if(heading!=null)yaw=heading;
    const difference=yaw-body.rotation.y;body.rotation.y+=Math.atan2(sin(difference),cos(difference))*(1-Math.exp(-dt*19));
    const step=pace?sin(t*(pace===2?15:10)):0,breath=sin(t*2.47),swing=pace===2?.59:.416;
    body.position.y=pace?Math.abs(step)*.076:.005*breath;
    body.rotation.x=pace===2?.082:0;body.rotation.z=.029*step;
    joints.left.rotation.x=step*swing;joints.right.rotation.x=-step*swing;
    const wave=who==='star'?.022:.355;
    joints.sleeveL.rotation.x=-step*wave;joints.sleeveR.rotation.x=step*wave;
    joints.sleeveL.rotation.z=-breath*.027;joints.sleeveR.rotation.z=breath*.027;
    const lift=typeof tilt==='number'?tilt:.313;
    head.rotation.x=(rest?.063:-lift)+.019*breath;head.rotation.y=.068*sin(t*.947);
    head.rotation.z=.029*sin(t*1.21)+.015*step;
    if(locks){locks.rotation.z=step*.074+sin(t*1.746)*.028;locks.rotation.x=.061+Math.abs(step)*.114;}
    if(trim){trim.rotation.z=step*.052;trim.rotation.y=.044*breath;}
    eyes.scale.y=rest?.07:T.MathUtils.clamp(Math.abs(t%4.19-3.96)*11,.085,1);
    eyes.position.z=.4+(1-eyes.scale.y)*.029;
  }
  return {rig,update,dispose(){shadow.material.dispose();shadow.geometry.dispose();for(const j of Object.values(joints))j.geometry.dispose();}};
}
