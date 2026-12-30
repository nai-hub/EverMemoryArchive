(() => {
  'use strict';
  // Synthetic cutaway, in art pixels. Only the caller advances the approved segment.
  const route = [[102,126],[76,126],[60,142],[60,177],[78,195],[163,195],[192,164],[226,164],[270,164],[296,190]];
  const lengths = [0];
  route.slice(1).forEach(([x,y], i) => lengths.push(lengths[i] + Math.hypot(x-route[i][0], y-route[i][1])));
  function position(progress) {
    const distance = progress * lengths.at(-1);
    const i = lengths.findIndex((d, i) => i && d >= distance);
    const t = (distance - lengths[i-1]) / (lengths[i] - lengths[i-1]);
    return route[i-1].map((v, axis) => v + t * (route[i][axis] - v));
  }

  const canvas = (width, height) => Object.assign(document.createElement('canvas'), {width, height});
  function textures(sheet) {
    let ctx, seed = 1817;
    const rand = n => Math.floor((seed = seed * 16807 % 2147483647) / 2147483647 * n);
    function layer(x, y, w, h) {
      const image = canvas(w, h);
      ctx = image.getContext('2d');
      ctx.translate(-x, -y);
      return {image, x, y};
    }
    function box(x,y,w,h,c) { ctx.fillStyle = c; ctx.fillRect(x,y,w,h); }
    function oval(x,y,w,h,c) {
      for (let i = -h; i <= h; i++) {
        const r = Math.round(w * Math.sqrt(1 - (i/(h+.4))**2));
        box(x-r,y+i,2*r+1,1,c);
      }
    }
    const ink = '#392437', bark = '#713e3c', honey = '#eda564', gold = '#ffda87', shade = '#261e405e';
    function beam(x,y,w,h) {
      box(x,y,w,h,ink); box(x+1,y+1,w-2,h-3,bark); box(x+1,y+1,w-2,1,honey);
      box(x+1,y+2,1,h-4,'#b86a48');
    }
    function leaves(x,y,n) {
      for (let i=0; i<n; i++) {
        const a=x+rand(35)-17, b=y+rand(15)-7;
        oval(a,b,6,5,'#19464a'); oval(a,b-2,5,4,'#29715c'); oval(a-1,b-4,3,2,'#68a660');
        if (!rand(5)) { box(a,b,3,3,'#ff8567'); box(a,b,2,1,gold); }
      }
    }
    function rail(y) {
      for (let x=232; x<=412; x+=9) beam(x,y+2,5,26);
      beam(228,y+19,192,5); beam(226,y,196,7);
      for (let x=228; x<=418; x+=45) { beam(x,y-4,9,33); box(x,y-5,9,3,gold); }
    }
    // Sea and sky remain visible through the mullions and beyond the deck.
    const coast = layer(-284,-160,1024,576);
    for (const [y,c] of [[-160,'#6587ba'],[2,'#a6b3d1'],[27,'#ffb9a1'],[43,'#ffdaab'],[56,'#427798'],
      [64,'#428ead'],[91,'#359cb0'],[145,'#238d9a'],[233,'#217e91'],[269,'#246581']]) box(-284,y,1024,416-y,c);
    oval(329,39,13,13,'#fff2bf');
    for (let i=0; i<45; i++) oval(rand(1024)-284,rand(45)-1,rand(23)+4,rand(3)+1,'#ffe0bd99');
    for (let i=0; i<65; i++) oval(389+rand(110),55-rand(11),rand(19)+3,rand(8)+3,'#766e90');
    for (let i=0; i<4400; i++) {
      const x=rand(1024)-284, y=rand(360)+56;
      box(x,y,rand(11)+2,1,Math.abs(x-326)<rand(32) && y<120 ? '#ffd48d' : rand(2) ? '#b2f5e580' : '#20477144');
    }
    for (const [x,y] of [[272,34],[285,29],[290,37]]) {
      box(x-4,y,3,1,bark); box(x-1,y+1,3,1,bark); box(x+2,y,3,1,bark);
    }
    for (let i=0; i<19; i++) box(375-(i>>1),66+i,1+(i>>1),1,'#fff1cd');
    box(377,64,1,23,ink); box(363,86,23,2,bark); box(366,88,17,2,ink);
    box(18,117,403,119,ink); box(20,100,204,122,ink);
    for (let y=101; y<221; y+=10) {
      for (let x=22; x<(y<121 ? 222 : 418);) {
        const w=Math.min(36+rand(44), (x<222 ? 222 : 418)-x);
        box(x,y,w-1,9,['#b9674a','#c77550','#d78359','#bb6849'][rand(4)]); box(x,y,w-1,1,'#efac71');
        for (let i=0; i<6; i++) box(x+rand(w),y+2+rand(6),Math.min(w,rand(11)),1,'#74394145');
        x+=w;
      }
    }
    box(222,121,196,100,'#ffdb872f');
    for (let i=0; i<21; i++) {
      box(222,121+i,17-(i>>1),1,shade);
      for (let x=238; x<=418; x+=9) box(x-(i>>1),121+i,3,1,'#5e354631');
    }
    box(222,141,187,4,'#5e354631'); rail(95); beam(18,221,403,13);
    box(25,103,192,10,shade); box(26,110,10,110,shade); box(222,122,196,5,shade);
    // Two bookcases flank a sea window. The right wall is cut away at the threshold.
    for (const x of [26,157]) {
      beam(x,32,62,75); box(x+4,38,54,62,ink);
      for (let y=53; y<=99; y+=15) {
        for (let a=x+5; a<x+54; a+=4) {
          const h=7+rand(6);
          box(a,y-h,3,h,['#b65046','#60a399','#d89155','#83638a','#f5cd83'][rand(5)]);
          box(a,y-3,3,1,'#ffdc9377');
        }
        beam(x+2,y,58,5);
      }
    }
    for (const x of [86,112,130,155]) beam(x,30,5,72);
    beam(84,65,77,5); beam(82,91,81,16); beam(17,23,213,13); beam(17,34,12,190);
    beam(217,31,13,108); box(218,139,12,50,'#f6ba76'); box(220,139,2,50,bark);
    beam(212,132,21,9); leaves(34,114,19); leaves(206,114,14); leaves(402,123,22);
    for (const [d,c] of [[0,ink],[2,'#bb5445'],[4,gold],[5,'#35445c'],[10,'#548388'],[11,'#396570']])
      box(47+d,118+d,143-2*d,89-2*d,c);
    for (let x=54; x<187; x+=9) for (const y of [125,199]) {
      box(x-2,y,5,1,honey); box(x,y-2,1,5,gold);
    }
    for (let i=-25; i<=25; i++) box(118-50+2*Math.abs(i),162+i,101-4*Math.abs(i),1,'#487781');
    oval(122,161,51,10,shade); oval(124,179,23,6,shade);

    const furniture = layer(75,92,106,94);
    for (const x of [83,158]) beam(x,132,9,32);
    beam(79,113,93,33); box(81,115,89,19,'#de8951'); box(81,134,89,2,gold);
    for (const x of [82,126]) { beam(x,137,43,9); box(x+19,140,5,2,gold); }
    box(105,119,28,12,bark); box(106,118,26,11,'#fff0bf'); box(118,118,2,12,honey);
    for (let y=120; y<128; y+=3) for (const x of [108,122]) box(x,y,8,1,'#bc8d73');
    for (const x of [108,134]) beam(x,150,6,33);
    beam(106,149,36,19); box(108,150,32,12,'#ad4943'); beam(105,139,38,23);
    box(108,143,32,13,'#d16648'); box(110,144,28,2,honey); box(122,150,4,3,gold);
    oval(155,123,9,3,ink); box(153,102,4,21,bark); box(154,103,1,19,honey);
    function lamp(c) {
      for (let i=0; i<12; i++) box(149-(i>>1),98+i,13+2*(i>>1),1,c);
    }
    lamp('#347470'); box(143,110,25,2,ink); box(153,95,5,3,gold);
    const glow = layer(110,60,91,91);
    for (let r=44; r>0; r-=3) oval(155,105,r,r,'#ffad3610');
    lamp('#ffcf58'); box(144,108,23,3,'#fff6bf'); oval(155,122,14,5,'#fff79166');
    const front = layer(0,60,455,200);
    // Recessed jamb above the passage; the near post hides only the passing boots.
    beam(216,65,15,50); beam(211,108,25,8);
    beam(216,159,15,65); beam(211,156,25,8); box(217,164,3,27,honey);
    box(216,186,15,3,ink); box(218,186,11,1,gold); leaves(212,216,23);
    oval(383,181,24,5,shade); beam(371,160,23,22); beam(368,156,29,7);
    leaves(383,151,28);
    rail(197);
    for (const x of [18,49,74,252,362,390,420]) leaves(x,224+rand(10),31);
    // Bake the contact shadow and normalize the local strip's lower boot edge to row 116.
    const actor = layer(0,0,1024,128);
    for (let i=0; i<8; i++) {
      oval(i*128+64,115,19,5,shade);
      if(sheet.naturalWidth===512) ctx.drawImage(sheet,i*64,0,64,64,i*128,-4,128,128);
      else ctx.drawImage(sheet,i*128,0,128,124,i*128,[0,1,3,2][i%4],128,124);
    }
    return {coast, furniture, glow, front, actor};
  }

  window.createLayer = function (mode, root, sheet) {
    if (mode !== 'canvas' && mode !== 'dom') throw new TypeError('Unknown layer mode');
    let {coast, furniture, glow, front, actor} = textures(sheet);
    const dom = mode === 'dom';
    let stage = dom ? document.createElement('div') : canvas(1,1);
    let ctx = dom ? null : stage.getContext('2d');
    let clip = dom ? document.createElement('div') : null;
    const style = 'position:absolute;left:0;top:0;transform-origin:0 0;pointer-events:none;image-rendering:pixelated;';
    stage.style.cssText = style;
    if (dom) {
      for (const {image,x,y} of [coast,furniture,glow,front]) {
        image.style.cssText = style + `left:${x}px;top:${y}px;`;
        stage.append(image);
      }
      furniture.image.style.zIndex = glow.image.style.zIndex = '2';
      front.image.style.zIndex = '4';
      clip.style.cssText = style + 'overflow:hidden;width:64px;height:64px;';
      actor.image.style.cssText = style + 'width:512px;height:64px;';
      clip.append(actor.image); stage.append(clip);
    }
    sheet = null;
    root.append(stage);
    function draw({x,y,zoom,progress,lit}) {
      if (!root) return;
      const w=root.clientWidth, h=root.clientHeight, narrow=w<=760;
      const [u,v]=position(progress), frame=Math.floor(progress*40)%8;
      const s=zoom*Math.min(w/(narrow ? 146 : 456),h/255);
      const dx=w/2+x-(narrow ? u+6 : 228)*s, dy=h/2+y-128*s;
      if (dom) {
        stage.style.transform=`translate(${dx}px,${dy}px) scale(${s})`;
        clip.style.transform=`translate(${u-32}px,${v-58}px)`;
        actor.image.style.transform=`translateX(${-frame*64}px)`;
        clip.style.zIndex=v<183 ? '1' : '3';
        glow.image.style.visibility=lit ? 'visible' : 'hidden';
      } else {
        if (stage.width!==w || stage.height!==h) { stage.width=w; stage.height=h; ctx.imageSmoothingEnabled=false; }
        ctx.resetTransform(); ctx.clearRect(0,0,w,h); ctx.setTransform(s,0,0,s,dx,dy);
        const paint = ({image,x,y}) => ctx.drawImage(image,x,y);
        const walk = () => ctx.drawImage(actor.image,frame*128,0,128,128,u-32,v-58,64,64);
        paint(coast); if (v<183) walk();
        paint(furniture); if (lit) paint(glow);
        if (v>=183) walk(); paint(front);
      }
      return {footX:dx+u*s, footY:dy+v*s, frame};
    }
    function destroy() {
      if (!root) return;
      stage.remove(); stage.replaceChildren(); clip?.replaceChildren();
      for (const {image} of [coast,furniture,glow,front,actor]) image.width=image.height=0;
      if (!dom) stage.width=stage.height=0;
      coast = furniture = glow = front = actor = null;
      root = stage = ctx = clip = null;
    }
    return {draw,destroy};
  };
})();
