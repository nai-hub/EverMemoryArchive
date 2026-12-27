import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {digest} from '../src/runtime.mjs';
import {perceptionCatalogVersion} from '../src/tool-catalog.mjs';
import {setup,tool,sdk,data,result} from './ab-fixture.mjs';

// S-DET: only generation is synthetic. Use I01 and native I09a, never seed a
// turn, a receipt or an unread cursor. Disable independent idle opportunities.
async function room(t,ids,privateStart=false) {
  const f=setup(t,{bodyRule:2,catalogVersion:perceptionCatalogVersion});
  for (const id of ids) await f.add(id);
  const {version,people}=await f.state();
  const letter={version,requestId:randomUUID(),room:privateStart?people[0].session:'public',
    mention:privateStart?null:ids[0],text:'私有来源标记'};
  const post=()=>f.call('message',letter);
  const first=await post();
  const rows=()=>f.db.prepare(`SELECT t.*,s.parentTaskRef stimulusParent,w.sessionId,w.bindingVersion,w.reminderId,
      i.seq,m.sender,m.receipt FROM turns t JOIN stimuli s USING(wakeId) JOIN wake_scope w USING(wakeId)
      JOIN town_inputs i USING(turnId) JOIN town_messages m USING(seq) ORDER BY t.rowid`).all();
  async function act(id,mentions) {
    const n=f.requests.length;
    if (mentions) f.reply.push(()=>tool('sendChat',{room:'public',text:'问候',mentions}));
    f.reply.push(()=>sdk.assistantText(''));
    await f.pulse(false);
    assert.equal(f.requests.length-n,mentions?2:1);
    assert.equal(data(f.requests[n]).identity.displayName,id);
    if (mentions) {
      const sent=result(f.requests.at(-1));
      assert.equal(sent.status,'sent');assert.deepEqual(sent.mentions,mentions);
      return sent.seq;
    }
  }
  async function replay() {
    const n=f.requests.length;
    await f.restart();
    assert.equal((await post()).receiptId,first.receiptId);
    assert.equal(f.requests.length,n);
  }
  function verify(depths) {
    const turns=rows(),root=turns[0];
    assert.deepEqual(turns.map(r=>r.depth),depths);
    for (const r of turns.slice(1)) {
      const parent=f.one(`SELECT t.* FROM town_tools d JOIN native_calls n USING(turnId,callId) JOIN turns t USING(turnId)
        WHERE d.receipt=? AND n.state='returned' AND n.receiptId=d.receipt AND json_extract(d.result,'$.seq')=?`,r.receipt,r.seq);
      assert.equal(parent.personaId,r.sender);
      assert.deepEqual([r.stimulusParent,r.parentTaskRef,r.depth,r.rootEventId,r.traceId,r.rootDeadline],
        [parent.turnId,parent.turnId,parent.depth+1,root.rootEventId,root.traceId,root.rootDeadline]);
      assert.ok(r.expiresAt<=root.rootDeadline);
      assert.equal(r.reminderId,null);
    }
    assert.equal(f.one('SELECT count(*) n FROM turns').n,turns.length);
    assert.equal(f.one(`SELECT count(*) n FROM gate_attempt JOIN gate_handoff USING(id)
      WHERE root=? AND state='settled'`,digest([root.rootEventId])).n,f.requests.length);
    return turns;
  }
  function unread(id,seq) {
    const row=f.one("SELECT * FROM chat_thread_state WHERE personaId=? AND room='public'",id);
    assert.equal(row.lastMentionSeq,seq);assert.equal(row.hasPendingMention,1);
    assert.ok(row.unreadCount>0 && row.lastReadSeq<seq);
  }
  return {...f,rows,act,replay,verify,unread};
}

test('R17-17 · alternating public mentions retain depth and deadline through cooldown, replays and restart',async t=>{
  const f=await room(t,['aa','bb']);
  let seq;
  for (const [id,next] of [['aa','bb'],['bb','aa'],['aa','bb'],['bb','aa']]) {
    seq=await f.act(id,[next]);
    // Public cooldown leaves only an unread pointer for wakePendingMentions.
    assert.equal(f.one('SELECT 1 FROM town_inputs WHERE seq=?',seq),undefined);
    await f.replay();f.wait(61);
  }
  await f.pulse(false);await f.replay();await f.pulse(false);
  f.verify([0,1,2,3]);assert.equal(f.requests.length,8);
  f.unread('aa',seq);
  assert.equal(f.one('SELECT status FROM town_inputs WHERE seq=?',seq).status,'ROOT_LIMIT');
});

