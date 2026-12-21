import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, tool, world, data, result, sdk } from './ab-fixture.mjs';
async function make(t, w = world) {
    let clock = 1000;
    const f = setup(t, { world: w, worldClock: () => clock });
    await f.add('aa');
    const session = (await f.state()).people[0].session;
    f.do = async (name, fn) => {
        f.wait(6);
        await f.say(session, 'fixture');
        let input, ans, error;
        f.reply.push(i => {
            input = data(i);
            try {
                return tool(name, fn(input));
            }
            catch (e) {
                error = e;
                throw e;
            }
        }, i => {
            ans = result(i);
            return sdk.assistantText('ok');
        });
        const outcome = await f.pulse(false);
        if (error)
            throw error;
        assert.equal(outcome, 'completed');
        return { ans, input };
    };
    f.advance = async (s) => {
        clock += s;
        f.wait(5);
        await f.pulse(false);
    };
    return f;
}
const commit = ({ scene, plan }) => ({ operation: 'commit', sourceRef: plan.sources.find(s => s.source === 'currentLetter').sourceRef, action: 'read', itemRef: scene.items.find(i => i.pages).itemRef, text: 'test', deadline: 1800 });
const add = ({ scene, plan }) => ({ operation: 'add', goalRef: scene.destinations[0].destinationRef, planRef: plan.planRef, timeWindow: { startAt: 1100, endAt: 1300, timeZone: 'UTC' } });

test('withdraw commitment then reuse future time', async (t) => {
    const f = await make(t);
    assert.equal((await f.do('rememberIntent', commit)).ans.status, 'committed');
    assert.equal((await f.do('changePlan', d => ({ ...add(d), commitmentRef: d.plan.commitments[0].commitmentRef }))).ans.status, 'scheduled');
    assert.equal((await f.do('rememberIntent', d => ({ operation: 'withdrawCommitment', commitmentRef: d.plan.commitments[0].commitmentRef }))).ans.status, 'committed');
    const { ans, input } = await f.do('changePlan', add);
    assert.equal(input.plan.commitments[0].status, 'withdrawn');
    assert.equal(input.plan.items.length, 1);
    assert.equal(input.plan.items[0].commitmentInvalid,true);
    assert.equal(ans.reasonCode, 'CONFLICT');
    await f.advance(100);
    const due = f.one('SELECT state FROM appointments');
    assert.equal(due.state, 'blocked');
});

test('4 pages across resume and restart', async (t) => {
    const w = structuredClone(world);
    w.items[0].pages = ['1', '2', '3', '4'];
    const f = await make(t, w);
    assert.equal((await f.do('rememberIntent', commit)).ans.status, 'committed');
    assert.equal((await f.do('read', d => ({ itemRef: d.scene.items.find(i => i.pages === 4).itemRef, commitmentRef: d.plan.commitments[0].commitmentRef }))).ans.status, 'accepted');
    await f.advance(180);
    await f.restart();
    const paused = f.one('select progress,status from mat_activities');
    assert.equal(paused.progress, 3);
    assert.equal(paused.status, 'paused');
    const r = await f.do('controlActivity', d => ({ operation: 'resume', activityRef: d.life.activity.activityRef }));
    assert.equal(r.ans.status, 'committed');
    await f.advance(60);
    assert.equal(f.one('select progress from mat_activities').progress, 4);
    assert.equal(f.one('select count(*) n from commitment_effects').n, 1);
});

test('G07 plan pages cover 16, 17 and 32 intentions, reject a stale cursor',async t=>{
  const f=await make(t), timeWindow={startAt:1000,endAt:1900,timeZone:'UTC'};
  for(let i=1;i<=32;i++) {
    assert.equal((await f.do('rememberIntent',()=>({operation:'create',text:'intent'+i}))).ans.status,'committed');
    if (![16,17,32].includes(i)) continue;
    f.wait(6);
    await f.say((await f.state()).people[0].session,'view');
    let first,second;
    f.reply.push(()=>tool('viewPlan',{timeWindow}),input=>{
      first=result(input);
      if(i===16) return sdk.assistantText('ok');
      return tool('viewPlan',{timeWindow,pageRef:first.nextPageRef});
    });
    assert.equal(await f.pulse(false),'completed');
    assert.equal(first.intentions.length,16);
    if(i===16) {assert.equal(first.partial,undefined);continue;}
    second=result(f.requests.at(-1));
    assert.equal(first.partial,true);
    assert.equal(second.pageRef,first.nextPageRef);
    assert.equal(second.nextPageRef,undefined);
    const combined=[...first.intentions,...second.intentions].map(row=>row.text);
    assert.deepEqual(combined,Array.from({length:i},(_,index)=>'intent'+(i-index)));
    const stale=await f.do('viewPlan',()=>({timeWindow,pageRef:first.nextPageRef}));
    assert.equal(stale.ans.reasonCode,'STALE_VERSION');
  }
});
const move = to => d => ({ destinationRef: d.scene.destinations.find(x => x.name.includes(to)).destinationRef });

