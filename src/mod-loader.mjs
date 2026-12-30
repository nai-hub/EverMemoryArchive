// Offline L1 only. Selection, catalog merging and activation belong to the host.
import { validateDesign } from './world-design.mjs';
import { createCraftEvaluator } from './craft-recipes.mjs';
import { supportedFacilityAction } from './object-rules.mjs';
import { validateVisualPack } from './visual-pack.mjs';
import { sha256 } from './world-pack-archive.mjs';
import { invalid, readModFiles, readJson, modZip } from './mod-archive.mjs';

const api = '1.0.0';
const versionPattern = /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/;
const versionOk = v => typeof v === 'string' && versionPattern.test(v);
const rangeOk = r => typeof r === 'string' && versionOk(r.startsWith('^') ? r.slice(1) : r);

// v1 accepts only three-part releases. Caret freezes through the first
// nonzero component, including ^0.y.z and ^0.0.z.
export function satisfies(version, range) {
  if (!versionOk(version) || !rangeOk(range)) return false;
  if (!range.startsWith('^')) return version === range;
  const actual = version.split('.').map(Number), floor = range.slice(1).split('.').map(Number);
  const fixed = floor[0] ? 0 : floor[1] ? 1 : 2;
  for (let i = 0; i < 3; i++) {
    if (actual[i] !== floor[i]) return i > fixed && actual[i] > floor[i];
  }
  return true;
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function inspect(input) {
  const files = readModFiles(input);
  const source = readJson(files, 'mod.json');
  files.delete('mod.json');
  try {
    const manifest = validateManifest(source, files, Buffer.isBuffer(input));
    const content = files.has('content.json') ? readContent(files, manifest.id) : null;
    const worldPack = files.has('world-pack.json') ? readWorldPack(files) : null;
    const visual = files.has('visuals.json') ? validateVisualPack(files, manifest) : null;
    const archive = modZip(manifest, files);
    return { archive, candidate: freeze({ manifest, digest: sha256(archive), content, visual, worldPack }) };
  } catch (error) {
    if (error.diagnostic && !error.diagnostic.modId && validId(source?.id)) {
      error.diagnostic.modId = source.id;
      error.message = `${source.id}: ${error.message}`;
    }
    throw error;
  }
}

export function loadMod(input) {
  return inspect(input).candidate;
}

export function packMod(directory) {
  if (typeof directory !== 'string') invalid('mod.json', 'directory', '需要作者目录', '请提供本地绝对目录路径');
  return inspect(directory).archive;
}

// The caller selects the entire closure; never search disk or choose a newer version.
export function resolveMods(candidates) {
  const selected = new Map(), remaining = new Map(), consumers = new Map();
  const fail = (id, field, message, hint) => invalid('mod.json', field, `${id}: ${message}`, hint, id);
  for (const mod of candidates) {
    const { id, version, requires } = mod.manifest;
    const old = selected.get(id);
    if (old) {
      const conflict = old.manifest.version === version && old.digest !== mod.digest;
      fail(id, conflict ? 'files' : 'version', conflict ? '同版本摘要冲突' : '重复选择同一标识', '请仅选择一个确切版本和摘要');
    }
    selected.set(id, mod);
    remaining.set(id, requires.length);
    consumers.set(id, []);
  }
  for (const { manifest, content, worldPack } of selected.values()) {
    const { id, requires } = manifest;
    for (const [i, dependency] of requires.entries()) {
      const target = selected.get(dependency.id), path = `requires[${i}]`;
      if (!target) fail(id, `${path}.id`, `缺少依赖 ${dependency.id}`, `请选入兼容 ${dependency.versionRange} 的本地包`);
      if (!satisfies(target.manifest.version, dependency.versionRange)) {
        fail(id, `${path}.versionRange`, `${dependency.id}@${target.manifest.version} 版本冲突`, `请选取同时满足 ${dependency.versionRange} 和其他依赖的版本`);
      }
      if ((content || worldPack) && !target.content && !target.worldPack) {
        fail(id, `${path}.id`, `逻辑包不能依赖纯美术包 ${dependency.id}`, '请移除此依赖，改由美术包引用内容');
      }
      consumers.get(dependency.id).push(id);
    }
  }
  let ready = [...selected.keys()].filter(id => !remaining.get(id));
  const ordered = [];
  while (ready.length) {
    const next = [];
    for (const id of ready.sort()) {
      ordered.push(selected.get(id));
      remaining.delete(id);
      for (const child of consumers.get(id)) {
        const count = remaining.get(child) - 1;
        remaining.set(child, count);
        if (!count) next.push(child);
      }
    }
    ready = next;
  }
  if (remaining.size) {
    let id = remaining.keys().next().value;
    const seen = new Set();
    while (!seen.has(id)) {
      seen.add(id);
      id = selected.get(id).manifest.requires.find(r => remaining.has(r.id)).id;
    }
    fail(id, 'requires', '存在循环依赖', '请移除环中的依赖后重新选择');
  }
  return ordered;
}

const validId = s => typeof s === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(s) &&
  !Object.hasOwn(Object.prototype, s) && s !== 'prototype';
const bounded = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const list = (v, max, min = 0) => Array.isArray(v) && bounded(v.length, min, max);
function fields(file, path, obj, required, optional = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) invalid(file, path, '不是对象', '请使用 JSON 对象');
  for (const key of required) if (!Object.hasOwn(obj, key)) invalid(file, `${path}.${key}`, '缺少字段', '请补齐必填字段');
  for (const key of Object.keys(obj)) if (!required.includes(key) && !optional.includes(key)) {
    invalid(file, validId(key) ? `${path}.${key}` : path, '未知字段', '请移除不支持的字段');
  }
}

