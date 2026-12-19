import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {townTools,toolCatalogVersion} from '../src/tool-catalog.mjs';
import {material} from '../src/material.mjs';
import {delivery} from '../src/delivery.mjs';
import {createWorld} from '../src/world.mjs';
import {randomUUID} from 'node:crypto';

export const seed={places:[{id:'desk',name:'桌边',temperature:'cold'}],items:[],
  actors:['reader','other'].map(personaId=>({personaId,placeId:'desk'})),objects:[
    {rule:1,shape:'vessel',placeId:'desk',name:'壶',id:'jug',capacity:3,water:1},
    {rule:1,shape:'vessel',placeId:'desk',name:'杯',id:'cup',capacity:1},
    {rule:1,shape:'vessel',placeId:'desk',name:'小杯',id:'small',capacity:1},
    {rule:1,shape:'storage',placeId:'desk',name:'柜',id:'storage',capacity:2},
    {rule:1,shape:'solid',inside:'storage',name:'笔',id:'pencil'},
    {rule:1,shape:'storage',placeId:'desk',name:'盒',id:'box',capacity:1,opened:true},
    {rule:1,shape:'panel',placeId:'desk',name:'窗',id:'window',fixed:true},
  ]};
export function start(file=':memory:',initial=seed){
  const scope={projectId:'c',worldInstanceId:'object-pilot'},store=openStore({...scope,file,clock:()=>1000});
  try {
    const rt=runtime(store),deps={...store,person:rt.person,clock:()=>555};
    const events=delivery(deps),body=material({...deps,publish:events.publish});
    const world=createWorld({...deps,body,publish:events.publish,authorize:c=>{
      const p=rt.person(c.personaId);
      return !!p?.enabled && c.permissionVersion===p.permissionVersion && c.runtimeGeneration===p.runtimeGeneration;
    }});
    if(initial){
      for(const a of initial.actors) rt.register({...a,profile:'test',tools:townTools,catalogVersion:toolCatalogVersion});
      world.seed(initial);
    }
    const actor=personaId=>({...scope,personaId,turnId:'turn-'+personaId,runtimeGeneration:1,permissionVersion:1,
      leaseId:'L',attemptId:'A',rootEventId:'R',expiresAt:99999});
    const one=(q,...v)=>store.db.prepare(q).get(...v);
    const refs=c=>Object.fromEntries(['items','inventory'].flatMap(key=>world.snapshot(c)[key]).map(x=>[x.name,x]));
    const action=(name,args)=>({name,args,callId:randomUUID()});
    const pour=(c,to='杯',from='壶')=>{
      const view=refs(c),{itemRef:targetRef,affordanceRef}=view[to];
      return action('use',{targetRef,affordanceRef,inputRefs:[view[from].itemRef]});
    };
    return {...store,one,actor,refs,pour,action,world,rt,events};
  }catch(e){store.close();throw e;}
}
if(process.send && process.argv[2]==='c-object-race'){
  const f=start(process.argv[3],null),c=f.actor(process.argv[4]),cmd=f.pour(c,c.personaId==='reader'?'杯':'小杯');
  process.once('message',()=>{try{process.send(f.world.dispatch(c,cmd).visible.status);}finally{f.close();process.disconnect();}});
  process.send('ready');
}
