import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHarborAccess, issueHarborAccess, revokeHarborAccess } from '../src/harbor-access.mjs';
import { labWorld } from '../src/harbor-world.mjs';
import { LANDINGS, newIsland, paintIsland, canStep, regionAt } from '../src/isle-map.mjs';
import { sdk, tool, data, result } from './ab-fixture.mjs';

const request = (ref,body) => ({ requestId:randomUUID(), ref, ...body });
const gap = {x:20,y:22}, yard = {x:17,y:22}, edge = {x:18,y:22};
const original = newIsland();
const command = (isle,tool,body) => request(isle.edit,{edit:{version:isle.version,tool,...body}});
const committed = value => assert.equal(value.status,'committed',value.message);
const blocked = value => assert.equal(value.status,'blocked',value.message);

function fixture(t,withLife = false) {
  let ms = 1000;
  const requests = [], replies = [];
  // Only the model's events and usage are synthetic. The SDK, accounting,
  // native adapter, commits, recipient views and personal delivery are real.
  const host = withLife ? {sdk, authorized:() => true, model:{id:'demo/isle',provider:'demo',modelId:'isle',
    thinking:['low'],contextWindow:131072,inputPrice:142857,outputPrice:285714}, async generate(req) {
    assert.deepEqual([req.route,req.maxRetries,req.fallback],['penguin',0,false]);
    assert.equal(req.permit(Buffer.byteLength(req.wire)),true);
    const input = JSON.parse(req.wire);
    requests.push(input);
    const value = replies.shift()?.(input) ?? sdk.assistantText('');
    return {value:[value],inputUnits:1000,outputUnits:100};
  }} : undefined;
  const dir = host && mkdtempDisposableSync(join(tmpdir(),'ema-isle-'));
  const lab = labWorld({coast:true,harbor:true,isle:true,clock:() => ms,host,file:dir && join(dir.path,'trial.sqlite')});
  const {core,store,player,life} = lab;
  t.after(async () => { await life?.close(); core.close(); dir?.remove(); });
  const one = (sql,...args) => store.db.prepare(sql).get(...args);
  const view = () => player.state();
  const act = (ref,body) => player.act(request(ref,body));
  const draw = (tool,...points) => player.act(command(view().isle,tool,points.length ? {points} : {}));
  const begin = (target,run = true) => act(view().walk.ref,{walk:{...target,run}});
  function advance(n) { ms += n; player.settle(); }
  function go(to) {
    const target = typeof to === 'string' ? LANDINGS[to] : to;
    assert.equal(begin(target).status,'moving');
    const {motion} = view().walk;
    assert.deepEqual(motion.path.at(-1),target);
    advance(motion.durationMs);
    const {x,y} = view().walk;
    assert.deepEqual({x,y},target);
    assert.equal(view().place.id,regionAt(target));
  }
  const use = kind => committed(act(view().life.actions.find(e => e.kind === kind)?.ref));
  const say = text => committed(act(view().listeners[0].ref,{text}));
  async function pulse() { core.drain(); await life.pulse(core); core.drain(); }
  committed(act(view().join));
  return {...lab,view,one,act,draw,go,begin,advance,use,say,pulse,requests,replies};
}

