import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {lifeDefinition,validLife} from '../src/life-tools.mjs';
import {catalogSnapshot,configuredToolPolicy,hasObjectGrant,lifeCatalogVersion,sceneCatalogVersion,sceneTownTools,toolCatalogDigest,toolCatalogVersion,chatCatalogVersion,toolHandler,toolPolicy,townTools,trimToolResult} from '../src/tool-catalog.mjs';
import {chatTools} from '../src/conversation-tools.mjs';
import {lifeV3Definition} from '../src/life-tools.mjs';

const legacy=['observe','inspect','move','take','put','read','eat','drink','rest','sleep','controlActivity',
  'recall','rememberIntent','viewPlan','changePlan','listen','say','invite','respond','startJoint','leaveJoint'];

function fixture(t) {
  let ms=1000;
  const store=openStore({file:':memory:',projectId:'p',worldInstanceId:'w',clock:()=>ms});
  t.after(()=>store.close());
  const actors=runtime({...store,projectId:'p',worldInstanceId:'w',validReminder:()=>true});
  return {store,actors,tick:value=>{ms=value;}};
}

test('G07 catalog is immutable, complete, subject-isolated and handler-backed',()=>{
  assert.equal(Object.isFrozen(townTools),true);
  assert.deepEqual(townTools,[...legacy,'open','close','use']);
  assert.equal(new Set(townTools).size,24);
  const expected={observe:'scene',inspect:'scene',move:'scene',take:'scene',put:'scene',open:'object',close:'object',use:'object',
    read:'body',eat:'body',drink:'body',rest:'body',sleep:'body',controlActivity:'body',listen:'social',say:'social',invite:'social',respond:'social',startJoint:'social',leaveJoint:'social',
    rememberIntent:'plan',viewPlan:'plan',changePlan:'plan',recall:'memory'};
  for (const [name,handler] of Object.entries(expected)) {
    assert.equal(toolHandler(name),handler);
    assert.ok(toolPolicy(name));
    assert.equal(toolPolicy(name).maxCostUnits,0);
    assert.ok(toolPolicy(name).timeoutMs>0);
    assert.ok(toolPolicy(name).maxResultBytes>0);
  }
  for (const name of ['notebook','browseFeed','readRoom','readMoments','declineReply','compose','share']) assert.equal(toolHandler(name),'conversation');
  assert.equal(toolHandler('proposeEvent'),undefined);
  assert.equal(toolHandler('proposeEvent','world_agent'),'environment');
  assert.equal(toolHandler('move','world_agent'),undefined);
  assert.equal(toolHandler('unknown'),undefined);
});

test('G07 object and paged observation schemas accept base64url refs and fail closed',()=>{
  const ref='QXJlYS1fXzEyMw';
  assert.ok(lifeDefinition('observe'));
  assert.ok(lifeDefinition('open'));
  assert.ok(lifeDefinition('close'));
  assert.ok(lifeDefinition('use'));
  assert.equal(validLife('observe',{}),true);
  assert.equal(validLife('observe',{areaRef:ref}),true);
  assert.equal(validLife('observe',{areaRef:ref,remote:true}),false);
  assert.equal(validLife('open',{targetRef:ref}),true);
  assert.equal(validLife('close',{targetRef:ref}),true);
  assert.equal(validLife('open',{targetRef:ref,force:true}),false);
  assert.equal(validLife('use',{targetRef:ref,affordanceRef:'b3Blbg',inputRefs:['aW5wdXQ']}),true);
  assert.equal(validLife('use',{targetRef:ref,affordanceRef:'b3Blbg',inputRefs:[]}),false);
  assert.equal(validLife('use',{targetRef:ref,affordanceRef:'b3Blbg',inputRefs:['a','b']}),false);
  assert.equal(validLife('use',{targetRef:ref,affordanceRef:'b3Blbg',inputRefs:['a'],personaId:'other'}),false);
});

test('G07 catalog snapshots reject duplicates, unknown tools and unsafe schemas',()=>{
  const observe=lifeDefinition('observe');
  const snapshot=catalogSnapshot([observe]);
  assert.equal(snapshot.catalogVersion,toolCatalogVersion);
  assert.deepEqual(snapshot.names,['observe']);
  assert.equal(snapshot.summary[0].handler,'scene');
  assert.throws(()=>catalogSnapshot([observe,observe]),/INVALID_TOOL_CATALOG/);
  assert.throws(()=>catalogSnapshot([{...observe,name:'unknown'}]),/INVALID_TOOL_CATALOG/);
  assert.throws(()=>catalogSnapshot([{...observe,parameters:{type:'object',properties:{x:{type:'array'}},required:[],additionalProperties:false}}]),/INVALID_TOOL_CATALOG/);
});

