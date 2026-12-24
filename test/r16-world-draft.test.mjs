import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {applicationBudget,checkLedger,penguinPolicy} from '../src/gate.mjs';
import {openStore} from '../src/store.mjs';
import {generatePenguin,listPenguinModels} from '../src/penguin.mjs';
import {worldDrafts} from '../src/world-pack-ai.mjs';
import {validateWorldPack,WORLD_PRESETS} from '../src/world-pack.mjs';
import {orbitPack} from './r16-orbit-fixture.mjs';

const model={id:'fixture/chat',provider:'fixture',modelId:'chat',thinking:['high','max'],
  contextWindow:32768,inputPrice:1000000,outputPrice:2000000};
const message=(role,text)=>({type:'model_msg',payload:{type:'text',role,text}});
const sdk={userText:text=>message('user',text)};
const assistant=text=>message('assistant',text);
const data=JSON.stringify(orbitPack());
const reply=(value=[assistant(data)])=>({inputUnits:333,outputUnits:740,value});
const input=()=>({requestId:randomUUID(),idea:'银白色的旋转空间站'});
const duplicate={error:'ALREADY_ACCEPTED'};

function setup(t) {
  const dir=mkdtempDisposableSync(join(tmpdir(),'ema-draft-'));
  const state={allowed:true,ms:Date.now(),routes:0,requests:[],sends:0};
  const args={file:join(dir.path,'universe.sqlite'),projectId:'offline',worldInstanceId:'ema-universe-v1',clock:()=>state.ms};
  const stores=[];
  t.after(()=>{for (const s of stores) s.close();dir.remove();});
  state.generate=async r=>{
    state.requests.push(r);
    if (!r.permit(Buffer.byteLength(r.wire))) throw Error('denied');
    state.sends++;
    return reply();
  };
  state.route=async ()=>({model,sdk,generate:state.generate});
  function open() {
    const store=openStore(args),budget=applicationBudget(store);
    stores.push(store);
    const draft=worldDrafts({store,budget,authorized:()=>state.allowed,route:()=>{state.routes++;return state.route();}});
    const one=sql=>store.db.prepare(sql).get();
    return {store,budget,draft,one,verify:()=>checkLedger(store.db,store.db,null)};
  }
  return Object.assign(state,{open,folder:dir.path},open());
}

test('R16-10 · zero-world owner task uses one bounded Penguin text request, no tools and one app charge',async t=>{
  const f=setup(t),body=input();
  assert.equal(f.routes,0);
  const output=await f.draft(body);
  assert.deepEqual(output,{worldPack:orbitPack()});
  assert.ok(Object.isFrozen(output.worldPack.places[0]));
  const [r]=f.requests,wire=JSON.parse(r.wire);
  assert.deepEqual(Object.keys(wire).sort(),['messages','sessionId','systemPrompt','thinking','tools']);
  assert.deepEqual(wire.messages,[sdk.userText(body.idea)]);
  assert.deepEqual(wire.tools,[]);
  assert.equal(wire.thinking,'high');
  assert.doesNotMatch(r.wire,new RegExp(`${body.requestId}|${r.attemptId}|${f.store.databaseId}`));
  validateWorldPack(JSON.parse(wire.systemPrompt.split('\n').at(-1)));
  assert.deepEqual(r.model,model);
  assert.deepEqual([r.kind,r.route,r.maxRetries,r.fallback,r.maxOutputUnits,r.submitBefore],
    ['text','penguin',0,false,penguinPolicy.outputUnits,f.ms+penguinPolicy.timeoutMs]);
  assert.equal(r.permit(100),false);
  const a=f.one('SELECT * FROM gate_attempt'),g=f.one('SELECT * FROM universe_attempts');
  assert.deepEqual([a.kind,a.round,a.ordinal,a.state,a.eligible,a.task===a.root],['text',1,1,'settled',1,true]);
  assert.deepEqual([g.attemptId,g.worldInstanceId,g.subjectKey,g.state,g.actual],[a.id,null,'host:owner','settled',1813]);
  assert.equal(f.budget.view().spent,0.001813);
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,1);
  assert.equal(f.one('SELECT leaseDigest FROM world_draft_tasks').leaseDigest,null);
  assert.equal(f.one("SELECT count(*) n FROM sqlite_schema WHERE name IN ('people','turns','world_registry','world_clock','native_calls')").n,0);
  for (const {name} of f.store.db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
    const rows=JSON.stringify(f.store.db.prepare(`SELECT * FROM ${name}`).all());
    assert.doesNotMatch(rows,new RegExp(`${body.idea}|${body.requestId}|${orbitPack().meta.name}`));
  }
  f.verify();
});

