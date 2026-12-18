import {Component, type Plugin} from '@prismshadow/penguin-core/plugin';

@Component({contributes:{
  'PluginLibraryModule.cards': [{
    id:'ema-friends.card',title:'EMA~异世界朋友收集',titleZh:'EMA~异世界朋友收集',
    descriptionZh:'亚托莉的单人生活体验。通过 Penguin 原生工具对话、观察生活和查看日程，使用独立存档。',
    shortDescriptionZh:'单人生活 · 验证版',icon:'icon.svg',preinstall:false
  }],
  'PluginLibraryModule.workbenches': [{id:'ema-friends.workbench',name:'ema-friends',path:'workbenches/ema-friends'}]
}})
export class EmaFriendsPlugin {}
export default {modules:[EmaFriendsPlugin]} satisfies Plugin;
