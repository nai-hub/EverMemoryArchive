import {randomUUID} from 'node:crypto';
import {createGate,modelReservation,penguinPolicy} from './gate.mjs';
import {digest,id} from './runtime.mjs';
import {validateWorldPack,WORLD_PRESETS} from './world-pack.mjs';

const systemPrompt=[
  '根据用户构想设计一个可编辑的空世界。只输出一个紧凑的 WorldPack v1 JSON 对象，不要代码围栏、解释、工具调用、脚本或角色。',
  '按下面的结构创作，使用新的自定义 ID（仅英文字母、数字、下划线、点和短横线）。只写客观环境，不替居民决定行为。',
  '首地点为出生点。所有地点必须连通，connectIds 双向对应，区域 allowedNeighbors 也要互相允许。所有引用必须存在。',
  'cycleMode 可选 solar_24h、perpetual_day、perpetual_night。可按构想增删设施和物品，defs 是定义，entities 是摆放。',
  JSON.stringify({schema:'ema.world-pack/v1',id:'custom.garden',version:'1.0.0',
    meta:{name:'云庭',loreSummary:'浮空庭院，晨雾环绕。'},
    environment:{enabled:true,cycleMode:'solar_24h',weatherKinds:[]},
    regions:[{id:'sky',name:'云端',allowedNeighbors:['sky'],availableSights:[]}],sights:[],
    places:[{id:'hut',name:'小屋',regionId:'sky',sheltered:true,connectIds:['yard']},
      {id:'yard',name:'庭院',regionId:'sky',sheltered:false,connectIds:['hut']}],
    catalog:{templates:['bed'],tagGroups:{},systemFixtures:[],defs:[
      {defId:'bed',name:'床',kind:'fixture',template:'bed',tags:[],salienceTier:2,affordances:['lie_down','get_up']},
      {defId:'water',name:'清水',kind:'consumable',consumable:{kind:'water',total:3,portions:3},tags:[],salienceTier:2,affordances:[]}]},
    entities:[{id:'cot',defId:'bed',placeId:'hut'},{id:'jug',defId:'water',placeId:'hut'}],
    recipes:[],ecology:{weatherWeights:{},spawnPool:[]}}),
].join('\n');

// Pin the same public route and price for the initial quote and final permit.
function pinModel(model) {
  if (!Array.isArray(model?.thinking) || !model.thinking.length || model.thinking.length>3 ||
      !model.thinking.every(t=>['low','high','max'].includes(t))) return;
  const {id,provider,modelId,contextWindow,inputPrice,outputPrice,thinking}=model;
  const pinned={id,provider,modelId,contextWindow,inputPrice,outputPrice,thinking:Object.freeze([...thinking])};
  if (modelReservation(pinned)!==undefined) return Object.freeze(pinned);
}

// The worker returns complete assistant records or null. Never dispatch a
// tool event, extract a JSON substring, or pass unvalidated text to I11.
function draft(records) {
  const invalid={error:'INVALID_WORLD_PACK'};
  if (!Array.isArray(records) || !records.length) return invalid;
  let text='';
  for (const record of records) {
    const p=record?.payload;
    if (record?.type!=='model_msg' || p?.role!=='assistant' || p.type!=='text' || typeof p.text!=='string') return invalid;
    text+=p.text;
    if (text.length>4*1024*1024) return invalid;
  }
  try {
    const worldPack=validateWorldPack(JSON.parse(text));
    return WORLD_PRESETS.some(p=>p.id===worldPack.id) ? invalid : {worldPack};
  } catch {return invalid;}
}

