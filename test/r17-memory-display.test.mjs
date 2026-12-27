// R17-15 / I11: real registry writer and owner projection, synthetic residents only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {personalMemory} from '../src/soul-memory.mjs';

function fixture(t) {
  const dir=mkdtempDisposableSync(join(tmpdir(),'r17-display-'));
  let ms=100;
  const open=worldInstanceId=>openStore({file:':memory:',projectId:'display',worldInstanceId,clock:()=>ms});
  const registry=open('registry'),local=open('bay'),{db}=registry;
  t.after(()=>{local.close();registry.close();dir.remove();});
  db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY); INSERT INTO soul_registry VALUES('s-a'),('s-b')");
  local.db.exec(`CREATE TABLE people(personaId,permissionVersion,runtimeGeneration,enabled);
    INSERT INTO people VALUES('a',1,1,1),('b',1,1,1);
    CREATE TABLE town_presence(personaId,soulId,generation,state);
    INSERT INTO town_presence VALUES('a','s-a',1,'PRESENT'),('b','s-b',1,'PRESENT')`);
  const domain=personalMemory({store:registry,folder:dir.path,create:true});
  registry.tx(()=>{for (const id of ['a','b']) domain.birth('s-'+id,'bay',id,1);});
  function bind() {
    const port=domain.world('bay',p=>p.generation===1,id=>'s-'+id);
    port.bind(local.db,()=>10);return port;
  }
  const port=bind();
  const page=(tab='all',extra={},nonce)=>port.page({schemaVersion:2,id:'a',tab,cursor:null,...extra},nonce);
  const put=(category,sourceId,body,patch={})=>registry.tx(()=>domain.commit({soulId:'s-a',generation:1,origin:'bay',
    category,sourceId,body,self:true,owner:true,permissionVersion:1,tick:10,...patch},randomUUID()));
  return {db,local,port,bind,page,put,expire:()=>{ms+=300001;}};
}
const relation=value=>({kind:'relationship_note',subject:'小雨',value});
const note={title:'海边',text:'同样的文字'};
const refs=page=>page.items.map(item=>item.recordRef);

test('R17-15 · count only authorized current records, not section memberships, bodies or source IDs',t=>{
  const {db,port,bind,page,put}=fixture(t);
  const {memoryId}=put('cognition','private-source-key',relation('慢慢熟悉'));
  put('moment','one',note);
  put('moment','two',note);
  put('exchange','one',note);
  put('summary','summary',{summaryText:note.text,sourceEventIds:['internal-source']},
    {sources:[{category:'moment',sourceId:'one'}]});
  put('note','entry',{kind:'diary',...note});
  const before=port.version('a');
  put('cognition','hidden',relation('不可展示'),{owner:false});
  put('summary','hidden-summary',{summaryText:'不可展示'},{sources:[{category:'cognition',sourceId:'hidden'}]});
  put('history','not-on-timeline',{text:'不可展示'});
  put('cognition','private-source-key',relation('另一个人'),{soulId:'s-b'});
  assert.deepEqual(port.version('a'),before);
  const changes=()=>db.prepare('SELECT total_changes() n').get().n,initial=changes();
  const merged=page(),profile=page('profile'),relations=page('relations'),growth=page('growth'),memory=page('memory');
  assert.deepEqual([merged,profile,relations,growth,memory,page('diary')].map(x=>x.total),[6,1,2,3,3,1]);
  assert.equal(merged.viewVersion,before.views.all);
  assert.equal(new Set(refs(merged)).size,6);
  assert.deepEqual(new Set(refs(merged)),new Set([profile,relations,growth,memory,page('diary')].flatMap(refs)));
  assert.equal(merged.items.filter(x=>x.isSummary).length,1);
  assert.deepEqual(refs(page('all',{filter:'summary'})),refs(merged).filter((_,i)=>merged.items[i].isSummary));
  assert.deepEqual(refs(page('all',{filter:'relationship_note'})),refs(profile));
  assert.equal(page('plans').total,0);
  const ref=refs(profile)[0];
  assert.match(ref,/^[a-f0-9]{64}$/);
  assert.ok(refs(relations).includes(ref));
  assert.notEqual(refs(page('profile',{id:'b'}))[0],ref);
  assert.deepEqual(refs(bind().page({schemaVersion:2,id:'a',tab:'all',cursor:null})),refs(merged));
  assert.doesNotMatch(JSON.stringify(merged),/private-source-key|internal-source|soulId|memoryId|editTarget|不可展示|另一个人/);
  assert.ok(!JSON.stringify(merged).includes(memoryId));
  assert.equal(changes(),initial);
  for (const table of ['memory_timeline','memory_views']) assert.equal(db.prepare(`SELECT count(*) n FROM ${table} WHERE tab='all'`).get().n,0);
});

