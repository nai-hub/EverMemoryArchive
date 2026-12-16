// Focused P03 v2 browser checks, NOT the S5 runner or real end-to-end evidence.
// From an offline build copy: node scripts/s5-browser-ui.mjs
// Linux, Python 3/libseccomp, installed Chrome, local Playwright. No server or install.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = realpathSync(join(import.meta.dirname, '..'));
const ui = join(root, 'packages/use-ema/workbenches/ema-beta/ui');
const origin = 'http://127.0.0.1'; // virtual origin only, all responses via the debugging pipe
const api = '/api/plugins/@local/ema-beta/';
const chrome = '/opt/google/chrome/chrome';

// Block Internet sockets in the driver AND Chrome children, including background
// traffic outside Playwright routing. Fail closed if the OS filter is unavailable.
const offline = `
import ctypes as c, errno, os, socket, sys
lib = c.CDLL('libseccomp.so.2')
lib.seccomp_init.restype = c.c_void_p
ctx = c.c_void_p(lib.seccomp_init(0x7fff0000)) # SCMP_ACT_ALLOW
class Compare(c.Structure):
    _fields_ = [('arg',c.c_uint), ('op',c.c_uint), ('value',c.c_uint64), ('hi',c.c_uint64)]
not_unix = Compare(0, 1, socket.AF_UNIX, 0) # SCMP_CMP_NE
for call in (b'socket', b'socketpair'):
    nr = lib.seccomp_syscall_resolve_name(call)
    if not ctx or nr < 0 or lib.seccomp_rule_add_array(ctx, 0x50000 | errno.EPERM, nr, 1, c.byref(not_unix)):
        sys.exit('BLOCKED: socket filter unavailable')
if lib.seccomp_load(ctx): sys.exit('BLOCKED: seccomp unavailable')
for family in (socket.AF_INET, socket.AF_INET6):
    try: socket.socket(family)
    except PermissionError: continue
    sys.exit('BLOCKED: network not isolated')
os.execv(sys.argv[1], sys.argv[1:])
`;

