// Opaque references include HMAC base64url values as well as legacy scoped refs.
const ref = {type:'string',minLength:1,maxLength:128,pattern:'^[A-Za-z0-9_.:-]+$'};
const reference = new RegExp(ref.pattern,'u');
const text = {type:'string',minLength:1,maxLength:256};
const object = (properties,required=Object.keys(properties)) => ({type:'object',properties,required,additionalProperties:false});
const int = (minimum,maximum) => ({type:'integer',minimum,maximum});
const window = object({startAt:int(0,Number.MAX_SAFE_INTEGER),endAt:int(1,Number.MAX_SAFE_INTEGER),timeZone:{enum:['UTC']}});
const action = (...values) => ({type:'string',enum:values});
const duration = int(1,86400);
const sceneSchemas = new Map([
  ['inspect',object({targetRef:ref})],['move',object({destinationRef:ref})],
  ['take',object({itemRef:ref})],['put',object({itemRef:ref,destinationRef:ref})],
]);
const personaSchemas = new Map([
  ['observe',object({areaRef:ref},[])],
  ...['open','close'].map(name=>[name,object({targetRef:ref})]),
  ['use',object({targetRef:ref,affordanceRef:ref,inputRefs:{type:'array',items:ref,minItems:1,maxItems:1}})],
  ['recall',object({query:{...text,maxLength:128}})],
  ['rememberIntent',object({operation:action('create','revise','withdraw'),text,intentRef:ref},['operation'])],
  ['viewPlan',object({timeWindow:window})],
  ['changePlan',object({operation:action('add','reschedule','cancel'),planRef:ref,itemRef:ref,goalRef:ref,timeWindow:window},['operation','planRef'])],
  ...['read','eat','drink'].map(name=>[name,object({itemRef:ref})]),
  ...['rest','sleep'].map(name=>[name,object({duration})]),
  ['controlActivity',object({activityRef:ref,operation:action('pause','resume','cancel')})],
  ['listen',object({directionRef:ref},[])],
  ['say',object({text,targetRef:ref},['text'])],
  ['invite',object({targetRef:ref,goalRef:ref,timeWindow:window,text,invitationRef:ref},['targetRef','goalRef','timeWindow'])],
  ['respond',object({invitationRef:ref,decision:action('accept','decline','reschedule'),timeWindow:window},['invitationRef','decision'])],
  ['startJoint',object({invitationRef:ref})],
  ['leaveJoint',object({activityRef:ref})],
]);
const worldAgentSchemas = new Map([
  ['proposeEvent',object({opportunityRef:ref,kind:ref,sourceRef:ref,scopeRef:ref,effectiveWindow:window,recoveryRef:ref})],
]);
const explanations={
  rememberIntent:'create: text; revise: intentRef + text; withdraw: intentRef. No plan is made.',
  changePlan:'add: goalRef + timeWindow; reschedule: itemRef + timeWindow; cancel: itemRef. Adjacent travel authorizes one move. Intent goals are reminders only.',
  viewPlan:'Your own plans in a half-open UTC window, using world seconds.',
  recall:'Search your own past evidence; not a current observation.',
  listen:'Listen for sounds audible to you here when spoken. Adjacent sounds remain indistinct.',
  say:'Speak at your current place; optional targetRef must be presently visible.',
  invite:'Propose a timed joint activity to a visible peer; include invitationRef to reschedule an existing invitation.',
  respond:'Respond to a visible proposer for the current invitation revision. Supply timeWindow only for rescheduling.',
  startJoint:'Start an agreed joint activity for a mutually accepted invitation within its timeWindow.',
  leaveJoint:'Leave an active joint activity without cancelling the other participant.',
  observe:'Observe this area. Choose any pages[].areaRef from the current local observation to view that page.',
  open:'Open one reachable object using its current reference. Opening does not reveal hidden contents by itself.',
  close:'Close one reachable object using its current reference.',
  use:'Use one visible declared affordance with exactly one authorized input reference; text cannot create affordances.',
  proposeEvent:'World agent only: propose a sourced environment change for an active opportunity.',
};
// Lab-only overlay; never register in the installed persona schemas.
const handoffArgs=object({ref});
export const validHandoff=args=>conforms(args,handoffArgs);
export function handoffDefinition() {
  return {name:'handoff',description:'实物交接：用 scene.handoffs 中所选操作的 ref。提议不交货，接受才转交；也可不处理。',
    parameters:structuredClone(handoffArgs)};
}
function kindOf(subject) {
  return typeof subject==='string' ? subject : subject?.subjectKind ?? 'persona';
}
function mapFor(subject) {
  const kind = kindOf(subject);
  if (kind==='persona') return personaSchemas;
  if (kind==='world_agent') return worldAgentSchemas;
  return null;
}
export function lifeDefinition(name,subject='persona') {
  const map = mapFor(subject);
  if (map?.has(name)) return {name,description:explanations[name]??`Local ${name}`,parameters:structuredClone(map.get(name))};
}
export function toolDefinition(name,subject='persona') {
  if(kindOf(subject)==='persona' && sceneSchemas.has(name)) return {name,
    description:`Local ${name}; only current visible references`,parameters:structuredClone(sceneSchemas.get(name))};
  return lifeDefinition(name,subject);
}
export function validArgs(name,args,subject='persona') {
  if(kindOf(subject)==='persona' && sceneSchemas.has(name)) return conforms(args,sceneSchemas.get(name));
  return validLife(name,args,subject);
}
function conforms(v,s) {
  if (s.type==='array') return Array.isArray(v) && v.length>=s.minItems && v.length<=s.maxItems && Object.keys(v).length===v.length && Array.from(v).every(item=>conforms(item,s.items));
  if (s.enum) return s.enum.includes(v);
  if (s===ref) return typeof v==='string' && v.length<=ref.maxLength && reference.test(v);
  if (s.type==='string') return typeof v==='string' && !!v.trim() && v.length<=s.maxLength && v.isWellFormed() && !v.includes('\0');
  if (s.type==='integer') return Number.isSafeInteger(v) && v>=s.minimum && v<=s.maximum;
  return v!==null && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype &&
    s.required.every(k=>Object.hasOwn(v,k)) && Reflect.ownKeys(v).every(k=>{
      const d=Object.getOwnPropertyDescriptor(v,k);
      return d.enumerable && Object.hasOwn(d,'value') && Object.hasOwn(s.properties,k) && conforms(d.value,s.properties[k]);
    });
}
export function validLife(name,args,subject='persona') {
  const map = mapFor(subject);
  if (!map?.has(name) || !conforms(args,map.get(name))) return false;
  const w=args.timeWindow ?? args.effectiveWindow;
  if (w && w.startAt>=w.endAt) return false;
  if (name==='rememberIntent') return ('intentRef' in args)===(args.operation!=='create') && ('text' in args)===(args.operation!=='withdraw');
  if (name==='changePlan') return ('itemRef' in args)===(args.operation!=='add') && ('goalRef' in args)===(args.operation==='add') && !!args.timeWindow===(args.operation!=='cancel');
  if (name==='respond') return ('timeWindow' in args)===(args.decision==='reschedule');
  return true;
}
// Arguments are the SDK's completed native field, never assistant text. Compare
// key counts including nested windows so escaped or duplicate keys fail closed.
export function argumentsOf(raw) {
  if (typeof raw!=='string' || raw.length>2048) return null;
  try {
    const parsed=JSON.parse(raw);
    if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) return null;
    const keys=raw.match(/"(?:[^"\\]|\\.)*"\s*:/gu)??[];
    const count=obj=>(Array.isArray(obj)?0:Object.keys(obj).length)+Object.values(obj).reduce((n,v)=>n+(v && typeof v==='object'?count(v):0),0);
    return keys.length===count(parsed)?parsed:null;
  } catch {return null;}
}