test('R16-10 · durable claim before route lookup prevents concurrent and cold replay, rejects changed input',async t=>{
  const f=setup(t),body=input(),waiting=Promise.withResolvers();
  f.route=()=>waiting.promise;
  const first=f.draft(body);
  const other=f.open();
  assert.deepEqual(await other.draft(body),duplicate);
  await assert.rejects(other.draft({...body,idea:'新内容'}),{message:'CONFLICT'});
  waiting.resolve({model,sdk,generate:f.generate});
  assert.deepEqual(await first,{worldPack:orbitPack()});
  f.store.close();other.store.close();
  const reopened=f.open();
  assert.deepEqual(await reopened.draft(body),duplicate);
  await assert.rejects(reopened.draft({...body,idea:'换个构想'}),{message:'CONFLICT'});
  assert.deepEqual([f.routes,f.sends],[1,1]);
  reopened.verify();
});

test('R16-10 · missing capability, invalid inputs, denied owner or budget never send',async t=>{
  const f=setup(t);
  for (const body of [null,{}, {...input(),idea:' '},{...input(),idea:'水'.repeat(501)},
    {...input(),idea:'\ud800'},{...input(),subjectId:'owner'},{...input(),requestId:''}]) {
    assert.deepEqual(await f.draft(body),{error:'INVALID_ARGUMENT'});
  }
  f.allowed=false;
  assert.deepEqual(await f.draft(input()),{error:'FORBIDDEN'});
  assert.equal(f.routes,0);
  f.allowed=true;
  const route=f.route;
  f.route=()=>undefined;
  assert.deepEqual(await f.draft(input()),{error:'CAPABILITY_UNAVAILABLE'});
  f.route=()=>{throw Error('private adapter details');};
  assert.deepEqual(await f.draft(input()),{error:'CAPABILITY_UNAVAILABLE'});
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,0);
  f.route=route;
  f.budget.configure({version:0,dayCap:0});
  const body={...input(),idea:'月'.repeat(500)};
  assert.deepEqual(await f.draft(body),{error:'BUDGET_DENIED'});
  assert.equal(f.requests.length,0);
  f.budget.configure({version:1,dayCap:1});
  assert.deepEqual(await f.draft(body),duplicate);
  assert.equal(f.sends,0);
  f.verify();
});

test('R16-10 · final permit rechecks budget, authorization and expiry, and releases unsent reservations',async t=>{
  const f=setup(t);
  for (const [change,error] of [
    [()=>{f.allowed=false;},'FORBIDDEN'],
    [()=>{f.ms+=penguinPolicy.timeoutMs;},'TIMEOUT'],
    [()=>f.budget.configure({version:0,dayCap:0}),'BUDGET_DENIED'],
  ]) {
    f.allowed=true;
    let approved;
    f.generate=async r=>{
      change();
      approved=r.permit(Buffer.byteLength(r.wire));
      throw Error('denied');
    };
    assert.deepEqual(await f.draft(input()),{error});
    assert.equal(approved,false);
    assert.equal(f.budget.view().pending,0);
    f.verify();
  }
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,0);
  assert.equal(f.one("SELECT count(*) n FROM universe_attempts WHERE state='released'").n,3);
});

test('R16-10 · lost receipt stays pending without a retry, revocation after handoff discards the paid answer',async t=>{
  const f=setup(t),body=input();
  f.generate=async r=>{
    if (r.permit(8000)) f.sends++;
    throw Error('private transport details');
  };
  assert.deepEqual(await f.draft(body),{error:'NEEDS_ATTENTION'});
  assert.deepEqual(await f.draft(body),duplicate);
  assert.equal(f.budget.view().pending,(8000+1024+2*penguinPolicy.outputUnits)/1e6);
  f.store.close();
  const reopened=f.open();
  assert.deepEqual(await reopened.draft(body),duplicate);
  assert.equal(f.sends,1);
  f.generate=async r=>{
    if (r.permit(8000)) f.sends++;
    f.allowed=false;
    return reply();
  };
  assert.deepEqual(await reopened.draft(input()),{error:'FORBIDDEN'});
  assert.equal(f.sends,2);
  assert.equal(reopened.budget.view().spent,0.001813);
  assert.equal(reopened.one("SELECT eligible FROM gate_attempt WHERE state='settled'").eligible,0);
  reopened.verify();
});

