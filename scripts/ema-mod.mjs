#!/usr/bin/env node
// Offline L1 authoring only. Never extract, import or activate package contents.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { loadMod, packMod } from '../src/mod-loader.mjs';
import { modZip } from '../src/mod-archive.mjs';
import { maxArchive, sha256 } from '../src/world-pack-archive.mjs';

const help = `EMA Mod · 离线 L1 作者工具（不执行代码，不安装或启用）
用法：node scripts/ema-mod.mjs <命令> ...
  init <new-dir> <mod.id>   新建纯数据书籍模板，例如 init my-book author.book
  check <dir|zip>           校验作者目录或 .zip 包，显示规范包摘要
  pack <dir> <new.zip>      打包到源目录外的新文件并回读，例如 pack my-book my-book.emamod.zip
父目录须已存在，不接受链接，不覆盖已有目录或文件。`;

function safeParent(path) {
  const parent = dirname(path);
  if (realpathSync.native(parent) !== parent) throw Error('父目录不能经过符号链接。');
}

function init(dir, id) {
  const manifest = { schema: 'ema.mod/v1', id, version: '1.0.0', emaApi: '^1.0.0', layers: ['L1'], requires: [] };
  const content = { schema: 'ema.content/v1', defs: [{ defId: 'note', kind: 'book', name: '海岸札记',
    tags: ['book'], salienceTier: 2, affordances: [], pages: ['在这里写下第一页。'] }] };
  const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
  const data = json(content), path = 'content.json';
  // Validate before creating anything. Leave the generated checksum table out
  // of the editable source so that the author can change the book directly.
  const files = [{ path, size: data.length, sha256: sha256(data) }];
  loadMod(modZip({ ...manifest, files }, new Map([[path, data]])));
  safeParent(dir);
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, path), data, { flag: 'wx' });
  writeFileSync(join(dir, 'mod.json'), json(manifest), { flag: 'wx' });
  return loadMod(dir);
}

function readArchive(path, stat) {
  if (!/\.zip$/i.test(path) || !stat.isFile() || stat.nlink !== 1 || stat.mode & 0o7111) {
    throw Error('请选择独立、无执行权限的普通 .zip 文件或真实目录，不支持链接。');
  }
  if (!stat.size || stat.size > maxArchive) throw Error(`ZIP 为空或超过 ${maxArchive} 字节。`);
  // Check size before allocating; never follow a swapped link or block on a FIFO.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const verify = () => {
      const s = fstatSync(fd);
      if (s.dev !== stat.dev || s.ino !== stat.ino || s.size !== stat.size || s.mode !== stat.mode || s.nlink !== 1) {
        throw Error('读取期间文件发生变化，请保存后重试。');
      }
    };
    verify();
    const data = Buffer.alloc(stat.size);
    for (let offset = 0; offset < data.length;) {
      const n = readSync(fd, data, offset, data.length - offset);
      if (!n) throw Error('ZIP 读取不完整。');
      offset += n;
    }
    verify();
    return data;
  } finally { closeSync(fd); }
}

function check(path) {
  safeParent(path);
  const stat = lstatSync(path);
  return loadMod(stat.isDirectory() ? path : readArchive(path, stat));
}

function pack(dir, output) {
  if (!/\.zip$/i.test(output) || output.startsWith(dir + sep)) throw Error('请在源目录外指定新的 .zip 文件。');
  safeParent(output);
  const bytes = packMod(dir);
  writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
  const data = readArchive(output, lstatSync(output));
  const mod = loadMod(data);
  if (!bytes.equals(data) || mod.digest !== sha256(bytes)) throw Error('回读摘要不符，请勿分发此文件。');
  return mod;
}

function main(args) {
  const [command, input, other] = args;
  if (!args.length || (args.length === 1 && ['help', '--help', '-h'].includes(command))) return console.log(help);
  if (!input?.trim() || args.length !== (command === 'check' ? 2 : 3) ||
      !['init', 'check', 'pack'].includes(command) || (command !== 'check' && !other.trim())) {
    throw Error(`命令或参数不正确。\n${help}`);
  }
  const path = resolve(input);
  const mod = command === 'init' ? init(path, other) : command === 'check' ? check(path) : pack(path, resolve(other));
  const { id, version, files } = mod.manifest;
  console.log(`${{init:'模板已创建',check:'校验通过',pack:'打包及回读通过'}[command]}：${id}@${version} · L1 · ${files.length} 个载荷文件\nSHA-256 ${mod.digest}`);
}

try { main(process.argv.slice(2)); }
catch (error) {
  const d = error.diagnostic;
  const hints = { EEXIST:'目标已存在，不会覆盖。', ENOENT:'路径不存在，请检查输入和父目录。',
    ENOTDIR:'请检查父目录。', EACCES:'没有文件访问权限。', ELOOP:'不支持链接。' };
  const message = d ? `${d.file} ${d.path}: ${d.message}；${d.hint}` : hints[error.code] ?? error.message;
  console.error(`ema-mod: ${message}`);
  process.exitCode = 1;
}