function validateManifest(source, files, packed) {
  const file = 'mod.json';
  const fail = (path, message, hint) => invalid(file, path, message, hint);
  fields(file, '$', source, ['schema', 'id', 'version', 'emaApi', 'layers', 'requires'], ['files']);
  const { schema, id, version, emaApi, layers } = source;
  if (schema !== 'ema.mod/v1') fail('schema', '未知清单版本', '请使用 ema.mod/v1');
  if (!validId(id)) fail('id', '标识无效或保留', '请用 1 至 64 位字母数字或下划线，后续可含点和连字符');
  if (!versionOk(version)) fail('version', '版本格式无效', '请填写三段数字版本，如 1.0.0');
  if (!satisfies(api, emaApi)) fail('emaApi', 'API 版本不兼容', `请检查与 ${api} 的兼容性并使用精确或 ^ 版本`);
  if (!list(layers, 1, 1) || layers[0] !== 'L1') fail('layers', '不支持此层级', '本版本仅接受 ["L1"] 静态数据');
  if (!list(source.requires, 128)) fail('requires', '依赖列表无效', '请列出至多 128 个依赖，无依赖时填 []');
  const seen = new Set();
  const requires = source.requires.map((row, i) => {
    const path = `requires[${i}]`;
    fields(file, path, row, ['id', 'versionRange']);
    if (!validId(row.id) || seen.has(row.id)) fail(`${path}.id`, '依赖标识无效或重复', '请用唯一的包标识');
    if (!rangeOk(row.versionRange)) fail(`${path}.versionRange`, '版本范围无效', '请用精确或 ^ 三段版本');
    seen.add(row.id);
    return { id: row.id, versionRange: row.versionRange };
  });
  if (!files.has('visuals.json') && [...files.keys()].some(k => k.startsWith('assets/'))) {
    fail('files', '散图或布局没有视觉声明', '请在 visuals.json 绑定素材或移除');
  }
  if (!files.size) fail('files', '空包', '请至少提供一个 L1 声明');
  if (files.has('world-pack.json') && files.has('content.json')) fail('files', '模板与增量混装', '请拆分 world-pack.json 和 content.json');

  // Source directories may omit the generated table. Never infer declarations
  // from an archive, nor silently replace a table provided by the author.
  const payload = [...files.keys()].sort().map(path => ({ path, size: files.get(path).length, sha256: sha256(files.get(path)) }));
  if (packed || Object.hasOwn(source, 'files')) {
    if (!list(source.files, payload.length, payload.length)) fail('files', '清单与载荷不符', '请列全载荷，不含 mod.json 自身');
    const expected = new Map(payload.map(row => [row.path, row]));
    for (const [i, row] of source.files.entries()) {
      const path = `files[${i}]`;
      fields(file, path, row, ['path', 'size', 'sha256']);
      const actual = expected.get(row.path);
      if (!actual) fail(`${path}.path`, '文件缺失、重复或路径非法', '请核对载荷相对路径');
      if (actual.size !== row.size) fail(`${path}.size`, `${row.path} 长度不符`, '请核对文件并重新打包');
      if (actual.sha256 !== row.sha256) fail(`${path}.sha256`, `${row.path} 摘要不符`, '请核对文件并重新打包');
      expected.delete(row.path);
    }
  }
  return { schema, id, version, emaApi, layers, requires, files: payload };
}

function readWorldPack(files) {
  const file = 'world-pack.json', worldPack = readJson(files, file);
  if (worldPack && Object.hasOwn(worldPack, 'seed')) invalid(file, 'seed', '海边专用字段', '请改用 v1 entities');
  let pack;
  try { pack = validateDesign({ worldPack }).pack; }
  catch (error) {
    const d = error.diagnostic;
    invalid(file, d?.path ?? '$', d?.message ?? '世界设计无效', d?.hint ?? '请检查独立 WorldPack v1 设计');
  }
  // Extra checks apply only to a newly authored Mod, not legacy v1 saves.
  const evaluator = createCraftEvaluator(pack);
  for (const [i, def] of pack.catalog.defs.entries()) {
    for (const [j, action] of def.affordances.entries()) {
      if (!supportedFacilityAction(def, action, evaluator)) {
        invalid(file, `catalog.defs[${i}].affordances[${j}]`, '此模板没有对应的动作处理器', '请使用已支持的用途，或提供匹配的配方');
      }
    }
  }
  return pack;
}

