// Build-time dependencies only. No remote scripts, model access or reading the installed workbench.
import {build} from 'esbuild';
import {existsSync, readFileSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';


const root = resolve(import.meta.dirname, '..');

export async function pixiBundle({module=false}={}) {
  const result = await build({
    absWorkingDir: root,
    stdin: {
      contents: `
        import 'pixi.js/unsafe-eval';
        export {WebGLRenderer, Container, Sprite, Texture, Rectangle, ImageSource, VERSION} from 'pixi.js';
      `,
      resolveDir: root
    },
    bundle: true, target: 'es2022', platform: 'browser', ...(module ? {format:'esm'} : {format:'iife',globalName:'PIXI'}),
    minify: true, legalComments: 'inline', metafile: true, write: false
  });
  const bundle = result.outputFiles[0].contents;
  const notices = new Map();
  const output = Object.values(result.metafile.outputs)[0];
  for (const [input, info] of Object.entries(output.inputs)) {
    if (!info.bytesInOutput || !input.includes('node_modules/')) continue;
    let folder = dirname(resolve(root, input));
    while (folder !== root && folder !== dirname(folder) && !existsSync(join(folder, 'package.json'))) {
      folder = dirname(folder);
    }
    if (folder === root || folder === dirname(folder)) throw Error('Missing package for ' + input);
    const {name, version} = JSON.parse(readFileSync(join(folder, 'package.json')));
    if (notices.has(name)) continue;
    const license = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].find(file => existsSync(join(folder, file)));
    if (!license) throw Error('Missing license for ' + name);
    notices.set(name, name + '@' + version + '\n' + readFileSync(join(folder, license), 'utf8'));
  }
  return {bundle:Buffer.from(bundle), license:Buffer.from([...notices.values()].sort().join('\n\n')), names:[...notices.keys()]};
}