test('G07 legacy personas receive no object grant until trusted preview and exact authorization',t=>{
  const {store,actors}=fixture(t);
  actors.register({personaId:'old',profile:'legacy',tools:legacy});
  assert.equal(hasObjectGrant(store.db,'old'),false);
  const before=store.db.prepare('SELECT * FROM people WHERE personaId=?').get('old');
  assert.throws(()=>actors.rotate('old',1,{enabled:true,tools:townTools}),/INVALID_POLICY/);
  assert.throws(()=>actors.rotate('old',1,{enabled:true,tools:townTools,catalogVersion:toolCatalogVersion}),/INVALID_POLICY/);
  assert.deepEqual(store.db.prepare('SELECT * FROM people WHERE personaId=?').get('old'),before);
  const preview=actors.previewToolMigration('old',1,{enabled:true,tools:townTools,catalogVersion:toolCatalogVersion});
  assert.deepEqual(preview.added,['open','close','use']);
  assert.equal(preview.objectGrant,true);
  assert.deepEqual(store.db.prepare('SELECT * FROM people WHERE personaId=?').get('old'),before);
  assert.equal(actors.authorizeToolMigration('old',1,{enabled:true,tools:townTools,catalogVersion:toolCatalogVersion,previewDigest:'wrong'}),false);
  assert.equal(hasObjectGrant(store.db,'old'),false);
  assert.equal(actors.authorizeToolMigration('old',1,{enabled:true,tools:townTools,catalogVersion:toolCatalogVersion,previewDigest:preview.previewDigest}),true);
  assert.equal(hasObjectGrant(store.db,'old'),true);
  actors.register({personaId:'new',profile:'new',tools:townTools});
  assert.equal(hasObjectGrant(store.db,'new'),true);
});

test('G07 a turn fixes one catalog digest and cannot be rebound',t=>{
  const {actors}=fixture(t);
  actors.register({personaId:'a',profile:'a',tools:['observe']});
  const wake=actors.signal({personaId:'a',sourceId:'s',contentRef:'c',deadline:5000});
  const ack=actors.consume(wake); actors.confirm(ack);
  const c=actors.claim('a');
  const first=catalogSnapshot([lifeDefinition('observe')]);
  const second=catalogSnapshot([lifeDefinition('observe'),lifeDefinition('open')]);
  assert.equal(actors.bindToolSet(c,first),true);
  assert.equal(actors.bindToolSet(c,first),true);
  assert.equal(actors.toolSetAllows(c,first,'observe'),true);
  assert.equal(actors.toolSetAllows(c,first,'open'),false);
  assert.equal(actors.bindToolSet(c,second),false);
  const row=actors.turn(c.turnId);
  assert.equal(Object.hasOwn(row,'toolSetDigest'),false);
});

test('G07 return projection removes internal correlation and bounds oversized output',()=>{
  const safe=trimToolResult('observe',{status:'observed',receiptId:'secret',turnId:'secret',items:[{name:'cup',itemRef:'opaque'}]});
  assert.deepEqual(safe,{status:'observed',items:[{name:'cup',itemRef:'opaque'}]});
  const huge=trimToolResult('observe',{status:'observed',items:Array.from({length:100},(_,i)=>({name:`item-${i}`})),text:'x'.repeat(50000)});
  assert.ok(Buffer.byteLength(JSON.stringify(huge))<=toolPolicy('observe').maxResultBytes);
  assert.deepEqual(trimToolResult('unknown',{private:'secret'}),{status:'rejected',reasonCode:'CAPABILITY_UNAVAILABLE'});
});

