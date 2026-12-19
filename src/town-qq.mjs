import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { digest, id } from './runtime.mjs';

const forbidden = () => { throw Error('FORBIDDEN'); };
const required = condition => { if (!condition) forbidden(); };
const segment = value => id(value) && value!=='.' && value!=='..';
const validText = (value,max) => typeof value==='string' && value.length<=max && value.trim() &&
  value.isWellFormed() && !value.includes('\0');
const scopeKeys = ['worldInstanceId','personaId','ownerId','accountRef','bindingVersion'];
const operations = ['connect','session','receive','runtime','owner','reply','allow','share'];
const maxSkewMs = 300_000;
const replyWindowMs = 3_600_000;

// @penguinharness/ema-world-qqbot 0.1.2 (identical to marketplace 0.1.1).
// Use the exported REST and signature
// APIs directly. Mounting QQBotWorld as well would create a second sender,
// its own store, reply windows, and a fallback companion dispatch path.
export function companionQQ({plugin,access,receive,content,now=Date.now}={}) {
  if (plugin?.PACKAGE_NAME!=='@penguinharness/ema-world-qqbot' || plugin.WORLD_ID!=='qqbot' ||
      !['createQQBotRestClient','parseQQBotChannelId','verifyQQBotWebhookSignature','decodeQQFaceTags']
        .every(k=>typeof plugin[k]==='function') ||
      !['binding','control','authorize','audience'].every(k=>typeof access?.[k]==='function') ||
      typeof receive!=='function' || typeof now!=='function') return;

  const worldId=plugin.WORLD_ID;
  const inbound=new WeakMap();
  function binding(ctx) {
    required(ctx && scopeKeys.slice(0,4).every(k=>id(ctx[k])) && Number.isSafeInteger(ctx.bindingVersion) &&
      ctx.bindingVersion>0 && ctx.worldInstanceId!==worldId);
    const b=access.binding({...ctx});
    required(b?.exclusiveSender===true && scopeKeys.every(k=>ctx[k]===b[k]) &&
      typeof b.auth?.getAccessToken==='function' && typeof b.auth.invalidate==='function' &&
      typeof b.fetchImpl==='function');
    return b;
  }
  function route(r) {
    required(id(r?.externalConversationRef) && ['private','group'].includes(r.scope));
    const parsed=plugin.parseQQBotChannelId(r.externalConversationRef);
    required(segment(parsed?.openId) && parsed.scope===(r.scope==='group'?'group':'c2c') &&
      r.externalConversationRef===`qqbot:${parsed.scope}:${parsed.openId}`);
    return parsed.openId;
  }
  // Match the official world's UTC proactive budget. The town store owns
  // reservations because the legacy world and CLI are deliberately absent.
  function dailyLimit(ctx) {
    const {proactiveDailyLimit=4}=binding(ctx);
    return Number.isSafeInteger(proactiveDailyLimit) && proactiveDailyLimit>=0 ? proactiveDailyLimit : 0;
  }
  function audience(ctx) {
    if (typeof content!=='function' || !dailyLimit(ctx)) return;
    const r=access.audience({...ctx,operation:'allow'});
    route(r);
    required(id(r.audienceRef));
    return {scope:r.scope,externalConversationRef:r.externalConversationRef,audienceRef:r.audienceRef};
  }
  function authorize(ctx) {
    try {
      if (ctx?.worldId!==worldId || ctx.channel!=='qq' || !operations.includes(ctx.operation)) return false;
      binding(ctx);
      if (['allow','share'].includes(ctx.operation)) {
        const target=audience(ctx);
        if (!target || Object.keys(target).some(k=>target[k]!==ctx[k])) return false;
      } else if (ctx.scope) {
        const openId=route(ctx);
        if (!segment(ctx.senderRef) || (ctx.scope==='private' && openId!==ctx.senderRef) ||
            !id(ctx.audienceRef) || access.audience({...ctx,operation:'receive'})!==ctx.audienceRef) return false;
      }
      if (ctx.operation==='reply') {
        const age=now()-ctx.sourceAt;
        if (!segment(ctx.sourceMessageId) || !Number.isSafeInteger(age) || age < -maxSkewMs || age>=replyWindowMs) return false;
      }
      return access.authorize({...ctx})===true;
    } catch { return false; }
  }
  async function control(ctx) {
    const result=await access.control({...ctx});
    if (result?.status==='CONNECTED') {
      const {accountRef,ownerId}=result;
      if (!authorize({...ctx,accountRef,ownerId,operation:'connect'})) return {status:'EXPIRED'};
      return {status:'CONNECTED',accountRef,ownerId};
    }
    return {status:result?.status,reason:result?.reason};
  }

  // Only the host-installed onEvent callback and verified webhook can mint
  // these handles. A replayed JSON object is never a trusted I01 envelope.
  function emit(host,envelope) {
    const {data,eventType}=envelope??{};
    const group=['GROUP_AT_MESSAGE_CREATE','GROUP_MESSAGE_CREATE'].includes(eventType);
    required((group || eventType==='C2C_MESSAGE_CREATE') && data && segment(data.id) &&
      validText(data.content,1024) && typeof data.timestamp==='string' && data.timestamp.length<=64 &&
      (data.attachments==null || (Array.isArray(data.attachments) && data.attachments.length===0)));
    const at=Date.parse(data.timestamp);
    required(Number.isSafeInteger(at) && at>=0 && at<=now()+maxSkewMs);
    const senderRef=group ? data.author?.member_openid : data.author?.user_openid;
    const openId=group ? data.group_openid : senderRef;
    required(segment(senderRef) && segment(openId));
    const ctx={schemaVersion:1,worldId,channel:'qq',operation:'receive',
      ...Object.fromEntries(scopeKeys.map(k=>[k,host[k]])),senderRef,sourceMessageId:data.id,
      externalConversationRef:`qqbot:${group?'group':'c2c'}:${openId}`,scope:group?'group':'private',at};
    binding(ctx);
    ctx.audienceRef=access.audience({...ctx});
    required(authorize(ctx));
    const text=plugin.decodeQQFaceTags(data.content.trim());
    required(validText(text,1024));
    const handle=Object.freeze({});
    inbound.set(handle,{...ctx,text});
    try { return receive(handle); }
    finally { inbound.delete(handle); }
  }
  function verify(handle) {
    const m=inbound.get(handle);
    inbound.delete(handle);
    return m;
  }
  function gateway(host,envelope) {
    // This entry is private to the authenticated gateway, never an HTTP route.
    return emit(host,envelope);
  }
  function webhook(host,{timestamp,signature,rawBody}={}) {
    required(typeof timestamp==='string' && /^\d{1,12}$/.test(timestamp) &&
      Math.abs(now()-Number(timestamp)*1000)<=maxSkewMs && typeof signature==='string' && signature.length===128 &&
      rawBody instanceof Uint8Array && rawBody.byteLength>0 && rawBody.byteLength<=65536);
    const bytes=Buffer.from(rawBody);
    const {webhookSecret}=binding(host);
    required(typeof webhookSecret==='string' && !!webhookSecret.trim() &&
      plugin.verifyQQBotWebhookSignature(webhookSecret,timestamp,bytes,signature)===true);
    let event;
    try { event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
    catch { forbidden(); }
    required(event?.op===0);
    return emit(host,{eventType:event.t,data:event.d});
  }

  async function send({signal,submit,text,...ctx}) {
    const {deliveryKey}=ctx;
    let attempted=false,unauthorized=false;
    try {
      const passive=ctx.operation==='reply';
      required((passive || ctx.operation==='share') && ctx.sender==='town-channels' && id(deliveryKey) &&
        typeof submit==='function' && signal && !signal.aborted && authorize(ctx));
      const openId=route(ctx);
      const message=passive ? text : content({...ctx});
      required(validText(message,passive?8192:256));
      const {auth,fetchImpl,sandbox=false}=binding(ctx);
      const expectedBase=sandbox ? plugin.QQBOT_SANDBOX_API_BASE : plugin.QQBOT_PROD_API_BASE;
      const group=ctx.scope==='group';
      const url=`${expectedBase}/v2/${group?'groups':'users'}/${encodeURIComponent(openId)}/messages`;
      // There is exactly one I09a answer per inbound message. Never ask the
      // world store for the latest window, or use a passive slot for I09b.
      const window=passive ? {msgId:ctx.sourceMessageId,msgSeq:1} : null;
      const client=plugin.createQQBotRestClient({sandbox,auth:{
        getAccessToken() {
          required(!attempted && !signal.aborted);
          return auth.getAccessToken();
        },
        invalidate(token) { auth.invalidate(token); },
      },async fetchImpl(target,init) {
        required(!attempted && target===url && init.method==='POST');
        const body=JSON.parse(init.body);
        required(body.content===message && body.msg_type===0 && (passive ?
          body.msg_id===ctx.sourceMessageId && body.msg_seq===1 : !('msg_id' in body || 'msg_seq' in body)));
        const combined=AbortSignal.any([signal,init.signal]);
        const response=await submit(()=>{
          const active=binding(ctx);
          required(active.auth===auth && active.fetchImpl===fetchImpl && (active.sandbox??false)===sandbox &&
            authorize(ctx) && (passive || content({...ctx})===message) && !combined.aborted);
          attempted=true;
          return fetchImpl(target,{...init,signal:combined,redirect:'error'});
        });
        // The official REST client invalidates on 401 and enters requestJson
        // again. The single-use auth wrapper above stops that second request.
        unauthorized=response.status===401;
        return response;
      }});
      const result=group ? await client.sendGroupMessage(openId,message,window) :
        await client.sendC2CMessage(openId,message,window);
      required(attempted && !unauthorized && segment(result.id));
      return {deliveryKey,status:'CONFIRMED',receiptRef:result.id};
    } catch {
      if (!attempted) return {deliveryKey,status:'REJECTED',notSubmitted:true};
      if (unauthorized) return {deliveryKey,status:'REJECTED',httpStatus:401};
      return {deliveryKey,status:'DELIVERY_UNKNOWN'};
    }
  }
  return Object.freeze({worldId,availableFor:access.availableFor,exclusiveSender:true,deferredSubmit:true,control,authorize,audience,dailyLimit,
    gateway,webhook,verify,send});
}

// Host-private file reader. Pin the directory and opened file, including
// ctime, across the whole binding. Never expose this port through openTown.
export function readHostFile(folder,worldInstanceId,name) {
  required(process.platform==='linux' && isAbsolute(folder) && resolve(folder)===folder &&
    !folder.split(sep).includes('.ema_dev') && id(worldInstanceId) && worldInstanceId!=='qqbot');
  required(/^(?:qq-host|(?:qq|bilibili)-[a-f0-9]{64}(?:\.[a-f0-9]{32}\.[a-f0-9]{32})?)\.json$/.test(name));
  const filename=join(folder,name);
  const stat=path=>lstatSync(path,{bigint:true});
  const uid=BigInt(process.getuid());
  const directory=stat(folder);
  const checkDirectory=()=>{
    const d=stat(folder);
    required(d.isDirectory() && d.uid===uid && (d.mode&0o7777n)===0o700n && realpathSync.native(folder)===folder &&
      d.dev===directory.dev && d.ino===directory.ino);
  };
  checkDirectory();
  const original=stat(filename);
  const checkFile=s=>required(s.isFile() && s.uid===uid && s.nlink===1n && (s.mode&0o7777n)===0o600n &&
    s.size>0n && s.size<=16384n && ['dev','ino','size','mtimeNs','ctimeNs'].every(k=>s[k]===original[k]));
  const check=()=>{checkDirectory();checkFile(stat(filename));};
  checkFile(original);
  const fd=openSync(filename,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const bytes=Buffer.alloc(Number(original.size)+1);
  let config;
  try {
    checkFile(fstatSync(fd,{bigint:true}));
    required(readSync(fd,bytes)===bytes.length-1);
    check();
    try {config=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,-1)));}
    catch {forbidden();}
  } finally {bytes.fill(0);closeSync(fd);}
  return {check,config};
}

