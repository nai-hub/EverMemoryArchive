import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,data,result,sdk,settings} from './ab-fixture.mjs';
import {perceptionCatalogVersion} from '../src/tool-catalog.mjs';

const hour=3600;
const at=(day,h)=>new Date(2026,5,day,h).getTime()/1000;
function town(t,start,options={}) {
  let tick=start;
  const f=setup(t,{worldClock:()=>tick,bodyRule:2,catalogVersion:perceptionCatalogVersion,sleepConsolidation:false,...options});
  const gate=()=>f.one('SELECT count(*) n FROM gate_attempt').n;
  const next=id=>f.one('SELECT nextAt FROM town_people WHERE id=?',id).nextAt;
  const session=id=>f.one('SELECT session FROM town_people WHERE id=?',id).session;
  const advance=seconds=>{tick+=seconds;f.wait(seconds);};
  return {...f,advance,gate,next,session,tick:()=>tick,now:f.args.clock};
}
const intent=(reconsiderAt,extra={})=>()=>tool('rememberIntent',{operation:'create',scope:'personal',text:'合成续办点',reconsiderAt,...extra});
async function sleep(f,id,duration,...choices) {
  await f.say(f.session(id),'合成输入');
  f.reply.push(...choices,()=>tool('sleep',{duration}),()=>sdk.assistantText('收到。'));
  assert.equal(await f.pulse(false),'completed');
  assert.equal(f.one(`SELECT stage FROM mat_activities WHERE personaId=? AND action='sleep' AND status='active'`,id)?.stage,'preparing');
}

test('R17-09 · same hour and identity, repeated completed sleeps vs no evidence',async t=>{
  async function sample(wakeHour,probeHour) {
    const f=town(t,at(1,0));
    await f.add('aa');
    if (wakeHour!==null) for (const d of [2,3]) {
      f.advance(at(d,wakeHour)-6*hour-30-f.tick());
      await sleep(f,'aa',6*hour);
      f.advance(6*hour+30);
      await f.pulse(false);
      assert.equal(f.one(`SELECT count(*) n FROM mat_activities WHERE action='sleep' AND stage='awake' AND status='completed'`).n,d-1);
    }
    f.advance(at(4,probeHour)-f.tick());
    const before=f.gate();
    assert.equal(await f.pulse(),'completed');
    assert.equal(f.gate()-before,1);
    const candidate=f.next('aa'),delay=candidate-f.now();
    f.advance(Math.ceil(delay/1000)-1);
    await f.pulse();
    assert.equal(f.gate()-before,1);
    f.advance(1);
    assert.equal(await f.pulse(),'completed');
    const {opened}=f.one('SELECT opened FROM gate_attempt ORDER BY seq DESC LIMIT 1');
    assert.ok(opened>=candidate && opened<candidate+1000);
    assert.equal(f.gate()-before,2);
    return delay/60000;
  }
  for (const h of [5,1]) {
    const early=await sample(5,h),late=await sample(11,h),unknown=await sample(null,h);
    t.diagnostic(JSON.stringify({h,early,late,unknown}));
    assert.ok(unknown>=75 && unknown<=90);
    assert.ok((h===5?early:late)>=45 && (h===5?early:late)<unknown);
    assert.ok((h===5?late:early)>=75);
  }
});

test('R17-09 · due personal points merge into one existing clock slot; no point, private and expired stay idle',async t=>{
  for (const mode of ['none','session','expired','due']) {
    const f=town(t,at(1,12));
    await f.add('aa');
    const due=f.tick()+1200;
    const choices={none:[],session:[intent(due,{scope:'session'})],expired:[intent(due,{expiresAt:due+60})],due:[intent(due),intent(due+60)]};
    await sleep(f,'aa',hour,...choices[mode]);
    const before=f.gate();
    f.advance(3300);
    await f.pulse();
    assert.equal(f.one('SELECT stage FROM mat_activities').stage,'asleep');
    assert.equal(f.gate(),before);
    f.advance(330);
    await f.pulse(false);
    assert.equal(f.one('SELECT stage FROM mat_activities').stage,'awake');
    assert.equal(f.gate(),before);
    const delay=f.next('aa')-f.now();
    const outcome=await f.pulse();
    t.diagnostic(JSON.stringify({mode,delay,outcome,attempts:f.gate()-before}));
    if (mode==='due') {
      assert.equal(delay,0);
      assert.equal(outcome,'completed');
      assert.equal(data(f.requests.at(-1)).plan.intentions.filter(i=>i.readyForReconsider).length,2);
      assert.equal(f.one(`SELECT count(*) n FROM stimuli WHERE contentRef='initiative'`).n,1);
    } else assert.ok(delay>=35*60000);
    await f.pulse();
    assert.equal(f.gate()-before,+(mode==='due'));
    assert.equal(f.gate(),f.requests.length);
  }
});

