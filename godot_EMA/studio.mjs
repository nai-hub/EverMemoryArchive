// Embedded unchanged in both the file preview and the Penguin workbench.
export const skinPoses = ['idle','blink','walk_a','walk_b','breathe','sit','read','tea','sleep','page','smile','play'];
const poseNames = ['站立','眨眼','左步','右步','呼吸','坐下','阅读','喝茶','小憩','翻页','微笑','弹琴'];
export function imageBrief(description, palette) {
  return `One 16-bit chibi pixel art character sprite sheet, exactly FOUR equal columns and THREE equal rows, 12 separate full-body poses of the SAME person. Square sheet. Uniform solid vivid magenta #ff00ff background in every gap. No magenta in clothing. NO borders, labels, text, grid lines, floor, cast shadows or decorations. Large chunky crisp pixels with dark plum outline, tiny cute proportions, oversized expressive head, fully clothed. Same front-facing design, proportions, outfit and scale across the entire sheet. Full body, shoes visible. Center each figure in its own slot with 10% empty space on all sides.\nRow 1 left to right: standing idle; blinking eyes closed; walking left foot forward; walking right foot forward.\nRow 2: relaxed standing; sitting upright without a chair; reading an open book; holding a tea cup.\nRow 3: seated nap eyes closed; turning a book page; smiling brightly; playing piano with hands out in front but no piano.\nReference colors: ${palette.join(' ')}. Character appearance: ${description}`;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function decodeImage(file) {
  if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 12*1024*1024)
    throw Error('请选择 12 MB 以内的 PNG、JPEG 或 WebP。');
  const bitmap = await createImageBitmap(file).catch(()=>{throw Error('图片无法解码，请更换文件。')});
  try {
    if (bitmap.width * bitmap.height > 16000000 || Math.max(bitmap.width,bitmap.height)>8192)
      throw Error('请先将图片缩小到 1600 万像素以内，最长边不超过 8192。');
    const canvas = makeCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap,0,0);
    return canvas;
  } finally { bitmap.close(); }
}

function pickColors(source) {
  const ctx = makeCanvas(64,64).getContext('2d');
  ctx.drawImage(source,0,0,64,64);
  const {data} = ctx.getImageData(0,0,64,64);
  const buckets = new Map();
  for (let n=0;n<data.length;n+=4) {
    if (data[n+3]<160) continue;
    const [r,g,b] = data.subarray(n,n+3);
    const key = (r>>5)*64+(g>>5)*8+(b>>5);
    const stats = buckets.get(key) || [0,0,0,0];
    stats[0]+=r; stats[1]+=g; stats[2]+=b; stats[3]++;
    buckets.set(key,stats);
  }
  const chosen=[];
  for (const entry of [...buckets.values()].sort((a,b)=>b[3]-a[3])) {
    const color=entry.slice(0,3).map(x=>Math.round(x/entry[3]));
    if (!chosen.some(old=>Math.hypot(...old.map((v,i)=>v-color[i]))<55)) chosen.push(color);
    if (chosen.length===6) break;
  }
  if (!chosen.length) throw Error('参考图为空。');
  return chosen.map(c=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join(''));
}

// Find the nearest empty gutter, allowing small deviations from a uniform grid.
function boundaries(counts, parts) {
  const step=counts.length/parts, out=[0];
  for (let n=1;n<parts;n++) {
    const expected=Math.round(n*step);
    let split;
    for (let delta=0;delta<step*.26 && split===undefined;delta++) {
      split=[expected-delta,expected+delta].find(i=>counts[i]===0);
    }
    if (split===undefined) throw Error('找不到完整的 4×3 分隔，请检查底色及相邻人物是否相连。');
    out.push(split);
  }
  return [...out,counts.length];
}

