// Local pilot only. One camera, one stance and one eight-pose south cycle.
(async()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const folder='../../tmp/pixel_chars/chestnut_girl/hd/summer-pilot/';
  async function load(file,w,h){
    const image=new Image();image.src=folder+file+'.png';
    await image.decode();
    if(image.naturalWidth!==w||image.naturalHeight!==h)throw Error('size');
    return image;
  }
  let base, sheets, room;
  try{
    [base,...sheets]=await Promise.all([load('design',256,256),...[256,192,128].map(s=>load('south-'+s,4*s,2*s))]);
  }catch{
    $('status').textContent='本地校样缺失或规格不符。备齐 ref1.jpg 和 S_h0、S_h1 原稿后，在仓库根目录运行 python scripts/prepare-summer-pilot.py。';
    return;
  }
  try{room=window.summerRoom();}catch{
    $('status').textContent='书房绘制失败，请核对本地 timber.js 和 bay.js。';return;
  }
  const view=$('scene'),ctx=$('actor').getContext('2d');
  const tiles=[];
  const shadow=document.createElement('canvas');shadow.width=shadow.height=256;
  const mask=shadow.getContext('2d');
  let frame=0,timer,design=false;
  function sprite(c,i,s){
    const image=sheets[$('size').selectedIndex];
    c.clearRect(0,0,s,s);
    if(design&&c===mask)c.drawImage(base,0,0,s,s);
    else c.drawImage(image,i%4*s,Math.floor(i/4)*s,s,s,0,0,s,s);
  }
  function show(i){
    frame=(i+8)%8;
    const s=Number($('size').value);
    const ratio=s/256, foot=s*15/16;
    const x=480+(design?0:[-2,-3,-2,0,2,3,2,0][frame]);
    ctx.drawImage(room,0,0);
    sprite(mask,frame,s);
    const pose=design?base:sheets[$('size').selectedIndex];
    mask.globalCompositeOperation='source-in';mask.fillStyle='#362d50';mask.fillRect(0,0,s,s);mask.globalCompositeOperation='source-over';
    // Sun from the right: projected silhouette plus the weight at the soles.
    ctx.save();ctx.translate(x,410);ctx.globalAlpha=.32;
    ctx.transform(1,0,.65,-.39,0,0);ctx.drawImage(shadow,0,0,s,s,-s/2,-foot,s,s);ctx.restore();
    ctx.fillStyle='#321e3691';ctx.beginPath();ctx.ellipse(x,409,28*ratio,5*ratio,0,0,2*Math.PI);ctx.fill();
    if(design)ctx.drawImage(pose,x-s/2,410-foot,s,s);
    else ctx.drawImage(pose,frame%4*s,Math.floor(frame/4)*s,s,s,x-s/2,410-foot,s,s);
    $('count').textContent=design?'基准':`0${frame+1} / 08`;
    $('design').setAttribute('aria-pressed',String(design));$('walk').setAttribute('aria-pressed',String(!design));
    tiles.forEach((tile,index)=>tile.setAttribute('aria-pressed',String(!design&&index===frame)));
  }
  function play(active){
    clearTimeout(timer);timer=undefined;
    if(active){
      if(design){design=false;show(frame);}
      const advance=()=>{show(frame+1);schedule();};
      const schedule=()=>{timer=setTimeout(advance,[145,105,115,95][frame%4]);};
      schedule();
    }
    $('play').textContent=active?'暂停':'播放';
  }
  function select(i){play(false);design=false;show(i);}
  function resize(){
    const s=Number($('size').value);
    tiles.forEach((tile,i)=>{
      const canvas=tile.firstElementChild;canvas.width=canvas.height=s;
      sprite(canvas.getContext('2d'),i,s);
    });
    show(frame);
  }
  for(let i=0;i<8;i++){
    const tile=document.createElement('button');
    tile.append(document.createElement('canvas'),`0${i+1}`);
    tile.setAttribute('aria-label',`第 ${i+1} 帧`);
    tile.onclick=()=>select(i);
    $('strip').append(tile);tiles.push(tile);
  }
  const center=()=>{view.scrollLeft=(view.scrollWidth-view.clientWidth)/2;};
  $('design').onclick=()=>{play(false);design=true;show(frame);};
  $('walk').onclick=()=>{select(frame);play(!matchMedia('(prefers-reduced-motion:reduce)').matches);};
  $('prev').onclick=()=>select(frame-1);
  $('next').onclick=()=>select(frame+1);
  $('play').onclick=()=>play(!timer);
  $('size').onchange=resize;
  function zoom(wide){
    view.classList.toggle('wide',wide);
    $('scale').textContent=wide?'近看':'全景';center();
  }
  $('scale').removeAttribute('aria-pressed');
  $('scale').onclick=()=>zoom(!view.classList.contains('wide'));
  addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.target.closest('select'))return;
    if(e.key==='ArrowLeft')select(frame-1);
    else if(e.key==='ArrowRight')select(frame+1);
    else if(e.key===' '&&!e.target.closest('button,a'))play(!timer);
    else return;
    e.preventDefault();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)play(false);});
  addEventListener('resize',center);
  $('status').hidden=true;$('review').hidden=false;
  resize();zoom(innerWidth>760);play(!matchMedia('(prefers-reduced-motion:reduce)').matches);
})();
