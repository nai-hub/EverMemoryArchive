import { randomUUID } from 'node:crypto';
import { isResident, residentSQL } from './residents.mjs';
import { digest, id, sessionKey, containsToolProtocol } from './runtime.mjs';

const channels = ['qq', 'bilibili'];
const controlStates = {connect:'CONNECTING', check:'CHECKING', cancel:'CANCELLING', disconnect:'DISCONNECTING'};
const positive = n => Number.isSafeInteger(n) && n > 0;
const timestamp = n => Number.isSafeInteger(n) && n >= 0;
const textOk = (s,limit=4096) => typeof s === 'string' && !!s.trim() && s.isWellFormed() && !s.includes('\0') && s.length <= limit;
const fail = code => { throw Error(code); };
const requireAccess = ok => { if (!ok) fail('FORBIDDEN'); };
const invalid = () => fail('INVALID_ARGUMENT');
const unavailable = () => fail('CAPABILITY_UNAVAILABLE');
const policy = {version:1, timeout:30000, lifetime:90000, checks:2, window:60000, shares:3, inputs:16};

// Only fixed local messages cross I11. Vendor errors can contain login URLs,
// secrets or path names, including when a connector returns an error as data.
const reasons = new Map(Object.entries({
  ACCOUNT_BUSY:'该账号已被占用，请先解除原绑定', QQ_AUTH:'QQ 认证失败，请检查应用凭据和网络',
  QQ_GATEWAY:'QQ 网关连接失败，请检查环境和机器人权限', TIMEOUT:'连接超时，请稍后重试',
  BROWSER:'浏览器不可用，请检查 Chrome 或 Chromium', QR_MISSING:'未获取到二维码，请重新连接',
  QR_EXPIRED:'二维码已过期，请重新连接', QR_FAILED:'扫码登录失败，请检查网络后重试',
  QR_SCANNED:'已扫码，请在手机上确认登录', QR_CONFIRM:'登录已确认，请刷新状态',
  PROFILE:'无法访问私有登录资料，请检查目录权限', LOGIN_EXPIRED:'登录已失效，请重新连接',
  BROWSE:'读取推荐失败，请检查网络和登录状态', CLEANUP:'未能清理登录资料，请再次解绑',
}));

// All synchronous ports are local, read-only authority lookups. Never propagate
// connector exceptions, raw evidence, credentials or unknown fields to views.
function local(fn) {
  try {
    const value = fn();
    if (typeof value?.then !== 'function') return value;
    Promise.resolve(value).catch(()=>{});
  } catch { /* deny */ }
}

