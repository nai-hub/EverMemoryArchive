// A visit owns one isolated session. Simulation time, money, permission to
// act and the outcome of a gesture always come from the host.
export function visit(signal,{update,warning,fault}){
  let session,timer,heartbeat,beat,busy=false,pending,trip,live=false,closing=false,stopping=false;
  const local=new AbortController();
  function headers(post,id){
    return {'x-ema-harbor':'v1',...post&&{'content-type':'application/json'},...id&&{'x-ema-session':id}};
  }
  async function request(op,data,ms=6000){
    const post=data!==undefined;
    const res=await fetch('../api/harbor/'+op,{method:post?'POST':'GET',headers:headers(post,op==='start'?null:session),
      body:post?JSON.stringify(data):undefined,cache:'no-store',keepalive:op==='close'||op==='ai/stop',
      signal:AbortSignal.any([local.signal,AbortSignal.timeout(ms)])});
    const result=await res.json();
    if(!res.ok)throw Object.assign(Error(result.error),{status:res.status});
    return result;
  }
  function drop(id){
    if(id)fetch('../api/harbor/close',{method:'POST',headers:headers(true,id),cache:'no-store',keepalive:true,body:'{}'}).catch(()=>{});
  }
  function clearBeat(){clearTimeout(beat);heartbeat=null;}
  function pulse(key){
    if(key!==heartbeat||!key||closing||signal.aborted||document.hidden||stopping)return;
    beat=setTimeout(async()=>{
      if(key!==heartbeat||document.hidden)return;
      try{const r=await request('ai/pulse',{heartbeat:key},3300);if(!r.ok)throw Error('HEARTBEAT');pulse(key);}
      catch{if(key===heartbeat)void stop();}
    },2300);
  }
  function block(error){
    clearTimeout(timer);clearBeat();
    if(signal.aborted||closing)return;
    const expired=error.status===410||error.status===403;
    const charges=live;
    if(expired){drop(session);session=null;live=stopping=false;pending=trip=permit=null;}
    const msg=expired?'本次在场许可已结束。':error.status===409?'档案正在使用，或现场有变化。':
      pending?'回执未确认。可以查询原单，操作不会重发。':'未能核实当前状态，请检查本机服务。';
    fault(msg+(charges?' 已停止续期，断线 8 秒后不再发起新请求。已经发出的请求仍可能计费。':''),!!session,!!pending);
  }
  function accept(result,op){
    if(closing||signal.aborted)return;
    const {view,life,receipt}=result;
    if(!view?.present||!view?.isle)throw Object.assign(Error('EXPIRED'),{status:410});
    if(!life.active){clearBeat();live=false;}
    else if(op==='ai/start'&&!document.hidden&&!stopping){clearBeat();live=true;heartbeat=life.heartbeat;pulse(heartbeat);}
    else if(!heartbeat||document.hidden)stopping=true;
    // Only the shell gets display data. Drop billing and session tokens before rendering.
    const {ticket,heartbeat:privateBeat,...display}=life;
    permit=ticket;
    update(view,result.mode,display,receipt,op);
    if(receipt?.status==='blocked')warning(receipt.message);
    clearTimeout(timer);
    const ms=view.walk.motion?.remainingMs;
    timer=setTimeout(()=>void sync(),ms==null?1350:Math.min(1100,ms+30));
  }
  let permit;
  async function guarded(job){
    if(busy||signal.aborted||closing)return false;
    busy=true;clearTimeout(timer);
    try{return await job();}
    catch(error){block(error);return false;}
    finally{busy=false;if(stopping&&session&&!closing&&!signal.aborted)queueMicrotask(stop);}
  }
  async function read(){
    const id=pending??trip;
    const r=id?await request('receipt',{requestId:id}):await request('state');
    if(id&&!r.receipt)throw Error('UNKNOWN');
    const recovery=!!pending;
    if(id){trip=r.receipt.status==='moving'?id:null;pending=null;}
    accept(r,recovery?'recovered':'state');
    if(recovery)warning(r.receipt.message);
    return true;
  }
  let refresh;
  function sync(){
    if(refresh)return refresh;
    if(busy||closing)return Promise.resolve(false);
    refresh=guarded(read).finally(()=>{refresh=null;});
    return refresh;
  }
  // A refresh can finish between a click and the next frame. Wait for that
  // read, then submit the single original intent. Never replay a write.
  async function act(ref,more={}){
    if(refresh&&!await refresh)return false;
    return guarded(()=>submit(ref,more));
  }
  async function submit(ref,more){
    if(!ref||!session||pending)return false;
    const requestId=pending=crypto.randomUUID();
    let result;
    try{result=await request('act',{requestId,ref,...more});}
    catch(error){
      if([400,403,409,410].includes(error.status)){
        pending=null;
        if(error.status===409||error.status===400){warning('现场有变化，请再选一次。');await read();return false;}
        throw error;
      }
      result=await request('receipt',{requestId});
    }
    if(!result.receipt)throw Error('UNKNOWN');
    pending=null;
    if(result.receipt.status==='moving')trip=requestId;
    else if(!result.view.walk?.motion)trip=null;
    accept(result,'act');return result.receipt.status!=='blocked';
  }
  async function start(code){
    return guarded(async()=>{
      const r=await request('start',code?{isle:true,code}:{isle:true});
      if(signal.aborted||closing){drop(r.session);return false;}
      session=r.session;
      if(r.view.present){accept(r,'start');return true;}
      return submit(r.view.join,{});
    });
  }
  function activate(){
    return guarded(async()=>{
      if(!permit||!session||document.hidden||pending){await read();return false;}
      live=true;
      const ticket=permit;permit=null;
      const r=await request('ai/start',{confirmed:true,ticket});
      accept(r,'ai/start');return r.life.active;
    });
  }
  async function stop(){
    clearBeat();stopping=!!session;
    if(busy||!session||closing||signal.aborted)return false;
    stopping=false;
    return guarded(async()=>{
      const r=await request('ai/stop',{});
      if(r.life.active)throw Error('STILL_ACTIVE');
      live=false;
      if(pending)return read();
      accept(r,'ai/stop');warning('AI 生活已停止。');return true;
    });
  }
  async function close(){
    if(closing)return false;
    closing=true;clearTimeout(timer);clearBeat();
    if(session)try{
      if(!(await request('close',{})).closed)throw Error('UNKNOWN');
    }catch(error){if(error.status!==410){closing=false;block(error);return false;}}
    session=null;live=false;trip=pending=null;local.abort();return true;
  }
  signal.addEventListener('abort',()=>{closing=true;clearTimeout(timer);clearBeat();local.abort();drop(session);session=null;},{once:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&live)void stop();},{signal});
  return {start,sync,act,activate,stop,close,
    get busy(){return (busy&&!refresh)||!!pending||closing;},get uncertain(){return !!pending;}};
}
