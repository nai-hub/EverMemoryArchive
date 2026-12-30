// The browser lab and the packaged game use the same audited Pixi imports.
import {pixiBundle} from './pixi-bundle.mjs';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'examples/scene-lab/dist');
mkdirSync(dir, {recursive: true});
const {bundle,license,names}=await pixiBundle();
writeFileSync(join(dir,'pixi.LICENSE.txt'),license);
writeFileSync(join(dir,'pixi.js'),bundle);
console.log({engineBytes:bundle.length,gzipBytes:gzipSync(bundle).length,licenses:names});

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