test('潮见岛 · 一次码只选独立档，重开保留本人的布局、撤销、位置、实物和原回执',async t => {
  const home = mkdtempDisposableSync(join(tmpdir(),'ema-isle-access-')), previous = process.env.HOME;
  process.env.HOME = home.path;
  t.mock.timers.enable({apis:['setInterval']});
  let ms = 1000;
  const options = {root:join(home.path,'penguin'),projectId:'fixture',clock:() => ms};
  const access = createHarborAccess(options);
  t.after(async () => {
    try { await access.close(); }
    finally { if (previous === undefined) delete process.env.HOME; else process.env.HOME = previous; home.remove(); }
  });
  let session;
  async function call(op,body,status = 200) {
    const headers = {'x-ema-harbor':'v1','content-type':'application/json',...(session && {'x-ema-session':session})};
    const res = await access.handle({path:'/harbor/'+op,method:op === 'state' ? 'GET' : 'POST',headers,body});
    assert.equal(res.status,status,JSON.stringify(res.body.error));
    return res.body;
  }
  async function open(isle) {
    session = undefined;
    const {code} = await issueHarborAccess(options);
    await call('start',{isle:true,code,file:'elsewhere'},400);
    const begin = await call('start',isle ? {isle:true,code} : {code});
    assert.equal(begin.mode,'saved');
    assert.equal(begin.view.present,false);
    await call('start',{isle:true,code},403);
    session = begin.session;
    return (await call('act',request(begin.view.join))).view;
  }
  await call('start',{isle:1},400);
  const initial = await open(true);
  assert.equal(initial.validForMs,1800000);
  const edit = command(initial.isle,'flower',{points:[yard]});
  const {view,receipt} = await call('act',edit);
  committed(receipt);
  const picked = await call('act',request(view.floor[0].ref));
  const moving = await call('act',request(picked.view.walk.ref,{walk:{...LANDINGS.garden,run:true}}));
  ms += moving.view.walk.motion.durationMs;
  t.mock.timers.tick(40);
  assert.equal((await call('state')).view.area,'garden');
  await call('close',{});
  const old = await open(false);
  assert.equal(old.validForMs,300000);
  assert.equal(old.isle,undefined);
  assert.equal(old.floor[0].name,'白贝壳');
  await call('act',edit,400);
  assert.equal((await call('receipt',{requestId:edit.requestId})).receipt,null);
  await call('close',{});
  const island = await open(true);
  assert.equal(island.area,'garden');
  assert.equal(island.bag[0].name,'白贝壳');
  assert.equal(island.isle.map,view.isle.map);
  assert.equal(island.isle.canUndo,true);
  assert.deepEqual((await call('receipt',{requestId:edit.requestId})).receipt,receipt);
  assert.equal((await call('act',command(island.isle,'undo'))).view.isle.map,original);
  assert.equal(readdirSync(join(home.path,'.ema-harbor')).length,2);
  revokeHarborAccess(options);
  await call('state',undefined,403);
});

test('潮见岛 · 拆桥阻断行走与地点跳转，复桥后按时跨区，途中只能停止，不能编辑或隔空操作',t => {
  const f = fixture(t), old = f.view();
  assert.deepEqual(old.isle.people.map(p => p.look),['sage','star','tide']);
  assert.deepEqual(old.listeners.map(p => p.look),['sage']);
  assert.equal(old.isle.people.some(p => p.ref),false);
  committed(f.draw('erase',gap));
  blocked(f.begin(LANDINGS.square));
  blocked(f.act(f.view().exits.find(e => e.id === 'square').ref));
  blocked(f.act(old.walk.ref,{walk:{...LANDINGS.home,run:false}}));
  committed(f.draw('bridge',gap));
  const before = f.view();
  const walk = request(before.walk.ref,{walk:{...LANDINGS.market,run:true}});
  assert.equal(f.player.act(walk).status,'moving');
  const trip = f.view();
  assert.equal(trip.isle.edit,undefined);
  assert.deepEqual(trip.listeners,[]);
  blocked(f.act(before.floor[0].ref));
  blocked(f.player.act(command(before.isle,'water',{points:[gap]})));
  const {motion} = trip.walk;
  assert.ok(motion.path.some(p => p.x===20 && p.y===22));
  assert.ok(motion.path.slice(1).every((p,i) => canStep(original,motion.path[i],p)));
  f.advance(Math.floor(motion.durationMs / 2));
  committed(f.act(f.view().walk.stop));
  const {x,y} = f.view().walk;
  assert.ok(motion.path.slice(1,-1).some(p => p.x===x && p.y===y));
  assert.match(f.player.query(walk.requestId).message,/停下/);
  f.go('home');
  assert.equal(f.view().atHome,true);
  f.go('market');
  assert.equal(f.view().atHome,false);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,0);
});