for (const duration of [120,3600]) test(`R17-09 · queued reminder in sleep (${duration}s) keeps its original deadline`,async t=>{
  const f=town(t,at(1,12));
  await f.add('aa');
  const startAt=f.tick()+120;
  await sleep(f,'aa',duration,intent(startAt),i=>tool('changePlan',{operation:'add',planRef:data(i).plan.planRef,
    goalRef:result(i).intentRef,timeWindow:{startAt,endAt:startAt+180,timeZone:'UTC'}}));
  const before=f.gate();
  f.advance(120);
  await f.pulse();
  f.advance(1);
  await f.pulse();
  assert.equal(f.one('SELECT stage FROM mat_activities').stage,'asleep');
  assert.equal(f.one('SELECT outcome FROM reconsider')?.outcome,'queued');
  const reminder=()=>f.one(`SELECT t.state FROM turns t JOIN stimuli s USING(wakeId) WHERE s.contentRef='plan-due'`).state;
  assert.equal(reminder(),'queued');
  assert.equal(f.gate(),before);
  f.advance(duration+30-121);
  const expired=duration===3600;
  assert.equal(await f.pulse(),expired?undefined:'completed');
  assert.equal(reminder(),expired?'EXPIRED':'completed');
  assert.equal(f.one(`SELECT count(*) n FROM turns c JOIN stimuli s USING(wakeId) JOIN turns p ON p.turnId=c.parentTaskRef
    WHERE s.contentRef='plan-due' AND c.rootEventId=p.rootEventId AND c.rootDeadline=p.rootDeadline AND c.expiresAt<=p.rootDeadline`).n,1);
  await f.pulse();
  assert.equal(f.gate()-before,expired?0:1);
  assert.equal(f.one('SELECT count(DISTINCT root) n FROM gate_attempt').n,1);
});

test('R17-09 · DM while asleep takes precedence; no duplicate idle and no unbounded sibling wake',async t=>{
  const f=town(t,at(1,12));
  await f.add('aa');
  await sleep(f,'aa',hour,intent(f.tick()+300));
  f.advance(hour);
  await f.pulse(false);
  const before=f.gate();
  await f.say(f.session('aa'),'插入');
  await f.pulse();
  assert.equal(f.gate(),before);
  f.advance(30);
  assert.equal(await f.pulse(),'completed');
  assert.match(f.one('SELECT contentRef FROM stimuli ORDER BY rowid DESC').contentRef,/^letter:/);
  const delay=f.next('aa')-f.now();
  assert.ok(delay>=15*60000);
  await f.pulse();
  assert.equal(f.gate()-before,1);
  assert.equal(f.one(`SELECT count(*) n FROM stimuli WHERE contentRef='initiative'`).n,0);
  t.diagnostic(JSON.stringify({reason:'letter',delay,attempts:f.gate()-before}));
});

