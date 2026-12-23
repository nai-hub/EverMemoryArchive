import {lstatSync,mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {Worker,parentPort,workerData} from 'node:worker_threads';
import {digest,id} from './runtime.mjs';
import {BilibiliLoginManager,BilibiliWorld} from '../vendor/companion/bilibili.mjs';

const account=st=>st.authenticated===true && typeof st.uid==='string' && /^[1-9]\d{0,19}$/.test(st.uid)?digest(['bilibili',st.uid]):null;
const options=dir=>({rooms:[],videoTargets:[],dmTargets:[],passive:true,dbPath:':memory:',
  userDataDir:join(dir,'profile'),storageStatePath:join(dir,'bilibili-storage-state.json'),
  cookiePath:join(dir,'bilibili-cookies.json'),cookies:{},env:{}});
const failure=message=>/BROWSER|Chrome|Chromium|浏览器|Playwright/i.test(message)?'BROWSER':'QR_FAILED';
const png=url=>typeof url==='string' && url.length<300000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(url);

// The bundled browser launcher otherwise prefers a shared browser that ignores
// userDataDir. Keep its environment and diagnostic output isolated per operation.
// Only the official login manager and read-only home feed run here. No web
// requests, Chrome processes or workers are started by loading the module.
if (parentPort && workerData?.kind==='ema-bilibili-browser') {
  process.env.EMA_DISABLE_PENGUIN_BROWSER='1';
  const {dir,login}=workerData;
  const send=data=>parentPort.postMessage(data);
  try {
    if (login) {
      let result;
      const opts=options(dir);
      const session=await new BilibiliLoginManager({headless:true,userDataDir:opts.userDataDir,
        storageStatePath:opts.storageStatePath,cookieSavePath:opts.cookiePath,outputQrPath:join(dir,'.bilibili-login-qrcode.png'),
        onStatusChange:({status})=>send({status})}).createLoginSession();
      try {
        parentPort.once('message',()=>void session.close().catch(()=>{}));
        const {qrDataUrl,expiresAt}=session.info;
        send({info:{qrDataUrl:png(qrDataUrl)?qrDataUrl:null,expiresAt}});
        const r=await session.waitForScan(180000);
        const uid=r?.uid!==undefined && r?.uid!==null && String(r.uid).trim()?String(r.uid).trim():undefined;
        result={success:r?.success===true,uid,message:/expired|timed out/i.test(r?.message)?'expired':'QR_FAILED'};
      } finally {await session.close();}
      send({result});
    } else {
      let result;
      const world=new BilibiliWorld(options(dir));
      try {
        const r=await world.browseFeedViaBrowser({maxItems:1,timeoutMs:15000});
        result={success:r.success,authenticated:r.authenticated,source:r.source,
          items:r.items.slice(0,1).map(({title,author,bvid})=>({title,author,bvid}))};
      } finally {await world.dispose();}
      send({result});
    }
  } catch (e) {send({error:failure(e?.message)});}
  finally {parentPort.close();}
}

function browser(dir,login,onStatusChange) {
  const worker=new Worker(new URL(import.meta.url),{workerData:{kind:'ema-bilibili-browser',dir,login},
    stdout:true,stderr:true,execArgv:[]});
  worker.stdout.resume();worker.stderr.resume();
  const ready=Promise.withResolvers(),done=Promise.withResolvers(),ended=Promise.withResolvers();
  const fail=reason=>{ready.resolve({error:reason});done.resolve({success:false,message:reason});};
  worker.on('error',()=>fail('BROWSER'));
  const timeout=setTimeout(()=>void worker.terminate(),login?215000:28000);
  worker.on('exit',()=>{clearTimeout(timeout);fail('QR_FAILED');ended.resolve();});
  worker.on('message',m=>{
    if (m.status) onStatusChange?.({status:m.status});
    if (m.info) ready.resolve(m);
    if (m.error) fail(m.error);
    if (m.result) done.resolve(m.result);
    if (m.error || m.result) void worker.terminate();
  });
  let closing;
  function close() {
    if (!closing) {
      worker.postMessage('cancel');
      const timer=setTimeout(()=>void worker.terminate(),3000);
      closing=ended.promise.finally(()=>clearTimeout(timer));
    }
    return closing;
  }
  return {close,done:done.promise,async session(){
    const {info,error}=await ready.promise;
    if (error) throw Error(error);
    return {info,waitForScan:()=>done.promise,close};
  }};
}

// I11 owns login. I05 must separately authorize every read, even after restart.
export function companionBilibili({folder,worldInstanceId,now=Date.now,connections,loginSessionFactory,feedBrowser}) {
  const sessions=new Map();
  let closed=false;
  const key=c=>digest([c.worldInstanceId,c.personaId,c.bindingVersion]);
  const saved=k=>join(folder,`bili-saved-${k}`);
  const policy=who=>connections?connections.view(who,'bilibili'):
    {configured:typeof loginSessionFactory==='function',remember:false,browse:typeof feedBrowser==='function'};
  const configuredFor=who=>!closed && policy(who).configured===true;
  const privateDir=dir=>{
    const st=lstatSync(dir);
    if (!st.isDirectory() || st.uid!==process.getuid() || st.mode&0o077 || realpathSync(dir)!==dir) throw Error('UNSAFE_PROFILE');
    return st;
  };
  const valid=c=>!closed && c.channel==='bilibili' && c.worldId==='bilibili' && c.worldInstanceId===worldInstanceId && id(c.personaId)
    && Number.isSafeInteger(c.bindingVersion) && c.bindingVersion>0;
  function checkDir(s) {
    const {dev,ino}=privateDir(s.dir);
    if (s.dev!==dev || s.ino!==ino) throw Error('UNSAFE_PROFILE');
    for (const name of ['profile','bilibili-cookies.json','bilibili-storage-state.json','.bilibili-login-qrcode.png']) {
      const st=lstatSync(join(s.dir,name),{throwIfNoEntry:false});
      if (st && (st.uid!==process.getuid() || (name==='profile'?!st.isDirectory():!st.isFile() || st.nlink!==1))) throw Error('UNSAFE_PROFILE');
    }
  }
  function open(c,restore=false) {
    const k=key(c),remember=policy(c.personaId).remember===true;
    privateDir(folder);
    if (restore && (!remember || !c.accountRef || !lstatSync(saved(k),{throwIfNoEntry:false}))) return;
    const dir=remember?saved(k):mkdtempSync(join(folder,`bili-${k.slice(0,16)}-`));
    if (remember && !restore) mkdirSync(dir,{mode:0o700});
    const {dev,ino}=privateDir(dir);
    const s={key:k,personaId:c.personaId,dir,dev,ino,remember};
    checkDir(s);
    s.world=new BilibiliWorld({...options(dir),loginSessionFactory:loginSessionFactory??(opts=>{
      s.worker=browser(dir,true,opts.onStatusChange);
      return s.worker.session();
    }),feedBrowser:feedBrowser??(()=>{
      s.worker=browser(dir,false);
      return s.worker.done;
    })});
    if (restore) {
      s.account=account(s.world.getAuthStatus());
      if (s.account!==c.accountRef) {s.world.dispose();return;}
    }
    sessions.set(k,s);
    return s;
  }
  async function release(s,keep=false) {
    if (!s) return;
    if (s.closing) return s.closing;
    s.closing=(async()=>{
      await s.worker?.close();
      checkDir(s);
      await s.world.cancelQrLoginForWorkbench();
      await s.work?.catch(()=>{});
      s.world.dispose();
      checkDir(s);
      if (!keep) rmSync(s.dir,{recursive:true,force:false});
      sessions.delete(s.key);
    })();
    try {await s.closing;} catch {s.closing=undefined;s.account=null;throw Error('NOT_AVAILABLE');}
  }
  function authorize(c) {
    if (!valid(c) || !['connect','session','browse'].includes(c.operation) || c.ownerId!=='owner' || !configuredFor(c.personaId)) return false;
    const s=sessions.get(key(c))??open(c,true);
    if (!s?.account || s.account!==c.accountRef || s.closing || s.remember!==policy(c.personaId).remember) return false;
    checkDir(s);
    return c.operation!=='browse' || policy(c.personaId).browse===true;
  }
  function qr(c) {
    const s=valid(c) && sessions.get(key(c));
    if (!s || s.account || s.closing || !configuredFor(c.personaId)) return;
    const {active,qrDataUrl,expiresAt}=s.world.getAuthStatus().qr;
    if (active && expiresAt>now() && png(qrDataUrl)) return qrDataUrl;
  }
  function reason(c) {
    const s=valid(c) && sessions.get(key(c));
    if (!s || s.closing) return;
    if (s.issue || s.account) return s.issue;
    const st=s.world.getAuthStatus(),q=st.qr;
    if (account(st)) return 'QR_CONFIRM';
    if (q.state==='error') return failure(q.message);
    if (q.state==='expired' || (q.expiresAt && q.expiresAt<=now())) return 'QR_EXPIRED';
    if (q.state==='success') return 'QR_CONFIRM';
    if (q.state==='scanned_waiting_confirm') return 'QR_SCANNED';
    if (q.active && q.state!=='starting' && !png(q.qrDataUrl)) return 'QR_MISSING';
  }
  async function control(c) {
    if (!valid(c) || c.signal.aborted) throw Error('FORBIDDEN');
    const k=key(c);
    let s=sessions.get(k);
    try {
      if (c.action==='cancel'||c.action==='disconnect') {
        if (s) await release(s);
        else if (lstatSync(saved(k),{throwIfNoEntry:false})) {
          privateDir(folder);privateDir(saved(k));rmSync(saved(k),{recursive:true,force:false});
        }
        return {status:'DISCONNECTED'};
      }
      if (!configuredFor(c.personaId) || !['connect','check'].includes(c.action)) return {status:'EXPIRED'};
      if (c.action==='connect' && !s) {
        s=open(c);
        c.signal.addEventListener('abort',()=>{void release(s).catch(()=>{});},{once:true});
        s.work=s.world.startQrLoginForWorkbench();
        await s.work;
      } else if (!s) s=open(c,true);
      if (!s || s.closing || c.signal.aborted || !valid(c) || !configuredFor(c.personaId)) return {status:'EXPIRED',reason:'LOGIN_EXPIRED'};
      checkDir(s);
      const st=s.world.getAuthStatus(),ref=account(st);
      if (ref && (!s.account || ref===s.account) && (!c.accountRef || ref===c.accountRef)) {
        s.account=ref;
        rmSync(join(s.dir,'.bilibili-login-qrcode.png'),{force:true});
        return {status:'CONNECTED',ownerId:'owner',accountRef:ref};
      }
      if (!s.account && (qr(c) || (st.qr.state==='success' && !st.authenticated && !s.issue && (!st.qr.expiresAt || st.qr.expiresAt>now())))) return {status:'PENDING'};
      const why=reason(c);
      await release(s);
      return {status:'EXPIRED',reason:why && why!=='QR_CONFIRM'?why:'LOGIN_EXPIRED'};
    } catch {
      if (['cancel','disconnect'].includes(c.action)) return {status:'NEEDS_ATTENTION',reason:'CLEANUP'};
      await release(s).catch(()=>{});
      return {status:'EXPIRED',reason:'PROFILE'};
    }
  }
  async function browse(c) {
    if (c.operation!=='browse' || !authorize(c) || c.signal.aborted) throw Error('FORBIDDEN');
    const s=sessions.get(key(c));
    if (s.reading) throw Error('CONFLICT');
    s.reading=true;
    try {
      s.work=s.world.browseFeedViaBrowser({maxItems:1,timeoutMs:15000});
      const r=await s.work;
      if (c.signal.aborted || !authorize(c) || !r.authenticated || account(s.world.getAuthStatus())!==s.account) {
        s.account=null;throw Error('FORBIDDEN');
      }
      const item=r.items?.[0];
      if (!r.success || r.source!=='home' || !/^BV[A-Za-z0-9]{10}$/.test(item?.bvid) ||
          !item.author?.trim() || !item.title?.trim()) throw Error('NOT_AVAILABLE');
      s.issue=undefined;
      return {targetRef:c.targetRef,sourceRef:item.bvid,authorRef:digest(['author',item.author]),fetchedAt:now(),
        cached:false,boundary:'home.metadata',text:JSON.stringify({title:item.title.slice(0,256),author:item.author.slice(0,64)})};
    } catch {
      s.issue=s.account?'BROWSE':'LOGIN_EXPIRED';
      throw Error('NOT_AVAILABLE');
    } finally {s.reading=false;}
  }
  function close() {
    closed=true;
    return Promise.all([...sessions.values()].map(s=>release(s,!!s.account && s.remember && policy(s.personaId).remember===true)));
  }
  return Object.freeze({worldId:'bilibili',configuredFor,authorize,control,qr,reason,browse,close,
    discard:c=>release(sessions.get(key(c)))});
}