// P03/P07/P09. I11 has already checked owner, request and global version.
// No default connector. Only the trusted assembly can install these ports.
export function townChannels({db,tx,now,worldInstanceId,adapters,incoming,identity,grant,personal,active=()=>true,allowQQGroups=false}) {
  if (!id(worldInstanceId)) invalid();
  const one = (sql,...args) => db.prepare(sql).get(...args);
  const rows = (sql,...args) => db.prepare(sql).all(...args);
  const run = (sql,...args) => db.prepare(sql).run(...args);
  const world = worldInstanceId;
  const issues = new Map();
  // Product assembly keeps groups off. Isolated connector tests can still
  // exercise the protocol and seed records from before the restriction.
  const groups = allowQQGroups===true;
  const routeOk = r => r && (r.scope==='private' || (groups && r.scope==='group')) &&
    id(r.externalConversationRef) && id(r.audienceRef);
  const person = identity ?? (personaId => one(`SELECT enabled,permissionVersion,runtimeGeneration
    FROM people WHERE personaId=?`,personaId));
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_channel_requests(
      revision INTEGER PRIMARY KEY AUTOINCREMENT, world TEXT NOT NULL, requestId TEXT NOT NULL,
      fingerprint TEXT NOT NULL, UNIQUE(world,requestId)) STRICT;
    CREATE TABLE IF NOT EXISTS town_channel_links(
      world TEXT NOT NULL, personaId TEXT NOT NULL, channel TEXT NOT NULL, worldId TEXT NOT NULL,
      bindingVersion INTEGER NOT NULL, retiredVersion INTEGER, shareVersion INTEGER NOT NULL, audience TEXT,
      accountRef TEXT, ownerId TEXT, status TEXT NOT NULL, requestId TEXT NOT NULL,
      action TEXT, untilMs INTEGER, cursor TEXT, controlActor TEXT, PRIMARY KEY(world,personaId,channel)) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS town_channel_account ON town_channel_links(worldId,accountRef)
      WHERE accountRef IS NOT NULL;
    CREATE TABLE IF NOT EXISTS town_channel_inbox(
      sourceKey TEXT PRIMARY KEY, world TEXT NOT NULL, personaId TEXT NOT NULL, channel TEXT NOT NULL,
      bindingVersion INTEGER NOT NULL, sessionId TEXT NOT NULL, contentRef TEXT NOT NULL UNIQUE,
      fingerprint TEXT NOT NULL, envelope TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL,
      turnId TEXT UNIQUE, attempts INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_channel_conflicts(
      sourceKey TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS town_channel_ingress ON town_channel_inbox(world,personaId,at);
    CREATE INDEX IF NOT EXISTS town_channel_session ON town_channel_inbox(world,personaId,sessionId);
    CREATE TABLE IF NOT EXISTS town_channel_outbox(
      deliveryKey TEXT PRIMARY KEY, world TEXT NOT NULL, personaId TEXT NOT NULL, channel TEXT NOT NULL,
      bindingVersion INTEGER NOT NULL, operation TEXT NOT NULL, sessionId TEXT, envelope TEXT NOT NULL,
      body TEXT, status TEXT NOT NULL, created INTEGER NOT NULL, at INTEGER NOT NULL,
      claimed INTEGER NOT NULL DEFAULT 0, checks INTEGER NOT NULL DEFAULT 0, due INTEGER, receiptRef TEXT) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS town_channel_choice ON town_channel_outbox(
      world,personaId,json_extract(envelope,'$.messageId')) WHERE operation='share';
    CREATE INDEX IF NOT EXISTS town_channel_due ON town_channel_outbox(world,due) WHERE due IS NOT NULL;
    CREATE INDEX IF NOT EXISTS town_channel_recent ON town_channel_outbox(world,personaId,channel,created);
    CREATE TABLE IF NOT EXISTS town_channel_quota(
      worldId TEXT NOT NULL, accountRef TEXT NOT NULL, day INTEGER NOT NULL, used INTEGER NOT NULL,
      PRIMARY KEY(worldId,accountRef,day)) STRICT;
    CREATE TABLE IF NOT EXISTS town_channel_reads(
      readKey TEXT PRIMARY KEY, world TEXT NOT NULL, personaId TEXT NOT NULL, envelope TEXT NOT NULL,
      at INTEGER NOT NULL, evidence TEXT) STRICT;
  `);

  function adapter(channel) {
    const a = adapters?.[channel];
    const methods = channel==='qq' ? ['verify','send'] : ['browse'];
    if (channels.includes(channel) && id(a?.worldId) && ![world,'ema-town','ema-friends'].includes(a.worldId) &&
        ['control','authorize',...methods].every(k=>typeof a[k]==='function') &&
        (channel!=='qq' || (a.exclusiveSender===true && typeof incoming==='function'))) return a;
  }
  const link = (p,ch) => one('SELECT * FROM town_channel_links WHERE world=? AND personaId=? AND channel=?',world,p,ch);
  function scope(l) {
    const {personaId,channel,worldId,bindingVersion,accountRef,ownerId} = l;
    return {schemaVersion:1,worldInstanceId:world,personaId,channel,worldId,bindingVersion,accountRef,ownerId};
  }
  function actor(personaId) {
    if (!isResident(db,personaId)) return;
    const p = local(()=>person(personaId));
    if ((p?.enabled===1 || p?.enabled===true) && positive(p.permissionVersion) && positive(p.runtimeGeneration)) {
      return {permissionVersion:p.permissionVersion,runtimeGeneration:p.runtimeGeneration};
    }
  }
  function approved(a,operation,context) {
    return active() && local(()=>a.authorize({...context,operation}))===true;
  }
  function matches(l,e) {
    return l && Object.entries(scope(l)).every(([k,v])=>v===e[k]);
  }
  // Reads never mutate a binding. In a delivery transaction a failed session
  // or audience proof also retires that grant. Pauses, stale jobs and individual
  // operation denials cannot retire a different or still valid grant.
  function current(e,operation,retireInvalid=false) {
    if (!active() || (e.channel==='qq' && !routeOk(e))) return false;
    const l = link(e.personaId,e.channel), a = adapter(e.channel), p = actor(e.personaId);
    if (!a || l?.status!=='CONNECTED' || a.worldId!==l.worldId || !matches(l,e) || !p ||
        e.permissionVersion!==p.permissionVersion || e.runtimeGeneration!==p.runtimeGeneration) return false;
    if (!approved(a,'session',scope(l))) {
      if (retireInvalid && active()) expire(l);
      return false;
    }
    if (retireInvalid && e.operation==='share') {
      if (!l.audience || l.shareVersion!==e.shareVersion) return false;
      const target={...scope(l),...JSON.parse(l.audience),shareVersion:l.shareVersion};
      if (digest(target)!==e.policyRef) return false;
      if (!approved(a,'allow',target)) {
        if (active()) {
          revoke(l,true);
          run('UPDATE town_channel_links SET audience=NULL WHERE world=? AND personaId=? AND channel=?',world,l.personaId,l.channel);
        }
        return false;
      }
    }
    return approved(a,operation,e);
  }
  const recheck=(e,operation)=>current(e,operation,true);
  // Freeze the selected audience at compose time. Only the host stores this
  // opaque policy reference next to the ephemeral native target reference.
  function shareTarget(personaId) {
    if (!id(personaId)) invalid();
    const l = link(personaId,'qq');
    if (!l?.audience || typeof grant!=='function') return null;
    const e = {...scope(l),...JSON.parse(l.audience),shareVersion:l.shareVersion};
    return current(e,'allow') ? digest(e) : null;
  }
  function projection(personaId,channel) {
    if (!isResident(db,personaId)) return {channel,available:false,connected:false,sharing:false,status:'UNAVAILABLE',deliveries:[]};
    const a = adapter(channel), l = link(personaId,channel);
    const available = !!a && (!a.availableFor || local(()=>a.availableFor(personaId))===true) && (!l || l.status==='DISCONNECTED' || a.worldId===l.worldId);
    const connected = available && l?.status==='CONNECTED' && approved(a,'session',scope(l));
    const status = !available ? 'UNAVAILABLE' : l?.status==='CONNECTED' && !connected ? 'EXPIRED' : l?.status ?? 'DISCONNECTED';
    const deliveries = rows(`SELECT status,at FROM town_channel_outbox WHERE world=? AND personaId=? AND channel=?
      AND (channel<>'qq' OR ? OR json_extract(envelope,'$.scope')='private')
      ORDER BY created DESC,rowid DESC LIMIT 20`,world,personaId,channel,+groups).map(r=>({...r}));
    const target=connected && channel==='qq' && local(()=>a.audience?.(scope(l)));
    const destination=routeOk(target)?{kind:target.scope,tag:digest([target.externalConversationRef,target.audienceRef]).slice(0,8)}:null;
    const qr=status==='PENDING' && channel==='bilibili' && local(()=>a.qr?.(scope(l)));
    const recent = issues.get(`${personaId}:${channel}`);
    const issue = reasons.get(l && local(()=>a?.reason?.(scope(l)))) ||
      (recent?.requestId===l?.requestId && recent?.message) ||
      (status==='EXPIRED' ? '连接已失效，请解除绑定后重新连接' : status==='NEEDS_ATTENTION' ? '连接操作未完成，请检查后重试' : undefined);
    const browse = connected && channel==='bilibili' && approved(a,'browse',scope(l));
    return {channel,available,connected,...(issue && {issue}),...(connected && channel==='bilibili' && {browse}),...(qr && {qr}),...(connected && channel==='qq' && {destination}),sharing:connected && channel==='qq' && !!shareTarget(personaId),status,deliveries};
  }
  function view(personaId) {
    if (!id(personaId)) invalid();
    return channels.map(ch=>projection(personaId,ch));
  }
  function revoke(l,sharingOnly=false) {
    // Freeze the old versions before clearing the audience or advancing the
    // binding. Cleanup retries and first-time grants retire nothing.
    if (l.retiredVersion!==null || (sharingOnly && !l.audience)) return;
    const {personaId,channel,bindingVersion,shareVersion}=l;
    personal?.retireChannel({personaId,channel,bindingVersion,shareVersion,sharingOnly});
    run(`UPDATE town_channel_outbox SET status=CASE WHEN claimed=1 THEN 'DELIVERY_UNKNOWN' ELSE 'REJECTED' END,
      at=?,due=NULL WHERE world=? AND personaId=? AND channel=? AND bindingVersion=?
      AND (status IN ('ACCEPTED','SENDING') OR (status='DELIVERY_UNKNOWN' AND due IS NOT NULL))
      AND (?=0 OR (operation='share' AND json_extract(envelope,'$.shareVersion')=?))`,
    now(),world,personaId,channel,bindingVersion,+sharingOnly,shareVersion);
  }
  // Each globally unique I11 revision reserves two consecutive versions.
  // Revocation consumes the second immediately, before asynchronous cleanup.
  // Only the logout/cancel operation may still refer to the retired binding.
  const retire = `retiredVersion=coalesce(retiredVersion,bindingVersion),
      bindingVersion=CASE WHEN retiredVersion IS NULL THEN bindingVersion+1 ELSE bindingVersion END`;
  function expire(l,status='EXPIRED') {
    revoke(l);
    run(`UPDATE town_channel_links SET ${retire},status=?,audience=NULL,action=NULL,untilMs=NULL
      WHERE world=? AND personaId=? AND channel=?`,status,world,l.personaId,l.channel);
  }
  // I11 transfer owns this transaction. Revoke immediately; only a scoped
  // logout may run afterwards, via tick, never inside the transfer itself.
  function depart(personaId) {
    if (!db.isTransaction) fail('TRANSACTION_REQUIRED');
    if (!id(personaId)) invalid();
    for (const l of rows(`SELECT * FROM town_channel_links WHERE world=? AND personaId=?
      AND retiredVersion IS NULL AND status<>'DISCONNECTED'`,world,personaId)) revoke(l);
    run(`UPDATE town_channel_links SET ${retire},status='DISCONNECTING',action='disconnect',
      audience=NULL,cursor=NULL,controlActor=NULL,untilMs=NULL
      WHERE world=? AND personaId=? AND status NOT IN ('DISCONNECTED','DISCONNECTING','CANCELLING')`,world,personaId);
    run(`UPDATE town_channel_inbox SET state='REJECTED' WHERE world=? AND personaId=? AND state='PENDING'`,world,personaId);
    // A claimed key may already have reached the platform. No more polling
    // under the revoked binding and no second submission after a round trip.
    run(`UPDATE town_channel_outbox SET due=NULL,at=?,status=CASE WHEN claimed=1 THEN 'DELIVERY_UNKNOWN' ELSE 'REJECTED' END
      WHERE world=? AND personaId=? AND (status IN ('ACCEPTED','SENDING') OR (status='DELIVERY_UNKNOWN' AND due IS NOT NULL))`,
    now(),world,personaId);
  }
  function invalidate({personaId,channel,bindingVersion}={}) {
    if (!id(personaId) || !channels.includes(channel) || !positive(bindingVersion)) invalid();
    return tx(()=>{
      const l = link(personaId,channel);
      if (!l || l.bindingVersion!==bindingVersion || !['CONNECTED','CHECKING','PENDING','CONNECTING'].includes(l.status)) return false;
      expire(l);
      return true;
    });
  }
  function configure(command) {
    if (!command || Object.keys(command).some(k=>!['personaId','channel','action','version','requestId'].includes(k))) invalid();
    const {personaId,channel,action,version,requestId} = command;
    if (!id(personaId) || !channels.includes(channel) || !id(requestId) || !timestamp(version) ||
        ![...Object.keys(controlStates),'allow','deny'].includes(action)) invalid();
    return tx(()=>{
      requireAccess(isResident(db,personaId));
      const fingerprint = digest([personaId,channel,action,version]);
      const prior = one('SELECT * FROM town_channel_requests WHERE world=? AND requestId=?',world,requestId);
      if (prior) {
        if (prior.fingerprint!==fingerprint) fail('CONFLICT');
        return projection(personaId,channel);
      }
      const a = adapter(channel), l = link(personaId,channel);
      const cleanup = ['disconnect','cancel','deny'].includes(action);
      const usable = a && (!l || l.status==='DISCONNECTED' || a.worldId===l.worldId);
      if (!usable && !(cleanup && l)) unavailable();
      const revision = run('INSERT INTO town_channel_requests(world,requestId,fingerprint) VALUES(?,?,?)',
        world,requestId,fingerprint).lastInsertRowid;
      if (action==='connect') {
        if (l && !['DISCONNECTED','EXPIRED'].includes(l.status)) fail('CONFLICT');
        const p = actor(personaId);
        requireAccess(p && active());
        if ((a.availableFor && local(()=>a.availableFor(personaId))!==true) ||
            (a.configuredFor && local(()=>a.configuredFor(personaId))!==true)) unavailable();
        run(`INSERT INTO town_channel_links(world,personaId,channel,worldId,bindingVersion,shareVersion,status,requestId,action,controlActor)
          VALUES(?,?,?,?,?,?,'CONNECTING',?,'connect',?) ON CONFLICT(world,personaId,channel) DO UPDATE SET
          worldId=excluded.worldId,bindingVersion=excluded.bindingVersion,retiredVersion=NULL,shareVersion=excluded.shareVersion,
          audience=NULL,accountRef=NULL,ownerId=NULL,status='CONNECTING',requestId=excluded.requestId,action='connect',untilMs=NULL,cursor=NULL,controlActor=excluded.controlActor`,
        world,personaId,channel,a.worldId,revision*2-1,revision,requestId,JSON.stringify(p));
      } else if (action==='allow' || action==='deny') {
        if (channel!=='qq') unavailable();
        requireAccess(l);
        let audience = null;
        if (action==='allow') {
          if (typeof a.audience!=='function' || typeof grant!=='function') unavailable();
          requireAccess(l.status==='CONNECTED');
          const r = local(()=>a.audience(scope(l)));
          requireAccess(routeOk(r));
          const p = actor(personaId);
          requireAccess(p);
          audience = {externalConversationRef:r.externalConversationRef,scope:r.scope,audienceRef:r.audienceRef,...p};
          requireAccess(approved(a,'allow',{...scope(l),...audience}));
        }
        revoke(l,true);
        run(`UPDATE town_channel_links SET shareVersion=?,audience=? WHERE world=? AND personaId=? AND channel=?`,
          revision,audience && JSON.stringify(audience),world,personaId,channel);
      } else {
        requireAccess(l && l.status!=='DISCONNECTED');
        if (action==='check' && !['PENDING','CONNECTED'].includes(l.status)) fail('CONFLICT');
        if (action==='cancel' && (l.accountRef || !['CONNECTING','PENDING','CHECKING','NEEDS_ATTENTION'].includes(l.status))) fail('CONFLICT');
        const p = cleanup ? null : actor(personaId);
        if (cleanup) revoke(l);
        else requireAccess(p && active());
        run(`UPDATE town_channel_links SET ${cleanup ? retire+',' : ''}status=?,requestId=?,action=?,untilMs=NULL,controlActor=?,
          audience=CASE WHEN ? THEN NULL ELSE audience END WHERE world=? AND personaId=? AND channel=?`,
        usable ? controlStates[action] : 'NEEDS_ATTENTION',requestId,usable ? action : null,p && JSON.stringify(p),+cleanup,world,personaId,channel);
      }
      return projection(personaId,channel);
    });
  }

  // One outstanding control operation per link. A late login/check cannot
  // overwrite cancellation, a newer binding, or a platform invalidation.
  const validControl = l => ['cancel','disconnect'].includes(l.action) ||
    (active() && l.controlActor===JSON.stringify(actor(l.personaId)));
  function finishControl(job,result) {
    return tx(()=>{
      const l = link(job.personaId,job.channel), a = adapter(job.channel);
      if (l?.requestId!==job.requestId || l.action!==job.action || !l.untilMs) return;
      const note=reason=>issues.set(`${job.personaId}:${job.channel}`,{requestId:job.requestId,message:reasons.get(reason)});
      note(result?.reason);
      if (!a || a.worldId!==l.worldId || l.untilMs<=now()) {note('TIMEOUT');return expire(l,'NEEDS_ATTENTION');}
      if (!validControl(l)) return expire(l);
      let account=null, owner=null, status=result?.status;
      if (['disconnect','cancel'].includes(l.action)) {
        if (status!=='DISCONNECTED') return expire(l,'NEEDS_ATTENTION');
      } else if (status==='CONNECTED') {
        account=result.accountRef; owner=result.ownerId;
        if (id(account) && one('SELECT 1 FROM town_channel_links WHERE worldId=? AND accountRef=? AND bindingVersion<>?',l.worldId,account,l.bindingVersion)) {
          note('ACCOUNT_BUSY');return expire(l);
        }
        if (!id(account) || !id(owner) ||
            (l.accountRef && (account!==l.accountRef || owner!==l.ownerId)) ||
            !approved(a,'connect',{...scope(l),accountRef:account,ownerId:owner})) return expire(l);
      } else if (status!=='PENDING' || l.accountRef) return expire(l,status==='EXPIRED' ? 'EXPIRED' : 'NEEDS_ATTENTION');
      run(`UPDATE town_channel_links SET accountRef=?,ownerId=?,status=?,action=NULL,untilMs=NULL
        WHERE world=? AND personaId=? AND channel=?`,account,owner,status,world,l.personaId,l.channel);
      return true;
    });
  }

  // I01. Only the verifier's output crosses the connector boundary. Neither
  // the message body nor a caller-provided session or persona selects a route.
  function receive(channel,event) {
    const a = adapter(channel);
    if (channel!=='qq' || !a) unavailable();
    const m = local(()=>a.verify(event));
    requireAccess(m?.schemaVersion===1 && m.worldInstanceId===world && m.worldId===a.worldId &&
      id(m.personaId) && positive(m.bindingVersion) && routeOk(m) && id(m.senderRef) &&
      timestamp(m.at) && textOk(m.text,1024));
    const result = tx(()=>{
      const l = link(m.personaId,channel);
      requireAccess(l && matches(l,{...m,channel}) && l.status==='CONNECTED');
      const route = {channelPluginId:l.worldId,accountRef:l.accountRef,ownerId:l.ownerId,bindingVersion:l.bindingVersion,
        externalConversationRef:m.externalConversationRef,scope:m.scope,audienceRef:m.audienceRef,senderRef:m.senderRef};
      const sessionId = sessionKey(route);
      const context = {...scope(l),...actor(m.personaId),...route,sessionId,sourceMessageId:m.sourceMessageId};
      requireAccess(current(context,'receive'));
      if (!id(m.sourceMessageId)) {
        expire(l,'NEEDS_ATTENTION');
        return {error:'NEEDS_ATTENTION'};
      }
      const sourceKey = digest([l.worldId,l.accountRef,m.externalConversationRef,m.sourceMessageId]);
      const fingerprint = digest([scope(l),route,m.text]);
      let row = one('SELECT * FROM town_channel_inbox WHERE sourceKey=?',sourceKey);
      const t = now();
      if (row) {
        if (row.world!==world || row.personaId!==l.personaId || row.bindingVersion!==l.bindingVersion) fail('FORBIDDEN');
        if (row.fingerprint!==fingerprint) {
          run('INSERT OR IGNORE INTO town_channel_conflicts VALUES(?,?,?)',sourceKey,fingerprint,t);
          return {error:'CONFLICT'};
        }
        requireAccess(current(JSON.parse(row.envelope),'receive'));
        if (row.turnId) return {status:'DUPLICATE',turnId:row.turnId,sessionId};
        if (row.attempts>=2 || row.at+policy.lifetime<=t) return {error:'NEEDS_ATTENTION'};
      }
      // Backpressure is applied before storing a new payload. Failed handoffs
      // use their actual admission time when charged to the next window.
      const recent = one(`SELECT count(*) n FROM town_channel_inbox WHERE world=? AND personaId=?
        AND at>? AND turnId IS NOT NULL`,world,l.personaId,t-policy.window);
      if (recent.n>=policy.inputs) return {error:'BUDGET_DENIED'};
      if (!row) {
        const contentRef = randomUUID();
        const envelope = {...context,messageId:contentRef,traceId:randomUUID(),contentRef,sourceAt:m.at};
        run(`INSERT INTO town_channel_inbox(sourceKey,world,personaId,channel,bindingVersion,sessionId,contentRef,
          fingerprint,envelope,body,at,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,'PENDING')`,sourceKey,world,l.personaId,
        channel,l.bindingVersion,sessionId,contentRef,fingerprint,JSON.stringify(envelope),m.text,t);
        row = one('SELECT * FROM town_channel_inbox WHERE sourceKey=?',sourceKey);
      }
      // Explicit redelivery of a failed handoff can retry once. A savepoint
      // rolls back partial runtime registration without losing the source.
      if (m.cursor!=null && (!id(m.cursor) || m.previousCursor!==l.cursor)) fail('CONFLICT');
      db.exec('SAVEPOINT town_channel_input');
      let turnId;
      try {
        turnId = incoming({personaId:l.personaId,sourceId:m.sourceMessageId,contentRef:row.contentRef,
          route,deadline:row.at+policy.lifetime,text:row.body});
        if (!id(turnId)) fail('NOT_AVAILABLE');
        run(`UPDATE town_channel_inbox SET turnId=?,at=?,state='ACCEPTED',attempts=attempts+1 WHERE sourceKey=?`,turnId,t,sourceKey);
        if (m.cursor!=null) run('UPDATE town_channel_links SET cursor=? WHERE world=? AND personaId=? AND channel=?',
          m.cursor,world,l.personaId,channel);
        db.exec('RELEASE town_channel_input');
      } catch {
        db.exec('ROLLBACK TO town_channel_input; RELEASE town_channel_input');
        const state = row.attempts ? 'NEEDS_ATTENTION' : 'PENDING';
        run('UPDATE town_channel_inbox SET state=?,attempts=attempts+1 WHERE sourceKey=?',state,sourceKey);
        return {error:row.attempts ? state : 'NOT_AVAILABLE'};
      }
      return {status:'ACCEPTED',turnId,sessionId};
    });
    if (result.error) fail(result.error);
    return result;
  }
  const letter = turnId => id(turnId) && one(`SELECT rowid,* FROM town_channel_inbox
    WHERE world=? AND turnId=? AND state='ACCEPTED'`,world,turnId);
  const owns = turnId => !!letter(turnId);
  function authorizedLetter(c) {
    const row = letter(c?.turnId);
    if (!row || c.schemaVersion!==1 || c.subjectKind!=='persona' || c.subjectId!==row.personaId ||
        c.worldInstanceId!==world || c.personaId!==row.personaId || c.sessionId!==row.sessionId ||
        c.bindingVersion!==row.bindingVersion || (c.contentRef!=null && row.contentRef!==c.contentRef)) return;
    const e = JSON.parse(row.envelope);
    if (c.permissionVersion===e.permissionVersion && c.runtimeGeneration===e.runtimeGeneration &&
        current({...e,turnId:c.turnId},'runtime')) return row;
  }
  const authorize = c => !!authorizedLetter(c);
  function resolve(c) {
    const row = authorizedLetter(c);
    requireAccess(row && row.contentRef===c.contentRef);
    const prior = rows(`SELECT i.envelope,i.body,i.at,o.envelope outbound,o.body reply FROM town_channel_inbox i
      LEFT JOIN town_channel_outbox o ON o.world=i.world AND o.personaId=i.personaId AND o.sessionId=i.sessionId AND o.status='CONFIRMED'
        AND json_extract(o.envelope,'$.turnId')=i.turnId AND o.operation='reply'
      WHERE i.world=? AND i.personaId=? AND i.sessionId=? AND i.rowid<? AND i.state='ACCEPTED'
      ORDER BY i.rowid DESC LIMIT 10`,world,c.personaId,c.sessionId,row.rowid)
      .filter(r=>current(JSON.parse(r.envelope),'runtime')).reverse().map(r=>({at:r.at,text:r.body,
        reply:r.outbound && !containsToolProtocol(r.reply) && current(JSON.parse(r.outbound),'runtime') ? r.reply : null}));
    return {text:row.body,scope:JSON.parse(row.envelope).scope,background:false,prior};
  }
  function sessions(personaId) {
    if (!id(personaId)) invalid();
    if (!isResident(db,personaId)) return [];
    return rows(`SELECT sessionId,channel,envelope,max(at) at FROM town_channel_inbox i
      WHERE world=? AND personaId=? AND state='ACCEPTED' AND (channel<>'qq' OR ? OR json_extract(envelope,'$.scope')='private')
        AND EXISTS(SELECT 1 FROM town_channel_links l WHERE l.world=i.world AND l.personaId=i.personaId
          AND l.channel=i.channel AND l.bindingVersion=i.bindingVersion AND l.status='CONNECTED')
      GROUP BY sessionId ORDER BY max(at) DESC LIMIT 100`,world,personaId,+groups)
      .filter(r=>current(JSON.parse(r.envelope),'owner'))
      .map(r=>({sessionId:r.sessionId,channel:r.channel,scope:JSON.parse(r.envelope).scope,at:r.at}));
  }
  function history(personaId,sessionId) {
    if (!id(personaId) || !id(sessionId)) invalid();
    requireAccess(isResident(db,personaId));
    const list = rows(`SELECT envelope,body AS text,at,'in' AS direction,state AS status,rowid AS seq FROM town_channel_inbox
        WHERE world=? AND personaId=? AND sessionId=? AND state='ACCEPTED'
      UNION ALL SELECT o.envelope,o.body AS text,o.created AS at,'out' AS direction,o.status,i.rowid AS seq FROM town_channel_outbox o
        JOIN town_channel_inbox i ON i.turnId=json_extract(o.envelope,'$.turnId') AND i.sessionId=o.sessionId
        WHERE o.world=? AND o.personaId=? AND o.sessionId=? AND o.operation='reply' ORDER BY at DESC,seq DESC,direction DESC LIMIT 50`,
    world,personaId,sessionId,world,personaId,sessionId).filter(r=>current(JSON.parse(r.envelope),'owner'));
    requireAccess(list.length);
    return list.reverse().filter(r=>r.direction!=='out' || !containsToolProtocol(r.text))
      .map(({text,at,direction,status})=>({text,at,direction,status}));
  }

  // I09a keys derive only from the I01 source. I09b keys derive from the
  // immutable draft identity, even if a new call tries to submit it again.
  function enqueue(e,body=null) {
    const {deliveryKey,personaId,channel,bindingVersion,operation} = e;
    const envelope = JSON.stringify(e);
    const old = one('SELECT * FROM town_channel_outbox WHERE deliveryKey=?',deliveryKey);
    if (old) {
      const prior = JSON.parse(old.envelope);
      if (digest({...prior,traceId:e.traceId})!==digest(e) || old.body!==body) fail('CONFLICT');
      return {deliveryKey,status:old.status};
    }
    if (operation==='share' && one(`SELECT 1 FROM town_channel_outbox WHERE world=? AND personaId=?
      AND operation='share' AND json_extract(envelope,'$.messageId')=?`,world,personaId,e.messageId)) fail('CONFLICT');
    const t = now();
    if (operation==='share' && one(`SELECT count(*) n FROM town_channel_outbox WHERE world=? AND personaId=?
      AND channel=? AND operation='share' AND created>?`,world,personaId,channel,t-policy.window).n>=policy.shares) fail('BUDGET_DENIED');
    run(`INSERT INTO town_channel_outbox(deliveryKey,world,personaId,channel,bindingVersion,operation,sessionId,
      envelope,body,status,created,at,due) VALUES(?,?,?,?,?,?,?,?,?,'ACCEPTED',?,?,?)`,deliveryKey,world,
    personaId,channel,bindingVersion,operation,e.sessionId??null,envelope,body,t,t,t);
    return {deliveryKey,status:'ACCEPTED'};
  }
  function reply(c,text) {
    if (!textOk(text,8192) || containsToolProtocol(text)) invalid();
    return tx(()=>{
      const row = authorizedLetter(c);
      requireAccess(row && c.contentRef===row.contentRef);
      const deliveryKey = digest(['I09a',row.sourceKey]);
      const e = {...JSON.parse(row.envelope),policyVersion:policy.version,operation:'reply',sender:'town-channels',turnId:c.turnId,
        causedBy:row.contentRef,messageId:deliveryKey,deliveryKey,contentRef:digest([deliveryKey,text])};
      requireAccess(current(e,'reply'));
      return enqueue(e,text);
    });
  }

  // The host owns the native call ledger. The adapter alone cannot manufacture
  // a role's decision. The grant port checks the full tuple, including versions,
  // content and audience, against a live call or its durable send authorization.
  const granted = (e,phase) => local(()=>grant({...e,phase}))===true;
  function native(c,request,operation) {
    const {channel,callId,targetRef} = request??{};
    const a = adapter(channel);
    if (!a || typeof grant!=='function' || channel!==(operation==='share'?'qq':'bilibili')) unavailable();
    requireAccess(c?.worldInstanceId===world && c.schemaVersion===1 && c.subjectKind==='persona' && c.subjectId===c.personaId &&
      [c.personaId,c.turnId,callId,targetRef].every(id) && positive(c.permissionVersion) && positive(c.runtimeGeneration));
    const l = link(c.personaId,channel);
    requireAccess(l?.status==='CONNECTED');
    const messageId = digest([world,c.personaId,c.turnId,callId]);
    const e = {...scope(l),policyVersion:policy.version,messageId,traceId:id(c.traceId)?c.traceId:messageId,causedBy:c.turnId,turnId:c.turnId,callId,
      permissionVersion:c.permissionVersion,runtimeGeneration:c.runtimeGeneration,operation,targetRef};
    if (operation==='share') {
      const policyRef = shareTarget(c.personaId);
      requireAccess(policyRef && id(request.contentRef) && id(request.purpose));
      const {externalConversationRef,scope:kind,audienceRef} = JSON.parse(l.audience);
      Object.assign(e,{externalConversationRef,scope:kind,audienceRef,shareVersion:l.shareVersion,policyRef,
        purpose:request.purpose,contentRef:request.contentRef,sender:'town-channels',
        deliveryKey:digest(['I09b',world,c.personaId,request.contentRef])});
    }
    requireAccess(current(e,operation) && granted(e,'call'));
    return e;
  }
  function share(c,request) {
    return tx(()=>enqueue(native(c,request,'share')));
  }
  async function browse(c,request) {
    if (db.isTransaction) fail('CONFLICT');
    const e = tx(()=>{
      const ctx = native(c,request,'browse');
      if (!run('INSERT OR IGNORE INTO town_channel_reads VALUES(?,?,?,?,?,NULL)',ctx.messageId,world,
        ctx.personaId,JSON.stringify(ctx),now()).changes) fail('CONFLICT');
      return ctx;
    });
    let work;
    tx(()=>{
      if (!recheck(e,'browse') || !granted(e,'call')) return;
      work = bounded(signal=>adapter(e.channel).browse({...e,signal}));
    });
    requireAccess(work);
    const result = await work;
    const reply=tx(()=>{
      if (!recheck(e,'browse') || !granted(e,'return')) return;
      if (result?.targetRef!==e.targetRef || ![result.sourceRef,result.authorRef,result.boundary].every(id) ||
          !timestamp(result.fetchedAt) || result.fetchedAt>now() || typeof result.cached!=='boolean' || !textOk(result.text)) unavailable();
      const {sourceRef,authorRef,fetchedAt,cached,boundary,text} = result;
      const evidence = {channel:e.channel,sourceRef,authorRef,fetchedAt,cached,boundary,untrusted:true};
      run('UPDATE town_channel_reads SET evidence=? WHERE readKey=?',JSON.stringify(evidence),e.messageId);
      return {...evidence,text};
    });
    requireAccess(reply);
    return reply;
  }

  // Reserve before any I/O. A crash from SENDING onwards may only lead to
  // lookup by the original key. Never re-open the submission path.
  function claim() {
    const t = now();
    const l = one(`SELECT * FROM town_channel_links WHERE world=? AND action IS NOT NULL
      AND (action IN ('disconnect','cancel') OR ${residentSQL(db,'town_channel_links.personaId')})
      AND (untilMs IS NULL OR untilMs<=?) ORDER BY rowid LIMIT 1`,world,t);
    if (l) {
      if (l.untilMs!=null || adapter(l.channel)?.worldId!==l.worldId) {
        expire(l,'NEEDS_ATTENTION');
        return {done:true};
      }
      run('UPDATE town_channel_links SET untilMs=? WHERE world=? AND personaId=? AND channel=?',
        t+policy.timeout,world,l.personaId,l.channel);
      return {control:{...scope(l),...JSON.parse(l.controlActor),bindingVersion:l.retiredVersion??l.bindingVersion,
        action:l.action,requestId:l.requestId,cursor:l.cursor}};
    }
    const row = one(`SELECT * FROM town_channel_outbox o WHERE world=? AND due<=? AND ${residentSQL(db,'o.personaId')} AND
      (claimed=1 OR NOT EXISTS (SELECT 1 FROM town_channel_outbox active WHERE active.world=o.world
        AND active.personaId=o.personaId AND active.channel=o.channel AND active.status='SENDING'))
      ORDER BY due,rowid LIMIT 1`,world,t);
    if (!row) return;
    const e = JSON.parse(row.envelope);
    // A legacy reply may already be in flight: never classify it as unsent.
    if (!row.claimed && row.operation==='reply' && containsToolProtocol(row.body)) {
      settle(e,'REJECTED');
      return {done:true};
    }
    if (row.claimed && row.checks>=policy.checks) {
      settle(e,'NEEDS_ATTENTION');
      return {done:true};
    }
    // Reserve in the durable claim, before OAuth or platform I/O. A crash,
    // cancellation or ambiguous platform outcome never refunds a slot.
    const a = adapter(e.channel);
    if (!row.claimed && (t>=row.created+policy.lifetime || !canSubmit(e))) {
      settle(e,'REJECTED');
      return {done:true};
    }
    let quota;
    if (!row.claimed && e.operation==='share' && a?.dailyLimit) {
      const day = Math.floor(t/86400000);
      const limit = local(()=>a.dailyLimit({...e}));
      if (!positive(limit)) {
        settle(e,'REJECTED');
        return {done:true};
      }
      quota = one(`INSERT INTO town_channel_quota VALUES(?,?,?,1) ON CONFLICT(worldId,accountRef,day)
        DO UPDATE SET used=used+1 WHERE used<? RETURNING day,used`,e.worldId,e.accountRef,day,limit);
      if (!quota) {
        settle(e,'REJECTED');
        return {done:true};
      }
    }
    const checks = row.checks+row.claimed;
    run(`UPDATE town_channel_outbox SET claimed=1,checks=?,status=?,at=?,due=? WHERE deliveryKey=?`,
      checks,row.claimed ? 'DELIVERY_UNKNOWN' : 'SENDING',t,t+policy.timeout,row.deliveryKey);
    return {e,checks,body:row.body,created:row.created,quota};
  }
  function settle(e,status,receiptRef=null,due=null) {
    run(`UPDATE town_channel_outbox SET status=?,at=?,due=?,receiptRef=coalesce(?,receiptRef) WHERE deliveryKey=?`,
      status,now(),due,receiptRef,e.deliveryKey);
  }
  function canSubmit(e) {
    if (e.policyVersion!==policy.version || !['reply','share'].includes(e.operation) || e.sender!=='town-channels' || !recheck(e,e.operation)) return false;
    if (e.operation==='reply') {
      const row = letter(e.turnId);
      return row && row.contentRef===e.causedBy && row.sessionId===e.sessionId;
    }
    return granted(e,'send');
  }
  const pending = job => one(`SELECT 1 FROM town_channel_outbox WHERE deliveryKey=? AND claimed=1
    AND checks=? AND due IS NOT NULL`,job.e.deliveryKey,job.checks);
  async function deliver(job) {
    const {e,checks,body} = job;
    let work,submitted=false,closed=false;
    tx(()=>{
      if (!pending(job)) return;
      const a = adapter(e.channel);
      if (checks) {
        if (!a?.query || !recheck(e,'query') || (e.operation==='share' && !granted(e,'send'))) return settle(e,'DELIVERY_UNKNOWN');
        work = bounded(signal=>a.query({...scope(e),deliveryKey:e.deliveryKey,signal}));
      } else {
        if (job.created+policy.lifetime<=now() || !canSubmit(e)) return settle(e,'REJECTED');
        // Some official clients await OAuth before calling fetch. Fence the
        // actual transport start as well, after any such wait. No network
        // response is awaited while the SQLite write lock is held.
        work = bounded(signal=>{
          let used = false;
          function submit(start) {
            if (used || closed || signal.aborted || typeof start!=='function') fail('FORBIDDEN');
            used = true;
            let response;
            const allowed=tx(()=>{
              const t = now();
              requireAccess(!signal.aborted && pending(job) && t<job.created+policy.lifetime &&
                one('SELECT due FROM town_channel_outbox WHERE deliveryKey=?',e.deliveryKey).due>t &&
                adapter(e.channel)===a);
              if (!canSubmit(e)) return false;
              if (job.quota) {
                const limit = local(()=>a.dailyLimit({...e}));
                requireAccess(positive(limit) && job.quota.day===Math.floor(t/86400000) && job.quota.used<=limit);
              }
              submitted=true;
              response = start();
              return true;
            });
            requireAccess(allowed);
            return response;
          }
          submitted=a.deferredSubmit!==true;
          return a.send({...e,...(body!==null && {text:body}),signal,...(a.deferredSubmit===true && {submit})});
        });
      }
    });
    if (!work) return;
    const result = await work;
    closed=true;
    tx(()=>{
      const permitted=recheck(e,checks?'query':e.operation) && (e.operation!=='share' || granted(e,'send'));
      // Revocation can clear due while OAuth is pending. The original adapter
      // can still prove no POST occurred or the platform rejected it with 401.
      // Do not overwrite a later lookup or a terminal receipt.
      if (!checks && result?.deliveryKey===e.deliveryKey && result.status==='REJECTED' &&
          (result.notSubmitted===true || (submitted && result.httpStatus===401))) {
        run(`UPDATE town_channel_outbox SET status='REJECTED',at=?,due=NULL
          WHERE deliveryKey=? AND claimed=1 AND checks=0 AND
          (status='SENDING' OR (status='DELIVERY_UNKNOWN' AND due IS NULL))`,now(),e.deliveryKey);
        return;
      }
      // The original transport can still prove a terminal platform outcome.
      // A stale lookup or an adapter that never started transport cannot.
      const matched = (submitted || (checks && permitted)) && result?.deliveryKey===e.deliveryKey && id(result.receiptRef);
      if (!pending(job)) {
        // The original in-flight call may still provide definitive evidence.
        // Never arm another attempt or overwrite a newer check or terminal result.
        if (submitted && matched && ['CONFIRMED','REJECTED'].includes(result.status)) {
          run(`UPDATE town_channel_outbox SET status=?,at=?,receiptRef=? WHERE deliveryKey=? AND claimed=1
            AND checks=? AND status='DELIVERY_UNKNOWN' AND due IS NULL`,result.status,now(),result.receiptRef,e.deliveryKey,checks);
        }
        return;
      }
      if (matched && ['CONFIRMED','REJECTED'].includes(result.status)) return settle(e,result.status,result.receiptRef);
      if (!checks && !submitted) return settle(e,'REJECTED');
      if (!permitted) return settle(e,'DELIVERY_UNKNOWN');
      const accepted = matched && result.status==='ACCEPTED';
      const status = checks>=policy.checks ? 'NEEDS_ATTENTION' : accepted ? 'ACCEPTED' : 'DELIVERY_UNKNOWN';
      const due = checks<policy.checks && typeof adapter(e.channel)?.query==='function' ? now()+1000*(checks+1) : null;
      settle(e,status,accepted ? result.receiptRef : null,due);
    });
  }
  async function tick() {
    if (db.isTransaction) fail('CONFLICT');
    const job = tx(claim);
    if (!job) return false;
    if (job.control) {
      const ctx = job.control;
      let work;
      tx(()=>{
        const l = link(ctx.personaId,ctx.channel);
        if (l.requestId!==ctx.requestId || l.action!==ctx.action) return;
        if (!validControl(l)) return expire(l);
        work = bounded(signal=>adapter(ctx.channel).control({...ctx,signal}));
      });
      if (work) {
        const result=await work;
        const accepted=finishControl(ctx,result);
        // A QR confirmation can race a cancellation or another persona's
        // account claim. Never keep a profile the binding store rejected.
        if (!accepted && ctx.channel==='bilibili' && ['CONNECTED','PENDING'].includes(result?.status)) {
          const a=adapter(ctx.channel);
          if (a?.discard) await bounded(()=>a.discard(ctx));
        }
      }
    } else if (job.e) await deliver(job);
    return true;
  }
  return Object.freeze({view,configure,tick,invalidate,depart,receive,owns,authorize,resolve,reply,shareTarget,share,browse,sessions,history});
}

async function bounded(start) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve=>{
    timer = setTimeout(()=>{ controller.abort(); resolve(); },policy.timeout);
  });
  try {
    return await Promise.race([start(controller.signal),timeout]);
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}
