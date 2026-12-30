// R20 · Short-lived, opt-in life in a single isolated harbor. No provider,
// account, project lookup, HTTP handler, alternate tool path or timer here.
import {randomUUID} from 'node:crypto';
import {legacyPenguinPolicy as policy,modelReservation} from './gate.mjs';
import {turnControl} from './turn-control.mjs';
import {coastProfile,currentPolicy} from './tool-catalog.mjs';
import {coastExchange} from './player-exchange.mjs';

const roles=['sage','star','tide'];
const limit=12, budget=100000, durationMs=180000, interval=15000;
const daily=Object.freeze({sharedAttempts:36,sharedBudget:300000,taskBudget:budget,rootBudget:budget});
const installs=new WeakMap();
const deny=()=>{throw Error('FORBIDDEN');};

// The capability is consumed once by openCore, on the original isolated
// writer with the original gate callbacks. A JSON payload cannot mint it.
export function harborGrant(store,options) {
  const entry=installs.get(options.authority);
  if (!entry || entry.store!==store || options.store!==store || options.coastExchange!==entry.port.exchange ||
      options.appGate || options.conversation ||
      options.soulAccess || options.worldAgentEnabled || options.chatInbox ||
      Object.entries(entry.options).some(([k,v])=>options[k]!==v)) deny();
  installs.delete(options.authority);
  return entry.port;
}

// A plain life adapter has no transfer rights. Only this assembly creates the
// real exchange, using its own writer and its own resident's reach check.
// Neither the provider nor the caller of openCore can substitute a bridge.
export function createHarborLife(options) { return lifeAdapter(options); }
export function harborCoast(store,host) {
  let exchange;
  const bridge=Object.freeze({
    grants:Object.freeze({sage:1,star:1,tide:1}),
    notice:row=>exchange.notice(row),
    choices:(id,withPeer)=>exchange.choices(id,withPeer).slice(0,16),
    execute:(...args)=>exchange.execute(...args),
  });
  function attach(player) {
    if (exchange || typeof player?.reachable!=='function') deny();
    exchange=store.tx(()=>coastExchange(store,id=>player.reachable(id)));
  }
  return host ? {bridge,life:lifeAdapter({...host,store},bridge,attach)} : {bridge,attach};
}

