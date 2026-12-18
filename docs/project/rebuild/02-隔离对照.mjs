// 0.16.1 行为刻画。断言固定本次审计观测，包含反例，不可作为新架构的通过条件。
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SimpleEmaInputBatcher } from '../../../EMA正式版/packages/ema/dist/input-batcher.js';
import { EmaBetaWorldKernelStore } from '../../../EMA正式版/packages/ema/dist/kernel/world-kernel.js';
import { ensureEmaGlobalConfig, updateEmaBudgetConfig } from '../../../EMA正式版/packages/ema/dist/index.js';
import { closeAllBudgetLedgers, createChatSubmission } from '../../../EMA正式版/packages/use-ema/dist/services/budget-ledger.js';

import { toAgentId } from '../../../EMA正式版/packages/use-ema/dist/shared.js';
import { createPersona } from '../../../EMA正式版/packages/use-ema/dist/services/persona-store.js';
import { getOrCreateKernelStore, closeAllKernelStores } from '../../../EMA正式版/packages/use-ema/dist/routes/kernel-world.js';
import { lifeView, groupChat } from '../../../EMA正式版/packages/use-ema/dist/services/living.js';

const root = mkdtempSync(join(tmpdir(), 'ema-audit-isolated-'));
function observe(label, got, expected) {
  console.log(label, JSON.stringify(got));
  assert.deepEqual(got, expected);
}
const queue = name => new SimpleEmaInputBatcher({ dbPath: join(root, name), deferredAck: true, debounceMs: 1800, maxWaitMs: 4200 });
const input = i => ({id:`i-${i}`, world:'fixture', partId:'same', sender:{id:'sample'}, content:'synthetic', timestamp:1000+i});
async function checkQueue() {
  let q=queue('backlog.sqlite');
  for (let i=0; i<120; i++) q.push(input(i));
  q.push(input(0));
  q.dispose();
  const batches=[];
  q=queue('backlog.sqlite');
  q.onBatch(rows=>batches.push(rows.length));
  const first=await q.flush();
  q.dispose();
  observe('Q1', [batches, new Set(first.map(row=>row.id)).size], [[50,50,20],120]);
  const reopened=[];
  for(let i=0; i<3; i++) {
    q=queue('backlog.sqlite');
    q.onBatch(()=>assert.fail('unexpected redelivery'));
    reopened.push((await q.flush()).length);
    q.dispose();
  }
  observe('Q2',reopened,[0,0,0]);
  const active=queue('overlap.sqlite');
  const release=Promise.withResolvers(), started=Promise.withResolvers();
  const seen=[];
  active.push(input(1));
  active.onBatch(async rows=>{seen.push(rows[0].id); started.resolve(); await release.promise;});
  const work=active.flush();
  await started.promise;
  try {
    const other=queue('overlap.sqlite');
    other.onBatch(rows=>seen.push(rows[0].id));
    try { await other.flush(); } finally { other.dispose(); }
  } finally { release.resolve(); await work; active.dispose(); }
  observe('Q3',seen,['i-1','i-1']);
}
function checkKernel() {
  const file=join(root,'world.sqlite');
  let store=new EmaBetaWorldKernelStore(file);
  const signal={cooldownKey:'chat_intent_last_at:sample',previousAt:0,intent:{key:'pending_chat_intent:sample',value:'synthetic'}};
  store.setMeta(signal.intent.key,signal.intent.value);
  assert.equal(store.claimLifeEvent(signal,1000),true);
  store.close(); // stop after claim and before scheduling a decision
  store=new EmaBetaWorldKernelStore(file);
  try {
    observe('W1',[store.getMeta(signal.intent.key),store.getMeta(signal.cooldownKey),store.claimLifeEvent(signal,1001)],['','1000',false]);
    const key='fixture:lease';
    const first=store.tryAcquireExecution(key,2,100,1000);
    const busy=store.tryAcquireExecution(key,2,100,1050);
    const next=store.tryAcquireExecution(key,2,100,1100);
    assert.ok(first.admitted && next.admitted);
    let writes=0;
    assert.throws(()=>store.withExecutionLeaseSubmission({naturalKey:key, tokenId:first.tokenId,attemptNumber:first.attemptNumber,nowMs:1101},()=>writes++),/STALE_ATTEMPT/);
    const late=store.settleExecution(first.tokenId,'completed',1102);
    assert.equal(store.settleExecution(next.tokenId,'delivery_unknown',1103),true);
    observe('W2',[busy.reasonCode,next.attemptNumber,writes,late,store.tryAcquireExecution(key,2,100,1300).reasonCode],['LEASE_ACTIVE',2,0,true,'QUARANTINED_DELIVERY_UNKNOWN']);
  } finally { store.close(); }
}
async function checkLedger() {
  const cfg=ensureEmaGlobalConfig({dataRoot:join(root,'synthetic')});
  updateEmaBudgetConfig(cfg.configPath,{maxModelSubmissionsPerDay:1});
  for(const id of ['alpha','beta']) mkdirSync(join(cfg.personasDir,id),{recursive:true});
  const log=[];
  const send=async (personaId,naturalKey)=>{
    const gate=createChatSubmission({personaId,personasDir:cfg.personasDir,cfg,provider:'penguin-go',modelId:'gemini-3.8-flash',world:'web',naturalKey,promptLength:200});
    await gate.submit(async()=>{log.push(personaId);}); // No network or actual inference.
  };
  await send('alpha','one');
  closeAllBudgetLedgers();
  await assert.rejects(send('alpha','two'),/daily_submission/);
  await send('beta','three');
  observe('B1',log,['alpha','beta']);
}
async function checkWorlds() {
  const cfg=ensureEmaGlobalConfig({dataRoot:join(root,'dual')});
  createPersona({id:'sample',name:'Sample',summary:'fixture'},cfg.personasDir,cfg);
  const kernel=getOrCreateKernelStore(cfg);
  kernel.setKillSwitch('s5_reality_projection',false);
  kernel.setKillSwitch('s5_item_writes',false);
  const old=kernel.ensurePresence('sample');
  const before=lifeView(cfg).actors.find(a=>a.id==='sample');
  let calls=0;
  await groupChat(cfg,{group:async()=>{ calls++; return {reply:'',action:'none'}; }},
    {id:'synthetic',text:'睡觉',targets:['sample']});
  const after=lifeView(cfg).actors.find(a=>a.id==='sample');
  const now=kernel.ensurePresence('sample');
  observe('S1',[calls,before.activity,after.activity,old.posture===now.posture,now.posture==='sleeping'],[0,'空闲','睡觉',true,false]);
  observe('S2',[toAgentId('role-a')===toAgentId('role_a'),toAgentId('sample')===toAgentId('ema_formal_sample')],[true,true]);
}
try {
  await checkQueue();
  checkKernel();
  await checkLedger();
  await checkWorlds();
} finally {
  closeAllBudgetLedgers();
  closeAllKernelStores();
  rmSync(root,{recursive:true,force:true});
}
