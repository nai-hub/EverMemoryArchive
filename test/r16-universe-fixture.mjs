import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {acquireWriter} from '../src/town-maintenance.mjs';
import {card,world,sdk,create} from './ab-fixture.mjs';

// Managed temporary worlds, one controllable clock and the normal scoped I11 API.
export async function universeFixture(t,options={},start=Date.UTC(2026,1,1)) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-passage-')),folder=tmp.path;
  let api,time=start,calls=0;
  const {draftRoute,...townOptions}=options;
  const config={folder,draftRoute,projectId:'test',automatic:false,clock:()=>time,options:{world,card,sdk,generate:async()=>{calls++;throw Error('unexpected');},...townOptions}};
  const boot=async()=>{api=await openUniverse(config);};
  const close=()=>api.close();
  t.after(async()=>{await close();tmp.remove();});
  const path=w=>w?join(folder,'worlds',w.worldInstanceId,'town.sqlite'):join(folder,'universe.sqlite');
  const read=(w,q,...args)=>{const db=new DatabaseSync(path(w),{readOnly:true});try{return db.prepare(q).all(...args);}finally {db.close();}};
  async function edit(w,sql) {
    await close();const release=acquireWriter(folder),child=w && acquireWriter(join(folder,'worlds',w.worldInstanceId));
    try {const db=new DatabaseSync(path(w));try {db.exec(sql);} finally {db.close();}}finally {child?.();release();}
    await boot();
  }
  const previews=new Set(['growth','world/growth','world/history','world/template','world/import','world/export','world-pack/validate']);
  async function req(op,w,body,status=200,query) {
    const headers={'content-type':'application/json'};
    if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const r=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && (previews.has(op)?body:{requestId:randomUUID(),...body}),query});
    assert.equal(r.status,status,`${op}: ${r.body.error}`);return r.body;
  }
  const list=async()=> (await req('worlds')).worlds;
  const state=w=>req('state',w);
  const add=async(w,id)=>req('create',w,{...create(id),version:(await state(w)).version});
  const preview=w=>req('world/transfer/preview',w);
  async function command(w,name) {
    const {candidates,target}=await preview(w);
    const c=candidates.find(p=>p.name===name);assert.ok(c);
    const {ref,generation,source}=c;return {confirmation:'administrative',requestId:randomUUID(),ref,generation,source,target};
  }
  await boot();
  const advance=seconds=>{time+=seconds*1000;};
  return {config,req,read,edit,list,state,add,preview,command,boot,close,advance,calls:()=>calls,
    pulse:async(seconds=60)=>{advance(seconds);return api.pulse();}};
}
