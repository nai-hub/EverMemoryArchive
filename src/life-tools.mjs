import {id} from './runtime.mjs';
const ref = {type:'string',minLength:1,maxLength:128,pattern:'^[A-Za-z0-9_.:-]+$'};
const text = {type:'string',minLength:1,maxLength:256};
const object = (properties,required=Object.keys(properties)) => ({type:'object',properties,required,additionalProperties:false});
const int = (minimum,maximum) => ({type:'integer',minimum,maximum});
const window = object({startAt:int(0,Number.MAX_SAFE_INTEGER),endAt:int(1,Number.MAX_SAFE_INTEGER),timeZone:{enum:['UTC']}});
const action = (...values) => ({type:'string',enum:values});
const duration = int(1,86400);
const schemas = new Map([
  ['recall',object({query:{...text,maxLength:128}})],
  ['rememberIntent',object({operation:action('create','revise','withdraw'),text,intentRef:ref},['operation'])],
  ['viewPlan',object({timeWindow:window})],
  ['changePlan',object({operation:action('add','reschedule','cancel'),planRef:ref,itemRef:ref,goalRef:ref,timeWindow:window},['operation','planRef'])],
  ...['read','eat','drink'].map(name=>[name,object({itemRef:ref})]),
  ...['rest','sleep'].map(name=>[name,object({duration})]),
  ['controlActivity',object({activityRef:ref,operation:action('pause','resume','cancel')})],
]);
const explanations={
  rememberIntent:'create: text; revise: intentRef + text; withdraw: intentRef. No plan is made.',
  changePlan:'add: goalRef + timeWindow; reschedule: itemRef + timeWindow; cancel: itemRef. Adjacent travel authorizes one move. Intent goals are reminders only.',
  viewPlan:'Your own plans in a half-open UTC window, using world seconds.',
  recall:'Search your own past evidence; not a current observation.',
};
export function lifeDefinition(name) {
  if (schemas.has(name)) return {name,description:explanations[name]??`Local ${name}`,parameters:structuredClone(schemas.get(name))};
}
function conforms(v,s) {
  if (s.enum) return s.enum.includes(v);
  if (s===ref) return id(v);
  if (s.type==='string') return typeof v==='string' && !!v.trim() && v.length<=s.maxLength && v.isWellFormed() && !v.includes('\0');
  if (s.type==='integer') return Number.isSafeInteger(v) && v>=s.minimum && v<=s.maximum;
  return v!==null && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype &&
    s.required.every(k=>Object.hasOwn(v,k)) && Object.keys(v).every(k=>Object.hasOwn(s.properties,k) && conforms(v[k],s.properties[k]));
}
export function validLife(name,args) {
  if (!schemas.has(name) || !conforms(args,schemas.get(name))) return false;
  const w=args.timeWindow;
  if (w && w.startAt>=w.endAt) return false;
  if (name==='rememberIntent') return ('intentRef' in args)===(args.operation!=='create') && ('text' in args)===(args.operation!=='withdraw');
  if (name==='changePlan') return ('itemRef' in args)===(args.operation!=='add') && ('goalRef' in args)===(args.operation==='add') && !!w===(args.operation!=='cancel');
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
    const count=obj=>Object.keys(obj).length+Object.values(obj).reduce((n,v)=>n+(v && typeof v==='object'?count(v):0),0);
    return keys.length===count(parsed)?parsed:null;
  } catch {return null;}
}
