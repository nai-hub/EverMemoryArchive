"""Bundle an unmodified single-thread Godot 4.8 Web export into one local file."""
import base64
import gzip
import json
import html
from pathlib import Path
import sys

root = Path(__file__).resolve().parent
web = Path(sys.argv[1])

def inline(text, old, new):
    if text.count(old) != 1:
        raise ValueError('Unexpected template version at ' + old[:50])
    return text.replace(old, new)

def js_string(value):
    return json.dumps(value, ensure_ascii=False).replace('<', r'\u003c')

template = shell = inline((root/'shell.html').read_text(), '/* INSERT_PROJECTION */', (root/'projection.mjs').read_text())
studio = inline((root/'studio.mjs').read_text(), '__SAMPLE_PNG__', base64.b64encode((root/'docs/penguin-resident.png').read_bytes()).decode())
template = shell = inline(template, '/* INSERT_STUDIO */', studio)
thumbs = []
for room, name in [('living','sofa'),('bedroom','bed'),('kitchen','tea'),('garden','swing')]:
    png = base64.b64encode((root/'game/art/axon'/(name+'.png')).read_bytes()).decode()
    thumbs.append(f'.rooms [data-cmd="room:{room}"] {{ --thumb: url(data:image/png;base64,{png}) }}')
template = shell = inline(template,'/* ROOM_THUMBNAILS */','\n'.join(thumbs))
(web/'index.html').write_text(template)
entry = (web/'house.html').read_text()
engine = (web/'house.js').read_text()
# Keep the loading hooks scoped to this engine instance. Neither the page fetch
# function nor any other Workbench context is modified.
chunks = {}
for ext in ['wasm', 'pck']:
    name = 'house.' + ext
    chunks[name] = base64.b64encode(gzip.compress((web/name).read_bytes(), 9, mtime=0)).decode()
for ext in ['audio.worklet.js', 'audio.position.worklet.js']:
    script = base64.b64encode((web/('house.'+ext)).read_bytes()).decode()
    engine = inline(engine, '`${loadPath}.'+ext+'`',
                    js_string('data:text/javascript;base64,'+script))
engine = inline(engine,'return fetch(file).then','return localFile(file).then')
engine = '''const bundles = ''' + js_string(chunks) + ''';
async function localFile(name){
    if (!Object.hasOwn(bundles,name)) throw Error('Unknown game asset');
    const raw=atob(bundles[name]);
    const data=new Uint8Array(raw.length);
    for(let i=0;i<data.length;i++) data[i]=raw.charCodeAt(i);
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')));
}
''' + engine
for suffix in ['.icon.png', '.apple-touch-icon.png', '.png']:
    name = 'house'+suffix
    entry = inline(entry, name, 'data:image/png;base64,'+base64.b64encode((web/name).read_bytes()).decode())
engine = inline(engine, 'if("serviceWorker"in navigator){', 'if(location.protocol==="https:"&&"serviceWorker"in navigator){')
entry = inline(entry, '<script src="house.js"></script>', '<script>'+engine.replace('</script',r'<\/script')+'</script>')
shell = inline(shell, "frame.src = 'house.html';", 'frame.srcdoc = '+js_string(entry)+';')
# file: has an opaque origin. The checked viewer is a local srcdoc child only.
shell = inline(shell, "event.origin !== location.origin || event.origin === 'null'", "(location.protocol === 'file:' ? event.origin !== 'null' && event.origin !== 'file://' : event.origin !== location.origin)")
notices = '\n'.join((root/'engine-notices'/file).read_text() for file in ('LICENSE.txt','COPYRIGHT.txt'))
credits = '<details style="font:12px sans-serif;max-width:100%;padding:10px"><summary>Godot · Licenses</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+html.escape(notices)+'</pre></details>'
shell=inline(shell, '</main>', credits+'</main>')
Path(sys.argv[2]).write_text(shell)

# Penguin's library installer transports UTF-8 source only. Never ask it to copy
# raw Godot binaries. Only opaque runtime data is split; the wrapper remains HTML.
import hashlib
ui = root / 'workbenches/godot-ema/ui'
wire = entry.encode()
parts = [entry[i:i+750000] for i in range(0,len(entry),750000)]
for i,part in enumerate(parts):
    (ui/f'asset-{i:03}.txt').write_bytes(part.encode('utf8'))
# When rebuilding a smaller game, remove only the obsolete generated fragments.
import re
for file in ui.glob('asset-*.txt'):
    if re.fullmatch(r'asset-[0-9]{3}\.txt',file.name) and int(file.stem[-3:])>=len(parts):
        file.unlink()
bootstrap = '''async function attach(frame){
  const parts = new Array(COUNT);
  let cursor = 0;
  async function loadPart(){
    while (cursor < COUNT && frame === world) {
      const index = cursor++;
      const response = await fetch(`./asset-${String(index).padStart(3,'0')}.txt`);
      if (!response.ok) throw Error('Asset missing');
      parts[index]=await response.text();
    }
  }
  await Promise.all(Array.from({length:4},loadPart));
  if(frame!==world)return;
  const content=parts.join('');
  const data=new TextEncoder().encode(content);
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
  if(digest!=='DIGEST')throw Error('Resource mismatch');
  if(frame===world)frame.srcdoc=content;
}
attach(frame).catch(()=>{if(frame===world)showCover('游戏资源未就绪，请检查安装包和 HTTPS 环境')});'''.replace('COUNT',str(len(parts))).replace('DIGEST',hashlib.sha256(wire).hexdigest())
plugin = inline(template,"frame.src = 'house.html';",bootstrap)
(ui/'index.html').write_text(inline(plugin, '</main>', credits+'</main>'))
