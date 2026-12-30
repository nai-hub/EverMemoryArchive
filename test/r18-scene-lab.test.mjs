import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sample,viewport,text,graphic} from '../examples/scene-lab/replay.mjs';

function screen(options) {
  let output;
  const host=viewport({...options,clear(){output=null;},paint(v){output=v;}});
  return {...host,read:()=>output};
}

test('R18-16 · independent consumers agree on the visible objects, state and current leg',async()=>{
  const host=screen();
  for(const moving of [true,false]) for(const visible of [true,false]){
    const snapshot=sample({moving,visible});
    const before=structuredClone(snapshot);
    const {port,present}=host.mount(snapshot);
    assert.deepEqual(Object.keys(port),['scene','asset']);
    await present(text);
    const words=host.read();
    await present(graphic);
    const svg=host.read();
    for(const output of [words,svg]){
      for(const item of [...snapshot.places,...snapshot.objects,...snapshot.actors])assert(output.includes(item.label));
      assert.equal(output.includes('露台'),visible);
      assert.equal(output.includes('阿澄'),visible||!moving);
      assert.equal(output.includes('50%'),moving&&visible);
      assert.match(output,/未知/);
    }
    assert.equal(svg.includes('<path'),moving&&visible);
    assert.deepEqual(snapshot,before);
    if(!visible&&moving)await assert.rejects(port.asset('portrait',1),/unavailable/);
    host.close();
    assert.equal(host.read(),null);
  }
});

test('R18-16 · literal labels, missing art, interrupted activity, and same-slot reskin',async()=>{
  const s=sample({reading:true,lit:false});
  const noArt=screen({palette:new Map()});
  s.objects[0].label='<wood&>';
  const svg=await graphic(noArt.mount(s).port);
  assert.match(svg,/&lt;wood&amp;&gt;/);
  assert.match(svg,/坐读/);
  assert.match(svg,/灭/);
  assert.doesNotMatch(svg,/<circle/);
  s.objects.shift();
  const h=screen();
  for(const render of [graphic,text]){
    assert.doesNotMatch(await render(h.mount(s).port),/坐读/);
    assert.doesNotMatch(await render(h.mount(sample()).port),/阅读|坐读/);
  }
  const a=h.mount(sample()).port;
  const baseline=await text(a), original=await graphic(a);
  const b=h.mount(sample({skin:'coast'})).port;
  assert.equal(await text(b),baseline);
  assert.notEqual(await graphic(b),original);
  await assert.rejects(a.scene());
  await assert.rejects(b.asset('tomato-coast',1));
  await assert.rejects(b.asset('tomato',2));
});

test('R18-16 · denied mounts clear stale pixels; old ports cannot read or repaint',async()=>{
  for(const phase of ['scene','asset','decoded']){
    const wait=Promise.withResolvers(), started=Promise.withResolvers();
    const host=screen({delay(kind){if(kind===phase){started.resolve();return wait.promise;}}});
    const session=host.mount(sample());
    const late=session.present(async port=>{
      const view=await graphic(port);
      if(phase==='decoded'){started.resolve();await wait.promise;}
      return view;
    });
    await started.promise;
    host.close();
    await host.mount(sample(),{plugin:'replacement'}).present(()=> 'new');
    wait.resolve();
    await assert.rejects(late,/unavailable/);
    assert.equal(host.read(),'new');
    for(const grant of [{world:'bay-b'},{registered:false},{permitted:false}]){
      assert.throws(()=>host.mount(sample(),grant),/unavailable/);
      assert.equal(host.read(),null);
    }
    assert.throws(()=>host.mount({...sample(),schema:'other'}));
    assert.throws(()=>host.mount({...sample(),watermark:{complete:false}}));
  }
});
