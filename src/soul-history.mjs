// I11 only. The registry resolves identity and residence; only the original
// Web room domain can authorize or read a transcript. No personal-domain copy.
import {randomUUID} from 'node:crypto';
import {digest,id} from './runtime.mjs';
import {exact,requireThat as check} from './town-identity.mjs';
import {ownerLetters} from './town-room.mjs';

const pageSize=50;
const token=value=>value===null || typeof value==='string' && value.length<=128;
const stale='STALE_VERSION';

// Message time is host seconds, never the local world tick. A legacy import
// may lack host boundaries, or two visits may coincide within a second.
function locate(stays,at) {
  const matches=stays.filter(s=>(s.start===null || at>=s.start) && (s.end===null || at<=s.end));
  return matches.length===1?matches[0].generation:0;
}

function project(stays,ref,source,prior,read) {
  const position={ref,before:prior?.before,uncertain:prior?.uncertain??false};
  if (source!==null && source!==ref) return {position,messages:[]};
  const ranges=new Map();
  let trusted=true,previous=Infinity;
  const messages=read(position.before,pageSize+1,(at,ordered)=>{
    const rank=locate(stays,at);
    if (!rank || rank>previous || !ordered) trusted=false;
    previous=rank;
    const range=ranges.get(rank)??{rank,newest:at};
    range.oldest=at;ranges.set(rank,range);
  });
  // A source must be consumed in decreasing seq order on every page. If
  // assignment is ambiguous, group that source separately, not by a guessed
  // visit. For a single stay its residence rank is known regardless of time.
  if (!trusted && stays.length>1) position.uncertain=true;
  position.before??=messages[0]?.seq??0;
  return {position,messages,trusted,ranges};
}