// The original catalog and its digest remain available to existing identities.
const edits = {
  declineOpportunity:['opportunityRef'], suspend:['intentRef'], resume:['intentRef'], stopHabit:['habitRef'],
  interpret:['sourceRef','text','polarity','dimension','uncertain'],
  clarify:['sourceRef','text','polarity','dimension','priorRef'],
  reviseCommitment:['commitmentRef','text','deadline'], withdrawCommitment:['commitmentRef'],
};
const extended = new Map([
  ['viewPlan',object({timeWindow:window,pageRef:ref},['timeWindow'])],
  ['rememberIntent',object({operation:action('create','revise','withdraw','commit',...Object.keys(edits)),
    text,intentRef:ref,opportunityRef:ref,habitRef:ref,priorRef:ref,sourceRef:ref,commitmentRef:ref,
    polarity:action('positive','neutral','negative'),dimension:action('familiarity','trust','warmth','caution'),
    uncertain:{type:'boolean',enum:[true,false]},deadline:int(1,Number.MAX_SAFE_INTEGER),
    action:action('say','read','put'),itemRef:ref,destinationRef:ref},['operation'])],
  ...['say','put','changePlan','read'].map(name=>{
    const base=personaSchemas.get(name)??sceneSchemas.get(name);
    return [name,object({...base.properties,commitmentRef:ref,...(name==='read'?{choice:action('voluntary')}:{})},base.required)];
  }),
]);
const extendedHelp = {
  viewPlan:'View your own plans in a UTC window. For another page reuse timeWindow with a returned pageRef in this turn. A stale commitment still reserves its slot until you explicitly cancel the plan.',
  rememberIntent:`${explanations.rememberIntent} suspend/resume: intentRef. stopHabit: habitRef. declineOpportunity: opportunityRef. commit: sourceRef from personal interaction, text, deadline (UTC world seconds), action (say to source peer, read + itemRef, put + itemRef + destinationRef). reviseCommitment: commitmentRef, text, deadline. withdrawCommitment: commitmentRef. interpret: sourceRef, text, dimension, polarity, uncertain. clarify: new sourceRef, priorRef, text, dimension, polarity.`,
  changePlan:'add: goalRef (adjacent destination, known route, or intention reminder) and timeWindow. A route authorizes both listed moves. Optional commitmentRef links a goal without fulfilling it. reschedule: itemRef and timeWindow. cancel: itemRef.',
  read:'Begin reading. Only specify choice=voluntary for a free selection. For an obligation use commitmentRef instead.',
  say:'Speak here. To act on a commitment specify commitmentRef and the visible peer targetRef.',
  put:'Put a held object at destinationRef. Use commitmentRef only for the specified object and storage.',
};
export function lifeV2Definition(name) {
  return extended.has(name) ? {name,description:extendedHelp[name],parameters:structuredClone(extended.get(name))} : toolDefinition(name);
}
export function validV2(name,args) {
  if (validArgs(name,args)) return true;
  if (!extended.has(name) || !conforms(args,extended.get(name))) return false;
  if (name==='rememberIntent') {
    const fields=args.operation==='commit' ? ['sourceRef','text','deadline','action',
      ...(args.action==='say'?[]:['itemRef']),...(args.action==='put'?['destinationRef']:[])] :
      Object.hasOwn(edits,args.operation) && edits[args.operation];
    return !!fields && Object.keys(args).length===fields.length+1 && fields.every(k=>Object.hasOwn(args,k));
  }
  if (name==='viewPlan') return args.timeWindow.startAt<args.timeWindow.endAt;
  const {choice,commitmentRef,...base}=args;
  if ((choice && commitmentRef) || (name==='say' && !args.targetRef) || (name==='changePlan' && args.operation==='cancel')) return false;
  return validArgs(name,base);
}

