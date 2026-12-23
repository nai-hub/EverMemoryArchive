import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as immediate } from 'node:timers/promises';
import { BilibiliLoginManager } from '../vendor/companion/bilibili.mjs';
import { companionBilibili } from '../src/town-bilibili.mjs';
import { hostConnections } from '../src/town-connections.mjs';
import { townChannels } from '../src/town-channels.mjs';
import { openStore } from '../src/store.mjs';
import * as plugin from '../vendor/companion/qqbot.mjs';

const png = 'data:image/png;base64,iVBORw0KGgo=';
const worldInstanceId = 'fixture-sea';

function createMockPlaywright({ onGoto, onEvaluate, initialCookies = [], setCookieStyle = 'headersAll' } = {}) {
  const emitter = new EventEmitter();
  const cookies = [...initialCookies];
  let currentUrl = 'https://passport.bilibili.com/login';
  const gotoHistory = [];
  let closed = false;

  const page = {
    on(ev, fn) {
      emitter.on(ev, fn);
    },
    url() {
      return currentUrl;
    },
    async goto(url) {
      currentUrl = url;
      gotoHistory.push(url);
      if (onGoto) {
        await onGoto(url, { emitResponse, cookies, setCurrentUrl: (u) => { currentUrl = u; } });
      }
    },
    async waitForSelector() {},
    async waitForLoadState() {},
    async waitForTimeout() {},
    async evaluate(fn) {
      if (onEvaluate) {
        return await onEvaluate(fn, currentUrl);
      }
      const str = String(fn);
      if (str.includes('data:image')) {
        return { dataUrl: png };
      }
      return null;
    },
    locator() {
      return {
        first() {
          return { isVisible: async () => false };
        }
      };
    },
    async close() {
      closed = true;
    }
  };

  const context = {
    pages() {
      return [page];
    },
    async cookies() {
      return [...cookies];
    },
    async addCookies(list) {
      for (const item of list) {
        const idx = cookies.findIndex((c) => c.name === item.name);
        if (idx >= 0) cookies[idx] = { ...cookies[idx], ...item };
        else cookies.push({ ...item });
      }
    },
    async storageState({ path }) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(path, JSON.stringify({ cookies }), { mode: 0o600 });
    },
    async close() {
      closed = true;
    }
  };

  function emitResponse({ url, jsonData, setCookies = [] }) {
    const res = {
      url: () => url,
      json: async () => jsonData
    };
    if (setCookieStyle === 'headersAll') {
      res.headers = () => ({
        all: async () => ({ 'set-cookie': setCookies.join('\n') })
      });
    } else if (setCookieStyle === 'headersArray') {
      res.headersArray = async () => setCookies.map((value) => ({ name: 'set-cookie', value }));
    } else {
      res.allHeaders = async () => ({ 'set-cookie': setCookies.join('\n') });
    }
    emitter.emit('response', res);
  }

  return {
    context,
    page,
    cookies,
    gotoHistory,
    emitResponse,
    isClosed: () => closed
  };
}

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => handler(String(url), init);
  t.after(() => {
    globalThis.fetch = original;
  });
}

