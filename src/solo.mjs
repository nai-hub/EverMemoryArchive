import {randomUUID,timingSafeEqual} from 'node:crypto';
import {openCore} from './core.mjs';
import {openStore} from './store.mjs';
import {digest,sessionKey} from './runtime.mjs';
import {penguinPolicy} from './gate.mjs';

const personaId='atori-solo-01';
const worldInstanceId='seaside-solo-1';
const route={channelPluginId:'ema-friends',accountRef:'local',ownerId:'owner',scope:'private',
  senderRef:'owner',externalConversationRef:'letters',audienceRef:'owner',bindingVersion:1};
const privateSession=sessionKey(route);
const tools=['observe','inspect','move','take','put','read','eat','drink','rest','sleep','controlActivity',
  'recall','rememberIntent','viewPlan','changePlan'];
const halfHour=1800000;
const reply=(status,body)=>({status,headers:{'cache-control':'no-store'},body});
const reject=status=>reply(status,{error:({401:'PAIR_REQUIRED',400:'INVALID',409:'CONFLICT',404:'NOT_FOUND'})[status]??'UNAVAILABLE'});
const settings=r=>({enabled:!!r.enabled,autonomy:!!r.autonomy,thinking:r.thinking});
const initial={enabled:true,thinking:'low',autonomy:false};
const seconds=ms=>Math.floor(ms/1000);

function valid(path,b) {
  if (!b || Object.getPrototypeOf(b)!==Object.prototype || !Number.isSafeInteger(b.version) || b.version<0 ||
      typeof b.requestId!=='string' || !/^[a-z0-9-]{8,64}$/i.test(b.requestId)) return false;
  const keys=Object.keys(b).sort().join();
  if (path==='/message') return keys==='requestId,text,version' && typeof b.text==='string' && !!b.text.trim() &&
    b.text.length<=500 && b.text.isWellFormed() && !b.text.includes('\0');
  return keys==='autonomy,enabled,requestId,thinking,version' && typeof b.autonomy==='boolean' &&
    typeof b.enabled==='boolean' && ['low','high','max'].includes(b.thinking);
}

// The owner sees committed physical events. No quotations from private goals,
// model reasoning, recall results or internal reference tokens enter this view.
function factText(kind,d) {
  switch(kind) {
    case 'presence.moved': return `从${d.from}走到${d.to}`;
    case 'item.transferred': return `${d.action==='take'?'拿起':'放下'}${d.item}`;
    case 'item.consumed': return `${d.action==='eat'?'进食':'饮水'} · ${d.item}，剩余 ${d.portions} 份`;
    default: {
      const action=({read:'阅读',rest:'休息',sleep:'睡眠'})[d.action];
      const status=({active:kind==='activity.started'?'开始':'推进',paused:'暂停',completed:'完成',cancelled:'取消',stopped:'中断',progressed:'继续'})[d.status];
      if (!action || !status) throw Error('UNKNOWN_FACT');
      return `${action} · ${status}${d.action==='read' && d.progress>0?` · 第 ${d.progress} 页`:''}`;
    }
  }
}

