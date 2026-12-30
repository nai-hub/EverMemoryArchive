import {attentionCount} from './town-maintenance.mjs';
import {passagePort} from './soul-transfer.mjs';
import {isResident,residentSQL} from './residents.mjs';
import * as packProtocol from './world-pack.mjs';
import {createModState} from './mod-state.mjs';
import {installWorldPack} from './world.mjs';
import {customPack,worldPackOf} from './world-pack-context.mjs';
import {packSources} from './world-agent.mjs';
import {cleanupLedger,turnJobs} from './cleanup.mjs';
import {turnControl,currentQueuedTurn} from './turn-control.mjs';
import {randomUUID} from 'node:crypto';
import {openCore} from './core.mjs';
import {openStore} from './store.mjs';
import {penguinPolicy,createPenguinPolicy,callLimitsOf} from './gate.mjs';
import {digest,id,containsToolProtocol} from './runtime.mjs';
import {companionQQ} from './town-qq.mjs';
import {budgetFields} from './town-budget.mjs';
import {channelAdmin} from './town-admin.mjs';
import {isChat} from './town-models.mjs';
import {townWorld} from './town-world.mjs';
import {workshopScene} from './town-scene.mjs';
import {personalWakeHour,wakePoint} from './life-opportunities.mjs';
import {BODY_HIGH} from './body-dimensions.mjs';
import {activeRouteOf} from './planning.mjs';
import {townChannels} from './town-channels.mjs';
import {townRoom} from './town-room.mjs';
import {townGrowth} from './town-growth.mjs';
import {lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion} from './tool-catalog.mjs';
import {DEFAULT_ECOLOGY_SOURCES,applyTownUpgrade,applyM2M3Upgrade,applyChatUpgrade,applyMemoryUpgrade,applyLivingUpgrade,applyEntitiesUpgrade,applyEcologyUpgrade,applyCraftUpgrade,applyCulinaryUpgrade,applyMemoryDedupeUpgrade,applyPerceptionUpgrade} from './town-upgrade.mjs';
import {seedCraftResources,upgradeLegacyCookware,ensureSystemFixtures} from './object-rules.mjs';
import {syncEnvironmentLights} from './material.mjs';
import {isEnvironmentEnabled,ensureEnvironmentTables,enableEnvironment,seedPlaceEnvironment} from './environment-rules.mjs';
import {townPresence,townIdentity,text,exact,requireThat} from './town-identity.mjs';

const {SEASIDE_INSTANCE,SEASIDE_PACK,validateWorldPack,worldSeed}=packProtocol;
const commands={train:['id','corpus'],create:['id','name','address','avatar','profile','training'],
  profile:['id','name','address','avatar'],session:['id'],message:['room','text','mention'],
  budget:budgetFields,connection:['id','channel','remove'],settings:['id','thinking','limit','budget','leisure','sharing'],channel:['personaId','channel','action'],build:[],connect:['fromPlaceId','toPlaceId'],'place-sight':[],book:['entityId','mode','pages'],restock:[],bulletin:[],'remove-entity':['entityId'],'growth-edit':[]};
const allowQQGroups=false;
const seconds=t=>Math.floor(t/1000);
const idleWindowMs=90_000;
const reply=(status,body)=>({status,headers:{'cache-control':'no-store, private'},body});
const statuses={ANCHOR_GONE:409,CLIENT_UPDATE_REQUIRED:409,CHANNEL_PASSWORD:422,FORBIDDEN:403,NOT_FOUND:404,INVALID_ARGUMENT:400,STALE_VERSION:409,CONFLICT:409,CONTAINER_FULL:409,
  NOT_AVAILABLE:404,CAPABILITY_UNAVAILABLE:503,LIMIT:429,NEEDS_ATTENTION:503};
const emptyWorld=tick=>({tick,places:[],items:[],actors:[],plans:[],events:[]});