export function qqPolicy({check,config},worldInstanceId) {
  const keys=['schemaVersion','worldInstanceId','personaId','ownerId','ownerAuthorized','dedicatedAccount',
    'exclusiveSender','authorizationVersion','appId','appSecret','sandbox','sessions','shareTarget','proactiveDailyLimit'];
  required(config && Object.keys(config).every(k=>keys.includes(k)) && config.schemaVersion===1 &&
    config.worldInstanceId===worldInstanceId && segment(config.personaId) && config.ownerId==='owner' &&
    config.ownerAuthorized===true && config.dedicatedAccount===true && config.exclusiveSender===true &&
    Number.isSafeInteger(config.authorizationVersion) && config.authorizationVersion>0 &&
    typeof config.appId==='string' && /^[1-9]\d{0,19}$/.test(config.appId) &&
    typeof config.appSecret==='string' && /^[!-~]{1,256}$/.test(config.appSecret) &&
    typeof config.sandbox==='boolean' && Array.isArray(config.sessions) &&
    config.sessions.length>=1 && config.sessions.length<=32);
  const proactiveDailyLimit=config.proactiveDailyLimit===undefined ? 4 : config.proactiveDailyLimit;
  required(Number.isInteger(proactiveDailyLimit) && proactiveDailyLimit>=0 && proactiveDailyLimit<=4);
  const accountRef=digest(['qqbot',config.appId]);
  const sessions=new Map();
  for (const s of config.sessions) {
    // The SDK names group senders but cannot attest the current group roster.
    // Only direct messages have an independently enforceable audience ceiling.
    required(s && Object.keys(s).length===3 && s.scope==='private' && segment(s.openId) &&
      id(`qqbot:c2c:${s.openId}`) && Array.isArray(s.audience) && s.audience.length===1 &&
      s.audience[0]===s.openId && !sessions.has(s.openId));
    sessions.set(s.openId,Object.freeze({scope:'private',externalConversationRef:`qqbot:c2c:${s.openId}`,
      audienceRef:digest([worldInstanceId,config.personaId,accountRef,config.authorizationVersion,s.openId])}));
  }
  required(config.shareTarget===undefined || sessions.has(config.shareTarget));
  return {check,config,accountRef,sessions,proactiveDailyLimit};
}

