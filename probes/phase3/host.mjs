import assert from 'node:assert/strict';
import { Socket } from 'node:net';
import { pathToFileURL } from 'node:url';
import { createWorld } from './world.mjs';
import { createGate, policy, ceiling } from './gate.mjs';

assert.ok(process.permission && process.cwd() === process.env.HOME, 'use pnpm probe:host');
const offline = () => { throw new Error('network disabled in fixture'); };
globalThis.fetch = Socket.prototype.connect = offline;
const sdk = await import(pathToFileURL(process.argv[2]));
const build = sdk.buildInfo();
assert.equal(build.version, '0.2.23', 'BLOCKED: unexpected SDK version');
assert.equal(build.commit, '548102bc9f69bc0e6e525324a0e2e3f0f932c905');
console.log('S-HOST', build.version, build.commit, process.version);
const binding = Object.freeze({ personaId:'alice', worldInstanceId:'demo', turnId:'turn-1',
  permissionVersion:1, runtimeGeneration:1, leaseId:'lease-1' });
const defs = ['observe','take','move'].map(name => {
  const field = {take:'itemRef',move:'destinationRef'}[name];
  return {name, description:`Fixture ${name}`, parameters:{type:'object', additionalProperties:false,
    properties:field ? { [field]: {type:'string'} } : {}, required:field ? [field] : []}};
});

function visible(result) {
  const { status, location, itemRef, destinationRef, holding } = result;
  if (status === 'observed') return { status, location, itemRef, destinationRef };
  if (status === 'committed') return { status, location, holding };
  return {status:'rejected'};
}

