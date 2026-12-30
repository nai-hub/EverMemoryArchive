// Local presentation only. No timer, simulation or communication. Events are
// tiny, transient descriptions of effects the resident has already received.
const clamp=x=>Math.min(1,Math.max(0,x));
const tau=2*Math.PI;
const bands={quay:[[281,440],[321,459],[789,204]],hill:[[514,410],[588,620],[161,343]],tide:[[205,304],[554,66],[758,666]]};

export function summerAir(prop,t,plate){
  for(const [i,[x,y]] of (bands[plate]??[]).entries()){
    const a=i*19+t*.75;
    const px=x+28*Math.sin(a)+14*Math.cos(2.3*a);
    const py=y+12*Math.sin(a*1.89)+2*Math.sin(a*9);
    // Pairs of small, separately jointed wings. Keep them behind the HUD
    // and do not infer the presence of any collectible from this detail.
    const w=2+3*Math.abs(Math.sin(14*a)),color=i?0xffe491:0xf5fbff;
    for(const d of [-1,1])prop(55,px+d*(w*.39),py-.6,w*1.8,10,.95,.46*d,.5,.5,color);
  }
  if(plate==='hill'||plate==='quay'){
    const [x,y]=plate==='hill'?[479,54]:[106,124];
    for(let j=0;j<7;j++){
      const f=(t*.118+j/7)%1;
      const a=(1-Math.cos(f*tau))*.43;
      const size=4+4*Math.sin(f*Math.PI);
      prop(16,x+f*210+32*Math.sin(f*4+j*5),y+f*350+10*Math.sin(j+f*24),size,size*.8,a,f*13+j);
    }
  }
}

function signals(prop,x,y,t,radius){
  for(let j=0;j<9;j++){
    const f=clamp((t-(j%3)*.08)*1.45),a=tau*j/9-.7;
    const s=Math.sin(f*Math.PI),r=radius*(1-(1-f)**2);
    const px=x+r*Math.cos(a),py=y+r*Math.sin(a)+f*f*12;
    prop(52,px,py,11*s,11*s,.93*s,a+f);
  }
}

export function responseArt(prop,{kind,icon},t,player,size){
  const {x,y}=player;
  if(kind==='water'){
    const f=clamp(t*2.5),px=x+31*f,py=y-28-35*Math.sin(Math.PI*f*.75);
    prop(31,px,py,44,44,Math.sin(t*Math.PI)**.45,.9*f);
    for(let i=0;i<23;i++){
      const a=clamp((t-.012*i-.12)*2.15);
      if(a===0||a===1)continue;
      // A parabolic stream from the lip of the pail into the planter.
      const dx=(813+20*Math.sin(3*i)-px-6)*a,dy=(283-py)*a-84*a*(1-a);
      prop(56,px+6+dx,py+dy,9,16,.84,Math.atan2(-dx,dy+84*a*a)+.24);
    }
    signals(prop,810,286,clamp((t-.38)*1.45),34);
    return;
  }
  if(kind==='hang'||kind==='install'||kind==='vase'||kind==='sow'||kind==='forage'){
    const [px,py]=({hang:[707,365],install:[575,353],vase:[401,274],sow:[811,278],forage:[941,469]})[kind];
    signals(prop,px,py,t,48);
    return;
  }
  if(icon==null)return;
  const rise=1-(1-clamp(t*4))**3;
  const py=Math.max(40,y-size*.95-26*rise);
  const r=60*(.22+.78*rise);
  const a=clamp((1-t)*4);
  prop(49,x,py,r*2,r*2,a*.85);
  prop(icon,x,py,r,r,a,.13*Math.sin(11*t));
  signals(prop,x,py,t,47);
}

// Divide overlapping 42 × 40 touch targets at the midpoint between sprites.
// Cut the transparent pointer surface only. The button still owns its own
// reference, keyboard focus, accessible name and hover label.
export function pickupTargets(finds){
  for(const a of finds){
    let top=0,right=0,bottom=0,left=0;
    for(const b of finds){
      const dx=b.x-a.x,dy=b.y-a.y;
      if(a===b||Math.abs(dx)>=42||Math.abs(dy)>=40)continue;
      if(Math.abs(dx)>=Math.abs(dy)){
        if(dx>0)right=Math.max(right,21-dx/2);
        else left=Math.max(left,21+dx/2);
      }else if(dy>0)bottom=Math.max(bottom,20-dy/2);
      else top=Math.max(top,20+dy/2);
    }
    const clip=top||right||bottom||left?'inset('+[top,right,bottom,left].join('px ')+'px)':'';
    if((a.el._clip??'')!==clip){
      a.el.style.setProperty('--pickup',clip);a.el._clip=clip;
    }
  }
}

// Pick the nearest available label position. The original coordinates stay
// on the sprite for picking and navigation. Controls take priority over art.
export function labelPoint(cx,cy,side,{width,height},reserved,poses){
  const x=Math.round(Math.max(side,Math.min(width-side,cx)));
  const y=Math.round(Math.max(24,Math.min(height-26,cy)));
  const overlaps=(r,a,b)=>a+side>r.left&&a-side<r.right&&b+19>r.top&&b-19<r.bottom;
  let best={x,y},score=Infinity;
  function column(a){
    const rows=[y,24,height-26];
    for(const r of [...reserved,...poses]){
      if(r.left<a+side&&r.right>a-side)rows.push(Math.floor(r.top)-19,Math.ceil(r.bottom)+19);
    }
    for(const b of rows){
      if(b<24||b>height-26||reserved.some(r=>overlaps(r,a,b)))continue;
      const cost=(a-x)**2*1.35+(b-y)**2+(poses.some(r=>overlaps(r,a,b))?60000:0);
      if(cost<score){best={x:a,y:b};score=cost;}
    }
  }
  column(x);
  if(score>54*54){
    for(const a of [side,width-side,width/2,x-side*1.5,x+side*1.5]){
      if(a>=side&&a<=width-side)column(Math.round(a));
    }
  }
  reserved.push({left:best.x-side,right:best.x+side,top:best.y-17,bottom:best.y+17});
  return best;
}

export function thumbstick(el,knob,on,change){
  let id=null;
  function move(e){
    if(e.pointerId!==id)return;
    const rect=el.getBoundingClientRect(),m=rect.width*.32;
    const x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2;
    const d=Math.hypot(x,y),k=Math.min(1,m/(d||1));
    knob.style.transform='translate('+Math.round(x*k)+'px,'+Math.round(y*k)+'px)';
    const dir=d<7?null:Math.abs(x)>Math.abs(y)?(x>0?'E':'W'):(y>0?'S':'N');
    change(dir,d>m*.96);
  }
  function reset(e){
    if(id===null||e&&e.pointerId!==id)return;
    id=null;knob.style.transform='';el.classList.remove('held');change(null,false);
  }
  on(el,'pointerdown',e=>{
    if(id!==null||e.button!==0)return;
    e.preventDefault();el.setPointerCapture(e.pointerId);
    id=e.pointerId;el.classList.add('held');move(e);
  });
  on(el,'pointermove',move);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])on(el,type,reset);
  return reset;
}
