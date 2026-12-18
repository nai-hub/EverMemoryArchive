import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {createGate,fixturePolicy} from '../src/gate.mjs';
import {once} from 'node:events';
const [file,personaId,activityId] = process.argv.slice(2);
const store = openStore({file,projectId:'p',worldInstanceId:'w',clock:()=>100});
const rt = runtime(store);
const gate = createGate({...store,authorize:rt.authorize,policy:{...fixturePolicy,worldBudget:3040}});
process.send('ready');
await once(process,'message');
if (activityId) {
  const {delivery}=await import('../src/delivery.mjs');
  const {stages}=await import('../src/stages.mjs');
  const engine=stages({...store,publish:delivery({...store,person:rt.person}).publish,
    authorize:(a,r)=>r===`grant:${a.turnId}` && rt.person(a.personaId).permissionVersion===a.permissionVersion});
  const grant=engine.acquire(activityId,1,1);
  const result=grant && engine.commit(grant);
  store.close();
  process.send(!!result);
  process.disconnect();
} else {
const c = rt.claim(personaId);
let received = 0;
const res = c && await gate.run(c,{kind:'text',key:'1',round:1,wire:'x'.repeat(1000)},async () => {
  received++;
  return {value:'done',outputUnits:200};
});
store.close();
process.send({claimed:!!c,received,ok:!!res?.ok});
process.disconnect();
}