// Only the host supplies scope, model and channel ports. One handle
// owns one world. HTTP fields are never authority, clocks or leases.
export function openTown({file,projectId,worldInstanceId=SEASIDE_INSTANCE,card,cards=[],world,worldPack,sdk,generate,models:entries,refreshModels,sceneAuthority,
  upgradeApproval,m2m3Approval,m2m3Cutover,chatApproval,memoryApproval,livingApproval,entitiesApproval,ecologyApproval,craftApproval,culinaryApproval,memoryDedupeApproval,perceptionApproval,sleepConsolidation,bodyRule,catalogVersion=lifeCatalogVersion,idleRhythm,clock=Date.now,worldClock,universe,automatic=true,budgetMode='observe',callLimits,adapters,companion,connections,authorized,viewer='owner'}) {
  // Installation policy only. HTTP requests cannot switch modes. The capped
  // policy stays available for compatibility tests and an explicit rollback.
  requireThat(['observe','enforced'].includes(budgetMode));
  const requested=worldPack===undefined ? undefined : validateWorldPack(worldPack);
  if (requested && requested!==SEASIDE_PACK && worldInstanceId===SEASIDE_INSTANCE) throw Error('WORLD_PACK_CONFLICT');
  let rhythm=idleRhythm??([bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(catalogVersion)?'smart':'legacy30m');
  requireThat(['smart','legacy30m'].includes(rhythm));
  const observeOnly=!!universe || budgetMode==='observe';
  requireThat(typeof authorized==='function' && ['owner','member','guest','ops'].includes(viewer));
  requireThat(worldClock===undefined || (!automatic && typeof worldClock==='function'));
  const policy=callLimits!==undefined?createPenguinPolicy(callLimits):penguinPolicy;
  const activeLimits=callLimitsOf(policy);
  const store=openStore({file,projectId,worldInstanceId,clock});
  const {db,now}=store;
  let presence,passage;
  const recoveryScope=digest(['world-receipt-v1',projectId,worldInstanceId,store.databaseId,viewer]);
  const personal=universe?.soulAccess?.personal;
  const tx=fn=>db.isTransaction?fn(db):personal?personal.transaction(store,fn):store.tx(fn);
  const one=(q,...a)=>db.prepare(q).get(...a),all=(q,...a)=>db.prepare(q).all(...a),run=(q,...a)=>db.prepare(q).run(...a);
  const tick=()=>one('SELECT tick FROM world_clock')?.tick??0;
  const routeContinuations=new Map();
  function autoHints(personaId,kind,baseHints=null) {
    const out={...(baseHints??{})};
    if (!['initiative','post_turn'].includes(kind)) return out;
    const p=one('SELECT permissionVersion FROM people WHERE personaId=? AND enabled=1',personaId);
    if (!p) return out;
    const nowTick=tick();
    if (out.hasPersonalIntent===undefined && hasTable('intentions')) {
      out.hasPersonalIntent=all(`SELECT * FROM intentions
        WHERE personaId=? AND permissionVersion=? AND active=1 AND scope='personal'
          AND (expiresAt IS NULL OR expiresAt>?) ORDER BY rowid DESC LIMIT 32`,personaId,p.permissionVersion,nowTick)
        .some(i=>!personal || personal.localIntent(i));
    }
    if (out.hasHighResidue===undefined && hasTable('persona_cognitions')) {
      const cutoff=Math.max(0,nowTick-6*3600);
      out.hasHighResidue=!!one(`SELECT 1 FROM persona_cognitions
        WHERE personaId=? AND status='active' AND salience>=0.85
          AND updatedAt>=? LIMIT 1`,personaId,cutoff);
    }
    if (out.resting===undefined && hasTable('mat_activities')) {
      out.resting=!!one(`SELECT 1 FROM mat_activities
        WHERE personaId=? AND action='rest' AND status IN ('active','completed')
          AND since>=? LIMIT 1`,personaId,Math.max(0,nowTick-1800));
    }
    return out;
  }
  function nextAutonomousIntervalMs(personaId,refMs,kind='initiative',hints=null) {
    const clockMs=worldClock?worldClock()*1000:Math.max(refMs,tick()*1000);
    if (rhythm==='smart' && kind!=='create') {
      const wakeHour=personalWakeHour(db,personaId,seconds(clockMs));
      const tired=!!one('SELECT 1 FROM mat_bodies WHERE personaId=? AND at=? AND fatigue>=?',personaId,tick(),BODY_HIGH);
      hints={...hints,wakeHour,tired};
    }
    return computeAutonomousIntervalMs({rhythm,clockMs,personaId,refMs,kind,hints});
  }
  let closing=false,working,stopping,timer,fault=false,identity,room,channels,geography,core,admin;
  let models,turns,cleanup,growth,growthEditUnlockUntil=0,growthEditNonce='';
  const active=()=>!closing && (!personal || personal.ready()) && authorized({projectId,worldInstanceId,viewer})===true;
  const usable=({blocking,quarantined})=>blocking===0 && quarantined===0;
  const available=persona=>!!sdk && typeof generate==='function' && !fault && usable(core.stats()) &&
    (persona?!!models.choice(persona,true)?.thinking.includes(identity.person(persona).thinking):models.available());
  function currentLifeSource(o) {
    if (!o.sessionId) return true;
    const m=room.source(o.sourceTurnId);
    return !!m && m.room!=='public' && m.room===identity.person(o.personaId)?.session &&
      room.sourceOk({...o,contentRef:`letter:${m.seq}`},m);
  }
  function authority(c) {
    if (!active() || (universe && !universe.running()) || (presence && !presence.present(c.personaId)) || !identity.person(c.personaId) || !turns.current(c.turnId)) return false;
    if (channels.owns(c.turnId)) return channels.authorize(c);
    if (c.contentRef?.startsWith('life-change:')) return observeOnly && core.validLifeWake(c,currentLifeSource);
    if (c.contentRef==='plan-due') return !!core.scopeOf(c.turnId)?.reminderId;
    if (c.sessionId) return room.sourceOk(c,room.source(c.turnId));
    return c.contentRef==='initiative' || c.contentRef?.startsWith('social:');
  }
  function finish(c,result) {
    if (channels.owns(c.turnId)) {
      if (result.outcome==='completed' && result.reply && !containsToolProtocol(result.reply)) channels.reply(c,result.reply);
    } else {room.finish(c,result);growth?.exchange(c,result);}
    if (rhythm==='smart' && ['completed','silent'].includes(result?.outcome)) {
      const qualified=channels.owns(c.turnId) || Boolean(c.sessionId) ||
        c.contentRef?.startsWith('social:') || c.contentRef?.startsWith('life-change:') || c.contentRef==='initiative' || c.contentRef==='plan-due';
      if (qualified) {
        const tEnd=now();
        const exhaustedCalls=result?.exhaustedCalls===true || (result?.exhaustedCalls!==false && one('SELECT count(*) n FROM native_calls WHERE turnId=?',c.turnId).n>=activeLimits.toolCalls);
        let shortContinued=false;
        if (result?.outcome==='completed' && exhaustedCalls && !c.contentRef?.startsWith('life-change:') &&
            !one("SELECT 1 FROM mat_activities WHERE personaId=? AND status='active' AND action='sleep'",c.personaId)) {
          if (core.cognition?.canShortContinue?.(c.personaId,tEnd)===true) {
            if (core.cognition?.markIntentionContinuation?.(c.personaId,tEnd)?.continued===true) {
              shortContinued=true;
            }
          } else {
            const pRow=identity.person(c.personaId);
            const activeRoute=activeRouteOf(db,c.personaId,tick(),pRow);
            const hasRoute=typeof geography?.hasActiveRoute==='function'?geography.hasActiveRoute(c.personaId):!!activeRoute;
            const prev=routeContinuations.get(c.personaId);
            if (hasRoute && activeRoute && (!prev || ((prev.itemId!==activeRoute.itemId || prev.revision!==activeRoute.revision) && tEnd-prev.at>=60_000))) {
              routeContinuations.set(c.personaId,{itemId:activeRoute.itemId,revision:activeRoute.revision,at:tEnd});
              shortContinued=true;
            }
          }
        }
        if (shortContinued) {
          const targetNextAt=tEnd+90_000;
          const row=one('SELECT nextAt FROM town_people WHERE id=?',c.personaId);
          if (row && row.nextAt>targetNextAt) identity.deferIdle(c.personaId,row.nextAt,targetNextAt);
          else identity.pushNextAt(c.personaId,targetNextAt);
        } else {
          const hints=autoHints(c.personaId,'post_turn',{
            exhaustedCalls,
            isSocialTurn:channels.owns(c.turnId) || Boolean(c.sessionId) || Boolean(c.contentRef?.startsWith('social:')),
          });
          identity.pushNextAt(c.personaId,tEnd+nextAutonomousIntervalMs(c.personaId,tEnd,'post_turn',hints));
        }
      }
    }
  }
  let boot,mods;
  try {
    boot=Math.max(clock(),one('SELECT host_ms FROM ema_store').host_ms);
    // Upgrade all kernel and workshop schemas in one writer transaction.
    // Channel binding owns its own lock and runs only after a successful commit.
    store.tx(()=>{
      const pack=installWorldPack(db,worldInstanceId,requested,boot,packProtocol);
      if (universe) mods=createModState({store,worldInstanceId,onCatalogChange:()=>bumpVersion(),
        authority:()=>active()?universe.modAuthority?.():null});
      const custom=customPack(db);
      // Legacy world-only callers keep their exact catalog and upgrade path.
      const freshPreset=pack===SEASIDE_PACK && worldInstanceId!==SEASIDE_INSTANCE && (requested!==undefined || !world);
      if (custom || freshPreset) {
        requireThat(![upgradeApproval,m2m3Approval,chatApproval,memoryApproval,livingApproval,entitiesApproval,
          ecologyApproval,craftApproval,culinaryApproval,memoryDedupeApproval,perceptionApproval].some(Boolean),'FORBIDDEN');
        catalogVersion=perceptionCatalogVersion;
        bodyRule=2;
        rhythm=idleRhythm??'smart';
      }
      cleanup=cleanupLedger(db);
      const shared={db,tx,now,worldInstanceId,cleanup};
      personal?.bind(db,tick);
      const conversation=Object.fromEntries(['freezeAction','privateLetter','supports','definitions','execute','valid','lookup','browse'].map(key=>[key,(...args)=>room.port[key](...args)]));
      const notesLookup=(c,{kind=null,limit=16,query='',publicOnly=false}={})=>{
        if (personal) return growth.notes(typeof c==='string'?{personaId:c}:c,{kind,limit,query,publicOnly});
        const pid=typeof c==='string'?c:c?.personaId;
        const p=pid && one('SELECT permissionVersion,runtimeGeneration FROM people WHERE personaId=? AND enabled=1',pid);
        if (!p) return [];
        return all(`SELECT noteRef,kind,audience,title,text,progress,dueAt,at FROM town_notes
          WHERE persona=? AND permissionVersion=? AND runtimeGeneration=? AND (? IS NULL OR kind=?)
          ORDER BY at DESC,rowid DESC LIMIT ?`,pid,p.permissionVersion,p.runtimeGeneration,kind,kind,limit)
          .concat(growth.carried(pid,p.permissionVersion,kind)).slice(0,limit)
          .filter(r=>!containsToolProtocol(r.title) && !containsToolProtocol(r.text));
      };
      core=openCore({soulAccess:universe?.soulAccess,appGate:universe?.gate,store:{...store,tx},projectId,worldInstanceId,policy,bodyRule,authority,onFinish:finish,onCognitionChanged:()=>bumpVersion(),selectModel:c=>models.select(c),
        rootIntact:root=>room.rootIntact(root),conversation,personalInChat:true,notesLookup,chatInbox:c=>room.inboxSnapshot(c),
        onActivityCommitted:(c,name,visible)=>{
          if (['move','sleep','startJoint'].includes(name) && visible?.status!=='rejected') room.clearFocus(c.personaId);
        },
        spendingLimits:(c,bucket)=>identity.budgets.limits(c,bucket),recordQuote:(...args)=>identity.budgets.quote(...args),admit:(...args)=>identity.admit(...args),accepted:c=>channels.owns(c.turnId)?core.received(c,channels.resolve(c).text):room.seen(c)});
      db.exec(`CREATE TABLE IF NOT EXISTS town_commands(requestId TEXT PRIMARY KEY,digest TEXT NOT NULL,version INTEGER NOT NULL,
        kind TEXT NOT NULL,receipt TEXT UNIQUE NOT NULL,result TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
        INSERT OR IGNORE INTO town_revision VALUES(1,0)`);
      turns=turnControl(db,cleanup);
      geography=townWorld({...shared,bodyRule});
      identity=townIdentity({...shared,reserved:universe?.reserved,reservations:universe?.reservations,observeOnly,callLimits:activeLimits,catalogVersion,core,geography,turns,entries,cards,onJoin:(personaId,at)=>room.initMember(personaId,at),initialNextAt:(personaId,at)=>at+nextAutonomousIntervalMs(personaId,at,'create')});
      if (universe) presence=townPresence(db,universe,{legacy:worldInstanceId===SEASIDE_INSTANCE});
      models=identity.models;
      if (connections) admin=channelAdmin(db,requireThat);
      if (companion?.access && viewer==='owner') {
        const qq=companionQQ({...companion,now:clock,receive:event=>{
          requireThat(active() && (!universe || universe.running()),'FORBIDDEN');
          const result=channels.receive('qq',event);
          universe?.wake();return result;
        },content:e=>{
          requireThat(room.grant({...e,phase:'send'}) && one(`SELECT 1 FROM town_channel_outbox WHERE deliveryKey=? AND
            status='SENDING' AND claimed=1 AND operation='share' AND json_extract(envelope,'$.contentRef')=?`,e.deliveryKey,e.contentRef),'FORBIDDEN');
          const body=one('SELECT body FROM town_drafts WHERE content=? AND turnId=? AND author=?',e.contentRef,e.turnId,e.personaId)?.body;
          requireThat(!containsToolProtocol(body),'FORBIDDEN');
          return body;
        }});
        adapters={...adapters,qq};
      }
      channels=townChannels({...shared,personal,active:()=>active() && (!universe || universe.running()),adapters,allowQQGroups,grant:e=>room.grant(e),incoming:({text:body,...signal})=>{
        requireThat(text(body,1024) && active() && (!presence || presence.present(signal.personaId)) && identity.person(signal.personaId),'FORBIDDEN');
        return core.incoming(core.signal(signal));
      }});
      db.exec(`CREATE TRIGGER IF NOT EXISTS town_authorization_version AFTER UPDATE OF permissionVersion,runtimeGeneration,enabled ON people
        BEGIN UPDATE town_revision SET version=version+1; END;
        CREATE TRIGGER IF NOT EXISTS town_connection_version AFTER UPDATE OF status ON town_channel_links
        WHEN OLD.action IS NOT NULL AND NEW.action IS NULL
        BEGIN UPDATE town_revision SET version=version+1; END;`);
      room=townRoom({...shared,clock,core,turns,geography,identity,channels,active,available,callLimits:activeLimits,changed:()=>bumpVersion(),growth:()=>growth,onChatCommitted:event=>{
        if (!core.cognition) return;
        if (event.kind==='send') {
          if (!core.cognition.rememberChat) return;
          const p=one('SELECT permissionVersion,toolCatalogVersion FROM people WHERE personaId=? AND enabled=1',event.sender);
          if (!p) return;
          const isBionic=[bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(p.toolCatalogVersion);
          core.cognition.rememberChat({personaId:event.sender,permissionVersion:p.permissionVersion,room:event.room,seq:event.seq,
            speaker:identity.person(event.sender)?.name??event.sender,text:event.text,selfSpoken:true,occurredAt:seconds(event.at),
            ...(isBionic && {extract:false})});
        } else if (event.kind==='read') {
          if (!core.cognition.rememberChat) return;
          const p=one('SELECT permissionVersion,toolCatalogVersion FROM people WHERE personaId=? AND enabled=1',event.personaId);
          if (!p) return;
          const isBionic=[bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(p.toolCatalogVersion);
          for (const entry of event.entries??[]) {
            if (!entry.text || entry.ingestedBySeen===true) continue;
            const self=entry.sender===event.personaId;
            const mentioned=Array.isArray(entry.mentions)?entry.mentions.includes(event.personaId):entry.mention===event.personaId;
            const extract=isBionic?false:(event.room==='public'?(entry.sender==null && mentioned):true);
            core.cognition.rememberChat({personaId:event.personaId,permissionVersion:p.permissionVersion,room:event.room,seq:entry.seq,
              speaker:entry.speaker,text:entry.text,selfSpoken:self,
              occurredAt:entry.at,mention:entry.mention,mentions:entry.mentions,sender:entry.sender,extract});
          }
        } else if (event.kind==='seen') {
          if (!core.cognition.extract) return;
          const p=one('SELECT toolCatalogVersion FROM people WHERE personaId=? AND enabled=1',event.personaId);
          if ([bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(p?.toolCatalogVersion)) return;
          const mentioned=Array.isArray(event.mentions)?event.mentions.includes(event.personaId):event.mention===event.personaId;
          const allowExtract=event.room!=='public' || (event.sender==null && mentioned);
          if (!allowExtract) return;
          core.cognition.extract({personaId:event.personaId,
            speaker:event.sender?(identity.person(event.sender)?.name??event.sender):'owner',
            text:event.text,selfSpoken:event.sender===event.personaId,
            sourceEventId:event.seq!==undefined?`msg:${event.seq}`:null,
            sourceSessionId:event.room,at:event.at});
        }
      }});
      growth=townGrowth({db,now,active,worldInstanceId,soulAccess:universe?.soulAccess,changed:()=>bumpVersion(),cognition:core.cognition,editExchange:room.editExchange,editMoment:room.editMoment,renameIdentity:identity.renameIdentity});
      if (universe) passage=passagePort({db,tx,tick,identity,core,channels,room,geography,growth,presence,active,personal,
        version:()=>version(),bumpVersion:()=>bumpVersion()});
      if (!one('SELECT 1 FROM world_seed')) {
        requireThat(!one('SELECT 1 FROM people') && !one('SELECT 1 FROM town_commands'),'NEEDS_ATTENTION');
        core.advance(worldClock ? worldClock() : seconds(now()));
        if (custom || freshPreset) {
          const sources=custom ? packSources(pack) : DEFAULT_ECOLOGY_SOURCES;
          core.seed({...worldSeed(pack),sources,actors:[]});
          seedPlaceEnvironment(db,pack.places);
          if (pack.environment.enabled) enableEnvironment(db,tick());
          if (freshPreset) seedCraftResources(db,{items:pack.seed.craftItems,at:tick()});
        } else core.seed({...(world??worldSeed(pack)),actors:[]});
      }
      if (upgradeApproval) applyTownUpgrade({db,core,world,projectId,worldInstanceId,approval:upgradeApproval,ms:boot});
      if (m2m3Approval) applyM2M3Upgrade({db,core,world,projectId,worldInstanceId,approval:m2m3Approval,cutover:m2m3Cutover,ms:boot,authorizeTools:true});
      if (chatApproval) applyChatUpgrade({db,core,projectId,worldInstanceId,approval:chatApproval,ms:boot,authorizeTools:true});
      if (memoryApproval) applyMemoryUpgrade({db,core,projectId,worldInstanceId,approval:memoryApproval,ms:boot,authorizeTools:true});
      if (livingApproval) applyLivingUpgrade({db,world,projectId,worldInstanceId,approval:livingApproval,ms:boot});
      if (entitiesApproval) applyEntitiesUpgrade({db,world,projectId,worldInstanceId,approval:entitiesApproval,ms:boot});
      if (ecologyApproval) applyEcologyUpgrade({db,core,world,projectId,worldInstanceId,approval:ecologyApproval,ms:boot});
      if (craftApproval) applyCraftUpgrade({db,core,projectId,worldInstanceId,approval:craftApproval,ms:boot});
      if (culinaryApproval) applyCulinaryUpgrade({db,core,projectId,worldInstanceId,approval:culinaryApproval,ms:boot});
      if (memoryDedupeApproval) applyMemoryDedupeUpgrade({db,projectId,worldInstanceId,approval:memoryDedupeApproval,ms:boot});
      if (perceptionApproval) applyPerceptionUpgrade({db,core,projectId,worldInstanceId,approval:perceptionApproval,ms:boot});
      upgradeLegacyCookware(db);
      if (one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_entities'")) {
        ensureSystemFixtures(db, pack, tick());
        if (isEnvironmentEnabled(db)) syncEnvironmentLights(db, tick());
      }
      requireThat(!one(`SELECT 1 FROM people p LEFT JOIN town_people t ON t.id=p.personaId
        LEFT JOIN world_actors a ON a.id=t.id WHERE a.id IS NULL`),'NEEDS_ATTENTION');
    });
    if (universe) {
      personal?.resume();
      tx(()=>{presence.sync();personal?.sync();presence.pause(universe.pausedAt());});
      universe.gate.reconcile(db,worldInstanceId===SEASIDE_INSTANCE,universe.enforced);
    }
    connections?.bind?.(db);
  } catch (e) {store.close();throw e;}
  const scene=workshopScene({worldInstanceId,databaseId:store.databaseId,clock,authority:sceneAuthority,
    basis:()=>viewer!=='owner' || !active() ? null : universe ? universe.sceneBasis?.() :
      {scopeRef:recoveryScope,runGeneration:1,paused:false},
    capture:()=>{
      const view=geography.scene();
      if (worldPackOf(db)===SEASIDE_PACK) view.preset=SEASIDE_PACK.id;
      return view;
    }});
  const bumpVersion=()=>run('UPDATE town_revision SET version=version+1');
  const version=()=>one('SELECT version FROM town_revision').version;
  // Replies and moments can arrive without an owner command. Invalidate
  // paginated growth reads without disrupting unrelated editing drafts.
  const hasTable=name=>!!one(`SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?`,name);
  const growthVersion=()=>{
    if (personal) return 2;
    let n=version()+one(`SELECT coalesce((SELECT max(seq) FROM town_messages),0)
      +coalesce((SELECT max(seq) FROM town_moments),0) n`).n;
    if (hasTable('persona_cognitions')) n+=one(`SELECT count(*) n FROM persona_cognitions WHERE status='active'`).n;
    if (hasTable('cognition_summaries')) n+=one(`SELECT count(*) n FROM cognition_summaries`).n;
    n+=universe?.growthRevision?.()??0;
    return n;
  };
  const member=()=>viewer==='owner'||viewer==='member';
  function state() {
    const ms=clock(),time=tick();
    const base={version:version(),fault,available:available(),unknown:core.stats().unknown,
      world:emptyWorld(time),messages:[],people:[],moments:[],more:false};
    if (viewer==='owner' || viewer==='ops') {
      base.attention=attentionCount(db);
    }
    if (viewer==='ops') return {tick:time,fault,attention:base.attention,unknown:base.unknown,available:base.available};
    if (!member()) return {tick:time};
    const actors=all(`SELECT t.* FROM town_people t JOIN people p ON p.personaId=t.id WHERE p.enabled=1 AND ${residentSQL(db,'t.id')} ORDER BY t.rowid`);
    const pub=room.history('public',0,viewer==='member');
    if (viewer==='member') return {messages:pub.messages,more:pub.more,people:actors.map(({id,name,avatar})=>({id,name,avatar}))};
    const people=actors.map(p=>({...identity.view(p,ms),...(personal && {growth:personal.version(p.id)}),external:channels.sessions(p.id).map(s=>({...s,at:seconds(s.at)})),
      channels:channels.view(p.id).map(v=>{
        const {qr,...safe}=v;
        return {...(admin?safe:v),...connections?.view(p.id,v.channel),
          deliveries:v.deliveries.map(d=>({...d,at:seconds(d.at)}))};
      })}));
    const map=people.length?geography.view(people[0].id,true):presence && !one(`SELECT 1 FROM town_people WHERE ${residentSQL(db,'id')}`)?geography.emptyMap():emptyWorld(time);
    // Only the workshop can resolve a visible map reference to a chat target.
    // The renderer receives neither the person record nor the session ID.
    base.sceneRefs=Object.fromEntries(map.actors.map(a=>[scene.actorRef(a.id),a.id]));
    const histories=[pub,...people.map(p=>room.history(p.session))];
    const shared=identity.budgets.shared(ms);
    if (admin) base.channelAdmin=admin.status();
    const editNow=Math.max(ms,one('SELECT host_ms FROM ema_store').host_ms);
    const unlocked=growthEditUnlockUntil>editNow;
    return {...base,recoveryScope,budgetMode,growthVersion:growthVersion(),growthEditExpiresAt:unlocked?growthEditUnlockUntil:0,...(unlocked && {growthEditServerNow:editNow}),chatThreads:room.threadStates(ms),people,shared,cards:cards.map(t=>({...t,templateRef:digest(t)})),models:models.view(),card:{name:card.name,profile:card.summary},world:map,
      messages:histories.flatMap(h=>h.messages).sort((a,b)=>a.seq-b.seq),
      ...room.feed(),moreMessages:histories.some(h=>h.more)};
  }
  function clearOldPreviews() {
    const t=now();
    cleanup('preview',t,`SELECT requestId source,rowid priority FROM town_commands WHERE kind='train'
      AND json_extract(result,'$.training')!='' AND NOT EXISTS(SELECT 1 FROM town_training
        WHERE token=json_extract(town_commands.result,'$.training') AND expires>?)`,[t],
      key=>run("UPDATE town_commands SET result='{}' WHERE requestId=?",key));
  }
  function validBulletin(b) {
    if (!['add', 'edit', 'erase'].includes(b.mode)) return false;
    const base = ['version', 'requestId', 'mode'];
    const okTitle = v => typeof v === 'string' && [...v].length <= 40 && v.isWellFormed() && !v.includes('\0') && !containsToolProtocol(v);
    const okBody = v => typeof v === 'string' && v.trim().length > 0 && [...v].length <= 240 && v.isWellFormed() && !v.includes('\0') && !containsToolProtocol(v);
    if (b.mode === 'add') {
      return (exact(b, [...base, 'body']) || (exact(b, [...base, 'title', 'body']) && okTitle(b.title))) && okBody(b.body);
    }
    if (b.mode === 'edit') {
      return (exact(b, [...base, 'noticeId', 'body']) || (exact(b, [...base, 'noticeId', 'title', 'body']) && okTitle(b.title))) &&
        text(b.noticeId, 256) && okBody(b.body);
    }
    return exact(b, [...base, 'noticeId']) && text(b.noticeId, 256);
  }
  function validGrowthEdit(b) {
    if (!['cognition','note','summary','exchange','moment','persona_identity'].includes(b.targetKind)) return false;
    if (!id(b.personaId) || !id(b.editRef)) return false;
    const base=['version','requestId','personaId','targetKind','editRef'];
    switch (b.targetKind) {
      case 'cognition': return exact(b,[...base,'value']) || exact(b,[...base,'subject','value']);
      case 'note': return exact(b,[...base,'title','text']) || exact(b,[...base,'title','text','progress']);
      case 'summary': return exact(b,[...base,'text']) || exact(b,[...base,'text','tags']);
      case 'exchange': return exact(b,[...base,'userText','replyText']) && text(b.userText,500) && text(b.replyText,1024);
      case 'moment': return exact(b,[...base,'text']);
      case 'persona_identity': return exact(b,[...base,'name','address']);
    }
  }
  function mutate(path,b,proof) {
    requireThat(viewer==='owner','FORBIDDEN');
    if (path==='growth-edit') requireThat(now()<growthEditUnlockUntil && !!growthEditNonce,'FORBIDDEN');
    requireThat(b && Object.getPrototypeOf(b)===Object.prototype && typeof b.requestId==='string' && /^[\w-]{8,64}$/.test(b.requestId) &&
      Number.isSafeInteger(b.version) && b.version>=0 && (path==='growth-edit' ? validGrowthEdit(b) : path==='bulletin' ? validBulletin(b) : (path==='build'||path==='place-sight'||path==='connection' && b.remove===false ||exact(b,['version','requestId',...commands[path]]) ||
        path==='create' && exact(b,['version','requestId',...commands.create,'templateRef']) ||
        path==='settings' && observeOnly && (exact(b,['version','requestId','id','thinking','sharing']) ||
          exact(b,['version','requestId','id','thinking','sharing','chatModel','lifeModel'])) ||
        path==='settings' && exact(b,['version','requestId',...commands.settings,'chatModel','lifeModel']) ||
        path==='message' && (exact(b,['version','requestId','room','text','mentions']) || exact(b,['version','requestId','room','text','mention','mentions'])))));
    const payload=[worldInstanceId,viewer,path,b];
    const hash=proof?proof.fingerprint(payload):digest(payload),prev=one('SELECT * FROM town_commands WHERE requestId=?',b.requestId);
    if (prev) {
      requireThat(prev.digest===hash,'CONFLICT');
      if (path==='train') requireThat(!identity.person(b.id) && (identity.training(b.id)?.token??'')===JSON.parse(prev.result).training,'STALE_VERSION');
      return {receiptId:prev.receipt,...JSON.parse(prev.result)};
    }
    requireThat(b.version===version(),'STALE_VERSION');
    if (['profile','session','settings','budget','connection','channel','growth-edit'].includes(path)) {
      const subject=path==='channel'||path==='growth-edit'?b.personaId:b.id;
      requireThat(id(subject) && isResident(db,subject) && one('SELECT 1 FROM people WHERE enabled=1 AND personaId=?',subject),'NOT_AVAILABLE');
    }
    let receiptId=randomUUID(),result={};
    switch(path) {
      case 'train': result=identity.train(b);break;
      case 'create': case 'profile':
        identity.save(path,b,receiptId);
        if (path==='create') presence?.stage(b.id);
        else personal?.rename(b.id,b.requestId,b.name,b.address);
        break;
      case 'session': identity.session(b.id);break;
      case 'message': room.message(b);break;
      case 'restock':
        requireThat(!!one('SELECT 1 FROM town_people'));
        result={restocked:geography.restock(b)};break;
      case 'build':
        requireThat(text(b.name,32) && (b.pages===undefined || Array.isArray(b.pages) && b.pages.length>=1 && b.pages.length<=50 && b.pages.every(x=>text(x,1000))) &&
          (b.portions===undefined || b.portions<=100) && !!one('SELECT 1 FROM town_people'));
        receiptId=geography.build(b).receiptId;break;
      case 'connect': {
        requireThat(!!one('SELECT 1 FROM town_people'));
        const conn=geography.connectPlaces(b);
        receiptId=conn.receiptId;
        result={fromPlaceId:conn.fromPlaceId,toPlaceId:conn.toPlaceId};
        break;
      }
      case 'place-sight': {
        requireThat(!!one('SELECT 1 FROM town_people'));
        const ps=geography.configurePlaceSight(b);
        receiptId=ps.receiptId;
        result={placeId:ps.placeId,regionId:ps.regionId,...(ps.objectId && {objectId:ps.objectId}),...(Object.hasOwn(ps,'sightId') && {sightId:ps.sightId})};
        break;
      }
      case 'bulletin': {
        const res=geography.bulletin(b);
        result=res;
        break;
      }
      case 'remove-entity': {
        requireThat(!!one('SELECT 1 FROM town_people'));
        const rem=geography.removeEntity(b);
        receiptId=rem.receiptId;
        result={entityId:rem.entityId,name:rem.name,kind:rem.kind,placeId:rem.placeId,...(rem.parentId && {parentId:rem.parentId})};
        break;
      }
      case 'book': {
        requireThat(Array.isArray(b.pages) && b.pages.length>=1 && b.pages.length<=50 && b.pages.every(x=>text(x,1000)) &&
          ['append','replace'].includes(b.mode) && !!one('SELECT 1 FROM town_people'));
        const rev=geography.reviseBook(b);
        receiptId=rev.receiptId;
        result={id:rev.id,contentRevision:rev.contentRevision,pageCount:rev.pageCount};
        break;
      }
      case 'settings': identity.configure(b);break;
      case 'budget': identity.must(b.id);identity.budgets.configure(b);break;
      case 'connection': {
        requireThat(proof && connections,'FORBIDDEN');
        const {version,requestId,...config}=b;
        requireThat(['qq','bilibili'].includes(b.channel));
        const link=one('SELECT status,action FROM town_channel_links WHERE personaId=? AND channel=? AND world=?',b.id,b.channel,worldInstanceId);
        requireThat(!link || link.status==='DISCONNECTED' && !link.action,'CONFLICT');
        connections.configure(config);
        break;
      }
      case 'channel':
        identity.must(b.personaId);
        channels.configure(b);
        if (b.action!=='check') turns.invalidate(b.personaId);
        break;
      case 'growth-edit':
        result=growth.edit({...b,nonce:growthEditNonce,cognition:core.cognition,editExchange:room.editExchange,editMoment:room.editMoment,renameIdentity:identity.renameIdentity});
        break;
    }
    if (path!=='train' && path!=='growth-edit') bumpVersion();
    if (path==='create'||path==='train') clearOldPreviews();
    run('INSERT INTO town_commands VALUES(?,?,?,?,?,?)',b.requestId,hash,version(),path,receiptId,JSON.stringify(result));
    return {receiptId,...result,fresh:true};
  }
  async function handle({method,path,headers={},body:b,query={}}) {
    try {
      // Penguin authenticates the user and checks project access before dispatch.
      const site=headers['sec-fetch-site'];
      requireThat(!Object.keys(query).length && [undefined,'none','same-origin'].includes(site) && active(),'FORBIDDEN');
      if (method==='POST') requireThat(/^application\/json(?:\s*;|$)/i.test(headers['content-type']),'FORBIDDEN');
      requireThat(typeof path==='string' && path.startsWith('/town/'),'NOT_FOUND');
      const op=path.slice(6);
      if (observeOnly && op==='budget') return reply(404,{error:'NOT_FOUND'});
      if (op==='world/scene' && method==='GET') {
        requireThat(b==null && (universe || !['x-ema-world','x-ema-scope','x-ema-generation']
          .some(key=>headers[key]!=null)),'FORBIDDEN');
        // Keep the map read out of the personal-memory coordinator. Do not
        // advance either clock, refresh models or generate a management state.
        return reply(200,store.tx(()=>scene.read()));
      }
      if (op==='state' && method==='GET') {
        if (viewer==='owner' && refreshModels) {
          const records=await refreshModels();
          requireThat(active(),'FORBIDDEN');
          if (records) models.update(records);
        }
        return reply(200,tx(state));
      }
      requireThat(method==='POST','NOT_FOUND');
      if (op==='book-pages') {
        requireThat(viewer==='owner','FORBIDDEN');
        requireThat(exact(b,['entityId','version']) && text(b.entityId,256) && Number.isSafeInteger(b.version) && b.version>=0);
        return reply(200,tx(()=>{
          requireThat(active(),'FORBIDDEN');
          requireThat(b.version===version(),'STALE_VERSION');
          return geography.bookPages(b.entityId);
        }));
      }
      if (op==='growth-unlock') {
        requireThat(viewer==='owner','FORBIDDEN');
        requireThat(exact(b,['version','requestId']) && Number.isSafeInteger(b.version) && b.version>=0 &&
          typeof b.requestId==='string' && /^[\w-]{8,64}$/.test(b.requestId));
        return reply(200,tx(()=>{
          requireThat(active(),'FORBIDDEN');
          requireThat(b.version===version(),'STALE_VERSION');
          const t=now();
          growthEditUnlockUntil=t+300_000;
          growthEditNonce=randomUUID();
          return {unlocked:true,expiresAt:growthEditUnlockUntil,serverNow:t,ttlMs:300_000};
        }));
      }
      if (op==='growth' || op==='ledger') {
        requireThat(viewer==='owner','FORBIDDEN');
        if (personal && op==='growth') return reply(200,tx(()=>{
          requireThat(active() && universe.running(),'FORBIDDEN');
          return personal.page(b,now()<growthEditUnlockUntil && growthEditNonce || undefined);
        }));
        requireThat(exact(b,op==='growth'?['id','tab','before','version']:['id','version','kind','model','from','to','before']) && Number.isSafeInteger(b.version) &&
          Number.isSafeInteger(b.before) && b.before>=0 && (op==='ledger' || ['profile','memory','plans','diary','memos','growth','relations'].includes(b.tab)));
        return reply(200,tx(()=>{
          requireThat(active(),'FORBIDDEN');
          identity.must(b.id);requireThat(isResident(db,b.id) && one('SELECT 1 FROM people WHERE personaId=? AND enabled=1',b.id),'NOT_AVAILABLE');
          requireThat(b.version===(op==='growth'?growthVersion():version()),'STALE_VERSION');
          if (op==='growth') {
            const editSession=now()<growthEditUnlockUntil && growthEditNonce?{nonce:growthEditNonce}:undefined;
            return room.growth(editSession?{...b,editSession}:b);
          }
          return identity.budgets.ledger(b);
        }));
      }
      if (admin && ['qr','connection','channel'].includes(op)) {
        requireThat(viewer==='owner','FORBIDDEN');
        requireThat(b && Object.getPrototypeOf(b)===Object.prototype && Number.isSafeInteger(b.version));
        const {adminCode,...command}=b;
        const proof=await admin.authenticate(adminCode,op!=='qr');
        try {
          requireThat(active(),'FORBIDDEN');
          if (op==='qr') return reply(200,tx(()=>{
            requireThat(exact(command,['id','version']));requireThat(command.version===version(),'STALE_VERSION');
            proof.verify();identity.must(command.id);
            requireThat(isResident(db,command.id) && one('SELECT 1 FROM people WHERE personaId=? AND enabled=1',command.id),'NOT_AVAILABLE');
            const {qr,issue}=channels.view(command.id).find(v=>v.channel==='bilibili');
            return {...(qr && {qr}),...(issue && {issue})};
          }));
          let outcome;
          try {outcome=tx(()=>{proof.verify();return mutate(op,command,proof);});}
          finally {if (op==='connection') connections.settle?.();}
          const {fresh,...result}=outcome;
          requireThat(active(),'FORBIDDEN');
          if (automatic && fresh && op==='channel') setImmediate(()=>pulse(false));
          return reply(200,{...tx(state),...result});
        } finally {proof.dispose();}
      }
      if (op==='receipt') {
        requireThat(viewer==='owner','FORBIDDEN');
        requireThat(exact(b,['requestId']) && typeof b.requestId==='string' && /^[\w-]{8,64}$/.test(b.requestId));
        const data=tx(()=>{
          requireThat(active(),'FORBIDDEN');
          const row=one('SELECT * FROM town_commands WHERE requestId=?',b.requestId);
          if (!row) return {found:false,requestId:b.requestId,...state()};
          return {found:true,requestId:row.requestId,kind:row.kind,digest:row.digest,committedVersion:row.version,receiptId:row.receipt,...(row.kind==='restock' && {restocked:JSON.parse(row.result).restocked}),...state()};
        });
        requireThat(active(),'FORBIDDEN');
        return reply(200,data);
      }
      if (op==='export') {
        requireThat(viewer==='owner','FORBIDDEN');
        requireThat(exact(b,['version']) && Number.isSafeInteger(b.version));
        const data=tx(()=>{
          requireThat(b.version===version(),'STALE_VERSION');
          return {format:'ema-personal-v1',version:b.version,...room.personalExport()};
        });
        requireThat(active(),'FORBIDDEN');
        return reply(200,data);
      }
      if (op==='external') {
        requireThat(viewer==='owner' && exact(b,['id','sessionId']) && id(b.id) && id(b.sessionId),'FORBIDDEN');
        return reply(200,tx(()=>({messages:channels.history(b.id,b.sessionId).map(m=>({...m,at:seconds(m.at)}))})));
      }
      if (op==='history'||op==='feed') {
        requireThat(exact(b,op==='history'?['room','before']:['before']) && Number.isSafeInteger(b.before) && b.before>=0);
        requireThat(viewer==='owner'||member() && b.room==='public','FORBIDDEN');
        return reply(200,tx(()=>op==='history'?room.history(b.room,b.before,viewer==='member'):room.feed(b.before)));
      }
      requireThat(Object.hasOwn(commands,op),'NOT_FOUND');
      const {fresh,...result}=tx(()=>{requireThat(active(),'FORBIDDEN');return mutate(op,b);});
      if (presence && op==='create') tx(()=>{presence.sync();personal?.sync();});
      if (automatic && fresh && ['message','channel'].includes(op)) setImmediate(()=>pulse(false));
      requireThat(active(),'FORBIDDEN');
      if (op==='train') return reply(200,result);
      // The write has already committed. A projection failure is not a
      // definitive rejection; the client must retain its original key.
      let snapshot;
      try { snapshot=tx(state); } catch { return reply(503,{error:'NEEDS_ATTENTION'}); }
      requireThat(active(),'FORBIDDEN');
      return reply(200,{...snapshot,...result});
    } catch(e) {
      const error=Object.hasOwn(statuses,e.message)?e.message:'NEEDS_ATTENTION';
      return reply(statuses[error],{error});
    }
  }
  function resolve(c) {
    requireThat(authority(c),'FORBIDDEN');
    const model=models.select(c);
    requireThat(model,'CAPABILITY_UNAVAILABLE');
    const isChatV4=room.isChatV4(c.personaId);
    const bionicMemory=[bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(one('SELECT toolCatalogVersion FROM people WHERE personaId=?',c.personaId)?.toolCatalogVersion);
    if (isChat(c)) {
      const thinking=identity.person(c.personaId).thinking;
      requireThat(model.thinking.includes(thinking),'CAPABILITY_UNAVAILABLE');
      const ch=channels.owns(c.turnId)?channels.resolve(c):room.resolve(c);
      const srcRoom=channels.owns(c.turnId)?null:room.source(c.turnId)?.room;
      return {...ch,thinking,model,isChatV4,bionicMemory,isPublicRoom:!!(c.sessionId && srcRoom==='public'),
        inFocusWindow:srcRoom?room.inFocusWindow(c.personaId,srcRoom):false,stimuliText:ch.text??''};
    }
    const text=c.contentRef.startsWith('life-change:')?'你经历的情况发生了变化，可以考虑是否调整，也可以不处理。':c.contentRef==='plan-due'?'你曾安排的提醒到期了，可查看自己的计划。':c.contentRef.startsWith('social:')?
      '刚有你实际感知到的现场变化。是否回应由你决定。':'一段空闲时间。你可以继续生活或什么都不做。';
    const inbox=room.inboxSnapshot(c);
    const stimuliText=inbox.map(x=>x.mentionPreview).filter(Boolean).join('\n') || text;
    const portableBackground=!c.sessionId && (c.contentRef==='initiative' || c.contentRef.startsWith('life-change:') || c.contentRef.startsWith('social:'));
    return {text,background:true,portableBackground,thinking:model.thinking[0],model,isChatV4,bionicMemory,isPublicRoom:false,inFocusWindow:false,stimuliText};
  }
  function next(t,autonomy) {
    identity.expireTraining(t);
    clearOldPreviews();
    room.expireInputs(t);
    turns.expire(t);
    const retiring=turns.retire(t)===32;
    if (!allowQQGroups) {
      const stale=all(`SELECT t.turnId FROM turns t JOIN town_channel_inbox i ON i.turnId=t.turnId
        WHERE t.state IN ('queued','running') AND i.world=? AND i.channel='qq'
        AND json_extract(i.envelope,'$.scope')='group'
        AND NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE f.job IN ${turnJobs} AND f.source=t.turnId
          AND (f.state='NEEDS_ATTENTION' OR f.retryAt>?)) ORDER BY t.rowid LIMIT 32`,worldInstanceId,t);
      turns.reject(stale.map(r=>r.turnId),t);
      if (stale.length===32) return;
    }
    if (!active() || !available() || one(`SELECT 1 FROM turns WHERE state='running' AND expiresAt>? AND ${residentSQL(db,'personaId')}`,t)) return;
    const queued=one(`SELECT t.turnId,t.personaId FROM turns t JOIN stimuli s USING(wakeId) WHERE ${currentQueuedTurn} AND ${residentSQL(db,'t.personaId')} AND t.state='queued' AND t.expiresAt>?
      AND NOT EXISTS(SELECT 1 FROM turns other WHERE other.personaId=t.personaId AND other.state='running')
      AND NOT EXISTS(SELECT 1 FROM mat_activities m WHERE m.personaId=t.personaId AND m.status='active' AND m.action='sleep')
      AND NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE f.job IN ${turnJobs} AND f.source=t.turnId
        AND (f.state='NEEDS_ATTENTION' OR f.retryAt>?))
      AND (s.contentRef NOT LIKE 'life-change:%' OR ?)
      AND s.confirmed=1 AND (? OR s.contentRef NOT IN ('initiative','plan-due') AND s.contentRef NOT LIKE 'social:%' AND s.contentRef NOT LIKE 'life-change:%')
      ORDER BY t.rowid LIMIT 1`,t,t,+(observeOnly && t>=boot+30000),+autonomy);
    if (queued) return queued;
    const offered=room.offer(t)??room.wakePendingMentions(t);
    if (offered) return one('SELECT personaId,turnId FROM turns WHERE turnId=?',offered);
    if (retiring || !autonomy || t<boot+30000) return;
    if (observeOnly) {
      const change=core.dispatchLifeWake(currentLifeSource);
      if (change) return one('SELECT personaId,turnId FROM turns WHERE turnId=?',change);
    }
    if (rhythm==='smart') {
      // Sleep holds a stale clock slot at the physical boundary, not for
      // another random idle period. Neither this projection nor a restart
      // creates an I02 root. The previous post-turn cooldown remains a floor.
      for (const s of all(`SELECT t.id,m.due FROM town_people t JOIN people p ON t.id=p.personaId
        JOIN mat_activities m ON m.personaId=t.id AND m.status='active' AND m.action='sleep'
        WHERE p.enabled=1 AND ${residentSQL(db,'t.id')} AND t.nextAt<=?`,t)) {
        identity.pushNextAt(s.id,t+Math.max(1,s.due-tick())*1000);
      }
      for (const r of all(`SELECT id,nextAt,wakeIdleAt FROM town_people t WHERE wakeIdleAt IS NOT NULL
        AND nextAt<=? AND ${residentSQL(db,'t.id')}`,t)) {
        const point=wakePoint(db,r.id,tick(),personal);
        // The first point can expire while a second one is still ahead.
        // Retain the original idle fallback, without renewing the old window.
        if (point>tick()) {
          const later=t+(point-tick())*1000;
          identity.deferIdle(r.id,r.nextAt,Math.min(later,r.wakeIdleAt),later<r.wakeIdleAt?r.wakeIdleAt:null);
        } else if (t>=r.nextAt+idleWindowMs || point===undefined) identity.deferIdle(r.id,r.nextAt,r.wakeIdleAt);
      }
    }
    const who=one(`SELECT id,nextAt,wakeIdleAt FROM town_people t JOIN people p ON t.id=p.personaId
      WHERE p.enabled=1 AND ${residentSQL(db,'t.id')} AND nextAt<=? AND NOT EXISTS(SELECT 1 FROM turns WHERE personaId=t.id AND state='running')
      AND (? OR (leisure>0 AND attempts>0 AND NOT EXISTS(SELECT 1 FROM town_budget b
        WHERE b.persona=t.id AND (b.enabled=0 OR b.monthCalls=0 OR b.monthLeisure=0))))
      AND NOT EXISTS(SELECT 1 FROM mat_activities WHERE personaId=t.id AND status='active' AND (action='sleep' OR ?))
      ORDER BY nextAt,id LIMIT 1`,t,+observeOnly,+(rhythm==='smart'));
    if (!who) return;
    const deadline=(rhythm==='smart' && who.wakeIdleAt!==null?who.nextAt:t)+idleWindowMs;
    const wake=core.signal({personaId:who.id,sourceId:`life:${who.nextAt}`,contentRef:'initiative',deadline});
    identity.deferIdle(who.id,who.nextAt,t+nextAutonomousIntervalMs(who.id,t,'initiative',autoHints(who.id,'initiative')));
    return {personaId:who.id,turnId:core.incoming(wake)};
  }
  async function stepEcology() {
    const t=tick();
    const bucket=Math.floor(t/14400);
    const bucketStart=bucket*14400;
    const bucketEnd=bucketStart+14400;
    const opp=tx(()=>{
      ensureEnvironmentTables(db);
      const hasMeta=hasTable('world_place_meta');
      const isPublicPlace=placeId=>!!one(hasMeta
        ? `SELECT 1 FROM world_places p LEFT JOIN world_place_meta m ON m.placeId=p.id
           WHERE p.id=? AND coalesce(m.isPrivate,0)=0`
        : `SELECT 1 FROM world_places WHERE id=?`,placeId);
      const hasValidSource=(placeId,allowedKinds,requireSpawn)=>{
        const srcs=all(`SELECT allowedKinds,allowSpawn FROM world_sources
          WHERE validFrom<=? AND validUntil>? AND (scopePlaceId IS NULL OR scopePlaceId=?)`,
          t,t,placeId);
        return srcs.some(s=>{
          if (requireSpawn && !s.allowSpawn) return false;
          let kinds=[];
          try { kinds=JSON.parse(s.allowedKinds); } catch { kinds=[]; }
          return allowedKinds.some(k=>kinds.includes(k));
        });
      };
      const pack=customPack(db);
      // At most one weather and one spawn opportunity per four-hour bucket,
      // independent of pack size. No replay of missed buckets.
      const candidates=pack ? packSources(pack).flatMap(src=>{
        const places=pack.places.filter(p=>isPublicPlace(p.id) && (src.allowSpawn
          ? pack.ecology.spawnPool.some(s=>s.limit!==0 && (!s.placeIds || s.placeIds.includes(p.id)))
          : pack.environment.weatherKinds.some(w=>src.allowedKinds.includes(w.kind) && (!w.shelteredOnly || p.sheltered))));
        if (!places.length) return [];
        return [{naturalKey:`auto:${src.sourceId}:${bucket}`,reasonClass:'ambient',scopePlaceId:places[bucket%places.length].id,
          allowedKinds:src.allowedKinds,requireSpawn:src.allowSpawn}];
      }) : [
        {naturalKey:`auto:weather:${bucket}`,reasonClass:'ambient',scopePlaceId:'square',allowedKinds:['clear','cloudy','rain'],requireSpawn:false},
        {naturalKey:`auto:tide:${bucket}`,reasonClass:'ambient',scopePlaceId:'beach',allowedKinds:['tide_drop','spawn_item'],requireSpawn:true},
      ];
      for (const cand of candidates) {
        if (one('SELECT 1 FROM world_opportunities WHERE naturalKey=?',cand.naturalKey)) continue;
        if (!isPublicPlace(cand.scopePlaceId)) continue;
        if (!hasValidSource(cand.scopePlaceId,cand.allowedKinds,cand.requireSpawn)) continue;
        core.worldAgent.createOpportunity({
          naturalKey:cand.naturalKey,
          reasonClass:cand.reasonClass,
          scopePlaceId:cand.scopePlaceId,
          allowedKinds:cand.allowedKinds,
          submitWindow:{startAt:bucketStart,endAt:bucketEnd,timeZone:'UTC'},
          effectiveWindow:{startAt:bucketStart,endAt:bucketEnd,timeZone:'UTC'},
        });
      }
      return one(`SELECT opportunityId FROM world_opportunities
        WHERE state='pending' AND submitStart<=? AND submitEnd>?
        ORDER BY submitStart,opportunityId LIMIT 1`,t,t);
    });
    if (!opp) return;
    await core.runWorldAgent(opp.opportunityId);
    if (!active()) return;
    if (core.worldAgent.backlogged()) core.advance(t);
    core.drain();
  }
  function advanceLife() {
    const sleepingBefore=rhythm==='smart'?all(`SELECT activityId,personaId FROM mat_activities WHERE action='sleep' AND status='active' AND ${residentSQL(db,'personaId')}`):[];
    const adv=core.advance(worldClock ? worldClock() : Math.max(tick(),seconds(now())));
    if (rhythm==='smart' && sleepingBefore.length) {
      tx(()=>{
        const tWake=now();
        for (const s of sleepingBefore) {
          const awake=one("SELECT since FROM mat_activities WHERE activityId=? AND status='completed' AND stage='awake'",s.activityId);
          if (awake) {
            const {nextAt}=identity.person(s.personaId);
            const idle=Math.max(nextAt,tWake+nextAutonomousIntervalMs(s.personaId,tWake,'wake'));
            // Do not replay a missed wake window after downtime. World and
            // host clocks share durations, not necessarily an epoch.
            const point=(tick()-awake.since)*1000<idleWindowMs?wakePoint(db,s.personaId,tick(),personal):undefined;
            const candidate=point===undefined?idle:Math.max(nextAt,tWake+Math.max(0,point-tick())*1000);
            identity.deferIdle(s.personaId,nextAt,Math.min(candidate,idle),candidate<idle?idle:null);
          }
        }
      });
    }
    return adv;
  }
  async function work(autonomy) {
    if (!active() || viewer!=='owner') return;
    core.recover();
    core.reconcile();
    if (adapters) await channels.tick();
    if (!active()) return;
    const adv=advanceLife();
    if (adv.pending || (presence && !one(`SELECT 1 FROM town_presence WHERE ${residentSQL(db,'personaId')}`))) return;
    core.drain();
    if (autonomy && core.worldAgent.isEnabled() && isEnvironmentEnabled(db) && !core.worldAgent.backlogged()) {
      await stepEcology();
      if (!active() || core.worldAgent.backlogged()) return;
    }
    if (autonomy && now()>=boot+30000) core.dispatchSocialWakes();
    const turn=tx(()=>next(now(),autonomy));
    if (!turn) {
      if (autonomy && now()>=boot+30000 && sleepConsolidation!==false) {
        const res=await core.consolidateSleep({
          sdk,
          generate:available()?generate:undefined,
          allowPersona:(personaId,row)=>isResident(db,personaId) && (sleepConsolidation===true || [chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(row?.toolCatalogVersion)) && !fault && usable(core.stats()),
        });
        if (res) { core.drain(); return res.status; }
      }
      return;
    }
    const result=await core.run(turn.personaId,{sdk,generate,resolve,expectedTurn:turn.turnId});
    core.drain();
    return result.outcome;
  }
  function pulse(autonomy=true) {
    if (closing || working || (universe && !universe.running())) return working;
    working=work(autonomy).then(outcome=>{fault=false;return outcome;},()=>{fault=true;return 'NEEDS_ATTENTION';}).finally(()=>{working=null;});
    return working;
  }
  if (automatic && viewer==='owner') timer=setInterval(()=>pulse(),5000).unref();
  function close() {
    closing=true;clearInterval(timer);
    return stopping??=Promise.resolve(working).finally(async()=>{
      try {await adapters?.bilibili?.close?.();} finally {core.close();}
    });
  }
  return {handle,close,pulse,...(universe && {
    sceneCurrent:snapshot=>store.tx(()=>scene.current(snapshot)),
    healthy:()=>active() && !fault,mods,passage,initialDesign:()=>worldPackOf(db),databaseId:store.databaseId, tick, idle:()=>working, pause:at=>tx(()=>presence.pause(at)),
    residents:()=>one(`SELECT count(*) n FROM town_presence WHERE ${residentSQL(db,'personaId')}`).n,
    physical:advanceLife,
  }),...(companion && adapters?.qq && {gateway:adapters.qq.gateway,webhook:adapters.qq.webhook}),receive:(...args)=>{requireThat(active() && (!universe || universe.running()) && viewer==='owner','FORBIDDEN');return channels.receive(...args);}};
}

export function computeAutonomousIntervalMs({rhythm='smart',clockMs,personaId,refMs,kind='initiative',hints=null}) {
  if (rhythm!=='smart') return 1800000;
  const hour=new Date(clockMs??refMs).getHours();
  const defaultNight=hour>=23 || hour<7;
  const isNight=(hour-(hints?.wakeHour??7)+24)%24>=16;
  const hex=digest([personaId,Math.floor(refMs/60000),kind]);
  const u32=Number.parseInt(hex.slice(0,8),16)>>>0;
  // Keep the original overnight floor even for a shifted active period;
  // stagger from that floor instead of clamping everyone to the same time.
  let ms=isNight?4500000+(u32%900001):(defaultNight?2700000:2100000)+(u32%600001);
  const floorMs=isNight || defaultNight?45*60_000:15*60_000;
  const h=hints??{};
  if (h.tired) ms+=isNight?600_000:300_000;
  else if (['initiative','post_turn'].includes(kind)) {
    if (h.exhaustedCalls || h.hasPersonalIntent || h.hasHighResidue) {
      const factor=h.exhaustedCalls?0.55:0.72;
      ms=Math.max(floorMs,Math.round(ms*factor));
    } else if (kind==='post_turn' && (h.isSocialTurn || h.resting)) {
      const extra=isNight?600_000:300_000;
      ms=Math.min(isNight?105*60_000:55*60_000,ms+extra);
    }
  }
  return Math.max(floorMs,ms);
}