test('page JS wins qrcode/poll with code=0 and prevents duplicate Node fetch polling', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-bili-qr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let nodePollFetches = 0;
  mockFetch(t, async (url) => {
    if (url.includes('qrcode/poll')) {
      nodePollFetches++;
      return new Response(JSON.stringify({ code: 0, data: { code: 86038, message: 'expired' } }), { status: 200 });
    }
    if (url.includes('web-interface/nav')) {
      return new Response(JSON.stringify({ code: 0, data: { isLogin: true, mid: 12345678, uname: 'Atori' } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  const pw = createMockPlaywright({
    onGoto: async (url, { emitResponse }) => {
      if (url.includes('passport.bilibili.com/login')) {
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
          jsonData: { code: 0, data: { qrcode_key: 'key-page-wins', url: 'https://passport.bilibili.com/h5-app/passport/login/scan?nav=1' } }
        });
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=key-page-wins',
          jsonData: { code: 0, data: { code: 0, message: '', url: 'https://www.bilibili.com/?cross=1' } },
          setCookies: ['SESSDATA=sess-from-page-poll; Path=/; HttpOnly', 'bili_jct=jct-1; Path=/']
        });
      }
    }
  });

  const statuses = [];
  const mgr = new BilibiliLoginManager({
    context: pw.context,
    outputQrPath: join(dir, 'qr.png'),
    cookieSavePath: join(dir, 'cookies.json'),
    storageStatePath: join(dir, 'state.json'),
    pollIntervalMs: 30,
    expireSettleMs: 300,
    onStatusChange: (s) => statuses.push(s.status)
  });

  const session = await mgr.createLoginSession();
  const res = await session.waitForScan(3000);

  assert.equal(nodePollFetches, 0);
  assert.equal(res.success, true);
  assert.equal(res.uid, '12345678');
  assert.equal(res.uname, 'Atori');
  assert.equal(statuses.includes('expired'), false);
  assert.equal(statuses.at(-1), 'success');
  assert.equal(pw.gotoHistory.includes('https://www.bilibili.com/?cross=1'), true);
});

test('race where Node fetch sees 86038 after page consumes key recovers via page poll and mid-redirect nav tolerance', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-bili-race-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let navCalls = 0;
  let pollCalls = 0;
  let pw;

  mockFetch(t, async (url) => {
    if (url.includes('qrcode/poll')) {
      pollCalls++;
      // Page JS already consumed the one-time key on Bilibili's server, so Node fetch receives 86038;
      // 40ms later the browser delivers the qrcode/poll code=0 response while navigating.
      setTimeout(() => {
        pw.emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=key-race',
          jsonData: { code: 0, data: { code: 0, message: '', url: 'https://www.bilibili.com/?cross=race' } },
          setCookies: ['SESSDATA=sess-race; Path=/; HttpOnly']
        });
      }, 40);
      return new Response(JSON.stringify({ code: 0, data: { code: 86038, message: 'QR expired' } }), { status: 200 });
    }
    if (url.includes('web-interface/nav')) {
      return new Response(JSON.stringify({ code: 0, data: { isLogin: true, mid: 87654321, uname: 'RaceUser' } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  pw = createMockPlaywright({
    setCookieStyle: 'headersArray',
    onGoto: async (url, { emitResponse }) => {
      if (url.includes('passport.bilibili.com/login')) {
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
          jsonData: { code: 0, data: { qrcode_key: 'key-race', url: 'https://passport.bilibili.com/scan/race' } }
        });
      }
    },
    onEvaluate: async (fn) => {
      const src = String(fn);
      if (src.includes('data:image')) return { dataUrl: png };
      if (src.includes('web-interface/nav')) {
        navCalls++;
        if (navCalls === 1) {
          throw new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation');
        }
        return null;
      }
      return null;
    }
  });

  const statuses = [];
  const mgr = new BilibiliLoginManager({
    context: pw.context,
    outputQrPath: join(dir, 'qr.png'),
    cookieSavePath: join(dir, 'cookies.json'),
    storageStatePath: join(dir, 'state.json'),
    pollIntervalMs: 30,
    expireSettleMs: 500,
    onStatusChange: (s) => statuses.push(s.status)
  });

  const session = await mgr.createLoginSession();
  const res = await session.waitForScan(3000);

  assert.equal(pollCalls, 1);
  assert.equal(res.success, true);
  assert.equal(res.uid, '87654321');
  assert.equal(typeof res.uid, 'string');
  assert.equal(res.uname, 'RaceUser');
  assert.equal(statuses.includes('expired'), false);
  assert.equal(statuses.at(-1), 'success');
});

test('missing DedeUserID is backfilled from /x/web-interface/nav mid and townChannels completes PENDING -> CONNECTED', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'ema-bili-conn-'));

  mockFetch(t, async (url) => {
    if (url.includes('qrcode/poll')) {
      return new Response(JSON.stringify({ code: 0, data: { code: 86038, message: 'expired' } }), { status: 200 });
    }
    if (url.includes('web-interface/nav')) {
      // No DedeUserID in Set-Cookie, only nav returns numeric mid
      return new Response(JSON.stringify({ code: 0, data: { isLogin: true, mid: 12345678, uname: 'AtoriNav' } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  const pw = createMockPlaywright({
    onGoto: async (url, { emitResponse }) => {
      if (url.includes('passport.bilibili.com/login')) {
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
          jsonData: { code: 0, data: { qrcode_key: 'key-nav-uid', url: 'https://passport.bilibili.com/scan/nav' } }
        });
      }
    }
  });

  const host = hostConnections({
    folder,
    worldInstanceId,
    plugin,
    fetchImpl: () => assert.fail('offline'),
    webSocketFactory: () => assert.fail('offline')
  });
  t.after(() => host.close());

  const store = openStore({ file: ':memory:', projectId: 'fixture', worldInstanceId });
  t.after(store.close);
  const { db, now } = store;

  let sessionPromise;
  const adapter = companionBilibili({
    folder,
    worldInstanceId,
    connections: host.connections,
    now,
    loginSessionFactory: async (opts) => {
      const mgr = new BilibiliLoginManager({
        ...opts,
        context: pw.context,
        pollIntervalMs: 25,
        expireSettleMs: 200
      });
      sessionPromise = mgr.createLoginSession();
      return sessionPromise;
    },
    feedBrowser: () => assert.fail('no browse')
  });
  t.after(async () => { await adapter.close(); rmSync(folder, { recursive: true, force: true }); });

  const api = townChannels({
    db,
    tx: (fn) => (db.isTransaction ? fn() : store.tx(fn)),
    now,
    worldInstanceId,
    adapters: { bilibili: adapter },
    identity: () => ({ enabled: true, permissionVersion: 1, runtimeGeneration: 1 }),
    grant: () => true
  });

  host.connections.configure({ id: 'atori', channel: 'bilibili', remove: false, remember: true, browse: false });

  api.configure({ channel: 'bilibili', personaId: 'atori', action: 'connect', requestId: 'req-1', version: 1 });
  await api.tick();
  assert.equal(api.view('atori')[1].status, 'PENDING');

  // Page JS receives 86090 (scanned) first; Node fetch is suppressed inside recent poll window
  pw.emitResponse({
    url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=key-nav-uid',
    jsonData: { code: 0, data: { code: 86090, message: 'Scanned' } }
  });
  await new Promise((r) => setTimeout(r, 60));

  api.configure({ channel: 'bilibili', personaId: 'atori', action: 'check', requestId: 'req-2', version: 2 });
  await api.tick();
  assert.equal(api.view('atori')[1].status, 'PENDING');
  assert.match(api.view('atori')[1].issue, /手机/);

  // Page JS confirms login with code=0 and SESSDATA ONLY (missing DedeUserID)
  pw.emitResponse({
    url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=key-nav-uid',
    jsonData: { code: 0, data: { code: 0, message: '', url: 'https://www.bilibili.com/' } },
    setCookies: ['SESSDATA=fixture-sessdata-secret; Path=/; HttpOnly']
  });

  await sessionPromise;
  // Wait for background waitForScan + cookie save to settle
  for (let i = 0; i < 40; i++) {
    await immediate();
    await new Promise((r) => setTimeout(r, 25));
    api.configure({ channel: 'bilibili', personaId: 'atori', action: 'check', requestId: `req-chk-${i}`, version: 3 + i });
    await api.tick();
    if (api.view('atori')[1].status === 'CONNECTED') break;
  }

  const view = api.view('atori')[1];
  assert.equal(view.status, 'CONNECTED');
  assert.equal(view.connected, true);

  const link = db.prepare("SELECT status, accountRef, ownerId FROM town_channel_links WHERE personaId='atori' AND channel='bilibili'").get();
  assert.equal(link.status, 'CONNECTED');
  assert.equal(link.ownerId, 'owner');
  assert.ok(link.accountRef && link.accountRef.length > 0);
  assert.doesNotMatch(JSON.stringify([view, link]), /fixture-sessdata-secret|12345678/);

  // Verify persisted cookie file contains normalized string uid
  const savedDir = join(folder, 'bili-saved-' + db.prepare("SELECT worldId FROM town_channel_links WHERE personaId='atori'").get().worldId);
  void savedDir;
  const savedFiles = await import('node:fs').then((m) => m.readdirSync(folder).filter((n) => n.startsWith('bili-saved-')));
  assert.equal(savedFiles.length, 1);
  const cookieJson = JSON.parse(readFileSync(join(folder, savedFiles[0], 'bilibili-cookies.json'), 'utf8'));
  assert.equal(cookieJson.uid, '12345678');
});

test('missing DedeUserID and empty cookieString falls back to in-page nav on www.bilibili.com', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-bili-inpage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  mockFetch(t, async (url) => {
    if (url.includes('web-interface/nav')) {
      return new Response(JSON.stringify({ code: -101, message: 'not logged in' }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  const pw = createMockPlaywright({
    onGoto: async (url, { emitResponse }) => {
      if (url.includes('passport.bilibili.com/login')) {
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
          jsonData: { code: 0, data: { qrcode_key: 'key-fallback-page', url: 'https://passport.bilibili.com/scan/fb' } }
        });
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=key-fallback-page',
          jsonData: { code: 0, data: { code: 0, message: '' } }
        });
      }
    },
    onEvaluate: async (fn, currentUrl) => {
      const src = String(fn);
      if (src.includes('data:image')) return { dataUrl: png };
      if (src.includes('web-interface/nav')) {
        if (currentUrl.includes('www.bilibili.com')) {
          return { code: 0, data: { isLogin: true, mid: 99887766, uname: 'HomeNavUser' } };
        }
        return null;
      }
      return null;
    }
  });

  const mgr = new BilibiliLoginManager({
    context: pw.context,
    outputQrPath: join(dir, 'qr.png'),
    cookieSavePath: join(dir, 'cookies.json'),
    storageStatePath: join(dir, 'state.json'),
    pollIntervalMs: 25,
    expireSettleMs: 100
  });

  const session = await mgr.createLoginSession();
  const res = await session.waitForScan(3000);

  assert.equal(res.success, true);
  assert.equal(res.uid, '99887766');
  assert.equal(res.uname, 'HomeNavUser');
  assert.equal(pw.gotoHistory.includes('https://www.bilibili.com/'), true);
});

test('qr.state === success while profile write is still pending stays PENDING and does not release session', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'ema-bili-pending-'));

  const host = hostConnections({
    folder,
    worldInstanceId,
    plugin,
    fetchImpl: () => assert.fail('offline'),
    webSocketFactory: () => assert.fail('offline')
  });
  t.after(() => host.close());

  const store = openStore({ file: ':memory:', projectId: 'fixture', worldInstanceId });
  t.after(store.close);
  const { db, now } = store;

  let loginOpts;
  const wait = Promise.withResolvers();
  let closedCalled = 0;

  const adapter = companionBilibili({
    folder,
    worldInstanceId,
    connections: host.connections,
    now,
    loginSessionFactory: async (opts) => {
      loginOpts = opts;
      return {
        info: { qrDataUrl: png, expiresAt: now() + 180000 },
        waitForScan: () => wait.promise,
        close: async () => { closedCalled++; }
      };
    },
    feedBrowser: () => assert.fail('no browse')
  });
  t.after(async () => { await adapter.close(); rmSync(folder, { recursive: true, force: true }); });

  const api = townChannels({
    db,
    tx: (fn) => (db.isTransaction ? fn() : store.tx(fn)),
    now,
    worldInstanceId,
    adapters: { bilibili: adapter },
    identity: () => ({ enabled: true, permissionVersion: 1, runtimeGeneration: 1 }),
    grant: () => true
  });

  host.connections.configure({ id: 'atori', channel: 'bilibili', remove: false, remember: false, browse: false });

  api.configure({ channel: 'bilibili', personaId: 'atori', action: 'connect', requestId: 'p-1', version: 1 });
  await api.tick();
  assert.equal(api.view('atori')[1].status, 'PENDING');

  // Simulate onStatusChange({ status: 'success' }) fired before waitForScan resolves
  loginOpts.onStatusChange({ status: 'success' });
  api.configure({ channel: 'bilibili', personaId: 'atori', action: 'check', requestId: 'p-2', version: 2 });
  await api.tick();
  assert.equal(api.view('atori')[1].status, 'PENDING');
  assert.equal(closedCalled, 0);

  // Now waitForScan resolves with numeric uid (should be normalized to string)
  wait.resolve({ success: true, uid: 24681357, cookies: { SESSDATA: 'sec' } });
  await immediate();
  await immediate();

  api.configure({ channel: 'bilibili', personaId: 'atori', action: 'check', requestId: 'p-3', version: 3 });
  await api.tick();
  assert.equal(api.view('atori')[1].status, 'CONNECTED');
  assert.equal(api.view('atori')[1].connected, true);
});