// ema-tools/3: scene observation focus and extended intention retention/timing.
const v3IntentProps = {
  ...extended.get('rememberIntent').properties,
  reconsiderAt: int(0, Number.MAX_SAFE_INTEGER),
  expiresAt: int(1, Number.MAX_SAFE_INTEGER),
  targetRef: ref,
  scope: action('session', 'personal'),
};
const v3Extended = new Map([
  ['focus', object({targetRef: ref, duration})],
  ['use', object({targetRef: ref, affordanceRef: ref, inputRefs: {type: 'array', items: ref, minItems: 0, maxItems: 1}}, ['targetRef', 'affordanceRef'])],
  ['rememberIntent', object(v3IntentProps, ['operation'])],
]);
const v3Help = {
  focus: 'Keep your attention on one currently visible target for duration world seconds.',
  use: 'Use one visible declared affordance, with an authorized input reference when the affordance requires input.',
  rememberIntent: `${extendedHelp.rememberIntent} Optional on create/revise: reconsiderAt (UTC world seconds >= 0), expiresAt (> 0 and > reconsiderAt), targetRef (current reachable target), scope (session: original scope only; personal: also in solitude, not other conversations).`,
};
export function lifeV3Definition(name) {
  if (v3Extended.has(name)) return {name, description: v3Help[name], parameters: structuredClone(v3Extended.get(name))};
  return lifeV2Definition(name);
}
export function validV3(name, args) {
  if (name === 'focus') return conforms(args, v3Extended.get('focus'));
  if (name === 'use') return conforms(args, v3Extended.get('use'));
  if (validV2(name, args)) return true;
  if (name !== 'rememberIntent' || !conforms(args, v3Extended.get('rememberIntent'))) return false;
  if (args.operation !== 'create' && args.operation !== 'revise') return false;
  if (args.operation === 'create' && ('intentRef' in args || !('text' in args))) return false;
  if (args.operation === 'revise' && (!('intentRef' in args) || !('text' in args))) return false;
  const allowed = new Set(args.operation === 'create'
    ? ['operation', 'text', 'reconsiderAt', 'expiresAt', 'targetRef', 'scope']
    : ['operation', 'intentRef', 'text', 'reconsiderAt', 'expiresAt', 'targetRef', 'scope']);
  if (Object.keys(args).some(k => !allowed.has(k))) return false;
  if (args.reconsiderAt !== undefined && args.expiresAt !== undefined && args.expiresAt <= args.reconsiderAt) return false;
  return true;
}

