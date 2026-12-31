// R20-01..04. Isolated host adapter. Only the separate, bounded resident host can issue its credentials.
import {randomUUID, createHash} from 'node:crypto';
import {isolateResidentActor} from './residents.mjs';
import {coastTravel,validWalk,landing as coastLanding,course,inReach} from './coast-path.mjs';
import {harborMap,harborLanding,harborFriend,harborMeeting} from './harbor-path.mjs';
import {setupCoast,coastView,coastEffect} from './player-coast.mjs';
import {digest} from './runtime.mjs';
import {beforeCommit} from './store.mjs';
import {playerEffect, playerPlace} from './player-world.mjs';
import {setupHearing, playerListeners, playerSpeak} from './player-social.mjs';

const deny = () => { throw Error('FORBIDDEN'); };
const check = ok => { if (!ok) throw Error('BLOCKED'); };
const nonempty = s => typeof s === 'string' && s.trim().length && s.length <= 160;
const uuid = value => typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(value);
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const messages = {join:'已入住，欢迎回家。', leave:'已离场，位置和物品已保留。', take:'已放入背包。',
  drop:'已放在脚边。', store:'已存入家里的箱子。', retrieve:'已从箱中取回。', say:'已当面说出。演练未接模型，不会自动回复。',
  move:'已出发。', arrive:'已抵达。', blocked:'现场或权限已变化，请重新选择。'};
const receipt = kind => ({status:kind==='blocked'?'blocked':kind==='move'?'moving':'committed',message:messages[kind]});