test('genuine unscanned 86038 expires cleanly after brief settlement check', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-bili-exp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  mockFetch(t, async (url) => {
    if (url.includes('qrcode/poll')) {
      return new Response(JSON.stringify({ code: 0, data: { code: 86038, message: 'QR expired' } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  const pw = createMockPlaywright({
    onGoto: async (url, { emitResponse }) => {
      if (url.includes('passport.bilibili.com/login')) {
        emitResponse({
          url: 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
          jsonData: { code: 0, data: { qrcode_key: 'key-expired', url: 'https://passport.bilibili.com/scan/exp' } }
        });
      }
    }
  });

  const statuses = [];
  const mgr = new BilibiliLoginManager({
    context: pw.context,
    outputQrPath: join(dir, 'qr.png'),
    cookieSavePath: join(dir, 'cookies.json'),
    storageStatePath: join(dir, 'state.json'),
    pollIntervalMs: 25,
    expireSettleMs: 120,
    onStatusChange: (s) => statuses.push(s.status)
  });

  const session = await mgr.createLoginSession();
  const res = await session.waitForScan(3000);

  assert.equal(res.success, false);
  assert.match(res.message, /86038|expired/i);
  assert.deepEqual(statuses, ['expired']);
  assert.equal(pw.isClosed(), true);
});
