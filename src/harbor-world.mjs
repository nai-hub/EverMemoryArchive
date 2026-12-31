// Isolated six-place harbor and the legacy four/six-place lab. No HTTP or timers.
import {randomUUID} from 'node:crypto';
import {harborCoast} from './harbor-life.mjs';
import {openStore} from './store.mjs';
import {openCore} from './core.mjs';
import {fixturePolicy} from './gate.mjs';
import {isolatedPlayer} from './player.mjs';
import {islandWorld} from './isle-world.mjs';

export const home={homeId:'home',boxId:'box'};
// Baselines describe tastes and relationships, not a route or a script.
const profiles={
  sage:'我是缪缪，喜欢给草叶拓印，收集那些不像绿色的绿。比起热闹的集会，我更喜欢两个人挨着坐。星渡对风向的描述常让我好奇，小潮给贝壳起名字的本事让我羡慕。我想做一本翻开就能认出季节的小册子。我说话慢，爱拿颜色打比方。今天想不想画、和谁说话，我自己决定。',
  star:'我是星渡，喜欢研究绳结和船上会响的东西，对长篇解释没什么耐性。听见有意思的说法，我想弄清它到底准不准。小潮眼里的礁石像一座城，我更关心哪里能下脚。缪缪很会辨别光线。我想找到一种隔着雾也能听出方向的铃声。说话习惯短句，偶尔一本正经地开玩笑。独处也很自在。',
  tide:'我是小潮，最喜欢退潮留下的小水洼，看见蟹壳会忍不住想象它原来的主人。我好奇心重，也有不想被打听的时候。我欣赏缪缪能安静地看一片叶子，和星渡在一起容易为细枝末节争个不停。想给海岸上每块奇怪的石头取一个好记的名字。兴奋时话说得快，心里没底也会停下来改口。'
};
export function labWorld({file=':memory:',clock=Date.now,coast=false,harbor=false,isle=false,host,
  subject='local-player',authorized=()=>true}={}) {
  if ((harbor && !coast) || (isle && !harbor) || (host && (!harbor || file===':memory:'))) throw Error('FORBIDDEN');
  const options={file,projectId:'ema-resident-lab',worldInstanceId:'coast-fixture',clock};
  const store=openStore(options);
  // Same synthetic-only route, attempt ceilings and no retries. Allow the real
  // scene and personal context to fit when tests supply a synthetic SDK event.
  const policy={...fixturePolicy,textBytes:16384,outputUnits:1024,taskBudget:120000,rootBudget:120000,
    personaBudget:120000,worldBudget:120000,sharedBudget:120000};
  let player;
  try {
    const table=name=>!!store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
    const fresh=!table('world_seed') || !store.db.prepare('SELECT 1 FROM world_seed').get();
    if (table('isle_landscape')!==(!fresh && isle))throw Error('LAYOUT_MISMATCH');
    const {bridge,life,attach}=coast?harborCoast(store,host):{};
    const core=openCore({...options,store,policy,residentLab:true,coastExchange:bridge,
      residentPresent:source=>player?.presentAt(source)===true,...life?.options});
    const authority={purpose:'resident',projectId:store.projectId,worldInstanceId:store.worldInstanceId,
      runGeneration:1,permissionVersion:1,subject,session:randomUUID(),mode:'running',writable:true,
      expires:clock()+3600000};
    if (fresh) {
      core.advance(100);
      const actors=[{personaId:'sage',placeId:'terrace',name:'缪缪'}];
      if(coast) actors.push({personaId:'star',placeId:'square',name:'星渡'},{personaId:'tide',placeId:'beach',name:'小潮'});
      for(const {personaId,name} of actors)core.register({personaId,profile:harbor?profiles[personaId]:name+'，海边小镇演练角色',
        tools:coast?['observe','say','move','rest','listen']:['observe','say']});
      core.seed({places:[
        {id:'home',name:'红瓦小屋',neighbors:['terrace']},
        {id:'terrace',name:'海景露台',neighbors:['home','beach','square',...(isle?['garden']:[])]},
        {id:'beach',name:'潮池海岸',neighbors:['terrace','square']},
        {id:'square',name:'灯塔广场',neighbors:['terrace','beach',...(coast?['garden','market']:[])]},
        ...(coast?[{id:'market',name:'风铃工坊',neighbors:['square']},{id:'garden',name:'篱笆菜园',neighbors:['square',...(isle?['terrace']:[])]}]:[])
      ],actors,
      items:[{id:'shell',placeId:'beach',name:'粉贝壳'},{id:'shell2',placeId:'terrace',name:'白贝壳'}],
      objects:[{id:'box',name:'松木箱',placeId:'home',rule:1,shape:'storage',capacity:2,opened:true}]});
      core.setPlaceMeta('home',{isPrivate:true});
    }
    if(coast!==!!store.db.prepare("SELECT 1 FROM world_places WHERE id='market'").get())throw Error('LAYOUT_MISMATCH');
    const survey=isle?store.tx(()=>islandWorld(store.db,fresh)):undefined;
    player=isolatedPlayer(store,{...home,coast,harbor,isle:survey,exchange:bridge,allowLife:life?.active,
      authorize:()=>authorized()===true?authority:null,publishResident:core.publishResident});
    attach?.(player);
    return {player,authority,core,store,...(life && {life})};
  } catch(e) {if(store.db.isOpen)store.close();throw e;}
}

// Only a confirmed rollback at the presence deadline can take this path. One
// cleanup pass, no command resubmission, no new clock tick or destination.
export function settleLab({store,player}){
  try { player.settle(); }
  catch(e) {
    if(e.message!=='Transaction fence failed' || !store.db.prepare(`SELECT 1 FROM player_binding b
      JOIN player_travel t ON t.actorId=b.actorId WHERE b.expires<=?`).get(store.now())) throw e;
    player.settle();
  }
}