test('潮见岛 · 同单重投、过期、占位、白名单导入与有界撤销重做',t => {
  const f = fixture(t), first = f.view().isle;
  const edit = command(first,'water',{points:[gap]}), receipt = f.player.act(edit);
  committed(receipt);
  assert.deepEqual(f.player.act(edit),receipt);
  assert.deepEqual(f.player.query(edit.requestId),receipt);
  assert.throws(() => f.player.act({...edit,edit:{...edit.edit,tool:'stone'}}),/FORBIDDEN/);
  blocked(f.player.act(command(first,'undo')));
  blocked(f.act(f.view().isle.edit,{edit:{version:first.version,tool:'undo'}}));
  assert.equal(f.view().isle.version,2);
  committed(f.draw('undo'));
  assert.equal(f.view().isle.map,original);
  committed(f.draw('redo'));
  const cut = f.view().isle;
  assert.equal(cut.map,paintIsland(original,'water',[gap]));
  for (const map of ['a'+original.slice(1),original.replace('=','#'),original.replace('=','?')]) {
    blocked(f.player.act(command(cut,'import',{map})));
  }
  for (const payload of [{tool:'script'},{tool:'import',map:original,people:[]},{tool:'raise',points:Array(65).fill(yard)},
    {tool:'water',points:[{...yard,script:1}]}]) {
    assert.throws(() => f.act(cut.edit,{edit:{version:cut.version,...payload}}),/FORBIDDEN/);
  }
  blocked(f.draw('water',yard,{x:40,y:1}));
  blocked(f.draw('water',LANDINGS.home));
  assert.equal(f.view().isle.map,cut.map);
  committed(f.player.act(command(cut,'import',{map:original})));
  committed(f.act(f.view().floor[0].ref));
  f.go(yard);
  blocked(f.draw('water',edge,yard));
  committed(f.act(f.view().bag[0].ref));
  f.go('terrace');
  blocked(f.draw('water',edge,yard));
  blocked(f.player.act(command(f.view().isle,'import',{map:paintIsland(original,'tree',[yard])})));
  assert.equal(f.view().isle.map,original);
  committed(f.act(f.view().floor[0].ref));
  for (let i=0;i<26;i++) committed(f.draw(i%2 ? 'path':'grass',yard));
  for (let i=0;i<24;i++) committed(f.draw('undo'));
  assert.equal(f.view().isle.canUndo,false);
  blocked(f.draw('undo'));
  committed(f.draw('flower',yard));
  assert.equal(f.view().isle.canRedo,false);
  blocked(f.draw('redo'));
});

test('潮见岛 · 真实采集、手作、花圃、收纳与陈设，远离后旧听众不能再交谈',t => {
  const f = fixture(t), greeting = f.view().listeners[0];
  f.say('早上好。');
  assert.equal(f.view().album[0].greetings,1);
  committed(f.act(f.view().floor[0].ref));
  f.go(yard);
  assert.equal(f.view().area,'terrace');
  assert.deepEqual(f.view().listeners,[]);
  blocked(f.act(greeting.ref,{text:'离开后不能继续。'}));
  f.go('beach'); f.use('forage');
  committed(f.act(f.view().floor[0].ref));
  f.go('market'); f.use('craft');
  f.go('garden'); f.use('sow'); f.use('water');
  f.core.advance(f.one('SELECT tick FROM world_clock').tick + 30);
  f.use('harvest'); f.go('home');
  committed(f.act(f.view().bag.find(e => e.name==='贝壳风铃').storeRef));
  committed(f.act(f.view().box[0].ref));
  f.use('hang'); f.use('vase');
  assert.ok(f.view().life.hanging && f.view().life.vase);
  assert.deepEqual(f.view().bag,[]);
  assert.equal(f.one('SELECT count(*) n FROM social_speeches').n,1);
  assert.equal(f.one('SELECT count(*) n FROM native_calls').n,0);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,0);
});

