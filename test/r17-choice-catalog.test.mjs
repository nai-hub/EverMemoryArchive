import test from 'node:test';
import assert from 'node:assert/strict';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {openCore} from '../src/core.mjs';
import {runtime} from '../src/runtime.mjs';
import {penguinPolicy} from '../src/gate.mjs';
import {normalizeOutboundTools} from '../src/penguin-worker.mjs';
import {lifeV8Definition,lifeV10Definition,validV8,validV10} from '../src/life-tools.mjs';
import {catalogSnapshot,choiceCatalogVersion,configuredToolPolicy,culinaryCatalogVersion,
  perceptionCatalogVersion,perceptionTownTools,toolCatalogDigest} from '../src/tool-catalog.mjs';

const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));
const proposed={operation:'propose',destinationRef:'dest-1'};
const deferred={proposalRef:'proposal-1',decision:'defer'};
const decisions=['accept','decline','defer','withdraw'];
const view={destinations:[{name:'山城',destinationRef:'dest-1',expiresAt:1000}],
  proposals:[{name:'山城',proposalRef:'proposal-1',status:'open',expiresAt:1000,decisions}]};
const pair=['rememberIntent','respond'];
const scope={projectId:'test',worldInstanceId:'here',file:':memory:',clock:()=>100};
const wake={personaId:'a',sourceId:'wake',contentRef:'initiative',deadline:60000};
const route={channelPluginId:'test',accountRef:'local',ownerId:'owner',scope:'private',senderRef:'owner',
  externalConversationRef:'private',audienceRef:'owner',bindingVersion:1};
const tool=(name,args,toolCallId)=>sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId});

test('R17-14 /10 is a separate, turn-only overlay; proposals and invitations are disjoint',()=>{
  assert.equal(choiceCatalogVersion,'ema-tools/10');
  assert.equal(toolCatalogDigest('persona','ema-tools/9'),undefined);
  assert.equal(toolCatalogDigest('persona',perceptionCatalogVersion),'d5be5008aad07de3d5c1ec8d40baa8d237ddc46fccb96e4442fef05f083a3aaf');
  assert.throws(()=>configuredToolPolicy(pair,{catalogVersion:choiceCatalogVersion}));
  for (const name of perceptionTownTools) if (!pair.includes(name)) assert.deepEqual(lifeV10Definition(name),lifeV8Definition(name));
  assert.throws(()=>catalogSnapshot([lifeV10Definition('respond')],'persona',perceptionCatalogVersion));
  assert.throws(()=>catalogSnapshot([lifeV8Definition('respond')],'persona',choiceCatalogVersion));
  assert.equal(validV8('rememberIntent',proposed),false);
  assert.equal(validV10('rememberIntent',proposed),true);
  assert.equal(validV10('rememberIntent',proposed,'world_agent'),false);
  for (const decision of decisions) {
    const args={...deferred,decision};
    assert.equal(validV8('respond',args),false);
    assert.equal(validV10('respond',args),true);
  }
  for (const args of [{operation:'propose'}, {...proposed,text:'yes'}, {...proposed,version:1},
    {...proposed,intentRef:'old'}, {...proposed,destinationRef:'bad ref'}, {...proposed,operation:'create'}])
    assert.equal(validV10('rememberIntent',args),false);
  const timeWindow={startAt:1,endAt:2,timeZone:'UTC'};
  for (const args of [{decision:'accept'},{...deferred,decision:'reschedule',timeWindow}, {...deferred,timeWindow},
    {...deferred,invitationRef:'x'}, {...deferred,proposalRef:''}, {invitationRef:'x',decision:'defer'}])
    assert.equal(validV10('respond',args),false);
  assert.equal(validV10('respond',{invitationRef:'x',decision:'reschedule',timeWindow}),true);
  assert.equal(validV10('rememberIntent',{operation:'commit',text:'a',sourceRef:'a',deadline:1,action:'put',itemRef:'a',destinationRef:'b'}),true);
});

