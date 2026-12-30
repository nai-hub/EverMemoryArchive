// A directory is a trusted author-selected root, never a path from a package or UI.
// ZIP names are only Map keys: no extraction, module loading or remote resolution.
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { contents, maxArchive, maxJson, maxTexture, parseJson, zip, zipDirectory } from './world-pack-archive.mjs';

const maxFiles = 256; // including mod.json
const roots = new Set(['mod.json', 'content.json', 'world-pack.json', 'visuals.json']);
const folders = new Set(['assets', ...['maps', 'tilesets', 'characters', 'objects', 'effects', 'icons'].map(k => `assets/${k}`)]);
const maxManifest = 128 * 1024;

export function invalid(file, path, message, hint, modId) {
  const error = TypeError(`${file} ${path}: ${message}；${hint}`);
  error.diagnostic = { file, path, message, hint, modId };
  throw error;
}

export function readJson(files, file) {
  try { return parseJson(files.get(file)); }
  catch { invalid(file, '$', 'JSON 缺失、无效或超限', '请使用 UTF-8 并检查语法、重复键、深度和节点数'); }
}

function limit(name, mode) {
  const parts = name.split('/');
  const base = parts.pop(), folder = parts.join('/');
  const asset = parts.length === 2 && folders.has(folder) && /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,126}$/.test(base) &&
    base.endsWith(folder === 'assets/maps' ? '.json' : '.png');
  if (!roots.has(name) && !asset) {
    const label = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,159}$/.test(name) ? `：${name}` : '';
    invalid('mod.json', 'files.path', `路径或文件类型不支持${label}`, '请只使用 L1 根文件、assets/maps 布局和分类目录内的静态 PNG');
  }
  if (mode & 0o7111) invalid(name, 'mode', '文件带执行或特殊权限', '请改为普通数据文件');
  return name === 'mod.json' ? maxManifest : name.endsWith('.png') ? maxTexture : maxJson;
}

function readZip(input) {
  let entries;
  try { entries = zipDirectory(input, maxFiles, limit); }
  catch (error) {
    if (error.diagnostic) throw error;
    invalid('mod.json', 'files', 'ZIP 目录、文件类型或大小不合法', '请用受限 ZIP32 重新打包，检查重复名、链接和限额');
  }
  const files = new Map();
  for (const [name, entry] of entries) {
    try { files.set(name, contents(entry)); }
    catch { invalid(name, 'crc', 'ZIP 长度、解压或 CRC 校验失败', '请从原目录重新打包'); }
  }
  return files;
}

function readFile(path, stat, name) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const current = fstatSync(fd);
    if (!current.isFile() || current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size || current.nlink !== 1) {
      invalid(name, 'path', '读取时文件发生变化', '请从静止的普通目录重试');
    }
    const data = Buffer.alloc(stat.size);
    let at = 0;
    while (at < data.length) {
      const n = readSync(fd, data, at, data.length - at);
      if (!n) break;
      at += n;
    }
    if (at !== data.length || fstatSync(fd).size !== at) invalid(name, 'size', '读取时长度变化', '请保存后重试');
    return data;
  } finally { closeSync(fd); }
}

function readDirectory(root) {
  if (typeof root !== 'string' || !isAbsolute(root) || root.split('/').includes('..')) {
    invalid('mod.json', 'directory', '目录路径无效', '请使用受信本地绝对路径');
  }
  const files = new Map();
  let total = 0;
  function visit(dir, prefix) {
    const handle = opendirSync(dir);
    try {
      for (let entry; (entry = handle.readSync());) {
        const name = prefix + entry.name, path = join(dir, entry.name);
        const stat = lstatSync(path);
        if (stat.isSymbolicLink() || realpathSync.native(path) !== path) {
          invalid('mod.json', 'files.path', '目录中含链接', '请替换为真实目录和普通文件');
        }
        if (stat.isDirectory() && folders.has(name)) {
          visit(path, name + '/');
          continue;
        }
        const maxSize = limit(name, stat.mode);
        if (!stat.isFile() || stat.nlink !== 1 || files.has(name)) invalid(name, 'path', '重复、链接或非普通文件', '请使用独立的普通文件');
        total += stat.size;
        if (!stat.size || stat.size > maxSize || total > maxArchive || files.size >= maxFiles) {
          invalid(name, 'size', '文件为空或包超限', `请检查单文件上限 ${maxSize} 字节、总量 16 MiB 和 ${maxFiles} 个文件限制`);
        }
        files.set(name, readFile(path, stat, name));
      }
    } finally { handle.closeSync(); }
  }
  try {
    const dir = resolve(root);
    if (realpathSync.native(dir) !== dir || !lstatSync(dir).isDirectory()) {
      invalid('mod.json', 'directory', '目录为链接或类型错误', '请选择真实目录');
    }
    visit(dir, '');
  } catch (error) {
    if (error.diagnostic) throw error;
    invalid('mod.json', 'directory', '无法读取作者目录', '请检查路径、权限和文件类型');
  }
  return files;
}

export function readModFiles(input) {
  return Buffer.isBuffer(input) ? readZip(input) : readDirectory(input);
}

// Canonical STORE bytes are also the digest input. Preserve exact payload bytes.
export function modZip(manifest, files) {
  const payload = manifest.files.map(({ path }) => [path, files.get(path)]);
  const data = Buffer.from(JSON.stringify(manifest));
  if (data.length > maxManifest) invalid('mod.json', 'files', '生成清单超限', '请减少依赖或文件');
  const archive = zip([['mod.json', data], ...payload]);
  if (archive.length > maxArchive) invalid('mod.json', 'files', '归档超过 16 MiB', '请减少素材或拆分包');
  return archive;
}
