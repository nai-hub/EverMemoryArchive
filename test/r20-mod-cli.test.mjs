import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, mkdtempDisposableSync, readFileSync, readdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMod, packMod } from '../src/mod-loader.mjs';
import { maxArchive } from '../src/world-pack-archive.mjs';

const script = fileURLToPath(new URL('../scripts/ema-mod.mjs', import.meta.url));
function author(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'ema-author-'));
  t.after(() => temp.remove());
  const root = temp.path;
  const run = (status, args) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: root, env: { HOME: root }, encoding: 'utf8', timeout: 10000,
    });
    assert.equal(result.status, status, result.error?.message ?? (result.stderr + result.stdout));
    assert.equal(status ? result.stdout : result.stderr, '');
    return status ? result.stderr : result.stdout;
  };
  return { file: name => join(root, name), ok: (...args) => run(0, args), fail: (...args) => run(1, args) };
}

test('R18-08 · help, editable data-only template and exclusive creation', t => {
  const { file, ok, fail } = author(t);
  assert.match(ok('--help'), /init .*check .*pack /s);
  assert.match(fail('pack', 'src'), /用法/);
  assert.match(fail('init', 'src', '../bad'), /mod.json id/);
  assert.equal(existsSync(file('src')), false);
  assert.match(ok('init', 'src', 'author.book'), /author.book@1.0.0/);
  assert.deepEqual(readdirSync(file('src')).sort(), ['content.json', 'mod.json']);
  const content = JSON.parse(readFileSync(file('src/content.json')));
  content.defs[0].pages[0] = '我在潮线旁拾到两片白贝。';
  writeFileSync(file('src/content.json'), JSON.stringify(content));
  assert.match(fail('init', 'src', 'other.id'), /已存在/);
  const output = ok('check', 'src');
  assert.match(ok('pack', 'src', 'book.zip'), /回读通过/);
  const zip = readFileSync(file('book.zip'));
  assert.deepEqual(loadMod(zip).content, content);
  assert.ok(output.includes(loadMod(zip).digest));
  assert.equal(ok('check', 'book.zip'), output);
  assert.match(fail('pack', 'src', 'book.zip'), /已存在/);
  assert.deepEqual(readFileSync(file('book.zip')), zip);
  assert.match(fail('pack', 'src', 'src/nested.zip'), /源目录外/);
  assert.equal(existsSync(file('src/nested.zip')), false);
});

for (const sample of ['tide-notes', 'reading-room']) test(`R18-08 · official ${sample} agrees with the host loader`, t => {
  const { ok, file } = author(t);
  const dir = fileURLToPath(new URL(`../examples/mods/${sample}`, import.meta.url));
  const before = ok('check', dir);
  assert.ok(before.includes(loadMod(dir).digest));
  ok('pack', dir, 'sample.emamod.zip');
  assert.deepEqual(readFileSync(file('sample.emamod.zip')), packMod(dir));
  assert.equal(ok('check', 'sample.emamod.zip'), before);
});

test('R18-08 · reject executable payloads without running them, malformed data and unsafe paths', t => {
  const { file, ok, fail } = author(t);
  ok('init', 'src', 'test.data');
  writeFileSync(file('src/run.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('ran', 'yes');");
  assert.match(fail('pack', 'src', 'bad.zip'), /run.mjs/);
  assert.equal(existsSync(file('bad.zip')), false);
  assert.equal(existsSync(file('ran')), false);
  ok('init', 'other', 'test.clean');
  symlinkSync(file('other'), file('linked'));
  assert.match(fail('check', 'linked'), /链接/);
  assert.match(fail('pack', 'other', 'linked/out.zip'), /链接/);
  assert.match(fail('init', 'linked/new', 'test.data'), /链接/);
  assert.equal(existsSync(file('other/new')), false);
  writeFileSync(file('other/content.json'), '{"schema":true,"schema":false}');
  assert.match(fail('check', 'other'), /content.json.*重复键/);
});

test('R18-08 · ZIP input is bounded and rejects links, mode changes and corrupt bytes', t => {
  const { file, ok, fail } = author(t);
  ok('init', 'src', 'test.zip');
  ok('pack', 'src', 'ok.zip');
  const data = readFileSync(file('ok.zip'));
  data[0] ^= 1;
  writeFileSync(file('bad.zip'), data);
  assert.match(fail('check', 'bad.zip'), /ZIP/);
  truncateSync(file('bad.zip'), maxArchive + 1);
  assert.match(fail('check', 'bad.zip'), /超过/);
  symlinkSync(file('ok.zip'), file('link.zip'));
  assert.match(fail('check', 'link.zip'), /链接/);
  assert.match(fail('pack', 'src', 'link.zip'), /已存在/);
  chmodSync(file('ok.zip'), 0o700);
  assert.match(fail('check', 'ok.zip'), /执行权限/);
  chmodSync(file('ok.zip'), 0o600);
  linkSync(file('ok.zip'), file('hard.zip'));
  assert.match(fail('check', 'hard.zip'), /链接/);
});