if (import.meta.main) {
  process.umask(0o077);
  const roots = [root, realpathSync(process.cwd())];
  function fresh(name) {
    const dir = mkdtempSync(`/tmp/ema-s5-${name}.`);
    assert.equal(realpathSync(dir), dir);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    for (const p of roots) assert(!`${dir}/`.startsWith(`${p}/`) && !`${p}/`.startsWith(`${dir}/`));
    roots.push(dir);
    return dir;
  }
  const tmp = fresh('tmp');
  const env = {
    PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', TZ: 'Asia/Shanghai', PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
    HOME: fresh('home'), PENGUIN_HOME: fresh('penguin-home'), EMA_WORLD_DATA_DIR: fresh('world-data'),
    EMA_S5_EVIDENCE_ROOT: fresh('evidence'), TMPDIR: tmp, TMP: tmp, TEMP: tmp,
  };
  console.log('Evidence:', env.EMA_S5_EVIDENCE_ROOT);
  const child = spawnSync('/usr/bin/python3', ['-I', '-B', '-c', offline, process.execPath,
    '--input-type=module', '-e', `import { run } from ${JSON.stringify(import.meta.url)}; await run()`],
    { env, cwd: tmp, stdio: 'inherit', timeout: 120000 });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

const people = [{ id: 'a', name: '合成甲' }, { id: 'b', name: '合成乙' }];
const title = '要不要带短篇集去阳台读一会儿？';
const partial = '《短篇集》累计读过 2 次，未确认读完。';
const chat = '#quick-prompts-row-items';
const room = '#kernel-objects-list-items';
const list = '#kernel-proposals-list';
const decisions = {
  accept: ['接受', 'accepted', '已接受邀请'],
  reject: ['拒绝', 'rejected', '已拒绝邀请'],
  reschedule: ['改期', 'rescheduled', '已改期'],
};

function projection(id, { revision = 10, lit = true, status = 'pending', off = false, progress = partial } = {}) {
  const placeId = 'study-desk';
  const book = { worldId: 'default_world', itemId: 'item:short-story-book', name: '短篇集', quantity: 1,
    lifecycle: 'active', revision: 5, placementType: 'place_surface', placeId, holderPersonaId: null,
    containerId: null, ownerPersonaId: null, legacyObjectId: 'obj:short-story-book', allowedUses: ['use:read'] };
  const invitation = { personaId: 'a', proposalId: 'p1', title, status,
    suggestedActionId: 'journey:balcony-reading', rescheduledNote: 'CANARY_note' };
  const a = id === 'a';
  return { ok: true, personaId: id, revision, killSwitches: { sse: true, s5_reality_projection: off }, snapshot: {
    presence: { personaId: id, currentLocationId: placeId, enabled: true, posture: 'idle',
      factToken: 'synthetic', authorityEpoch: 1, runtimeGeneration: 1 },
    opportunity: { currentLocation: { placeId, name: '书房', description: '合成书房' },
      // Deliberately keep the stale read choice in the dark.
      allowedTransitions: a ? [{ kind: 'use', actionId: `use:read:${book.itemId}`,
        targetItemId: book.itemId, label: 'CANARY_action' }] : [] },
    readingContext: a ? { lit, progressText: progress, activityId: 'CANARY_activity' } : { lit: true },
    placeItems: a ? [book] : [], heldItems: [], itemObservations: [], authorizedContainers: [],
    proposals: [invitation, { ...invitation, proposalId: 'other', personaId: 'c', title: 'CANARY_foreign' }],
    goals: [], episodes: [], recentEvents: [],
    guardSummary: { totalRecords: 0, completed: 0, deliveryUnknown: 0, leased: 0, needsAttentionActivities: 0 },
  } };
}

const auxiliary = new Set(['persona/model', 'persona/chat', 'budget', 'kernel/overworld', 'kernel/places/catalog',
  'kernel/proactive-audit', 'kernel/sleep-schedule', 'kernel/life-rhythm', 'kernel/daily-plan', 'kernel/daily-journal']);

async function scenario(browser, assets, name, record) {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false,
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const { posts, reads, errors } = record;
  const state = {};
  let hold;
  page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const req = route.request();
    const { origin: host, pathname, searchParams } = new URL(req.url());
    const key = pathname.slice(api.length);
    const id = searchParams.get('id');
    try {
      assert.equal(host, origin);
      if (req.method() === 'GET' && assets.has(pathname)) return await route.fulfill(assets.get(pathname));
      assert(pathname.startsWith(api), pathname);
      let json = { ok: true };
      if (req.method() === 'POST' && key === 'kernel/proposals/respond') {
        const body = req.postDataJSON();
        posts.push(body);
        assert(Object.hasOwn(decisions, name));
        assert.deepEqual(posts, [{ id: 'a', proposalId: 'p1', decision: name }]);
        state.status = decisions[name][1];
        state.revision = 11;
        // No new status in the POST response: only a fresh snapshot can show it.
      } else {
        assert.equal(req.method(), 'GET');
        if (key === 'personas') json.personas = people;
        else if (key === 'persona-cards') json.cards = [];
        else if (key === 'models') json.models = [];
        else if (key === 'persona') json.persona = { id, profile: { name: people.find(p => p.id === id).name } };
        else if (key === 'kernel/snapshot') {
          assert(['a', 'b'].includes(id));
          json = projection(id, state);
          reads.push([id, json.revision]);
          if (hold && id === 'a') await hold.promise;
        } // No live SSE updates or optional map pack: snapshots change only on explicit reads.
        else if (key === 'kernel/stream') return await route.fulfill({ status: 204 });
        else if (key === 'kernel/world-scene' || key.startsWith('assets/')) return await route.fulfill({ status: 404 });
        else assert(auxiliary.has(key), `unexpected GET ${key}`);
      }
      await route.fulfill({ json });
    } catch (e) {
      errors.push(e.message);
      await route.abort().catch(() => {});
    }
  });
  const visible = (sel, text) => page.locator(sel).filter({ hasText: text }).waitFor({ state: 'visible' });
  const text = sel => page.locator(sel).textContent();
  const refresh = () => page.locator('#btn-kernel-refresh').click();
  const screenshot = async sel => page.locator(sel).screenshot({ path: join(process.env.EMA_S5_EVIDENCE_ROOT, `${name}.png`) });
  const assertClear = async () => {
    for (const sel of [room, chat]) {
      await page.locator(sel).waitFor({ state: 'hidden' });
      assert.equal(await text(sel), '');
    }
    assert.equal(await page.locator(`${list} button`).count(), 0);
    assert.doesNotMatch(await text(list), /短篇集|CANARY/);
  };
  try {
    await page.goto(origin + '/');
    await visible(chat, partial);
    assert.match(await text(chat), /当前光线充足/);
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/kernel/snapshot?id=a')),
      page.getByRole('tab', { name: '轻世界' }).click(),
    ]);
    await visible(room, partial);
    await visible(list, '等待回应');
    assert.equal(await text(room), await text(chat));
    assert.match(await text(room), /角色可选：阅读/);
    assert.match(await text(list), /要不要带短篇集去阳台读一会儿/);
    assert.equal(await page.locator(`${list} button`).count(), 3);
    assert.doesNotMatch(await text('body'), /CANARY|已读完/);
    if (Object.hasOwn(decisions, name)) {
      const [button, , label] = decisions[name];
      await page.locator(list).getByRole('button', { name: button, exact: true }).click();
      await visible(list, label);
      assert.deepEqual(reads.at(-1), ['a', 11]);
      assert.deepEqual(posts, [{ id: 'a', proposalId: 'p1', decision: name }]);
      assert.equal(await page.locator(`${list} button`).count(), name === 'reschedule' ? 3 : 0);
      assert.doesNotMatch(await text(list), /等待回应|CANARY|已读完/);
      assert.match(await text(room), /未确认读完/);
      await screenshot(list);
    } else if (name === 'light') {
      Object.assign(state, { revision: 11, lit: false, progress: partial + '当前光线不足，无法继续阅读。' });
      await refresh();
      await visible(room, state.progress);
      assert.equal((await text(room)).match(/当前光线不足/g)?.length, 1);
      assert.doesNotMatch(await text(room), /角色可选：阅读|光线充足|已读完/);
      assert.equal(await text(chat), await text(room));
      await screenshot(room);
      Object.assign(state, { revision: 12, lit: true, progress: '累计读过 3 次，未确认读完。<b>书签</b>' });
      await refresh();
      await visible(room, state.progress);
      assert.match(await text(room), /角色可选：阅读/);
      assert.doesNotMatch(await text(room), /光线不足|2 次|已读完/);
      assert.equal(await page.locator(`${room} b`).count(), 0);
      await page.getByRole('tab', { name: '对话' }).click();
      await visible(chat, state.progress);
    } else if (name === 'stale') {
      state.revision = 9;
      await refresh();
      await assertClear();
      assert.deepEqual(reads.slice(-2), [['a', 9], ['a', 9]]);
      state.revision = 11;
      await refresh();
      await visible(room, partial);
      await visible(list, title);
      Object.assign(state, { revision: 12, off: true });
      await refresh();
      await assertClear();
      await screenshot(list);
    } else if (name === 'switch') {
      hold = Promise.withResolvers();
      const late = page.waitForResponse(r => r.url().endsWith('/kernel/snapshot?id=a'));
      await Promise.all([page.waitForRequest(r => r.url().endsWith('/kernel/snapshot?id=a')), refresh()]);
      await page.locator('#companion-trigger').click();
      await page.locator('.companion-option[data-persona-id="b"]').click();
      await visible('#nav-companion-name', '合成乙');
      await visible(room, '当前光线充足');
      assert.deepEqual(reads.at(-1), ['b', 10]);
      hold.resolve();
      await (await late).finished();
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      for (const sel of [room, chat, list, '#world-stage-controls']) assert.doesNotMatch(await text(sel), /短篇集|读过|CANARY/);
      assert.equal(await page.locator(`${list} button`).count(), 0);
      await screenshot(room);
    }
    assert.equal(await text('#error-banner'), '');
    assert.deepEqual(errors, []);
    assert.equal(posts.length, Object.hasOwn(decisions, name) ? 1 : 0);
  } catch (e) {
    console.error('Banner:', await text('#error-banner'), 'route/page errors:', errors, 'reads:', reads);
    await page.screenshot({ path: join(process.env.EMA_S5_EVIDENCE_ROOT, 'failure.png') });
    throw e;
  } finally {
    hold?.resolve();
    await context.close();
  }
}