for (const direct of [false,true]) test(`R17-17 · public fanout is shared across recipients (${direct?'private parent':'pending mention'})`,async t=>{
  const f=await room(t,['aa','bb','cc','dd','ee'],direct);
  const seq=await f.act('aa',['bb','cc','dd','ee']);
  assert.equal(f.one('SELECT count(*) n FROM town_inputs WHERE seq=?',seq).n,direct?4:0);
  await f.replay();
  for (let i=0;i<5;i++) {
    f.wait(6);f.reply.push(()=>sdk.assistantText(''));await f.pulse(false);
    if (!i) await f.replay();
  }
  const [parent,...children]=f.verify([0,1,1]);
  assert.equal(f.requests.length,4);
  if (direct) {
    assert.ok(children.every(r=>r.sessionId && r.sessionId!==parent.sessionId && r.bindingVersion===1));
    assert.doesNotMatch(JSON.stringify(f.requests.slice(2)),/私有来源标记/);
  }
  for (const id of ['dd','ee']) f.unread(id,seq);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE seq=? AND status='ROOT_LIMIT'",seq).n,2);
});

test('R17-17 · a pending mention at the original 600s deadline cannot renew a root',async t=>{
  const f=await room(t,['aa','bb']);
  const seq=await f.act('aa',['bb']);
  assert.equal(f.rows()[0].rootDeadline,f.args.clock()+600000);
  await f.replay();f.wait(600);
  await f.pulse(false);await f.replay();await f.pulse(false);
  f.verify([0]);assert.equal(f.requests.length,2);f.unread('bb',seq);
  assert.equal(f.one('SELECT status FROM town_inputs WHERE seq=?',seq).status,'EXPIRED');
});

test('R17-17 · two legal branches still share five tasks, including the root',async t=>{
  const f=await room(t,['aa','bb','cc','dd','ee','ff','gg']);
  await f.act('aa',['bb','cc']);
  f.wait(6);await f.act('bb',['dd','ee']);
  f.wait(6);const seq=await f.act('cc',['ff','gg']);
  f.wait(6);await f.act('dd');
  await f.replay();f.wait(6);await f.act('ee');
  for (let i=0;i<3;i++) {f.wait(6);await f.pulse(false);}
  f.verify([0,1,1,2,2]);assert.equal(f.requests.length,8);
  for (const id of ['ff','gg']) f.unread(id,seq);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE status='ROOT_LIMIT'").n,2);
});

test('R17-17 · a child just inside the deadline gets only the remaining lease',async t=>{
  const f=await room(t,['aa','bb','cc']);
  await f.act('aa',['bb']);await f.replay();f.wait(590);
  const seq=await f.act('bb',['cc']);
  const [root,child]=f.verify([0,1]);
  assert.equal(child.expiresAt,root.rootDeadline);
  f.wait(10);await f.pulse(false);
  f.verify([0,1]);f.unread('cc',seq);
  assert.equal(f.one('SELECT status FROM town_inputs WHERE seq=?',seq).status,'EXPIRED');
});

