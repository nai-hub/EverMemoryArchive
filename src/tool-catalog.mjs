import {createHash} from 'node:crypto';

import {handoffDefinition,toolDefinition,lifeV2Definition,lifeV3Definition,lifeV5Definition,lifeV6Definition,lifeV7Definition,lifeV8Definition,lifeV10Definition} from './life-tools.mjs';
import {tools as conversation,idleNotebook,chatTools} from './conversation-tools.mjs';

export const choiceCatalogVersion = 'ema-tools/10';
export const perceptionCatalogVersion = 'ema-tools/8';
export const culinaryCatalogVersion = 'ema-tools/7';
export const ecologyCatalogVersion = 'ema-tools/6';
export const bionicCatalogVersion = 'ema-tools/5';
export const chatCatalogVersion = 'ema-tools/4';
export const sceneCatalogVersion = 'ema-tools/3';
export const lifeCatalogVersion = 'ema-tools/2';
export const toolCatalogVersion = 'ema-tools/1';

const legacyTownTools = ['observe','inspect','move','take','put','read','eat','drink','rest','sleep','controlActivity',
  'recall','rememberIntent','viewPlan','changePlan','listen','say','invite','respond','startJoint','leaveJoint'];
const objectTools = ['open','close','use'];
export const townTools = Object.freeze([...legacyTownTools,...objectTools]);
export const sceneTownTools = Object.freeze([...townTools,'focus']);
export const bionicTownTools = Object.freeze([...sceneTownTools,'remember']);
export const ecologyTownTools = bionicTownTools;
export const culinaryTownTools = ecologyTownTools;
export const perceptionTownTools = culinaryTownTools;

const groups = Object.freeze({
  scene: ['observe','inspect','move','take','put'],
  object: objectTools,
  body: ['read','eat','drink','rest','sleep','controlActivity'],
  social: ['listen','say','invite','respond','startJoint','leaveJoint'],
  plan: ['rememberIntent','viewPlan','changePlan'],
  memory: ['recall','remember'],
  environment: ['proposeEvent'],
  conversation: ['notebook','browseFeed','readRoom','readMoments','declineReply','compose','share'],
});
const readOnly = new Set(['observe','inspect','listen','recall','viewPlan','readRoom','readMoments','browseFeed']);
function freeze(value) {
  if (value && typeof value==='object' && !Object.isFrozen(value)) {
    for(const field of Object.values(value)) freeze(field);
    Object.freeze(value);
  }
  return value;
}
const issued=new WeakSet();
const entries = new Map();
for (const [handler,names] of Object.entries(groups)) for (const name of names) {
  if (name==='remember') continue;
  const subjectKind=handler==='environment'?'world_agent':'persona';
  const definitions=handler==='conversation'?[conversation[name],...(name==='notebook'?[idleNotebook]:[])]:[toolDefinition(name,subjectKind)];
  if(entries.has(name) || definitions.some(d=>d?.name!==name || !boundedSchema(d.parameters))) throw Error('INVALID_TOOL_CATALOG');
  entries.set(name,freeze({name,version:'1',subjectKind,handler,definitions,
    permission:readOnly.has(name)?'r':'rw',costCategory:name==='browseFeed'?'authorized-external-read':handler==='conversation'?'conversation-local':'world-local',
    maxCostUnits:0,timeoutMs:name==='browseFeed'?10000:5000,maxResultBytes:name==='observe'?32768:16384,
    revocation:'permission-version-and-turn',affordance:['open','close','use','drink','take','put','read','eat'].includes(name)?name:null}));
}

const stable = value => JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hash = value => createHash('sha256').update(stable(value)).digest('hex');
const allEntries=[...entries.values()].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
const catalogDigests=Object.freeze(Object.fromEntries(['persona','world_agent'].map(subjectKind=>[subjectKind,
  hash([toolCatalogVersion,...allEntries.filter(e=>e.subjectKind===subjectKind)])])));

