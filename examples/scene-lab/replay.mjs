// R18-16. A local, trusted fixture producer, not an API accepting arbitrary input.
import {preview} from './garden.mjs';

export function sample({moving = false, visible = true, skin, lit, reading = false} = {}) {
  const actor = {id:'resident', label:'阿澄', assetRef:'portrait'};
  if (moving && visible) actor.motion = {ref:'segment-a',version:1,from:'study',to:'terrace',
    state:'moving',progress:0.5,remaining:3};
  else if (!moving) {
    actor.place='study';
    if (reading) Object.assign(actor,{activity:'read',usingFacilityId:'chair'});
  }
  return {
    schema:'ema.scene/v1', worldInstanceId:'bay-a', runGeneration:1, permissionVersion:1,
    visualRevision:skin ? 2 : 1, clock:{rate:1,paused:false}, weather:'海风',
    watermark:{seq:3,version:1,tick:36003,generatedAt:1798588800000,complete:true},
    places:[{id:'study',label:'书房'}, ...(visible ? [{id:'terrace',label:'露台'}] : []),
      {id:'garden',label:'菜园'}],
    edges:visible ? [{from:'study',to:'terrace'},{from:'terrace',to:'garden'}] : [],
    objects:[{id:'chair',place:'study',label:'木椅',assetRef:'oak'},
      {id:'lamp',place:'study',label:'台灯',...(typeof lit==='boolean' ? {lit,assetRef:lit?'sun':'shade'} : {})},
      ...preview(undefined,{skin}).objects],
    actors:moving && !visible ? [] : [actor]
  };
}

const swatches = new Map(Object.entries({tomato:'#bb3d30','tomato-coast':'#2d7a65',
  'tomato-summer':'#e75e32',chime:'#6f95c6',oak:'#a87242',sun:'#ffbd43',shade:'#526180',portrait:'#914063'}));

// Mount handles remain with the mock host. Only the two reads cross into a consumer.
export function viewport({clear,paint, delay = async () => {}, palette = swatches}) {
  let current, request=0;
  function close() {
    current = undefined;
    request++;
    clear();
  }
  function mount(snapshot, {plugin='example', world='bay-a', registered=true, permitted=true}={}) {
    close();
    const s=structuredClone(snapshot);
    if (!registered || !permitted || !plugin || world!==s.worldInstanceId || s.schema!=='ema.scene/v1' ||
        s.watermark?.complete!==true) throw Error('unavailable');
    const session = current = {plugin};
    const live = () => { if (session!==current) throw Error('unavailable'); };
    const allowed = new Set([...s.objects,...s.actors].map(o=>o.assetRef).filter(Boolean));
    const port = Object.freeze({
      async scene(){ live(); await delay('scene'); live(); return structuredClone(s); },
      async asset(ref,revision){
        live();
        if (revision!==s.visualRevision || !allowed.has(ref)) throw Error('unavailable');
        await delay('asset');
        live();
        const color=palette.get(ref);
        return color ? {format:'swatch/v1',color} : null;
      }
    });
    return {port, async present(consumer) {
      live();
      const ticket=++request;
      const view=await consumer(port);
      live();
      if(ticket===request) paint(view);
    }};
  }
  return {mount,close};
}

export async function text(port) {
  const s=await port.scene();
  const name = id => s.places.find(p=>p.id===id).label;
  const lines = s.places.map(p=>`${p.label}：`+s.objects.filter(o=>o.place===p.id).map(o=>
    o.id==='lamp' ? `${o.label}（${o.lit==null?'未知':o.lit?'亮':'灭'}）` : o.label).join('、'));
  for(const a of s.actors){
    const m=a.motion;
    const seat=s.objects.some(o=>o.place===a.place && o.id===a.usingFacilityId);
    lines.push(`${a.label}：`+(m ? `${name(m.from)} → ${name(m.to)} ${m.progress*100}%` :
      name(a.place)+(a.activity==='read' ? seat?'（坐读）':'（阅读）':'')));
  }
  return lines.join('\n');
}

// A second, graphical consumer. Local drawing coordinates are not scene facts.
const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export async function graphic(port) {
  const s=await port.scene();
  const parts=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 240" font-size="16" fill="#183145">'];
  const label=(x,y,value)=>parts.push(`<text x="${x}" y="${y}">${escape(value)}</text>`);
  async function dot(x,y,item){
    const a=item.assetRef && await port.asset(item.assetRef,s.visualRevision);
    if(a?.format==='swatch/v1' && /^#[0-9a-f]{6}$/i.test(a.color))
      parts.push(`<circle cx="${x}" cy="${y}" r="7" fill="${a.color}"/>`);
  }
  for(const [index,p] of s.places.entries()){
    const x=20+index*232;
    parts.push(`<rect fill="#e4f3f0" x="${x}" y="18" width="218" height="140"/>`);
    label(x+14,48,p.label);
    let y=50;
    for(const o of s.objects.filter(o=>o.place===p.id)){
      y+=40;
      await dot(x+20,y-5,o);
      label(x+38,y,o.label+(o.id!=='lamp'?'':o.lit===true?' · 亮':o.lit===false?' · 灭':' · 未知'));
    }
  }
  const left=id=>s.places.findIndex(p=>p.id===id)*232+40;
  for(const a of s.actors){
    const m=a.motion;
    if(m){
      const x=left(m.from), end=left(m.to);
      parts.push(`<path d="M${x} 184 H${end}" stroke="#23666b"/>`);
      await dot(x+(end-x)*m.progress,184,a);
      label(x,220,`${a.label} · ${m.progress*100}%`);
    } else {
      const seat=s.objects.find(o=>o.id===a.usingFacilityId && o.place===a.place);
      await dot(left(a.place),185,a);
      label(left(a.place)+14,190,a.label+(a.activity==='read' ? seat?' · 坐读':' · 阅读':''));
    }
  }
  return parts.join('')+'</svg>';
}

if(import.meta.main){
  const snapshot=sample({moving:process.argv.includes('--moving'),visible:!process.argv.includes('--hidden')});
  const host=viewport({clear(){},paint:console.log});
  const {present}=host.mount(snapshot);
  await present(process.argv.includes('--svg') ? graphic : process.argv.includes('--json') ? p=>p.scene().then(s=>JSON.stringify(s,null,2)) : text);
  host.close();
}
