import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir,homedir } from 'node:os';
import { join,resolve } from 'node:path';
import { Socket } from 'node:net';
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import {openStore} from '../src/store.mjs';

if (!process.permission) {
  const root = mkdtempSync(join(tmpdir(),'ema4-sdk-'));
  const lib = resolve(process.env.PENGUIN_LIB || join(homedir(),'.penguin/lib'));
  try {
    const child = spawnSync(process.execPath,['--permission',`--allow-fs-read=${root}`,`--allow-fs-write=${root}`,
      `--allow-fs-read=${lib}`,`--allow-fs-read=${resolve(import.meta.dirname,'../plugin/workbenches/ema-friends/lib/atori.json')}`,`--allow-fs-read=${import.meta.dirname}`,`--allow-fs-read=${resolve(import.meta.dirname,'../src')}`,
      import.meta.filename,join(lib,'node_modules/@prismshadow/penguin-core/dist/index.js')],
    {cwd:root,env:{HOME:root,TMPDIR:root,PENGUIN_HOME:join(root,'local')},timeout:30000,stdio:'inherit'});
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {rmSync(root,{recursive:true});}
} else {
  globalThis.fetch = Socket.prototype.connect = () => {throw Error('OFFLINE');};
  const sdk = await import(process.argv[2]);
  assert.equal(sdk.buildInfo().version,'0.2.23');
  for (const mode of ['text','take','limited','duplicate','conflict','withdraw','unavailable','foreign','ambiguous']) {
    const policy = {...fixturePolicy,textBytes:8192,outputUnits:512,rounds:3,
      taskBudget:60000,personaBudget:60000,worldBudget:60000,sharedBudget:60000,rootBudget:60000,
      textAttempts:mode === 'limited'?1:3};
    const args = {file:resolve(`${mode}.sqlite`),projectId:'p',worldInstanceId:'w',policy};
    const core = openCore(args);
    core.register({personaId:'a',profile:'A',tools:['observe','take']});
    core.register({personaId:'b',profile:'B',tools:[]});
    core.seed({places:[{id:'r',name:'room',neighbors:['g']},{id:'g',name:'garden'}],
      actors:[{personaId:'a',placeId:'r'},{personaId:'b',placeId:'g'}],items:[{id:'x',name:'book',placeId:'r'}]});
    const wake = core.signal({personaId:'a',sourceId:'1',contentRef:'fixture',deadline:Date.now()+120000});
    const consumed = core.consume(wake);
    assert.ok(core.confirm(consumed));
    let count = 0;
    const returns = [];
    const synthetic = async ({wire}) => {
      count++;
      const {messages} = JSON.parse(wire);
      const out = messages.find(m => m.type==='tool_call_output');
      if (out) returns.push([out.tool_call_id,JSON.parse(out.output)]);
      if (mode === 'text') return sdk.assistantText('{"name":"observe","arguments":{}}');
      if (count===1) return sdk.toolCall({name:'observe',toolCallId:'one',arguments:'{}'});
      if (count===2) {
        const itemRef = mode==='foreign' ? 'wrong' : returns[0][1].items[0].itemRef;
        if (mode==='ambiguous') return sdk.toolCall({name:'take',toolCallId:'two',
          arguments:`{"itemRef":"wrong","itemRef":"${itemRef}"}`});
        if (mode==='withdraw') core.rotate('a',1,{enabled:false,tools:[]});
        if (mode==='duplicate') return sdk.toolCall({name:'observe',toolCallId:'one',arguments:'{}'});
        return sdk.toolCall({name:'take',toolCallId:mode==='conflict'?'one':'two',arguments:JSON.stringify({itemRef})});
      }
      return sdk.assistantText('done');
    };
    const result = await core.run('a',mode==='unavailable'?null:{sdk,synthetic});
    core.close();
    const restart = openCore(args);
    const delivered = restart.drain();
    assert.equal(restart.drain(),0);
    const stats = restart.stats();
    restart.close();
    const {db,close} = openStore(args);
    const effects = db.prepare('SELECT count(*) n FROM world_effects').get().n;
    const memories = db.prepare('SELECT count(*) n FROM experiences').get().n;
    assert.equal(db.prepare("SELECT count(*) n FROM experiences WHERE personaId='b'").get().n,0);
    close();
    console.log(mode,result.outcome,{count,delivered,effects,memories,spent:stats.spent});
    assert.equal(count,({text:1,limited:1,withdraw:2,unavailable:0})[mode]??3);
    assert.equal(stats.settled,count);
    assert.equal(result.outcome,({limited:'BUDGET_DENIED',withdraw:'STALE_VERSION',unavailable:'CAPABILITY_UNAVAILABLE'})[mode]??'completed');
    assert.equal(effects,Number(mode==='take'));
    assert.equal(delivered,['text','unavailable'].includes(mode)?0:1+effects);
    assert.equal(memories,mode==='withdraw'?0:delivered);
    if (count===3) {
      assert.equal(returns[0][0],'one');
      assert.equal(returns[1][0],['duplicate','conflict'].includes(mode)?'one':'two');
      assert.equal(returns[1][1].status,({take:'committed',duplicate:'observed'})[mode]??'rejected');
    }
  }
  const {lifeScenarios}=await import('./life-sdk.mjs');
  await lifeScenarios(sdk);
  const {phase6Scenarios}=await import('./phase6-sdk.mjs');
  await phase6Scenarios(sdk);
  await import('./seed-friends.mjs');
}
