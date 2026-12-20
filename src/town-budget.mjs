// I04. Policies and counters live alongside gate_attempt. A settings form never
// supplies rates, spending, a clock or a route to the reservation transaction.
import {isChat} from './town-models.mjs';
import {penguinCallLimits} from './gate.mjs';

export const budgetFields=['id','limit','budget','leisure','monthlyLimit','monthlyBudget','monthlyLeisure',
  'enabled','hardBudget','rate','taskBudget','sharedBudget','sharedLimit'];
const money=n=>Number.isFinite(n) && n>=0 && Number.isSafeInteger(Math.round(n*1e6)) && Math.round(n*1e6)/1e6===n;
const count=n=>Number.isSafeInteger(n) && n>=0;
const micro=n=>n===null?null:Math.round(n*1e6);
const usd=n=>n===null?null:n/1e6;
const optional=(x,valid)=>x===null || valid(x);
export const dailyValid=b=>count(b.limit) && money(b.budget) && money(b.leisure);
const dayMs=86400000;
// Keep the existing UTC billing boundary, including the first day of a month.
function monthStart(bucket) {
  const date=new Date(bucket*dayMs);
  date.setUTCDate(1);
  return date.getTime()/dayMs;
}
const charge="CASE WHEN g.state IN ('settled','metered') THEN g.actual ELSE g.worst END";
const spending=` FROM town_spending s JOIN gate_attempt g ON g.id=s.attemptId WHERE s.persona=? AND g.state!='released'`;