test('R17-14 runtime refuses injected flags, replay without installation, and stale leases',t=>{
  const store=openStore(scope);t.after(()=>store.close());
  const rt=runtime({...store,choicePort:true});
  rt.register({personaId:'a',profile:'a',tools:pair,catalogVersion:perceptionCatalogVersion});
  rt.confirm(rt.consume(rt.signal(wake)));
  const c={...rt.claim('a'),choices:true,choiceV10:true,perceptionV8:true};
  const snap=catalogSnapshot(pair.map(n=>lifeV10Definition(n)),'persona',choiceCatalogVersion);
  assert.equal(rt.bindToolSet(c,snap,true),false);
  const trusted=runtime({...store,choicePort:()=>({view(){},resolve(){},apply(){}})});
  assert.equal(trusted.bindToolSet(c,structuredClone(snap)),false);
  assert.equal(trusted.bindToolSet(c,snap),true);
  assert.equal(rt.toolSetAllows(c,snap,'respond',true),false);
  assert.equal(trusted.toolSetAllows(c,snap,'respond'),true);
  assert.equal(trusted.rotate('a',1,{enabled:true,tools:['respond'],catalogVersion:perceptionCatalogVersion}),true);
  assert.equal(trusted.toolSetAllows(c,snap,'respond'),false);
});

// Real SDK session, I04, native_calls and world_calls. Only generation and
// the external decision owner are substitutes. No transfer or model access.
function fixture(t,{tools=perceptionTownTools,catalogVersion=perceptionCatalogVersion,installed=true}={}) {
  const store=openStore(scope),{db}=store;
  const seen={builds:0,views:0,resolves:0,requests:[],outputs:[]};
  function choices({db,tx,person,worldInstanceId,now}) {
    seen.builds++;
    assert.equal(worldInstanceId,scope.worldInstanceId);
    assert.equal(tx,store.tx);
    assert.equal(now,store.now);
    db.exec('CREATE TEMP TABLE selected(receiptId TEXT PRIMARY KEY, decision TEXT)');
    return {
      view(c) {seen.views++;assert.equal(person(c.personaId).toolCatalogVersion,perceptionCatalogVersion);return view;},
      resolve(c,{args}) {
        seen.resolves++;
        assert.equal(c.subjectId,c.personaId);
        return args.destinationRef==='dest-1' || args.proposalRef==='proposal-1' ? {decision:args.operation??args.decision} : null;
      },
      apply(c,call,target,receiptId) {
        assert.ok(db.isTransaction && c.attemptId);
        assert.equal(db.prepare('SELECT state FROM native_calls WHERE turnId=? AND callId=?').get(c.turnId,call.callId).state,'pending');
        db.prepare('INSERT INTO selected VALUES(?,?)').run(receiptId,target.decision);
        return {visible:{status:'committed',choice:target.decision}};
      },
    };
  }
  const core=openCore({...scope,store,policy:penguinPolicy,soulAccess:installed?{choices}:undefined});
  t.after(()=>core.close());
  core.register({personaId:'a',profile:'a',tools,catalogVersion});
  core.seed({places:[{id:'hall',name:'hall'}],actors:[{personaId:'a',placeId:'hall'}],items:[]});
  async function run(steps,route,channel={background:!route}) {
    const ack=core.consume(core.signal({...wake,route}));core.confirm(ack);
    return core.run('a',{expectedTurn:ack.turnId,resolve:()=>({text:'hello',thinking:'low',...channel}),
      sdk:{...sdk,toolCallOutput(r){seen.outputs.push(JSON.parse(r.output));return sdk.toolCallOutput(r);}},
      async generate({wire,permit}) {
        assert.equal(permit(Buffer.byteLength(wire)),true);
        const input=JSON.parse(wire);
        seen.requests.push(sdk.buildUniConfig({...input,tools:normalizeOutboundTools(input.tools),maxTokens:2048}));
        return {value:[steps.shift()??sdk.assistantText('ok')],inputUnits:100,outputUnits:20};
      }});
  }
  return {db,run,seen};
}
const plan=req=>JSON.parse(req.system_prompt.split('\n').at(-1)).plan;

