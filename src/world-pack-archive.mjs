// I11 supplies an authorized design or creation snapshot. No paths, live world
// state or permissions cross this boundary. The digest covers bytes, not authorship.
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { crc32, inflateRawSync, inflateSync } from 'node:zlib';
import { SEASIDE_PACK, WORLD_PRESETS, validateWorldPack } from './world-pack.mjs';

const schema = 'ema.world-pack-archive/v1';
const manifestName = 'manifest.json', packName = 'world-pack.json', textureName = 'assets/surface.png';
export const maxArchive = 16 * 1024 * 1024, maxJson = 4 * 1024 * 1024, maxTexture = 2 * 1024 * 1024;
const maxDepth = 14, maxNodes = 100000;
const limits = new Map([[manifestName, maxJson], [packName, maxJson], [textureName, maxTexture]]);
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const check = ok => { if (!ok) throw Error('INVALID_WORLD_PACK'); };
const validMode = mode => mode === 'rules' || mode === 'initial';
const jsonBytes = value => Buffer.from(JSON.stringify(value));

// Keep parser, decompressor and v1 validation errors out of the public result.
function checked(read) {
  try { return read(); } catch { throw Error('INVALID_WORLD_PACK'); }
}

function design(input) {
  const pack = checked(() => validateWorldPack(input));
  if (pack === SEASIDE_PACK) throw Error('UNSUPPORTED_TEMPLATE');
  const preset = WORLD_PRESETS.find(p => p.id === pack.id);
  if (!preset) return pack;
  // Only exact, standalone v1 presets can become new owner drafts. Compare
  // before projecting rules so a forged initial placement cannot be hidden.
  check(isDeepStrictEqual(pack, preset));
  return validateWorldPack({ ...pack, id: `owner.${randomUUID()}` });
}

function rulesOnly(pack) {
  const { entities, ...rules } = pack;
  const { cookbook, ...catalog } = rules.catalog;
  if (catalog.protectedEntityIds) {
    const retained = new Set(catalog.systemFixtures.map(f => f.id));
    catalog.protectedEntityIds = catalog.protectedEntityIds.filter(id => retained.has(id));
  }
  return validateWorldPack({ ...rules, catalog });
}

export function exportWorldPack(worldPack, mode, texture = undefined) {
  check(validMode(mode));
  const pack = design(worldPack);
  const payload = [[packName, jsonBytes(mode === 'rules' ? rulesOnly(pack) : pack)]];
  if (texture !== undefined) payload.push([textureName, surfacePng(pack, texture)]);
  const files = payload.map(([path, data]) => ({ path, size: data.length, sha256: sha256(data) }));
  const manifest = { schema, mode, files };
  if (texture !== undefined) manifest.texture = textureName;
  return zip([[manifestName, jsonBytes(manifest)], ...payload]);
}

export function importWorldPack(buffer) {
  const { input, mode, texture } = checked(() => readArchive(buffer));
  const worldPack = design(input);
  // Never silently repair a mislabeled share. With both instances absent,
  // v1 validation also confines protection references to system fixtures.
  if (mode === 'rules') check(!('entities' in worldPack) && !('cookbook' in worldPack.catalog));
  const result = { worldPack, mode };
  if (texture !== undefined) result.texture = surfacePng(worldPack, texture);
  return result;
}

function exact(obj, keys) {
  return obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
}

function readArchive(buffer) {
  const entries = zipDirectory(buffer, limits.size, name => limits.get(name));
  check(entries.has(manifestName) && entries.has(packName));
  const manifest = parseJson(contents(entries.get(manifestName)));
  const textured = entries.has(textureName);
  const keys = textured ? ['schema', 'mode', 'files', 'texture'] : ['schema', 'mode', 'files'];
  check(exact(manifest, keys) && manifest.schema === schema && validMode(manifest.mode));
  if (textured) check(manifest.texture === textureName);
  check(Array.isArray(manifest.files) && manifest.files.length === entries.size - 1);
  const payload = new Map();
  for (const file of manifest.files) {
    check(exact(file, ['path', 'size', 'sha256']) && file.path !== manifestName && !payload.has(file.path));
    const entry = entries.get(file.path);
    check(entry && file.size === entry.size);
    const data = contents(entry);
    check(file.sha256 === sha256(data));
    payload.set(file.path, data);
  }
  return { input: parseJson(payload.get(packName)), mode: manifest.mode, texture: payload.get(textureName) };
}