test('R17-15 · merge before LIMIT, tie-breaking, previous/next and anchors across a concurrent append',t=>{
  const {page,put,port}=fixture(t);
  const expected=[];
  for (let i=0;i<45;i++) {
    const tick=2+i%3,category=i%2?'exchange':'moment',title=`条目${i}`;
    const {memoryId}=put(category,title,{...note,title},{tick});
    expected.push({tick,memoryId,title});
  }
  expected.sort((a,b)=>b.tick-a.tick || (a.memoryId>b.memoryId?-1:1));
  for (const tab of ['all','memory']) {
    const first=page(tab),next=first.nextCursor;
    if (tab==='all') put('note','later',{kind:'memos',...note},{tick:20});
    const mid=page(tab,{cursor:next}),last=page(tab,{cursor:mid.nextCursor});
    assert.deepEqual([first,mid,last].map(p=>p.items.length),[20,20,5]);
    assert.ok([first,mid,last].every(p=>p.total===45 && p.viewVersion===first.viewVersion));
    assert.equal(first.prevCursor,null);assert.equal(last.nextCursor,null);
    assert.deepEqual([first,mid,last].flatMap(p=>p.items.map(x=>x.title)),expected.map(x=>x.title));
    assert.deepEqual(page(tab,{cursor:last.prevCursor}).items,mid.items);
    assert.equal(port.validPage('a',first),true);
    const anchored=page(tab,{anchorRef:first.items[18].anchorRef});
    assert.equal(anchored.items[0].recordRef,first.items[18].recordRef);
    assert.equal(anchored.total,tab==='all'?46:45);
    if (tab==='all') assert.notEqual(anchored.viewVersion,first.viewVersion);
    const newer=page(tab,{cursor:anchored.prevCursor}),older=page(tab,{cursor:anchored.nextCursor});
    assert.equal(new Set([newer,anchored,older].flatMap(refs)).size,anchored.total);
  }
});

test('R17-15 · revisions retain display identity, invalidate prior pages, edits and derived records',t=>{
  const {port,page,put}=fixture(t);
  for (let i=0;i<21;i++) put('exchange',String(i),note);
  put('cognition','source',relation('原版本'),{tick:20});
  put('summary','derived',{summaryText:'原版本摘要'},{sources:[{category:'cognition',sourceId:'source'}]});
  const first=page(),old=first.items[0],unlocked=page('all',{},'nonce').items[0];
  const edit=editRef=>port.editTarget({personaId:'a',targetKind:'cognition',nonce:'nonce',editRef});
  assert.equal(edit(unlocked.editTarget.editRef).revision,1);
  assert.throws(()=>edit(old.recordRef),/FORBIDDEN/);
  put('cognition','source',relation('当前版本'),{expectedRevision:1,tick:21});
  assert.equal(port.validPage('a',first),false);
  assert.throws(()=>page('all',{cursor:first.nextCursor}),/STALE_VERSION/);
  assert.throws(()=>page('all',{anchorRef:old.anchorRef}),/ANCHOR_GONE/);
  assert.throws(()=>edit(unlocked.editTarget.editRef),/FORBIDDEN|STALE_VERSION/);
  const current=page();assert.equal(current.total,22);
  assert.equal(current.items[0].recordRef,old.recordRef);
  assert.match(current.items[0].text,/当前版本/);
  assert.equal(page('growth').total,0);
  put('cognition','source',null,{expectedRevision:2,status:'forgotten'});
  assert.equal(port.validPage('a',current),false);
  assert.equal(page().total,21);assert.equal(page('profile').total,0);
});

test('R17-15 · cursors/anchors cannot cross subjects, tabs, filters, edit scope, expiry or revocation',t=>{
  const {port,local,page,put,expire}=fixture(t);
  for (let i=0;i<21;i++) put('moment',String(i),note);
  const first=page(),cursor=first.nextCursor,{anchorRef,recordRef}=first.items[0];
  assert.equal(port.validPage('b',first),false);
  for (const [tab,extra,nonce] of [['memory',{}],['all',{id:'b'}],['all',{filter:'moment'}],['all',{},'nonce']]) {
    assert.throws(()=>page(tab,{...extra,cursor},nonce),/STALE_VERSION/);
    assert.throws(()=>page(tab,{...extra,anchorRef},nonce),/ANCHOR_GONE/);
  }
  assert.throws(()=>page('all',{anchorRef:recordRef}),/ANCHOR_GONE/);
  assert.throws(()=>page('all',{recordRef}),/INVALID_ARGUMENT/);
  expire();
  assert.throws(()=>page('all',{cursor}),/STALE_VERSION/);
  assert.throws(()=>page('all',{anchorRef}),/ANCHOR_GONE/);
  const fresh=page();
  local.db.exec("UPDATE people SET permissionVersion=2 WHERE personaId='a'");
  assert.equal(port.validPage('a',fresh),false);
  assert.throws(()=>page('all',{cursor:fresh.nextCursor}),/STALE_VERSION/);
  assert.throws(()=>page('all',{anchorRef:fresh.items[0].anchorRef}),/ANCHOR_GONE/);
  local.db.exec("UPDATE people SET enabled=0 WHERE personaId='a'");
  assert.throws(()=>page(),/FORBIDDEN/);
});
