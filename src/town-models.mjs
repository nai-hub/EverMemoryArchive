import {modelReservation,penguinPolicy} from './gate.mjs';

export const originalModel=Object.freeze({id:'deepseek/deepseek-v4-flash',provider:'deepseek',modelId:'deepseek-v4-flash',
  contextWindow:1000000,inputPrice:penguinPolicy.inputPrice,outputPrice:penguinPolicy.outputPrice,
  thinking:Object.freeze(['low','high','max'])});
export const isChat=c=>!!c.sessionId && c.contentRef!=='plan-due' && !c.contentRef?.startsWith('life-change:');

// Preferences contain only opaque project model IDs. An older installation has
// no row and keeps its original route even when other models become available.
export function townModels(db,entries,requireThat) {
  db.exec(`CREATE TABLE IF NOT EXISTS town_model_preferences(
    persona TEXT PRIMARY KEY REFERENCES town_people(id),chatModel TEXT NOT NULL,lifeModel TEXT NOT NULL) STRICT`);
  const get=db.prepare('SELECT chatModel,lifeModel FROM town_model_preferences WHERE persona=?');
  const save=db.prepare(`INSERT INTO town_model_preferences VALUES(?,?,?) ON CONFLICT(persona) DO UPDATE SET
    chatModel=excluded.chatModel,lifeModel=excluded.lifeModel`);
  const defaults={chatModel:originalModel.id,lifeModel:originalModel.id};
  const preferences=id=>get.get(id)??defaults;
  let catalog,publicModels;
  function update(items) {
    const next=new Map(),list=[];
    for (const {id,provider,modelId,contextWindow,inputPrice,outputPrice,thinking} of items) {
      const model={id,provider,modelId,contextWindow,inputPrice,outputPrice,thinking:Object.freeze([...thinking])};
      const worst=modelReservation(model);
      if (worst===undefined || !model.thinking.length || model.thinking.some(x=>!['low','high','max'].includes(x))) continue;
      requireThat(!next.has(id));
      next.set(id,Object.freeze(model));
      list.push({id,provider,modelId,thinking:model.thinking,dynamic:true,reservation:modelReservation(model,0)/1e6,
        ...(contextWindow<16384 && {shortContext:true})});
    }
    catalog=next;publicModels=list;
  }
  update(entries);
  function validate(b) {
    const existing=preferences(b.id);
    const {chatModel,lifeModel}=Object.hasOwn(b,'chatModel')?b:existing;
    const chat=catalog.get(chatModel);
    requireThat((chat || chatModel===existing.chatModel) && (catalog.has(lifeModel) || lifeModel===existing.lifeModel));
    requireThat(!chat || chat.thinking.includes(b.thinking));
    if (Object.hasOwn(b,'chatModel')) save.run(b.id,chatModel,lifeModel);
  }
  function initial(id) {
    // A new role can use the first configured model if Flash isn't installed.
    const model=catalog.get(originalModel.id)??catalog.values().next().value;
    if (!model) return;
    save.run(id,model.id,model.id);
    return model.thinking[0];
  }
  const choice=(id,chat)=>catalog.get(preferences(id)[chat?'chatModel':'lifeModel']);
  return {inherit:(id,prefs)=>save.run(id,prefs.chatModel,prefs.lifeModel),update,initial,validate,preferences,choice,available:()=>catalog.size>0,view:()=>publicModels,select:c=>choice(c.personaId,isChat(c))};
}
