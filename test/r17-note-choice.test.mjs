import test from 'node:test';
import assert from 'node:assert/strict';
import {universeFixture} from './r16-universe-fixture.mjs';
import {tool,sdk} from './ab-fixture.mjs';

test('R17-22 C · 本人翻阅私有笔记后可另写同文并明确分享；原件不公开，修改原件不撤销独立记录',async t=>{
  const steps=[],outputs=[];
  const f=await universeFixture(t,{idleRhythm:'legacy30m',
    sdk:{...sdk,toolCallOutput(args){outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);}},
    generate:async({wire,permit})=>{
      assert.ok(permit(Buffer.byteLength(wire)));
      return {inputUnits:100,outputUnits:30,value:[steps.shift()??sdk.assistantText('')]};
    }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [a]=await f.list();await f.add(a,'alice');
  const body={operation:'create',kind:'diary',title:'家里的灯',text:'白色灯罩',audience:'self'};
  const write=async(...calls)=>{
    const start=outputs.length;steps.push(...calls.map(args=>tool('notebook',args)));
    await f.pulse(1801);
    assert.equal(outputs.length-start,calls.length);return outputs.slice(start);
  };
  const [original]=await write(body);
  const [page,copy]=await write({operation:'review',page:0},{...body,title:'另一篇',audience:'owner'});
  assert.equal(page.entries[0].noteRef,original.noteRef);assert.equal(copy.status,'saved');
  const diary=async()=> (await f.req('growth',a,{schemaVersion:2,id:'alice',tab:'diary',cursor:null})).items.map(n=>n.title);
  assert.deepEqual(await diary(),['另一篇']);
  const [edit]=await write({...body,operation:'update',noteRef:original.noteRef,text:'新灯罩'});
  assert.equal(edit.status,'saved');assert.deepEqual(await diary(),['另一篇']);
  const [stale,withdraw]=await write({...body,operation:'update',noteRef:original.noteRef},{operation:'withdraw',noteRef:copy.noteRef});
  assert.equal(stale.status,'rejected');assert.equal(withdraw.status,'withdrawn');assert.deepEqual(await diary(),[]);
  assert.deepEqual(f.read(null,"SELECT revision,status FROM memory_entries WHERE category='note'").map(n=>[n.revision,n.status]),[[2,'active'],[2,'active']]);
});