test('潮见岛 · 合成原生移动受地形与版本约束，纯文本没有动作，实际迁移产生唯一回执',async t => {
  const f = fixture(t,true);
  f.advance(15000); await f.pulse();
  assert.equal(f.requests.length,0);
  const grant = f.life.start({confirmed:true,player:f.player});
  assert.deepEqual([grant.limit,grant.budget,grant.durationMs],[12,100000,180000]);
  const move = (input,callId) => tool('move',{
    destinationRef:data(input).scene.destinations.find(d => d.name==='灯塔广场').destinationRef
  },callId);
  f.replies.push(input => {
    const selected = move(input,'isle-old-route');
    committed(f.draw('water',gap));
    return selected;
  });
  f.advance(15000); await f.pulse();
  assert.equal(f.requests.length,2,JSON.stringify(f.life.status()));
  assert.equal(result(f.requests[1]).status,'rejected');
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='sage'").place,'terrace');
  assert.equal(f.one('SELECT count(*) n FROM world_effects').n,0);
  f.say('还在这里吗？');
  f.replies.push(() => sdk.assistantText('我已经到广场了。'));
  await f.pulse();
  assert.deepEqual(data(f.requests[2]).scene.destinations.map(d => d.name),['潮池海岸']);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='sage'").place,'terrace');
  assert.deepEqual(f.view().heard,[]);
  committed(f.draw('bridge',gap));
  f.advance(6000);
  f.say('有人在灯塔附近吗？');
  f.replies.push(input => move(input,'isle-crossing'),() => tool('rest',{duration:60},'isle-rest'));
  await f.pulse();
  assert.equal(result(f.requests[4]).to,'灯塔广场');
  const proof = f.one(`SELECT n.callId, n.state, w.response, e.event_id AS eventId, g.state AS settled
    FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId JOIN world_effects e ON e.receipt_id=n.receiptId
    JOIN gate_attempt g ON g.id=n.attemptId JOIN gate_handoff h ON h.id=g.id
    WHERE n.callId='isle-crossing' AND n.state='returned' AND g.eligible=1`);
  assert.equal(proof.settled,'settled');
  assert.deepEqual(JSON.parse(proof.response).eventIds,[proof.eventId]);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='sage'").place,'square');
  assert.deepEqual(f.view().listeners,[]);
  assert.equal(f.view().isle.people.find(p => p.look==='sage').activity,'休息');
  assert.doesNotMatch(JSON.stringify(f.requests),/isle_landscape|resident-[a-f0-9]{8}-|player_binding|"canUndo"/);
});

