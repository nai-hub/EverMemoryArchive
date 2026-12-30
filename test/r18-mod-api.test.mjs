import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {openTown} from '../src/town.mjs';
import {sha256,zip} from '../src/world-pack-archive.mjs';
import {packMod} from '../src/mod-loader.mjs';
import {sdk,create} from './ab-fixture.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};

const archives=[packMod(resolve('examples/mods/tide-notes')).toString('base64')];
const select={archives},clear={archives:[]};
const call=(api,op,w,body)=>api.handle({method:body?'POST':'GET',path:'/town/'+op,body,headers:{'content-type':'application/json',
  ...(w&&{'x-ema-world':w.worldInstanceId,'x-ema-generation':String(w.runGeneration),'x-ema-scope':w.scope})}});
async function ok(request) {
  const {status,body}=await request;assert.equal(status,200,JSON.stringify(body).slice(0,500));return body;
}
const confirm=({summary,revision},selection=select)=>({requestId:randomUUID(),summary,revision,...selection});
async function harness(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-r18-'));
  let api,waiter,calls=0;
  const grant={subject:'operator-1',permissionVersion:1,canRead:true,canManage:true};
  const config={projectId:'sample',folder:tmp.path,clock:()=>Date.UTC(2026,11,30),automatic:false,
    modAuthority:()=>({...grant}),options:{card,world,sdk,generate(){calls++;throw Error('unexpected model');}},
    createTown(opts) {
      const town=openTown(opts);
      return {...town,idle:()=>{
        if(waiter?.id!==opts.worldInstanceId) return town.idle();
        waiter.started.resolve();return waiter.done.promise;
      }};
    }};
  t.after(async()=>{waiter?.done.resolve();await api?.close();tmp.remove();assert.equal(calls,0);});
  api=await openUniverse(config);
  const request=(...args)=>call(api,...args);
  const worlds=async()=>(await ok(request('worlds'))).worlds;
  for(let i=0;i<2;i++) await ok(request('world/create',null,{requestId:randomUUID(),presetId:'preset.cyber_loft',version:'1.0.0'}));
  function audit(w) {
    const db=new DatabaseSync(join(tmp.path,'worlds',w.worldInstanceId,'town.sqlite'),{readOnly:true});
    try {
      const count=table=>db.prepare(`SELECT count(*) n FROM ${table}`).get().n;
      return {entities:count('world_entities'),attempts:count('gate_attempt'),
        manifest:db.prepare('SELECT digest FROM world_pack_manifests').get().digest};
    } finally {db.close();}
  }
  return {grant,request,worlds,audit,
    delay(w){waiter={id:w.worldInstanceId,started:Promise.withResolvers(),done:Promise.withResolvers()};return waiter;},
    async reopen(overrides){await api.close();api=await openUniverse({...config,...overrides});return worlds();}};
}
const list='world/mods',preview=list+'/preview',apply=list+'/apply';

test('R18-04/13 · two I11 worlds, only A changes its live catalog; no reseed, template mutation or model attempts',async t=>{
  const {request,worlds,reopen,audit}=await harness(t);
  let [a,b]=await worlds();const before=audit(a);
  assert.deepEqual(audit(b),before);assert.equal(before.attempts,0);
  await ok(request('create',a,{version:0,requestId:randomUUID(),...create('manual')}));
  const present=async w=>JSON.stringify((await ok(request('state',w))).world.ingredientCatalog??[]).includes('example.tide.kelp');
  assert.equal(await present(a),false);
  const p=await ok(request(preview,a,select));
  assert.equal(p.changes.enable[0].id,'example.tide');assert.equal(p.revision,0);
  assert.equal(await present(a),false);
  const body=confirm(p);
  assert.equal((await request(apply,b,body)).status,409);
  assert.equal((await ok(request(apply,a,body))).revision,1);
  assert.equal(await present(a),true);
  const old=a;
  [a,b]=await reopen();
  assert.equal((await request(list,old)).status,409);
  assert.equal(await present(a),true);assert.deepEqual((await ok(request(list,b))).mods,[]);
  assert.equal((await ok(request(apply,a,body))).replayed,true);
  await ok(request(apply,a,confirm(await ok(request(preview,a,clear)),clear)));
  assert.equal(await present(a),false);
  [a,b]=await reopen();
  assert.equal((await ok(request(list,a))).mods[0].enabled,false);
  assert.deepEqual(audit(a),before);assert.deepEqual(audit(b),before);
  assert.equal((await request(preview,a,{archives:['not a path']})).status,400);
  const bad=await request(preview,a,{archives:[packMod(resolve('examples/mods/reading-room')).toString('base64')]});
  assert.equal(bad.status,400);assert.equal(bad.body.diagnostic.file,'mod.json');
});