test('R17-09 · exhausted allowance denies a due candidate once, without a gate submission or retry',async t=>{
  const f=town(t,at(1,12),{budgetMode:'enforced'});
  await f.add('aa');
  await f.send('settings',settings('aa',{limit:3,leisure:1}));
  await sleep(f,'aa',hour,intent(f.tick()+300));
  const before=f.gate();
  assert.equal(before,3);
  f.advance(hour+30);
  await f.pulse(false);
  assert.equal(f.next('aa'),f.now());
  const outcome=await f.pulse();
  assert.equal(outcome,'BUDGET_DENIED');
  assert.equal(f.one(`SELECT state FROM turns JOIN stimuli USING(wakeId) WHERE contentRef='initiative'`).state,outcome);
  await f.pulse();
  await f.restart();
  f.advance(31);
  await f.pulse();
  assert.equal(f.gate(),before);
  assert.equal(f.requests.length,before);
  assert.equal(f.one(`SELECT count(*) n FROM stimuli WHERE contentRef='initiative'`).n,1);
  t.diagnostic(JSON.stringify({reason:outcome,delay:f.next('aa')-f.now(),attempts:f.gate()-before}));
});

test('R17-09 · two peers, one clock slot each across restart and concurrent pulses',async t=>{
  const f=town(t,at(1,12));
  for (const id of ['aa','bb']) {
    await f.add(id);
    await sleep(f,id,hour,intent(f.tick()+300));
  }
  const before=f.gate();
  f.advance(3200);
  await f.pulse();
  await f.restart();
  f.advance(430);
  await f.pulse(false);
  for (const id of ['aa','bb']) assert.equal(f.next(id),f.now());
  await f.restart();
  await f.pulse();
  assert.equal(f.gate(),before);
  f.advance(30);
  await Promise.all([f.pulse(),f.pulse()]);
  assert.equal(f.gate()-before,1);
  await f.pulse();
  await f.pulse();
  assert.equal(f.gate()-before,2);
  assert.equal(f.requests.length,f.gate());
  assert.deepEqual(f.db.prepare(`SELECT personaId FROM stimuli WHERE contentRef='initiative' ORDER BY rowid`).all().map(r=>r.personaId),['aa','bb']);
});

test('R17-09 · delayed wake point is not paid early or replayed after expiry',async t=>{
  for (const lag of [0,61,91]) {
    const f=town(t,at(1,12));
    await f.add('aa');
    const point=f.tick()+hour+330;
    await sleep(f,'aa',hour,intent(point,lag===61?{expiresAt:point+60}:{}));
    const before=f.gate();
    f.advance(hour+30);
    await f.pulse();
    assert.equal(f.next('aa')-f.now(),300000);
    await f.restart();
    f.advance(299);
    await f.pulse();
    assert.equal(f.gate(),before);
    f.advance(1+lag);
    await f.pulse();
    assert.equal(f.gate()-before,+(lag===0));
    assert.ok(f.next('aa')>f.now());
  }
});

test('R17-09 · a short sleep cannot reset post-turn cooldown; late recovery does not catch up',async t=>{
  for (const duration of [120,hour]) {
    const f=town(t,at(1,12));
    await f.add('aa');
    await sleep(f,'aa',duration,intent(f.tick()+60));
    const before=f.gate(),cooldown=f.next('aa');
    if (duration===hour) await f.restart();
    f.advance(duration+30+(duration===hour?120:0));
    await f.pulse();
    assert.equal(f.gate(),before);
    if (duration===hour) assert.ok(f.next('aa')>=f.now()+35*60000);
    else {
      assert.equal(f.next('aa'),cooldown);
      f.advance(Math.ceil((cooldown-f.now())/1000));
      await f.pulse();
      assert.equal(f.gate()-before,1);
    }
  }
});

test('R17-09 · expiry of the first wake point preserves the next valid one in the same slot',async t=>{
  const f=town(t,at(1,12));
  await f.add('aa');
  const wake=f.tick()+hour+30;
  await sleep(f,'aa',hour,intent(wake+300,{expiresAt:wake+360}),intent(wake+480));
  const before=f.gate();
  f.advance(hour+30);
  await f.pulse();
  assert.equal(f.next('aa')-f.now(),300000);
  f.advance(361);
  await f.pulse();
  assert.equal(f.next('aa')-f.now(),119000);
  f.advance(118);
  await f.pulse();
  assert.equal(f.gate(),before);
  f.advance(1);
  await f.pulse();await f.pulse();
  assert.equal(f.gate()-before,1);
  assert.equal(f.one("SELECT count(*) n FROM stimuli WHERE contentRef='initiative'").n,1);
});
