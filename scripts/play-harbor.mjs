// Run one independent game from the latest local Penguin build. No town
// service, management endpoints, fixture responses or browser-selected model.
import { once } from 'node:events';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readBundle } from './friends-release.mjs';
import { harborGameAssets, isleAssets } from './harbor-assets.mjs';

function shell(isle, modelReady) {
  const id = isle ? 'isle' : 'harbor';
  const title = isle ? '潮见岛 3D' : '海港';
  const open = isle ? 'openIsle' : 'openHarbor';
  const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title} · EMA~异世界朋友收集</title><link rel="icon" href="data:,">
<link rel="stylesheet" id="${id}-sheet" href="/ui/town-${id}.css">
<script type="module" src="/ui/play.js"></script></head>
<body><p role="status">正在打开${title}…</p></body></html>`;
  const entry = `const page = new AbortController();
addEventListener('pagehide',()=>page.abort(),{once:true});
addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
const status = document.querySelector('body > p');
try {
  const {${open}} = await import('./town-${id}.js');
  if (!page.signal.aborted) await ${open}({standalone:true,modelReady:${modelReady},signal:page.signal,returnTo:()=>location.reload()});
  status.remove();
} catch (error) {
  status.textContent = '${title}加载失败，请检查本机游戏包后刷新重试。';
  throw error;
}`;
  return new Map([['/', [page, 'text/html']], ['/ui/play.js', [entry, mime.js]]]);
}
const mime = {webp:'image/webp', js:'text/javascript', css:'text/css', txt:'text/plain'};
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
  "connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";

function gameFiles({isle, source, model}) {
  const repo = join(import.meta.dirname, '..');
  const base = join(source ? join(repo, 'plugin') : readBundle(join(repo, 'dist')), 'workbenches/ema-friends');
  function file(name) {
    const path = join(base, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || !stat.size || stat.nlink !== 1 || realpathSync(path) !== path) throw Error('INVALID_BUILD');
    return path;
  }
  const pages = shell(isle, !!model);
  for (const path of isle ? isleAssets : harborGameAssets) {
    // A refresh in development rebuilds the browser module. It never serves
    // source directories, unlisted files, a compiler or a remote dev server.
    async function readSource() {
      if (path === 'ui/town-isle.js' || path === 'ui/town-isle.LICENSE.txt') {
        const {isleBundle} = await import('./isle-bundle.mjs');
        const built = await isleBundle({development:true});
        return path.endsWith('.js') ? built.bundle : built.license;
      }
      if (path === 'ui/town-pixi.js' || path === 'ui/town-pixi.LICENSE.txt') {
        const {pixiBundle} = await import('./pixi-bundle.mjs');
        const built = await pixiBundle({module:true});
        return path.endsWith('.js') ? built.bundle : built.license;
      }
      return readFileSync(file(path));
    }
    // The game shell has a text view. A missing graphic must not lock a player out.
    if (!source && (path.endsWith('.webp') || path === 'ui/town-pixi.js') &&
        !lstatSync(join(base, path), {throwIfNoEntry:false})) continue;
    pages.set('/' + path, [source ? readSource : readFileSync(file(path)), mime[path.split('.').at(-1)]]);
  }
  const load = name => import(pathToFileURL(source && name.startsWith('engine/') ?
    join(repo, 'src', name.slice(7)) : file((source ? 'lib/' : 'lib-v0621/') + name)).href);
  return {pages, load};
}

export async function playHarbor({source = false, model} = {}) {
  return playGame({source, model});
}

export async function playGame({isle = false, source = false, model} = {}) {
  if (source && model) throw Error('SOURCE_OFFLINE_ONLY');
  const {pages, load} = gameFiles({isle, source, model});
  const {root, projectId, sdkPath} = await load('local.mjs');
  const {createHarborAccess, issueHarborAccess} = await load('engine/harbor-access.mjs');
  const options = {root, projectId};
  // Even a valid AI code cannot activate a model in an offline process.
  if (model) Object.assign(options, {sdkPath, sdk: await import(pathToFileURL(sdkPath).href)});
  const harbor = createHarborAccess({...options, localSaves:true});
  let origin, stopping;
  const server = createServer({requestTimeout:12000, headersTimeout:5000}, async (req, res) => {
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, {'content-type': type, 'cache-control': 'no-store, private',
        'content-security-policy': policy, 'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer'});
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    const {method, headers, url} = req;
    if (stopping || 'http://' + headers.host !== origin ||
        (headers.origin !== undefined && headers.origin !== origin)) return send(403, {error:'FORBIDDEN'});
    if (method === 'GET' && pages.has(url)) {
      const [data, type] = pages.get(url);
      try { return send(200, typeof data === 'function' ? await data() : data, type); }
      catch { return send(503, {error:'ASSET_UNAVAILABLE'}); }
    }
    if (!url.startsWith('/api/harbor/') || url.includes('?')) return send(404, {error:'NOT_FOUND'});
    if (method === 'POST' && headers.origin !== origin) return send(403, {error:'FORBIDDEN'});
    if (method === 'POST' && headers['content-type'] !== 'application/json') return send(415, {error:'INVALID_ARGUMENT'});
    if (method !== 'POST' && method !== 'GET') return send(405, {error:'INVALID_ARGUMENT'});
    let body;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return send(413, {error:'INVALID_ARGUMENT'});
        chunks.push(chunk);
      }
      if (method === 'GET' && size) return send(400, {error:'INVALID_ARGUMENT'});
      body = size ? JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks))) : null;
    } catch { return send(400, {error:'INVALID_ARGUMENT'}); }
    try {
      if (url === '/api/harbor/start' && (body?.isle === true) !== isle) return send(400, {error:'INVALID_ARGUMENT'});
      const reply = await harbor.handle({method, path:url.slice(4), headers, body});
      send(reply.status, reply.body);
    } catch { send(503, {error:'NEEDS_ATTENTION'}); }
  });
  function close() {
    return stopping ??= Promise.all([harbor.close(), new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    })]).then(() => {});
  }
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    if (model) {
      console.log('即将签发新码，本项目此前的海港和潮见岛许可将失效。');
      const {code} = await issueHarborAccess(options, model);
      console.log('独立 AI 存档，需在游戏中另行确认费用才会启用模型。');
      console.log('请在 120 秒内将一次码填入「本机存档」，请勿分享。');
      console.log(code);
    }
    origin = 'http://127.0.0.1:' + server.address().port;
    return {origin, close};
  } catch (error) {
    await close();
    throw error;
  }
}

export async function gameCLI(isle = false) {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const game = isle ? 'isle' : 'harbor';
  const title = isle ? '潮见岛 3D' : '海港';
  const usage = `pnpm play:${game} [-- --source | -- --save | -- --model 模型ID]`;
  const source = args[0] === '--source' && (args.length === 1 || (args.length === 2 && args[1] === '--save'));
  if (args.length === 1 && args[0] === '--help') return console.log(usage);
  if (args.length && !source && !(args.length === 1 && args[0] === '--save') &&
      !(args.length === 2 && args[0] === '--model' && args[1])) {
    process.exitCode = 2;
    return console.error(usage);
  }
  try {
    const app = await playGame({isle, source, model:args[0] === '--model' ? args[1] : undefined});
    console.log(`EMA~异世界朋友收集 · ${title} · 仅本机可用 · Ctrl+C 结束`, app.origin);
    if (source) console.log('源码开发模式。刷新页面会重新生成界面。');
    if (args[0] !== '--model') console.log('可以直接读取本机存档，也可以选择临时试玩。');
    const stop = () => app.close().catch(() => {
      console.error(`${title}未正常关闭，请先核对独立存档。`);
      process.exitCode = 1;
    });
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch {
    console.error(`无法打开${title}。请先运行 pnpm build:friends，并检查本机权限和所选模型。`);
    process.exitCode = 1;
  }
}

if (import.meta.main) await gameCLI();