// ema-tools/5: bionic memory tool (remember) and recall depth/scope extension.
const rememberItemProps = {
  operation: action('store', 'revise', 'forget'),
  kind: action('self_alias', 'owner_alias', 'preference', 'trait', 'fact', 'boundary', 'relationship_note', 'wish'),
  subject: {...text, maxLength: 64},
  value: {...text, maxLength: 200},
  visibility: action('personal', 'public'),
  cognitionRef: ref,
  salience: int(1, 10),
  targetHint: {...text, maxLength: 128},
};
const v5Extended = new Map([
  ['remember', object({
    ...rememberItemProps,
    items: {type: 'array', minItems: 1, maxItems: 4, items: object(rememberItemProps, ['operation'])},
  }, [])],
  ['recall', object({
    query: {...text, maxLength: 128},
    scope: action('all', 'personal', 'public', 'session', 'cognitions', 'notes'),
    depth: action('surface', 'deep'),
  }, ['query'])],
]);
const v5Help = {
  remember: '自主总结并写入、修正或淡忘自己大脑中的重要认知、称呼约定、喜好、性格变化、相处边界、对某人的印象或想做的念头（wish）。只写简明要点（<=200字），勿直接抄录私聊长文或编造世界事实。',
  recall: `${explanations.recall} Optional scope filters sources; depth=deep (default) searches all reachability layers, depth=surface searches vivid and summary memories only.`,
};
export function lifeV5Definition(name) {
  if (v5Extended.has(name)) return {name, description: v5Help[name], parameters: structuredClone(v5Extended.get(name))};
  return lifeV3Definition(name);
}
function validRememberEntry(entry) {
  if (entry.operation === 'store') {
    if (!('kind' in entry) || !('subject' in entry) || !('value' in entry) || ('cognitionRef' in entry)) return false;
    if ('targetHint' in entry && entry.kind !== 'wish') return false;
    return true;
  }
  if (entry.operation === 'revise') {
    if (!('cognitionRef' in entry) || !('value' in entry)) return false;
    if ('kind' in entry || 'targetHint' in entry) return false;
    return true;
  }
  if (entry.operation === 'forget') {
    if (!('cognitionRef' in entry)) return false;
    return Object.keys(entry).every(k => k === 'operation' || k === 'cognitionRef');
  }
  return false;
}
export function validV5(name, args) {
  if (name === 'remember') {
    if (!conforms(args, v5Extended.get('remember'))) return false;
    if ('items' in args) {
      return Object.keys(args).length === 1 && Array.isArray(args.items) &&
        args.items.length >= 1 && args.items.length <= 4 && args.items.every(validRememberEntry);
    }
    return 'operation' in args && validRememberEntry(args);
  }
  if (name === 'recall') return conforms(args, v5Extended.get('recall'));
  return validV3(name, args);
}

// ema-tools/6: ecology catalog extending use with 0..3 inputRefs and optional declarative text.
const v6Extended = new Map([
  ['use', object({
    targetRef: ref,
    affordanceRef: ref,
    inputRefs: {type: 'array', items: ref, minItems: 0, maxItems: 3},
    text: {...text, maxLength: 160},
  }, ['targetRef', 'affordanceRef'])],
]);
const v6Help = {
  use: 'Use one visible declared affordance, with up to 3 authorized input references or optional text when the affordance accepts text.',
};
export function lifeV6Definition(name) {
  if (v6Extended.has(name)) return {name, description: v6Help[name], parameters: structuredClone(v6Extended.get(name))};
  return lifeV5Definition(name);
}
export function validV6(name, args) {
  if (name === 'use') {
    if (!conforms(args, v6Extended.get('use'))) return false;
    if ('text' in args && !args.text.trim()) return false;
    return true;
  }
  return validV5(name, args);
}

