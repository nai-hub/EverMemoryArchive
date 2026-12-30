// Build-time dependencies only. No remote scripts, model access or reading the installed workbench.
import {build} from 'esbuild';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {gzipSync} from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'examples/scene-lab/dist');
mkdirSync(dir, {recursive: true});
const result = await build({
  absWorkingDir: root,
  stdin: {
    contents: `
      import 'pixi.js/unsafe-eval';
      export {WebGLRenderer, Container, Sprite, Texture, Rectangle, ImageSource, VERSION} from 'pixi.js';
    `,
    resolveDir: root
  },
  bundle: true, target: 'es2022', platform: 'browser', format: 'iife', globalName: 'PIXI',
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
writeFileSync(join(dir, 'pixi.LICENSE.txt'), [...notices.values()].sort().join('\n\n'));
writeFileSync(join(dir, 'pixi.js'), bundle);
console.log({engineBytes: bundle.length, gzipBytes: gzipSync(bundle).length, licenses: [...notices.keys()]});

// file: images taint WebGL uploads. Embed only the two fixed, trusted local test strips.
// The HD study and generated wrappers stay out of the public sample and the workbench.
for (const [key, name, file] of [
  ['Classic', 'classic', 'examples/mods/reading-room/assets/characters/classic.png'],
  ['HD', 'hd', 'tmp/pixel_chars/chestnut_girl/hd/out/chestnut_S_walk_128.png']
]) {
  const path = join(root, file), dest = join(dir, 'strip-' + name + '.js');
  if (!existsSync(path)) { rmSync(dest, {force: true}); continue; }
  const png = readFileSync(path);
  if (png.length > 2 * 1024 * 1024 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw Error(file);
  writeFileSync(dest, 'window.emaStrip' + key + '="data:image/png;base64,' + png.toString('base64') + '";\n');
}
