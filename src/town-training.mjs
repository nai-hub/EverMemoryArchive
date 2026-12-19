// P02/P03/P04/P08, I11, M04. The owner previews a draft. Only identity.save
// can apply it at creation. No model, tools, file access, or memory projection.
// Adapted from @penguinharness/use-ema 0.1.1 (ui/src/train.ts, setup / scores /
// artifacts) and packages/ema/src/training/dataset.ts at 469688e8 (identical to
// ema-beta-upstream SHA256 8f2b1714260f): target aliases, non-protagonist counts,
// scene exclusion, dialogue cleaning and consecutive speaker TurnBundles.
// ema-beta-upstream persona-toml.ts (1be5a403bd22) and unified-cli.ts
// (d0bf0100a2dc): chapter speakers, representative exemplars and WashedBundle
// v1.0. use-ema/src/services/persona-store.ts (a10060373d57) isOwnPersonaSpeaker:
// exact self / personaId matches only, no partial display-name matches.
// Keep only spoken form. Never import OS, prompts, actions as commands,
// checkpoints, scene memories, provider training or agent synchronization.
import {digest} from './runtime.mjs';

const version='town-style-2';
export const trainingSource=style=>`${version}:${digest([version,style])}`;
const invalid=()=>{throw Error('INVALID_ARGUMENT');};
const record=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const list=x=>Array.isArray(x) && x.length<=1500 ? x : invalid();
const clean=x=>typeof x==='string' && x.isWellFormed() && !x.includes('\0') ? x.trim() : invalid();
const label=x=>clean(x).normalize('NFKC').toLowerCase();
const excluded=new Set(['主角','主人公','主人','主人翁','用户','玩家','旁白','内心','内心独白','独白','系统','私密','私聊','舞台提示','对方','人类','叙述者',
  'protagonist','player','owner','user','human','system','developer','tool','narrator','narration','monologue','os','private']);
const companion=new Set(['assistant','bot','gpt','角色','助手','伴侣','ai','self','character','target','model']);
function sensitive(x) {
  return !!(x.private || x.isPrivate || x.is_private || x.hidden || x.isHScene || x.is_h_scene ||
    x.isProtagonist || x.is_protagonist || x.isInternal || x.is_internal || x.isMonologue ||
    x.visibility!=null && !['public','example','公开'].includes(x.visibility) ||
    [x.scope,x.memory_scope,x.memoryScope,x.privacy,x.type,x.channel,x.sceneId,x.scene_id,x.id,x.kind,x.speaker,x.audience]
      .some(v=>typeof v==='string' && /private|secret|hidden|internal|私密|私聊|隐私|Hシーン|^dm$|^owner[_-]only$/i.test(v)));
}

const hidden=x=>sensitive(x) || record(x.metadata) && sensitive(x.metadata);