test('G11 newly built facility round trip', async (t) => {
    const f = await make(t);
    await f.send('build', { kind: 'facility', name: 'library', placeId: 'study' });
    const outward = await f.do('move', move('library'));
    assert.equal(outward.ans.status, 'committed');
    await f.advance(20);
    const back = await f.do('move', move('书房'));
    assert.equal(back.ans.status, 'committed');
    await f.restart();
    await f.advance(1201);
    const check = await f.do('observe', () => ({}));
    const body = f.one('select status from mat_body_dimension_registry');
    assert.equal(body.status, 'ready');
    assert.equal(back.input.life.body.temperature,'comfortable');
    assert.equal(check.input.life.body.temperature,'comfortable');
});

test('G12 plan result persistence on simulated zero rows', async (t) => {
    const f = await make(t);
    assert.equal((await f.do('changePlan', add)).ans.status, 'scheduled');
    f.db.exec(`CREATE TRIGGER skip_result BEFORE INSERT ON plan_outcomes BEGIN SELECT RAISE(IGNORE); END`);
    await f.advance(100);
    const s = f.one(`SELECT a.state, (SELECT COUNT(*) FROM plan_outcomes) outcomes,(SELECT COUNT(*) FROM world_effects WHERE json_extract(fact,'$.type')='presence.moved') moves,(SELECT COUNT(*) FROM plan_receipts) receipts FROM appointments a`);
    assert.deepEqual({...s},{state:'scheduled',moves:0,receipts:0,outcomes:0});
    f.db.exec('DROP TRIGGER skip_result');
    await f.restart();
    await f.advance(5);
    assert.equal(f.one('select count(*) n from plan_outcomes').n,1);
    assert.equal(f.one('select count(*) n from plan_receipts').n,1);
});

test('G17 alternatives on a page never observed', async (t) => {
    const seed = structuredClone(world);
    seed.items = [{ id: 'a', name: 'visible', placeId: 'study', kind: 'book', pages: ['1'] }, ...Array.from({ length: 15 }, (_, j) => ({ id: `b${j}`, name: `meal${String(j).padStart(2, '0')}`, placeId: 'study', kind: 'food', portions: 1 })), { id: 'z', name: 'z-unseen-study', placeId: 'study', kind: 'book', pages: ['2'] }];
    const f = await make(t, seed);
    const r = await f.do('read', d => ({ itemRef: d.scene.items.find(x => x.name === 'visible').itemRef, choice: 'voluntary' }));
    assert.equal(r.ans.status, 'accepted');
    await f.advance(60);
    const ev = f.one(`select choice,json_extract(projection,'$.description.conditions.alternatives') as n from cognition_history where source='activity.ended'`);
    assert.equal(JSON.stringify(f.requests[0]).includes('unseen-study'), false);
    assert.deepEqual({...ev},{choice:'limited',n:0});
});

test('G12 transactional cancellation, then reopen', async (t) => {
    const f = await make(t);
    assert.equal((await f.do('changePlan', add)).ans.status, 'scheduled');
    f.db.exec(`CREATE TRIGGER skip_cancel BEFORE UPDATE ON appointments WHEN NEW.state='cancelled' BEGIN SELECT RAISE(IGNORE); END`);
    await f.say((await f.state()).people[0].session,'cancel');
    f.reply.push(input=>{
        const {plan}=data(input);
        return tool('changePlan',{operation:'cancel',itemRef:plan.items[0].itemRef,planRef:plan.planRef});
    });
    assert.equal(await f.pulse(false),'NEEDS_ATTENTION');
    assert.equal(f.one('select revision from calendars').revision,1);
    assert.equal(f.one('select state from appointments').state,'scheduled');
    assert.equal(f.one('select count(*) n from plan_authority').n,1);
    await f.restart();
    assert.equal(f.one('select state from appointments').state,'scheduled');
});

