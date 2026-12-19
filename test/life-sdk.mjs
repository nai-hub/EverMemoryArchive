import assert from 'node:assert/strict';
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import {openStore} from '../src/store.mjs';
import {resolve} from 'node:path';

// No SDK lookalike, no raw dispatch. These are the only scripted choices,
// supplied by the deterministic model inside the isolated test process.
export async function lifeScenarios(sdk) {
  const window={startAt:10,endAt:80,timeZone:'UTC'};
  for (const mode of ['intent','plan','cancel','read','eat','sleep','recall','revise','rest','drink','move','malformed','session','withdraw-due']) {
    const policy={...fixturePolicy,textBytes:16384,outputUnits:1024,rounds:3,taskBudget:120000,
      personaBudget:240000,worldBudget:240000,sharedBudget:240000,rootBudget:120000};
    const args={file:resolve(`life-${mode}.sqlite`),projectId:'p',worldInstanceId:'w',policy};
    let core=openCore(args);
    core.register({personaId:'a',profile:'A',tools:['viewPlan','changePlan','rememberIntent','move','read','eat','drink','rest','sleep','controlActivity','recall']});
    core.seed({places:[{id:'r',name:'Room',neighbors:['g']},{id:'g',name:'Garden'}],actors:[{personaId:'a',placeId:'r'}],
      items:[{id:'one',name:'book',placeId:'r',kind:'book',pages:['Only page']},
        {id:'two',name:'water',placeId:'r',kind:'water',portions:1},{id:'three',name:'apple',placeId:'r',kind:'food',portions:1}]});
    let count=0,turns=0,route=null;
    async function decide(...choices) {
      const ack=core.consume(core.signal({personaId:'a',route,contentRef:'suggestion',sourceId:`s${++turns}`,deadline:Date.now()+30000}));
      core.confirm(ack);
      const results=[];
      let round=0;
      const out=await core.run('a',{sdk,synthetic:({wire})=>{
        const {input,messages}=JSON.parse(wire);
        count++;
        if(round) {
          const result=messages.find(m=>m.type==='tool_call_output');
          assert.equal(result.tool_call_id,`c${round}`);
          results.push(JSON.parse(result.output));
        }
        const choose=choices[round++];
        if(!choose) return sdk.assistantText('done');
        const [name,params]=choose(input,results.at(-1));
        return sdk.toolCall({name,toolCallId:`c${round}`,arguments:typeof params==='string'?params:JSON.stringify(params)});
      }});
      assert.equal(out.outcome,'completed',mode);
      assert.equal(results.length,choices.length);
      return results;
    }
    const wish=()=>['rememberIntent',{operation:'create',text:'consider reading'}];
    if (mode==='withdraw-due') {
      const [,plan]=await decide(wish,(input,r)=>['changePlan',{operation:'add',planRef:input.plan.planRef,
        goalRef:r.intentRef,timeWindow:window}]);
      assert.equal(plan.status,'scheduled');
    }
    if (mode==='session') {
      route={channelPluginId:'chat',accountRef:'account',externalConversationRef:'private',ownerId:'owner',
        audienceRef:'alice',scope:'private',senderRef:'alice',bindingVersion:1};
      const [intent,plan]=await decide(wish,(input,r)=>['changePlan',{operation:'add',planRef:input.plan.planRef,
        goalRef:r.intentRef,timeWindow:window}]);
      assert.ok(intent.intentRef); assert.equal(plan.status,'scheduled');
      core.drain();core.close();core=openCore(args);
      route={...route,externalConversationRef:'group',scope:'group',audienceRef:'all'};
      const [recalled]=await decide(input=>{
        assert.deepEqual(input.plan.items,[]); assert.deepEqual(input.plan.intentions,[]);
        assert.deepEqual(input.memories,[]);
        return ['recall',{query:'consider reading'}];
      });
      assert.deepEqual(recalled.memories,[]);
    }
    if (mode==='intent') assert.equal((await decide(wish))[0].status,'committed');
    if (mode==='revise') {
      const [,r]=await decide(wish,(_,v)=>['rememberIntent',{operation:'revise',intentRef:v.intentRef,text:'consider resting'}]);
      assert.equal(r.text,'consider resting');
    }
    if (mode==='plan'||mode==='cancel') {
      const add=input=>['changePlan',{operation:'add',timeWindow:window,planRef:input.plan.planRef,goalRef:input.scene.destinations[0].destinationRef}];
      const [created,changed]=await decide(add,...(mode==='cancel'?[(_,r)=>['changePlan',{operation:'cancel',planRef:r.planRef,itemRef:r.itemRef}]]:[]));
      assert.equal(created.status,'scheduled');
      if(changed) assert.equal(changed.status,'cancelled');
    }
    if (mode==='malformed') {
      const [bad]=await decide(input=>['changePlan',`{"operation":"add","planRef":"${input.plan.planRef}","goalRef":"${input.scene.destinations[0].destinationRef}","timeWindow":{"startAt":1,"startAt":2,"endAt":3,"timeZone":"UTC"}}`]);
      assert.equal(bad.status,'rejected');
    }
    if (mode==='move') assert.equal((await decide(input=>['move',{destinationRef:input.scene.destinations[0].destinationRef}]))[0].status,'committed');
    if (['read','eat','drink','recall'].includes(mode)) {
      const name=mode==='recall'?'read':mode;
      const [receipt]=await decide(input=>[name,{itemRef:input.scene.items.find(i=>i.uses.includes(name)).itemRef}]);
      assert.equal(receipt.status,name==='read'?'accepted':'committed');
      assert.ok(!JSON.stringify(receipt).includes('Only page'));
    }
    if (mode==='sleep'||mode==='rest') {
      const [receipt]=await decide(()=>[mode,{duration:20}]);
      assert.equal(receipt.status,'accepted');
    }
    core.close();core=openCore(args);
    assert.deepEqual(core.advance(9).appointments,[]);
    assert.deepEqual(core.advance(10).appointments,mode==='plan'?['completed']:['session','withdraw-due'].includes(mode)?['due']:[]);
    if (['session','withdraw-due'].includes(mode)) {
      assert.equal((await core.run('a',null)).outcome,'idle');
      core.drain();
      assert.equal(core.advance(10).reminders,1);
    }
    if(mode==='withdraw-due') {
      const stale=await core.run('a',{sdk,synthetic:({wire})=>{
        count++;
        const {input}=JSON.parse(wire);
        return sdk.toolCall({name:'rememberIntent',toolCallId:'withdraw',arguments:JSON.stringify({operation:'withdraw',
          intentRef:input.plan.intentions[0].intentRef})});
      }});
      assert.equal(stale.outcome,'STALE_VERSION');
      assert.equal(core.reconcile(),0);
      assert.deepEqual(await decide(),[]);
    }
    if(mode==='session') {
      core.advance(80);
      assert.equal((await core.run('a',{sdk,synthetic:()=>{count++;throw Error('late');}})).outcome,'idle');
    } else core.advance(60);
    assert.equal(core.advance(mode==='session'?80:60).activities,0);
    core.drain();assert.equal(core.drain(),0,mode);
    if (mode==='recall') {
      const [memory]=await decide(()=>['recall',{query:'Only page'}]);
      assert.equal(memory.status,'recalled');
      assert.equal(memory.memories[0].description.text,'Only page');
    }
    assert.equal(core.stats().attempts,count);
    core.close();
    const s=openStore(args);
    const n=table=>s.db.prepare(`SELECT count(*) n FROM ${table}`).get().n;
    assert.equal(n('appointments'),Number(['plan','cancel','session','withdraw-due'].includes(mode)));
    assert.equal(n('intentions'),Number(['intent','revise','session','withdraw-due'].includes(mode)));
    assert.equal(n('world_effects'),Number(mode==='plan'||mode==='move'));
    if(mode==='withdraw-due') {
      assert.equal(s.db.prepare("SELECT state FROM native_calls WHERE callId='withdraw'").get().state,'committed_stale');
      assert.equal(s.db.prepare('SELECT active FROM intentions').get().active,0);
    }
    assert.equal(n('experiences'),n('cognition_history'));
    assert.equal(n('facts'),n("inbox WHERE consumerId='personal' AND purpose='memory'"));
    assert.equal(n("facts WHERE kind='plan.changed'"),n("inbox WHERE consumerId='schedule' AND purpose='due'"));
    assert.equal(n('outbox'),n('inbox'));
    assert.equal(n("outbox WHERE state!='confirmed'"),0);
    if (['sleep','rest','read','recall'].includes(mode)) assert.equal(s.db.prepare('SELECT status FROM mat_activities').get().status,'completed');
    console.log('life',mode,{count,events:n('facts'),memories:n('cognition_history')});
    s.close();
  }
}