export function townBudget(db,requireThat,applyIdentity,observeOnly=false,callLimits=penguinCallLimits) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_spending(attemptId TEXT PRIMARY KEY REFERENCES gate_attempt(id) DEFERRABLE INITIALLY DEFERRED,
      persona TEXT NOT NULL REFERENCES town_people,kind TEXT NOT NULL,source TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS town_spend_source ON town_spending(source);
    CREATE TABLE IF NOT EXISTS town_budget(
    persona TEXT PRIMARY KEY REFERENCES town_people(id),enabled INTEGER NOT NULL, hard INTEGER NOT NULL,
    monthCalls INTEGER, monthBase INTEGER, monthLeisure INTEGER, taskCap INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS town_budget_shared(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      rate REAL NOT NULL, dayCap INTEGER, dayCalls INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS town_budget_quotes(persona TEXT NOT NULL REFERENCES town_people(id),
      kind TEXT NOT NULL CHECK(kind IN ('base','leisure')),model TEXT NOT NULL,amount INTEGER NOT NULL,
      at INTEGER NOT NULL,taskUsed INTEGER NOT NULL,denied INTEGER NOT NULL, PRIMARY KEY(persona,kind)) STRICT;
    CREATE INDEX IF NOT EXISTS town_spend_persona ON town_spending(persona,attemptId);`);
  // Preserve the existing installation's aggregate protection until its owner
  // edits it. On a fresh installation there is no implicit second daily cap.
  db.exec(`INSERT OR IGNORE INTO town_budget_shared SELECT 1,7.25,
    CASE WHEN EXISTS(SELECT 1 FROM town_people) THEN 1000000 END,
    CASE WHEN EXISTS(SELECT 1 FROM town_people) THEN 60 END`);
  const one=(q,...args)=>db.prepare(q).get(...args);
  const global=()=>one('SELECT * FROM town_budget_shared WHERE singleton=1');
  const local=id=>one('SELECT * FROM town_budget WHERE persona=?',id);
  function limits(c,bucket) {
    if (observeOnly) return {taskBudget:null,sharedBudget:null,sharedAttempts:null};
    const {dayCap,dayCalls}=global();
    const b=local(c.personaId);
    const limits={taskBudget:b?.taskCap??null,sharedBudget:dayCap,sharedAttempts:dayCalls};
    // The request preview only uses deterministic call counts. Monetary
    // ceilings still require the actual serialized request at handoff.
    if (bucket!==undefined) {
      const p=one('SELECT attempts FROM town_people WHERE id=?',c.personaId);
      const daily=totals(c.personaId,bucket,bucket).n;
      const monthly=totals(c.personaId,monthStart(bucket),bucket).n;
      limits.remainingCalls=!p || (b && !b.enabled)?0:Math.min(p.attempts-daily,
        b?(b.monthCalls??p.attempts*31)-monthly:Infinity);
    }
    return limits;
  }
  // New personas start on separate tracks. Until the first budget edit,
  // their monthly defaults follow daily edits by older settings clients.
  function initial(id) {
    db.prepare('INSERT INTO town_budget VALUES(?,1,1,NULL,NULL,NULL,NULL)').run(id);
  }
  function fields(p) {
    const s=global(), b=local(p.id);
    return {legacyBudget:!b,enabled:!b||!!b.enabled,hardBudget:!b||!!b.hard,monthlyLimit:b?.monthCalls??Math.min(Number.MAX_SAFE_INTEGER,p.attempts*31),
      monthlyBudget:usd(b?.monthBase??Math.min(Number.MAX_SAFE_INTEGER,p.budget*31)),
      monthlyLeisure:usd(b?.monthLeisure??Math.min(Number.MAX_SAFE_INTEGER,p.leisure*31)),
      taskBudget:usd(b?.taskCap??null),sharedBudget:usd(s.dayCap),sharedLimit:s.dayCalls,rate:s.rate};
  }
  function configure(b) {
    requireThat(!observeOnly);
    requireThat(dailyValid(b) && count(b.monthlyLimit) && money(b.monthlyBudget) && money(b.monthlyLeisure) &&
      typeof b.enabled==='boolean' && typeof b.hardBudget==='boolean' && money(b.rate) && b.rate>0 &&
      optional(b.taskBudget,money) && optional(b.sharedBudget,money) && optional(b.sharedLimit,count));
    const s=global();
    const changed=s.dayCap!==micro(b.sharedBudget)||s.dayCalls!==b.sharedLimit;
    db.prepare('UPDATE town_budget_shared SET rate=?,dayCap=?,dayCalls=? WHERE singleton=1')
      .run(b.rate,micro(b.sharedBudget),b.sharedLimit);
    db.prepare(`INSERT INTO town_budget VALUES(?,?,?,?,?,?,?) ON CONFLICT(persona) DO UPDATE SET
      enabled=excluded.enabled,hard=excluded.hard,monthCalls=excluded.monthCalls,monthBase=excluded.monthBase,
      monthLeisure=excluded.monthLeisure,taskCap=excluded.taskCap`)
      .run(b.id,+b.enabled,+b.hardBudget,b.monthlyLimit,micro(b.monthlyBudget),micro(b.monthlyLeisure),micro(b.taskBudget));
    applyIdentity(b,changed);
  }
  // Last decision per purpose, including denials before a provider attempt.
  // A quote never counts towards a limit and contains no request content.
  function quote(c,{model,amount,at,taskUsed,denied}) {
    db.prepare(`INSERT INTO town_budget_quotes VALUES(?,?,?,?,?,?,?) ON CONFLICT(persona,kind) DO UPDATE SET
      model=excluded.model,amount=excluded.amount,at=excluded.at,taskUsed=excluded.taskUsed,denied=excluded.denied`)
      .run(c.personaId,isChat(c)?'base':'leisure',model,amount,Math.floor(at/1000),taskUsed,+denied);
  }
  function totals(id,start,end,except='') {
    return one(`SELECT count(*) n,coalesce(sum(g.actual) FILTER(WHERE g.state IN ('settled','metered')),0) spent,
      coalesce(sum(g.worst) FILTER(WHERE g.state NOT IN ('settled','metered')),0) reserved,
      coalesce(sum(${charge}) FILTER(WHERE s.kind='base'),0) base,
      coalesce(sum(${charge}) FILTER(WHERE s.kind='leisure'),0) leisure ${spending} AND g.bucket BETWEEN ? AND ? AND g.id!=?`,id,start,end,except);
  }
  function admit(c,{attemptId,bucket,worst,resize=false}) {
    const p=one('SELECT * FROM town_people WHERE id=?',c.personaId);
    if (!p) return false;
    const b=local(p.id), kind=isChat(c)?'base':'leisure';
    if (!observeOnly && b && !b.enabled) return false;
    const except=resize?attemptId:'';
    if (resize && !one('SELECT 1 FROM town_spending WHERE attemptId=? AND persona=? AND kind=? AND source=?',
      attemptId,p.id,kind,c.rootEventId)) return false;
    if (!observeOnly) {
      const d=totals(p.id,bucket,bucket,except),m=totals(p.id,monthStart(bucket),bucket,except);
      if (d.n>=p.attempts || (b && m.n>=(b.monthCalls??p.attempts*31)) || !Number.isSafeInteger(m.spent+m.reserved+worst)) return false;
      // A legacy role retains the old combined allowance until an explicit save
      // in the separate budget editor opts in to independent tracks.
      if (!b && d.base+d.leisure+worst>p.budget) return false;
      if (kind==='leisure' && (d.leisure+worst>p.leisure || (b && m.leisure+worst>(b.monthLeisure??p.leisure*31)))) return false;
      if (kind==='base' && b?.hard && (d.base+worst>p.budget || m.base+worst>(b.monthBase??p.budget*31))) return false;
    }
    if (one(`SELECT count(*) n FROM town_spending s JOIN gate_attempt g ON g.id=s.attemptId WHERE source=? AND state!='released' AND g.id!=?`,c.rootEventId,except).n>=callLimits.rootAttempts) return false;
    if (!resize && !db.prepare('INSERT INTO town_spending VALUES(?,?,?,?)').run(attemptId,p.id,kind,c.rootEventId).changes) return false;
    return true;
  }
  function ledger({id,kind,model,from,to,before}) {
    const day=value=>{
      if (value==='') return null;
      requireThat(typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
      const ms=Date.parse(value+'T00:00:00Z');
      requireThat(Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===value);
      return ms/dayMs;
    };
    const first=day(from),last=day(to);
    requireThat(['all','base','leisure'].includes(kind) && typeof model==='string' && model.length<=1024 &&
      (!from || !to || first<=last));
    const query=` FROM town_spending s JOIN gate_attempt g ON g.id=s.attemptId LEFT JOIN gate_model m ON m.id=g.id
      WHERE s.persona=? AND g.state!='released'`;
    const models=db.prepare(`SELECT DISTINCT m.model ${query} AND m.model IS NOT NULL ORDER BY m.model`).all(id).map(r=>r.model);
    const page=db.prepare(`SELECT g.seq,g.opened/1000 at,coalesce(g.actual,g.worst)/1e6 cost,g.state,s.kind,m.model ${query}
      AND (?='all' OR s.kind=?) AND (?='' OR m.model=?) AND (? IS NULL OR g.bucket>=?) AND (? IS NULL OR g.bucket<=?)
      AND (?=0 OR g.seq<?) ORDER BY g.seq DESC LIMIT 51`).all(id,kind,kind,model,model,first,first,last,last,before,before);
    const more=page.length>50;
    return {items:page.slice(0,50).map(({seq,...item})=>item),models,more,next:more?page[49].seq:0};
  }
  function usage(p,ms,models) {
    const day=Math.floor(ms/dayMs),d=totals(p.id,day,day),m=totals(p.id,monthStart(day),day);
    const ledger=db.prepare(`SELECT opened/1000 at,coalesce(actual,worst)/1e6 cost,state,s.kind,
      (SELECT model FROM gate_model WHERE id=g.id) model ${spending} ORDER BY g.seq DESC LIMIT 100`).all(p.id);
    const pending=one(`SELECT count(*) n,coalesce(sum(g.worst),0) amount ${spending} AND g.state='unknown'`,p.id);
    const quotes={};
    for (const row of db.prepare('SELECT * FROM town_budget_quotes WHERE persona=?').all(p.id)) {
      if (row.model===models[row.kind==='base'?'chatModel':'lifeModel']) quotes[row.kind]={model:row.model,at:row.at,
        amount:usd(row.amount),taskUsed:usd(row.taskUsed),denied:!!row.denied};
    }
    return {quotes,pending:usd(pending.amount),unknown:pending.n,attempts:d.n,spent:usd(d.spent),reserved:usd(d.reserved),base:usd(d.base),leisure:usd(d.leisure),
      month:usd(m.spent),monthAttempts:m.n,monthBase:usd(m.base),monthLeisure:usd(m.leisure),monthReserved:usd(m.reserved),ledger};
  }
  function shared(ms) {
    const s=global(),t=one(`SELECT count(*) n,coalesce(sum(${charge}),0) spent FROM gate_attempt g WHERE bucket=? AND state!='released'`,Math.floor(ms/dayMs));
    const pending=one("SELECT coalesce(sum(worst),0) amount FROM gate_attempt WHERE state='unknown'");
    if (observeOnly) {
      const day=Math.floor(ms/dayMs);
      const totals=one(`SELECT coalesce(sum(actual) FILTER(WHERE bucket=? AND state IN ('settled','metered')),0) spent,
        coalesce(sum(actual) FILTER(WHERE state IN ('settled','metered')),0) month,coalesce(sum(worst) FILTER(WHERE state NOT IN ('metered','settled')),0) monthReserved
        FROM gate_attempt WHERE state!='released' AND bucket BETWEEN ? AND ?`,day,monthStart(day),day);
      return {attempts:t.n,spent:usd(totals.spent),month:usd(totals.month),monthReserved:usd(totals.monthReserved),pending:usd(pending.amount)};
    }
    return {pending:usd(pending.amount),remaining:s.dayCap===null?null:usd(Math.max(0,s.dayCap-t.spent)),attemptsLeft:s.dayCalls===null?null:Math.max(0,s.dayCalls-t.n),
      spent:usd(t.spent),attempts:t.n};
  }
  return {initial,limits,fields,configure,quote,admit,usage,shared,ledger};
}