// This module is assembled only by the host. No client chooses identity, file,
// route, transport, budget or clock. One store also owns the channel's outbox.
export function openSolo({file,projectId,card,world,pair,sdk,generate,clock=Date.now,automatic=true}) {
  if (typeof pair!=='string' || pair.length<24) throw Error('NO_PAIRING');
  const available=!!sdk && typeof generate==='function';
  const store=openStore({file,projectId,worldInstanceId,clock});
  const {db,tx,now}=store;
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const rows=(sql,...args)=>db.prepare(sql).all(...args);
  const write=(sql,...args)=>db.prepare(sql).run(...args);
  const config=()=>one('SELECT * FROM solo_config');
  const tick=()=>one('SELECT tick FROM world_clock').tick;
  let closed=false, timer, working, stopping, fault=false;
  // I01 registration, stimulus, confirmation, and the channel receipt must
  // participate in the same synchronous transaction. No inference inside it.
  const joined={...store,tx:fn=>db.isTransaction?fn(db):tx(fn)};
  function authority(c) {
    if (closed || !config()?.enabled || (c.sessionId && c.sessionId!==privateSession)) return false;
    return c.contentRef==='initiative' || c.contentRef==='plan-due' ? !!config().autonomy :
      c.sessionId===privateSession && !!one('SELECT 1 FROM letters WHERE turnId=? AND id=?',c.turnId,c.contentRef);
  }
  function onFinish(c,result) {
    if (c.sessionId===privateSession && c.contentRef!=='plan-due' && result.outcome==='completed') {
      if (write('UPDATE letters SET reply=? WHERE id=? AND turnId=? AND reply IS NULL',result.reply,c.contentRef,c.turnId).changes!==1)
        throw Error('STALE_REPLY');
    }
  }
  const core=openCore({store:joined,projectId,worldInstanceId,authority,onFinish,personalInChat:true,policy:penguinPolicy});
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS solo_config(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL,
      enabled INTEGER NOT NULL,autonomy INTEGER NOT NULL,thinking TEXT NOT NULL,nextAt INTEGER NOT NULL,profile TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS solo_requests(id TEXT PRIMARY KEY,hash TEXT NOT NULL,version INTEGER UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY,turnId TEXT UNIQUE NOT NULL REFERENCES turns,
        text TEXT NOT NULL,at INTEGER NOT NULL,reply TEXT);
      CREATE TABLE IF NOT EXISTS solo_decisions(turnId TEXT PRIMARY KEY REFERENCES turns,at INTEGER NOT NULL);`);
    if (!!config()!==!!one('SELECT 1 FROM people WHERE personaId=?',personaId) ||
        !!config()!==!!one('SELECT 1 FROM world_seed')) throw Error('INVALID_ARCHIVE');
  } catch(e) {core.close();throw e;}

  function start(b,t) {
    const profile=[card.name,card.identity,...card.traits,...card.emotions,...card.habits,card.tone,...card.style,...card.boundaries].join('\n');
    core.register({personaId,profile,tools});
    core.advance(seconds(t));
    core.seed({...world,actors:[{personaId,placeId:'study'}]});
    write('INSERT INTO solo_config VALUES(1,1,?,?,?,?,?)',+b.enabled,+b.autonomy,b.thinking,t+halfHour,
      JSON.stringify({name:card.name,profile:card.summary,source:card.source,revision:card.version}));
  }
  function enqueue(sourceId,contentRef,t,text) {
    const wake=core.signal({personaId,sourceId,contentRef,route:text?route:null,deadline:t+90000});
    const turnId=core.incoming(wake,text);
    if (text) write('INSERT INTO letters VALUES(?,?,?,?,NULL)',contentRef,turnId,text,seconds(t));
    return turnId;
  }
  function mutate(path,b) {
    const r=config(), hash=digest([path,b]);
    const old=one('SELECT hash FROM solo_requests WHERE id=?',b.requestId);
    if (old) return old.hash===hash?200:409;
    if ((r?.version??0)!==b.version || !!r===(path==='/start')) return 409;
    const t=now();
    if (path==='/start') start(b,t);
    else if (path==='/settings') {
      // Revoke all uncommitted decisions. Keep prior action grants and the
      // same identity and binding. Settings cannot rewrite a physical effect.
      write("UPDATE turns SET state='STALE_VERSION',revision=revision+1 WHERE state IN ('queued','running')");
      write(`UPDATE solo_config SET version=version+1,enabled=?,autonomy=?,thinking=?,nextAt=max(nextAt,?)`,
        +b.enabled,+b.autonomy,b.thinking,t+halfHour);
    } else {
      if (!r.enabled || !available || fault || core.stats().unknown) return 503;
      if (one("SELECT count(*) n FROM letters JOIN turns USING(turnId) WHERE state IN ('queued','running') AND expiresAt>?",t).n>=4) return 409;
      enqueue(b.requestId,randomUUID(),t,b.text);
      write('UPDATE solo_config SET version=version+1');
    }
    write('INSERT INTO solo_requests VALUES(?,?,?)',b.requestId,hash,b.version+1);
    return 201;
  }
  function scoped(list,personal=false) {
    return list.map(({turnId,...row})=>{
      const scope=core.scopeOf(turnId);
      if (!scope || !(scope.sessionId===privateSession && scope.bindingVersion===1 ||
          personal && scope.sessionId===null && scope.bindingVersion===null)) throw Error('INVALID_SCOPE');
      return row;
    });
  }
  function projection() {
    const r=config();
    const state={mode:'solo',started:!!r,version:r?.version??0,available:available&&!fault,settings:r?settings(r):initial};
    if (!r) return state;
    const {name:displayName,profile}=JSON.parse(r.profile);
    const persona={name:displayName,profile};
    const time=tick();
    const {place,name}=one('SELECT place,name FROM world_actors a JOIN world_places p ON a.place=p.id WHERE a.id=?',personaId);
    const names=(sql,x)=>rows(sql,x).map(v=>v.name);
    const scene={place:name,items:names('SELECT name FROM world_items WHERE place=? ORDER BY id',place),
      inventory:names('SELECT name FROM world_items WHERE holder=? ORDER BY id',personaId),
      neighbors:names('SELECT name FROM world_edges JOIN world_places ON id=dst WHERE src=? ORDER BY id',place)};
    const life=core.life({worldInstanceId,personaId,permissionVersion:1,runtimeGeneration:1,turnId:'view',leaseId:'none',rootEventId:'none',expiresAt:0});
    const activity=life.activity && (({action,status,progress,total,text})=>({action,status,progress,total,...(text&&{text})}))(life.activity);
    const plans=scoped(rows(`SELECT t.turnId,itemId,planId,a.revision,startAt,endAt,a.state,goal FROM appointments a JOIN calendars USING(planId)
      JOIN turns t ON t.turnId=a.turnId JOIN wake_scope w USING(wakeId) JOIN scope_proof s USING(wakeId)
      WHERE a.permissionVersion=1 AND a.runtimeGeneration=1 AND (w.sessionId IS NULL OR w.sessionId=?)
      ORDER BY a.state='scheduled' DESC,startAt DESC LIMIT 32`,privateSession),true).map(({goal,...a})=>{
      const target=JSON.parse(goal);
      return {...a,goal:target.kind==='move'?`前往${target.label}`:'个人提醒'};
    });
    const memories=scoped(rows(`SELECT f.turnId,f.eventId,f.kind,f.occurredAt at,o.payload FROM facts f JOIN fact_scope s USING(eventId)
      JOIN outbox o USING(eventId) WHERE f.kind IN ('presence.moved','item.transferred','item.consumed',
      'activity.started','activity.progressed','activity.paused','activity.ended') AND f.schemaVersion=1
      AND o.permissionVersion=1 AND o.recipientRef=? AND o.state='confirmed' AND o.purpose='memory'
      AND ((s.sessionId='' AND s.bindingVersion=0) OR (s.sessionId=? AND s.bindingVersion=1)) ORDER BY f.seq DESC LIMIT 48`,
      personaId,privateSession),true).map(({eventId,at,kind,payload})=>({eventId,at,text:factText(kind,JSON.parse(payload))}));
    const messages=scoped(rows(`SELECT t.turnId,l.id,l.text,l.at,t.state outcome,l.reply FROM letters l JOIN turns t USING(turnId)
      JOIN wake_scope w USING(wakeId) WHERE w.sessionId=? AND w.bindingVersion=1 ORDER BY l.rowid DESC LIMIT 64`,privateSession)).reverse();
    const usage=one(`SELECT count(*) attempts,coalesce(sum(actual),0)/1e6 spent,
      coalesce(sum(worst) FILTER(WHERE state NOT IN ('settled','metered')),0)/1e6 reserved
      FROM gate_attempt WHERE bucket=? AND state!='released'`,Math.floor(time/86400));
    usage.unknown=core.stats().unknown;
    const lastDecision=one('SELECT at,state outcome FROM solo_decisions JOIN turns USING(turnId) ORDER BY solo_decisions.rowid DESC LIMIT 1')??null;
    return {...state,persona,time,scene,body:life.body,activity,plans,memories,messages,usage,lastDecision,
      watermark:one('SELECT coalesce(max(seq),0) n FROM facts').n};
  }
  function resolve(c) {
    if (!authority(c)) throw Error('REVOKED');
    if (c.contentRef==='initiative' || c.contentRef==='plan-due') {
      let text='现在有一段空闲时间，是否要思考或做点什么由你决定。';
      if (c.contentRef==='plan-due') {
        const item=one(`SELECT goal FROM appointments a JOIN wake_scope s ON s.reminderId=a.itemId
          WHERE s.wakeId=? AND a.state='due'`,c.triggerRef);
        if (!item) throw Error('NO_REMINDER');
        text=`你的个人提醒到了。内容仅供回顾：${JSON.parse(item.goal).label}`;
      }
      return {text,background:true,thinking:'low'};
    }
    const letter=one('SELECT rowid,text FROM letters WHERE id=? AND turnId=?',c.contentRef,c.turnId);
    const prior=scoped(rows(`SELECT t.turnId,at,text,reply FROM letters l JOIN turns t USING(turnId) JOIN wake_scope w USING(wakeId)
      WHERE l.rowid<? AND w.sessionId=? AND w.bindingVersion=1 AND t.state IN ('completed','silent')
      ORDER BY l.rowid DESC LIMIT 10`,letter.rowid,privateSession)).reverse();
    return {text:letter.text,prior,background:false,thinking:config().thinking};
  }
  const boot=clock();
  function schedule(t,allowAutonomy) {
    const r=config();
    write(`UPDATE turns SET state=CASE WHEN state='running' THEN 'NEEDS_ATTENTION' ELSE 'EXPIRED' END,
      revision=revision+1 WHERE rowid IN (SELECT rowid FROM turns WHERE state IN ('queued','running') AND expiresAt<=? LIMIT 32)`,t);
    if (!r.enabled || !available || closed || core.stats().unknown) return false;
    if (one("SELECT 1 FROM turns WHERE state='running'")) return null;
    const letter=one(`SELECT t.turnId FROM turns t JOIN letters USING(turnId)
      WHERE state='queued' AND expiresAt>? ORDER BY t.rowid LIMIT 1`,t);
    if (letter) return letter.turnId;
    if (!r.autonomy || !allowAutonomy || t<boot+30000) return null;
    // A reminder can use the first opportunity before the periodic clock.
    // Preserve it through cooldown, bounded by its actual deadline and root.
    const due=one(`SELECT t.turnId FROM turns t JOIN stimuli s USING(wakeId)
      WHERE state='queued' AND s.confirmed=1 AND s.contentRef='plan-due'
      AND t.expiresAt>? ORDER BY t.rowid LIMIT 1`,t);
    if (t<r.nextAt && !due) return null;
    if (one("SELECT 1 FROM mat_activities WHERE status='active' AND action='sleep'")) return null;
    const turn=due?.turnId??enqueue(`life:${r.nextAt}`,'initiative',t);
    write('INSERT INTO solo_decisions VALUES(?,?)',turn,seconds(t));
    write('UPDATE solo_config SET nextAt=?',t+halfHour);
    return turn;
  }
  async function work(allowAutonomy) {
    if (closed || !config()) return;
    core.recover();
    core.advance(Math.max(tick(),seconds(now())));
    core.drain();
    const expectedTurn=tx(()=>schedule(now(),allowAutonomy));
    if (!expectedTurn) return;
    const result=await core.run(personaId,{sdk,generate,resolve,expectedTurn});
    core.drain();
    return result.outcome;
  }
  function pulse(autonomy=true) {
    if (working || closed) return working;
    working=work(autonomy).then(outcome=>{fault=false;return outcome;},()=>{fault=true;return 'NEEDS_ATTENTION';})
      .finally(()=>{working=null;});
    return working;
  }
  async function handle({method,path,headers={},body,query={}}) {
    try {
      const key=headers['x-ema-pair'];
      if (closed || Object.keys(query).length || headers['sec-fetch-site']==='cross-site') return reject(403);
      if (typeof key!=='string' || Buffer.byteLength(key)!==Buffer.byteLength(pair) ||
          !timingSafeEqual(Buffer.from(key),Buffer.from(pair))) return reject(401);
      if (method==='GET' && path==='/state') return reply(200,tx(projection));
      if (method!=='POST' || !['/start','/message','/settings'].includes(path)) return reject(404);
      if (!valid(path,body)) return reject(400);
      const status=tx(()=>mutate(path,body));
      if (status>201) return reject(status);
      if (automatic && status===201 && path==='/message') setImmediate(()=>pulse(false));
      return reply(200,tx(projection));
    } catch {return reject(503);}
  }
  if (automatic) timer=setInterval(()=>pulse(),5000).unref();
  function close() {
    closed=true;
    clearInterval(timer);
    return stopping??=Promise.resolve(working).finally(core.close);
  }
  return {handle,close,pulse};
}
