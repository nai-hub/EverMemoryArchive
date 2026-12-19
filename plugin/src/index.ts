import {Component, type Plugin} from '@prismshadow/penguin-core/plugin';

@Component({contributes:{
  'PluginLibraryModule.cards': [{
    id:'ema-friends.card',title:'EMA~异世界朋友收集',titleZh:'EMA~异世界朋友收集',
    descriptionZh:'在星渡小镇结识朋友，聊聊近况，翻看动态，共同建设小镇。角色通过 Penguin 原生工具自主生活。',
    shortDescriptionZh:'星渡小镇 · 多角色社交',icon:'icon.svg',preinstall:false
  }],
  'PluginLibraryModule.workbenches': [{id:'ema-friends.workbench',name:'ema-friends',path:'workbenches/ema-friends'}]
}})
export class EmaFriendsPlugin {}
export default {modules:[EmaFriendsPlugin]} satisfies Plugin;