async function probe(mode, limit, expected) {
  const file = `${mode}.sqlite`;
  let world = createWorld(file);
  const gate = createGate(`${mode}-gate.sqlite`, limit);
  const tools = mode === 'subset' ? defs.slice(0,1) : [...defs];
  const allowed = name => tools.some(d => d.name === name);
  const steps = [], outputs = [], returns = [], events = [];
  const prose = {text:'我查看了书。', json:'{"type":"tool_call","name":"observe","arguments":{}}',
    log:'[tool log] observe()'};
  let registered, denied = 0;
  let requests = 0, received = 0, approvals = 0, lastRequest, lastResult;
  const environment = {
    async listTools() { return tools; },
    toolPermission(name) { return allowed(name) ? (name === 'observe' ? 'r' : 'rw') : undefined; },
    async *executeTool({toolCall,signal}) {
      const p = toolCall.payload;
      if (signal?.aborted || p.type !== 'tool_call' || !allowed(p.name)) throw new Error('invalid dispatch');
      const request = { ...binding, callId:p.tool_call_id, name:p.name, args:JSON.parse(p.arguments) };
      const race = p.name === 'take' ? {revoked:world.revoke, moved:world.moveBook, rotated:world.rotate}[mode] : undefined;
      const result = world.dispatch(request, race);
      lastRequest = request;
      lastResult = result;
      steps.push(result.status);
      if (mode === 'interrupt' && p.name === 'take') throw new Error('fixture: return interrupted');
      const output = JSON.stringify(visible(result));
      outputs.push([p.tool_call_id,output]);
      yield sdk.toolCallOutput({toolCallId:p.tool_call_id, output, status:'completed'});
    }
  };
  const llm = {
    async *streamGenerate({newMessages}) {
      const wire = JSON.stringify(newMessages.map(m => m.payload));
      const id = `${mode}:${++requests}`;
      const state = world.inspect();
      if (state.revoked || state.runtimeGeneration !== binding.runtimeGeneration ||
          state.permissionVersion !== binding.permissionVersion || state.leaseId !== binding.leaseId ||
          !gate.admit(id, wire, policy)) return {status:'fatal',errorCode:'denied',errorMessage:'fixture admission denied'};
      received++;
      if (mode === 'retry' && received === 1) {
        gate.settle(id);
        return {status:'retryable',errorCode:'timeout',errorMessage:'fixture timeout'};
      }
      if (mode === 'unregister' && received === 1) {
        tools.splice(0,1);
        assert.equal((await environment.listTools()).some(t => t.name === 'observe'),false);
      }
      const messages = JSON.parse(wire);
      const results = messages.filter(m => m.type === 'tool_call_output');
      for (const r of results) returns.push([r.tool_call_id,r.output]);
      const call = (name,toolCallId,args={}) => sdk.toolCall({name,toolCallId,arguments:JSON.stringify(args)});
      let record;
      if (prose[mode]) record = sdk.assistantText(prose[mode]);
      else if (received === 1) record = call(mode === 'subset' ? 'take' : mode === 'unknown' ? 'missing' : 'observe','c1');
      else if (received === 2 && !denied && mode !== 'observe') {
        const seen = JSON.parse(results.at(-1).output);
        if (mode === 'duplicate') record = call('observe','c1');
        else if (mode === 'move') record = call('move','c2',{destinationRef:seen.destinationRef});
        else record = call('take',mode === 'conflict' ? 'c1' : 'c2',{itemRef:seen.itemRef});
      } else record = sdk.assistantText('done');
      if (Buffer.byteLength(JSON.stringify(record.payload)) > policy.totalOutput) throw new Error('fixture output limit');
      gate.settle(id);
      yield record;
      return {status:'completed'};
    }
  };
  const session = new sdk.Session({
    meta:{session_id:mode, provider:'fixture', model_id:'deterministic', model_context_window:8192,
      system_prompt:'fixture', workspace:process.cwd(), agent_state:process.cwd(), source:'workbench'},
    bootstrap:async ({emit}) => { emit(sdk.toolListReady(await environment.listTools())); return {llm}; },
    environment, maxTurns:3, imagesDir:process.cwd(), modelHasVision:false,
  });
  try {
    for await (const record of session.run([sdk.userText('fixture')], {
      signal:AbortSignal.timeout(3000), approve:async call => {
        approvals++;
        if (!allowed(call.payload.name)) denied++;
        return allowed(call.payload.name) ? 'allow' : 'deny';
      }
    })) {
      events.push(record.payload.type);
      if (record.payload.type === 'tool_list_ready') registered = record.payload.tools.map(t => t.name);
    }
    const state = world.inspect();
    const admitted = gate.stats().attempts;
    console.log(mode, JSON.stringify({requests,admitted,received,blocked:requests-admitted,
      approvals,toolDenied:denied,steps,paired:returns.length,
      effects:state.effects,memories:state.memories,receipts:state.receipts,charged:gate.stats().charged}));
    assert.deepEqual(registered,(mode === 'subset' ? defs.slice(0,1) : defs).map(t => t.name));
    assert.equal(events.filter(e => e === 'request_begin').length,requests);
    assert.equal(events.filter(e => e === 'tool_call').length,approvals);
    assert.equal(events.at(-1),'task_end');
    assert.equal(denied,Number(['subset','unregister','unknown'].includes(mode)));
    assert.equal(approvals,steps.length + denied);
    assert.equal(state.receipts,steps.length - Number(['duplicate','conflict'].includes(mode)));
    assert.equal(state.aliceMemories,state.memories);
    if (mode === 'duplicate') assert.deepEqual(outputs[0],outputs[1]);
    if (mode === 'conflict') assert.equal(lastResult.reason,'IDEMPOTENCY_CONFLICT');
    if (mode === 'move') assert.equal(state.personaLocation,'garden');
    if (mode === 'take' || mode === 'interrupt') assert.equal(state.bookLocation,'held:alice');
    assert.deepEqual([requests,received,steps,state.effects,state.memories],expected);
    assert.deepEqual(gate.stats(),{attempts:received,admitted:received*ceiling,charged:received*ceiling,pending:0});
    assert.equal(state.bobMemories+state.plans,0);
    if (denied) assert.deepEqual(returns.map(([key]) => key),['c1']);
    else assert.deepEqual(returns,outputs.slice(0,received-1));
    if (state.effects) {
      world.close();
      world = createWorld(file);
      assert.deepEqual(world.lookup(lastRequest),lastResult);
      assert.deepEqual(world.inspect(),state);
    }
  } finally { world.close(); gate.close(); }
}
for (const mode of ['text','json','log']) await probe(mode,1,[1,1,[],0,0]);
await probe('observe',2,[2,2,['observed'],0,1]);
for (const mode of ['take','move']) await probe(mode,3,[3,3,['observed','committed'],1,2]);
await probe('budget',1,[2,1,['observed'],0,1]);
for (const mode of ['revoked','rotated']) await probe(mode,3,[3,2,['observed','rejected'],0,1]);
for (const mode of ['moved','conflict']) await probe(mode,3,[3,3,['observed','rejected'],0,1]);
await probe('duplicate',3,[3,3,['observed','observed'],0,1]);
for (const mode of ['subset','unregister','unknown']) await probe(mode,2,[2,2,[],0,0]);
await probe('interrupt',2,[3,2,['observed','committed'],1,2]);
await probe('retry',1,[2,1,[],0,0]);