test('R16-10 · only complete validated custom packs pass, replies with native calls or preset IDs are rejected',async t=>{
  const f=setup(t);
  const batches=[
    [assistant('拒绝')],[assistant('```json\n'+data+'\n```')],
    [assistant('{"name":"observe","arguments":{}}')],
    [assistant(data),{type:'model_msg',payload:{role:'assistant',type:'tool_call',name:'move'}}],
    [assistant(JSON.stringify({...orbitPack(),places:[]}))],
    ...WORLD_PRESETS.map(p=>[assistant(JSON.stringify(p))]),
  ];
  for (const value of batches) {
    f.generate=async r=>{if (r.permit(3000)) f.sends++;return reply(value);};
    assert.deepEqual(await f.draft(input()),{error:'INVALID_WORLD_PACK'});
  }
  assert.equal(f.sends,batches.length);
  assert.equal(f.one("SELECT count(*) n FROM gate_attempt WHERE state='settled'").n,batches.length);
  f.verify();
});

test('R16-10 · existing Penguin worker accepts the draft wire and requests its permit at final serialization',async t=>{
  const f=setup(t),body=input();
  const dir=join(f.folder,'@prismshadow/penguin-core/dist');
  mkdirSync(dir,{recursive:true});
  const options={root:f.folder,sdkPath:join(dir,'index.js'),projectId:'offline'};
  // A stand-in SDK reads its own fixture, never a project file. A data URL
  // exercises the worker fetch boundary entirely in memory, with no socket.
  writeFileSync(options.sdkPath,`
    exports.buildInfo=()=>({commit:'548102bc9f69bc0e6e525324a0e2e3f0f932c905'});
    exports.projectConfigPath=()=>__filename;
    exports.parseProjectConfigToml=()=>({});
    exports.projectConfigFromTable=()=>({models:[{provider:'fixture',model_id:'chat',context_window:32768,
      thinking_levels:['high','max'],pricing:{unit:'usd_per_mtok',cache_read:1,cache_write:1,output:2}}]});
    exports.providerConnectionShape=()=>({});
    exports.resolveEntryCredential=()=>({apiKey:true});
    exports.projectModelClient=()=>({});
    exports.modelThinkingInfo=()=>({});
    exports.groupHistoryToUniMessages=messages=>messages;
    exports.buildUniConfig=input=>input;
    exports.mapThinkingLevel=x=>x;
    exports.EventTranslator=class {
      stopped=true;
      truncatedBy=null;
      getRequestTokens(){return {cache_read:0,cache_write:333,output:740};}
      pushEvent(e){return [e];}
    };
    exports.streamProjectModel=async function*({messages,uniConfig},end) {
      if (messages.length!==1 || messages[0].payload.text!==${JSON.stringify(body.idea)} || uniConfig.tools.length ||
          uniConfig.thinking_level!=='high' || uniConfig.maxTokens!==${penguinPolicy.outputUnits}) throw Error('wire');
      await fetch('data:,offline',{method:'POST',body:JSON.stringify({messages,uniConfig,padding:' '.repeat(9000)})});
      yield ${JSON.stringify(assistant(data.slice(0,100)))};
      yield ${JSON.stringify(assistant(data.slice(100)))};
      end({status:'completed',usageByModality:{},usage:{response_tokens:740,prompt_tokens:333}});
    };
  `);
  const [selected]=await listPenguinModels(options);
  assert.deepEqual(selected,model);
  f.route=()=>({model:selected,sdk,generate:r=>generatePenguin({...options,...r})});
  assert.deepEqual(await f.draft(body),{worldPack:orbitPack()});
  const {bytes}=f.one('SELECT bytes FROM gate_handoff');
  assert.ok(bytes>9000);
  assert.equal(f.one('SELECT worst FROM universe_attempts').worst,bytes+1024+2*penguinPolicy.outputUnits);
  assert.equal(f.budget.view().spent,0.001813);
  f.verify();
});

test('R16-10 · timeout after permit keeps the hold, late meter settles without restoring the draft or allowing replay',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=setup(t),body=input(),started=Promise.withResolvers(),delayed=Promise.withResolvers();
  f.generate=async r=>{
    started.resolve(r.permit(8000));
    return delayed.promise;
  };
  const pending=f.draft(body);
  assert.equal(await started.promise,true);
  f.ms+=penguinPolicy.timeoutMs;
  t.mock.timers.tick(penguinPolicy.timeoutMs);
  assert.deepEqual(await pending,{error:'TIMEOUT'});
  assert.ok(f.budget.view().pending>0);
  assert.deepEqual(await f.draft(body),duplicate);
  delayed.resolve(reply());
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.budget.view().pending,0);
  assert.equal(f.budget.view().spent,0.001813);
  assert.equal(f.one('SELECT eligible FROM gate_attempt').eligible,0);
  assert.deepEqual(await f.draft(body),duplicate);
  assert.equal(f.routes,1);
  f.verify();
});
