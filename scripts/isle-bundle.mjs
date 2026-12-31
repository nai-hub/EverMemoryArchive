// Only the trusted island shell, its pure layout helpers and Three.js ship to
// browsers. Keep this bundler on the development machine, never in Penguin.
import { build } from 'esbuild';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const ui = join(root, 'plugin/workbenches/ema-friends/ui/isle');
const three = realpathSync(join(root, 'node_modules/three'));

export async function isleBundle({ development = false } = {}) {
  const result = await build({
    absWorkingDir:root, entryPoints:[join(ui, 'main.js')], bundle:true,
    target:'es2022', platform:'browser', format:'esm', minify:!development,
    legalComments:'inline', metafile:true, write:false,
    plugins:[{name:'isle-inputs', setup(builder) {
      builder.onLoad({filter:/.*/}, ({path}) => {
        if (path.startsWith(three + sep)) return;
        if (!(path.startsWith(ui + sep) && path.endsWith('.js')) && path !== join(root, 'src/isle-map.mjs')) {
          throw Error('Unexpected island dependency: ' + path);
        }
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.nlink !== 1 || realpathSync(path) !== path) throw Error('Unsafe island input: ' + path);
      });
    }}]
  });
  const [output] = Object.values(result.metafile.outputs);
  if (result.outputFiles.length !== 1 || output.imports.length || !output.exports.includes('openIsle')) {
    throw Error('Expected a self-contained island module exporting openIsle');
  }
  const {name, version} = JSON.parse(readFileSync(join(three, 'package.json')));
  const license = Buffer.from(`${name}@${version}\n${readFileSync(join(three, 'LICENSE'), 'utf8')}`);
  return {bundle:Buffer.from(result.outputFiles[0].contents), license};
}