export function soulHistory({store,handles,lookup,scope,inspect}) {
  const {db}=store,secret=randomUUID(),tokens=new Map();
  const current=db.prepare(`SELECT r.soulId,r.generation FROM soul_residency r
    JOIN soul_world_bindings b USING(soulId,worldInstanceId)
    WHERE r.worldInstanceId=? AND b.personaId=? AND r.state='RESIDENT' AND r.transferId IS NULL
      AND NOT EXISTS(SELECT 1 FROM soul_transfers t WHERE t.soulId=r.soulId AND t.stage!='DONE')`);
  const path=db.prepare(`SELECT b.worldInstanceId,b.personaId,l.generation,t.transferId,
      l.enteredAt/1000 start,n.enteredAt/1000 end
    FROM life_segments l JOIN soul_world_bindings b USING(soulId,worldInstanceId,personaId)
    LEFT JOIN life_segments n ON n.soulId=l.soulId AND n.generation=l.generation+1
    LEFT JOIN soul_transfers t ON t.soulId=l.soulId AND t.generation=n.generation AND t.stage='DONE'
      AND t.fromWorld=l.worldInstanceId AND t.sourceId=l.personaId AND t.seq=l.cutoff
    WHERE l.soulId=? ORDER BY l.generation`);

  // State polls recheck grants only for opened reviews. Never fetch message
  // bodies on that path, or retain those bodies in the watch list.
  const watches=new Map();
  function history(h,b,probe=false) {
    check(exact(b,['id','source','cursor']) && id(b.id) && token(b.source) && token(b.cursor));
    check(handles.get(h.id)===h && !h.busy,stale);
    const who=current.get(h.id,b.id);
    check(who,b.cursor===null?'FORBIDDEN':stale);
    const binding=digest([secret,'owner',scope(h.id),h.row.runGeneration,b.id,who]);
    const snap=tokens.get(b.cursor);
    check(b.cursor===null || snap?.binding===binding && snap.source===b.source && snap.expires>performance.now(),stale);
    const origins=Map.groupBy(path.all(who.soulId),s=>s.worldInstanceId);
    check(origins.get(h.id)?.at(-1).generation===who.generation,'FORBIDDEN');

    // One read per world, not per visit. town_sessions.id and town_messages.seq
    // are primary keys there. Identical sequences elsewhere are distinct.
    const sources=[],candidates=[],positions=new Map(),ranges=[];
    let unavailable=false,chronology=snap?.chronology??'host';
    // Check the current local owner grant before touching any prior world.
    let viewer;
    for (const world of new Set([h.id,...origins.keys()])) {
      const stays=origins.get(world);
      const last=stays.at(-1),here=world===h.id,row=lookup(world);
      if (!here && (!last.transferId || last.generation>=who.generation)) continue;
      const prior=snap?.positions.get(world);
      let view;
      try {
        check(row?.lifecycle==='READY' && !handles.get(world)?.busy,'NEEDS_ATTENTION');
        view=inspect(row,local=>ownerLetters(local,{...last,soulId:who.soulId},(authority,read)=>{
          if (here) viewer=digest([binding,authority]);
          const ref=digest([viewer,world,row.databaseId,stays,authority]);
          if (snap && prior?.ref!==ref) return {stale:true};
          if (probe) return {position:{ref},messages:[]};
          return project(stays,ref,b.source,prior,read);
        }));
      } catch {
        if (here) throw Error(snap?stale:'NEEDS_ATTENTION');
        unavailable=true;continue;
      }
      check(!view?.stale,stale);
      if (!view) {
        check(!here,snap?stale:'FORBIDDEN');
        check(!prior,stale);
        continue;
      }
      const {position,messages}=view,{ref}=position;
      positions.set(world,position);sources.push({ref,name:row.name});
      if (!messages.length) continue;
      if (!view.trusted) chronology='residence';
      ranges.push(...view.ranges.values());
      for (const message of messages) {
        const rank=position.uncertain?0:stays.length===1?last.generation:locate(stays,message.at);
        const segment=digest([ref,rank]);
        candidates.push({position,rank,message:{...message,source:ref,sourceName:row.name,segment}});
      }
    }
    check(!snap || snap.positions.size===positions.size && snap.unavailable===unavailable,stale);
    check(b.source===null || sources.some(s=>s.ref===b.source),stale);
    const stamp=digest([sources,unavailable]);
    if (probe) return stamp;
    const key=digest([secret,h.id,b.id]);
    const old=watches.get(key);
    watches.set(key,{stamp,version:old && old.stamp!==stamp?randomUUID():old?.version??key});
    ranges.sort((a,b)=>a.rank-b.rank);
    if (ranges.some((r,i)=>i && r.oldest<ranges[i-1].newest)) chronology='residence';
    candidates.sort((a,b)=>(chronology==='host' && b.message.at-a.message.at) || b.rank-a.rank ||
      b.message.source.localeCompare(a.message.source) || b.message.seq-a.message.seq);
    const messages=candidates.slice(0,pageSize).map(({position,message})=>{
      position.before=message.seq-1;
      // Even a gap between two legitimate rows can disclose hidden volume.
      // Only the server cursor sees the local, monotonically increasing key.
      return {...message,seq:digest([message.source,message.seq])};
    }).reverse();
    let cursor=null;
    if (candidates.length>pageSize) {
      // Keep only the per-origin fences, never text or a live SQLite handle.
      if (tokens.size>=2048) tokens.delete(tokens.keys().next().value);
      cursor=randomUUID();
      tokens.set(cursor,{binding,source:b.source,positions,unavailable,chronology,expires:snap?.expires??performance.now()+300_000});
    }
    return {sources,messages,cursor,unavailable,chronology};
  }
  history.version=(h,id)=>{
    const key=digest([secret,h.id,id]),old=watches.get(key);
    if (!old) return key;
    let stamp=null;
    try {stamp=history(h,{id,source:null,cursor:null},true);} catch { /* fail closed */ }
    if (stamp!==old.stamp) {old.version=randomUUID();old.stamp=stamp;}
    return old.version;
  };
  return history;
}