test('G07 only the reviewed parameters, subject and current grant can bind a turn',t=>{
  const {actors,store}=fixture(t),observe=lifeDefinition('observe');
  for(const d of [{...observe,version:2},{...observe,parameters:lifeDefinition('open').parameters},
    {...observe,handler:'missing'},lifeDefinition('proposeEvent','world_agent')])
    assert.throws(()=>catalogSnapshot([d]),/INVALID_TOOL_CATALOG/);
  assert.throws(()=>catalogSnapshot([observe],'world_agent'),/INVALID_TOOL_CATALOG/);
  assert.equal(validLife('use',{targetRef:'a',affordanceRef:'b',inputRefs:new Array(1)}),false);
  actors.register({personaId:'a',profile:'a',tools:['observe'],catalogVersion:toolCatalogVersion});
  const wake=actors.signal({personaId:'a',sourceId:'s',contentRef:'c',deadline:5000});
  actors.confirm(actors.consume(wake));const c=actors.claim('a');
  const set=catalogSnapshot([observe]);
  assert.throws(()=>{set.definitions[0].parameters.required.push('forged');},TypeError);
  assert.equal(actors.bindToolSet(c,catalogSnapshot([lifeDefinition('open')])),false);
  assert.equal(actors.bindToolSet(c,{...set}),false);
  assert.equal(actors.bindToolSet(c,set),true);
  assert.equal(actors.toolSetAllows(c,{...set,names:['open']},'open'),false);
  store.db.exec("UPDATE people SET toolCatalogDigest='stale'");
  assert.equal(actors.toolSetAllows(c,set,'observe'),false);
  assert.throws(()=>actors.rotate('a',1,{enabled:true,tools:townTools,catalogVersion:toolCatalogVersion}),/INVALID_POLICY/);
});

test('G07 migration commits exactly one trusted preview receipt or rolls back the whole policy',t=>{
  const {store,actors}=fixture(t),p={enabled:true,tools:townTools,catalogVersion:toolCatalogVersion};
  actors.register({personaId:'old',profile:'legacy',tools:legacy});
  const {previewDigest}=actors.previewToolMigration('old',1,p),approve=()=>actors.authorizeToolMigration('old',1,{...p,previewDigest});
  store.db.exec('CREATE TRIGGER fault BEFORE INSERT ON tool_migrations BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(approve,/MISSING_AUTHORIZATION/);assert.equal(actors.person('old').permissionVersion,1);
  store.db.exec('DROP TRIGGER fault');assert.equal(approve(),true);assert.equal(approve(),false);
  const receipts=store.db.prepare('SELECT * FROM tool_migrations').all();assert.equal(receipts.length,1);
  assert.equal(receipts[0].previewDigest,previewDigest);assert.equal(receipts[0].permissionVersion,2);
  assert.deepEqual(JSON.parse(receipts[0].previousTools),legacy);assert.deepEqual(JSON.parse(receipts[0].approvedTools),townTools);
});

test('R11 ema-tools/4 chat catalog adds readChat/sendChat/extended readRoom without mutating v1..v3 digests', () => {
  assert.equal(chatCatalogVersion, 'ema-tools/4');
  assert.equal(toolHandler('readChat'), 'conversation');
  assert.equal(toolHandler('sendChat'), 'conversation');
  assert.equal(toolPolicy('readChat').permission, 'r');
  assert.equal(toolPolicy('sendChat').permission, 'rw');
  assert.equal(toolPolicy('readRoom').permission, 'r');
  const policy = configuredToolPolicy(sceneTownTools, {catalogVersion: chatCatalogVersion});
  assert.equal(policy.catalogVersion, chatCatalogVersion);
  assert.equal(policy.catalogDigest, toolCatalogDigest('persona', chatCatalogVersion));
  assert.equal(policy.objectGrant, true);
  assert.notEqual(toolCatalogDigest('persona', chatCatalogVersion), toolCatalogDigest('persona', sceneCatalogVersion));
  assert.notEqual(toolCatalogDigest('persona', sceneCatalogVersion), toolCatalogDigest('persona', lifeCatalogVersion));
  const snap = catalogSnapshot([
    ...sceneTownTools.map(n => lifeV3Definition(n)),
    chatTools.readRoom, chatTools.readChat, chatTools.sendChat,
  ], 'persona', chatCatalogVersion);
  assert.equal(snap.catalogVersion, chatCatalogVersion);
  assert.ok(snap.names.includes('readChat'));
  assert.ok(snap.names.includes('sendChat'));
  assert.ok(snap.names.includes('readRoom'));
  assert.throws(() => catalogSnapshot([chatTools.readChat], 'persona', sceneCatalogVersion), /INVALID_TOOL_CATALOG/);
});