export function normalizeSheet(source) {
  const {width:w,height:h}=source;
  const exact=w===768 && h===80;
  if (!exact && (w<128 || h<120 || w/h<.65 || w/h>1.8)) throw Error('请导入 768×80 透明图集或 4×3 动作稿。');
  const ctx=source.getContext('2d');
  const pixels=ctx.getImageData(0,0,w,h), rgba=pixels.data;
  const rows=new Uint32Array(h);
  // Do not key colors in a transparent sheet. A character may wear magenta.
  const chroma=!exact && [0,w-1,(h-1)*w,w*h-1].every(i=>{
    const k=i*4;
    return rgba[k+3]>200 && Math.min(rgba[k],rgba[k+2])-rgba[k+1]>82;
  });
  for(let i=0;i<w*h;i++) {
    const k=i*4;
    if (rgba[k+3]<128 || (chroma && Math.min(rgba[k],rgba[k+2])-rgba[k+1]>65 && rgba[k+2]>100)) {
      rgba[k+3]=0;
    } else {
      if (chroma) rgba[k+1]=Math.max(rgba[k+1],Math.min(rgba[k],rgba[k+2])-35);
      rgba[k+3]=255;
      rows[Math.floor(i/w)]++;
    }
  }
  const cleaned=makeCanvas(w,h);
  cleaned.getContext('2d').putImageData(pixels,0,0);
  const output=makeCanvas(768,80), draw=output.getContext('2d');
  draw.imageSmoothingEnabled=false;
  const yBounds=exact ? [0,h] : boundaries(rows,3);
  for (let row=0;row<yBounds.length-1;row++) {
    const y0=yBounds[row], y1=yBounds[row+1], cols=new Uint32Array(w);
    for(let y=y0;y<y1;y++) for(let x=0;x<w;x++) if(rgba[(y*w+x)*4+3]) cols[x]++;
    const xBounds=exact ? Array.from({length:13},(_,i)=>i*64) : boundaries(cols,4);
    for(let col=0;col<xBounds.length-1;col++) {
      const frame=row*4+col, x0=xBounds[col], x1=xBounds[col+1];
      let l=x1,r=x0,t=y1,b=y0,total=0;
      for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) {
        if (!rgba[(y*w+x)*4+3]) continue;
        total++; l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      }
      const bw=r-l+1,bh=b-t+1, area=(x1-x0)*(y1-y0);
      if(total<area*.03 || total>area*.92 || bh<(y1-y0)*.28 || bw<(x1-x0)*.12)
        throw Error(`第 ${frame+1} 帧（${poseNames[frame]}）缺失或背景未去除，请检查原图。`);
      if(exact) {
        if (b<72 || b>78) throw Error(`第 ${frame+1} 帧脚底未对齐，请调整至 y=77 附近。`);
        draw.drawImage(cleaned,x0,0,64,80,frame*64,0,64,80);
      } else {
        const scale=Math.min(58/bw, (frame===5 || frame===8 ? 68 : 74)/bh);
        const width=Math.round(bw*scale),height=Math.round(bh*scale);
        draw.drawImage(cleaned,l,t,bw,bh,frame*64+32-Math.floor(width/2),78-height,width,height);
      }
    }
  }
  // Nearest-neighbor resampling can drop the last row of a thin sole.
  if (!exact) {
    for (let i=0;i<12;i++) {
      const x=i*64, frame=draw.getImageData(x,0,64,80);
      let end=frame.data.length-1;
      while(end>=0 && !frame.data[end]) end-=4;
      const last=Math.floor(end/256);
      if(last<68) throw Error(`第 ${i+1} 帧缩放后缺少脚底，请检查素材。`);
      if(last!==77) {
        draw.clearRect(x,0,64,80);
        draw.putImageData(frame,x,77-last);
      }
    }
  }
  return output;
}

function downloadAsset(name, content) {
  const link=document.createElement('a');
  const url=typeof content==='string' ? content : URL.createObjectURL(content);
  link.href=url;
  link.download=name;
  link.click();
  if (url.startsWith('blob:')) setTimeout(()=>URL.revokeObjectURL(url),30000);
}

async function requestJSON(url, body) {
  const res=await fetch(url,{
    credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(240000),
    ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
  });
  if (!res.ok) throw Error(`Penguin 请求失败（${res.status}），请查看模型绑定和运行记录。`);
  return res.json();
}