// Only the archive maps the v1 surface token to a file. Take a private copy
// so a returned STORE entry cannot expose or mutate the surrounding archive.
function surfacePng(pack, bytes) {
  check(pack.meta.theme?.surface && Buffer.isBuffer(bytes) && bytes.length <= maxTexture);
  const png = Buffer.alloc(bytes.length);
  bytes.copy(png);
  checked(() => validatePng(png));
  return png;
}

// Static, non-interlaced 8-bit RGB/RGBA. Collect consecutive IDAT chunks in
// one bounded buffer and allow only browser color intent and pixel density.
export function validatePng(png) {
  check(Buffer.isBuffer(png) && png.length <= maxTexture);
  check(png.toString('hex', 0, 8) === '89504e470d0a1a0a');
  const compressed = Buffer.alloc(png.length), seen = new Set();
  let stride, size, used = 0;
  for (let at = 8; at + 12 <= png.length;) {
    const length = png.readUInt32BE(at), start = at + 8, end = start + length;
    const type = png.toString('latin1', at + 4, start);
    check(end + 4 <= png.length && crc32(png.subarray(at + 4, end)) === png.readUInt32BE(end));
    if (at === 8) {
      check(type === 'IHDR' && length === 13);
      const width = png.readUInt32BE(start), height = png.readUInt32BE(start + 4);
      check(width > 0 && width <= 1024 && height > 0 && height <= 1024);
      check(png[24] === 8 && (png[25] === 2 || png[25] === 6) && !png[26] && !png[27] && !png[28]);
      stride = 1 + width * (png[25] === 2 ? 3 : 4);
      size = stride * height;
    } else if (type === 'IDAT') {
      used += png.copy(compressed, used, start, end);
    } else if (type === 'IEND') {
      check(!length && end + 4 === png.length && used > 0);
      const { buffer, engine } = inflateSync(compressed.subarray(0, used), { maxOutputLength: size, info: true });
      check(engine.bytesWritten === used && buffer.length === size);
      for (let row = 0; row < size; row += stride) check(buffer[row] <= 4);
      return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    } else {
      check(!seen.has('IDAT') && !seen.has(type));
      check((type === 'sRGB' && length === 1 && png[start] <= 3) ||
        (type === 'pHYs' && length === 9 && png[start + 8] <= 1));
    }
    seen.add(type);
    at = end + 4;
  }
  check(false); // Missing IEND.
}

// JSON.parse alone silently overwrites duplicate members. Bound nesting before
// parsing and compare decoded keys so escaped aliases are duplicates too.
export function parseJson(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maxJson);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const stack = [];
  let nodes = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{' || c === '[') {
      check(stack.length <= maxDepth);
      stack.push(c === '{' ? new Set() : null);
      // Count the first value of each non-empty container and each subsequent
      // value after a comma, before allocating a large array of small objects.
      while (/\s/.test(text[i + 1])) i++;
      if (text[i + 1] !== '}' && text[i + 1] !== ']') check(++nodes <= maxNodes);
    } else if (c === ',') {
      check(++nodes <= maxNodes);
    } else if (c === '}' || c === ']') {
      stack.pop();
    } else if (c === '"') {
      const start = i;
      while (++i < text.length && text[i] !== '"') if (text[i] === '\\') i++;
      const end = i + 1;
      while (/\s/.test(text[i + 1])) i++;
      if (text[i + 1] === ':') {
        const keys = stack.at(-1), key = JSON.parse(text.slice(start, end));
        check(keys && !keys.has(key));
        keys.add(key);
      }
    }
  }
  return JSON.parse(text);
}

