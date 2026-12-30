// R18-04: resolve references by source before validating a new effective v1
// catalog. Neither the runtime nor the author gets to change the creation pack.
import { invalid } from './mod-archive.mjs';
import { validateDesign } from './world-design.mjs';
import { SEASIDE_PACK, WORLD_PRESETS } from './world-pack.mjs';
import { createCraftEvaluator } from './craft-recipes.mjs';
import { packDefinition, createCatalogRegistry } from './item-catalog.mjs';
import { nativeTemplate, nativeAction, supportedFacilityAction } from './object-rules.mjs';

const fail = (id, path, message, hint) => invalid('content.json', path, message, hint, id);
const qualify = (id, local) => `${id}.${local}`;
const fallback = createCatalogRegistry();
const reservedDefs = ['item', 'ingredient', 'book', 'food', 'water'].map(kind => fallback.resolveDefId({kind}));

// The pinned seaside snapshot is not a v1 author catalog. Check its extension
// separately and compose the two registries; never copy its seed or predicates.
function validationBase(base) {
  if (base !== SEASIDE_PACK) return { ...base, id: 'overlay.validation' };
  return {
    schema: base.schema, id: 'overlay.validation', version: base.version, meta: base.meta,
    regions: [{ id: 'r', name: 'r', allowedNeighbors: [], availableSights: [] }], sights: [],
    places: [{ id: 'p', name: 'p', regionId: 'r', sheltered: true, connectIds: [] }],
    environment: { enabled: false, cycleMode: 'perpetual_day', weatherKinds: [] },
    ecology: { spawnPool: [], weatherWeights: {} }, recipes: [],
    catalog: { templates: [], defs: [], tagGroups: {}, systemFixtures: [] },
  };
}

