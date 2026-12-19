// Early B snapshots used one key per transition. Honor those keys on read,
// without an unbounded startup rewrite or a fresh budget after an upgrade.
export const turnJobs="('turn','expired-turn','stale-turn')";

// A cleanup owns its UPDATE/DELETE. This helper owns only the failed-key
// ledger. No external work or asynchronous callback inside the savepoint.
export function cleanupLedger(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS cleanup_failures(
    job TEXT,source TEXT,attempts INTEGER NOT NULL,retryAt INTEGER NOT NULL,state TEXT NOT NULL,
    PRIMARY KEY(job,source)) STRICT`);
  return function cleanup(job,t,candidates,params,apply) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const match=job==='turn'?`f.job IN ${turnJobs}`:'f.job=?';
    const page=db.prepare(`SELECT q.source FROM (${candidates}) q
      WHERE NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE ${match} AND f.source=q.source
        AND (f.state<>'retry' OR f.retryAt>?)) ORDER BY q.priority,q.source LIMIT 32`)
      .all(...params,...(job==='turn'?[]:[job]),t);
    for(const {source} of page) guardedLocal(db,job,source,t,()=>{
      if (apply(source).changes!==1) throw Error('CLEANUP_CONFLICT');
    });
    return page.length;
  };
}

// Persist an independent terminal marker even if the original row is itself
// unwriteable. Every retry and its local effects share one writer transaction.
export function guardedLocal(db,job,source,t,apply,limit=3) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const prior=job==='turn'
    ? db.prepare(`SELECT * FROM cleanup_failures WHERE job IN ${turnJobs} AND source=? ORDER BY job`).all(source)
    : db.prepare('SELECT * FROM cleanup_failures WHERE job=? AND source=?').all(job,source);
  if (prior.some(row=>row.state!=='retry' || row.retryAt>t)) return null;
  const spent=prior.reduce((n,row)=>n+row.attempts,0);
  const key=prior[0]?.job??job;
  if (spent>=limit) {
    db.prepare("UPDATE cleanup_failures SET state='NEEDS_ATTENTION' WHERE job=? AND source=?").run(key,source);
    return null;
  }
  db.exec('SAVEPOINT local_work');
  try {
    const result=apply();
    for (const row of prior) db.prepare('DELETE FROM cleanup_failures WHERE job=? AND source=?').run(row.job,source);
    return result;
  } catch {
    db.exec('ROLLBACK TO local_work');
    const attempts=(prior[0]?.attempts??0)+1;
    db.prepare('INSERT OR REPLACE INTO cleanup_failures VALUES(?,?,?,?,?)')
      .run(key,source,attempts,t+1000*2**spent,spent+1>=limit?'NEEDS_ATTENTION':'retry');
    return null;
  } finally { db.exec('RELEASE local_work'); }
}