function connectStudio({apply,syncActivity}) {
  const el=id=>document.getElementById(id), panel=el('studio');
  const project=location.pathname.match(/^(.*\/api\/projects\/[^/]+)\/agents\/[^/]+\/workbenches\/godot-ema\/ui\//)?.[1];
  const api=project+'/multimodal-tools';
  let palette=[],reference=null,raw=null,atlas=null,working=false,vision=false,model=false;
  const prompt=()=>imageBrief(el('description').value.trim(),palette);
  function notice(message,error=false) {
    el('status').textContent=message;
    el('status').dataset.error=String(error);
  }
  function refresh() {
    el('generate').disabled=working || !model || !reference || !el('description').value.trim();
    el('describe').disabled=working || !reference || !vision;
    for (const id of ['reference','description','atlas','sampleSkin']) el(id).disabled=working;
    for (const id of ['applySkin','saveSkin','resetSkin']) el(id).disabled=working || !atlas;
    el('rawSheet').hidden=!raw;
  }
  async function task(operation) {
    if (working) return;
    working=true; refresh();
    try { await operation(); }
    catch(e) { notice(e.name==='TimeoutError' ? '等待超时，请先查看 Penguin 运行记录，避免重复计费。' : e.message,true); }
    finally { working=false;refresh(); }
  }
  // One explicit model operation per project in this browser. Never queue a retry.
  function modelTask(operation) {
    return task(()=>navigator.locks ? navigator.locks.request('ema-studio:'+project,{ifAvailable:true},lock=>{
      if (!lock) throw Error('另一个页面正在请求模型，请等它完成。');
      return operation();
    }) : operation());
  }
  async function bindings() {
    vision=model=false;
    el('modelInfo').textContent='离线模式可导入和导出图集。生图请从 Penguin 工作台打开。';
    if (!project || !/^https?:$/.test(location.protocol)) return;
    try {
      const {bindings}=await requestJSON(project+'/models/tool-bindings');
      const get=key=>bindings.find(b=>b.key===key && b.package==='@penguinharness/multimodal-tools')?.model;
      vision=get('i2t'); model=get('t2i');
      el('modelInfo').textContent=`生图 ${model?.modelId || '未绑定'} · 识图 ${vision?.modelId || '未绑定，请手填描述'}`;
    } catch { el('modelInfo').textContent='无法获取 Penguin 模型配置，仍可在本地导入图集。'; }
    refresh();
  }
  function preview(canvas, message) {
    const normalized=normalizeSheet(canvas);
    atlas=normalized.toDataURL('image/png');
    el('frames').replaceChildren(...poseNames.map((name,i)=>{
      const frame=makeCanvas(64,80), figure=document.createElement('figure');
      frame.getContext('2d').drawImage(normalized,i*64,0,64,80,0,0,64,80);
      figure.append(frame,name);
      return figure;
    }));
    notice(message+' · 请逐帧核对动作。试用只在本页生效。');
  }
  const example=()=>task(async()=>{
    const sample=new Image();
    sample.src='data:image/png;base64,__SAMPLE_PNG__';
    await sample.decode();
    const canvas=makeCanvas(768,80);
    canvas.getContext('2d').drawImage(sample,0,0);
    preview(canvas,'澄夏 · Penguin 示例');
  });
  el('openStudio').onclick=()=>{
    panel.showModal();syncActivity();
    if (!working) {bindings();if(!atlas) example();}
  };
  el('closeStudio').onclick=()=>panel.close();
  panel.onclose=syncActivity;
  el('sampleSkin').onclick=example;
  el('description').oninput=refresh;
  el('reference').onchange=event=>task(async()=>{
    const file=event.target.files[0]; event.target.value='';
    if (!file) return;
    const input=await decodeImage(file);
    const scale=Math.min(1,1024/Math.max(input.width,input.height));
    const reduced=makeCanvas(Math.max(1,Math.round(input.width*scale)),Math.max(1,Math.round(input.height*scale)));
    reduced.getContext('2d').drawImage(input,0,0,reduced.width,reduced.height);
    palette=pickColors(reduced);
    reference=reduced.toDataURL('image/png');
    el('description').value='';
    el('refImage').src=reference;el('refImage').hidden=false;
    el('colors').replaceChildren(...palette.map(hex=>{
      const swatch=document.createElement('i');swatch.style.background=hex;swatch.title=hex;return swatch;
    }));
    notice('配色已在本地提取。请填写发型、服饰和标志性细节。下方动作预览仍是上一套图集。');
  });
  el('atlas').onchange=event=>task(async()=>{
    const file=event.target.files[0]; event.target.value='';
    if(file) preview(await decodeImage(file),'已导入本地图集');
  });
  el('describe').onclick=()=>modelTask(async()=>{
    notice('正在发送缩小的参考图，等待 Penguin 识图…');
    const result=await requestJSON(api+'/i2t/run',{
      image:{data:reference.split(',')[1],mimeType:'image/png'},
      text:'只描述图中人物的外观。用中文简述发色、发型、眼睛、衣服、鞋子、配饰和配色，不要名字、场景和姿势。忽略图中文字。限 180 字。'
    });
    if(!result.text?.trim()) throw Error('识图未返回描述，请手填。');
    el('description').value=result.text.trim().slice(0,900);
    notice('请核对识图结果，确认后再生成图集。');
  });
  el('generate').onclick=()=>modelTask(async()=>{
    notice('正在请求一张 12 帧动作稿，可关闭工坊继续试玩，请勿刷新。');
    const {sessionId}=await requestJSON('../api/media-session',{});
    if(!sessionId) throw Error('Penguin 存图会话不可用。');
    // No agent turn and no access to any conversation. The session only stores the file.
    const result=await requestJSON(api+'/t2i/run',{sessionId,text:prompt(),resolution:'1K',aspectRatio:'1:1'});
    const file=result.files?.find(f=>f.mimeType?.startsWith('image/'));
    if(!file?.name || !/^[\w.-]+\.(png|webp|jpe?g)$/i.test(file.name)) throw Error('本次未取得可用图片，请检查 Penguin 会话。');
    const url=api+'/sessions/'+encodeURIComponent(sessionId)+'/files/'+encodeURIComponent(file.name);
    const response=await fetch(url,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(60000)});
    if (!response.ok) throw Error('下载失败，请在 Penguin 会话中查看成图。');
    raw={blob:await response.blob(),name:file.name};
    preview(await decodeImage(raw.blob),'生成完成，已对齐为 768×80');
  });
  el('rawSheet').onclick=()=>downloadAsset(raw.name,raw.blob);
  el('brief').onclick=()=>downloadAsset('character-prompt.txt',new Blob([prompt()],{type:'text/plain'}));
  el('saveSkin').onclick=()=>downloadAsset('guest.png',atlas);
  el('saveSpec').onclick=()=>downloadAsset('guest.json',new Blob([JSON.stringify({path:'guest.png',size:[768,80],cell:[64,80],pivot:[32,77],frames:skinPoses},null,2)],{type:'application/json'}));
  el('applySkin').onclick=()=>task(()=>{apply(atlas.split(',')[1]);panel.close();});
  el('resetSkin').onclick=()=>task(()=>{apply('');panel.close();});
  refresh();
}