// Single-disk ZIP32. STORE keeps the writer small and the output deterministic.
// Both headers carry the same CRC, sizes and ASCII name. No extra fields.
const localFile = 0x04034b50, centralFile = 0x02014b50, endRecord = 0x06054b50;
export function zip(files) {
  const locals = [], central = [];
  let offset = 0, length = 0;
  for (const [path, data] of files) {
    const name = Buffer.from(path), local = Buffer.alloc(30), header = Buffer.alloc(46);
    local.writeUInt32LE(localFile);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12); // DOS date 1980-01-01
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    header.writeUInt32LE(centralFile);
    header.writeUInt16LE(0x0314, 4); // Unix, ZIP 2.0
    local.copy(header, 6, 4);
    header.writeUInt32LE(0o100644 * 65536, 38);
    header.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    central.push(header, name);
    offset += local.length + name.length + data.length;
    length += header.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(endRecord);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

// Both formats require a manifest and payload. Only their callers decide
// which exact names, attributes and individual size limits are admissible.
export function zipDirectory(buffer, maxFiles, fileLimit) {
  check(Buffer.isBuffer(buffer) && buffer.length >= 22 && buffer.length <= maxArchive);
  const end = buffer.subarray(-22);
  check(end.readUInt32LE() === endRecord && end.readUInt32LE(4) === 0 && end.readUInt16LE(20) === 0);
  const count = end.readUInt16LE(10);
  check(count >= 2 && count <= maxFiles && end.readUInt16LE(8) === count);
  const start = end.readUInt32LE(16), limit = buffer.length - end.length;
  check(start + end.readUInt32LE(12) === limit);
  const entries = new Map();
  let at = start, total = 0;
  for (let i = 0; i < count; i++) {
    const header = buffer.subarray(at, at + 46);
    check(header.readUInt32LE() === centralFile);
    const flags = header.readUInt16LE(8), method = header.readUInt16LE(10);
    // Only UTF-8 names and DEFLATE level hints. No encryption, descriptors,
    // alternate paths, ZIP64, comments, links, devices or directory entries.
    check([10, 20].includes(header.readUInt16LE(6)) && (method === 0 || method === 8));
    check((flags & ~(method === 8 ? 0x806 : 0x800)) === 0);
    check(header.readUInt32LE(30) === 0 && header.readUInt16LE(34) === 0);
    const attrs = header.readUInt32LE(38), type = (attrs >>> 16) & 0o170000;
    check((type === 0 || type === 0o100000) && (attrs & 0xffff & ~0x27) === 0);
    const nameSize = header.readUInt16LE(28);
    at += 46 + nameSize;
    check(at <= limit);
    const name = buffer.toString('latin1', at - nameSize, at);
    const maxSize = fileLimit(name, attrs >>> 16);
    check(maxSize && !entries.has(name));
    const offset = header.readUInt32LE(42), local = buffer.subarray(offset, offset + 30);
    check(local.readUInt32LE() === localFile && local.subarray(4).equals(header.subarray(6, 32)));
    const dataAt = offset + 30 + nameSize;
    check(buffer.toString('latin1', offset + 30, dataAt) === name);
    const compressed = header.readUInt32LE(20), size = header.readUInt32LE(24);
    total += size;
    check(size > 0 && size <= maxSize && total <= maxArchive && dataAt + compressed <= start);
    entries.set(name, { offset, end: dataAt + compressed, method, size, crc: header.readUInt32LE(16),
      bytes: buffer.subarray(dataAt, dataAt + compressed) });
  }
  // Account for every byte, independent of central directory order.
  check(at === limit);
  let next = 0;
  for (const entry of [...entries.values()].sort((a, b) => a.offset - b.offset)) {
    check(entry.offset === next);
    next = entry.end;
  }
  check(next === start);
  return entries;
}

export function contents({ method, bytes, size, crc }) {
  let data = bytes;
  if (method === 8) {
    const result = inflateRawSync(bytes, { maxOutputLength: size, info: true });
    check(result.engine.bytesWritten === bytes.length);
    data = result.buffer;
  }
  check(data.length === size && crc32(data) === crc);
  return data;
}