function dialogue(value) {
  let text=clean(value);
  let start=0,end=text.length;
  while (start<end && '“「"'.includes(text[start])) start++;
  while (end>start && '”」"'.includes(text[end-1])) end--;
  text=text.slice(start,end).trim();
  if (/^(?:[（(]|[【\[](?:内心|旁白|私密|私聊|独白|private))|<\/?(?:think|os|private)\b/iu.test(text)) return '';
  return text;
}

// A bounded subset of the upstream chapters.toml export. No config sections,
// paths, imports, inline tables or multi-line expressions are interpreted.
function chapters(lines) {
  const chapters=[];
  let scene,item;
  for (const s of lines) {
    if (s.startsWith('#')) continue;
    if (s==='[[chapters]]') {
      scene=item={lines:[]};chapters.push(scene);
    } else if (s==='[[chapters.lines]]' && scene) {
      item={};scene.lines.push(item);
    } else {
      const pair=/^([a-zA-Z_]\w*)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*'|\d+|true|false)\s*(?:#.*)?$/u.exec(s);
      if (!pair || !item || pair[1] in item) invalid();
      const value=pair[2];
      item[pair[1]]=value.startsWith("'")?value.slice(1,-1):JSON.parse(value);
    }
  }
  return {chapters};
}

function decode(corpus) {
  const lines=corpus.split(/\r\n?|\n/u).map(s=>s.trim()).filter(Boolean);
  try {
    if (lines.find(s=>!s.startsWith('#'))==='[[chapters]]') return chapters(lines);
    if (/^\[/.test(corpus) && !/^\[(?:旁白|私密|私聊|内心|独白|系统|private|user|assistant)\]/iu.test(corpus)) return JSON.parse(corpus);
    if (corpus.startsWith('{')) {
      try {return JSON.parse(corpus);} catch {return list(lines).map(line=>JSON.parse(line));}
    }
  } catch {invalid();} // Never reinterpret malformed structured input as speech.
  // Never turn the middle lines of a private block into separate samples.
  const stack=[];
  const visible=list(lines).filter(line=>{
    let skip=stack.length>0;
    for (const [,closing,name] of line.matchAll(/<(\/?)(think|os|private)\s*>/giu)) {
      skip=true;
      if (!closing) stack.push(name.toLowerCase());
      else if (stack.pop()!==name.toLowerCase()) invalid();
    }
    return !skip;
  });
  if (stack.length) invalid();
  return visible;
}

// In plain text, unlabelled lines are independent examples. For labelled
// scripts, exclude unlabelled context and resolve one speaker across the script.
function plain(line) {
  const text=clean(line);
  if (/^(?:[（(]|\[(?:旁白|私密|私聊|内心|独白|系统|private)\]|【[^】]+】\s*[（(](?:内心|独白)|<think\b)/iu.test(text)) return null;
  const tag=/^(?:【([^】]{1,64})】\s*[:：]?|\[(user|assistant)\]\s*[:：]?|([\p{L}\p{N}_-]{1,32})\s*[:：])\s*([\s\S]*)$/iu.exec(text);
  return tag ? {speaker:tag[1]??tag[2]??tag[3],text:tag[4]} : {text};
}

function samples(input,personaId) {
  const outer=Array.isArray(input) && input.every(x=>record(x) && (x.lines || x.turns))
    ? {scenes:input}:Array.isArray(input)?{examples:input}:input;
  if (!record(outer) || hidden(outer)) invalid();
  const data=outer.washedDataset??outer;
  if (!record(data) || hidden(data)) invalid();
  const meta=data.metadata??{};
  if (!record(meta)) invalid();
  const targets=[outer,data,meta].flatMap(o=>[o.targetCharacter,o.target_character]).filter(x=>x!=null).map(label);
  if (new Set(targets).size>1) invalid();
  const blocked=new Set(excluded);
  for (const o of [outer,data,meta]) for (const p of [o.protagonistCharacter,o.protagonist_character]) if (p!=null) blocked.add(label(p));
  const aliases=new Set(list(data.speakerAliases??meta.speakerAliases??[]).map(label));
  const overrides=data.sceneSpeakerOverrides??meta.sceneSpeakerOverrides??{};
  if (!record(overrides) || (aliases.size || Object.keys(overrides).length) && !targets.length) invalid();
  const sceneAliases=new Map(Object.entries(overrides).map(([key,names])=>[key,new Set(list(names).map(label))]));
  const scenes=data.scenes??data.chapters;
  const groups=[],counts=new Map();
  let total=0;
  function group(rows,scene,merge=false,washed=false) {
    const entries=[];
    groups.push({entries,scene,merge});
    for (const raw of list(rows)) {
      if (++total>1500) invalid();
      const row=typeof raw==='string'?plain(raw):raw;
      if (row===null && typeof raw==='string') {entries.push(null);continue;}
      if (!record(row)) invalid();
      const role=row.role??row.from;
      // A generic assistant role is already a target slot. A named speaker
      // still has to match the resolved script identity.
      const name=row.speaker??(role!=null && targets.length?targets[0]:role);
      if (hidden(row) || row.type==='monologue' || row.kind==='monologue') continue;
      if (role!=null && (!companion.has(label(role)) || blocked.has(label(role))) ||
          row.type!=null && !['dialogue','text','message','example'].includes(row.type) ||
          row.speaker===null || row.tool_calls || row.function_call || row.toolCalls || row.functionCall) {entries.push(null);continue;}
      const speaker=name==null?'':label(name);
      if (blocked.has(speaker) || name!=null && !speaker) {entries.push(null);continue;}
      const answer=row.output??row.completion??row.reply??row.response??row.answer;
      const text=dialogue(role!=null ? row.content??row.value??row.text : answer??row.text);
      if (!text) continue;
      if (speaker) counts.set(speaker,(counts.get(speaker)??0)+1);
      entries.push({speaker,text,washed,answer:answer!=null});
    }
  }
  function turns(rows,scene) {
    for (const turn of list(rows)) {
      if (!record(turn)) invalid();
      if (hidden(turn) || turn.type==='monologue' || turn.type==='narration' ||
          turn.speaker!=null && blocked.has(label(turn.speaker)) ||
          turn.role!=null && !companion.has(label(turn.role))) continue;
      // A washed turn can contain both monologue and dialogue. Prefer typed
      // lines. For a compact export only the quoted speech is usable with OS.
      if (turn.gtActionLines!=null) group(turn.gtActionLines,scene,true,true);
      else {
        const text=clean(turn.gtActionText);
        const spoken=Array.from(text.matchAll(/「([^「」]+)」/gu),m=>m[1]);
        if (spoken.length || !turn.explicitOS && !/^[（(]/u.test(text)) {
          group([{speaker:turn.speaker,text:spoken.length?spoken.join(' '):text}],scene,true,true);
        }
      }
    }
  }
  function examples(rows) {
    for (const row of list(rows)) {
      if (record(row) && (row.messages || row.conversations)) {
        if (!hidden(row)) group(row.messages??row.conversations,groups.length);
      } else if (record(row) && (row.gtActionLines || row.gtActionText)) turns([row],null);
      else group([row],null);
    }
  }
  if (scenes!=null) {
    for (const [index,scene] of list(scenes).entries()) {
      if (!record(scene)) invalid();
      const key=scene.scene_id??scene.sceneId??scene.id??index;
      if (typeof key!=='string' && !Number.isSafeInteger(key)) invalid();
      if (hidden(scene) || hidden(outer.sceneMetadata?.[key]??{}) || hidden(data.sceneMetadata?.[key]??{})) continue;
      if (scene.turns!=null) turns(scene.turns,key);
      else group(scene.lines,key,true);
    }
  } else if (data.turns!=null) turns(data.turns,null);
  else if (data.messages || data.conversations) group(data.messages??data.conversations,null);
  else if (data.lines) group(data.lines,null,true);
  else examples(data.examples??data.samples??data.data??[data]);

  let target=targets[0];
  if (target===undefined && counts.size) {
    const ranked=[...counts].sort((a,b)=>b[1]-a[1]);
    const known=ranked.filter(([s])=>companion.has(s));
    if (personaId && counts.has(label(personaId))) target=label(personaId);
    else if (counts.has('self')) target='self';
    else if (data.chapters && counts.has('sakana')) target='sakana';
    else if (known.length===1) target=known[0][0];
    else if (ranked[0][1]!==ranked[1]?.[1]) target=ranked[0][0];
    else invalid(); // Tied speakers require targetCharacter.
  }
  if (target!==undefined && (!target || blocked.has(target))) invalid();
  if (target) aliases.add(target);
  if (personaId && target===label(personaId)) aliases.add('self');
  if (data.chapters && target==='大肥鱼') aliases.add('sakana');
  const unique=new Map();
  let duplicates=0;
  for (const {entries,scene,merge} of groups) {
    const local=scene==null?undefined:sceneAliases.get(String(scene));
    const parts=[];
    function flush() {
      if (!parts.length) return;
      const text=parts.join(' ').normalize('NFKC').replace(/\s+/gu,' ').trim();
      const key=text.toLowerCase();
      if (unique.has(key)) duplicates++;
      else unique.set(key,{text,scene});
      parts.length=0;
    }
    for (const entry of entries) {
      const selected=entry && (entry.speaker
        ? aliases.has(entry.speaker) || local?.has(entry.speaker)
        : entry.washed || entry.answer || (!target && scenes==null));
      if (selected) parts.push(entry.text);
      if (!selected || !merge) flush();
    }
    flush();
  }
  if (!unique.size) invalid();
  return {rows:[...unique.values()],duplicates,script:!!scenes || !!target || !!data.turns};
}

// Closed vocabulary only. Both the resulting profile and the preview (stored
// by town_commands for idempotency) must be safe without a prompt blacklist.
const markers=[
  ['礼貌措辞',/谢谢|多谢|您好|麻烦|劳驾|抱歉|请问|拜托|\b(?:thanks|please|sorry)\b/iu],
  ['保留判断',/也许|可能|大概|似乎|或许|不确定|说不准|好像|\b(?:maybe|perhaps)\b/iu],
  ['安慰用语',/不用急|别着急|慢慢来|没关系|别担心|辛苦了|不着急|抱抱|我在呢/u],
  ['商量语气',/要不要|可不可以|好不好|要不然|不如|可以吗|行不行|愿意吗|怎么样/u],
  ['婉拒措辞',/不太想|不方便|先不了|下次吧|恐怕不|暂时不/u],
  ['停顿',/\.{2,}|—{2,}/u],['表情符号',/\p{Extended_Pictographic}|\([^()\p{Script=Han}]{2,16}\)/u],
];
const endings=['呀','呢','啦','哦','嘛','吧','啊','哟','呐','哇','吗','嗯','哒','喔'];
function features({text}) {
  const length=[...text].length;
  const form=text.includes('?')?'问句':text.includes('!')?'感叹':'平述';
  let end=text.length;
  while (end && '.!?。~、,，'.includes(text[end-1])) end--;
  const last=text[end-1];
  const tail=endings.find(x=>x===last)??'';
  const traits=markers.filter(([,pattern])=>pattern.test(text)).map(([name])=>name);
  const pace=length<=8?'短句':length<=22?'中句':'长句';
  const stop=form==='问句'?'？':form==='感叹'?'！':text.endsWith('~')?'～':text.endsWith('...')?'……':/[。.]$/u.test(text)?'。':'';
  // The example is a masked outline of a real training turn, never a quote.
  const clauses=text.slice(0,end).split(/[,、。!?]+/u).filter(Boolean).length;
  const shape=`〔${[pace,...traits.slice(0,2),clauses>1?'分段':''].filter(Boolean).join('·')}〕${tail}${stop}`;
  return {length,form,traits,tail,shape};
}
const count=(rows,match)=>rows.filter(match).length;
const rate=(rows,form)=>count(rows,x=>x.form===form)/rows.length;
const percent=f=>Math.round(f*100);
function median(rows) {
  const sizes=rows.map(r=>r.length).sort((a,b)=>a-b);
  return (sizes[Math.floor((sizes.length-1)/2)]+sizes[Math.floor(sizes.length/2)])/2;
}
function fit(train) {
  const center=median(train);
  const question=rate(train,'问句');
  // Select one observed outline per register, favoring common forms and a
  // typical length within each. Only the training fold can supply exemplars.
  const groups=Map.groupBy(train,x=>x.form);
  const representatives=[...groups.values()].sort((a,b)=>b.length-a.length).map(group=>{
    const mid=median(group);
    const shapes=Map.groupBy(group,x=>x.shape);
    const distance=x=>Math.abs(x.length-mid)/mid + 1-shapes.get(x.shape).length/group.length;
    return group.reduce((a,b)=>distance(a)<=distance(b)?a:b);
  });
  const examples=representatives.map(x=>`${x.form} ${x.shape}`);
  const frequent=values=>values.filter(([,n])=>n>=2 && n/train.length>=0.15).sort((a,b)=>b[1]-a[1]).slice(0,3);
  const particles=frequent(endings.map(t=>[t,count(train,x=>x.tail===t)]));
  const tendencies=frequent(markers.map(([m])=>[m,count(train,x=>x.traits.includes(m))]));
  const style=[
    `创建语料的表达倾向（本地 v2，${train.length} 条${train.length<5?'，样本少，仅供弱参考':''}）。`,
    '以初始人格和当下情境为先。这些句式不构成经历、关系、承诺或行动依据。',
    `每条长度中位数 ${center} 字，问句 ${percent(question)}%，感叹 ${percent(rate(train,'感叹'))}%。`,
    particles.length?`常见句尾「${particles.map(([p])=>p).join('、')}」。`:'',
    tendencies.length?`反复出现的表达有${tendencies.map(([m,n])=>`${m}（${n} 条）`).join('、')}。`:'',
    `代表性样例（仅句式，可自由变化）${examples.join(' / ')}`,
  ].join('');
  return {style,center,question,representatives};
}

function split(rows) {
  // Deduplicate before splitting. Keep full scenes apart wherever possible.
  if (rows.length<5) return {train:rows,test:[]};
  const scenes=[...new Set(rows.map(x=>x.scene))];
  const byScene=scenes.length>1 && !scenes.includes(null);
  const held=new Set(byScene?scenes.slice(-Math.ceil(scenes.length/5)):[]);
  const train=[],test=[];
  rows.forEach((row,i)=>{
    const hold=byScene?held.has(row.scene):i%5===4;
    (hold?test:train).push(row);
  });
  return {train,test,byScene};
}

export function trainStyle(corpus,personaId) {
  if (typeof corpus!=='string' || corpus.length>24000) invalid();
  const value=clean(corpus);
  if (!value) invalid();
  const {rows,duplicates,script}=samples(decode(value),personaId);
  const {train,test,byScene}=split(rows);
  const {style,center,question,representatives}=fit(train.map(features));
  let evaluation='样本不足 5 条，未做留出评估。';
  if (test.length) {
    const unseen=test.map(features);
    const mae=unseen.reduce((sum,row)=>sum+Math.abs(row.length-center),0)/test.length;
    const difference=percent(Math.abs(rate(unseen,'问句')-question));
    const matches=count(unseen,x=>representatives.some(r=>x.form===r.form && x.shape===r.shape));
    evaluation=`按${byScene?'场景':'样例'}留出 ${test.length} 条。以训练中位数估计长度，平均绝对误差 ${mae.toFixed(1)} 字，`+
      `问句占比相差 ${difference} 个百分点。${matches} 条与代表样例的句式标记一致。`;
  }
  // Reference the reduced artifact, never hash a private field into the source.
  const source=trainingSource(style);
  const preview=[`本地语料风格训练 · ${script?'目标台词':'表达样例'} · 去重后 ${rows.length} 条（合并重复 ${duplicates} 条）· 训练 ${train.length} 条`,
    evaluation,`创建时写入的表达参考 · ${source.slice(0,version.length+13)}`,style,
    '仅统计示例表达。原文、评估样本和内心独白不会写入角色或记忆。'].join('\n');
  return {style,preview,source};
}