// A fresh adapter is a fresh host generation. Neither a saved binding nor a URL grants presence.
export function isolatedPlayer(store,{authorize,homeId,boxId,publishResident,coast=false,exchange,allowLife,harbor=false,isle}) {
  const {db,projectId,worldInstanceId,tx}=store;
  if (projectId!=='ema-resident-lab' || !nonempty(homeId) || !nonempty(boxId) || typeof authorize!=='function') deny();
  if(harbor && (!coast || homeId!=='home' || worldInstanceId!=='coast-fixture'))deny();
  if(isle && !harbor)deny();
  const landing=isle?.landing??(harbor?harborLanding:coastLanding);
  const maps=isle?.layout??(harbor?harborMap:undefined);
  const atAnchor=row=>inReach(travel.position(row),landing(row.place),maps?.(row.place));
  const boot=randomUUID(), refs=new Map();
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const tick=()=>one('SELECT tick FROM world_clock WHERE singleton=1').tick;
  const travel=tx(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS player_binding(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), subject TEXT NOT NULL, actorId TEXT UNIQUE REFERENCES world_actors,
      homeId TEXT NOT NULL REFERENCES world_places, boxId TEXT NOT NULL REFERENCES world_entities,
      lease TEXT, generation INTEGER NOT NULL, expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS player_receipts(
      subject TEXT NOT NULL, requestId TEXT NOT NULL, fingerprint TEXT NOT NULL, eventId TEXT NOT NULL UNIQUE,
      receiptId TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, tick INTEGER NOT NULL, result TEXT NOT NULL, evidence TEXT NOT NULL,
      PRIMARY KEY(subject,requestId)) STRICT;
      CREATE TABLE IF NOT EXISTS player_heard(
      eventId TEXT PRIMARY KEY REFERENCES social_speeches(eventId), generation INTEGER NOT NULL,
      position INTEGER NOT NULL, permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL,
      name TEXT NOT NULL, untilMs INTEGER NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS player_heard_window ON player_heard(generation,position,untilMs);
      CREATE TABLE IF NOT EXISTS player_travel(
      actorId TEXT PRIMARY KEY REFERENCES world_actors, receiptId TEXT UNIQUE NOT NULL REFERENCES player_receipts(receiptId),
      origin TEXT NOT NULL, revision INTEGER NOT NULL, destination TEXT NOT NULL, due INTEGER NOT NULL) STRICT;`);
    setupHearing(db);
    if(coast){setupCoast(db,harbor);return coastTravel(store,maps,landing);}
  });
  isolateResidentActor(db,hear,coast?localPresence:undefined,isle?.roleSurvey);
  function identity(){
    const a=authorize();
    if (!a || a.purpose!=='resident' || a.projectId!==projectId || a.worldInstanceId!==worldInstanceId ||
        !nonempty(a.subject) || !nonempty(a.session) || !Number.isSafeInteger(a.runGeneration) || a.runGeneration<1 ||
        !Number.isSafeInteger(a.permissionVersion) || a.permissionVersion<1 || !Number.isSafeInteger(a.expires) ||
        a.expires<=store.now() || a.writable!==true || a.mode!=='running') deny();
    return {subject:a.subject,expires:a.expires,lease:hash([boot,a.subject,a.session,a.runGeneration,a.permissionVersion,a.expires])};
  }
  function context(a){
    const row=one(`SELECT b.*,w.place,w.revision FROM player_binding b JOIN world_actors w ON w.id=b.actorId`);
    if(row && (row.subject!==a.subject || row.homeId!==homeId || row.boxId!==boxId)) deny();
    return row;
  }
  const active=(a,row)=>row?.lease===a.lease && row.expires>store.now();
  // An old binding, including one restored on a new boot, cannot renew a conversation.
  function localPresence(personaId){
    if(!db.isTransaction) return;
    try {
      const a=identity(), row=context(a);
      if(active(a,row) && !one('SELECT 1 FROM player_travel WHERE actorId=?',row.actorId) &&
        (!isle || !personaId || isle.audible(travel.position(row),row.place,personaId))) return row;
    } catch(e) {if(e.message!=='FORBIDDEN') throw e;}
  }
  function presentAt({speakerId,placeId,position,generation,lease}){
    const row=localPresence();
    return !!row && row.actorId===speakerId && row.place===placeId && row.revision===position &&
      row.generation===generation && row.lease===lease;
  }
  function guard(a,until=a.expires,extra=()=>true){
    beforeCommit(db,()=>identity().lease===a.lease && store.now()<until && extra());
  }
  // Only an actual, public native say reaches here. No catch-up by scanning
  // the speech history. Leaving, moving or losing authorization closes the view.
  const audible=`FROM social_speeches s JOIN people p ON p.personaId=s.speakerId AND p.enabled=1
    JOIN social_actors d ON d.personaId=p.personaId JOIN social_actor_state st ON st.personaId=p.personaId
    JOIN world_place_meta m ON m.placeId=s.placeId JOIN mat_lights l ON l.place=s.placeId AND l.lit=1
    WHERE (s.targetId IS NULL OR s.targetId=(SELECT actorId FROM player_binding)) AND s.soundproofed=0 AND s.isolatedZone IS NULL AND st.occluded=0
    AND st.soundproofed=0 AND st.isolatedZone IS NULL AND m.isPrivate=0 AND m.isolatedZone IS NULL AND m.acoustic='open'`;
  function hear(eventId){
    const row=localPresence();
    if(!row) return;
    if(isle && !isle.audible(travel.position(row),row.place,
      one('SELECT speakerId FROM social_speeches WHERE eventId=?',eventId)?.speakerId))return;
    run(`INSERT INTO player_heard SELECT s.eventId,?,?,p.permissionVersion,p.runtimeGeneration,d.displayName,?
      ${audible} AND s.eventId=? AND s.placeId=?`,row.generation,row.revision,Math.min(row.expires,store.now()+30000),eventId,row.place);
  }
  function heard(row,now){
    return db.prepare(`SELECT h.name,a.text,h.untilMs FROM player_heard h JOIN
      (SELECT s.eventId,s.receiptId,s.speakerId,s.text,d.displayName,p.permissionVersion,p.runtimeGeneration ${audible} AND s.placeId=?) a
      ON a.eventId=h.eventId AND h.name=a.displayName AND h.permissionVersion=a.permissionVersion AND h.runtimeGeneration=a.runtimeGeneration
      JOIN world_calls w ON w.receipt_id=a.receiptId JOIN native_calls n ON n.receiptId=w.receipt_id AND n.digest=w.payload_digest
      WHERE h.generation=? AND h.position=? AND h.untilMs>? AND n.state='returned'
        AND json_extract(w.origin,'$.turnId')=n.turnId AND json_extract(w.origin,'$.callId')=n.callId
        AND json_extract(w.origin,'$.personaId')=a.speakerId AND json_extract(w.origin,'$.name')='say'
        AND json_extract(w.response,'$.outcome')='committed' AND json_extract(w.response,'$.eventIds[0]')=h.eventId
        AND json_extract(w.response,'$.visible.text')=a.text ORDER BY h.rowid DESC LIMIT 3`)
      .all(row.place,row.generation,row.revision,now).reverse().map(({name,text,untilMs})=>({name,text,validForMs:untilMs-now}));
  }
  function nearby(row,e=row){
    const a=one(`SELECT action FROM mat_activities WHERE personaId=? AND status='active'`,e.id);
    const activity=new Map([['read','阅读'],['sleep','睡眠'],['rest','休息'],['focus','专注']]).get(a?.action);
    if(isle)return {look:e.id,activity,...isle.friend(row.place,e.id)};
    const origin=landing(row.place);
    // Stable offsets even when another resident is hidden or leaves the room.
    const slot=({terrace:'sage',square:'star',beach:'tide'})[row.place]??'sage';
    const index=[slot,...['sage','star','tide'].filter(id=>id!==slot)].indexOf(e.id);
    if(harbor)return {look:index===-1?'guest':e.id,activity,...harborFriend(row.place,Math.max(index,0)),
      approach:harborMeeting(row.place,Math.max(index,0))};
    const [dx,dy]=(row.place==='garden'?[[15,-4],[-24,-11],[0,39]]:
      row.place==='market'?[[61,-3],[-61,5],[15,31]]:[[62,-4],[-62,-3],[12,29]])[Math.max(index,0)];
    return {look:index===-1?'guest':e.id,activity,x:origin.x+dx,y:origin.y+dy};
  }
  function listenersInRange(row){
    if(!isle)return;
    const point=travel.position(row);
    return person=>isle.audible(point,row.place,person.id);
  }
  function reachable(personaId){
    const row=coast && localPresence();
    if(!row || !one('SELECT 1 FROM world_actors WHERE id=? AND place=?',personaId,row.place))return null;
    return inReach(travel.position(row),nearby(row,{id:personaId}),maps?.(row.place))?row:null;
  }
  // One row per committed greeting, restricted to the original target.
  // The kernel publishes each fact in the same transaction as the receipt,
  // so its sequence orders even two greetings within one world second.
  function album(row){
    return db.prepare(`WITH greetings AS (
      SELECT f.seq,s.targetId AS look,d.displayName AS name,
        json_extract(r.evidence,'$.placeName') AS place,1+(r.tick+28800)/86400 AS day
      FROM player_receipts r JOIN social_speeches s USING(eventId,receiptId)
      JOIN facts f USING(eventId,receiptId)
      JOIN social_hearing h ON h.eventId=s.eventId AND h.listenerId=s.targetId
      JOIN player_hearing_pending q ON q.eventId=h.eventId AND q.listenerId=h.listenerId
      JOIN people p ON p.personaId=s.targetId AND p.enabled=1
        AND p.permissionVersion=h.permissionVersion AND p.runtimeGeneration=q.runtimeGeneration
      JOIN social_actors d ON d.personaId=p.personaId AND d.displayName=json_extract(r.evidence,'$.met')
      WHERE r.subject=? AND s.speakerId=? AND r.kind='say' AND s.targetId IN ('sage','star','tide')
        AND json_extract(r.result,'$.status')='committed' AND f.kind='social.spoken'
        AND h.listenerPlace=s.placeId AND r.tick=s.occurredAt AND f.occurredAt=r.tick
        AND json_extract(r.evidence,'$.actorId')=s.speakerId AND json_extract(r.evidence,'$.action.kind')='say'
        AND json_extract(r.evidence,'$.origin')=s.placeId AND json_extract(r.evidence,'$.action.id')=s.targetId
    ), totals AS (
      SELECT min(seq) AS firstSeq,max(seq) AS lastSeq,count(*) AS greetings,count(DISTINCT day) AS days
      FROM greetings GROUP BY look
    )
    SELECT a.look,a.name,a.place,a.day,t.greetings,t.days,b.place AS lastPlace,b.day AS lastDay
    FROM totals t JOIN greetings a ON a.seq=t.firstSeq JOIN greetings b ON b.seq=t.lastSeq
    ORDER BY t.firstSeq`).all(row.subject,row.actorId).map(entry=>({...entry}));
  }
  function state(){
    return tx(()=>{
      const a=identity(), row=context(a), now=store.now(), present=active(a,row);
      guard(a,present?row.expires:a.expires);
      const view={present,exits:[],floor:[],bag:[],box:[],listeners:[]};
      const issue=(kind,item={},boxVersion)=>{
        const ref=randomUUID();
        refs.set(ref,{lease:a.lease,until:Math.min(now+60000,present?row.expires:a.expires),
          generation:row?.generation,origin:row?.place,position:row?.revision,terrain:view.isle?.version,
          action:{kind,id:item.id,revision:item.revision,boxVersion}});
        while(refs.size>256) refs.delete(refs.keys().next().value);
        return ref;
      };
      if(!present) return {...view,join:issue('join')};
      view.validForMs=row.expires-now;
      view.leave=issue('leave');
      const trip=one('SELECT * FROM player_travel WHERE actorId=?',row.actorId);
      const local=playerPlace(db,row);
      if(coast){
        const seconds=(tick()+28800)%86400,hr=Math.floor(seconds/3600);
        view.sky={time:[hr,Math.floor(seconds/60)%60].map(n=>String(n).padStart(2,'0')).join(':'),weather:'晴',night:hr<6 || hr>=19};
        view.walk=travel.position(row);
        if(harbor){
          if(isle){
            view.isle=isle.view(nearby,trip?undefined:row.place);
            if(!trip)view.isle.edit=issue('edit');
          }
          view.area=row.place;
          if(!trip)view.album=album(row);
          // Same-room movement can still *see* the ground and companions at
          // its authorized origin. It cannot speak, trade, or pick something
          // up until the host has committed the landing.
          if(!trip||trip.destination===row.place){
            const lit=one('SELECT lit FROM mat_lights WHERE place=?',row.place)?.lit===1;
            if(lit)view.visibleFloor=local.floor.flatMap(e=>{
              const point=travel.spot(row,e);
              return point?[{name:e.name,...point}]:[];
            });
            if(trip){
              view.sights=playerListeners(db,row.actorId,listenersInRange(row)).map(e=>nearby(row,e));
              const {hanging,rack,garden,vase}=coastView(db,row,tick(),harbor);
              view.life={hanging,rack,garden,vase,actions:[],summary:''};
            }
          }
        }
        if(trip){
          if(one('SELECT 1 FROM coast_course WHERE receiptId=?',trip.receiptId)){
            view.walk.motion=travel.motion(trip.receiptId);
            view.walk.stop=issue('stop',{id:trip.receiptId});
          }else if(!harbor){
            const route=course(view.walk,{...landing(trip.destination),run:false},new Set([row.place,...local.exits.map(e=>e.id)]));
            if(route)view.walk.motion={...route,remainingMs:Math.max(0,(trip.due-tick())*1000),durationMs:2000};
          }
        }else{
          view.walk.ref=issue('walk');
          const life=coastView(db,row,tick(),harbor);
          view.life={...life,actions:life.actions.map(e=>({label:e.label,ref:issue(e.kind,e),
            ...(harbor&&{kind:e.kind.slice('coast.'.length)})}))};
          if(!atAnchor(row) && view.life.actions.length){
            view.life.actions=[];view.life.summary+=' 请走近再操作。';
          }
          const notice=exchange?.notice(row);
          if(notice){
            view.life.summary+=' · '+notice;
            if(harbor)view.life.notice=notice;
          }
          if(exchange)for(const gift of exchange.choices(row.actorId,harbor)){
            view.life.actions.push({label:gift.label,ref:issue('gift',{id:gift.ref}),
              ...(harbor&&{exchange:true,look:gift.look,kind:gift.kind})});
          }
        }
      }
      if(trip) return {...view,transit:{name:(row.place===trip.destination?local.place.name:local.exits.find(e=>e.id===trip.destination)?.name) ?? '途中',remaining:Math.max(0,trip.due-tick())}};
      view.place=local.place;
      view.heard=heard(row,now);
      view.atHome=local.atHome;
      view.exits=local.exits.map(e=>({id:e.id,name:e.name,ref:issue('move',e)}));
      view.floor=local.floor.flatMap(e=>{
        const point=coast?travel.ground(row,e):{};
        return point?[{name:e.name,ref:issue('take',e),...point}]:[];
      });
      const atBox=!coast || atAnchor(row);
      view.box=(atBox?local.box:[]).map(e=>({name:e.name,ref:issue('retrieve',e,local.boxVersion)}));
      view.bag=local.bag.map(e=>({name:e.name,ref:issue('drop',e),
        ...(atBox && local.atHome && local.boxVersion!=null && {storeRef:issue('store',e,local.boxVersion)})}));
      view.listeners=playerListeners(db,row.actorId,listenersInRange(row)).map(e=>({name:e.name,ref:issue('say',e),...(coast && nearby(row,e)),
        ...(harbor&&{near:!!reachable(e.id)})}));
      return view;
    });
  }
  function join(a,row){
    const expiry=Math.min(a.expires,store.now()+(isle?1800000:300000));
    if(row){
      check(!active(a,row));
      playerPlace(db,row); // validate original location rather than teleporting home
      cancel(row);
      run('UPDATE player_binding SET lease=?,generation=generation+1,expires=?',a.lease,expiry);
      return row.actorId;
    }
    check(one(`SELECT 1 FROM world_place_meta m JOIN world_entities e ON e.placeId=m.placeId
      JOIN entity_containers c ON c.entityId=e.id WHERE m.placeId=? AND m.isPrivate=1 AND m.isolatedZone IS NULL AND e.id=? AND e.owner IS NULL
      AND NOT EXISTS(SELECT 1 FROM world_actors WHERE place=m.placeId)
      AND NOT EXISTS(SELECT 1 FROM world_entities WHERE parentId=e.id)
      AND EXISTS(SELECT 1 FROM world_edges e JOIN world_place_meta d ON d.placeId=e.dst
                 WHERE e.src=m.placeId AND d.isPrivate=0 AND d.isolatedZone IS NULL)`,homeId,boxId));
    const id='resident-'+randomUUID();
    if(harbor)check(one(`SELECT 1 FROM world_edges e JOIN world_place_meta m ON m.placeId=e.dst
      WHERE e.src=? AND e.dst='terrace' AND m.isPrivate=0 AND m.isolatedZone IS NULL`,homeId));
    run('INSERT INTO world_actors(id,place) VALUES(?,?)',id,harbor?'terrace':homeId);
    run('UPDATE world_entities SET owner=?,revision=revision+1 WHERE id=?',id,boxId);
    run('INSERT INTO player_binding VALUES(1,?,?,?,?,?,1,?)',a.subject,id,homeId,boxId,a.lease,expiry);
    return id;
  }
  function cancel(row){
    const trip=one('SELECT * FROM player_travel WHERE actorId=?',row.actorId);
    if(trip) finish(row,trip,false);
  }
  function finish(row,trip,ok){
    run('DELETE FROM player_travel WHERE actorId=?',row.actorId);
    run('UPDATE player_receipts SET result=?,evidence=? WHERE receiptId=?',JSON.stringify(receipt(ok?'arrive':'blocked')),
      JSON.stringify({...trip,arrived:ok,settledAt:tick()}),trip.receiptId);
  }
  // Called by the host clock only. Polling, refreshing or rendering never advances an action.
  function settle(){
    return tx(()=>{
      const trip=one('SELECT * FROM player_travel');
      if(!trip) return;
      const precise=coast && one('SELECT 1 FROM coast_course WHERE receiptId=?',trip.receiptId);
      if(precise?travel.motion(trip.receiptId).remainingMs>0:trip.due>tick())return;
      const a=identity(),row=context(a);
      if(!active(a,row) || row.actorId!==trip.actorId || row.place!==trip.origin || row.revision!==trip.revision){
        guard(a);finish(row,trip,false);return;
      }
      guard(a,row.expires);
      try{
        if(precise) travel.land(row,trip);
        else {
          check(!isle); // A missing grid route can never become an instant transfer.
          playerEffect(db,row,{kind:'move',id:trip.destination});
          if(coast)travel.reset(row);
        }
      }
      catch(e){if(e.message!=='BLOCKED') throw e;finish(row,trip,false);return;}
      finish(row,trip,true);
    });
  }
  function lookup(subject,requestId){
    return one('SELECT fingerprint,result FROM player_receipts WHERE subject=? AND requestId=?',subject,requestId);
  }
  function query(requestId){
    if(!uuid(requestId)) deny();
    return tx(()=>{const a=identity();context(a);guard(a);const r=lookup(a.subject,requestId);return r?JSON.parse(r.result):null;});
  }
  function act(input){
    if(!input || !uuid(input.requestId) || !uuid(input.ref) ||
      Object.keys(input).some(k=>!['requestId','ref','text','walk'].includes(k) && !(isle && k==='edit'))) deny();
    const {requestId,ref,text,walk,edit}=input;
    if(edit!==undefined && (!isle?.validEdit(edit) || walk!==undefined || text!==undefined))deny();
    if(walk!==undefined && (!coast || !validWalk(walk)))deny();
    if(text!==undefined && (!nonempty(text) || text.includes('\0'))) deny();
    const fingerprint=edit!==undefined?digest([ref,'edit',edit]):walk===undefined?hash([ref,text??null]):digest([ref,walk,text??null]);
    return tx(()=>{
      const a=identity(),row=context(a), previous=lookup(a.subject,requestId);
      if(previous){
        if(previous.fingerprint!==fingerprint) deny();
        guard(a);return JSON.parse(previous.result);
      }
      const token=refs.get(ref);
      if(!token || token.lease!==a.lease || token.generation!==row?.generation || token.until<=store.now()) deny();
      const {action}=token,{kind,id,revision}=action;
      if((kind==='walk')!==(walk!==undefined) || (kind==='say')!==(text!==undefined) ||
        (kind==='edit')!==(edit!==undefined) || kind!=='join' && !active(a,row)) deny();
      let finalCheck=()=>true;
      guard(a,token.until,()=>finalCheck());
      const receiptId=randomUUID(),eventId=randomUUID(),at=tick();
      let result=receipt(kind), actorId=row?.actorId, route;
      db.exec('SAVEPOINT resident_effect');
      try{
        check(row?.place===token.origin && row?.revision===token.position);
        if(kind==='join') actorId=join(a,row);
        else if(kind==='leave') {
          cancel(row);run('UPDATE player_binding SET lease=NULL,expires=0,generation=generation+1');
        } else if(coast && kind==='stop'){
          const trip=one('SELECT * FROM player_travel WHERE actorId=? AND receiptId=?',actorId,id);
          check(trip && travel.motion(id).remainingMs>0);
          travel.land(row,trip,true);finish(row,trip,true);
          result={status:'committed',message:'已在途中停下。'};
          run('UPDATE player_receipts SET result=? WHERE receiptId=?',JSON.stringify(result),id);
        } else {
          check(!one('SELECT 1 FROM player_travel WHERE actorId=?',actorId));
          if(isle)check(token.terrain===isle.version());
          if(kind==='edit'){
            result=isle.edit(edit,travel.position(row));
          }else if(kind==='move'){
            check(playerPlace(db,row).exits.some(e=>e.id===id));
            if(isle)route=travel.plan(row,{...landing(id),run:false});
          }
          else if(kind==='walk'){
            route=travel.plan(row,walk);result=receipt('move');
          }else if(exchange && kind==='gift'){
            result={status:'committed',message:exchange.execute(row.actorId,id,{tick:at,eventId,receiptId,fence:fn=>{finalCheck=fn;}})};
          }else if(coast && kind.startsWith('coast.')){
            check(atAnchor(row));
            result={status:'committed',message:coastEffect(db,row,action,{tick:at,eventId,receiptId,harbor})};
          }
          else if(kind==='say') check(playerSpeak(db,{actorId,targetId:id,revision,text,eventId,receiptId,tick:at},
            listenersInRange(row))?.heard===true);
          else {
            if(coast && kind==='take')check(travel.ground(row,action));
            if(coast && (kind==='retrieve' || kind==='store'))check(atAnchor(row));
            playerEffect(db,row,action);
            if(coast && kind==='drop')travel.drop(row,action);
          }
        }
      }catch(e){
        if(e.message!=='BLOCKED') throw e;
        db.exec('ROLLBACK TO resident_effect');result=receipt('blocked');
      }
      db.exec('RELEASE resident_effect');
      const evidence={actorId,position:row?.revision,origin:row?.place,action};
      if(edit && result.status==='committed'){
        evidence.terrain={tool:edit.tool,before:edit.version,after:result.version};
      }
      const spoken=kind==='say' && result.status==='committed';
      if(spoken){
        if(harbor){
          evidence.met=one('SELECT displayName FROM social_actors WHERE personaId=?',id)?.displayName;
          result.message='已当面说出。AI 关闭时，对方不会自动回复。';
        }
        if (allowLife?.()===true) result.message='已当面说出。对方可以回应，也可以保持沉默。';
        // Anchor at command commit, before independent I08 acknowledgements can
        // arrive out of order. Later sentences never extend the first window.
        const atMs=store.now();
        const anchor=one(`SELECT json_extract(evidence,'$.windowId') windowId,json_extract(evidence,'$.windowAt') windowAt
          FROM player_receipts WHERE kind='say' AND json_valid(evidence) AND json_extract(evidence,'$.generation')=?
            AND json_extract(evidence,'$.position')=? AND json_extract(evidence,'$.action.id')=?
            AND json_extract(evidence,'$.action.revision')=? AND json_extract(evidence,'$.windowAt')>?
          ORDER BY rowid DESC LIMIT 1`,row.generation,row.revision,id,revision,atMs-5000);
        Object.assign(evidence,{atMs,generation:row.generation,lease:row.lease,
          windowId:anchor?.windowId??eventId,windowAt:anchor?.windowAt??atMs,
          placeName:one('SELECT name FROM world_places WHERE id=?',row.place).name,
          speechHash:digest([actorId,id,row.place,text,eventId,receiptId,at])});
      }
      run('INSERT INTO player_receipts VALUES(?,?,?,?,?,?,?,?,?)',a.subject,requestId,fingerprint,eventId,receiptId,kind,at,
        JSON.stringify(result),JSON.stringify(evidence));
      if(kind==='gift' && result.status==='committed')publishResident(eventId,'gift');
      if(spoken) publishResident(eventId); // same transaction; an incomplete I08 invalidates the whole action
      if(result.status==='moving'){
        // Departure ends the contact interval, even if entry is refused later.
        // Keep the original place for recovery, but never revive its references.
        if(coast)check(run('UPDATE world_actors SET revision=revision+1 WHERE id=? AND revision=?',actorId,row.revision).changes===1);
        run('INSERT INTO player_travel VALUES(?,?,?,?,?,?)',actorId,receiptId,row.place,row.revision+Number(coast),route?.destination??id,at+(route?Math.ceil(route.durationMs/1000):2));
        if(route)travel.start(receiptId,route);
      }
      return result;
    });
  }
  const adapter=Object.freeze({state,act,query,settle,presentAt,reachable});
  if (coast) allowLife?.attach?.(adapter,store,()=>{
    const a=identity();
    return active(a,context(a));
  });
  return adapter;
}