// S-DET upgrade fixture: keep the actual I01/I09a history in the temporary
// database. Only the delivered @ wakes and turns need the old representation:
// bindSource kept the sender's root ID, but each delivery started a new trace.
function legacyDeliveries(f,depths) {
  const [root,...children]=f.verify(depths);
  f.db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of children) {
      const {contentRef,deadline}=f.one('SELECT contentRef,deadline FROM stimuli WHERE wakeId=?',r.wakeId);
      const route={channelPluginId:'ema-town',accountRef:'local',ownerId:'owner',scope:'public',senderRef:'owner',
        externalConversationRef:'public',audienceRef:'members',bindingVersion:r.bindingVersion};
      const hash=digest({personaId:r.personaId,contentRef,deadline,parentTaskRef:null,route});
      assert.equal(f.db.prepare(`UPDATE stimuli SET parentTaskRef=NULL,payloadDigest=?
        WHERE wakeId=? AND parentTaskRef=?`).run(hash,r.wakeId,r.parentTaskRef).changes,1);
      assert.equal(f.db.prepare(`UPDATE turns SET parentTaskRef=NULL,depth=0,traceId=?,rootDeadline=?
        WHERE turnId=? AND parentTaskRef=?`).run(randomUUID(),deadline+510000,r.turnId,r.parentTaskRef).changes,1);
    }
    f.db.exec('COMMIT');
  } catch (e) {f.db.exec('ROLLBACK');throw e;}
  const rows=f.rows();
  assert.ok(rows.every(r=>r.rootEventId===root.rootEventId && r.depth===0 && r.parentTaskRef===null && r.stimulusParent===null));
  return rows;
}

async function fencedAfterRestart(f,seq,recipients) {
  // New negative acknowledgements are allowed; old ones, turns, sends and
  // billing records must survive both takeover and another replay verbatim.
  const history=()=>digest(['turns','stimuli WHERE wakeId IN (SELECT wakeId FROM turns)',
    'consumption WHERE turnId IS NOT NULL','town_inputs WHERE turnId IS NOT NULL','town_messages',
    'town_tools','native_calls','gate_attempt','gate_handoff','town_spending'].map(table=>
    f.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
  const before=history(),n=f.requests.length,count=f.rows().length;
  for (const id of recipients) f.unread(id,seq);
  for (let i=0;i<2;i++) {
    await f.replay();
    for (let j=0;j<recipients.length;j++) {
      await f.pulse(false);f.wait(6);
    }
    assert.equal(f.one('SELECT count(*) n FROM turns').n,count);
    assert.equal(f.requests.length,n);
    assert.equal(history(),before);
    for (const id of recipients) {
      f.unread(id,seq);
      const input=f.one('SELECT status,turnId FROM town_inputs WHERE seq=? AND persona=?',seq,id);
      assert.equal(input.turnId,null);assert.ok(['ROOT_LIMIT','EXPIRED'].includes(input.status));
    }
  }
}

for (const rounds of [3,4]) test(`R17-17 · legacy alternating @ stops after takeover at ${rounds} turns`,async t=>{
  const f=await room(t,['aa','bb']);
  let seq;
  for (let i=0;i<rounds;i++) {
    if (i) f.wait(61);
    seq=await f.act(i%2?'bb':'aa',[i%2?'aa':'bb']);
  }
  legacyDeliveries(f,[0,1,2,3].slice(0,rounds));
  f.wait(61);await fencedAfterRestart(f,seq,[rounds%2?'bb':'aa']);
});

for (const direct of [true,false]) test(`R17-17 · legacy fanout cannot restart via ${direct?'direct input':'cooldown recovery'}`,async t=>{
  const f=await room(t,['aa','bb','cc','dd','ee'],direct);
  const seq=await f.act('aa',['bb','cc','dd','ee']);
  f.wait(6);await f.act('bb');f.wait(6);await f.act('cc');
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE seq=? AND status='pending'",seq).n,direct?2:0);
  legacyDeliveries(f,[0,1,1]);
  f.wait(6);await fencedAfterRestart(f,seq,['dd','ee']);
});

test('R17-17 · legacy child deadline cannot extend the original 600s root',async t=>{
  const f=await room(t,['aa','bb']);
  const start=f.args.clock();
  await f.act('aa',['bb']);f.wait(61);const seq=await f.act('bb',['aa']);
  const [root,child]=legacyDeliveries(f,[0,1]);
  f.wait(539);
  assert.equal(f.args.clock(),start+600000);assert.equal(root.rootDeadline,f.args.clock());
  assert.ok(child.rootDeadline>f.args.clock());
  await fencedAfterRestart(f,seq,['aa']);
});

test('R17-17 · legacy first send with no delivered @ still permits a linked child',async t=>{
  const f=await room(t,['aa','bb']);
  const seq=await f.act('aa',['bb']);
  f.verify([0]);f.unread('bb',seq);
  await f.replay();f.wait(6);await f.act('bb');
  assert.equal(f.verify([0,1])[1].seq,seq);
});