test('潮见岛 · 合成原生当面回答、交接两端回执与实物归属，隔岸不能传话或送礼',async t => {
  const f = fixture(t,true);
  committed(f.act(f.view().floor[0].ref));
  f.go('beach'); committed(f.act(f.view().floor[0].ref));
  f.go('market'); f.use('craft'); f.go('square');
  const item = () => f.one("SELECT id,owner,holderId,revision FROM world_entities WHERE name='贝壳风铃'");
  const before = item();
  f.use('offer');
  assert.deepEqual(item(),before);
  f.life.start({confirmed:true,player:f.player});
  f.say('想听听这串风铃吗？');
  f.replies.push(input => tool('say',{text:'风起了。',targetRef:data(input).scene.residents[0].targetRef},'isle-say'),
    input => tool('handoff',{ref:data(input).scene.handoffs.find(h => h.label.startsWith('接受')).ref},'isle-accept'));
  await f.pulse();
  assert.equal(f.requests.length,2,JSON.stringify(f.life.status()));
  assert.equal(result(f.requests[1]).status,'committed');
  assert.deepEqual(f.view().heard.map(e => [e.name,e.text]),[['星渡','风起了。']]);
  assert.equal(f.one(`SELECT count(*) n FROM social_hearing h JOIN social_speeches s USING(eventId)
    WHERE s.speakerId='star' AND h.listenerId IN ('sage','tide')`).n,0);
  assert.equal(f.view().album[0].greetings,1);
  assert.deepEqual({...item()},{id:before.id,owner:'star',holderId:'star',revision:before.revision+1});
  assert.equal(f.one(`SELECT count(*) n FROM coast_exchange x JOIN native_calls n ON n.receiptId=x.receiptId
    JOIN world_calls w ON w.receipt_id=n.receiptId WHERE n.callId='isle-accept' AND n.state='returned'
    AND x.kind='accept' AND json_extract(w.response,'$.outcome')='committed'`).n,1);
  f.go('terrace');
  assert.deepEqual(f.view().heard,[]);
  assert.deepEqual(f.view().listeners.map(e => e.look),['sage']);
  assert.equal(f.view().life.actions.some(e => e.look==='star'),false);
});

test('潮见岛 · 重验行程中每处区域的授权，遮挡与隔离收回人物和可操作目标',t => {
  const f = fixture(t), first = f.view();
  f.core.setActorState('sage',{occluded:true});
  f.core.setActorState('tide',{isolatedZone:'offshore'});
  assert.deepEqual(f.view().isle.people.map(e => e.look),['star']);
  assert.deepEqual(f.view().listeners,[]);
  blocked(f.act(first.listeners[0].ref,{text:'听得到吗？'}));
  assert.equal(f.one('SELECT count(*) n FROM social_speeches').n,0);
  const walk = request(f.view().walk.ref,{walk:{...LANDINGS.market,run:false}});
  assert.equal(f.player.act(walk).status,'moving');
  const {motion} = f.view().walk;
  assert.ok(motion.path.some(point => regionAt(point)==='square'));
  f.core.setPlaceMeta('square',{isPrivate:true});
  assert.deepEqual(f.view().isle.people,[]);
  f.advance(motion.durationMs);
  blocked(f.player.query(walk.requestId));
  assert.equal(f.view().area,'terrace');
  const last = f.view().isle;
  f.authority.permissionVersion++;
  assert.equal(f.view().isle,undefined);
  assert.throws(() => f.player.act(command(last,'water',{points:[gap]})),/FORBIDDEN/);
  assert.equal(f.one('SELECT version FROM isle_landscape').version,1);
});

test('潮见岛 · 在临时写者注入回执故障，地形、版本与撤销栈同事务回滚',t => {
  const f = fixture(t), edit = command(f.view().isle,'water',{points:[gap]});
  f.store.tx(() => f.store.db.exec(`CREATE TEMP TRIGGER fail_layout_receipt BEFORE INSERT ON player_receipts
    WHEN NEW.kind='edit' BEGIN SELECT RAISE(ABORT,'TEST_RECEIPT_FAILURE'); END`));
  assert.throws(() => f.player.act(edit),/TEST_RECEIPT_FAILURE/);
  assert.equal(f.player.query(edit.requestId),null);
  const {map,version,canUndo,canRedo} = f.view().isle;
  assert.deepEqual({map,version,canUndo,canRedo},{map:original,version:1,canUndo:false,canRedo:false});
});

test('潮见岛 · 不将任一已有海港档隐式转为另一种地图',() => {
  using dir = mkdtempDisposableSync(join(tmpdir(),'ema-isle-layout-'));
  for (const isle of [true,false]) {
    const opts = {coast:true,harbor:true,isle,file:join(dir.path,String(isle)+'.sqlite')};
    labWorld(opts).core.close();
    assert.throws(() => labWorld({...opts,isle:!isle}),/LAYOUT_MISMATCH/);
    labWorld(opts).core.close();
  }
});
