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

shell = (root/'shell.html').read_text()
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
shell = inline(shell, '</main>', '<details style="font:12px sans-serif;max-width:100%;padding:10px"><summary>Godot · Licenses</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+html.escape(notices)+'</pre></details></main>')
Path(sys.argv[2]).write_text(shell)
