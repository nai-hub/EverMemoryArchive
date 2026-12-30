// A small original summer colour study. Render once, independently of the walk cycle.
window.summerRoom = function () {
  const plate = document.createElement('canvas');
  plate.width=960; plate.height=540;
  const c=plate.getContext('2d');
  let seed=180630;
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const n=max=>Math.floor(random()*max);
  const rect=(x,y,w,h,t)=>{c.fillStyle=t;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h));};
  function poly(t,...p){
    c.fillStyle=t; c.beginPath();
    for(let i=0;i<p.length;i+=2)c.lineTo(Math.round(p[i]),Math.round(p[i+1]));
    c.closePath();c.fill();
  }
  function band(y,h,colors){
    const g=c.createLinearGradient(0,y,0,y+h);
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));rect(0,y,960,h,g);
  }
  function puff(x,y,w,h,t){
    for(let j=-h;j<=h;j++){
      const d=Math.round(w*Math.sqrt(1-j*j/(h*h)));
      rect(x-d,y+j,2*d+1,1,t);
    }
  }
  band(0,150,['#2677cb','#40b4ec','#82dcfa','#fffae1']);
  // Cumulus: stepped sunward edges over lavender pockets of shade.
  function cloud(x,y,r){
    for(let i=0;i<22;i++){
      const u=x+(random()-.5)*r*4, v=y+n(7);
      rect(u,v,r*.45+n(17),1+n(2),'#fffcdfad');
    }
    for(let i=0;i<40;i++){
      const t=random()*3.7-1.85,k=Math.floor(r*(.12+random()*.27));
      const u=x+t*r, v=y-Math.round(r*(1-Math.abs(t)*.52)*random());
      puff(u,v,k,k,'#fffde8');
      puff(u-k*.23,v+3,k,Math.max(2,k-2),'#d4effb');
      puff(u-k*.45,v+4,k*.83|0,Math.max(2,k-4),'#b1def5');
      puff(u+k*.25,v-k*.4,k*.81|0,k*.72|0,'#ffffef');
    }
    puff(x,y,Math.round(2.3*r),6,'#e1f5fa');
  }
  cloud(433,124,77);cloud(722,131,22);cloud(857,127,64);
  for(let i=0;i<24;i++)rect(303+n(612),52+n(81),15+n(58),1,'#fffeed73');
  band(148,177,['#429edb','#007ebd','#10abc9','#40d7ce','#a9f3d9']);
  rect(0,148,960,1,'#fafff4');
  for(let x=290;x<960;x++){
    const h=Math.max(0,8+Math.sin(x*.015)*9+Math.sin(x*.062)*4+Math.cos(x*.145)*1.7+n(2));
    rect(x,149-h,1,h,'#79b8ce');
  }
  function headland(x,y,w,h,fromRight){
    for(let i=0;i<w;i++){
      const k=i/w,u=x+(fromRight?-i:i);
      const rise=(h+6*Math.sin(k*13)+2*Math.cos(i*.33))*(1-k**1.6)+n(4);
      rect(u,y-rise,1,rise,'#387f94');
      rect(u,y-rise,1,rise*.48+n(4),'#429d92');
      if(n(4)===0)puff(u,y-rise,3+n(4),3+n(3),['#539f86','#64b685','#7bc782'][n(3)]);
      rect(u,y,1,4+n(11),'#166f9c69');
    }
    rect(fromRight?x-w:x,y-1,w,2,'#ffefc0');
  }
  headland(280,175,258,65,false);headland(961,166,197,43,true);
  // A fishing village on two terraces, chimneys and sunlit windows.
  for(let i=0;i<33;i++){
    const x=302+n(185), y=123+(x-302)*.17+n(15), w=9+n(11),h=5+n(8);
    rect(x-1,y,w+2,h+1,'#426680');rect(x,y,w,h,'#f9e2b5');rect(x,y,w*.4,h,'#b9867a');
    rect(x+2,y-6,3,6,'#fff0ce');
    poly(['#cf6851','#5975a1','#ef8451'][n(3)],x-2,y+1,x+2,y-5,x+w-3,y-5,x+w+2,y+1);
    rect(x+2,y-5,w-4,1,'#ffd595');rect(x+2,y+2,2,h-3,'#435874');rect(x+w-5,y+2,3,3,'#527a92');
  }
  poly('#e6ddc4',785,162,789,119,798,119,802,162);
  rect(794,120,4,40,'#fffbdc');rect(788,132,11,7,'#d65a47');rect(791,144,3,5,'#3d6884');
  rect(784,118,19,3,'#315a71');rect(787,109,13,9,'#3d627b');rect(790,111,8,6,'#fffaaa');
  poly('#ce513f',784,110,794,101,803,110);rect(793,96,1,7,'#42436b');
  for(let i=0;i<35;i++)puff(767+n(78),162-n(6),4+n(5),3+n(3),['#398879','#60af72','#266f7c'][n(3)]);
  for(let i=0;i<2300;i++){
    const x=300+n(660), y=150+n(170),r=(y-140)/140;
    const glint=Math.abs(x-(698-(y-150)*.46))<10+n(60);
    rect(x,y,1+n(5+r*19),1+n(1+r),glint?['#fffad6da','#fffbc099','#fffeff'][n(3)]:['#b6fffa73','#d7ffff91','#01779c50','#1893b6a1'][n(4)]);
  }
  for(const [x,y,s] of [[650,78,1],[604,93,.7],[627,63,.5],[724,97,.58]]){
    poly('#356e96',x-12*s,y-5*s,x-4*s,y-4*s,x,y-1,x+5*s,y-6*s,x+13*s,y-7*s,x+6*s,y-4*s,x,y+2,x-6*s,y-2*s);
    rect(x-9*s,y-5*s,6*s,1,'#fffde9');
  }
  function sail(x,y,s){
    c.save();c.translate(x,y);c.scale(s,s);
    rect(-28,3,59,2,'#0e73a7');rect(-20,6,34,2,'#65d9d2');
    for(let i=0;i<30;i++)rect(n(32)-18,4+n(18),n(14),1,'#fafbd399');
    poly('#275276',-23,-5,25,-6,16,1,-15,1);rect(-20,-5,42,2,'#ff9966');
    rect(-6,-10,15,5,'#fffad0');rect(2,-9,6,3,'#2a6993');rect(0,-57,1,52,'#3e6783');
    poly('#fffce2',-2,-54,-4,-13,-26,-11);poly('#fde0a4',-3,-49,-4,-14,-9,-13);
    poly('#ffffeb',3,-48,20,-14,2,-12);poly('#f88555',1,-56,12,-54,1,-51);c.restore();
  }
  sail(665,218,1);sail(562,178,.39);
  for(const [x,y] of [[707,170],[684,193],[621,230],[657,213],[732,192],[597,214],[635,242]]){
    rect(x-5,y,11,1,'#ffffe8');rect(x,y-5,1,11,'#ffffe8');rect(x-1,y-1,3,3,'#fffedd');
  }
  window.paintVeranda(c);
  // Layers of sunlit leaves. Small clusters are aligned along individual twigs.
  function leaf(x,y,a,s,colors){
    const dx=Math.cos(a)*s,dy=Math.sin(a)*s;
    const mx=x+dx*.42,my=y+dy*.42;
    poly(colors[0],x,y,mx-dy*.23,my+dx*.23,x+dx,y+dy,mx+dy*.19,my-dx*.19);
    poly(colors[1],x,y,mx+dy*.19,my-dx*.19,x+dx,y+dy,mx+dy*.04,my-dx*.04);
    rect(mx,my,2,1,colors[2]);
  }
  const green=[['#134963','#26686a','#569b68'],['#136461','#489451','#8ac944'],['#3a893a','#8dc636','#deef62'],['#94bb30','#dce745','#ffffa9']];
  function spray(x,y,s){
    for(let layer=0;layer<4;layer++)for(let j=0;j<28-layer*6;j++){
      const a=random()*6.28,r=n(s);
      leaf(x+Math.cos(a)*r,y+Math.sin(a)*r*.55-layer*s*.19,a*.76+.55,s*.32+n(s*.48),green[layer]);
    }
  }
  poly('#564242',960,44,917,87,864,108,911,79,960,26);
  for(const [x,y,s] of [[949,115,44],[915,93,31],[878,104,22],[867,77,32],[821,74,22],[888,52,35],[950,47,56],[933,142,23]])spray(x,y,s);
  for(const [x,y,s] of [[943,481,64],[882,540,60],[803,543,53],[914,433,48],[955,385,41],[741,543,35]])spray(x,y,s);
  // Lacecap hydrangea: shadowed cores, periwinkle florets and tiny warm pistils.
  for(const [x,y,s] of [[934,424,31],[839,514,39],[894,495,32],[947,529,45],[780,545,23]]){
    puff(x,y,s,s-4,'#284076');
    for(let j=0;j<96;j++){
      const a=random()*6.28,r=Math.sqrt(random())*s,dx=Math.cos(a)*r,dy=Math.sin(a)*r*.86;
      const u=x+dx,v=y+dy,light=n(4)+(dy<0?1:0);
      for(let k=0;k<4;k++){
        const t=k*1.57+a;
        puff(u+Math.cos(t)*3,v+Math.sin(t)*3,3,2,['#34498f','#5666ba','#7680e5','#8bbdff','#e1e7ff'][light]);
      }
      rect(u,v,2,2,'#ffe5a0');
    }
  }
  return plate;
};