export async function run() {
  const require = createRequire(join(root, 'packages/use-ema/package.json'));
  const { chromium } = existsSync(join(root, 'node_modules/playwright-core')) ? require('playwright-core') : require('playwright');
  const files = [['index.html', 'text/html; charset=utf-8'], ['style.css', 'text/css'], ['icon.svg', 'image/svg+xml'], ['dist/app.js', 'application/javascript']];
  const assets = new Map();
  const sha = data => createHash('sha256').update(data).digest('hex');
  const result = { scope: 'synthetic routes, browser only; NOT end-to-end or V01', node: process.version,
    started: new Date(), script: sha(readFileSync(import.meta.filename)), assets: {}, cases: [] };
  for (const [file, contentType] of files) {
    const body = readFileSync(join(ui, file));
    assets.set(file === 'index.html' ? '/' : '/' + file, { body, contentType });
    result.assets[file] = sha(body);
  }
  const browser = await chromium.launch({ executablePath: chrome, headless: true, timeout: 10000 });
  result.browser = browser.version();
  console.log(result.scope, result.browser, result.assets['dist/app.js']);
  try {
    for (const name of ['light', 'accept', 'reject', 'reschedule', 'stale', 'switch']) {
      const record = { name, reads: [], posts: [], errors: [], passed: false };
      result.cases.push(record);
      const stop = setTimeout(() => void browser.close(), 60000);
      try {
        await scenario(browser, assets, name, record);
      } finally {
        clearTimeout(stop);
      }
      record.passed = true;
      console.log('PASS', name, record.reads, record.posts);
    }
  } finally {
    writeFileSync(join(process.env.EMA_S5_EVIDENCE_ROOT, 'browser.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
    await browser.close();
  }
}
