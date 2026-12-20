import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {lifeDefinition,validLife} from '../src/life-tools.mjs';
import {bionicCatalogVersion,bionicTownTools,catalogSnapshot,configuredToolPolicy,hasObjectGrant,lifeCatalogVersion,sceneCatalogVersion,sceneTownTools,toolCatalogDigest,toolCatalogVersion,chatCatalogVersion,toolHandler,toolPolicy,townTools,trimToolResult} from '../src/tool-catalog.mjs';
import {chatTools} from '../src/conversation-tools.mjs';
import {lifeV3Definition,lifeV5Definition,validV5} from '../src/life-tools.mjs';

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

test('R12 ema-tools/5 bionic catalog preserves v1..v4 digests and adds remember + recall(scope/depth)', t => {
  assert.equal(bionicCatalogVersion, 'ema-tools/5');
  assert.equal(Object.isFrozen(bionicTownTools), true);
  assert.deepEqual(bionicTownTools, [...sceneTownTools, 'remember']);

  // Verify v1..v4 digests are byte-for-byte unchanged
  assert.equal(toolCatalogDigest('persona', toolCatalogVersion), '942969b99886ade3ea5e64164e8f5959465cb244dcf2267b18d7d42fa870c846');
  assert.equal(toolCatalogDigest('world_agent', toolCatalogVersion), '972a089ff51349c5d7f547619e9b688e055cda456fca9df61dfcff8e852ff75e');
  assert.equal(toolCatalogDigest('persona', lifeCatalogVersion), '7382df9998047ef5362e5f2a911bddc9b747fc15676a052876b871f3383242fa');
  assert.equal(toolCatalogDigest('persona', sceneCatalogVersion), '6bde46fe442a63dcb3e2c9d2dc634896670d211ae5b890520b204eaacd81b3a7');
  assert.equal(toolCatalogDigest('persona', chatCatalogVersion), '55e7162fd153edf80f6784b01d9b5dfa266a4e2a0c15c5a481221b14c7331f2f');
  assert.notEqual(toolCatalogDigest('persona', bionicCatalogVersion), toolCatalogDigest('persona', chatCatalogVersion));

  // remember policy & handler
  assert.equal(toolHandler('remember'), 'memory');
  assert.equal(toolHandler('remember', 'world_agent'), undefined);
  const memPolicy = toolPolicy('remember');
  assert.equal(memPolicy.handler, 'memory');
  assert.equal(memPolicy.permission, 'rw');
  assert.equal(memPolicy.maxCostUnits, 0);
  assert.equal(memPolicy.timeoutMs, 5000);
  assert.equal(memPolicy.maxResultBytes, 16384);

  // configuredToolPolicy & catalogSnapshot isolation
  const policy = configuredToolPolicy(bionicTownTools, {catalogVersion: bionicCatalogVersion});
  assert.equal(policy.catalogVersion, bionicCatalogVersion);
  assert.equal(policy.catalogDigest, toolCatalogDigest('persona', bionicCatalogVersion));
  assert.equal(policy.objectGrant, true);
  assert.throws(() => configuredToolPolicy(bionicTownTools, {catalogVersion: null}), /CATALOG_VERSION_REQUIRED/);
  assert.throws(() => configuredToolPolicy(bionicTownTools, {catalogVersion: chatCatalogVersion}), /INVALID_POLICY/);
  assert.throws(() => configuredToolPolicy([...bionicTownTools, 'unknown'], {catalogVersion: bionicCatalogVersion}), /INVALID_POLICY/);

  const snap = catalogSnapshot([
    ...bionicTownTools.map(n => lifeV5Definition(n)),
    chatTools.readRoom, chatTools.readChat, chatTools.sendChat,
  ], 'persona', bionicCatalogVersion);
  assert.equal(snap.catalogVersion, bionicCatalogVersion);
  assert.ok(snap.names.includes('remember'));
  assert.ok(snap.names.includes('recall'));
  assert.throws(() => catalogSnapshot([lifeV5Definition('remember')], 'persona', chatCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV5Definition('remember')], 'persona', sceneCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV3Definition('recall')], 'persona', bionicCatalogVersion), /INVALID_TOOL_CATALOG/);

  // validV5 for remember & recall
  const rememberDef = lifeV5Definition('remember');
  assert.deepEqual(rememberDef.parameters.required, []);
  assert.equal(rememberDef.parameters.properties.items.type, 'array');
  assert.equal(rememberDef.parameters.properties.items.minItems, 1);
  assert.equal(rememberDef.parameters.properties.items.maxItems, 4);
  assert.deepEqual(rememberDef.parameters.properties.items.items.required, ['operation']);
  assert.equal(validV5('remember', {operation: 'store', kind: 'preference', subject: 'self', value: '喜欢热茶'}), true);
  assert.equal(validV5('remember', {operation: 'store', kind: 'wish', subject: 'self', value: '去灯塔看夕阳', targetHint: '傍晚', salience: 8, visibility: 'personal'}), true);
  assert.equal(validV5('remember', {operation: 'store', kind: 'preference', subject: 'self', value: '喜欢热茶', targetHint: '早上'}), false);
  assert.equal(validV5('remember', {operation: 'store', kind: 'preference', subject: 'self', value: '喜欢热茶', cognitionRef: 'ref-1'}), false);
  assert.equal(validV5('remember', {operation: 'store', kind: 'preference', value: '缺少subject'}), false);
  assert.equal(validV5('remember', {operation: 'store', kind: 'preference', subject: 'self', value: 'x'.repeat(201)}), false);
  assert.equal(validV5('remember', {operation: 'store', kind: 'preference', subject: 'self', value: '好', salience: 11}), false);

  assert.equal(validV5('remember', {operation: 'revise', cognitionRef: 'ref_123', value: '改喜欢冰美式'}), true);
  assert.equal(validV5('remember', {operation: 'revise', cognitionRef: 'ref_123', value: '改喜欢冰美式', subject: 'self', visibility: 'public', salience: 9}), true);
  assert.equal(validV5('remember', {operation: 'revise', cognitionRef: 'ref_123'}), false);
  assert.equal(validV5('remember', {operation: 'revise', value: '缺少ref'}), false);
  assert.equal(validV5('remember', {operation: 'revise', cognitionRef: 'ref_123', value: '禁改kind', kind: 'trait'}), false);
  assert.equal(validV5('remember', {operation: 'revise', cognitionRef: 'ref_123', value: '禁带hint', targetHint: '明天'}), false);

  assert.equal(validV5('remember', {operation: 'forget', cognitionRef: 'ref_123'}), true);
  assert.equal(validV5('remember', {operation: 'forget'}), false);
  assert.equal(validV5('remember', {operation: 'forget', cognitionRef: 'ref_123', value: '多余'}), false);
  assert.equal(validV5('remember', {operation: 'forget', cognitionRef: 'ref_123', kind: 'wish'}), false);
  assert.equal(validV5('remember', {operation: 'forget', cognitionRef: 'ref_123', salience: 3}), false);
  assert.equal(validV5('remember', {}), false);

  // Batch items (1..4 entries): valid & invalid cases
  const itemStorePref = {operation: 'store', kind: 'preference', subject: 'self', value: '喜欢热茶'};
  const itemStoreWish = {operation: 'store', kind: 'wish', subject: 'self', value: '去灯塔看夕阳', targetHint: '傍晚', salience: 8, visibility: 'personal'};
  const itemRevise = {operation: 'revise', cognitionRef: 'ref_123', value: '改喜欢冰美式'};
  const itemForget = {operation: 'forget', cognitionRef: 'ref_456'};
  assert.equal(validV5('remember', {items: [itemStorePref]}), true);
  assert.equal(validV5('remember', {items: [itemStorePref, itemRevise]}), true);
  assert.equal(validV5('remember', {items: [itemStorePref, itemStoreWish, itemRevise]}), true);
  assert.equal(validV5('remember', {items: [itemStorePref, itemStoreWish, itemRevise, itemForget]}), true);
  // 0 items or >4 items rejected
  assert.equal(validV5('remember', {items: []}), false);
  assert.equal(validV5('remember', {items: [itemStorePref, itemStoreWish, itemRevise, itemForget, itemStorePref]}), false);
  // Mixing top-level single-entry fields with items rejected
  assert.equal(validV5('remember', {operation: 'store', items: [itemStorePref]}), false);
  assert.equal(validV5('remember', {kind: 'preference', items: [itemStorePref]}), false);
  assert.equal(validV5('remember', {items: [itemStorePref], salience: 5}), false);
  // Invalid single item inside items rejected (all-or-nothing)
  assert.equal(validV5('remember', {items: [itemStorePref, {operation: 'store', kind: 'preference', subject: 'self', value: 'x', targetHint: '早'}]}), false);
  assert.equal(validV5('remember', {items: [itemStorePref, {operation: 'store', kind: 'preference', subject: 'self', value: 'x', cognitionRef: 'ref_1'}]}), false);
  assert.equal(validV5('remember', {items: [itemStorePref, {operation: 'revise', cognitionRef: 'ref_1', value: 'x', kind: 'trait'}]}), false);
  assert.equal(validV5('remember', {items: [itemStorePref, {operation: 'forget', cognitionRef: 'ref_1', value: '多余'}]}), false);
  assert.equal(validV5('remember', {items: [{...itemStorePref, items: [itemForget]}]}), false);

  const recallDef = lifeV5Definition('recall');
  assert.deepEqual(recallDef.parameters.required, ['query']);
  assert.equal(validV5('recall', {query: '灯塔'}), true);
  assert.equal(validV5('recall', {query: '灯塔', depth: 'surface'}), true);
  assert.equal(validV5('recall', {query: '灯塔', depth: 'deep'}), true);
  assert.equal(validV5('recall', {query: '灯塔', scope: 'cognitions', depth: 'deep'}), true);
  assert.equal(validV5('recall', {depth: 'deep'}), false);
  assert.equal(validV5('recall', {query: '灯塔', depth: 'abyss'}), false);
  assert.equal(validV5('recall', {query: '灯塔', scope: 'unknown'}), false);
  assert.equal(validV5('focus', {targetRef: 'ref_1', duration: 10}), true);

  // runtime migration & bindToolSet for ema-tools/4 -> ema-tools/5
  const {actors} = fixture(t);
  actors.register({personaId: 'v4', profile: 'v4', tools: sceneTownTools, catalogVersion: chatCatalogVersion});
  assert.throws(() => actors.rotate('v4', 1, {enabled: true, tools: bionicTownTools, catalogVersion: bionicCatalogVersion}), /INVALID_POLICY/);
  const preview = actors.previewToolMigration('v4', 1, {enabled: true, tools: bionicTownTools, catalogVersion: bionicCatalogVersion});
  assert.deepEqual(preview.added, ['remember']);
  assert.deepEqual(preview.removed, []);
  assert.equal(actors.authorizeToolMigration('v4', 1, {enabled: true, tools: bionicTownTools, catalogVersion: bionicCatalogVersion, previewDigest: preview.previewDigest}), true);
  assert.equal(actors.person('v4').toolCatalogVersion, bionicCatalogVersion);

  const wake = actors.signal({personaId: 'v4', sourceId: 's5', contentRef: 'c5', deadline: 5000});
  actors.confirm(actors.consume(wake));
  const c = actors.claim('v4');
  assert.equal(actors.bindToolSet(c, snap), true);
  assert.equal(actors.toolSetAllows(c, snap, 'remember'), true);
  assert.equal(actors.toolSetAllows(c, snap, 'recall'), true);
});
