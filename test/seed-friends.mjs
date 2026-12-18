// Offline SDK regression only. This script and the synthetic adapter never ship with the workbench.
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {Socket} from 'node:net';
import {receive} from './fixture-inbox.mjs';
if (!process.permission) throw Error('Run via test:sdk in the isolated child');
globalThis.fetch=Socket.prototype.connect=()=>{throw Error('OFFLINE');};
const sdk=await import(process.argv[2]);
const personaId='atori-preview-01', file=resolve('sample.sqlite');
const policy={...fixturePolicy,textBytes:16384,outputUnits:1024,rounds:3,taskBudget:120000,
  personaBudget:240000,worldBudget:240000,sharedBudget:240000,rootBudget:120000};
const core=openCore({file,policy,projectId:'ema-preview',worldInstanceId:'seaside-v1'});
const profile=[card.name,card.identity,...card.traits,...card.emotions,...card.habits,card.tone,...card.style,...card.boundaries].join('\n');
core.register({personaId,profile,tools:['read','move','changePlan','rememberIntent']});
core.seed({places:[{id:'study',name:'海边小屋 · 书房',neighbors:['terrace']},{id:'terrace',name:'海景露台',neighbors:['study']}],
  actors:[{personaId,placeId:'study'}],items:[
    {id:'book',name:'《潮池手记》',kind:'book',placeId:'study',pages:[
      '退潮后，礁石之间留下一个个小水洼。把脸凑近水面，先看到的是一小片天空。',
      '等倒影散开，一枚贝壳忽然迈着细腿走了。寄居蟹背着自己的家，沿石缝慢慢爬。',
      '岸边的水位又升了起来。两片小小的海连成一片，贝壳也消失在波纹里。']},
    {id:'cup',name:'一杯凉水',kind:'water',portions:1,placeId:'study'},
    {id:'plant',name:'薄荷盆栽',placeId:'terrace'}]});
async function sample(sourceId,steps) {
  const ack=core.consume(core.signal({personaId,sourceId,contentRef:'fixture',deadline:Date.now()+60000}));
  assert.ok(core.confirm(ack));
  let i=0;
  const result=await core.run(personaId,{sdk,synthetic:({wire})=>{
    const {messages,input}=JSON.parse(wire);
    assert.equal(input.profile,profile);
    if (i) assert.equal(JSON.parse(messages.find(m=>m.type==='tool_call_output').output).status,steps[i-1][1]);
    const next=steps[i++];
    if (!next) return sdk.assistantText('');
    const [name,,args]=next;
    return sdk.toolCall({name,toolCallId:`sample-${i}`,arguments:JSON.stringify(args(input))});
  }});
  assert.ok(['completed','silent'].includes(result.outcome),result.outcome);
  assert.equal(i,steps.length+1);
  core.drain();
}
await sample('fixture-1',[
  ['rememberIntent','committed',()=>({operation:'create',text:'想了解潮池里的寄居蟹。'})],
  ['changePlan','scheduled',input=>({operation:'add',goalRef:input.scene.destinations[0].destinationRef,
    planRef:input.plan.planRef,timeWindow:{startAt:300,endAt:900,timeZone:'UTC'}})]]);
await sample('fixture-2',[['read','accepted',input=>({itemRef:input.scene.items.find(i=>i.uses?.includes('read')).itemRef})]]);
assert.equal(core.stats().attempts,5);
core.advance(60);core.drain();
core.advance(360);core.drain();
assert.equal((await receive(core)).visible.response,'CAPABILITY_UNAVAILABLE');
core.close();
console.log('Former offline sample verified separately');
