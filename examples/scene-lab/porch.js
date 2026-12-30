// R18-18 synthetic snapshots. Timestamps select samples, never schedule a resident.
(() => {
  'use strict';
  const chair=[249,258], turn=[337,270], sill=[337,324], landing=[337,397];
  const phases = [
    [0,     '阅读',      'den',    chair,   'read'],
    [1800,  '收起书',    'den',    chair,   'idle'],
    [2300,  '绕过书桌',  'den',    chair,   'across',turn,'hall'],
    [4600,  '走向门口',  'hall',   turn,    'walk',sill,'porch'],
    [6250,  '走下台阶',  'porch',  sill,    'walk',landing,'path'],
    [8450,  '在露台停留','path',   landing, 'idle'],
    [10100, '走上台阶',  'path',   landing, 'back',sill,'hall'],
    [12300, '回到书房',  'hall',   sill,    'back',turn,'den'],
    [13950, '走向座椅',  'den',    turn,    'return',chair,'seat'],
    [16250, '落座',      'seat',   chair,   'idle'],
    [16750, '阅读',      'den',    chair,   'read']
  ];
  const duration=18500;
  const indoors = place => ['den','hall','seat'].includes(place);
  function sample(ms,playing,size) {
    const i=phases.findLastIndex(([start]) => ms>=start);
    const [start,label,place,point,pose,end,to]=phases[i];
    const age=ms-start;
    const articulated=!['idle','walk'].includes(pose);
    const assetRef=articulated ? pose : 'sage-'+size+'-'+pose;
    const sprite={x:point[0],y:point[1],size:articulated ? 192 : size,room:indoors(place)?'den':null,
      contact:'shadow-'+place};
    const actor={id:'sage',label:'缪缪',assetRef};
    if (end) {
      const travel=phases[i+1][0]-start;
      sprite.route=[point,end];
      actor.motion={from:place,to,ref:'sample-'+i,version:1,state:playing?'moving':'paused',
        progress:age/travel,remaining:(travel-age)/1000};
    } else actor.place=place;
    return {actor,sprite,label,frame:end ? Math.floor(age/95)%8 : 0,inside:indoors(place)};
  }
  const places=[['den','书房'],['hall','书房门内'],['seat','书桌前'],['porch','门阶'],['path','庭院石路'],['bend','石路南段']]
    .map(([id,label])=>({id,label}));
  const edges=phases.filter(row=>row[5]).map(row=>({from:row[2],to:row[6]}));
  edges.push({from:'path',to:'bend'});
  globalThis.emaPorch={sample,duration,places,edges};
})();