function lifeAdapter({store,sdk,model,generate,authorized},bridge,attach) {
  if (store?.projectId!=='ema-resident-lab' || store.worldInstanceId!=='coast-fixture' ||
      !store.db.location() || typeof authorized!=='function' || typeof generate!=='function' ||
      sdk?.buildInfo?.().commit!=='548102bc9f69bc0e6e525324a0e2e3f0f932c905' ||
      modelReservation(model)===undefined || Reflect.ownKeys(model).length!==7 ||
      !['id','modelId','provider','contextWindow','inputPrice','outputPrice','thinking'].every(k=>Object.hasOwn(model,k)) ||
      !Array.isArray(model.thinking) || !model.thinking.length || model.thinking.length>3 ||
      !model.thinking.every(t=>['low','high','max'].includes(t))) deny();
  const {db,now,tx}=store;
  const selected=Object.freeze({...model,thinking:Object.freeze([...model.thinking])});
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  let core,player,present,control,grant,pending,host,closed=false,reason='idle';
  const trusted=()=>{
    try {return authorized()===true;} catch {return false;}
  };
  function end(why) {
    if (reason==='active') reason=why;
    return false;
  }
  function active() {
    if (reason!=='active') return false;
    if (now()>=grant.expires) return end('expired');
    if (!trusted()) return end('revoked');
    try {
      if (!present() || !one('SELECT 1 FROM player_binding WHERE lease=? AND generation=? AND expires>?',
        grant.lease,grant.generation,now())) return end('revoked');
    } catch {return end('revoked');}
    return true;
  }
  // The player's own adapter rechecks its private boot/session lease even
  // between departure and arrival. No player reference reaches the model.
  active.attach=(adapter,writer,current)=>{
    if (player || store!==writer || typeof current!=='function') deny();
    player=adapter;present=current;
    attach?.(player);
  };
  Object.freeze(active);

  // No second cost ledger. The cutoff and consent live only in this process.
  // Every reserve and final worker permit re-evaluates the durable rows inside
  // gate.mjs's IMMEDIATE transaction. A resize excludes only its own hold.
  function usage(after,except='') {
    return one(`SELECT count(*) attempts,coalesce(sum(CASE state
      WHEN 'settled' THEN actual WHEN 'released' THEN 0 ELSE worst END),0) microUSD
      FROM gate_attempt WHERE seq>? AND id<>?`,after,except);
  }
  function remaining(worst=0,except='') {
    const used=usage(grant.after,except);
    return used.attempts<limit && used.microUSD+worst<=budget;
  }
  function available() {
    if (!active()) return false;
    const stats=core.stats();
    if (stats.quarantined || stats.active || stats.unknown) return end('failed');
    const today=one(`SELECT count(*) n,coalesce(sum(CASE WHEN state='settled' THEN actual ELSE worst END),0) spent
      FROM gate_attempt WHERE bucket=? AND state!='released'`,Math.floor(now()/policy.windowMs));
    // A background turn cannot start with only the final-text slot left.
    return (today.n+1<daily.sharedAttempts && today.spent<daily.sharedBudget && remaining(1)) || end('budget');
  }
  function fresh(eventId) {
    return active() && !!one('SELECT 1 FROM facts WHERE eventId=? AND seq>?',eventId,grant.cutoff);
  }
  function eligible(personaId) {
    if (!roles.includes(personaId)) return false;
    const p=one('SELECT * FROM people WHERE personaId=?',personaId);
    const tools=currentPolicy(p);
    return coastProfile(tools) && tools.tools.length===5 && p.permissionVersion===1 && p.runtimeGeneration===1;
  }
  function authority(c) {
    if (!active() || c?.subjectKind!=='persona' || c.sessionId || c.subjectId!==c.personaId ||
        !eligible(c.personaId) || c.permissionVersion!==1 || c.runtimeGeneration!==1) return false;
    // Only a newly confirmed local hearing can enter the dispatcher without
    // an existing turn. Every effect and model call needs this exact lease.
    return c.turnId ? c.turnId===host?.expectedTurn : fresh(c.rootEventId);
  }
  const options=Object.freeze({
    policy,authority,selectModel:()=>selected,spendingLimits:()=>daily,
    admit:(c,{attemptId,resize,worst})=>db.isTransaction && authority(c) &&
      remaining(worst,resize?attemptId:''),
  });
  const port=Object.freeze({
    fresh,available,exchange:bridge,permits:candidate=>!!host && candidate===host,
    bind(value){if (core) deny();core=value;},
  });
  installs.set(authority,{store,options,port});

  function status() {
    const enabled=active();
    return {active:enabled,reason,limit,budget,durationMs,remainingMs:enabled?Math.max(0,grant.expires-now()):0,
      ...(grant?usage(grant.after):{attempts:0,microUSD:0})};
  }
  function retire() {
    if (!grant || grant.retired || pending || reason==='active' || !db.isOpen || db.isTransaction) return;
    tx(()=>{control.expire(now());control.invalidate();});
    core.reconcile();
    grant.retired=true;
  }
  function start(input) {
    if (!core || !player || closed || pending || input?.confirmed!==true || input.player!==player ||
        active() || !trusted() || !player.state().present) deny();
    // A crash may leave a worker reservation or a native call without the
    // matching receipt. Recovery can only settle or isolate those originals.
    core.recover();
    core.reconcile();
    grant=tx(()=>{
      const binding=one('SELECT lease,generation,expires FROM player_binding');
      if (!binding?.lease || !present() || !trusted() || !roles.every(eligible) ||
          !one(`SELECT count(*) FROM world_places HAVING count(*)=6 AND
            count(*) FILTER (WHERE id IN ('home','terrace','beach','square','market','garden'))=6`)) deny();
      control??=turnControl(db);
      // A new consent never resumes old turns, even on the same boot.
      control.expire(now());
      control.invalidate();
      const time=now();
      return {...binding,expires:Math.min(binding.expires,time+durationMs),next:time+interval,
        after:one('SELECT coalesce(max(seq),0) n FROM gate_attempt').n,
        cutoff:one('SELECT coalesce(max(seq),0) n FROM facts').n,queue:[],index:0};
    });
    reason='active';
    available();
    return status();
  }
  function initiative() {
    const time=now();
    if (time<grant.next) return;
    // Offer one opportunity, never a catch-up batch. The scheduler has no
    // desired action, destination, dialogue, affinity update or reply.
    grant.next=time+interval;
    return tx(()=>{
      for (let i=0;i<roles.length;i++) {
        const recipientId=roles[grant.index++%roles.length];
        if (!eligible(recipientId) ||
            one("SELECT 1 FROM mat_activities WHERE personaId=? AND status='active'",recipientId) ||
            one("SELECT 1 FROM turns WHERE personaId=? AND state IN ('running','queued') AND expiresAt>?",recipientId,time)) continue;
        const wakeId=core.signal({personaId:recipientId,contentRef:'initiative',sourceId:randomUUID(),
          deadline:Math.min(grant.expires,time+60000)});
        return {recipientId,turnId:core.incoming(wakeId)};
      }
    });
  }
  async function step() {
    if (!available()) return;
    // Only take turns the two dispatchers actually issued in this grant.
    // Do not drain abandoned commands, generic stimuli or old sessions.
    for (const group of [core.dispatchResidentWakes(),core.dispatchSocialWakes({maxRootTurns:3,maxDepth:2})]) {
      for (const wake of group.wakes) if (wake.outcome==='queued') grant.queue.push(wake);
    }
    const wake=grant.queue.shift()??initiative();
    if (!wake || !active()) return;
    if (!eligible(wake.recipientId)) return end('revoked');
    host=Object.freeze({sdk,expectedTurn:wake.turnId,
      resolve:()=>({background:true,model:selected,thinking:selected.thinking[0],
        text:'这是你在海港的一次生活机会。正文没有收信人。现场发言用 say。定向时将当前可见的同伴 actorRef 或居民 targetRef 填入 targetRef。'}),
      generate:request=>generate({...request,submitBefore:Math.min(request.submitBefore,grant.expires)}),
    });
    const {outcome}=await core.run(wake.recipientId,host);
    if (outcome==='BUDGET_DENIED') end('budget');
    else if (!['completed','silent','idle'].includes(outcome)) end('failed');
    else available();
  }
  async function pulse(owner) {
    if (owner!==core || !core || closed) deny();
    if (pending) return pending;
    if (!active()) return retire();
    pending=Promise.resolve().then(step).catch(error=>{end('failed');throw error;}).finally(()=>{
      host=null;pending=null;
      retire();
    });
    return pending;
  }
  function stop() {end('stopped');retire();}
  async function close() {closed=true;stop();await pending;}
  return Object.freeze({options,start,stop,pulse,status,active,close});
}