// Linux abstract Unix-domain socket used solely as a process mutex. No IP
// listener, filesystem pathname, stale PID file or metadata exchange. The
// kernel releases the name on process death, including an unclean shutdown.
function accountLock(accountRef,signal) {
  return new Promise((resolve,reject)=>{
    const lock=createServer(socket=>socket.destroy());
    lock.once('error',()=>reject(Error('NOT_AVAILABLE')));
    lock.listen({path:`\0ema.qqbot.${accountRef}`},()=>{
      const release=()=>lock.close();
      if (signal.aborted) {release();reject(Error('FORBIDDEN'));return;}
      signal.addEventListener('abort',release,{once:true});
      lock.unref();
      resolve();
    });
  });
}

// Constructed by the opt-in workbench assembly. The installed official module
// supplies token exchange, REST and Gateway protocol. Test transports replace
// only the wire. Neither construction nor attach nor check starts a connection.
export function qqHost({plugin,folder,worldInstanceId,now=Date.now,fetchImpl=globalThis.fetch,
  webSocketFactory=url=>new WebSocket(url),name='qq-host.json'}={}) {
  let policy;
  try {
    required(plugin?.PACKAGE_NAME==='@penguinharness/ema-world-qqbot' && plugin.WORLD_ID==='qqbot' &&
      ['createQQBotTokenManager','createQQBotRestClient','QQBotGatewayClient'].every(k=>typeof plugin[k]==='function') &&
      typeof now==='function' && typeof fetchImpl==='function' && typeof webSocketFactory==='function');
    policy=qqPolicy(readHostFile(folder,worldInstanceId,name),worldInstanceId);
  } catch {
    return Object.freeze({access:undefined,attach(){},close(){}});
  }
  const {config,check,accountRef,sessions,proactiveDailyLimit}=policy;
  const {personaId,ownerId,sandbox}=config;
  let gateway,active,closed=false;
  const connected=Object.freeze({status:'CONNECTED',accountRef,ownerId});
  const expired=Object.freeze({status:'EXPIRED'});
  const stop=(s,reason)=>{
    if (!s || s.stopped) return;
    s.stopped=true;
    if (active===s) active=undefined;
    clearTimeout(s.timer);
    clearInterval(s.watch);
    s.client?.close();
    s.binding?.auth.invalidate();
    s.abort.abort();
    s.finish(reason ? {...expired,reason} : expired);
  };
  function close() {
    closed=true;
    gateway=undefined;
    config.appSecret='';
    stop(active);
  }
  function current(s) {
    if (!s || closed || active!==s || s.stopped) return false;
    try { check();return true; }
    catch { close();return false; }
  }
  const ready=s=>current(s) && s.client?.state==='ready';
  const valid=ctx=>ctx?.worldInstanceId===worldInstanceId && ctx.personaId===personaId &&
    Number.isSafeInteger(ctx.bindingVersion) && ctx.bindingVersion>0;
  function binding(ctx) {
    const s=active;
    if (!valid(ctx) || !ready(s) || !scopeKeys.every(k=>ctx[k]===s.host[k])) return null;
    return s.binding;
  }
  function audience(ctx) {
    if (!binding(ctx)) return;
    if (ctx.operation==='allow') return proactiveDailyLimit && sessions.get(config.shareTarget);
    const r=sessions.get(ctx.senderRef);
    if (r && ctx.scope===r.scope && ctx.externalConversationRef===r.externalConversationRef) return r.audienceRef;
  }
  function authorize(ctx) {
    if (!binding(ctx) || ctx.channel!=='qq' || ctx.worldId!=='qqbot') return false;
    if (['session','connect'].includes(ctx.operation)) return true;
    if (['share','allow'].includes(ctx.operation)) {
      const r=audience({...ctx,operation:'allow'});
      return !!r && Object.keys(r).every(k=>ctx[k]===r[k]) && (ctx.operation==='allow' ||
        ctx.purpose==='qq' && ctx.sender==='town-channels' && id(ctx.contentRef) && id(ctx.deliveryKey));
    }
    if (!id(ctx.audienceRef) || audience(ctx)!==ctx.audienceRef || !segment(ctx.sourceMessageId)) return false;
    if (ctx.operation==='receive') return active.event?.id===ctx.sourceMessageId &&
      active.event.author.user_openid===ctx.senderRef;
    if (ctx.operation==='reply') {
      const age=now()-ctx.sourceAt;
      return ctx.sender==='town-channels' && id(ctx.deliveryKey) && Number.isSafeInteger(age) && age>=0 && age<replyWindowMs;
    }
    return ['runtime','owner'].includes(ctx.operation);
  }
  async function connect(s) {
    const signal=s.abort.signal;
    s.failure='ACCOUNT_BUSY';
    await accountLock(accountRef,signal);
    s.failure='QQ_AUTH';
    required(current(s));
    const base=sandbox ? plugin.QQBOT_SANDBOX_API_BASE : plugin.QQBOT_PROD_API_BASE;
    const transport=(url,init)=>{
      required(current(s) && !signal.aborted);
      return fetchImpl(url,{...init,redirect:'error',signal:AbortSignal.any([signal,init.signal])});
    };
    const manager=plugin.createQQBotTokenManager({appId:config.appId,appSecret:config.appSecret,now,
      fetchImpl:(url,init)=>{
        required(url===plugin.QQBOT_TOKEN_ENDPOINT && init.method==='POST');
        return transport(url,init);
      }});
    // Keep the credential-bearing manager private, even to JSON.stringify.
    const auth=Object.freeze({
      async getAccessToken() {
        required(current(s));
        const token=await manager.getAccessToken();
        s.failure='QQ_GATEWAY';
        required(current(s));
        return token;
      },
      invalidate:token=>manager.invalidate(token),
    });
    s.binding=Object.freeze({...s.host,exclusiveSender:true,auth,sandbox,proactiveDailyLimit,
      fetchImpl:(url,init)=>{
        required(ready(s) && init.method==='POST' && url.startsWith(base+'/v2/users/'));
        return transport(url,init);
      }});
    let discovered=false;
    const rest=plugin.createQQBotRestClient({sandbox,
      auth:{...auth,getAccessToken:()=>{required(!discovered);return auth.getAccessToken();}},
      fetchImpl:(url,init)=>{
        required(!discovered && url===base+'/gateway' && init.method==='GET');
        discovered=true;
        return transport(url,init);
      },
    });
    s.client=new plugin.QQBotGatewayClient({auth,rest,now,
      webSocketFactory:url=>{
        const address=new URL(url);
        required(current(s) && address.protocol==='wss:' && !address.username && !address.password && !address.port &&
          ['api.sgroup.qq.com','sandbox.api.sgroup.qq.com'].includes(address.hostname));
        return webSocketFactory(url);
      },
      onEvent:envelope=>{
        const m=envelope.data;
        if (!ready(s) || envelope.eventType!=='C2C_MESSAGE_CREATE' || m?.group_openid!=null ||
            m?.author?.member_openid!=null || !sessions.has(m?.author?.user_openid)) return;
        s.event=m;
        try { gateway(s.host,envelope); }
        catch (err) {
          // Ignore policy-rejected input. A failed durable handoff must not
          // advance the official client's acknowledgement cursor.
          if (err.message!=='FORBIDDEN') throw Error('NOT_AVAILABLE');
        } finally {s.event=undefined;}
      },
      onStateChange:state=>{
        if (state==='ready' && current(s)) {
          clearTimeout(s.timer);
          s.finish(connected);
        } else if (state==='closed' || state==='reconnecting') {
          // The SDK arms its reconnect timer *after* this callback returns.
          queueMicrotask(()=>stop(s,s.failure));
        }
      },
      onError:()=>queueMicrotask(()=>stop(s,s.failure)),
    });
    await s.client.connect();
  }
  async function control(ctx) {
    if (!valid(ctx) || ctx.channel!=='qq' || ctx.worldId!=='qqbot') return expired;
    const s=active;
    if (['disconnect','cancel'].includes(ctx.action)) {
      if (s?.host.bindingVersion===ctx.bindingVersion) stop(s);
      return {status:'DISCONNECTED'};
    }
    if (ctx.action==='check') return binding(ctx) ? connected : expired;
    if (closed || !gateway || ctx.action!=='connect' || ctx.signal?.aborted ||
        (s && s.host.bindingVersion>=ctx.bindingVersion)) return expired;
    // A stale login can have reached READY after the domain already retired
    // that version. Only a new explicit connect may replace it.
    stop(s);
    const {resolve:finish,promise}=Promise.withResolvers();
    const next={abort:new AbortController(),finish,host:Object.freeze({personaId,ownerId,accountRef,
      worldInstanceId,bindingVersion:ctx.bindingVersion})};
    active=next;
    if (!current(next)) return expired;
    next.timer=setTimeout(()=>stop(next,'TIMEOUT'),24000);
    next.watch=setInterval(()=>current(next),1000).unref();
    ctx.signal?.addEventListener('abort',()=>stop(next),{once:true});
    void connect(next).catch(()=>stop(next,next.failure));
    return promise;
  }
  function attach(api) {
    required(!closed && !gateway && typeof api?.gateway==='function');
    gateway=api.gateway;
  }
  return Object.freeze({access:Object.freeze({control,binding,audience,authorize,availableFor:who=>{
    if (closed || who!==personaId) return false;
    try {check();return true;} catch {close();return false;}
  }}),attach,close});
}
