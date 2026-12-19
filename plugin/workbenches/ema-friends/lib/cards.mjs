import {closeSync,constants,fstatSync,lstatSync,openSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import bundled from './cards.json' with {type:'json'};

// Only static assets from a package identified by Penguin. Never call a
// contributor, execute a script, adopt a checkpoint or follow a manifest path.
function asset(dir,name,limit) {
  const path=join(dir,name),before=lstatSync(path);
  if (realpathSync(path)!==path || !before.isFile() || before.nlink!==1 || before.size>limit) throw Error('INVALID_CARD');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=fstatSync(fd);
    if (!stat.isFile() || stat.dev!==before.dev || stat.ino!==before.ino || stat.size>limit) throw Error('INVALID_CARD');
    return readFileSync(fd);
  } finally {closeSync(fd);}
}
const plain=(s,max)=>typeof s==='string' && s.trim() && s.length<=max && s.isWellFormed() && !s.includes('\0');
const key=id=>id==='sakana-kawaii'?'sakana':id;
// Penguin 0.2.23 installs marketplace packages under <root>/plugins. Its
// library list omits pure persona providers, so read only the installed names
// and the three fixed static assets. No package-supplied paths are accepted.
function installed(root) {
  if (!root) return [];
  const prefix=join(root,'plugins');
  try {
    const {dependencies}=JSON.parse(asset(prefix,'package.json',524288));
    return Object.keys(dependencies).filter(name=>/^(?:@[a-z0-9_-][a-z0-9_.-]*\/)?ema-(?:formal-)?persona-[a-z0-9-]+$/.test(name))
      .sort().slice(0,32).map(packageName=>({packageName,dir:join(prefix,'node_modules',packageName)}));
  } catch {return [];}
}
export function characterCards(sdk,validAvatar,root) {
  const cards=new Map();
  for (const {contribution:{personaId,name},profile,avatar} of bundled) {
    const id=key(personaId);
    if (!validAvatar(avatar) || !plain(name,24) || !plain(profile,800)) throw Error('INVALID_BUNDLED_CARD');
    cards.set(id,{id,name,profile,avatar,source:'内置'});
  }
  for (const pkg of installed(root)) {
    try {
      if (JSON.parse(asset(pkg.dir,'package.json',131072)).name!==pkg.packageName) continue;
      const table=JSON.parse(asset(pkg.dir,'ifaces.json',262144));
      const declarations=Object.values(table.modules).flatMap(m=>m.contributes?.['EmaFormalPlugin.personas']??[]);
      if (declarations.length!==1 || declarations[0].packageName!==pkg.packageName) continue;
      const {personaId,name}=declarations[0],id=key(personaId);
      if (!plain(name,24) || /[\n\r]/.test(name) || !plain(id,32) || !/^[A-Za-z][A-Za-z0-9_-]+$/.test(id) ||
          /^(owner|public|world-agent|world_agent|constructor|prototype)$/i.test(id)) continue;
      const {persona,speech_style:style}=sdk.parseProjectConfigToml(asset(pkg.dir,'persona/persona.toml',128000).toString('utf8'));
      if (persona.id!==personaId || !plain(persona.summary,800)) continue;
      const fields=[persona.summary,...Object.values(persona.traits??{}).slice(0,3),style?.tone,style?.rhythm];
      const profile=[...new Set(fields.filter(v=>plain(v,800)))].reduce((s,v)=>{
        const combined=s?s+'\n'+v:v;
        return combined.length<=800?combined:s;
      },'');
      const fallback=cards.get(id);
      if (fallback && (fallback.name!==name || fallback.source!=='内置')) continue;
      let avatar=fallback?.avatar??'';
      try {
        const picture='data:image/png;base64,'+asset(pkg.dir,'persona/avatar.png',74982).toString('base64');
        if (validAvatar(picture)) avatar=picture;
      } catch { /* Optional portrait. The matching built-in already has a normalized version. */ }
      cards.set(id,{id,name,profile,avatar,source:'Penguin 插件'});
      if (cards.size>=12) break;
    } catch { /* One unusable package cannot prevent creation with the other cards. */ }
  }
  return [...cards.values()];
}
