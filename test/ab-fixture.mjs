import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {companionBilibili} from '../src/town-bilibili.mjs';
import {openTown} from '../src/town.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));
const tool=(name,args={},toolCallId=randomUUID())=>sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId});
const result=i=>JSON.parse(i.messages.findLast(m=>m.payload?.type==='tool_call_output').payload.output);
const data=i=>JSON.parse(i.systemPrompt.split('\n').at(-1));
const create=id=>({id,name:id,address:'朋友',profile:'喜欢在海边读书',training:'',avatar:''});
const settings=(id,more)=>({id,budget:1,leisure:0,limit:60,sharing:false,thinking:'high',...more});
function setup(t,options={}) {
  const dir=mkdtempSync(join(tmpdir(),'ema7-test-')),headers={'content-type':'application/json'};
  let ms=Date.UTC(2026,10,7),allowed=true;
  const reply=[],requests=[],routes=[],outputs=[];
  // Capture the SDK return independently of a subsequent inference request.
  const observedSDK={...sdk,toolCallOutput(args){
    const event=sdk.toolCallOutput(args);
    outputs.push(structuredClone(event));
    return event;
  }};
  const args={sdk:observedSDK,file:join(dir,'town.sqlite'),projectId:'demo',world,card,clock:()=>ms,automatic:false,
    authorized:()=>allowed,async generate({wire,permit,model}) {
      routes.push(model?.id);
      assert.equal(permit(Buffer.byteLength(wire)),true);
      const input=JSON.parse(wire);requests.push(input);
      const fn=reply.shift();
      const value=fn?await fn(input):sdk.assistantText('收到啦。');
      return {inputUnits:1000,outputUnits:52,value:Array.isArray(value)?value:[value]};
    },...options};
  if (options.bili) args.adapters={bilibili:companionBilibili({worldInstanceId:'seaside-town-1',folder:dir,now:args.clock,...options.bili})};
  let api=openTown(args);
  const db=new DatabaseSync(args.file);
  const one=(q,...a)=>db.prepare(q).get(...a);
  async function call(op,b,status=200,host=api) {
    const r=await host.handle({method:b?'POST':'GET',path:'/town/'+op,headers,body:b});
    assert.equal(r.status,status,op+': '+r.body?.error);return r.body;
  }
  const state=()=>call('state');
  const send=async(op,b,status=200)=>call(op,{requestId:randomUUID(),version:(await state()).version,...b},status);
  const add=id=>send('create',create(id));
  const say=(room,text,mention=null)=>send('message',{room,text,mention});
  const wait=(s=6)=>ms+=s*1000;
  const pulse=(autonomy=true)=>api.pulse(autonomy);
  const restart=async(downtime=0)=>{
    await api.close();
    if (downtime) wait(downtime);
    if (options.bili) args.adapters={bilibili:companionBilibili({worldInstanceId:'seaside-town-1',folder:dir,now:args.clock,...options.bili})};
    api=openTown(args);
  };
  t.after(async()=>{await api.close();db.close();rmSync(dir,{recursive:true,force:true});});
  return {dir,routes,outputs,handle:req=>api.handle(req),gateway:(...a)=>api.gateway(...a),one,state,send,add,say,wait,pulse,requests,reply,args,call,restart,db,authorize:v=>{allowed=v;}};
}
export {setup,tool,settings,data,result,world,card,sdk,create};