// Installed but disabled sources still own their names. In particular a.b + c
// cannot take over persisted a + b.c instances or references after a restart.
export function mergeContent(base, selected, disabled = []) {
  const defs = new Map(base.catalog.defs.map(d => [d.defId, null]));
  for (const id of reservedDefs) defs.set(id, null);
  const recipes = new Set(base.recipes.map(r => r.id));
  const templates = new Map(base.catalog.templates.map(t => [t, null]));
  const inactive = new Map();
  const enabled = new Set(selected);
  for (const mod of [...selected, ...disabled]) {
    const { manifest: { id }, content } = mod;
    if (!content || mod.visual || mod.worldPack) invalid('mod.json', 'files', '此入口仅支持增量内容', '请单独提交 content.json 包', id);
    if (id === base.id || WORLD_PRESETS.some(p => p.id === id) || ['core', 'ema', 'preset'].includes(id)) {
      invalid('mod.json', 'id', '保留标识', '请使用独立的发行标识', id);
    }
    for (const [i, d] of content.defs.entries()) {
      const key = qualify(id, d.defId), path = `defs[${i}]`;
      if (defs.has(key)) fail(id, path + '.defId', '定义标识与已有来源冲突', '请更改包名或本地标识');
      defs.set(key, mod);
      if (!enabled.has(mod)) inactive.set(key, packDefinition({ ...d, defId: key }, base.catalog.tagGroups));
      if (d.kind !== 'fixture') continue;
      if (d.template === 'bulletin' || d.template.startsWith('cookware') && nativeTemplate(d.template)) {
        fail(id, path + '.template', '系统专用模板', '请使用普通设施或声明自定义制作工位');
      }
      // Workshop builds identify stations by template, not display name or
      // pack order. Even disabled sources must keep their old identity.
      if (nativeTemplate(d.template)) {
        if (templates.has(d.template)) fail(id, path + '.template', '同一设施模板已有来源', '请勿替换原世界或其他包的模板');
        templates.set(d.template, mod);
      } else {
        const t = qualify(id, d.template);
        if (t.length > 64 || templates.has(t)) fail(id, path + '.template', '工位标识过长或重复', '每个自定义工位使用独立的短标识');
        templates.set(t, mod);
      }
    }
    for (const [i, r] of (content.recipes ?? []).entries()) {
      const key = qualify(id, r.id);
      if (recipes.has(key)) fail(id, `recipes[${i}].id`, '配方标识与已有来源冲突', '请更改包名或本地标识');
      recipes.add(key);
    }
  }
  if (!selected.length) return { pack: null, inactive, warnings: [], actions: [] };
  const source = validationBase(base);
  let nDefs = source.catalog.defs.length, nRecipes = source.recipes.length;
  for (const {manifest, content} of selected) {
    nDefs += content.defs.length;
    nRecipes += content.recipes?.length ?? 0;
    if (nDefs > 1024 || nRecipes > 1024) fail(manifest.id, nDefs > 1024 ? 'defs' : 'recipes', '合并目录超限', '合并后定义和配方各至多 1024 项');
  }
  const catalog = { ...source.catalog, defs: [...source.catalog.defs], templates: [...source.catalog.templates] };
  const all = [...source.recipes];
  const origins = new Map();
  for (const mod of selected) {
    const { manifest: { id, requires }, content } = mod;
    // Local IDs are relative. External IDs must be exact qualified tokens, not
    // suffixes, display names or the first entry with a matching prefix.
    function reference(index, ref, path) {
      const local = qualify(id, ref);
      const key = index.get(local) === mod ? local : ref;
      if (key === local && index.has(ref) && enabled.has(index.get(ref))) {
        fail(id, path, '本地标识与其他来源的完整标识相同', '请改用明确的完整标识');
      }
      const owner = index.get(key);
      if (owner === undefined || (owner && (!enabled.has(owner) || owner !== mod && !requires.some(r => r.id === owner.manifest.id)))) {
        fail(id, path, '引用未解析或未直接声明依赖', '请检查本地标识、完整来源和 requires');
      }
      return key;
    }
    for (const [i, d] of content.defs.entries()) {
      const row = { ...d, defId: qualify(id, d.defId) };
      if (d.kind === 'fixture') {
        row.template = nativeTemplate(d.template) ? d.template : qualify(id, d.template);
        if (!catalog.templates.includes(row.template)) catalog.templates.push(row.template);
      }
      origins.set(`catalog.defs[${catalog.defs.length}]`, { id, path: `defs[${i}]` });
      catalog.defs.push(row);
    }
    for (const [i, r] of (content.recipes ?? []).entries()) {
      const path = `recipes[${i}]`;
      const applianceTemplates = r.applianceTemplates.map((t, j) => {
        const key = reference(templates, t, `${path}.applianceTemplates[${j}]`);
        if (nativeAction(key, r.affordance) || r.affordance === 'collect') fail(id, path + '.affordance', '用途与原生处理器冲突', '请选择自定义工位和非取件操作');
        return key;
      });
      const outputDefId = reference(defs, r.outputDefId, path + '.outputDefId');
      if (all.some(other => other.affordance === r.affordance && other.applianceTemplates.some(t => applianceTemplates.includes(t)) &&
          other.maxInputs >= r.minInputs && other.minInputs <= r.maxInputs && other.requiredTags.every(t => r.requiredTags.includes(t)))) {
        fail(id, path, '配方被已有条件遮蔽', '请使用不同工位、用途或材料条件');
      }
      origins.set(`recipes[${all.length}]`, { id, path });
      all.push({ ...r, id: qualify(id, r.id), applianceTemplates, outputDefId });
    }
  }
  let design;
  try { design = validateDesign({ worldPack: { ...source, catalog, recipes: all } }); }
  catch (error) {
    const d = error.diagnostic, path = d?.path ?? '$';
    const prefix = path.match(/^(?:catalog\.defs|recipes)\[\d+\]/)?.[0], origin = origins.get(prefix);
    fail(origin?.id ?? selected.at(-1).manifest.id, origin ? origin.path + path.slice(prefix.length) : path,
      d?.message ?? '合并目录无效或超限', d?.hint ?? '请核对 v1 字段、内容和总量');
  }
  const pack = base === SEASIDE_PACK ? Object.freeze({ ...design.pack, seasideBase: true }) : design.pack;
  const evaluator = createCraftEvaluator(pack), actions = [];
  for (const [i, row] of pack.catalog.defs.entries()) {
    const origin = origins.get(`catalog.defs[${i}]`);
    if (!origin || row.kind !== 'fixture') continue;
    actions.push({ modId: origin.id, defId: row.defId, template: row.template, affordances: row.affordances });
    for (const [j, action] of row.affordances.entries()) {
      if (!supportedFacilityAction(row, action, evaluator)) {
        fail(origin.id, `${origin.path}.affordances[${j}]`, '此模板没有对应的动作处理器', '请使用已支持的用途，或为自定义工位提供匹配的配方');
      }
    }
  }
  const warnings = design.warnings.flatMap(w => {
    const origin = origins.get(w.path);
    return origin ? [{ ...w, path: origin.path, file: 'content.json', modId: origin.id }] : [];
  });
  return { pack, inactive, warnings, actions };
}