test('R17-14 I03→I05→I06 SDK passes exact refs, idempotent choice receipts and no I07 effects',async t=>{
  const {db,run,seen}=fixture(t);
  const before=db.prepare('SELECT * FROM people').get();
  const result=await run([tool('rememberIntent',proposed,'p'),tool('rememberIntent',proposed,'p'),
    ...decisions.map(decision=>tool('respond',{...deferred,decision},decision)),
    tool('respond',{...deferred,proposalRef:'stale'},'stale'),tool('respond',{...deferred,text:'yes'},'mixed')]);
  assert.equal(result.outcome,'completed');
  assert.equal(seen.builds,1);assert.equal(seen.views,1);
  assert.deepEqual(plan(seen.requests[0]).choices,view);
  for (const name of pair) {
    const actual=seen.requests[0].tools.find(x=>x.name===name);
    const [installed]=normalizeOutboundTools([lifeV10Definition(name)]);
    if (name==='rememberIntent') {
      assert.match(actual.description,/stateOnly.*propose/);assert.doesNotMatch(actual.description,/not other conversations/);
      installed.description=actual.description;
    }
    assert.deepEqual(actual,installed);
  }
  assert.deepEqual(seen.outputs.map(x=>x.choice??x.reasonCode),['propose','propose',...decisions,'NOT_AVAILABLE','INVALID_ARGUMENT']);
  const rows=db.prepare(`SELECT n.callId,n.state,w.origin,w.response,s.decision FROM native_calls n
    JOIN world_calls w ON n.receiptId=w.receipt_id AND n.digest=w.payload_digest
    LEFT JOIN selected s ON n.receiptId=s.receiptId ORDER BY n.rowid`).all();
  assert.deepEqual(rows.map(r=>r.decision),['propose',...decisions,null]);
  for (const r of rows) {
    assert.equal(r.state,'returned');assert.equal(JSON.parse(r.origin).callId,r.callId);
    const receipt=JSON.parse(r.response);
    assert.deepEqual(receipt.eventIds,[]);assert.equal(receipt.outcome,r.decision?'committed':'rejected');
  }
  assert.equal(db.prepare('SELECT count(*) n FROM world_effects').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n,seen.requests.length);
  assert.equal(db.prepare('SELECT catalogVersion FROM turn_tool_sets').get().catalogVersion,choiceCatalogVersion);
  assert.deepEqual(db.prepare('SELECT * FROM people').get(),before);
});

test('R17-14 no grant, incomplete pair or older catalog: no projection or choice dispatch',async t=>{
  for (const opts of [{installed:false},{tools:['rememberIntent']},{tools:['respond']},{catalogVersion:culinaryCatalogVersion},
    {route,installed:false},{route:{...route,scope:'public'},tools:['respond']}]) {
    const {db,run,seen}=fixture(t,opts);
    const [name,args]=opts.tools?.[0]==='rememberIntent'?['rememberIntent',proposed]:['respond',deferred];
    const result=await run([tool(name,args,'no')],opts.route,opts.channel);
    assert.equal(result.outcome,'completed');
    assert.equal(plan(seen.requests[0]).choices,undefined);
    assert.equal(seen.views,0);assert.equal(seen.resolves,0);
    assert.equal(db.prepare('SELECT catalogVersion FROM turn_tool_sets').get().catalogVersion,opts.catalogVersion??perceptionCatalogVersion);
    assert.equal(db.prepare('SELECT count(*) n FROM world_calls').get().n,0);
    assert.equal(seen.outputs[0].status,'rejected');
  }
});

test('R17-14 rollback if the world receipt cannot be recorded; no automatic retry',async t=>{
  const {db,run,seen}=fixture(t);
  db.exec("CREATE TEMP TRIGGER reject_receipt BEFORE INSERT ON world_calls BEGIN SELECT RAISE(ABORT,'fault'); END");
  await run([tool('rememberIntent',proposed,'p')]);
  assert.equal(seen.outputs[0].reasonCode,'NEEDS_ATTENTION');
  assert.equal(db.prepare('SELECT count(*) n FROM selected').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM world_calls').get().n,0);
  assert.equal(seen.requests.length,1);
});

for (const kind of ['private','public','group']) test(`R17-22 B · ${kind} uses the installed choice pair without publishing a decision`, async t=>{
  const {db,run,seen}=fixture(t);
  const result=await run([tool('respond',deferred,'answer'),tool('respond',deferred,'answer')],
    {...route,scope:kind},{scope:kind,inFocusWindow:true});
  assert.equal(result.outcome,'completed');
  assert.deepEqual(plan(seen.requests[0]).choices,view);
  assert.deepEqual(seen.outputs.map(x=>x.choice),['defer','defer']);
  assert.equal(db.prepare('SELECT count(*) n FROM selected').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM world_effects').get().n,0);
});
