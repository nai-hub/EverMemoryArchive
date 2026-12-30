// I07: fixed harbor survey. Coordinates denote feet in a 1360 × 765 **room**,
// never a camera. Only the square, allotment and workshop share a walkable map.
const anchors = {
  terrace:[657,438], home:[676,538], beach:[884,493],
  square:[609,491], garden:[730,305], market:[351,698]
};
const friends = {
  terrace:[[545,302],[814,363],[542,467]], square:[[692,474],[496,476],[720,413]],
  garden:[[680,300],[746,349],[759,304]], market:[[412,689],[290,715],[456,657]],
  beach:[[795,524],[879,562],[724,489]]
};
export function harborLanding(place) {
  const [x,y]=anchors[place];
  return {x,y};
}
export function harborFriend(place,slot) {
  const [x,y]=friends[place][slot];
  return {x,y};
}
// An adjacent standing spot for an intentional approach. This is just a map
// coordinate. The resident host still validates the path and reach on arrival.
const meetingSpots = {
  terrace:[[489,337],[746,363],[610,467]], square:[[624,474],[564,476],[788,413]],
  garden:[[748,300],[687,321],[691,304]], market:[[344,689],[358,715],[388,657]],
  beach:[[863,524],[947,562],[656,489]]
};
export function harborMeeting(place,slot) {
  const [x,y]=meetingSpots[place][slot];
  return {x,y};
}

// Rasterize once per visited survey. Integer membership and the exact path
// check share this grid, including the transition across the open garden gate.
const surveys = {
  terrace:{
    floor:[
      ['terrace',[[15,715],[177,580],[205,518],[283,504],[410,456],[515,423],[562,386],
        [705,310],[753,256],[737,208],[696,145],[694,66],[772,29],[858,30],[793,92],
        [823,157],[916,213],[922,261],[890,337],[861,384],[799,423],[717,461],[633,506],
        [527,545],[439,581],[320,609],[267,655],[160,703],[95,741],[23,745]]],
      ['terrace',[[443,327],[565,273],[572,294],[539,310],[484,341],[365,400],[339,389]]],
      ['terrace',[[453,342],[525,314],[575,384],[529,431],[496,412]]],
      ['terrace',[[864,349],[935,335],[1139,335],[1121,382],[849,381]]],
      ['terrace',[[620,494],[683,472],[739,568],[811,619],[844,681],[812,709],[754,668],[697,603]]],
    ],
    bends:[[206,616],[313,552],[461,494],[525,425],[521,391],[498,346],[480,334],
      [562,286],[697,419],[864,364],[916,360],[831,275],[782,233],[747,145],
      [744,92],[656,493],[710,554],[781,636]]
  },
  home:{
    floor:[
      ['home',[[106,550],[161,480],[327,465],[357,489],[362,581],[567,577],[566,462],
        [706,455],[860,542],[812,583],[892,616],[480,680],[197,646],[86,631]]],
      ['home',[[703,471],[762,452],[822,475],[882,519],[876,552],[832,548],[759,519]]]
    ],
    bends:[[177,543],[298,547],[326,603],[414,620],[557,607],[601,584],[641,495],[777,528],[802,578]]
  },
  beach:{
    floor:[
      ['beach',[[282,414],[327,348],[435,219],[492,173],[545,136],[587,169],
        [701,170],[781,215],[806,256],[836,309],[797,412],[862,454],[975,418],
        [1024,426],[1037,490],[1007,565],[934,629],[814,718],[789,681],[829,594],
        [748,557],[667,523],[590,500],[664,480],[740,425],[771,324],[742,266],
        [665,225],[544,225],[459,292],[332,438]]],
      ['beach',[[225,414],[269,367],[346,389],[325,440],[458,563],[496,613],[456,744],[401,740],[425,629],[370,552]]]
    ],
    bends:[[436,716],[455,620],[378,530],[286,421],[364,342],[478,227],[542,187],
      [654,191],[739,223],[776,265],[803,318],[777,416],[782,465],[908,495],[880,568],[856,651]]
  },
  hill:{
    floor:[
      ['square',[[54,409],[136,387],[253,392],[311,343],[369,359],[401,424],[540,437],
        [616,439],[673,413],[706,372],[768,370],[796,414],[846,443],[929,430],[985,462],
        [963,538],[898,544],[753,528],[648,520],[554,529],[487,554],[414,513],
        [296,483],[253,446],[86,440]]],
      ['garden',[[667,286],[760,283],[766,332],[766,398],[705,397],[705,332],[665,321]]],
      ['market',[[451,513],[515,514],[521,606],[489,680],[467,734],
        [306,732],[224,710],[230,686],[253,681],[274,700],[366,684],[411,616]]],
    ],
    bends:[[295,400],[381,463],[474,487],[507,475],[615,473],[715,441],[738,383],
      [734,306],[895,486],[472,547],[473,596],[425,692],[349,706],[264,708]]
  }
};
const maps = new WeakMap();
function build(survey) {
  const names = [null], rows = new Uint8Array(1361*766);
  for (const [place, outline] of survey.floor) {
    const code = names.push(place)-1;
    for(let y=0;y<=765;y++) {
      const cuts=[];
      for(let i=0;i<outline.length;i++){
        const [x1,y1] = outline[i], [x2,y2] = outline[(i+1)%outline.length];
        if ((y1>y)!==(y2>y)) cuts.push(Math.ceil(x1+(x2-x1)*(y-y1)/(y2-y1)));
      }
      cuts.sort((a,b)=>a-b);
      for(let i=0;i<cuts.length;i+=2)rows.fill(code,1361*y+cuts[i],1361*y+cuts[i+1]);
    }
  }
  return {
    region:({x,y})=>x>=0 && y>=0 && x<=1360 && y<=765 ? names[rows[y*1361+x]] : null,
    bends:survey.bends.map(([x,y])=>({x,y})),speed:198,runSpeed:332
  };
}
export function harborMap(place) {
  if(!Object.hasOwn(anchors,place))throw Error('BLOCKED');
  const survey=surveys[place]??surveys.hill;
  if(!maps.has(survey))maps.set(survey,build(survey));
  return maps.get(survey);
}
