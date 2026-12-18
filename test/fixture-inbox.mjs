// One explicitly public I01 fixture per sample. The owner, audience, content and route
// belong to this connector. No browser-supplied binding, message text or external sender.
import {digest} from '../src/runtime.mjs';
const route=Object.freeze({channelPluginId:'fixture-web',accountRef:'demo-account',ownerId:'demo-owner',
  externalConversationRef:'demo-public',audienceRef:'workbench-viewers',scope:'public',senderRef:'demo-visitor',bindingVersion:1});
const text='这本书读到哪一页了？';
export async function receive(core) {
  const sourceId='demo-letter-1';
  const receivedAt=Date.now();
  const contentRef=digest(text);
  const wake=core.signal({personaId:'atori-preview-01',route,sourceId,contentRef,deadline:receivedAt+30000});
  const ack=core.consume(wake);
  if (ack.outcome!=='queued' || !core.confirm(ack)) throw Error('NOT_RECEIVED');
  // No model policy or adapter is supplied. End the opportunity with an explicit reason.
  const result=await core.run('atori-preview-01',null);
  if (result.turnId!==ack.turnId || result.outcome!=='CAPABILITY_UNAVAILABLE') throw Error('UNKNOWN_RESULT');
  return {schemaVersion:1,personaId:'atori-preview-01',worldInstanceId:'seaside-v1',permissionVersion:1,runtimeGeneration:1,
    sourceId,route,receivedAt,contentRef,inboxId:ack.wakeId,turnId:ack.turnId,commitRef:ack.commitRef,
    visible:{text,status:'accepted',response:result.outcome}};
}
