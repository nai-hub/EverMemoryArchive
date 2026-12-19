import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {characterCards} from '../plugin/workbenches/ema-friends/lib/cards.mjs';
import {avatar} from '../src/town-identity.mjs';
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));

test('Three standalone card contributions have usable normalized PNGs and independent personality templates',()=>{
  const cards=characterCards(sdk,avatar);
  assert.deepEqual(cards.map(c=>c.name),['亚托莉','大肥鱼','苍星怜']);
  assert.equal(new Set(cards.map(c=>c.avatar)).size,3);
  for (const card of cards) {
    assert.ok(avatar(card.avatar) && card.avatar && card.profile.length>=40 && card.profile.length<=800);
    assert.equal(card.source,'内置');
    assert.doesNotMatch(card.profile,/OS>|Action>|tool_call|trained-checkpoint/);
  }
});

test('Penguin installed persona-only packages contribute data, invalid or unsafe packages do not displace bundled cards',t=>{
  const root=mkdtempSync(join(tmpdir(),'ema-cards-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const prefix=join(root,'plugins'),deps={};
  function make(id,name,invalid=false) {
    const pkg='@local/ema-formal-persona-'+id,dir=join(prefix,'node_modules',pkg);
    deps[pkg]='0.1.2';mkdirSync(join(dir,'persona'),{recursive:true});
    writeFileSync(join(dir,'package.json'),JSON.stringify({name:pkg,main:'never-run.mjs'}));
    writeFileSync(join(dir,'never-run.mjs'),"throw Error('must not be executed')");
    const row={personaId:id,name,packageName:pkg};
    writeFileSync(join(dir,'ifaces.json'),JSON.stringify({modules:{test:{contributes:{'EmaFormalPlugin.personas':[row]}}}}));
    const file=join(dir,'persona/persona.toml');
    if (invalid) symlinkSync(join(prefix,'template.toml'),file);
    else writeFileSync(file,`[persona]\nid="${id}"\nsummary="安静的读者"\n[speech_style]\ntone="轻声细语"\n[invariants]\nlegacy="ignored"`);
  }
  make('sakana-kawaii','大肥鱼');make('tree','小树');make('unsafe','无效',true);make('atori','重名');
  writeFileSync(join(prefix,'template.toml'),'[persona]\nid="unsafe"\nsummary="unsafe"');
  writeFileSync(join(prefix,'package.json'),JSON.stringify({dependencies:deps}));
  const cards=characterCards(sdk,avatar,root);
  assert.deepEqual(cards.map(c=>c.name),['亚托莉','大肥鱼','苍星怜','小树']);
  assert.equal(cards[0].source,'内置');assert.equal(cards[1].source,'Penguin 插件');assert.ok(cards[1].avatar);
  assert.equal(cards[3].profile,'安静的读者\n轻声细语');
});
