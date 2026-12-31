export function el(tag,cls,text){
  const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;
}
export function button(label,action,cls='',title=label){
  const e=el('button',cls,label);e.type='button';e.title=title;e.setAttribute('aria-label',title);
  e.addEventListener('click',action);return e;
}
export function item(id){
  const icon=el('i','ti-item');icon.style.setProperty('--u',id%8);icon.style.setProperty('--v',Math.floor(id/8));icon.ariaHidden='true';return icon;
}
export function iconButton(label,id,action,cls=''){
  const b=button(label,action,'ti-sticker '+cls);b.prepend(item(id));return b;
}
export function portrait(look){
  const icon=el('i','ti-portrait');icon.style.setProperty('--u',{sage:0,star:1,tide:2}[look]);icon.ariaHidden='true';return icon;
}
export const sites={
  home:['红瓦小屋','收纳、挂铃与插花',40],terrace:['海景露台','小屋门前的樱花小径',17],
  beach:['潮池海岸','赶海与收集贝壳',0],square:['灯塔广场','给公共架子挂风铃',8],
  market:['风铃工坊','用两枚贝壳制作风铃',5],garden:['篱笆菜园','种一朵海风花',38]
};
export const toolNames={pan:'移镜',grass:'草地',path:'小径',water:'水面',bridge:'架桥',raise:'抬高',lower:'降低',tree:'青树',sakura:'樱树',flower:'野花',stone:'岩石',erase:'清除'};
const glyphs={
  sun:'M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
  close:'m5 5 14 14M19 5 5 19',menu:'M3 6h18M3 12h18M3 18h18',plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  follow:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 1v5m0 12v5M1 12h5m12 0h5m-12 0h2',
  rotate:'M4 11a8 8 0 1 1 1 6M4 4v7h7',undo:'M9 5 3 11l6 6M3 11h12q6 0 6 8',
  eye:'M2 12q10-15 20 0Q12 27 2 12ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  map:'m2 5 7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17m6-14v17',
  flower:'M12 7C5 0 3 9 8 11c-9 0-5 11 1 5-2 9 9 7 6 0 7 6 10-5 1-5 6-2 3-11-4-4ZM14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  arrow:'M3 12h17m-6-6 6 6-6 6',star:'m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z',
  full:'M3 9V3h6M15 3h6v6M3 15v6h6m6 0h6v-6',pen:'M3 21q5-1 6-5l-2-2q-5 1-4 7ZM8 13 19 2l3 3-11 11Z',
  album:'M4 4q4-2 8 1 4-3 8-1v16q-4-2-8 1-4-3-8-1Zm8 1v16',
  bag:'M4 10q0-5 5-5h6q5 0 5 5v11H4ZM9 5q0-6 6 0M7 17h10v-5H7Z',
  chat:'M3 6q0-3 3-3h12q3 0 3 3v9q0 3-3 3h-7l-6 4 1-4q-3 0-3-3ZM7 9h10m-10 4h7',
  pan:'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12 0 4-4-4-4',
};
export function glyph(name){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');p.setAttribute('d',glyphs[name]);svg.append(p);return svg;
}
export function round(name,label,action,cls=''){
  const b=button('',action,'ti-round '+cls,label);b.append(glyph(name));return b;
}
export const itemFor=name=>name.includes('风铃')?2:name.includes('花')?39:name.includes('粉')?0:1;