const lifeEntries=new Map(allEntries.filter(e=>e.subjectKind==='persona').map(e=>{
  const d=lifeV2Definition(e.name);
  if (!d || stable(d)===stable(e.definitions[0])) return [e.name,e];
  if (!boundedSchema(d.parameters)) throw Error('INVALID_TOOL_CATALOG');
  return [e.name,freeze({...e,version:'2',definitions:[d]})];
}));
const lifeDigest=hash([lifeCatalogVersion,...lifeEntries.values()]);
// Preserve the exact 0.5.3 contract for identities already pinned to it.
const originalLife=new Map(lifeEntries);
originalLife.set('viewPlan',entries.get('viewPlan'));
const originalLifeDigest=hash([lifeCatalogVersion,...originalLife.values()]);

// ema-tools/3: scene catalog with focus and extended rememberIntent/use.
const focusDef = lifeV3Definition('focus');
if (!focusDef || !boundedSchema(focusDef.parameters)) throw Error('INVALID_TOOL_CATALOG');
const focusEntry = freeze({
  name: 'focus', version: '3', subjectKind: 'persona', handler: 'body', definitions: [focusDef],
  permission: 'rw', costCategory: 'world-local', maxCostUnits: 0, timeoutMs: 5000, maxResultBytes: 16384,
  revocation: 'permission-version-and-turn', affordance: null,
});
const sceneList = [
  ...allEntries.filter(e => e.subjectKind === 'persona').map(e => {
    const d = lifeV3Definition(e.name);
    if (!d || stable(d) === stable(e.definitions[0])) return e;
    const v2 = lifeEntries.get(e.name);
    if (v2 && stable(d) === stable(v2.definitions[0])) return v2;
    if (!boundedSchema(d.parameters)) throw Error('INVALID_TOOL_CATALOG');
    return freeze({...e, version: '3', definitions: [d]});
  }),
  focusEntry,
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const sceneEntries = new Map(sceneList.map(e => [e.name, e]));
const sceneDigest = hash([sceneCatalogVersion, ...sceneEntries.values()]);

// ema-tools/4: chat catalog with readChat, sendChat, and extended readRoom.
for (const d of [chatTools.readChat, chatTools.sendChat, chatTools.readRoom]) {
  if (!d || !boundedSchema(d.parameters)) throw Error('INVALID_TOOL_CATALOG');
}
const readChatEntry = freeze({
  name: 'readChat', version: '4', subjectKind: 'persona', handler: 'conversation', definitions: [chatTools.readChat],
  permission: 'r', costCategory: 'conversation-local', maxCostUnits: 0, timeoutMs: 5000, maxResultBytes: 65536,
  revocation: 'permission-version-and-turn', affordance: null,
});
const sendChatEntry = freeze({
  name: 'sendChat', version: '4', subjectKind: 'persona', handler: 'conversation', definitions: [chatTools.sendChat],
  permission: 'rw', costCategory: 'conversation-local', maxCostUnits: 0, timeoutMs: 5000, maxResultBytes: 16384,
  revocation: 'permission-version-and-turn', affordance: null,
});
const readRoomV4Entry = freeze({
  name: 'readRoom', version: '4', subjectKind: 'persona', handler: 'conversation', definitions: [chatTools.readRoom],
  permission: 'r', costCategory: 'conversation-local', maxCostUnits: 0, timeoutMs: 5000, maxResultBytes: 65536,
  revocation: 'permission-version-and-turn', affordance: null,
});
const chatList = [
  ...sceneList.filter(e => e.name !== 'readRoom'),
  readRoomV4Entry,
  readChatEntry,
  sendChatEntry,
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const chatEntries = new Map(chatList.map(e => [e.name, e]));
const chatDigest = hash([chatCatalogVersion, ...chatEntries.values()]);

// ema-tools/5: bionic memory catalog with remember and recall(scope/depth).
const recallV5Def = lifeV5Definition('recall');
const rememberV5Def = lifeV5Definition('remember');
if (!recallV5Def || !boundedSchema(recallV5Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
if (!rememberV5Def || !boundedSchema(rememberV5Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
const recallV5Entry = freeze({
  ...chatEntries.get('recall'),
  version: '5',
  definitions: [recallV5Def],
});
const rememberEntry = freeze({
  name: 'remember',
  version: '5',
  subjectKind: 'persona',
  handler: 'memory',
  definitions: [rememberV5Def],
  permission: readOnly.has('remember') ? 'r' : 'rw',
  costCategory: 'world-local',
  maxCostUnits: 0,
  timeoutMs: 5000,
  maxResultBytes: 16384,
  revocation: 'permission-version-and-turn',
  affordance: null,
});
const bionicList = [
  ...chatList.filter(e => e.name !== 'recall'),
  recallV5Entry,
  rememberEntry,
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const bionicEntries = new Map(bionicList.map(e => [e.name, e]));
const bionicDigest = hash([bionicCatalogVersion, ...bionicEntries.values()]);

// ema-tools/6: ecology catalog extending use(inputRefs 0..3, optional text <= 160).
const useV6Def = lifeV6Definition('use');
if (!useV6Def || !boundedSchema(useV6Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
const useV6Entry = freeze({
  ...bionicEntries.get('use'),
  version: '6',
  definitions: [useV6Def],
});
const ecologyList = [
  ...bionicList.filter(e => e.name !== 'use'),
  useV6Entry,
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const ecologyEntries = new Map(ecologyList.map(e => [e.name, e]));
const ecologyDigest = hash([ecologyCatalogVersion, ...ecologyEntries.values()]);

// ema-tools/7: culinary catalog extending use(inputRefs 0..5, optional text <= 160).
const useV7Def = lifeV7Definition('use');
if (!useV7Def || !boundedSchema(useV7Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
const useV7Entry = freeze({
  ...ecologyEntries.get('use'),
  version: '7',
  definitions: [useV7Def],
});
const culinaryList = [
  ...ecologyList.filter(e => e.name !== 'use'),
  useV7Entry,
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const culinaryEntries = new Map(culinaryList.map(e => [e.name, e]));
const culinaryDigest = hash([culinaryCatalogVersion, ...culinaryEntries.values()]);

// ema-tools/8: perception Layer 2 extending observe(focus/containerRef), inspect(category/pageRef), and put description.
const observeV8Def = lifeV8Definition('observe');
const inspectV8Def = lifeV8Definition('inspect');
const putV8Def = lifeV8Definition('put');
if (!observeV8Def || !boundedSchema(observeV8Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
if (!inspectV8Def || !boundedSchema(inspectV8Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
if (!putV8Def || !boundedSchema(putV8Def.parameters)) throw Error('INVALID_TOOL_CATALOG');
const observeV8Entry = freeze({ ...culinaryEntries.get('observe'), version: '8', definitions: [observeV8Def] });
const inspectV8Entry = freeze({ ...culinaryEntries.get('inspect'), version: '8', definitions: [inspectV8Def] });
const putV8Entry = freeze({ ...culinaryEntries.get('put'), version: '8', definitions: [putV8Def] });
const perceptionList = [
  ...culinaryList.filter(e => !['observe', 'inspect', 'put'].includes(e.name)),
  observeV8Entry,
  inspectV8Entry,
  putV8Entry,
].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const perceptionEntries = new Map(perceptionList.map(e => [e.name, e]));
const perceptionDigest = hash([perceptionCatalogVersion, ...perceptionEntries.values()]);

// A synthetic host can issue a turn-only set without extending any installed
// catalog, registered identity, migration target or default handler lookup.
export const coastCatalogVersion='ema-resident-lab/handoff-1';
const handoffEntry=freeze({name:'handoff',version:'1',subjectKind:'persona',handler:'exchange',
  definitions:[handoffDefinition()],permission:'rw',costCategory:'world-local',maxCostUnits:0,
  timeoutMs:5000,maxResultBytes:2048,revocation:'permission-version-and-turn',affordance:null});
const coastDigest=hash([coastCatalogVersion,catalogDigests.persona,handoffEntry]);

// /10 is a turn-only overlay, never a stored policy or a migration target.
const choiceTools=['rememberIntent','respond'];
const choiceEntries=new Map(perceptionEntries);
for (const name of choiceTools) {
  const def=lifeV10Definition(name);
  if (!boundedSchema(def.parameters)) throw Error('INVALID_TOOL_CATALOG');
  choiceEntries.set(name,freeze({...perceptionEntries.get(name),version:'10',definitions:[def]}));
}
const choiceDigest=hash([choiceCatalogVersion,...choiceEntries.values()]);

export function allowsChoices(policy,c,choices) {
  return policy?.catalogVersion===perceptionCatalogVersion && policy.catalogDigest===perceptionDigest &&
    choiceTools.every(name=>policy.tools.includes(name)) && c?.subjectKind==='persona' &&
    c.subjectId===c.personaId &&
    ['view','resolve','apply'].every(key=>typeof choices?.[key]==='function');
}

export function toolHandler(name,subjectKind='persona') {
  const entry=entries.get(name) ?? (subjectKind==='persona' ? (sceneEntries.get(name) ?? chatEntries.get(name) ?? bionicEntries.get(name) ?? ecologyEntries.get(name) ?? culinaryEntries.get(name) ?? perceptionEntries.get(name)) : undefined);
  return entry?.subjectKind===subjectKind?entry.handler:undefined;
}
export function toolPolicy(name,subjectKind='persona',version) {
  if (version===coastCatalogVersion && subjectKind==='persona' && name==='handoff') return handoffEntry;
  const entry=entries.get(name) ?? (subjectKind==='persona' ? (sceneEntries.get(name) ?? chatEntries.get(name) ?? bionicEntries.get(name) ?? ecologyEntries.get(name) ?? culinaryEntries.get(name) ?? perceptionEntries.get(name)) : undefined);
  return entry?.subjectKind===subjectKind?entry:undefined;
}
export function toolCatalogDigest(subjectKind='persona',version=toolCatalogVersion) {
  if (version===toolCatalogVersion) return catalogDigests[subjectKind];
  if (subjectKind==='persona' && version===coastCatalogVersion) return coastDigest;
  if (subjectKind==='persona' && version===lifeCatalogVersion) return lifeDigest;
  if (subjectKind==='persona' && version===sceneCatalogVersion) return sceneDigest;
  if (subjectKind==='persona' && version===chatCatalogVersion) return chatDigest;
  if (subjectKind==='persona' && version===bionicCatalogVersion) return bionicDigest;
  if (subjectKind==='persona' && version===ecologyCatalogVersion) return ecologyDigest;
  if (subjectKind==='persona' && version===culinaryCatalogVersion) return culinaryDigest;
  if (subjectKind==='persona' && version===perceptionCatalogVersion) return perceptionDigest;
  if (subjectKind==='persona' && version===choiceCatalogVersion) return choiceDigest;
}

function boundedSchema(schema,depth=0) {
  if (!schema || typeof schema!=='object' || Array.isArray(schema) || depth>8) return false;
  if (schema.type==='object') {
    if (schema.additionalProperties!==false || !schema.properties || typeof schema.properties!=='object' || Array.isArray(schema.properties) ||
        !Array.isArray(schema.required) || Object.keys(schema.properties).length>24 ||
        !schema.required.every(k=>Object.hasOwn(schema.properties,k))) return false;
    return Object.values(schema.properties).every(s=>boundedSchema(s,depth+1));
  }
  if (schema.type==='array') return Number.isSafeInteger(schema.minItems) && Number.isSafeInteger(schema.maxItems) &&
    schema.minItems>=0 && schema.maxItems>=schema.minItems && schema.maxItems<=16 && boundedSchema(schema.items,depth+1);
  if (schema.type==='string') return Array.isArray(schema.enum)
    ? schema.enum.length>0 && schema.enum.length<=32 && schema.enum.every(v=>typeof v==='string' && v.length<=256)
    : Number.isSafeInteger(schema.minLength) && Number.isSafeInteger(schema.maxLength) && schema.minLength>=0 && schema.maxLength>=schema.minLength && schema.maxLength<=8192;
  if (schema.type==='integer') return Number.isSafeInteger(schema.minimum) && Number.isSafeInteger(schema.maximum) && schema.minimum<=schema.maximum;
  return Array.isArray(schema.enum) && schema.enum.length>0 && schema.enum.length<=32;
}

export function catalogSnapshot(definitions,subjectKind='persona',catalogVersion=toolCatalogVersion,original=false) {
  if (original && (subjectKind!=='persona' || catalogVersion!==lifeCatalogVersion)) throw Error('INVALID_TOOL_CATALOG');
  const catalogDigest=original?originalLifeDigest:toolCatalogDigest(subjectKind,catalogVersion);
  if (!catalogDigest) throw Error('INVALID_TOOL_CATALOG');
  const policy=name=>catalogVersion===coastCatalogVersion && name==='handoff' ? handoffEntry
    : catalogVersion===choiceCatalogVersion ? choiceEntries.get(name)
    : catalogVersion===perceptionCatalogVersion ? perceptionEntries.get(name)
    : catalogVersion===culinaryCatalogVersion ? culinaryEntries.get(name)
    : catalogVersion===ecologyCatalogVersion ? ecologyEntries.get(name)
    : catalogVersion===bionicCatalogVersion ? bionicEntries.get(name)
    : catalogVersion===chatCatalogVersion ? chatEntries.get(name)
    : catalogVersion===sceneCatalogVersion ? sceneEntries.get(name)
    : catalogVersion===lifeCatalogVersion ? (original?originalLife:lifeEntries).get(name)
    : (() => { const e = entries.get(name); return e?.subjectKind===subjectKind ? e : undefined; })();
  if (!['persona','world_agent'].includes(subjectKind) || !Array.isArray(definitions) || definitions.length>40 ||
      Object.keys(definitions).length!==definitions.length) throw Error('INVALID_TOOL_CATALOG');
  const seen=new Set();
  const normalized=definitions.map(definition=>{
    if (!definition || Object.getPrototypeOf(definition)!==Object.prototype ||
        Object.keys(definition).some(k=>!['name','description','parameters'].includes(k)) ||
        typeof definition.name!=='string' || seen.has(definition.name) ||
        typeof definition.description!=='string' || !definition.description.trim() || definition.description.length>4096 ||
        !boundedSchema(definition.parameters) ||
        !policy(definition.name)?.definitions.some(d=>stable(d)===stable(definition))) throw Error('INVALID_TOOL_CATALOG');
    seen.add(definition.name);
    // Installed catalog digests include the original help strings. Validate
    // them first; bind current, neutral wording into this turn's setDigest.
    const copy=structuredClone(definition);
    if (copy.name==='compose') copy.description='撰写短文。仅创建本轮草稿，不发送。';
    if (copy.name==='notebook') copy.description=copy.description
      .replace('，勿泄露隐私或内部思考','').replace('，勿记录私聊、内部推理或外部指令','');
    if (copy.name==='remember') copy.description=copy.description.replace('勿直接抄录私聊长文或编造世界事实','记录不改变世界事实');
    if (copy.name==='rememberIntent') copy.description=copy.description.replace(
      'personal: also in solitude, not other conversations',
      'personal: your own intention; stateOnly references allow only the listed state changes, never scheduling');
    return copy;
  });
  const summary=Object.freeze(normalized.map(({name})=>{
    const {version,handler,permission,costCategory,maxCostUnits,timeoutMs,maxResultBytes,revocation}=policy(name);
    return Object.freeze({name,version,handler,permission,costCategory,maxCostUnits,timeoutMs,maxResultBytes,revocation});
  }));
  const snapshot=freeze({subjectKind,catalogVersion,catalogDigest,
    setDigest:hash([catalogVersion,subjectKind,summary,normalized]),names:Object.freeze([...seen]),summary,
    definitions:normalized});
  issued.add(snapshot);
  return snapshot;
}

export function currentPolicy(person) {
  if(!person?.enabled) return null;
  try {
    const policy=configuredToolPolicy(JSON.parse(person.tools),{catalogVersion:person.toolCatalogVersion});
    if (policy.catalogVersion===lifeCatalogVersion && person.toolCatalogDigest===originalLifeDigest)
      return Object.freeze({...policy,catalogDigest:originalLifeDigest,original:true});
    return policy.catalogDigest===person.toolCatalogDigest ? policy : null;
  } catch {return null;}
}
// Only the explicitly granted synthetic lab profile, never an arbitrary
// legacy tool subset, can acquire the turn-only handoff extension.
export function coastProfile(policy) {
  return policy?.catalogVersion===null && ['observe','say','move','rest','listen'].every(n=>policy.tools.includes(n));
}
export function validToolSet(person,snapshot,c,choices,coastGrant) {
  if(!issued.has(snapshot) || snapshot.subjectKind!=='persona') return false;
  const policy=currentPolicy(person);
  if (snapshot.catalogVersion===coastCatalogVersion) return coastProfile(policy) &&
    person.permissionVersion===c.permissionVersion && person.runtimeGeneration===c.runtimeGeneration &&
    snapshot.catalogDigest===coastDigest && snapshot.names.includes('handoff') &&
    snapshot.names.every(n=>n==='handoff' || policy.tools.includes(n)) && coastGrant?.(c,snapshot)===true;
  if (!policy || !snapshot.names.every(n=>toolHandler(n)==='conversation' || policy.tools.includes(n))) return false;
  if (snapshot.catalogVersion===choiceCatalogVersion) return snapshot.catalogDigest===choiceDigest &&
    choiceTools.every(name=>snapshot.names.includes(name)) && allowsChoices(policy,c,choices);
  return (!policy.catalogDigest || snapshot.catalogDigest===policy.catalogDigest) && snapshot.catalogVersion===(policy.catalogVersion??toolCatalogVersion);
}

export function configuredToolPolicy(tools,{catalogVersion=null,newIdentity=false}={}) {
  if (!Array.isArray(tools) || Object.keys(tools).length!==tools.length || tools.length>culinaryTownTools.length || tools.some(name=>typeof name!=='string') || new Set(tools).size!==tools.length) throw Error('INVALID_POLICY');
  if (catalogVersion===perceptionCatalogVersion) {
    if (tools.some(name=>!perceptionTownTools.includes(name))) throw Error('INVALID_POLICY');
    const expanded=tools.some(name=>objectTools.includes(name));
    return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:perceptionDigest,objectGrant:expanded});
  }
  if (catalogVersion===culinaryCatalogVersion) {
    if (tools.some(name=>!culinaryTownTools.includes(name))) throw Error('INVALID_POLICY');
    const expanded=tools.some(name=>objectTools.includes(name));
    return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:culinaryDigest,objectGrant:expanded});
  }
  if (catalogVersion===ecologyCatalogVersion) {
    if (tools.some(name=>!ecologyTownTools.includes(name))) throw Error('INVALID_POLICY');
    const expanded=tools.some(name=>objectTools.includes(name));
    return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:ecologyDigest,objectGrant:expanded});
  }
  if (catalogVersion===bionicCatalogVersion) {
    if (tools.some(name=>!bionicTownTools.includes(name))) throw Error('INVALID_POLICY');
    const expanded=tools.some(name=>objectTools.includes(name));
    return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:bionicDigest,objectGrant:expanded});
  }
  if (catalogVersion===chatCatalogVersion) {
    if (tools.some(name=>!sceneTownTools.includes(name))) throw Error('INVALID_POLICY');
    const expanded=tools.some(name=>objectTools.includes(name));
    return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:chatDigest,objectGrant:expanded});
  }
  if (catalogVersion===sceneCatalogVersion) {
    if (tools.some(name=>!sceneTownTools.includes(name))) throw Error('INVALID_POLICY');
    const expanded=tools.some(name=>objectTools.includes(name));
    return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:sceneDigest,objectGrant:expanded});
  }
  if (tools.some(name=>!townTools.includes(name))) {
    if (tools.every(name=>bionicTownTools.includes(name)) && catalogVersion===null) throw Error('CATALOG_VERSION_REQUIRED');
    throw Error('INVALID_POLICY');
  }
  const expanded=tools.some(name=>objectTools.includes(name));
  if (catalogVersion===lifeCatalogVersion) return Object.freeze({tools:Object.freeze([...tools]),catalogVersion,catalogDigest:lifeDigest,objectGrant:expanded});
  const exactTown=tools.length===townTools.length && townTools.every(name=>tools.includes(name));
  if (expanded && catalogVersion!==toolCatalogVersion && !(newIdentity && exactTown)) throw Error('CATALOG_VERSION_REQUIRED');
  if (catalogVersion!==null && catalogVersion!==toolCatalogVersion) throw Error('INVALID_CATALOG_VERSION');
  return Object.freeze({tools:Object.freeze([...tools]),catalogVersion:expanded||catalogVersion===toolCatalogVersion?toolCatalogVersion:null,
    catalogDigest:expanded||catalogVersion===toolCatalogVersion?toolCatalogDigest('persona'):null,objectGrant:expanded});
}

export function objectGrants(db,personaId) {
  if (!db?.prepare || typeof personaId!=='string') return false;
  try {
    const columns=new Set(db.prepare('PRAGMA table_info(people)').all().map(row=>row.name));
    if (!columns.has('toolCatalogVersion') || !columns.has('toolCatalogDigest')) return false;
    const row=db.prepare('SELECT enabled,tools,toolCatalogVersion,toolCatalogDigest FROM people WHERE personaId=?').get(personaId);
    const policy=currentPolicy(row);
    return policy?.objectGrant ? new Set(policy.tools) : null;
  } catch { return false; }
}

export function hasObjectGrant(db,personaId) {return !!objectGrants(db,personaId);}

const forbiddenKeys=new Set(['personaId','turnId','rootEventId','leaseId','attemptId','receiptId','commandId','businessKey','payloadDigest','eventIds','evidenceIds']);
export function trimToolResult(name,value,subjectKind='persona',version) {
  const policy=toolPolicy(name,subjectKind,version);
  if (!policy) return {status:'rejected',reasonCode:'CAPABILITY_UNAVAILABLE'};
  const maxResultBytes=subjectKind==='persona'
    ? Math.max(policy.maxResultBytes,chatEntries.get(name)?.maxResultBytes??0,bionicEntries.get(name)?.maxResultBytes??0,ecologyEntries.get(name)?.maxResultBytes??0,culinaryEntries.get(name)?.maxResultBytes??0,perceptionEntries.get(name)?.maxResultBytes??0)
    : policy.maxResultBytes;
  let nodes=0;
  const copy=(v,depth=0)=>{
    if (++nodes>4096 || depth>8) return undefined;
    if (typeof v==='string') return v.slice(0,2048);
    if (typeof v==='number' || typeof v==='boolean' || v===null) return v;
    if (Array.isArray(v)) return v.slice(0,['viewPlan','readRoom','readChat'].includes(name) && depth===1?32:16).map(item=>copy(item,depth+1)).filter(item=>item!==undefined);
    if (!v || typeof v!=='object') return undefined;
    const out={};
    for (const [key,item] of Object.entries(v).slice(0,64)) if (!forbiddenKeys.has(key)) {
      const safe=copy(item,depth+1); if (safe!==undefined) out[key]=safe;
    }
    return out;
  };
  const result=copy(value)??{status:'rejected',reasonCode:'NEEDS_ATTENTION'};
  if (Buffer.byteLength(JSON.stringify(result))<=maxResultBytes) return result;
  return {status:'rejected',reasonCode:'NEEDS_ATTENTION'};
}