test('R18-13 · revoke before confirmation and while draining; regrant, read-only replay, absent provider',async t=>{
  const {grant,request,worlds,delay,reopen}=await harness(t);
  const [a,b]=await worlds();
  const prepare=async()=>confirm(await ok(request(preview,a,select)));
  assert.equal((await request(preview,a,{...select,canManage:true})).status,400);
  const first=await prepare();grant.canManage=false;
  assert.equal((await request(apply,a,first)).status,403);
  grant.permissionVersion++;grant.canManage=true;
  assert.equal((await request(apply,a,first)).status,409);
  for(const restore of [false,true]) {
    const token=await prepare(),fence=delay(a);
    const pending=request(apply,a,token);await fence.started.promise;
    assert.equal((await request('state',a)).status,409);
    assert.equal((await request('state',b)).status,200);
    grant.canManage=false;grant.permissionVersion++;
    if(restore) {grant.canManage=true;grant.permissionVersion++;}
    fence.done.resolve();assert.equal((await pending).status,restore?409:403);
    grant.canManage=true;grant.permissionVersion++;
    assert.equal((await ok(request(list,a))).revision,0);
  }
  const body=await prepare();grant.subject='operator-2';
  assert.equal((await request(apply,a,body)).status,409);grant.subject='operator-1';
  const result=await ok(request(apply,a,body));
  grant.canManage=false;grant.permissionVersion++;
  assert.equal((await ok(request(apply,a,body))).receiptId,result.receiptId);
  grant.canRead=false;
  assert.equal((await request(apply,a,body)).status,403);
  const [again]=await reopen({modAuthority:undefined});
  assert.equal((await request(list,again)).status,403);
  assert.equal((await request(apply,again,body)).status,403);
});

function desk(id,affordances) {
  const data=Buffer.from(JSON.stringify({schema:'ema.content/v1',defs:[{defId:'table',kind:'fixture',template:'desk',
    name:'书桌',tags:[],salienceTier:1,affordances}]}));
  const manifest={schema:'ema.mod/v1',id,version:'1.0.0',emaApi:'^1.0.0',layers:['L1'],requires:[],
    files:[{path:'content.json',size:data.length,sha256:sha256(data)}]};
  return zip([['mod.json',Buffer.from(JSON.stringify(manifest))],['content.json',data]]).toString('base64');
}

test('R18-13 · conflicting fixture sources cannot steal an old workshop build',async t=>{
  const {request,worlds}=await harness(t);
  const [a]=await worlds(),primary=desk('zulu',['sit']),secondary=desk('alpha',[]);
  const change=async archives=>{
    const body={archives};return ok(request(apply,a,confirm(await ok(request(preview,a,body)),body)));
  };
  await ok(request('create',a,{version:0,requestId:randomUUID(),...create('manual')}));
  await change([primary]);
  const state=await ok(request('state',a));
  assert.equal(state.world.templates.find(t=>t.id==='desk').defId,'zulu.table');
  const pending={requestId:randomUUID(),version:state.version,kind:'item',placeId:'loft',name:'书桌',template:'desk'};
  for(const archives of [[primary,secondary],[secondary,primary]]) {
    const conflict=await request(preview,a,{archives});
    assert.equal(conflict.status,400);assert.match(conflict.body.diagnostic.path,/template/);
  }
  await change([]);
  assert.equal((await request('build',a,pending)).body.error,'STALE_VERSION');
  await change([primary]);
  assert.equal((await request('build',a,pending)).body.error,'STALE_VERSION');
  const fresh=await ok(request('state',a));
  await ok(request('build',a,{...pending,version:fresh.version}));
});