test('G17 unavailable to actor on two separate first pages', async (t) => {
    const seed = structuredClone(world);
    seed.items = ['study', 'terrace'].flatMap((placeId, j) => [{ id: 'a' + j, name: 'visible', placeId, kind: 'book', pages: ['1'] }, ...Array.from({ length: 15 }, (_, i) => ({ id: `b${j}-${i}`, name: `meal${String(i).padStart(2, '0')}`, placeId, kind: 'food', portions: 1 })), { id: 'z' + j, name: `z-unseen-${j}`, placeId, kind: 'book', pages: ['2'] }]);
    const f = await make(t, seed);
    for (let i = 0; i < 2; i++) {
        const r = await f.do('read', d => ({ itemRef: d.scene.items.find(x => x.name === 'visible').itemRef, choice: 'voluntary' }));
        assert.equal(r.ans.status, 'accepted');
        assert.equal(r.input.scene.items.filter(x => x.pages).length, 1);
        assert.equal(JSON.stringify(f.requests.slice(0,-1)).includes(`unseen-${i}`), false);
        await f.advance(60);
        if (!i) {
            f.wait(6);
            await f.say((await f.state()).people[0].session, 'walk');
            let terraceRef;
            f.reply.push(x => {
                const s = data(x).scene;
                terraceRef = s.destinations.find(d => d.name.includes('露台')).destinationRef;
                return tool('observe', { areaRef: s.nextAreaRef });
            }, () => tool('move', { destinationRef: terraceRef }));
            assert.equal(await f.pulse(false), 'completed');
            assert.equal(f.one('select place from world_actors').place, 'terrace');
        }
    }
    await f.restart();
    const { input } = await f.do('observe', () => ({}));
    assert.equal(input.plan.habits.length, 0);
});

test('G17 openTown · constrained reading after 31 days without a new positive choice', async t => {
    const seed = structuredClone(world);
    seed.items = ['study','terrace','kitchen'].flatMap(placeId => ['target','alternative'].map(name => ({
        id: `${placeId}-${name}`, name, placeId, kind: 'book', pages: ['1']
    })));
    const f = await make(t, seed);
    async function read() {
        const result = await f.do('read', d => ({
            itemRef: d.scene.items.find(item => item.name === 'target').itemRef,
            choice: 'voluntary'
        }));
        assert.equal(result.ans.status, 'accepted');
        await f.advance(60);
        return result.input;
    }
    await read();
    assert.equal((await f.do('move', move('露台'))).ans.status, 'committed');
    await read();
    const next = await f.do('move', move('厨房'));
    assert.equal(next.ans.status, 'committed');
    assert.equal(next.input.plan.habits[0].state, 'candidate');
    await f.advance(31 * 86400);
    const before = await read();
    const after = (await f.do('observe', () => ({}))).input;
    const choices = f.db.prepare(`SELECT choice FROM cognition_history WHERE source='activity.ended' ORDER BY version`).all().map(x=>x.choice);
    assert.deepEqual(choices, ['support','support','limited']);
    assert.equal(before.plan.habits[0].state, 'inactive');
    assert.equal(after.plan.habits[0].automatic, false);
    assert.equal(after.plan.habits[0].state, 'inactive');
});

test('G17 previously displayed second page counts as a genuine alternative in the same turn',async t=>{
  const seed=structuredClone(world);
  seed.items=[{id:'a',name:'first',placeId:'study',kind:'book',pages:['A']},
    ...Array.from({length:15},(_,n)=>({id:`b${n}`,name:`meal${String(n).padStart(2, '0')}`,placeId:'study',kind:'food',portions:1})),
    {id:'z',name:'second',placeId:'study',kind:'book',pages:['B']}];
  const f=await make(t,seed);
  await f.say((await f.state()).people[0].session,'choose');
  let itemRef;
  f.reply.push(input=>{
    const {scene}=data(input);
    itemRef=scene.items.find(i=>i.name==='first').itemRef;
    return tool('observe',{areaRef:scene.nextAreaRef});
  },input=>{
    assert.ok(result(input).items.some(i=>i.name==='second'));
    return tool('read',{itemRef,choice:'voluntary'});
  });
  assert.equal(await f.pulse(false),'completed');
  await f.advance(60);
  assert.equal(f.one("SELECT choice FROM cognition_history WHERE source='activity.ended'").choice,'support');
});
