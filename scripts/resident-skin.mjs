// A local L1 preview, not an installed Mod or a general file server. Only the
// two compatible traveler slots of a single validated snapshot can be exposed.
import {fileURLToPath} from 'node:url';
import {loadMod,packMod} from '../src/mod-loader.mjs';
import {readModFiles} from '../src/mod-archive.mjs';

const sample=fileURLToPath(new URL('../examples/mods/autumn-traveler',import.meta.url));
export function residentSkin(directory=sample){
  const snapshot=packMod(directory), mod=loadMod(snapshot), files=readModFiles(snapshot);
  const bindings=mod.visual?.visuals.bindings??[];
  const slot=name=>bindings.find(b=>b.slot===name && b.kind==='character' && b.appearanceId==='traveler' && !b.modId)?.default;
  const walk=slot('walk'), idle=files.get(slot('idle')), atlas=files.get(walk?.sheet);
  const square=(image,n)=>image?.readUInt32BE(16)===n && image.readUInt32BE(20)===n;
  if(mod.content || mod.worldPack || mod.manifest.requires.length || mod.visual?.visuals.target || bindings.length!==2 ||
    !square(idle,192) || !square(atlas,768) || walk.frameWidth!==192 || walk.frameHeight!==192 ||
    walk.pivot?.x!==96 || walk.pivot?.y!==180 || !['E','N','W','S'].every((d,i)=>
      walk.directions?.[d]?.join(',')===[0,1,2,3].map(n=>i*4+n).join(',')))throw Error('INCOMPATIBLE_SKIN');
  return new Map([['/autumn/traveler.png',idle],['/autumn/traveler-directions.png',atlas]]);
}