// ema-tools/7: culinary catalog extending use with 0..5 inputRefs and optional declarative text.
const v7Extended = new Map([
  ['use', object({
    targetRef: ref,
    affordanceRef: ref,
    inputRefs: {type: 'array', items: ref, minItems: 0, maxItems: 5},
    text: {...text, maxLength: 160},
  }, ['targetRef', 'affordanceRef'])],
]);
const v7Help = {
  use: 'Use one visible declared affordance, with up to 5 authorized input references or optional text when the affordance accepts text.',
};
export function lifeV7Definition(name) {
  if (v7Extended.has(name)) return {name, description: v7Help[name], parameters: structuredClone(v7Extended.get(name))};
  return lifeV5Definition(name);
}
export function validV7(name, args) {
  if (name === 'use') {
    if (!conforms(args, v7Extended.get('use'))) return false;
    if ('text' in args && !args.text.trim()) return false;
    return true;
  }
  return validV5(name, args);
}

// ema-tools/8: perception Layer 2 (coarse visual focus, open container browsing, serial put guidance).
const visualFocusEnum = action(
  "all", "people", "exits", "facilities", "sights",
  "books", "food_and_drink", "ingredients", "vessels_and_tools", "plants_and_decor"
);
const containerCategoryEnum = action(
  "books", "food_and_drink", "ingredients", "vessels_and_tools", "plants_and_decor"
);
const v8Extended = new Map([
  ["observe", object({
    areaRef: ref,
    focus: visualFocusEnum,
    containerRef: ref,
  }, [])],
  ["inspect", object({
    targetRef: ref,
    category: containerCategoryEnum,
    pageRef: ref,
  }, ["targetRef"])],
  ["put", object({...extended.get("put").properties}, extended.get("put").required)],
]);
const v8Help = {
  observe: `${explanations.observe} Optional focus narrows visible items/sections by coarse visual category (no free-text keywords); optional containerRef inspects inside one currently open, reachable container.`,
  inspect: "Local inspect; only current visible references. For an already-open container, optional category filters by coarse visual category and optional pageRef browses pages.",
  put: `${extendedHelp.put} 连续往同一容器/书架放入多件物品时，请勿在单轮并行调用多次 put；每次放入成功后请使用回执返回的新 destinationRef 再放下一件。`,
};
export function lifeV8Definition(name, subject = "persona") {
  if (kindOf(subject) !== "persona") return toolDefinition(name, subject);
  if (v8Extended.has(name)) return {name, description: v8Help[name], parameters: structuredClone(v8Extended.get(name))};
  return lifeV7Definition(name);
}
export function validV8(name, args, subject = "persona") {
  if (kindOf(subject) !== "persona") return validArgs(name, args, subject);
  if (name === "observe") return conforms(args, v8Extended.get("observe"));
  if (name === "inspect") return conforms(args, v8Extended.get("inspect"));
  return validV7(name, args);
}

// ema-tools/10: a choice records intent only. Keep the /8 invitation and
// commitment shapes separate, even where field names or decisions overlap.
const proposal = object({operation:action('propose'),destinationRef:ref});
const response = object({proposalRef:ref,decision:action('accept','decline','defer','withdraw')});
export function lifeV10Definition(name,subject='persona') {
  const def=lifeV8Definition(name,subject);
  if (kindOf(subject)!=='persona') return def;
  if (name==='rememberIntent') {
    def.parameters.properties.operation.enum.push('propose');
    def.description+=' Alternatively, propose: only operation and destinationRef from plan.choices.destinations. Records your proposal, not a move.';
  } else if (name==='respond') {
    const {properties}=def.parameters;
    properties.proposalRef=structuredClone(ref);
    properties.decision.enum.push('defer','withdraw');
    def.parameters.required=['decision'];
    def.description+=' For invitations use invitationRef and accept/decline/reschedule. Alternatively, use only proposalRef and a listed decision (accept/decline/defer/withdraw) from plan.choices.proposals. Records your choice, not a move.';
  }
  return def;
}
export function isChoiceCall(name,args) {
  return (name==='rememberIntent' && conforms(args,proposal)) || (name==='respond' && conforms(args,response));
}
export function validV10(name,args,subject='persona') {
  return validV8(name,args,subject) || (kindOf(subject)==='persona' && isChoiceCall(name,args));
}