// Only structural checks here: the target catalog owns name mapping, supported
// uses, recipe stations and all references, including cross-package references.
function readContent(files, modId) {
  const file = 'content.json', data = readJson(files, file);
  const fail = (path, hint) => invalid(file, path, '增量定义无效', hint);
  fields(file, '$', data, ['schema', 'defs'], ['recipes']);
  if (data.schema !== 'ema.content/v1') fail('schema', '请使用 ema.content/v1');
  if (!list(data.defs, 1024)) fail('defs', '请提供至多 1024 个定义');
  const { defs, recipes = [] } = data;
  if (!list(recipes, 1024)) fail('recipes', '请提供至多 1024 个配方');
  if (!defs.length && !recipes.length) fail('defs', '请提供至少一项定义或配方');
  const text = (s, max = 64) => typeof s === 'string' && s.trim() && s.length <= max && s.isWellFormed() && !s.includes('\0');
  function tokens(v, path, max, min = 0) {
    if (!list(v, max, min) || !v.every(validId) || new Set(v).size !== v.length) fail(path, `请提供 ${min} 至 ${max} 个不重复的标识`);
  }
  function rows(items, key, idField, required, optional, validate) {
    const seen = new Set();
    for (const [i, row] of items.entries()) {
      const path = `${key}[${i}]`;
      fields(file, path, row, [idField, 'name', ...required], optional);
      const id = row[idField];
      if (!validId(id) || seen.has(id) || modId.length + 1 + id.length > 64) fail(`${path}.${idField}`, '请使用唯一的本地标识，连同包名前缀最多 64 字符');
      seen.add(id);
      if (!text(row.name)) fail(`${path}.name`, '请填写 1 至 64 字的名称');
      validate(row, path);
    }
  }
  rows(defs, 'defs', 'defId', ['kind', 'tags', 'salienceTier', 'affordances'], ['template', 'category', 'pages', 'consumable'], (d, p) => {
    if (!['fixture', 'item', 'material', 'book', 'consumable'].includes(d.kind)) fail(p + '.kind', '请使用 v1 物品类型');
    if (!bounded(d.salienceTier, 1, 4)) fail(p + '.salienceTier', '请填 1 至 4 的整数');
    tokens(d.tags, p + '.tags', 32);
    tokens(d.affordances, p + '.affordances', 8);
    if (d.kind === 'fixture' ? !validId(d.template) : 'template' in d) fail(p + '.template', '仅设施需要有效模板标识');
    if ('category' in d && !validId(d.category)) fail(p + '.category', '请填写 v1 类别标识');
    if (d.kind === 'book' ? !list(d.pages, 256, 1) || !d.pages.every(v => text(v, 1024)) : 'pages' in d) {
      fail(p + '.pages', '仅书籍需要 1 至 256 页，每页 1 至 1024 字');
    }
    if ('consumable' in d) {
      const v = d.consumable;
      fields(file, p + '.consumable', v, ['kind', 'total', 'portions']);
      if (!(d.kind === 'material' && v.kind === 'ingredient' || d.kind === 'consumable' && ['ingredient', 'food', 'water'].includes(v.kind)) ||
          !bounded(v.total, 1, 1000) || v.total !== v.portions) fail(p + '.consumable', '请核对消耗类型和初始份数（1 至 1000）');
    } else if (d.kind === 'consumable') fail(p + '.consumable', '请补齐消耗品描述');
  });
  rows(recipes, 'recipes', 'id', ['applianceTemplates', 'affordance', 'durationSec', 'minInputs', 'maxInputs',
    'requiredTags', 'outputDefId', 'outputPortions'], ['flavorTags'], (r, p) => {
    tokens(r.applianceTemplates, p + '.applianceTemplates', 16, 1);
    tokens(r.requiredTags, p + '.requiredTags', 32, 1);
    if ('flavorTags' in r) tokens(r.flavorTags, p + '.flavorTags', 32);
    if (!validId(r.affordance)) fail(p + '.affordance', '请填写用途标识');
    if (!validId(r.outputDefId)) fail(p + '.outputDefId', '请填写产物标识');
    if (!bounded(r.durationSec, 0, 604800)) fail(p + '.durationSec', '请使用 0 至 604800 秒的整数');
    if (!bounded(r.maxInputs, 1, 5) || !bounded(r.minInputs, 1, r.maxInputs)) fail(p + '.minInputs', '请核对输入范围 1 至 5');
    if (!bounded(r.outputPortions, 1, 1000)) fail(p + '.outputPortions', '请填写 1 至 1000 的份数');
  });
  return data;
}