// I11 owner confirmation -> one I04 root. The registry is the execution
// scope only. The application ledger accounts for the owner with no world.
export function worldDrafts({store,budget,authorized,route}) {
  const {db,tx,now,worldInstanceId,projectId,databaseId}=store;
  if (worldInstanceId!=='ema-universe-v1') throw Error('INVALID_ARGUMENT');
  const runtimeGeneration=randomUUID();
  const allowed=()=>{try {return authorized()===true;} catch {return false;}};
  tx(()=>db.exec(`CREATE TABLE IF NOT EXISTS world_draft_tasks(
    turnId TEXT PRIMARY KEY, ideaDigest TEXT NOT NULL, leaseDigest TEXT, expiresAt INTEGER NOT NULL) STRICT`));
  const lookup=db.prepare('SELECT * FROM world_draft_tasks WHERE turnId=?');
  const claim=db.prepare('INSERT INTO world_draft_tasks(turnId,ideaDigest,leaseDigest,expiresAt) VALUES(?,?,?,?)');
  const finish=db.prepare('UPDATE world_draft_tasks SET leaseDigest=NULL WHERE turnId=? AND leaseDigest=?');
  function authorize(c) {
    if (!allowed() || c.schemaVersion!==1 || c.projectId!==projectId || c.worldInstanceId!==worldInstanceId ||
        c.subjectKind!=='management' || c.subjectId!=='owner' || c.personaId!=='owner' || c.purpose!=='world_draft' ||
        c.runtimeGeneration!==runtimeGeneration || c.permissionVersion!==1 || c.rootEventId!==c.turnId) return false;
    const row=lookup.get(c.turnId);
    return row?.leaseDigest===digest(c.leaseId) && row.expiresAt===c.expiresAt && now()<row.expiresAt;
  }
  const gate=createGate({db,tx,now,worldInstanceId,policy:penguinPolicy,authorize,selectModel:c=>c.model,
    appGate:budget.forWorld(null,null,authorize)});

  async function execute({turnId,leaseId,expiresAt},idea) {
    let timer,selected;
    try {
      // Route discovery is local, but it still spends time on this lease.
      selected=await Promise.race([route?.(),new Promise(resolve=>{
        timer=setTimeout(resolve,Math.max(0,expiresAt-now()),null);
      })]);
    } finally {clearTimeout(timer);}
    if (!allowed()) return {error:'FORBIDDEN'};
    if (selected===null || now()>=expiresAt) return {error:'TIMEOUT'};
    const {generate,sdk}=selected??{},model=pinModel(selected?.model);
    if (!model || typeof generate!=='function' || typeof sdk?.userText!=='function') return {error:'CAPABILITY_UNAVAILABLE'};
    const c={schemaVersion:1,projectId,worldInstanceId,subjectKind:'management',subjectId:'owner',personaId:'owner',
      purpose:'world_draft',runtimeGeneration,permissionVersion:1,rootEventId:turnId,turnId,leaseId,expiresAt,model};
    const wire=JSON.stringify({systemPrompt,tools:[],messages:[sdk.userText(idea)],thinking:model.thinking[0],sessionId:turnId});
    const result=await gate.run(c,{kind:'text',key:'world_draft',round:1,wire},generate);
    if (!allowed()) return {error:'FORBIDDEN'};
    if (now()>=expiresAt) return {error:'TIMEOUT'};
    if (!result.ok) {
      if (result.reason.endsWith('-budget')) return {error:'BUDGET_DENIED'};
      if (['unknown','storage','meter-violation'].includes(result.reason)) return {error:'NEEDS_ATTENTION'};
      return {error:'CAPABILITY_UNAVAILABLE'};
    }
    const output=draft(result.value);
    return gate.valid({...c,attemptId:result.attemptId}) ? output : {error:'FORBIDDEN'};
  }

  return async input=>{
    if (!allowed()) return {error:'FORBIDDEN'};
    const {requestId,idea}=input??{};
    if (!id(requestId) || typeof idea!=='string' || idea.length>1000 || !idea.trim() || !idea.isWellFormed() ||
        idea.includes('\0') || [...idea].length>500 || Object.keys(input).length!==2) return {error:'INVALID_ARGUMENT'};
    const turnId=digest([databaseId,projectId,'management','owner','world_draft',requestId]);
    const ideaDigest=digest([turnId,idea]),leaseId=randomUUID(),leaseDigest=digest(leaseId);
    // Persist the claim before even resolving the model. A crashed or lost
    // response can never be reconstructed from this receipt or retried.
    let expiresAt,prior;
    try {
      prior=tx(()=>{
        const row=lookup.get(turnId);
        if (row) return row;
        expiresAt=now()+penguinPolicy.timeoutMs;
        claim.run(turnId,ideaDigest,leaseDigest,expiresAt);
      });
    } catch {return {error:'NEEDS_ATTENTION'};}
    if (prior) {
      if (prior.ideaDigest!==ideaDigest) throw Error('CONFLICT');
      return {error:'ALREADY_ACCEPTED'};
    }
    let output;
    try {output=await execute({turnId,leaseId,expiresAt},idea);}
    catch {output={error:'CAPABILITY_UNAVAILABLE'};}
    try {
      if (tx(()=>finish.run(turnId,leaseDigest)).changes!==1) return {error:'NEEDS_ATTENTION'};
    } catch {return {error:'NEEDS_ATTENTION'};}
    return output;
  };
}
