// Run just the independent harbor in the latest local Penguin build. No town
// service, management endpoints, fixture responses or browser-selected model.
import { once } from 'node:events';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readBundle } from './friends-release.mjs';
import { harborAssets } from './harbor-assets.mjs';

const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>EMA~异世界朋友收集</title><link rel="icon" href="data:,">
<link rel="stylesheet" id="harbor-sheet" href="/ui/town-harbor.css">
<script type="module" src="/ui/play.js"></script></head>
<body><p>正在打开海港…</p></body></html>`;
const entry = modelReady => `import {openHarbor} from './town-harbor.js';
const page = new AbortController();
addEventListener('pagehide',()=>page.abort(),{once:true});
addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
await openHarbor({standalone:true,modelReady:${modelReady},signal:page.signal,returnTo:()=>location.reload()});
document.querySelector('body > p')?.remove();`;
const mime = {webp:'image/webp', js:'text/javascript', css:'text/css', txt:'text/plain'};
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
  "connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";

function packageFiles(modelReady) {
  const base = join(readBundle(join(import.meta.dirname, '../dist')), 'workbenches/ema-friends');
  function file(name) {
    const path = join(base, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || !stat.size || stat.nlink !== 1 || realpathSync(path) !== path) throw Error('INVALID_BUILD');
    return path;
  }
  const pages = new Map([['/', [page, 'text/html']], ['/ui/play.js', [entry(modelReady), mime.js]]]);
  for (const path of harborAssets) {
    // The game shell has a text view. A missing graphic must not lock a player out.
    if ((path.endsWith('.webp') || path === 'ui/town-pixi.js') &&
        !lstatSync(join(base, path), {throwIfNoEntry:false})) continue;
    pages.set('/' + path, [readFileSync(file(path)), mime[path.split('.').at(-1)]]);
  }
  const load = name => import(pathToFileURL(file('lib-v0620/' + name)).href);
  return {pages, load};
}

export async function playHarbor({save = false, model} = {}) {
  const {pages, load} = packageFiles(!!model);
  const {root, projectId, sdkPath} = await load('local.mjs');
  const {createHarborAccess, issueHarborAccess} = await load('engine/harbor-access.mjs');
  const options = {root, projectId};
  // Even a valid AI code cannot activate a model in an offline process.
  if (model) Object.assign(options, {sdkPath, sdk: await import(pathToFileURL(sdkPath).href)});
  const harbor = createHarborAccess(options);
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
    if (method === 'GET' && pages.has(url)) return send(200, ...pages.get(url));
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
    if (save || model) {
      console.log('即将签发新码，本项目此前的海港许可将失效。');
      const {code} = await issueHarborAccess(options, model);
      console.log(model ? '独立 AI 存档，需在游戏中另行确认费用才会启用模型。' : '本机离线存档');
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

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const usage = 'pnpm play:harbor [-- --save | -- --model 模型ID]';
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else if (args.length && !(args.length === 1 && args[0] === '--save') &&
      !(args.length === 2 && args[0] === '--model' && args[1])) {
    console.error(usage);
    process.exitCode = 2;
  } else {
    try {
      const app = await playHarbor({save:args[0] === '--save', model:args[1]});
      console.log('EMA~异世界朋友收集 · 仅本机可用 · Ctrl+C 结束', app.origin);
      if (!args.length) console.log('临时试玩无需一次码。要继续离线存档，在另一个终端运行 pnpm harbor:access。');
      const stop = () => app.close().catch(() => {
        console.error('海港未正常关闭，请先核对独立存档。');
        process.exitCode = 1;
      });
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    } catch {
      console.error('无法打开海港。请先运行 pnpm build:friends，并检查本机权限和所选模型。');
      process.exitCode = 1;
    }
  }
}
