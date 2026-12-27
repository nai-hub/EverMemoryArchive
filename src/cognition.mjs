import {activityFactMatch} from './material.mjs';
import {planSources,portableTurn,turnSources} from './soul-provenance.mjs';
import { createHmac, randomUUID } from 'node:crypto';
import { digest, id, previewPolicy, sessionKey, containsToolProtocol } from './runtime.mjs';
import { currentPolicy, lifeCatalogVersion, sceneCatalogVersion, sceneTownTools } from './tool-catalog.mjs';
import { visibleDimensions } from './body-dimensions.mjs';
import { isResident } from './residents.mjs';

// P03/P08, I08 -> I03/I06. Only the trusted memory consumer may ingest.
// eventId links to the producer's receipt/effect; commitRef to the frozen
// recipient. Neither a tool argument nor prose supplies an evidence record.
const policy = Object.freeze({ version: 1, window: 64, recallWindow: 512, context: 3, recall: 5, emerge: 8, examples: 2 });
const habitPolicy = Object.freeze({ version: 1, topics: 8, contexts: 8, examples: 2,
  decayAfterSec: 7 * 86400, stopAfterSec: 30 * 86400 });
const time = n => Number.isSafeInteger(n) && n >= 0;
const text = (s, max = 256) => typeof s === 'string' && s.length <= max && s.trim() &&
  s.isWellFormed() && !s.includes('\0');
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const normalize = s => s.normalize('NFKC').toLowerCase();
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const WORD_RUN = /[\p{L}\p{N}_-]+/gu;
export const COGNITION_KINDS = Object.freeze(['self_alias','owner_alias','relation_fact','preference','habit','growth_trait','trait','fact','boundary','relationship_note','wish']);
export const COGNITION_STATUSES = Object.freeze(['active','superseded','retracted','forgotten']);
const REMEMBER_KINDS = Object.freeze(['self_alias','owner_alias','preference','trait','fact','boundary','relationship_note','wish']);
const SLEEP_COGNITION_KINDS = Object.freeze(['preference','trait','fact','boundary','relationship_note','wish']);
const COGNITION_VISIBILITIES = Object.freeze(['personal','public']);

export const CONCEPT_SYNSETS = Object.freeze([
  Object.freeze(['归位', '放回', '搁回', '书架', '食谱', '手记', '书房', '书桌', '公共书架', '放好', '摆回', '笔记']),
  Object.freeze(['烹饪', '做菜', '做饭', '下厨', '灶台', '海盐小灶台', '小厨房', '食材', '食谱', '菜谱', '木柜', '料理']),
  Object.freeze(['喝水', '饮水', '口渴', '解渴', '茶壶', '陶土茶壶', '水壶', '玻璃水壶', '水杯', '蓝杯', '白杯', '喝茶', '泡茶', '薄荷茶', '茉莉花茶', '凉水', '饮水桶']),
  Object.freeze(['睡觉', '入睡', '睡眠', '休息', '小憩', '歇息', '困倦', '疲惫', '犯困', '单人床', '松木单人床', '卧室', '阁楼卧室']),
  Object.freeze(['看海', '观海', '海边', '海面', '海岸', '潮池', '潮池海岸', '露台', '海景露台', '长椅', '露台长椅', '观景', '海风']),
  Object.freeze(['吃饭', '吃东西', '进食', '饿了', '饥饿', '肚子饿', '饭团', '蟹肉饭团', '面包', '奶油面包', '苹果', '食物']),
]);

const STALE_FACT_FAULT_WORDS = Object.freeze(['不可用', '暂不可用', '被拒', '坏了', '不能放', '打不开']);

function expandSynsetTerms(raw, { maxAdded = 16 } = {}) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const norm = normalize(raw.trim());
  const added = [];
  const seen = new Set();
  for (const synset of CONCEPT_SYNSETS) {
    const extraHit = synset === CONCEPT_SYNSETS[0] && norm.includes('收好');
    if (!extraHit && !synset.some(term => norm.includes(term))) continue;
    for (const term of synset) {
      if (norm.includes(term) || seen.has(term)) continue;
      seen.add(term);
      added.push(term);
      if (added.length >= maxAdded) return added;
    }
  }
  return added;
}

function expandTextWithSynsets(raw, { maxAdded = 16 } = {}) {
  if (typeof raw !== 'string' || !raw.trim()) return raw ?? '';
  const extra = expandSynsetTerms(raw, { maxAdded });
  return extra.length ? raw + ' ' + extra.join(' ') : raw;
}

function expandTokensWithSynsets(raw, baseTokens, { maxAdded = 16, maxTotal = 96 } = {}) {
  if (!Array.isArray(baseTokens) || !baseTokens.length) return baseTokens ?? [];
  const extra = expandSynsetTerms(raw, { maxAdded });
  if (!extra.length) return baseTokens;
  const out = [...baseTokens];
  const seen = new Set(baseTokens);
  for (const t of tokenizeStimuli(extra.join(' '))) {
    if (out.length >= maxTotal) break;
    if (!seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function publicRoute(bindingVersion) {
  return {
    channelPluginId: 'ema-town',
    accountRef: 'local',
    ownerId: 'owner',
    scope: 'public',
    senderRef: 'owner',
    externalConversationRef: 'public',
    audienceRef: 'members',
    bindingVersion,
  };
}

function publicSessionKey(bindingVersion) {
  return sessionKey(publicRoute(bindingVersion));
}

function publicMemoryKey(bindingVersion) {
  return digest([publicSessionKey(bindingVersion), bindingVersion]);
}

function orderedBigrams(run) {
  if (run.length === 1) return [run];
  if (run.length === 2) return [run];
  const bg = [];
  for (let i = 0; i <= run.length - 2; i++) bg.push(run.slice(i, i + 2));
  if (bg.length <= 48) return bg;
  const balanced = [];
  for (let l = 0, r = bg.length - 1; l <= r; l++, r--) {
    balanced.push(bg[l]);
    if (r > l) balanced.push(bg[r]);
  }
  return balanced;
}

function tokenizeStimuli(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const norm = normalize(raw.trim());
  const tokens = new Set();
  const maxTokens = 96;
  const add = t => {
    if (!t || tokens.size >= maxTokens) return false;
    tokens.add(t);
    return true;
  };
  const words = [];
  for (const m of norm.matchAll(WORD_RUN)) {
    const w = m[0];
    if (w.length >= 2) words.push(w);
  }
  for (const w of words.slice(0, 24)) add(w);
  const runs = [...norm.matchAll(CJK_RUN)].map(m => m[0]);
  const runBigrams = runs.map(orderedBigrams);
  for (let idx = 0; tokens.size < maxTokens; idx++) {
    let any = false;
    for (const bg of runBigrams) {
      if (idx < bg.length) {
        any = true;
        add(bg[idx]);
      }
    }
    if (!any) break;
  }
  for (const run of runs) {
    if (run.length >= 3 && run.length <= 12) add(run);
  }
  for (const w of words.slice(24)) add(w);
  if (!tokens.size && norm.length === 1) tokens.add(norm);
  return [...tokens];
}

function descriptionHaystack(d) {
  const parts = [];
  for (const v of Object.values(d)) {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === 'string') parts.push(item);
      }
    }
  }
  if (Array.isArray(d.actors)) {
    for (const a of d.actors) {
      if (a?.name) parts.push(a.name);
      if (a?.posture) parts.push(a.posture);
      if (a?.wakefulness) parts.push(a.wakefulness);
    }
  }
  return normalize(parts.join(' '));
}

// Only the personal read projection can add a world and a verified visit.
// The frozen I08 view (including a witness's view) has neither.
function memoryDescription(source,d) {
  if (source!=='resident.arrived' && source!=='resident.departed') return d;
  const {name,place,self}=d;
  const view={name,place,self};
  if (self===true && text(d.worldName)) {
    view.worldName=d.worldName;
    if (['administrative','voluntary'].includes(d.cause)) view.cause=d.cause;
    if (source==='resident.arrived' && ['首次来到','再次回到'].includes(d.visit)) view.visit=d.visit;
  }
  return view;
}

// Match direction and visit aliases as ordinary lexical cues, never as
// evidence, extra importance or words to insert into the prompt.
function historyHaystack({source,description}) {
  const d=memoryDescription(source,description);
  const hay=descriptionHaystack(d);
  if (source==='resident.departed') return hay+' 离开 出发';
  if (source!=='resident.arrived') return hay;
  const visit=d.visit==='再次回到' ? ' 返回 归来 重返' : d.visit==='首次来到' ? ' 初访' : '';
  return hay+' 抵达 到达'+visit;
}

function anchorSnippet(d) {
  if (!d || typeof d !== 'object') return '';
  if (typeof d.text === 'string' && d.text.trim()) {
    const spk = typeof d.speaker === 'string' && d.speaker.trim() ? `${d.speaker.trim()}: ` : '';
    return `${spk}${d.text.trim()}`.slice(0, 160);
  }
  const parts = [];
  for (const k of ['kind', 'action', 'place', 'target', 'what', 'summary', 'title', 'topic']) {
    if (typeof d[k] === 'string' && d[k].trim()) parts.push(d[k].trim());
  }
  if (!parts.length) {
    for (const v of Object.values(d)) {
      if (typeof v === 'string' && v.trim()) parts.push(v.trim());
    }
  }
  return parts.join(' ').slice(0, 160);
}

function matchesRecallQuery(d, query) {
  if (!query) return true;
  const hay = descriptionHaystack(d);
  if (hay.includes(query)) return true;
  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length > 1 && terms.every(t => hay.includes(t))) return true;
  return false;
}

function scoreStimuliMatch(d, tokens) {
  if (!tokens.length) return 0;
  const hay = descriptionHaystack(d);
  let score = 0;
  for (const t of tokens) {
    if (hay.includes(t)) score += t.length >= 3 ? 2 : 1;
  }
  return score;
}

const GENERIC_COGNITION_SUBJECTS = new Set(['self', 'owner', '自己', '主人']);

const COGNITION_COMPAT_GROUP = Object.freeze({
  preference: 'desire',
  wish: 'desire',
  habit: 'desire',
  fact: 'knowledge',
  relationship_note: 'knowledge',
  trait: 'character',
  growth_trait: 'character',
  boundary: 'boundary',
});

function normalizeSubjectKey(s) {
  return normalize(String(s ?? '')).replace(/\s+/g, ' ').trim();
}

function extractBracketedEntities(s) {
  const out = [];
  for (const m of String(s ?? '').matchAll(/《([^》]+)》|「([^」]+)」/gu)) {
    const inner = normalize((m[1] ?? m[2] ?? '').trim());
    if (inner) out.push(inner);
  }
  return [...new Set(out)].sort();
}

function extractNumberSequences(s) {
  return [...new Set([...normalize(String(s ?? '')).matchAll(/\d+/g)].map(m => m[0]))].sort();
}

function hasConflictingEntities(aStr, bStr) {
  const numsA = extractNumberSequences(aStr);
  const numsB = extractNumberSequences(bStr);
  if (numsA.length > 0 || numsB.length > 0) {
    if (numsA.length !== numsB.length || numsA.some((v, i) => v !== numsB[i])) return true;
  }
  const entsA = extractBracketedEntities(aStr);
  const entsB = extractBracketedEntities(bStr);
  if (entsA.length > 0 && entsB.length > 0) {
    if (entsA.length !== entsB.length || entsA.some((v, i) => v !== entsB[i])) return true;
  }
  return false;
}

function stripPunct(s) {
  return normalize(String(s ?? '')).replace(/[\p{P}\p{S}\s]+/gu, '');
}

function charBigrams(s) {
  const clean = stripPunct(s);
  if (!clean) return [];
  if (clean.length === 1) return [clean];
  const bg = [];
  for (let i = 0; i <= clean.length - 2; i++) bg.push(clean.slice(i, i + 2));
  return bg;
}

function bigramDice(a, b) {
  const bgA = charBigrams(a);
  const bgB = charBigrams(b);
  if (!bgA.length || !bgB.length) return 0;
  const countsB = new Map();
  for (const g of bgB) countsB.set(g, (countsB.get(g) ?? 0) + 1);
  let hits = 0;
  for (const g of bgA) {
    const c = countsB.get(g) ?? 0;
    if (c > 0) {
      hits++;
      countsB.set(g, c - 1);
    }
  }
  return (2 * hits) / (bgA.length + bgB.length);
}

function containmentRatio(a, b, minLen = 12) {
  const sa = stripPunct(a);
  const sb = stripPunct(b);
  if (!sa || !sb) return 0;
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  if (short.length < minLen) return 0;
  if (long.includes(short)) return 1.0;
  const bgS = charBigrams(short);
  const bgL = new Set(charBigrams(long));
  let hits = 0;
  for (const g of bgS) if (bgL.has(g)) hits++;
  return bgS.length ? hits / bgS.length : 0;
}

function negPolarityMismatch(a, b) {
  const negRe = /(?:不再|不太|不喜欢|不爱|不吃|不喝|没有|找不到|讨厌|拒绝|禁止|不要|别再|千万别)/u;
  return negRe.test(normalize(a)) !== negRe.test(normalize(b));
}

function samePolarityContainment(a, b, minLen = 4) {
  if (negPolarityMismatch(a, b)) return false;
  const sa = stripPunct(a);
  const sb = stripPunct(b);
  if (!sa || !sb) return false;
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  return short.length >= minLen && long.includes(short);
}
const NON_CJK_WORD = /[\p{L}\p{N}]+(?:[_-]+\p{L}\p{N}+)*/gu;
const NON_CJK_WORD_CLEAN = /[\p{L}\p{N}]+(?:[_-]+[\p{L}\p{N}]+)*/gu;

export function ftsTokenizeText(str) {
  if (typeof str !== 'string' || !str.trim()) return '';
  const norm = str.normalize('NFKC').toLowerCase();
  const tokens = new Set();
  const withoutCjk = norm.replace(CJK_RUN, ' ');
  for (const m of withoutCjk.matchAll(NON_CJK_WORD_CLEAN)) {
    const w = m[0];
    if (w) tokens.add(w);
    for (const part of w.split(/[_-]+/)) {
      if (part) tokens.add(part);
    }
  }
  for (const m of norm.matchAll(CJK_RUN)) {
    const run = m[0];
    if (run.length === 1) {
      tokens.add(run);
    } else {
      if (run.length <= 24) tokens.add(run);
      for (let i = 0; i <= run.length - 2; i++) tokens.add(run.slice(i, i + 2));
      for (let i = 0; i <= run.length - 3; i++) tokens.add(run.slice(i, i + 3));
    }
  }
  return [...tokens].join(' ');
}

export function ftsQueryFor(query, opts = {}) {
  if (typeof query !== 'string' || !query.trim()) return '';
  const mode = opts?.mode === 'or' ? 'or' : 'and';
  const maxTokens = mode === 'or' ? 96 : 32;
  const norm = query.normalize('NFKC').toLowerCase().trim();
  const tokens = [];
  const seen = new Set();
  const add = t => {
    if (!t || seen.has(t) || tokens.length >= maxTokens) return;
    seen.add(t);
    tokens.push(t);
  };
  const withoutCjk = norm.replace(CJK_RUN, ' ');
  const wordTokens = [];
  for (const m of withoutCjk.matchAll(NON_CJK_WORD_CLEAN)) {
    for (const part of m[0].split(/[_-]+/)) {
      if (!part) continue;
      if (mode === 'or' && part.length < 2 && !/^\d+$/.test(part)) continue;
      wordTokens.push(part);
    }
  }
  if (mode === 'or') {
    for (const part of wordTokens.slice(0, 24)) add(part);
    const runs = [...norm.matchAll(CJK_RUN)].map(m => m[0]);
    const runBigrams = runs.map(orderedBigrams);
    for (let idx = 0; tokens.length < maxTokens; idx++) {
      let any = false;
      for (const bg of runBigrams) {
        if (idx < bg.length) {
          any = true;
          add(bg[idx]);
        }
      }
      if (!any) break;
    }
    for (const run of runs) {
      if (run.length >= 3 && run.length <= 12) add(run);
    }
    for (const part of wordTokens.slice(24)) add(part);
    const runTrigrams = runs.map(run => {
      if (run.length < 3) return [];
      const tg = [];
      for (let i = 0; i <= run.length - 3; i++) tg.push(run.slice(i, i + 3));
      return tg;
    });
    for (let idx = 0; tokens.length < maxTokens; idx++) {
      let any = false;
      for (const tg of runTrigrams) {
        if (idx < tg.length) {
          any = true;
          add(tg[idx]);
        }
      }
      if (!any) break;
    }
  } else {
    for (const part of wordTokens) add(part);
    for (const m of norm.matchAll(CJK_RUN)) {
      const run = m[0];
      if (run.length === 1) {
        add(run);
      } else if (run.length === 2) {
        add(run);
      } else {
        for (let i = 0; i <= run.length - 2; i++) add(run.slice(i, i + 2));
        for (let i = 0; i <= run.length - 3; i++) add(run.slice(i, i + 3));
      }
    }
  }
  if (!tokens.length) return '';
  const quoted = tokens.map(t => '"' + t.replace(/"/g, '""') + '"');
  return quoted.join(mode === 'or' ? ' OR ' : ' ');
}

function isSingleCharQuery(q) {
  return [...q.trim()].length <= 1;
}

function matchesSummaryQuery(row, query) {
  if (!query) return true;
  let tags = [];
  try { tags = JSON.parse(row.semanticTags); } catch {}
  const hay = normalize([row.summaryText, ...(Array.isArray(tags) ? tags : [])].join(' '));
  if (hay.includes(query)) return true;
  const terms = query.split(/\s+/).filter(Boolean);
  return terms.length > 1 && terms.every(t => hay.includes(t));
}

function scoreSummaryStimuli(row, tokens) {
  if (!tokens.length) return 0;
  let tags = [];
  try { tags = JSON.parse(row.semanticTags); } catch {}
  const hay = normalize([row.summaryText, ...(Array.isArray(tags) ? tags : [])].join(' '));
  let score = 0;
  for (const t of tokens) {
    if (hay.includes(t)) score += t.length >= 3 ? 2 : 1;
  }
  return score;
}

const REACHABILITY_RANK = Object.freeze({ vivid: 0, faded: 1, archived: 2 });

function computeStabilityDays(importance) {
  const imp = Number.isFinite(importance) ? importance : 0.5;
  if (imp >= 0.80) return 30.0;
  if (imp >= 0.65) return 14.0;
  if (imp >= 0.45) return 7.0;
  return 2.0;
}

function retentionOf(row, refSec) {
  const anchorSec = Math.max(row.occurredAt || 0, row.lastRecalledWorldAt || 0);
  const elapsedDays = Math.max(0, (row.elapsedSeconds ?? (refSec - anchorSec)) / 86400);
  let stability = Math.max(1.0, Number(row.stabilityDays || computeStabilityDays(row.importance ?? 0.5)));
  if (row.consolidatedAt != null && (row.importance ?? 0.5) >= 0.85) {
    stability = Math.max(stability, 45.0);
  }
  return Math.exp(-elapsedDays / stability);
}

function effectiveReachability(row, refSec, latestVersion = null) {
  const r = retentionOf(row, refSec);
  let state = r >= 0.40 ? 'vivid' : r >= 0.12 ? 'faded' : 'archived';
  if ((row.importance ?? 0.5) < 0.45 && (row.recallCount || 0) === 0 && (row.versionGap != null || (latestVersion != null && row.version != null))) {
    const vGap = row.versionGap ?? (latestVersion - row.version);
    if (vGap >= 300) state = 'archived';
    else if (vGap >= 80 && state === 'vivid') state = 'faded';
  }
  const persisted = row.reachability ?? 'vivid';
  if (row.lastRecalledWorldAt == null || refSec >= row.lastRecalledWorldAt) {
    if ((REACHABILITY_RANK[persisted] ?? 0) > REACHABILITY_RANK[state]) {
      state = persisted;
    }
  }
  return state;
}

function computeImportance(source, projection) {
  const d = projection?.description ?? {};
  let base = 0.5;
  switch (source) {
    case 'intent.changed': base = 0.85; break;
    case 'plan.changed': base = 0.78; break;
    case 'invitation.changed': base = 0.78; break;
    case 'social.spoken': base = (d.status === 'committed' || d.directed === true) ? 0.78 : 0.68; break;
    case 'message.received':
    case 'speech.heard':
    case 'speech.self': base = 0.75; break;
    case 'activity.started':
    case 'activity.progressed':
    case 'activity.paused':
    case 'activity.ended':
      if (d.action === 'read' || d.action === 'joint') base = 0.72;
      else if (d.action === 'sleep' || d.action === 'rest') base = 0.42;
      else if (d.action === 'eat' || d.action === 'drink') base = 0.25;
      else base = 0.55;
      break;
    case 'item.consumed': base = 0.22; break;
    case 'object.changed': base = d.action === 'drink' ? 0.22 : 0.38; break;
    case 'presence.moved': base = d.action === 'move' ? 0.28 : 0.35; break;
    case 'item.transferred': base = 0.45; break;
    case 'environment.applied':
    case 'environment.expired': base = 0.60; break;
    case 'perception.local': base = 0.50; break;
    default: base = 0.50;
  }
  // Lexical matches are retrieval cues, not evidence of personal significance.
  return base;
}

function extractEventFeatures(projection) {
  const d = projection?.description ?? {};
  const places = new Set();
  const actors = new Set();
  const topics = new Set();
  if (typeof d.place === 'string' && d.place.trim()) places.add(normalize(d.place.trim()));
  if (d.action === 'move') {
    if (typeof d.from === 'string' && d.from.trim()) places.add(normalize(d.from.trim()));
    if (typeof d.to === 'string' && d.to.trim()) places.add(normalize(d.to.trim()));
  }
  if (d.kind === 'place' && typeof d.name === 'string' && d.name.trim()) places.add(normalize(d.name.trim()));

  const addActor = name => {
    if (typeof name !== 'string') return;
    const t = name.trim();
    if (!t || t === '来信人') return;
    actors.add(normalize(t));
  };
  addActor(d.speaker);
  addActor(d.target);
  if (d.kind === 'actor') addActor(d.name);
  if (Array.isArray(d.actors)) for (const a of d.actors) addActor(a?.name);
  if (projection?.category === 'social') {
    addActor(d.from);
    addActor(d.to);
  }

  if (typeof d.topic === 'string' && d.topic.trim()) topics.add(normalize(d.topic.trim()));
  if (typeof d.item === 'string' && d.item.trim()) topics.add(normalize(d.item.trim()));
  if (typeof d.goal === 'string' && d.goal.trim()) topics.add(normalize(d.goal.trim()));
  if (d.kind === 'item' && typeof d.name === 'string' && d.name.trim()) topics.add(normalize(d.name.trim()));
  return { places, actors, topics };
}

function setsIntersect(a, b) {
  if (!a.size || !b.size) return false;
  for (const v of a) if (b.has(v)) return true;
  return false;
}

function requireEvidence(valid) {
  if (!valid) throw Error('NEEDS_ATTENTION');
}

// sessionId is an opaque host scope bound to the channel, account, owner,
// conversation, audience and binding version. Absence means personal life,
// never a wildcard. A channel message may not fall back to personal life.
function session(c, d = {}) {
  if (c.sessionId !== undefined && d.sessionId !== undefined && c.sessionId !== d.sessionId) return null;
  const key = c.sessionId === undefined ? d.sessionId : c.sessionId;
  const binding = c.bindingVersion === undefined ? d.bindingVersion : c.bindingVersion;
  if (d.bindingVersion !== undefined && binding !== d.bindingVersion) return null;
  if (key === undefined) return c.route || d.route || binding !== undefined ? null : '';
  if (binding !== undefined && (!time(binding) || !binding)) return null;
  return id(key) ? digest([key,binding]) : null;
}

function names(list) {
  requireEvidence(Array.isArray(list) && list.length <= 64 && list.every(o => text(o?.name)));
  return list.map(o => o.name);
}

function appearance(d) {
  requireEvidence(object(d) && text(d.name) && text(d.posture) &&
    (d.wakefulness === undefined || ['preparing','asleep','awake'].includes(d.wakefulness)));
  return {name:d.name,posture:d.posture,...(d.wakefulness && {wakefulness:d.wakefulness}),
    ...(d.ambiguous === true && {ambiguous:true})};
}

// Assertions concern the local view (including an empty view), never a
// global object identity, destination or cause inferred from a missing item.
function perception(d, at, evidence) {
  requireEvidence(d.source === 'world' && (d.scope === 'local' || (d.scope === 'container' && d.status === 'observed')) && time(d.observedAt) && text(d.version) &&
    object(evidence) && evidence.observedAt === d.observedAt && text(evidence.scopeKey, 512) &&
    typeof evidence.ambiguous === 'boolean' && typeof evidence.partial === 'boolean');
  const base = {status:d.status, observedAt:d.observedAt, scope:d.scope,
    ...(evidence.ambiguous && {ambiguous:true}), ...(evidence.partial && {partial:true})};
  if (d.status === 'observed') {
    requireEvidence(text(d.place?.name));
    // Darkness does not establish a new empty-room claim.
    if (d.visibility === 'limited') return {category:'direct',
      description:{...base,place:d.place.name,visibility:'limited'}};
    // A container page is never evidence about all items in the room.
    if (d.scope === 'container') {
      requireEvidence(text(d.container?.name));
      return {category:'direct', description:{...base, place:d.place.name,
        container:d.container.name, items:names(d.items)}};
    }
    const items = names(d.items);
    const result = {category:'direct', description:{...base, place:d.place.name, items,
      inventory:names(d.inventory), destinations:names(d.destinations)}};
    if (d.actors !== undefined) {
      requireEvidence(Array.isArray(d.actors) && d.actors.length <= 64);
      result.description.actors = d.actors.map(appearance);
    }
    if (!evidence.ambiguous && !evidence.partial) result.claim = {subject:d.place.name,
      attribute:'visibleItems', value:items.toSorted(), scopeKey:evidence.scopeKey};
    return result;
  }
  if (evidence.legacyHere) return {category:'direct', description:{...base, kind:'place'}};
  requireEvidence(d.status === 'inspected' && ['item','place','actor','facility','sight'].includes(d.kind) && text(d.name));
  const description = {...base, kind:d.kind, name:d.name};
  if (['place','facility','sight'].includes(d.kind)) return {category:'direct', description};
  if (d.kind === 'actor') {
    return {category:'direct', description:{...description,...appearance(d),...(text(d.place) && {place:d.place})}};
  }
  requireEvidence(typeof d.held === 'boolean');
  const result = {category:'direct', description:{...description, held:d.held}};
  if (!evidence.ambiguous && !evidence.partial) result.claim = {subject:d.name,
    attribute:'observedHeld', value:d.held, scopeKey:evidence.scopeKey};
  return result;
}

function bodyView(b) {
  const {observedAt,hunger,thirst,fatigue} = b;
  requireEvidence(time(observedAt) && [hunger,thirst,fatigue].every(v => ['low','moderate','high'].includes(v)));
  return {observedAt,hunger,thirst,fatigue,...visibleDimensions(b)};
}

const stages = new Map([
  ['activity.started',['active']], ['activity.progressed',['active','progressed']],
  ['activity.paused',['paused']], ['activity.ended',['completed','cancelled','stopped','declined']],
]);

// Only the terminal event producer can attest a voluntary choice. A page,
// an acceptance, a pause or a plan never constitutes an independent vote.
function jointActivity(source, d, at) {
  const { status, goal, place, startAt, endAt, joinedAt, endedAt, leftAt } = d;
  if (source === 'activity.started') {
    requireEvidence(status === 'active');
    const joined = joinedAt ?? at;
    requireEvidence(time(joined));
    const description = { status, action: 'joint', joinedAt: joined };
    if (text(goal)) description.goal = goal;
    if (text(place)) description.place = place;
    if (startAt !== undefined) { requireEvidence(time(startAt)); description.startAt = startAt; }
    if (endAt !== undefined) { requireEvidence(time(endAt)); description.endAt = endAt; }
    return { category: 'activity', description };
  }
  requireEvidence(source === 'activity.ended' && stages.get(source).includes(status));
  const joined = joinedAt ?? startAt;
  requireEvidence(time(joined) && (endedAt !== undefined || leftAt !== undefined));
  const description = { status, action: 'joint', joinedAt: joined };
  if (endedAt !== undefined) { requireEvidence(time(endedAt) && endedAt >= joined); description.endedAt = endedAt; }
  if (leftAt !== undefined) { requireEvidence(time(leftAt) && leftAt >= joined); description.leftAt = leftAt; }
  if (text(goal)) description.goal = goal;
  if (text(place)) description.place = place;
  if (startAt !== undefined) { requireEvidence(time(startAt)); description.startAt = startAt; }
  if (endAt !== undefined) { requireEvidence(time(endAt)); description.endAt = endAt; }
  return { category: 'activity', description };
}

function activity(source, d, at) {
  if (d.action === 'joint' && (source === 'activity.started' || source === 'activity.ended')) {
    return jointActivity(source, d, at);
  }
  const {status,action,stage,progress,total,reasonCode,choice:c} = d;
  requireEvidence(stages.get(source).includes(status));
  const description = {status};
  if (text(action)) description.action = action;
  if (time(stage) || text(stage)) description.stage = stage;
  if (progress !== undefined || total !== undefined) {
    requireEvidence(time(progress) && time(total) && progress <= total && (status !== 'completed' || progress === total));
    Object.assign(description,{progress,total});
  }
  if (['NOISE','TOO_DARK','REQUESTED','GRANT_LIMIT','NOT_AVAILABLE'].includes(reasonCode)) description.reasonCode = reasonCode;
  if (action === 'read' && progress > 0 && source !== 'activity.started' && text(d.text,1024)) description.text = d.text;
  if (d.body) description.body = bodyView(d.body);
  const result = {category:'activity',description};
  if (source !== 'activity.ended' || !object(c) || !text(c.topic,80) || !text(c.context,80)) return result;
  // alternatives counts feasible *other* options; constraints include need,
  // pressure, obligation and choice by someone else. Missing means limited.
  description.topic = c.topic.trim();
  description.context = c.context.trim();
  const constraints=Array.isArray(c.constraints) && c.constraints.length<=8 && c.constraints.every(v=>text(v,40))
    ? c.constraints.map(v=>v.trim()) : null;
  const free = c.voluntary === true && time(c.alternatives) && c.alternatives > 0 &&
    constraints?.length === 0 && (reasonCode === undefined || reasonCode === 'REQUESTED');
  description.conditions = {
    voluntary:typeof c.voluntary === 'boolean' ? c.voluntary : null,
    alternatives:time(c.alternatives) ? c.alternatives : null,
    constrained:constraints ? constraints.length > 0 : null,
    ...(constraints && {constraints}),
  };
  description.choice = free ? (status === 'completed' ? 'support' : 'counter') : 'limited';
  return result;
}

// Explicit allowlist, including nested fields: no temporary handles, raw
// scene hashes, private explanations, identities or audit metadata in recall.
function project(source, d, at, observation) {
  if (stages.has(source)) return activity(source,d,at);
  switch (source) {
    case 'perception.local': return perception(d,at,observation);
    case 'resident.departed':
    case 'resident.arrived':
      requireEvidence(text(d.name) && text(d.place) && typeof d.self==='boolean');
      return {category:'notice',description:{name:d.name,place:d.place,self:d.self}};
    case 'presence.moved': {
      requireEvidence(text(d.to));
      if (d.status === 'committed' && d.action === 'move' && text(d.from)) {
        return {category:'action',description:{status:d.status,action:'move',from:d.from,to:d.to}};
      }
      return {category:'notice',description:{to:d.to}};
    }
    case 'item.transferred':
      requireEvidence(d.status === 'committed' && ['take','put'].includes(d.action) && text(d.item) && text(d.place));
      return {category:'action',description:{status:d.status,action:d.action,item:d.item,place:d.place}};
    case 'item.consumed':
      requireEvidence(d.status === 'committed' && ['eat','drink'].includes(d.action) && text(d.item) && time(d.portions));
      return {category:'action',description:{status:d.status,action:d.action,item:d.item,portions:d.portions,
        ...(d.body && {body:bodyView(d.body)})}};
    case 'object.changed': {
      requireEvidence(d.status === 'committed' && ['open','close','use','take','put','drink'].includes(d.action) &&
        text(d.item) && text(d.place) && (d.body === undefined || object(d.body)) &&
        (d.portion === undefined || d.portion === 1));
      const output = object(d.output) && text(d.output.name, 64)
        ? {
            name: d.output.name.trim(),
            ...(text(d.output.kind, 32) && { kind: d.output.kind.trim() }),
            ...(text(d.output.quality, 32) && { quality: d.output.quality.trim() }),
          }
        : undefined;
      return {category:'action',description:{status:d.status,action:d.action,item:d.item,place:d.place,
        ...(d.body !== undefined && {body:bodyView(d.body)}), ...(d.portion !== undefined && {portion:1}),
        ...(text(d.affordance, 64) && {affordance:d.affordance.trim()}),
        ...(typeof d.opened === 'boolean' && {opened:d.opened}),
        ...(typeof d.lit === 'boolean' && {lit:d.lit}),
        ...(text(d.discarded, 64) && {discarded:d.discarded.trim()}),
        ...(text(d.book, 64) && {book:d.book.trim()}),
        ...(text(d.text, 160) && {text:d.text.trim()}),
        ...(output && {output})}};
    }
    case 'message.received':
    case 'speech.heard':
      requireEvidence(text(d.speaker) && text(d.text,1024));
      return {category:'reported',description:{speaker:d.speaker,text:d.text}};
    case 'speech.self':
      requireEvidence(text(d.text,1024));
      return {category:'expression',description:{text:d.text, hypothesis:d.hypothesis === true}};
    case 'intent.changed': {
      requireEvidence(d.status === 'committed' && ['create','revise','suspend','resume','withdraw'].includes(d.operation));
      const description = {operation:d.operation};
      if (['create','revise'].includes(d.operation)) {
        requireEvidence(text(d.text));
        description.text = d.text;
      }
      return {category:'intent',description};
    }
    case 'plan.changed': {
      const {status,operation,timeWindow:w,goal} = d;
      if (['active','due','completed','blocked','expired'].includes(status)) {
        requireEvidence(text(goal));
        return {category:'plan',description:{status,goal}};
      }
      requireEvidence((status === 'scheduled' ? ['add','reschedule'].includes(operation) :
        status === 'cancelled' && operation === 'cancel') && time(w?.startAt) && time(w.endAt) &&
        w.startAt < w.endAt && w.timeZone === 'UTC');
      return {category:'plan',description:{status,operation,startAt:w.startAt,endAt:w.endAt,timeZone:'UTC'}};
    }
    case 'social.spoken': {
      if (d.status === 'committed' && d.action === 'say') {
        requireEvidence(text(d.place) && text(d.text, 1024));
        if (d.target !== undefined) requireEvidence(text(d.target));
        return {
          category: 'expression',
          description: {
            status: 'committed',
            action: 'say',
            place: d.place,
            text: d.text,
            ...(d.target !== undefined && { target: d.target }),
          },
        };
      }
      requireEvidence(d.status === 'heard' && text(d.speaker) && text(d.place) && text(d.text, 1024) &&
        typeof d.muffled === 'boolean' && typeof d.directed === 'boolean');
      return {
        category: 'reported',
        description: {
          status: 'heard',
          speaker: d.speaker,
          place: d.place,
          text: d.text,
          muffled: d.muffled,
          directed: d.directed,
          ...(d.muffled === true && { uncertain: true }),
        },
      };
    }
    case 'invitation.changed': {
      const w = d.timeWindow;
      requireEvidence(['committed', 'received'].includes(d.status) && ['invite', 'respond'].includes(d.operation) &&
        ['open', 'accepted', 'declined', 'expired', 'withdrawn', 'superseded'].includes(d.state) &&
        time(d.revision) && d.revision >= 1 && text(d.goal) &&
        time(w?.startAt) && time(w?.endAt) && w.startAt < w.endAt && w.timeZone === 'UTC');
      if (d.decision !== undefined) requireEvidence(['accept', 'decline', 'reschedule'].includes(d.decision));
      if (d.from !== undefined) requireEvidence(text(d.from));
      if (d.to !== undefined) requireEvidence(text(d.to));
      if (d.text !== undefined) requireEvidence(text(d.text));
      return {
        category: 'social',
        description: {
          status: d.status,
          operation: d.operation,
          state: d.state,
          revision: d.revision,
          goal: d.goal,
          timeWindow: { startAt: w.startAt, endAt: w.endAt, timeZone: 'UTC' },
          ...(d.decision !== undefined && { decision: d.decision }),
          ...(d.from !== undefined && { from: d.from }),
          ...(d.to !== undefined && { to: d.to }),
          ...(d.text !== undefined && { text: d.text }),
        },
      };
    }
    case 'environment.applied':
    case 'environment.expired': {
      const expected = source === 'environment.applied' ? ['committed', 'scheduled', 'active'] : ['ended', 'expired', 'cancelled'];
      const w = d.effectiveWindow;
      requireEvidence(expected.includes(d.status) && text(d.kind) && text(d.place) &&
        time(w?.startAt) && time(w?.endAt) && w.startAt < w.endAt && w.timeZone === 'UTC');
      return {
        category: 'environment',
        description: {
          kind: d.kind,
          place: d.place,
          status: d.status,
          effectiveWindow: { startAt: w.startAt, endAt: w.endAt, timeZone: 'UTC' },
          ...(text(d.stage) && { stage: d.stage }),
        },
      };
    }
    default: throw Error('NEEDS_ATTENTION');
  }
}

function assertion(row, latest) {
  if (row.category === 'reported') return {state:'reportedOnly'};
  if (row.category === 'expression') return {state:row.description.hypothesis ? 'hypothesis' : 'expressed'};
  if (!row.claim || row.observedAt === null) return {state:'historical'};
  const {subject,attribute} = row.claim;
  const result = {subject,attribute,state:'asObserved'};
  if (latest?.observedAt > row.observedAt) {
    return {...result,state:'outdated',reason:'laterObservation',revisedAt:latest.observedAt};
  }
  return latest?.disputed ? {...result,state:'disputed'} : result;
}

function actorMatches(actor,query) {
  return [actor.name,actor.posture,actor.wakefulness].some(s => s && normalize(s).includes(query));
}

// Restrict a returned view without implying the omitted part was empty.
function fragment(row,query) {
  const {source,category,occurredAt,observedAt,learnedAt,version} = row;
  const description = {...memoryDescription(source,row.description)};
  for (const k of ['items','inventory','destinations','actors']) {
    if (description[k]?.length > 4) {
      const values = description[k];
      const terms = query ? query.split(/\s+/).filter(Boolean) : [];
      const index = query ? values.findIndex(s => k === 'actors' ? (actorMatches(s,query) || terms.some(t => actorMatches(s,t))) : (normalize(s).includes(query) || terms.some(t => normalize(s).includes(t)))) : -1;
      description[k] = index < 4 ? values.slice(0,4) : [...values.slice(0,3),values[index]];
      description.partial = true;
    }
  }
  return {source,category,occurredAt,...(row.ageSeconds != null && {ageSeconds:row.ageSeconds}),...(observedAt !== null && {observedAt}),learnedAt,version,scope:row.session ? 'session' : 'personal',
    description,assertion:row.assertion};
}

export function coarseWhenLabel(occurredAtSec, refSec) {
  if (!Number.isFinite(occurredAtSec) || !Number.isFinite(refSec) || refSec <= 0) return '近期';
  const diff = Math.max(0, refSec - occurredAtSec);
  if (diff < 3600) return '1小时内';
  if (diff < 21600) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 172800) {
    const dNow = new Date(refSec * 1000);
    const dOcc = new Date(occurredAtSec * 1000);
    return dNow.toDateString() === dOcc.toDateString() ? '今天早些时候' : '昨天';
  }
  return `${Math.floor(diff / 86400)}天前`;
}

function baseSummarizeMemoryWhat(frag) {
  const d = frag?.description ?? {};
  switch (frag?.source) {
    case 'resident.departed':
    case 'resident.arrived': {
      const {self,name,place,worldName,visit,cause}=memoryDescription(frag.source,d);
      const action=frag.source==='resident.departed' ? '离开了' : visit ?? '抵达';
      const reason=cause==='administrative'?'管理迁居：':cause==='voluntary'?'自愿迁居：':'';
      return `${reason}${self?'我':name}${action}${worldName ? `${worldName}（${place}）` : place}`;
    }
    case 'message.received':
    case 'speech.heard':
      return `${d.speaker ?? '对方'}说：${d.text ?? ''}`;
    case 'speech.self':
      return `${d.hypothesis ? '猜想：' : '曾说：'}${d.text ?? ''}`;
    case 'social.spoken':
      if (frag.pastWorld && !d.text) return `曾在${d.place ?? '某处'}${d.status==='heard'?'听到他人说话':'说话'}`;
      if (d.action === 'say' || d.status === 'committed') {
        return `在${d.place ?? '某处'}${d.target ? `对${d.target}` : ''}说：${d.text ?? ''}`;
      }
      return d.muffled
        ? `隐约听到${d.speaker ?? '同伴'}在${d.place ?? '附近'}说话`
        : `听到${d.speaker ?? '同伴'}${d.directed ? '对你说' : '说'}：${d.text ?? ''}`;
    case 'presence.moved':
      return d.foldedPath
        ? `移动路线：${d.foldedPath}`
        : `从${d.fromName ?? d.from ?? '他处'}来到${d.toName ?? d.to ?? '此处'}`;
    case 'activity.started':
    case 'activity.progressed':
    case 'activity.paused':
    case 'activity.ended': {
      if (d.action === 'joint') {
        const st = frag.source === 'activity.started' ? '参与共同活动' : `共同活动${d.status === 'completed' ? '完成' : '结束'}`;
        return `${st}${d.goal ? `「${d.goal}」` : ''}${d.place ? `（${d.place}）` : ''}`;
      }
      const stageLabel = frag.source === 'activity.ended'
        ? (d.status === 'completed' ? '完成' : (d.status ?? '结束'))
        : frag.source === 'activity.paused'
          ? '暂停'
          : frag.source === 'activity.started'
            ? '开始'
            : '进行中';
      const targetName = d.name ?? d.topic ?? (typeof d.stage === 'string' && d.stage !== d.status ? d.stage : '');
      const prog = (d.progress !== undefined && d.total !== undefined) ? ` ${d.progress}/${d.total}` : '';
      const reason = d.reasonCode ? `(${d.reasonCode})` : '';
      const pageText = (d.action === 'read' && typeof d.text === 'string' && d.text.trim()) ? `：${d.text.trim()}` : '';
      const hint = typeof d.reasonHint === 'string' && d.reasonHint.trim() ? `：${d.reasonHint.trim()}` : '';
      return `${d.action ?? '活动'}${stageLabel}${targetName ? `（${targetName}）` : ''}${prog}${reason}${pageText}${hint}`;
    }
    case 'item.consumed':
      return `${d.action === 'drink' ? '饮用' : '食用'}了${d.item ?? '食物'}${d.portions && d.portions > 1 ? `×${d.portions}` : ''}`;
    case 'item.transferred':
      return `${d.action === 'take' ? '拿取' : '放下'}了${d.item ?? '物品'}${d.place ? `（${d.place}）` : ''}`;
    case 'object.changed': {
      const placeSuffix = d.place ? `（${d.place}）` : '';
      if (d.output?.name) return `用${d.item ?? '厨具'}做出了${d.output.name}${placeSuffix}`;
      if (d.discarded) return `丢弃了${d.discarded}${placeSuffix}`;
      if (d.affordance) return `使用${d.item ?? '物件'}（${d.affordance}）${placeSuffix}`;
      if (typeof d.opened === 'boolean') return `${d.opened ? '打开' : '关闭'}了${d.item ?? '物件'}${placeSuffix}`;
      return `${d.action ?? '操作'}了${d.item ?? '物件'}${placeSuffix}`;
    }
    case 'perception.local': {
      if (d.status === 'observed') {
        if (d.visibility === 'limited') return `在${d.place ?? '某处'}视线受限`;
        if (d.scope === 'container') {
          const items = d.items?.slice(0, 4).join('、');
          return `查看了${d.place}的${d.container}${d.partial ? '（部分）' : ''}${items ? `，看到${items}` : ''}`;
        }
        const parts = [];
        if (Array.isArray(d.items) && d.items.length) parts.push(`物品[${d.items.slice(0, 4).join('、')}]`);
        if (Array.isArray(d.actors) && d.actors.length) parts.push(`同伴[${d.actors.slice(0, 4).map(a => a?.name).filter(Boolean).join('、')}]`);
        return `在${d.place ?? '某处'}看到${parts.length ? parts.join(' ') : '周围情形'}`;
      }
      if (d.kind === 'actor') return `查看了${d.name ?? '同伴'}（${d.posture ?? ''}${d.place ? `·${d.place}` : ''}）`;
      if (d.kind === 'item') return `查看了${d.name ?? '物品'}（${d.held ? '手持' : '未持有'}）`;
      if (d.kind === 'facility') return `查看了设施${d.name}`;
      if (d.kind === 'sight') return `查看了景观${d.name}`;
      if (d.kind === 'place') return Object.hasOwn(d,'name') ? `查看了地点${d.name}` : '查看了所在地点';
      return `在${d.place ?? '某处'}观察周围`;
    }
    case 'intent.changed':
      return `想法${d.operation ?? '变更'}${d.text ? `：${d.text}` : ''}`;
    case 'plan.changed':
      return `日程${d.status ?? ''}${d.goal ? `：${d.goal}` : d.operation ? `(${d.operation})` : ''}`;
    case 'invitation.changed':
      return `邀请[${d.state ?? d.status ?? ''}]：${d.goal ?? ''}${d.text ? `（${d.text}）` : ''}`;
    case 'environment.applied':
    case 'environment.expired':
      return `环境变化[${d.kind ?? ''}·${d.status ?? ''}]（${d.place ?? ''}）`;
    case 'cognition_summaries':
      return d.summary ?? '';
    case 'town_notes':
      return `[${d.kind ?? '笔记'}] ${d.title ? `${d.title}：` : ''}${d.text ?? ''}`;
    default: {
      if (d.status === 'rejected') {
        const tool = d.toolName ?? d.action ?? '操作';
        const target = d.targetName ?? d.name ?? d.item ?? d.destination ?? d.target ?? '';
        const rk = (typeof d.reasonHint === 'string' && d.reasonHint.startsWith('STALE_REF')) ? 'STALE_REF' : (d.reasonCode ?? 'REJECTED');
        return `${tool}${target ? ` ${target}` : ''}被拒(${rk})${d.reasonHint ? `：${d.reasonHint}` : ''}`;
      }
      if (typeof d.text === 'string' && d.text.trim()) return d.text.trim();
      return JSON.stringify(d);
    }
  }
}

export function summarizeMemoryWhat(frag) {
  const d = frag?.description ?? {};
  const base = baseSummarizeMemoryWhat(frag);
  if (typeof d.foldedFailureSummary === 'string' && d.foldedFailureSummary) {
    return `${d.foldedFailureSummary}；最新：${base}`;
  }
  return base;
}

export function compactCognitionForPrompt(item) {
  return {
    ...(item.cognitionRef && { cognitionRef: item.cognitionRef }),
    ...(item.pastWorld && { pastWorld:true }),
    kind: item.kind,
    subject: item.subject,
    value: item.value,
    ...(item.targetHint && { targetHint: item.targetHint }),
    ...(item.visibility === 'public' && { vis: 'public' }),
    ...(item.staleHint && { staleHint: true }),
    ...(item.staleHint && item.contradictedAt != null && { contradictedAt: item.contradictedAt }),
    ...(item.staleHint && { hint: '已有后续成功动作与此条冲突，若已过时可用 remember(revise/forget) 更新' }),
  };
}

export function compactMemoryForPrompt(frag, refSec, { clipLong = false } = {}) {
  const rawWhat = summarizeMemoryWhat(frag);
  let clippedWhat = rawWhat;
  let hasMore = false;
  if (clipLong) {
    const chars = Array.from(rawWhat);
    if (chars.length > 60) {
      clippedWhat = chars.slice(0, 58).join('') + '…';
      hasMore = true;
    }
  }
  return {
    when: frag.ageSeconds == null ? coarseWhenLabel(frag.occurredAt, refSec)
      : coarseWhenLabel(Math.max(1,refSec)-frag.ageSeconds,Math.max(1,refSec)),
    ...(frag.pastWorld && { pastWorld: true }),
    what: clippedWhat,
    ...(frag.clarity && { clarity: frag.clarity }),
    ...(frag.assertion?.state === 'reportedOnly' && { from: '转述' }),
    ...(frag.shareable === false && { priv: true }),
    ...(frag.preference && { pref: frag.preference.state }),
    ...(hasMore && { hasMore: true }),
  };
}

export function foldWorkingMemoryCandidates(wmCandidates) {
  if (!Array.isArray(wmCandidates) || wmCandidates.length <= 1) return wmCandidates ?? [];
  const asc = [...wmCandidates].sort((a, b) =>
    ((a.fragment?.occurredAt ?? 0) - (b.fragment?.occurredAt ?? 0)) ||
    ((a.fragment?.version ?? 0) - (b.fragment?.version ?? 0))
  );

  // Rule 2: Absorb older activity.progressed for the same activity when a newer ended/paused/higher-progress event exists
  const seqByAction = new Map();
  const groupKeys = asc.map(h => {
    const frag = h.fragment;
    if (!frag?.source?.startsWith('activity.')) return null;
    const d = frag.description ?? {};
    if (d.activityId) return `id:${d.activityId}`;
    if (d.itemId && d.action) return `item:${d.itemId}:${d.action}`;
    if (d.name && d.action) return `name:${d.name}:${d.action}`;
    const act = d.action ?? 'activity';
    const baseKey = `${act}:${d.total ?? ''}`;
    let seq = seqByAction.get(baseKey) ?? 0;
    if (frag.source === 'activity.started') {
      seq += 1;
      seqByAction.set(baseKey, seq);
    }
    const assigned = `${baseKey}:${seq}`;
    if (frag.source === 'activity.ended') {
      seqByAction.set(baseKey, seq + 1);
    }
    return assigned;
  });

  const latestTerminalOrProg = new Map();
  for (let i = 0; i < asc.length; i++) {
    const gk = groupKeys[i];
    if (!gk) continue;
    const frag = asc[i].fragment;
    const d = frag.description ?? {};
    const isEnded = frag.source === 'activity.ended';
    const isPaused = frag.source === 'activity.paused';
    const isProg = frag.source === 'activity.progressed';
    if (!isEnded && !isPaused && !isProg) continue;
    const prev = latestTerminalOrProg.get(gk);
    if (!prev || isEnded || (!prev.isEnded && (isPaused || ((d.progress ?? 0) >= prev.progress && i >= prev.idx)))) {
      latestTerminalOrProg.set(gk, { idx: i, isEnded, progress: d.progress ?? 0 });
    }
  }

  const afterActivityFold = [];
  for (let i = 0; i < asc.length; i++) {
    const h = asc[i];
    const gk = groupKeys[i];
    if (gk && h.fragment.source === 'activity.progressed') {
      const winner = latestTerminalOrProg.get(gk);
      if (winner && winner.idx > i) continue;
    }
    afterActivityFold.push(h);
  }

  // Rule 1: Fold consecutive presence.moved hops (gap <= 300s, no high-value interrupting event)
  const afterMoveFold = [];
  let moveChain = [];
  const flushMoves = () => {
    if (!moveChain.length) return;
    if (moveChain.length === 1) {
      afterMoveFold.push(moveChain[0]);
    } else {
      const places = [];
      const firstD = moveChain[0].fragment.description ?? {};
      const startPlace = firstD.fromName ?? firstD.from;
      if (startPlace) places.push(startPlace);
      for (const hop of moveChain) {
        const hd = hop.fragment.description ?? {};
        const toPlace = hd.toName ?? hd.to;
        if (toPlace && places.at(-1) !== toPlace) places.push(toPlace);
      }
      const last = moveChain.at(-1);
      const lastD = last.fragment.description ?? {};
      const foldedPath = places.length <= 4 ? places.join(' → ') : `${places[0]} → … → ${places.at(-1)}`;
      afterMoveFold.push({
        ...last,
        fragment: {
          ...last.fragment,
          description: {
            ...lastD,
            from: firstD.from ?? lastD.from,
            to: lastD.to,
            foldedPath,
          },
        },
      });
    }
    moveChain = [];
  };

  for (const h of afterActivityFold) {
    const src = h.fragment?.source;
    if (src === 'presence.moved') {
      if (!moveChain.length) {
        moveChain.push(h);
      } else {
        const prevOcc = moveChain.at(-1).fragment?.occurredAt ?? 0;
        const curOcc = h.fragment?.occurredAt ?? 0;
        if ((curOcc - prevOcc) <= 300) {
          moveChain.push(h);
        } else {
          flushMoves();
          moveChain.push(h);
        }
      }
    } else if (src === 'perception.local') {
      // perception.local does not interrupt a move chain, just emit after or keep order if no chain
      if (!moveChain.length) {
        afterMoveFold.push(h);
      } else {
        // Keep perception.local placed before next chain break, without breaking consecutive moves if next move is within 300s
        afterMoveFold.push(h);
      }
    } else {
      flushMoves();
      afterMoveFold.push(h);
    }
  }
  flushMoves();

  // Rule 4: Fold consecutive identical failure observations (toolName, targetName, reasonCode) >= 2
  const failureInfoOf = h => {
    const frag = h?.fragment;
    const d = frag?.description;
    if (!d || typeof d !== 'object') return null;
    const isRejected = d.status === 'rejected' || (typeof d.reasonCode === 'string' && d.reasonCode && d.reasonCode !== 'REQUESTED');
    if (!isRejected) return null;
    const toolName = d.toolName ?? d.action ?? (frag.source && !frag.source.startsWith('activity.') ? frag.source : '');
    if (!toolName) return null;
    const targetName = d.targetName ?? d.name ?? d.item ?? d.destination ?? d.target ?? d.topic ?? '';
    const reasonKey = (typeof d.reasonHint === 'string' && d.reasonHint.startsWith('STALE_REF')) ? 'STALE_REF' : (d.reasonCode ?? 'REJECTED');
    return { key: `${toolName}\0${targetName}\0${reasonKey}`, toolName, targetName, reasonKey };
  };
  const afterFailureFold = [];
  let failRun = [];
  let failMeta = null;
  const flushFailures = () => {
    if (!failRun.length) return;
    if (failRun.length === 1) {
      afterFailureFold.push(failRun[0]);
    } else {
      const priorCount = failRun.length - 1;
      const last = failRun.at(-1);
      const lastD = last.fragment?.description ?? {};
      const summary = `先前已连续尝试 ${failMeta.toolName}${failMeta.targetName ? ` ${failMeta.targetName}` : ''} 被拒 ${priorCount} 次(${failMeta.reasonKey})`;
      afterFailureFold.push({
        ...last,
        fragment: {
          ...last.fragment,
          description: {
            ...lastD,
            foldedFailureCount: priorCount,
            foldedFailureSummary: summary,
          },
        },
      });
    }
    failRun = [];
    failMeta = null;
  };
  for (const h of afterMoveFold) {
    const info = failureInfoOf(h);
    if (info) {
      if (!failRun.length) {
        failRun.push(h);
        failMeta = info;
      } else if (info.key === failMeta.key) {
        failRun.push(h);
      } else {
        flushFailures();
        failRun.push(h);
        failMeta = info;
      }
    } else {
      flushFailures();
      afterFailureFold.push(h);
    }
  }
  flushFailures();

  // Sort newest-first before Rule 3 priority trimming
  const desc = [...afterFailureFold].sort((a, b) =>
    ((b.fragment?.occurredAt ?? 0) - (a.fragment?.occurredAt ?? 0)) ||
    ((b.fragment?.version ?? 0) - (a.fragment?.version ?? 0))
  );
  if (desc.length <= 8) return desc;

  // Rule 3: When > 8 candidates, demote unlinked perception.local & duplicate open/close object.changed
  const seenOpenCloseItems = new Set();
  const tiered = desc.map((h, idx) => {
    const src = h.fragment?.source;
    const d = h.fragment?.description ?? {};
    let tier = 3;
    if (src === 'perception.local') {
      const hasActors = (Array.isArray(d.actors) && d.actors.length > 0) || d.kind === 'actor';
      tier = hasActors ? 2 : 1;
    } else if (src === 'object.changed' && (d.action === 'open' || d.action === 'close')) {
      const itemKey = d.item ?? '';
      if (seenOpenCloseItems.has(itemKey)) tier = 1;
      else {
        seenOpenCloseItems.add(itemKey);
        tier = 2;
      }
    } else if (src === 'activity.started' || src === 'activity.progressed') {
      tier = 2;
    }
    return { h, idx, tier };
  });

  // Sort by tier DESC, then recency (idx ASC), take top 8, then restore chronological DESC order
  const kept = tiered
    .sort((a, b) => (b.tier - a.tier) || (a.idx - b.idx))
    .slice(0, 8)
    .sort((a, b) => a.idx - b.idx)
    .map(x => x.h);
  return kept;
}

const GREETING_NOISE_RE = /(?:^|[\s，。！？,.!?~～…、·]+)(?:你好|您好|早安|早上好|早呀|早啊|早|午安|中午好|下午好|晚上好|晚安|嗨|哈喽|在吗|在不在|忙吗|吃了吗|睡了吗|谢谢|感谢|辛苦了|加油|嗯|哦|啊|呀|哈|好|好呀|好的|好哒|好哦|没关系|没事|再见|拜拜|一段空闲时间|你的聊天软件收到了新的私聊提醒，请根据当前状态决定是否使用\s*readChat\s*查看|你在公开聊天室收到了新的@提醒，请根据当前感知与忙碌程度决定是否使用\s*readRoom\s*查看|你曾安排的提醒到期了，可查看自己的计划|你曾安排的提醒到期了|hi|hello|hey|good\s+morning|good\s+afternoon|good\s+evening|good\s+night|bye|ok|okay|thanks|thank\s+you)(?:[呀啊呢嘛啦哦吧哈哒]*)(?=$|[\s，。！？,.!?~～…、·]+)/giu;

function stripGreetingNoise(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let cleaned = raw;
  for (let i = 0; i < 4; i++) {
    const next = cleaned.replace(GREETING_NOISE_RE, ' ');
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned.replace(/[\s，。！？,.!?~～…、·]+/gu, ' ').trim();
}

const REL_DIMENSIONS = ['trust', 'familiarity', 'warmth', 'caution'];
const REL_POLARITIES = ['positive', 'neutral', 'negative', 'uncertain'];
const DEFAULT_DECAY = Object.freeze({ version: 1, halfLifeSec: 7 * 86400, minWeight: 0.05 });

// Only the local operator's one-time upgrade grants a read-through. No
// historical row is relabelled, duplicated, or used to authorize an action.
export function carryMemories(db,{personaId,permissionVersion,runtimeGeneration,previewDigest},previous,current,previousPublic,currentPublic) {
  // Keep the first approved link intact. Older engines key that table by actor.
  const sql=db.prepare('SELECT 1 FROM cognition_continuity WHERE personaId=?').get(personaId)
    ? 'INSERT INTO cognition_successors VALUES(?,?,?,?,?,?,?,?,?)'
    : 'INSERT INTO cognition_continuity VALUES(?,?,?,?,?,?,?,?,?)';
  if (!db.isTransaction || db.prepare(sql)
    .run(personaId,permissionVersion+1,runtimeGeneration+1,permissionVersion,previous,current,previousPublic,currentPublic,previewDigest).changes!==1)
    throw Error('CONTINUITY_CONFLICT');
}

// P03/P08: only the trusted coordinator supplies these bindings. Digest is
// an integrity check, never a substitute for the originating domain's grant.
export function soulMemoryPolicy({db,worldInstanceId,person,soulFor,localFor,soulAuthority}, domain) {
  function bound(personaId) {
    const soulId = soulFor?.(personaId);
    return id(soulId) && localFor?.(soulId) === personaId ? soulId : null;
  }
  function header(ctx, staging) {
    const {transferId,soulId,fromWorld,toWorld,generation,sourceTick,seq,personaId,tick} = ctx;
    if (![transferId,soulId,fromWorld,toWorld,personaId].every(id) || fromWorld === toWorld ||
        ![generation,sourceTick,seq,tick].every(time) || !generation ||
        worldInstanceId !== (staging ? toWorld : fromWorld) || bound(personaId) !== soulId ||
        !person(personaId)?.permissionVersion) throw Error('FORBIDDEN');
    return {schemaVersion:1,domain,transferId,soulId,fromWorld,toWorld,generation,sourceTick,seq};
  }
  function seal(ctx, records) {
    const data = {...header(ctx,false),records};
    return {...data,digest:digest(data)};
  }
  const recordKeys = domain==='cognition'
    ? ['origin','category','sourceId','permissionVersion','status','independent','body']
    : ['origin','category','sourceId','permissionVersion','body'];
  function verify(ctx,data,prior) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const expected = header(ctx,true);
    const {digest:hash,records,...actual} = data ?? {};
    if (!Array.isArray(records) || digest(actual)!==digest(expected) || digest({...expected,records})!==hash) {
      throw Error('CONFLICT');
    }
    if (prior?.generation >= ctx.generation) {
      if (prior.digest === hash && prior.personaId === ctx.personaId) return false;
      throw Error('STALE_VERSION');
    }
    const seen = new Set();
    for (const r of records) {
      const key = JSON.stringify([r.origin,r.category,r.sourceId]);
      if (!id(r.origin) || !id(r.category) || !id(r.sourceId) || !time(r.permissionVersion) || !r.permissionVersion || seen.has(key) ||
          Object.keys(r).some(k=>!recordKeys.includes(k))) {
        throw Error('INVALID_ARGUMENT');
      }
      seen.add(key);
    }
    return true;
  }
  // The host only relays a content digest and composite-key coordinates.
  // Recall strength, residence age and a deadline passing are not source edits.
  function evidence(category,body) {
    if (!body) return {};
    let stable=body;
    if (category==='history') {
      const {source,version,occurredAt,observedAt,learnedAt,category:kind,description}=body;
      stable={source,version,occurredAt,observedAt,learnedAt,kind,description};
    } else if (category==='cognition') {
      const {kind,subject,value,visibility,sourceEventId,targetHint,createdAt,supersedesId}=body;
      stable={kind,subject,value,visibility,sourceEventId,targetHint,createdAt,supersedesId};
    } else if (body.status==='expired') stable={...body,status:'open'};
    return {proof:digest(stable),
      ...(category==='relation' && {peerSoul:body.peerSoul,version:body.version}),
      ...(category==='commitment' && {commitmentId:body.commitmentId,revision:body.revision})};
  }
  function valid(personaId,pv,r) {
    // History is checked only as a dependency of a proven growth item.
    const growth=domain==='cognition' && r?.purpose==='growth' &&
      (r.category==='history' || (['cognition','summary'].includes(r.category) && text(r.proof,128)));
    if (!id(personaId) || !time(pv) || !pv || !id(r?.sourceId) || !id(r.category) ||
        (!growth && !['transfer','memory','context','recall'].includes(r.purpose)) ||
        (r.worldInstanceId!==undefined && r.worldInstanceId!==worldInstanceId)) return false;
    const p=person(personaId),key=bound(personaId);
    return !!key && (!r.soulId || r.soulId===key) && !!p?.enabled && p.personaId===personaId && p.permissionVersion===pv;
  }
  function matches(r,body) {
    return !!body && (r.proof===undefined || evidence(r.category,body).proof===r.proof);
  }
  function permits(soulId,r,purpose) {
    const {origin,category,sourceId,permissionVersion}=r;
    if (!soulId || !permissionVersion) return false;
    try {
      const info=r.authority ? JSON.parse(r.authority) : evidence(category,r.body);
      // Never let persisted data replace the host-bound scope.
      const {proof,peerSoul,version,commitmentId,revision}=info;
      return soulAuthority?.({worldInstanceId:origin,soulId,permissionVersion,category,sourceId,purpose,
        ...(proof && {proof}),...(category==='relation' && {peerSoul,version}),
        ...(category==='commitment' && {commitmentId,revision})})===true;
    } catch { return false; }
  }
  function activation(ctx,stage) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!stage || !id(ctx.transferId) || stage.transferId!==ctx.transferId || stage.personaId!==ctx.personaId ||
        stage.generation!==ctx.generation || !time(ctx.tick) || ctx.tick<stage.stagedTick ||
        (ctx.toWorld!==undefined && ctx.toWorld!==worldInstanceId) || bound(ctx.personaId)!==ctx.soulId) throw Error('STALE_VERSION');
    return stage.activatedTick==null;
  }
  function sources(soulId,r,purpose) {
    const b=r.body;
    const sources = r.category==='summary' ? b.sourceEventIds : r.category==='relation' ? [b.eventId]
      : r.category==='commitment' ? [b.source] : r.category==='cognition' && b.sourceEventId ? [b.sourceEventId] : [];
    return sources.every(sourceId=>id(sourceId) && permits(soulId,{origin:r.origin,permissionVersion:r.permissionVersion,category:'history',sourceId},purpose));
  }
  return {bound,header,seal,verify,permits,sources,valid,matches,evidence,activation};
}

// Only projections with a confirmed, sessionless I08 delivery qualify. A
// social event can establish an encounter, not permission to copy its words.
const soulFields = {
  history: 'source version occurredAt observedAt learnedAt importance recallCount lastRecalledAt stabilityDays reachability consolidatedAt category description ageSeconds elapsedSeconds versionGap',
  cognition: 'kind subject value confidence visibility salience evidenceCount lastReinforcedAt targetHint staleHint contradictedAt createdAt updatedAt supersedesId sourceEventId',
  relation: 'peerSoul version eventId evidenceId source polarity dimension uncertain occurredAt recordedAt interpretation clarifiedByVersion clarifiesVersion',
  summary: 'summaryText semanticTags sourceEventIds createdAt',
};
const soulSources = new Set([...stages.keys(), 'resident.departed','resident.arrived','perception.local','presence.moved','item.transferred',
  'item.consumed','object.changed','social.spoken','invitation.changed','intent.changed','plan.changed',
  'environment.applied','environment.expired']);
export function personalDescription(d,source) {
  const result = {};
  for (const key of ['status','action','place','from','to','kind','name','item','portions','portion','stage','progress',
    'total','reasonCode','topic','context','choice','goal','operation','state','decision','revision','held','partial',
    'ambiguous','visibility','self','directed','muffled','uncertain','speaker','target','opened','lit','book','affordance']) {
    if (['string','number','boolean'].includes(typeof d[key])) result[key] = d[key];
  }
  for (const key of ['items','inventory','destinations']) {
    if (Array.isArray(d[key])) result[key] = d[key].filter(v=>typeof v==='string');
  }
  if (source === 'perception.local' && d.scope === 'container') {
    result.scope = 'container';
    if (text(d.container)) result.container = d.container;
  }
  if (Array.isArray(d.actors)) result.actors = d.actors.map(({name})=>({name}));
  if (d.output?.name) result.output = {name:d.output.name};
  if (source==='plan.changed') delete result.goal; // reminder labels can contain an intention's full text
  // Text attached to an action (for example another resident's note)
  // is not the action. Opted-in intention text travels via personal-goals.
  return result;
}

// The planning adapter is constructed separately with this same connection.
// Bind only the command callback, never a global current person or world.
const intentionWriters=new WeakMap();

export function cognition({db,tx,person,worldInstanceId,now,clock,relationPeer,notesLookup,onCognitionChanged,
  soulFor,localFor,soulAuthority,personal}) {
  const soul = soulMemoryPolicy({db,worldInstanceId,person,soulFor,localFor,soulAuthority}, 'cognition');
  // A choice with no new content can preserve an existing transferable
  // intention. Never upgrade the rest of the turn (or copy its sources).
  function choose(c,prior,operation,receiptId) {
    const {body}=prior;
    if (!db.isTransaction || !c.lifeV3 || c.sessionId || isPublicContext(c) || prior.session ||
        !prior.independent || body.category!=='intention' || !['open','suspended'].includes(body.status) ||
        !['withdraw',body.status==='open'?'suspend':'resume'].includes(operation)) throw Error('STALE_VERSION');
    const status=operation==='withdraw'?'withdrawn':operation==='suspend'?'suspended':'open';
    return personal.put(personalContext(c),{...revisionOf(prior),goalChoice:true,owner:false,public:false,tick:clock(),
      body:{...body,status,revision:body.revision+1,detached:true,choice:{operation,receiptId}}});
  }
  function saveIntent(c,intentId,operation,previousScope) {
    const row=db.prepare(`SELECT * FROM intentions WHERE personaId=? AND permissionVersion=? AND intentId=?`)
      .get(c.personaId,c.permissionVersion,intentId);
    if (row?.scope!=='personal' && previousScope!=='personal') return;
    const {text,revision,expiresAt,active,receiptId}=row;
    const tick=clock(),ctx=personalContext(c);
    const status=!active?'withdrawn':active===2?'suspended':expiresAt!=null && expiresAt<=tick?'expired':'open';
    const prior=previousScope==='personal' && personal.list(ctx,'goal',{localGoal:intentId,limit:1})[0];
    const stateOnly=prior?.independent && !prior.session && !c.sessionId && !isPublicContext(c) &&
      ['suspend','resume','withdraw'].includes(operation) && prior.body.text===text && prior.body.revision===revision-1;
    const sources=stateOnly?[]:turnSources(db,c.turnId).filter(r=>r.category!=='goal' || r.sourceId!==intentId || r.origin!==worldInstanceId).map(sourceOf);
    const independent=stateOnly || row.scope==='personal' && !c.sessionId && !isPublicContext(c) &&
      portableSource(c.turnId,c.personaId,c.permissionVersion,c.triggerRef);
    const body=stateOnly ? {...prior.body,status,revision,choice:{operation,receiptId}} :
      {category:'intention',text,revision,expiresAt,status,sourceEventId:row.sourceEventId,choice:{operation,receiptId}};
    const receipt=personal.put(ctx,{category:'goal',sourceId:intentId,tick,independent,owner:false,
      session:c.sessionId ?? '',sources,body,...(stateOnly && {goalChoice:true,expectedRevision:prior.revision})});
    // create/revise also return the private text, even without viewPlan.
    if (c.callId && ['create','revise'].includes(operation)) {
      turnSources(db,c.turnId,[{...receipt,category:'goal',sourceId:intentId,origin:worldInstanceId}]);
    }
    if (independent && !stateOnly) provisional(c,receipt,'goal');
    if (stateOnly) db.prepare('UPDATE soul_turn_grants SET revision=? WHERE turnId=? AND memoryId=?')
      .run(receipt.revision,c.turnId,receipt.memoryId);
  }
  if (personal) intentionWriters.set(db,{saveIntent,choose});
  if (!text(worldInstanceId) || ![tx,person,now].every(fn => typeof fn === 'function')) throw Error('INVALID_SCOPE');
  const setup = () => {
    db.exec(`CREATE TABLE IF NOT EXISTS cognition_history(
    worldInstanceId TEXT NOT NULL, personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
    session TEXT NOT NULL, version INTEGER NOT NULL, eventId TEXT NOT NULL, commitRef TEXT NOT NULL,
    fingerprint TEXT NOT NULL, source TEXT NOT NULL, occurredAt INTEGER NOT NULL, observedAt INTEGER, learnedAt INTEGER NOT NULL,
    observationVersion TEXT, projection TEXT NOT NULL, topic TEXT, choice TEXT, setting TEXT,
    opposesVersion INTEGER, claimKey TEXT, claimValue TEXT,
    PRIMARY KEY(worldInstanceId,personaId,eventId), UNIQUE(worldInstanceId,commitRef),
    UNIQUE(worldInstanceId,personaId,permissionVersion,session,version));
    CREATE TABLE IF NOT EXISTS cognition_soul(
      personaId TEXT NOT NULL,soulId TEXT NOT NULL,origin TEXT NOT NULL,category TEXT NOT NULL,sourceId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,localPermission INTEGER NOT NULL,independent INTEGER NOT NULL,
      atTick INTEGER NOT NULL,atVersion INTEGER NOT NULL,status TEXT NOT NULL,body TEXT,
      PRIMARY KEY(soulId,origin,category,sourceId)) STRICT;
    CREATE INDEX IF NOT EXISTS cognition_soul_home ON cognition_soul(personaId,origin,category,sourceId);
    CREATE INDEX IF NOT EXISTS cognition_soul_lookup ON cognition_soul(personaId,soulId,localPermission,category,status,origin);
    CREATE TABLE IF NOT EXISTS cognition_soul_grants(
      cognitionId TEXT PRIMARY KEY,permissionVersion INTEGER NOT NULL,fingerprint TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS cognition_soul_stages(
      soulId TEXT PRIMARY KEY,personaId TEXT NOT NULL,generation INTEGER NOT NULL,digest TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS cognition_continuity(personaId TEXT PRIMARY KEY,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,previousPermission INTEGER NOT NULL,previousSession TEXT NOT NULL,
      currentSession TEXT NOT NULL,previousPublic TEXT NOT NULL,currentPublic TEXT NOT NULL,approvedDigest TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS cognition_successors(personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,previousPermission INTEGER NOT NULL,previousSession TEXT NOT NULL,
      currentSession TEXT NOT NULL,previousPublic TEXT NOT NULL,currentPublic TEXT NOT NULL,approvedDigest TEXT NOT NULL,
      PRIMARY KEY(personaId,permissionVersion)) STRICT;
    CREATE INDEX IF NOT EXISTS cognition_read_pages ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,version DESC)
      WHERE source IN ('activity.progressed','activity.paused','activity.ended')
        AND json_extract(projection,'$.description.action')='read'
        AND json_extract(projection,'$.description.text') IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_claims ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,claimKey,occurredAt,claimValue);
    CREATE INDEX IF NOT EXISTS cognition_choices ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,choice,version) WHERE topic IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_support_time ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,occurredAt) WHERE choice='support';
    CREATE INDEX IF NOT EXISTS cognition_disputes ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,version) WHERE opposesVersion IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_settings ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,choice,setting,version) WHERE topic IS NOT NULL;
    CREATE TABLE IF NOT EXISTS relationship_evidence(
      worldInstanceId TEXT NOT NULL,
      ownerPersonaId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,
      targetSubjectId TEXT NOT NULL,
      version INTEGER NOT NULL,
      eventId TEXT NOT NULL,
      evidenceId TEXT NOT NULL,
      source TEXT NOT NULL,
      polarity TEXT NOT NULL CHECK(polarity IN ('positive','neutral','negative','uncertain')),
      dimension TEXT NOT NULL CHECK(dimension IN ('trust','familiarity','warmth','caution')),
      uncertain INTEGER NOT NULL CHECK(uncertain IN (0,1)),
      occurredAt INTEGER NOT NULL,
      recordedAt INTEGER NOT NULL,
      interpretation TEXT NOT NULL,
      clarifiedByVersion INTEGER,
      clarifiesVersion INTEGER,
      PRIMARY KEY(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,version),
      UNIQUE(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,eventId,evidenceId)
    );
    CREATE INDEX IF NOT EXISTS rel_subject_time ON relationship_evidence(
      worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,occurredAt DESC,version DESC
    );
    CREATE TABLE IF NOT EXISTS life_habit_controls(
      worldInstanceId TEXT NOT NULL,
      personaId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,
      session TEXT NOT NULL,
      habitKey TEXT NOT NULL,
      revision INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state='stopped'),
      receiptId TEXT NOT NULL,
      stoppedAt INTEGER NOT NULL,
      recordedAt INTEGER NOT NULL,
      PRIMARY KEY(worldInstanceId,personaId,permissionVersion,session,habitKey),
      UNIQUE(worldInstanceId,receiptId)
    );
`);
    const pcSchema = db.prepare(`SELECT sql FROM sqlite_schema WHERE type='table' AND name='persona_cognitions'`).get();
    if (!pcSchema) {
      db.exec(`CREATE TABLE persona_cognitions(
        cognitionId TEXT PRIMARY KEY,
        personaId TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN (
          'self_alias','owner_alias','relation_fact','preference','habit','growth_trait',
          'trait','fact','boundary','relationship_note','wish'
        )),
        subject TEXT NOT NULL,
        value TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 1.0,
        visibility TEXT NOT NULL DEFAULT 'personal' CHECK(visibility IN ('personal','public')),
        sourceEventId TEXT,
        sourceSessionId TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','superseded','retracted','forgotten')),
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        salience REAL NOT NULL DEFAULT 0.8,
        evidenceCount INTEGER NOT NULL DEFAULT 1,
        lastReinforcedAt INTEGER,
        supersedesId TEXT,
        targetHint TEXT,
        contradictedAt INTEGER,
        contradictedByEventId TEXT,
        staleHint INTEGER NOT NULL DEFAULT 0
      ) STRICT;`);
    } else if (!pcSchema.sql?.includes("'wish'") || !pcSchema.sql?.includes("'forgotten'")) {
      const existingCols = new Set(db.prepare(`PRAGMA table_info('persona_cognitions')`).all().map(r => r.name));
      const allCols = [
        ['cognitionId', 'cognitionId'],
        ['personaId', 'personaId'],
        ['kind', 'kind'],
        ['subject', 'subject'],
        ['value', 'value'],
        ['confidence', 'confidence'],
        ['visibility', 'visibility'],
        ['sourceEventId', 'sourceEventId'],
        ['sourceSessionId', 'sourceSessionId'],
        ['status', 'status'],
        ['createdAt', 'createdAt'],
        ['updatedAt', 'updatedAt'],
        ['salience', existingCols.has('salience') ? 'salience' : "CASE WHEN kind IN ('self_alias','owner_alias') THEN 0.95 ELSE 0.80 END"],
        ['evidenceCount', existingCols.has('evidenceCount') ? 'evidenceCount' : '1'],
        ['lastReinforcedAt', existingCols.has('lastReinforcedAt') ? 'lastReinforcedAt' : 'NULL'],
        ['supersedesId', existingCols.has('supersedesId') ? 'supersedesId' : 'NULL'],
        ['targetHint', existingCols.has('targetHint') ? 'targetHint' : 'NULL'],
        ['contradictedAt', existingCols.has('contradictedAt') ? 'contradictedAt' : 'NULL'],
        ['contradictedByEventId', existingCols.has('contradictedByEventId') ? 'contradictedByEventId' : 'NULL'],
        ['staleHint', existingCols.has('staleHint') ? 'staleHint' : '0'],
      ];
      const targetNames = allCols.map(([name]) => name).join(', ');
      const selectExprs = allCols.map(([, expr]) => expr).join(', ');
      db.exec(`DROP TABLE IF EXISTS temp.persona_cognitions_bak;
        CREATE TEMP TABLE persona_cognitions_bak AS
          SELECT ${selectExprs} FROM persona_cognitions ORDER BY rowid ASC;
        DROP TABLE persona_cognitions;
        CREATE TABLE persona_cognitions(
          cognitionId TEXT PRIMARY KEY,
          personaId TEXT NOT NULL,
          kind TEXT NOT NULL CHECK(kind IN (
            'self_alias','owner_alias','relation_fact','preference','habit','growth_trait',
            'trait','fact','boundary','relationship_note','wish'
          )),
          subject TEXT NOT NULL,
          value TEXT NOT NULL,
          confidence REAL NOT NULL DEFAULT 1.0,
          visibility TEXT NOT NULL DEFAULT 'personal' CHECK(visibility IN ('personal','public')),
          sourceEventId TEXT,
          sourceSessionId TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','superseded','retracted','forgotten')),
          createdAt INTEGER NOT NULL,
          updatedAt INTEGER NOT NULL,
          salience REAL NOT NULL DEFAULT 0.8,
          evidenceCount INTEGER NOT NULL DEFAULT 1,
          lastReinforcedAt INTEGER,
          supersedesId TEXT,
          targetHint TEXT,
          contradictedAt INTEGER,
          contradictedByEventId TEXT,
          staleHint INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        INSERT INTO persona_cognitions(${targetNames})
          SELECT * FROM temp.persona_cognitions_bak ORDER BY rowid ASC;
        DROP TABLE temp.persona_cognitions_bak;`);
    } else {
      const existingCols = new Set(db.prepare(`PRAGMA table_info('persona_cognitions')`).all().map(r => r.name));
      const incremental = [
        ['salience', 'REAL NOT NULL DEFAULT 0.8'],
        ['evidenceCount', 'INTEGER NOT NULL DEFAULT 1'],
        ['lastReinforcedAt', 'INTEGER'],
        ['supersedesId', 'TEXT'],
        ['targetHint', 'TEXT'],
        ['contradictedAt', 'INTEGER'],
        ['contradictedByEventId', 'TEXT'],
        ['staleHint', 'INTEGER NOT NULL DEFAULT 0'],
      ];
      for (const [col, def] of incremental) {
        if (!existingCols.has(col)) db.exec(`ALTER TABLE persona_cognitions ADD COLUMN ${col} ${def}`);
      }
    }
    db.exec(`CREATE INDEX IF NOT EXISTS persona_cognitions_active ON persona_cognitions(personaId, status, kind);
      CREATE INDEX IF NOT EXISTS persona_cognitions_salience ON persona_cognitions(personaId, status, salience DESC, updatedAt DESC);`);
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('cognition_history') WHERE name='observedAt'`).get()) {
      db.exec('ALTER TABLE cognition_history ADD COLUMN observedAt INTEGER');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS cognition_observed ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,claimKey,observedAt,claimValue) WHERE observedAt IS NOT NULL`);
    db.exec(`
      CREATE TABLE IF NOT EXISTS cognition_memory_meta(
        worldInstanceId TEXT NOT NULL,
        personaId TEXT NOT NULL,
        eventId TEXT NOT NULL,
        importance REAL NOT NULL DEFAULT 0.5,
        recallCount INTEGER NOT NULL DEFAULT 0,
        lastRecalledAt INTEGER,
        reachability TEXT NOT NULL DEFAULT 'vivid' CHECK(reachability IN ('vivid','faded','archived')),
        consolidatedAt INTEGER,
        ftsIndexed INTEGER NOT NULL DEFAULT 0,
        stabilityDays REAL NOT NULL DEFAULT 7.0,
        lastRecalledWorldAt INTEGER,
        PRIMARY KEY(worldInstanceId,personaId,eventId)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS cognition_meta_decay ON cognition_memory_meta(
        worldInstanceId,personaId,reachability,importance,recallCount
      );
      CREATE TABLE IF NOT EXISTS memory_associations(
        worldInstanceId TEXT NOT NULL,
        personaId TEXT NOT NULL,
        fromEventId TEXT NOT NULL,
        toEventId TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        PRIMARY KEY(worldInstanceId,personaId,fromEventId,toEventId,relation)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS cognition_summaries(
        summaryId TEXT PRIMARY KEY,
        worldInstanceId TEXT NOT NULL,
        personaId TEXT NOT NULL,
        permissionVersion INTEGER NOT NULL,
        session TEXT NOT NULL,
        sleepActivityId TEXT NOT NULL,
        summaryText TEXT NOT NULL,
        semanticTags TEXT NOT NULL,
        sourceEventIds TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        ftsIndexed INTEGER NOT NULL DEFAULT 0,
        UNIQUE(worldInstanceId,personaId,sleepActivityId,session)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS cognition_summaries_scope ON cognition_summaries(
        worldInstanceId,personaId,permissionVersion,session,createdAt DESC
      );
      CREATE TABLE IF NOT EXISTS cognition_sleep_jobs(
        worldInstanceId TEXT NOT NULL,
        personaId TEXT NOT NULL,
        sleepActivityId TEXT NOT NULL,
        permissionVersion INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('running','completed','degraded','NEEDS_ATTENTION')),
        reason TEXT,
        scopesTotal INTEGER NOT NULL DEFAULT 0,
        scopesCompleted INTEGER NOT NULL DEFAULT 0,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        PRIMARY KEY(worldInstanceId,personaId,sleepActivityId)
      ) STRICT;
      CREATE VIRTUAL TABLE IF NOT EXISTS cognition_fts USING fts5(
        tokens,
        worldInstanceId UNINDEXED,
        personaId UNINDEXED,
        permissionVersion UNINDEXED,
        session UNINDEXED,
        eventId UNINDEXED,
        category UNINDEXED,
        tokenize='unicode61'
      );
    `);
    const stageCols = new Set(db.prepare('PRAGMA table_info(cognition_soul_stages)').all().map(r=>r.name));
    if (!stageCols.has('transferId')) db.exec('ALTER TABLE cognition_soul_stages ADD COLUMN transferId TEXT');
    if (!stageCols.has('stagedTick')) db.exec('ALTER TABLE cognition_soul_stages ADD COLUMN stagedTick INTEGER');
    if (!stageCols.has('activatedTick')) db.exec('ALTER TABLE cognition_soul_stages ADD COLUMN activatedTick INTEGER');
    if (!db.prepare('PRAGMA table_info(cognition_soul)').all().some(r=>r.name==='authority')) {
      db.exec('ALTER TABLE cognition_soul ADD COLUMN authority TEXT');
    }
    if (!db.prepare('PRAGMA table_info(cognition_soul_grants)').all().some(r=>r.name==='turnId')) {
      db.exec('ALTER TABLE cognition_soul_grants ADD COLUMN turnId TEXT');
    }
    db.exec(`UPDATE persona_cognitions
      SET lastReinforcedAt = coalesce(updatedAt, createdAt),
          salience = CASE WHEN kind IN ('self_alias','owner_alias') THEN 0.95 ELSE 0.80 END
      WHERE lastReinforcedAt IS NULL;`);
    const metaCols = new Set(db.prepare("PRAGMA table_info('cognition_memory_meta')").all().map(r => r.name));
    if (!metaCols.has('ftsIndexed')) {
      db.exec('ALTER TABLE cognition_memory_meta ADD COLUMN ftsIndexed INTEGER NOT NULL DEFAULT 0');
    }
    if (!metaCols.has('stabilityDays')) {
      db.exec('ALTER TABLE cognition_memory_meta ADD COLUMN stabilityDays REAL NOT NULL DEFAULT 7.0');
    }
    if (!metaCols.has('lastRecalledWorldAt')) {
      db.exec('ALTER TABLE cognition_memory_meta ADD COLUMN lastRecalledWorldAt INTEGER');
    }
    db.exec(`UPDATE cognition_memory_meta
      SET stabilityDays = CASE
        WHEN importance >= 0.80 THEN 30.0
        WHEN importance >= 0.65 THEN 14.0
        WHEN importance >= 0.45 THEN 7.0
        ELSE 2.0
      END
      WHERE stabilityDays = 7.0 AND (importance < 0.45 OR importance >= 0.65);`);
    db.exec('CREATE INDEX IF NOT EXISTS cognition_meta_fts ON cognition_memory_meta(worldInstanceId, ftsIndexed)');
    if (!db.prepare("SELECT 1 FROM pragma_table_info('cognition_summaries') WHERE name='ftsIndexed'").get()) {
      db.exec('ALTER TABLE cognition_summaries ADD COLUMN ftsIndexed INTEGER NOT NULL DEFAULT 0');
    }
    db.exec('CREATE INDEX IF NOT EXISTS cognition_summaries_fts ON cognition_summaries(worldInstanceId, ftsIndexed)');
    if (hasTable('intentions')) {
      db.exec(`CREATE TABLE IF NOT EXISTS intent_continuations(
        intentId TEXT PRIMARY KEY REFERENCES intentions(intentId),
        personaId TEXT NOT NULL,
        continuationCount INTEGER NOT NULL DEFAULT 0,
        lastContinuedAt INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS intent_cont_persona ON intent_continuations(personaId, lastContinuedAt);`);
    }
  };
  let connectionReadOnly = false;
  const isReadOnlyError = err => /readonly/i.test(String(err?.message ?? ''));
  const isReadOnlyDb = () => {
    if (connectionReadOnly) return true;
    try { return !!db.prepare('PRAGMA query_only').get()?.query_only; } catch { return true; }
  };
  const hasTable = name => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  const hasFtsTable = () => hasTable('cognition_fts');
  const metaHasBionicCols = () => {
    if (!hasTable('cognition_memory_meta')) return false;
    const cols = new Set(db.prepare("PRAGMA table_info('cognition_memory_meta')").all().map(r => r.name));
    return cols.has('stabilityDays') && cols.has('lastRecalledWorldAt');
  };
  function resolveWorldRefSec(personaId, fallbackSec = 0) {
    if (typeof clock === 'function') {
      const clk = clock();
      if (Number.isFinite(clk) && clk > 0) return clk;
    }
    let maxHist = 0;
    if (personaId && hasTable('cognition_history')) {
      const row = db.prepare('SELECT max(occurredAt) m FROM cognition_history WHERE worldInstanceId=? AND personaId=?')
        .get(worldInstanceId, personaId);
      if (Number.isFinite(row?.m) && row.m > 0) maxHist = row.m;
    }
    const fb = Number.isFinite(fallbackSec) && fallbackSec > 0 ? fallbackSec : 0;
    return Math.max(fb, maxHist);
  }
  if (!isReadOnlyDb()) {
    try {
      if (db.isTransaction) setup();
      else tx(setup);
    } catch (err) {
      if (isReadOnlyError(err)) connectionReadOnly = true;
      else throw err;
    }
  }
  const scope = 'worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?';
  const binding = (c,key) => [worldInstanceId,c.personaId,c.permissionVersion,key];
  function authorized(c) {
    if (!c || !id(c.personaId) || !time(c.permissionVersion) || !c.permissionVersion ||
        (c.subjectId !== undefined && c.subjectId !== c.personaId) ||
        (c.subjectKind !== undefined && c.subjectKind !== 'persona')) return false;
    const p = person(c.personaId);
    return !!p?.enabled && (p.personaId === undefined || p.personaId === c.personaId) && p.permissionVersion === c.permissionVersion &&
      (c.runtimeGeneration === undefined || p.runtimeGeneration === c.runtimeGeneration);
  }

  // Residence time is independent of either world's absolute clock. Keep
  // the original occurrence time as evidence; use separate elapsed anchors.
  const personalVersion = (personaId,permissionVersion) => db.prepare(`SELECT coalesce(max(version),0) v
    FROM cognition_history WHERE ${scope}`).get(worldInstanceId,personaId,permissionVersion,'').v;
  function advanceAge(row,body,tick,version) {
    const seconds = Math.max(0,tick-row.atTick);
    return {ageSeconds:body.ageSeconds+seconds,elapsedSeconds:body.elapsedSeconds+seconds,
      versionGap:body.versionGap+Math.max(0,version-row.atVersion)};
  }
  const homeAnchor = soulFor && hasTable('cognition_soul') && db.prepare(`SELECT body,atTick,atVersion
    FROM cognition_soul WHERE personaId=? AND origin=? AND category='history' AND sourceId=?`);
  function ageAtHome(personaId,row,tick,version) {
    if (!homeAnchor || row.session) return;
    const anchor = homeAnchor.get(personaId,worldInstanceId,row.eventId);
    if (!anchor) return;
    Object.assign(row,advanceAge(anchor,JSON.parse(anchor.body),tick,version ?? anchor.atVersion));
    if (row.lastRecalledWorldAt != null) row.elapsedSeconds = Math.max(0,tick-row.lastRecalledWorldAt);
  }
  function personalReader(c) {
    if (!soulFor || !c?.permissionVersion || !authorized(c) || !isResident(db,c.personaId) ||
        isPublicContext(c) || session(c)!=='' ||
        (c.worldInstanceId !== undefined && c.worldInstanceId!==worldInstanceId)) return null;
    const key = soul.bound(c.personaId);
    if (!key || (c.soulId && c.soulId!==key)) return null;
    if (db.prepare('SELECT 1 FROM cognition_soul_stages WHERE soulId=? AND activatedTick IS NULL').get(key)) return null;
    return key;
  }
  // No foreign payload is put into the local chat/FTS corpus. The scoped
  // SQLite index first yields provenance only, then authorized rows can be
  // searched. There is no durable second copy of searchable private text.
  function foreignRows(c,category,purpose) {
    const soulId = soulFor && hasTable('cognition_soul') && personalReader(c);
    if (!soulId) return [];
    const keys = db.prepare(`SELECT rowid,origin,category,sourceId,permissionVersion,independent,atTick,atVersion,authority
      FROM cognition_soul WHERE personaId=? AND soulId=? AND localPermission=? AND category=?
      AND status='active' AND origin<>?`).all(c.personaId,soulId,c.permissionVersion,category,worldInstanceId);
    const read = db.prepare(`SELECT body FROM cognition_soul WHERE rowid=? AND soulId=? AND status='active'`);
    return keys.filter(r=>r.independent || soul.permits(soulId,r,purpose))
      .map(r=>({...r,body:JSON.parse(read.get(r.rowid,soulId).body)}))
      .filter(r=>soul.sources(soulId,r,purpose));
  }
  const independentKinds = new Set(['self_alias','preference','habit','growth_trait','trait','wish','boundary']);

  // I11 owner only. The caller establishes viewer scope. Never add this projection
  // to model context, recall, or the manager's view of a resident.
  function growthProjection({personaId,permissionVersion,origin,tab,before=0,limit=20,independentOnly=false}={}) {
    const empty={rows:[],nextBefore:null};
    if (!id(origin) || origin===worldInstanceId || !['profile','relations','growth'].includes(tab) ||
        !time(before) || !time(limit) || !limit || limit>64 || !time(before+2*limit)) return empty;
    const soulId=personalReader({personaId,permissionVersion});
    if (!soulId) return empty;
    const stage=db.prepare('SELECT * FROM cognition_soul_stages WHERE soulId=? AND personaId=?').get(soulId,personaId);
    if (!stage || !id(stage.transferId) || !time(stage.generation) || !stage.generation || !text(stage.digest,128) ||
        !time(stage.stagedTick) || !time(stage.activatedTick) || stage.activatedTick<stage.stagedTick) return empty;
    if (hasTable('town_presence') && !db.prepare(`SELECT 1 FROM town_presence WHERE personaId=? AND soulId=?
      AND generation=? AND state='PRESENT'`).get(personaId,soulId,stage.generation)) return empty;

    const category=tab==='growth'?'summary':'cognition';
    const date=category==='summary'?'$.createdAt':'$.updatedAt';
    // Offset counts candidates consumed, including withdrawals. A run of denials
    // may yield a short page with a continuation, never an unbounded source scan.
    const candidates=db.prepare(`SELECT origin,category,sourceId,permissionVersion,independent,authority,body
      FROM cognition_soul WHERE personaId=? AND soulId=? AND localPermission=? AND category=? AND status='active'
      AND origin=? AND atTick=? AND json_valid(body) AND authority IS NOT NULL
      ${independentOnly?'AND independent=1':''}
      ${tab==='relations'?"AND json_extract(body,'$.kind') IN ('relation_fact','relationship_note')":''}
      ORDER BY json_extract(body,?) DESC,sourceId LIMIT ? OFFSET ?`)
      .all(personaId,soulId,permissionVersion,category,origin,stage.stagedTick,date,2*limit+1,before);
    const rows=[];
    let used=0;
    for (const r of candidates) {
      if (used===2*limit || rows.length===limit) break;
      used++;
      try {
        const b=JSON.parse(r.body);
        if (!object(b) || !id(r.sourceId) || !time(r.permissionVersion) || !r.permissionVersion ||
            Object.keys(b).some(k=>!soulFields[category].split(' ').includes(k)) ||
            JSON.parse(r.authority)?.proof!==soul.evidence(category,b).proof || !time(b.createdAt)) continue;
        let row;
        if (category==='summary') {
          const {createdAt,summaryText,semanticTags,sourceEventIds}=b;
          if (r.independent!==0 || !text(summaryText,1024) || !Array.isArray(semanticTags) || semanticTags.length>16 ||
              !semanticTags.every(tag=>text(tag,64)) || !Array.isArray(sourceEventIds) || !sourceEventIds.length ||
              sourceEventIds.length>24 || !sourceEventIds.every(id)) continue;
          row={createdAt,summaryText,semanticTags};
        } else {
          const {kind,subject,value,salience,visibility,updatedAt,sourceEventId}=b;
          if (!COGNITION_KINDS.includes(kind) || !text(subject,128) || !text(value,512) || visibility!=='personal' ||
              !Number.isFinite(salience) || salience<0 || salience>1 || !time(updatedAt) ||
              !(sourceEventId===null || id(sourceEventId)) ||
              (r.independent!==0 && !(r.independent===1 && sourceEventId===null && independentKinds.has(kind)))) continue;
          row={kind,subject,value,salience,visibility,updatedAt};
        }
        if (!r.independent && (!soul.permits(soulId,r,'growth') || !soul.sources(soulId,{...r,body:b},'growth'))) continue;
        rows.push(row);
      } catch { /* Malformed proof or legacy body cannot authorize this candidate. */ }
    }
    return {rows,nextBefore:used<candidates.length?before+used:null};
  }
  const grantFingerprint = r => digest([r.personaId,r.kind,r.subject,r.value,r.targetHint,r.visibility,r.sourceEventId,r.sourceSessionId]);
  const relationGrant = (owner,peer,version,pv) => 'relation:'+digest([owner,peer,version,pv]);
  function portableSource(turnId,personaId,pv,wakeId) {
    if (!portableTurn(db,turnId)) return false;
    const source=db.prepare(`SELECT s.wakeId FROM stimuli s JOIN turns t USING(wakeId)
      WHERE t.turnId=? AND s.personaId=? AND s.permissionVersion=?`).get(turnId,personaId,pv);
    return !!source && (wakeId===undefined || source.wakeId===wakeId);
  }
  // Recognize only the old producer's exact key. Never infer authorship from text.
  function legacyContact(personaId,pv,peer,eventId,evidenceId) {
    return evidenceId===digest(['auto-co-presence',worldInstanceId,personaId,pv,peer,eventId]);
  }
  function relationSource(personaId,pv,peer,eventId,evidenceId,turnId) {
    return !!turnId && !legacyContact(personaId,pv,peer,eventId,evidenceId) && portableSource(turnId,personaId,pv);
  }
  function grantRelation(c,peer,version,eventId,evidenceId,prior) {
    if (personal) {
      const peerSoul=soul.bound(peer);
      const row=db.prepare(`SELECT * FROM relationship_evidence WHERE worldInstanceId=? AND ownerPersonaId=?
        AND permissionVersion=? AND targetSubjectId=? AND version=?`).get(...binding(c,peer),version);
      const independent=!c.sessionId && !isPublicContext(c) && relationSource(c.personaId,c.permissionVersion,peer,eventId,evidenceId,c.turnId);
      const ctx=personalContext(c);
      const sources=[eventId];
      if (prior) {
        personal.put(ctx,{...revisionOf(prior),body:{...prior.body,clarifiedByVersion:version},tick:clock()});
        sources.push(sourceOf(prior));
      }
      const sourceId=digest([peerSoul,version]);
      const receipt=personal.put(ctx,{category:'relation',sourceId,expectedRevision:0,body:relationBody(row,peerSoul),
        tick:clock(),sources,independent,session:c.sessionId ?? ''});
      // The SDK keeps the actor's own tool arguments in its conversation.
      if (c.callId) turnSources(db,c.turnId,[{...receipt,category:'relation',sourceId,origin:worldInstanceId}]);
      return;
    }
    if (!soulFor || session(c)!=='' || isPublicContext(c) ||
        !relationSource(c.personaId,c.permissionVersion,peer,eventId,evidenceId,c.turnId)) return;
    db.prepare('INSERT INTO cognition_soul_grants(cognitionId,permissionVersion,fingerprint,turnId) VALUES(?,?,?,?)')
      .run(relationGrant(c.personaId,peer,version,c.permissionVersion),c.permissionVersion,digest([eventId,evidenceId]),c.turnId??null);
  }
  function grantNewCognition(c,before) {
    if (!soulFor || session(c)!=='' || isPublicContext(c) || !c.triggerRef ||
        !portableSource(c.turnId,c.personaId,c.permissionVersion,c.triggerRef)) return;
    // This grant is provisional: a subsequent read can still close the turn.
    const rows = db.prepare(`SELECT * FROM persona_cognitions WHERE rowid>? AND personaId=? AND sourceEventId=?
      AND sourceSessionId IS NULL AND visibility='personal' AND status='active'`).all(before,c.personaId,c.triggerRef);
    for (const r of rows) {
      if (r.supersedesId && !r.supersedesId.startsWith('soul:')) {
        const previous = db.prepare(`SELECT turnId FROM cognition_soul_grants
          WHERE cognitionId=? AND permissionVersion=?`).get(r.supersedesId,c.permissionVersion);
        if (!portableTurn(db,previous?.turnId)) continue;
      }
      db.prepare('INSERT INTO cognition_soul_grants(cognitionId,permissionVersion,fingerprint,turnId) VALUES(?,?,?,?)')
        .run(r.cognitionId,c.permissionVersion,grantFingerprint(r),c.turnId);
    }
  }
  // Reuse the same frozen-delivery proof for export and single-record
  // revalidation. A recheck starts from (world,persona,event) and never
  // follows soulAuthority back through the host or requires current presence.
  const episodeProof = `FROM cognition_history h JOIN cognition_memory_meta m USING(worldInstanceId,personaId,eventId)
      JOIN facts f USING(eventId) JOIN fact_scope s USING(eventId)
      JOIN inbox i ON i.commitRef=h.commitRef AND i.eventId=h.eventId AND i.recipientRef=h.personaId
      JOIN outbox o ON o.eventId=i.eventId AND o.consumerId=i.consumerId AND o.recipientRef=i.recipientRef AND o.purpose=i.purpose
      JOIN experiences x ON x.commitRef=i.commitRef AND x.personaId=h.personaId AND x.permissionVersion=h.permissionVersion
      WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=''
        AND s.sessionId='' AND s.bindingVersion=0 AND f.schemaVersion=1 AND f.kind=h.source
        AND f.occurredAt=h.occurredAt AND i.filtered=0 AND i.cursor=f.seq AND o.permissionVersion=h.permissionVersion
        AND o.state='confirmed' AND o.consumerId='personal' AND o.purpose='memory'
        AND x.source=h.source AND x.description=o.payload`;
  let readEpisode;
  function episode(personaId,pv,eventId,derived=false) {
    if (!id(eventId)) return null;
    readEpisode ??= db.prepare(`SELECT h.eventId,h.commitRef,h.fingerprint,h.source,h.version,h.occurredAt,h.observedAt,
      h.learnedAt,h.projection,o.payload ${episodeProof} AND h.eventId=?`);
    const row = readEpisode.get(worldInstanceId,personaId,pv,eventId);
    if (!row || !soulSources.has(row.source)) return null;
    const d = JSON.parse(row.payload);
    const {commitRef,source,occurredAt,projection} = row;
    if (digest([worldInstanceId,personaId,pv,'',eventId,commitRef,source,occurredAt,d])!==row.fingerprint) return null;
    const original = project(source,d,occurredAt,observationEvidence({personaId,eventId,source,occurredAt,permissionVersion:pv},d));
    if (original.claim) { delete original.claim.value; delete original.claim.scopeKey; }
    if (digest(original)!==digest(JSON.parse(projection)) || (derived && !derivable(source,original.description))) return null;
    return {...row,category:original.category,description:personalDescription(original.description,source)};
  }
  const derivable = (source,d) => !d.text && !['social.spoken','invitation.changed','plan.changed','intent.changed'].includes(source);
  // The original UNIQUE key includes evidenceId. Keep the first key verbatim;
  // '#' cannot occur in a receipt id. The suffix is local storage only.
  const receiptEvidence=key=>key.split('#',1)[0];
  function relationBody(r,peerSoul) {
    const {version,eventId,evidenceId,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,
      clarifiedByVersion,clarifiesVersion} = r;
    return {peerSoul,version,eventId,evidenceId:receiptEvidence(evidenceId),source,polarity,dimension,uncertain,occurredAt,recordedAt,
      interpretation,clarifiedByVersion,clarifiesVersion};
  }
  function restrictedSummary(summaryId) {
    return !!db.prepare(`SELECT 1 FROM cognition_soul_grants WHERE cognitionId=? AND fingerprint='restricted'`)
      .get('summary:'+summaryId);
  }
  function permitsSoul(personaId,pv,request) {
    try {
      if (!soul.valid(personaId,pv,request)) return false;
      const {category,sourceId,peerSoul,version} = request;
      if (category==='history') return soul.matches(request,episode(personaId,pv,sourceId,request.purpose==='growth'));
      if (category==='summary') {
        const row = db.prepare(`SELECT summaryText,semanticTags,sourceEventIds,createdAt FROM cognition_summaries
          WHERE summaryId=? AND ${scope}`).get(sourceId,worldInstanceId,personaId,pv,'');
        if (!row || restrictedSummary(sourceId)) return false;
        const events = JSON.parse(row.sourceEventIds);
        return Array.isArray(events) && events.length>0 && events.length<=24 &&
          events.every(e=>episode(personaId,pv,e,true)) &&
          soul.matches(request,{...row,sourceEventIds:events,semanticTags:JSON.parse(row.semanticTags)});
      }
      if (category==='cognition') {
        const row = db.prepare(`SELECT p.*,g.fingerprint,g.turnId FROM persona_cognitions p LEFT JOIN cognition_soul_grants g
          ON g.cognitionId=p.cognitionId AND g.permissionVersion=? WHERE p.cognitionId=? AND p.personaId=?
          AND p.status='active' AND p.visibility='personal' AND p.sourceSessionId IS NULL`).get(pv,sourceId,personaId);
        if (!row || row.fingerprint==='restricted') return false;
        if (row.fingerprint===grantFingerprint(row)) {
          if (!row.sourceEventId || !portableSource(row.turnId,personaId,pv,row.sourceEventId)) return false;
          row.sourceEventId=null;
        } else if (!episode(personaId,pv,row.sourceEventId,true)) return false;
        return soul.matches(request,row);
      }
      if (category!=='relation' || !id(peerSoul) || !time(version) || version<1 || digest([peerSoul,version])!==sourceId) return false;
      const peer = localFor(peerSoul);
      if (!id(peer) || peer===personaId || soul.bound(peer)!==peerSoul) return false;
      const row = db.prepare(`SELECT r.*,g.fingerprint,g.turnId FROM relationship_evidence r JOIN cognition_soul_grants g
        ON g.cognitionId=? AND g.permissionVersion=r.permissionVersion WHERE r.worldInstanceId=? AND r.ownerPersonaId=?
        AND r.permissionVersion=? AND r.targetSubjectId=? AND r.version=?`)
        .get(relationGrant(personaId,peer,version,pv),worldInstanceId,personaId,pv,peer,version);
      if (!row || row.fingerprint!==digest([row.eventId,row.evidenceId]) || relationPeer?.(row.eventId,personaId)!==peer) return false;
      if (!relationSource(personaId,pv,peer,row.eventId,row.evidenceId,row.turnId)) return false;
      const origin = episode(personaId,pv,row.eventId);
      return !!origin && origin.source===row.source && origin.occurredAt===row.occurredAt && soul.matches(request,relationBody(row,peerSoul));
    } catch { return false; }
  }
  function localEpisodes(ctx,permissionVersion,latest,derivedSources) {
    const episodes = new Map();
    if (!hasTable('facts')) return episodes;
    const rows = db.prepare(`SELECT h.eventId,h.source,h.version,h.occurredAt,h.observedAt,h.learnedAt,h.projection,
        m.importance,m.recallCount,m.lastRecalledAt,m.lastRecalledWorldAt,m.stabilityDays,m.reachability,m.consolidatedAt
        ${episodeProof} AND f.seq<=? ORDER BY h.version`).all(worldInstanceId,ctx.personaId,permissionVersion,ctx.seq);
    for (const row of rows) {
      if (!soulSources.has(row.source)) continue;
      const {category,description} = JSON.parse(row.projection);
      if (derivable(row.source,description)) derivedSources.add(row.eventId);
      ageAtHome(ctx.personaId,row,ctx.sourceTick,latest);
      const {eventId,projection,lastRecalledWorldAt,...fields} = row;
      const body = {...fields,category,description:personalDescription(description,row.source),
        ageSeconds:row.ageSeconds ?? Math.max(0,ctx.sourceTick-row.occurredAt),
        elapsedSeconds:row.elapsedSeconds ?? Math.max(0,ctx.sourceTick-Math.max(row.occurredAt,lastRecalledWorldAt ?? 0)),
        versionGap:row.versionGap ?? Math.max(0,latest-row.version)};
      body.reachability = effectiveReachability(body,ctx.sourceTick);
      episodes.set(eventId,body);
    }
    return episodes;
  }
  function soulSnapshot(ctx) {
    soul.header(ctx,false);
    const {personaId,soulId,sourceTick} = ctx;
    const {permissionVersion} = person(personaId);
    const latest = personalVersion(personaId,permissionVersion);
    const records = [];
    const add = (category,sourceId,body,status='active',independent=false) => {
      const record = {origin:worldInstanceId,category,sourceId,permissionVersion,independent,status,body};
      if (status!=='active' || (soul.permits(soulId,record,'transfer') && soul.sources(soulId,record,'transfer'))) records.push(record);
    };
    const derivedSources = new Set();
    const episodes = localEpisodes(ctx,permissionVersion,latest,derivedSources);
    for (const [eventId,body] of episodes) add('history',eventId,body);
    const eligible = eventId => derivedSources.has(eventId);
    for (const r of db.prepare(`SELECT summaryId,summaryText,semanticTags,sourceEventIds,createdAt
        FROM cognition_summaries WHERE ${scope} ORDER BY rowid`).all(worldInstanceId,personaId,permissionVersion,'')) {
      const events = JSON.parse(r.sourceEventIds);
      if (events.length && events.every(eligible) && !restrictedSummary(r.summaryId)) add('summary',r.summaryId,{summaryText:r.summaryText,
        semanticTags:JSON.parse(r.semanticTags),sourceEventIds:events,createdAt:r.createdAt});
    }
    const local = db.prepare(`SELECT p.*,g.fingerprint,g.turnId FROM persona_cognitions p LEFT JOIN cognition_soul_grants g
      ON p.cognitionId=g.cognitionId AND g.permissionVersion=?
      WHERE p.personaId=? AND p.sourceSessionId IS NULL AND p.visibility='personal' ORDER BY p.rowid`)
      .all(permissionVersion,personaId);
    for (const r of local) {
      if (r.fingerprint==='restricted') continue;
      const sessionless = r.fingerprint===grantFingerprint(r) && !!r.sourceEventId &&
        portableSource(r.turnId,personaId,permissionVersion,r.sourceEventId);
      if (!sessionless && !eligible(r.sourceEventId)) continue;
      const independent = sessionless && independentKinds.has(r.kind);
      const {kind,subject,value,confidence,visibility,salience,evidenceCount,lastReinforcedAt,targetHint,
        staleHint,contradictedAt,createdAt,updatedAt,supersedesId} = r;
      const body = {kind,subject,value,confidence,visibility,salience,evidenceCount,lastReinforcedAt,targetHint,
        staleHint,contradictedAt,createdAt,updatedAt,supersedesId,sourceEventId:sessionless?null:r.sourceEventId};
      add('cognition',r.cognitionId,r.status==='active'?body:null,r.status,independent);
    }
    for (const r of db.prepare(`SELECT * FROM relationship_evidence WHERE worldInstanceId=? AND ownerPersonaId=?
      AND permissionVersion=? ORDER BY rowid`).all(worldInstanceId,personaId,permissionVersion)) {
      if (!episodes.has(r.eventId) || relationPeer?.(r.eventId,personaId)!==r.targetSubjectId) continue;
      // The supporting interaction may be public even when the impression
      // itself was formed during a private conversation.
      const grant=db.prepare(`SELECT turnId FROM cognition_soul_grants WHERE cognitionId=? AND permissionVersion=? AND fingerprint=?`)
        .get(relationGrant(personaId,r.targetSubjectId,r.version,permissionVersion),permissionVersion,digest([r.eventId,r.evidenceId]));
      if (!grant || !relationSource(personaId,permissionVersion,r.targetSubjectId,r.eventId,r.evidenceId,grant.turnId)) continue;
      const peerSoul = soul.bound(r.targetSubjectId);
      if (!peerSoul || peerSoul===soulId) continue;
      add('relation',digest([peerSoul,r.version]),relationBody(r,peerSoul));
    }
    // Forward by the *original* key. Never re-export an inaccessible body,
    // but continue to propagate non-content tombstones, including on return.
    const read = db.prepare('SELECT body FROM cognition_soul WHERE rowid=? AND soulId=?');
    const prior = db.prepare(`SELECT rowid,localPermission,origin,category,sourceId,permissionVersion,independent,status,atTick,atVersion,authority
      FROM cognition_soul WHERE personaId=? AND soulId=? AND origin<>? ORDER BY rowid`)
      .all(personaId,soulId,worldInstanceId);
    for (const r of prior) {
      if (r.status==='active' && (r.localPermission!==permissionVersion ||
          (!r.independent && !soul.permits(soulId,r,'transfer')))) continue;
      const {origin,category,sourceId,status} = r;
      const body = JSON.parse(read.get(r.rowid,soulId).body);
      if (body && !soul.sources(soulId,{...r,body},'transfer')) continue;
      if (category==='history') Object.assign(body,advanceAge(r,body,sourceTick,latest));
      records.push({origin,category,sourceId,permissionVersion:r.permissionVersion,independent:!!r.independent,status,body});
    }
    return soul.seal(ctx,records);
  }

  function stageSoul(ctx,data) {
    const {personaId,soulId,tick,generation} = ctx;
    const previous = db.prepare('SELECT * FROM cognition_soul_stages WHERE soulId=?').get(soulId);
    if (!soul.verify(ctx,data,previous)) return;
    const {permissionVersion} = person(personaId);
    const latest = personalVersion(personaId,permissionVersion);
    // Remove stale mirrors, never local history. A new residence generation
    // is a complete snapshot, not a merge ordered by incomparable ticks.
    db.prepare('DELETE FROM cognition_soul WHERE soulId=? AND origin<>?').run(soulId,worldInstanceId);
    const save = db.prepare(`INSERT INTO cognition_soul VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(soulId,origin,category,sourceId) DO UPDATE SET body=excluded.body,atTick=excluded.atTick,
      atVersion=excluded.atVersion,localPermission=excluded.localPermission`);
    const restore = db.prepare(`UPDATE cognition_memory_meta SET recallCount=?,lastRecalledAt=?,lastRecalledWorldAt=NULL,
        stabilityDays=?,reachability=? WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
    for (const r of data.records.toSorted((a,b)=>Number(a.status==='active')-Number(b.status==='active'))) {
      const {origin,category,sourceId,body,status,independent} = r;
      if (!['history','summary','cognition','relation'].includes(category) || typeof independent!=='boolean' ||
          !COGNITION_STATUSES.includes(status) || (category!=='cognition' && (independent || status!=='active')) ||
          (status==='active' ? !object(body) : body!==null)) throw Error('INVALID_ARGUMENT');
      if (body && Object.keys(body).some(key=>!soulFields[category].split(' ').includes(key))) throw Error('INVALID_ARGUMENT');
      if (category==='summary' && (!Array.isArray(body.sourceEventIds) || !body.sourceEventIds.length ||
          !Array.isArray(body.semanticTags) || !body.semanticTags.every(tag=>text(tag,64)))) throw Error('INVALID_ARGUMENT');
      if (category==='relation' && (!id(body.peerSoul) || !id(body.eventId) || !REL_DIMENSIONS.includes(body.dimension) ||
          !REL_POLARITIES.includes(body.polarity))) throw Error('INVALID_ARGUMENT');
      if (category==='history' && (!soulSources.has(body.source) || ![body.ageSeconds,body.elapsedSeconds,body.versionGap].every(time) ||
          digest(body.description)!==digest(personalDescription(body.description,body.source)))) throw Error('INVALID_ARGUMENT');
      if (category==='cognition' && body && (body.visibility!=='personal' || !COGNITION_KINDS.includes(body.kind) ||
          !text(body.value,512) || body.sourceSessionId!=null)) throw Error('INVALID_ARGUMENT');
      let stored = body;
      if (origin===worldInstanceId) {
        if (category==='cognition' && status!=='active') {
          db.prepare(`UPDATE persona_cognitions SET status=? WHERE personaId=? AND cognitionId=? AND status='active'
            AND sourceSessionId IS NULL AND visibility='personal'`).run(status,personaId,sourceId);
        }
        if (category==='cognition' && body && r.permissionVersion===permissionVersion) {
          // Reinforcement can update strength, but cannot overwrite a local
          // correction or revive a row that is no longer active.
          db.prepare(`UPDATE persona_cognitions SET evidenceCount=?,salience=?,lastReinforcedAt=?,updatedAt=?
            WHERE personaId=? AND cognitionId=? AND status='active' AND subject=? AND value=? AND evidenceCount<?
            AND sourceSessionId IS NULL AND visibility='personal'`).run(body.evidenceCount,body.salience,body.lastReinforcedAt,
              body.updatedAt,personaId,sourceId,body.subject,body.value,body.evidenceCount);
        }
        if (category!=='history' || r.permissionVersion!==permissionVersion) continue;
        const proof = db.prepare(`SELECT 1 FROM cognition_history WHERE ${scope} AND eventId=? AND source=? AND occurredAt=?`)
          .get(worldInstanceId,personaId,permissionVersion,'',sourceId,body.source,body.occurredAt);
        if (!proof) throw Error('CONFLICT');
        restore.run(body.recallCount,body.lastRecalledAt,body.stabilityDays,body.reachability,worldInstanceId,personaId,sourceId);
        stored = {ageSeconds:body.ageSeconds,elapsedSeconds:body.elapsedSeconds,versionGap:body.versionGap};
      } else if (status==='active' && ((!independent || origin===ctx.fromWorld) && !soul.permits(soulId,r,'transfer') ||
          !soul.sources(soulId,r,'transfer'))) continue;
      save.run(personaId,soulId,origin,category,sourceId,r.permissionVersion,permissionVersion,+independent,
        tick,latest,status,body===null?null:JSON.stringify(stored),origin===worldInstanceId?null:JSON.stringify(soul.evidence(category,body)));
    }
    db.prepare(`INSERT INTO cognition_soul_stages VALUES(?,?,?,?,?,?,NULL) ON CONFLICT(soulId) DO UPDATE SET
      generation=excluded.generation,digest=excluded.digest,transferId=excluded.transferId,
      stagedTick=excluded.stagedTick,activatedTick=NULL`).run(soulId,personaId,generation,data.digest,ctx.transferId,tick);
  }

  function activateSoul(ctx) {
    const {personaId,soulId,tick} = ctx;
    const stage = db.prepare('SELECT * FROM cognition_soul_stages WHERE soulId=?').get(soulId);
    if (!soul.activation(ctx,stage)) return;
    // Anchor once in ARRIVED, not on asynchronous delivery of an arrival
    // notice. Waiting and redelivery must never consume or reset lived age.
    const pv = person(personaId).permissionVersion;
    db.prepare(`UPDATE cognition_soul SET atTick=?,atVersion=? WHERE soulId=? AND personaId=?
      AND category='history' AND localPermission=? AND atTick=?`)
      .run(tick,personalVersion(personaId,pv),soulId,personaId,pv,stage.stagedTick);
    if (db.prepare(`UPDATE cognition_soul_stages SET activatedTick=? WHERE soulId=? AND transferId=?
      AND generation=? AND activatedTick IS NULL`).run(tick,soulId,ctx.transferId,ctx.generation).changes!==1) throw Error('STALE_VERSION');
  }

  function observationEvidence(e, d) {
    if (e.source !== 'perception.local') return null;
    const table = db.prepare(`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_observations'`).get();
    requireEvidence(!!table);
    const row = db.prepare(`SELECT scopeKey,ambiguous,partial,observedAt FROM world_observations
      WHERE receiptId=? AND personaId=?`).get(e.eventId, e.personaId);
    requireEvidence(!!row && text(row.scopeKey, 512) && [0,1].includes(row.ambiguous) &&
      [0,1].includes(row.partial) && time(row.observedAt) && row.observedAt === d.observedAt);
    const legacyHere = d.status === 'inspected' && d.kind === 'place' && d.scope === 'local' && !Object.hasOwn(d,'name');
    if (legacyHere || d.scope === 'container' || ['facility','sight'].includes(d.kind)) {
      // Recheck the frozen I08 view on ingest and when rebuilding a transfer snapshot.
      requireEvidence(e.occurredAt === row.observedAt && !row.ambiguous && row.partial === +!!d.partial &&
        db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_calls'").get());
      const call = db.prepare('SELECT origin,response FROM world_calls WHERE receipt_id=?').get(e.eventId);
      requireEvidence(call);
      const origin = JSON.parse(call.origin), response = JSON.parse(call.response);
      requireEvidence(origin?.worldInstanceId === worldInstanceId && origin.personaId === e.personaId &&
        origin.permissionVersion === e.permissionVersion && origin.name === (d.scope === 'container' ? 'observe' : 'inspect') &&
        response?.receiptId === e.eventId && response.callId === origin.callId && object(response.visible));
      // Old current-place inspect serialized exactly six fields. Compare before stripping refs.
      if (legacyHere) {
        requireEvidence(id(origin.callId) && d.source === 'world' && Object.keys(d).length === 6 &&
          digest(response.visible) === digest(d));
      }
      const frozen = JSON.parse(JSON.stringify(response.visible, (k,v) => /Ref$/.test(k) ? undefined : v));
      requireEvidence(digest(frozen) === digest(d));
    }
    return {legacyHere, scopeKey:row.scopeKey, ambiguous:Boolean(row.ambiguous), partial:Boolean(row.partial), observedAt:row.observedAt};
  }

  function ingest(e) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!authorized(e) || (e.worldInstanceId !== undefined && e.worldInstanceId !== worldInstanceId) ||
        (e.purpose !== undefined && e.purpose !== 'memory')) throw Error('FORBIDDEN');
    const {eventId,commitRef,source,occurredAt,description:d} = e;
    requireEvidence(id(eventId) && id(commitRef) && time(occurredAt) && object(d));
    const key = session(e,d);
    requireEvidence(key !== null && (source !== 'message.received' || key));
    const params = binding(e,key);
    const fingerprint = digest([...params,eventId,commitRef,source,occurredAt,d]);
    const old = db.prepare(`SELECT fingerprint FROM cognition_history WHERE worldInstanceId=? AND
      personaId=? AND eventId=?`).get(worldInstanceId,e.personaId,eventId) ??
      db.prepare(`SELECT fingerprint FROM cognition_history WHERE worldInstanceId=? AND commitRef=?`).get(worldInstanceId,commitRef);
    if (old) {
      if (old.fingerprint !== fingerprint) throw Error('CONFLICT');
      return;
    }
    const observation = observationEvidence(e,d);
    const projection = project(source,d,occurredAt,observation);
    // The positional comparison keys must describe the exact actors and order
    // actually returned. Compare allowlisted projections, since I08 drops refs.
    if (observation && (d.actors || d.kind === 'actor') &&
        db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_calls'").get()) {
      const receipt = db.prepare('SELECT response FROM world_calls WHERE receipt_id=?').get(eventId);
      const original = receipt && JSON.parse(receipt.response).visible;
      requireEvidence(original?.version === d.version && digest(perception(original,occurredAt,observation)) === digest(projection));
    }
    const {topic,choice,context} = projection.description;
    const learnedAt = now();
    requireEvidence(time(learnedAt));
    const {version} = db.prepare(`SELECT coalesce(max(version),0)+1 version FROM cognition_history WHERE ${scope}`).get(...params);
    const setting = context ? normalize(context) : null;
    // Pin an opposing example at ingestion. Later sample selection cannot
    // erase a contradiction in a third, less recently visited setting.
    const opposite = choice === 'support' ? 'counter' : choice === 'counter' ? 'support' : null;
    const opposed = opposite && db.prepare(`SELECT version FROM cognition_history
      WHERE ${scope} AND topic=? AND choice=? AND setting=? ORDER BY version DESC LIMIT 1`)
      .get(...params,topic,opposite,setting);
    const {claim} = projection;
    const claimValue = claim ? digest(claim.value) : null;
    const claimKey = claim ? digest([claim.scopeKey,claim.attribute]) : null;
    if (claim) {
      delete claim.value; // already present in the visible description
      delete claim.scopeKey; // private comparison scope never enters a projection/model input
    }
    db.prepare(`INSERT INTO cognition_history(worldInstanceId,personaId,permissionVersion,session,version,eventId,
      commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,
      opposesVersion,claimKey,claimValue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...params,version,eventId,
      commitRef,fingerprint,source,occurredAt,observation?.observedAt ?? null,learnedAt,projection.category === 'direct' ? d.version : null,
      JSON.stringify(projection),topic ?? null,choice ?? null,setting,opposed?.version ?? null,
      claimKey,claimValue);
    if (personal) {
      const tick=clock?.() ?? occurredAt;
      const importance=computeImportance(source,projection);
      const ageSeconds=Math.max(0,tick-occurredAt);
      const independent=!key && soulSources.has(source);
      const body={source,version,occurredAt,observedAt:observation?.observedAt ?? null,learnedAt,
        category:projection.category,description:personalDescription(projection.description,source),
        importance,recallCount:0,lastRecalledAt:null,stabilityDays:computeStabilityDays(importance),
        consolidatedAt:null,reachability:'vivid',ageSeconds,elapsedSeconds:ageSeconds,versionGap:0};
      if (['activity.progressed','activity.paused','activity.ended'].includes(source) && hasTable('mat_effects')) {
        const fact=db.prepare(`SELECT f.streamId FROM facts f JOIN mat_effects b ON ${activityFactMatch}
          WHERE f.eventId=? AND f.kind=?`).get(eventId,source);
        if (fact) body.activityGroup=digest([worldInstanceId,fact.streamId]);
      }
      personal.put(personalContext(e),{category:'history',sourceId:eventId,body,tick,independent,
        session:e.sessionId ?? d.sessionId ?? '',delivery:e.delivery});
    } else {
      indexHistoryEntry({ personaId: e.personaId, permissionVersion: e.permissionVersion, session: key, version, eventId, source, occurredAt, projection });
      reconcileContradictedFacts(e,d,eventId,occurredAt);
    }
    // I08 contact is already indexed by social_event_peers + this recipient’s
    // cognition_history (eventId, personaId). Only a separate choice interprets it.
  }

  function extractSuccessTargetsForContradiction(source, d) {
    if (!object(d)) return [];
    const isObjectSuccess = source === 'object.changed' && d.status === 'committed' && ['put', 'open', 'use'].includes(d.action);
    const isActivitySuccess = source === 'activity.ended' && d.status === 'completed';
    if (!isObjectSuccess && !isActivitySuccess) return [];
    const rawNames = [
      d.destination,
      d.container?.name,
      d.object,
      d.target,
      d.name,
      d.item,
      d.output?.name,
      ...(isActivitySuccess ? [d.topic, d.goal] : []),
    ];
    if (isObjectSuccess && d.action === 'put' && !d.destination && !d.container?.name && !d.object && hasTable('world_calls')) {
      try {
        const wc = db.prepare('SELECT response FROM world_calls WHERE receipt_id=?').get(d.receiptId ?? '');
        const vis = wc ? JSON.parse(wc.response)?.visible : null;
        if (vis?.container?.name) rawNames.push(vis.container.name);
        if (vis?.destination) rawNames.push(vis.destination);
      } catch {}
    }
    const out = new Set();
    for (const raw of rawNames) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const norm = normalize(trimmed);
      if (norm.length >= 2) out.add(norm);
      const unbracketed = normalize(trimmed.replace(/[《》「」]/g, '').trim());
      if (unbracketed.length >= 2) out.add(unbracketed);
    }
    return [...out];
  }

  function reconcileContradictedFacts(e, d, eventId, occurredAt) {
    if (isReadOnlyDb() || !hasTable('persona_cognitions')) return;
    const targets = extractSuccessTargetsForContradiction(e.source, d);
    if (!targets.length) return;
    const cols = new Set(db.prepare("PRAGMA table_info('persona_cognitions')").all().map(r => r.name));
    if (!cols.has('contradictedAt') || !cols.has('contradictedByEventId') || !cols.has('staleHint')) return;
    const activeFacts = db.prepare(`SELECT cognitionId, subject, value, salience, contradictedByEventId
      FROM persona_cognitions WHERE personaId=? AND status='active' AND kind='fact'`).all(e.personaId);
    if (!activeFacts.length) return;
    const contradictedTs = time(occurredAt) ? occurredAt : now();
    const updStmt = db.prepare(`UPDATE persona_cognitions
      SET salience=?, contradictedAt=?, contradictedByEventId=?, staleHint=1
      WHERE cognitionId=? AND personaId=? AND status='active' AND kind='fact'`);
    for (const row of activeFacts) {
      if (row.contradictedByEventId === eventId) continue;
      const hay = normalize(`${row.subject} ${row.value}`);
      if (!targets.some(t => hay.includes(t))) continue;
      if (!STALE_FACT_FAULT_WORDS.some(w => hay.includes(w))) continue;
      const curSalience = typeof row.salience === 'number' && Number.isFinite(row.salience) ? row.salience : 0.8;
      const nextSalience = Number(Math.max(0.2, curSalience - 0.25).toFixed(4));
      updStmt.run(nextSalience, contradictedTs, eventId, row.cognitionId, e.personaId);
    }
  }

  function linkAssociations({ personaId, permissionVersion, session: sessionKeyValue, version, eventId, occurredAt, projection }) {
    const mine = extractEventFeatures(projection);
    const neighbors = db.prepare(`SELECT eventId, occurredAt, projection FROM cognition_history
      WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND version<?
      ORDER BY version DESC LIMIT 24`).all(worldInstanceId, personaId, permissionVersion, sessionKeyValue, version);
    if (!neighbors.length) return 0;
    const insertEdge = db.prepare(`INSERT OR IGNORE INTO memory_associations(
      worldInstanceId, personaId, fromEventId, toEventId, relation, weight
    ) VALUES(?,?,?,?,?,?)`);
    let added = 0;
    for (const other of neighbors) {
      let otherProj;
      try { otherProj = JSON.parse(other.projection); } catch { continue; }
      const theirs = extractEventFeatures(otherProj);
      const edges = [];
      const dt = Math.abs(occurredAt - other.occurredAt);
      if (dt <= 600) edges.push(['same_time_window', Number(Math.max(0.4, 1 - (dt / 600) * 0.5).toFixed(4))]);
      if (setsIntersect(mine.places, theirs.places)) edges.push(['same_place', 0.9]);
      if (setsIntersect(mine.actors, theirs.actors)) edges.push(['same_actor', 0.85]);
      if (setsIntersect(mine.topics, theirs.topics)) edges.push(['same_topic', 0.8]);
      for (const [relation, weight] of edges) {
        added += insertEdge.run(worldInstanceId, personaId, eventId, other.eventId, relation, weight).changes;
        added += insertEdge.run(worldInstanceId, personaId, other.eventId, eventId, relation, weight).changes;
      }
    }
    return added;
  }

  function applyDecay({ personaId, permissionVersion, session: sessionKeyValue, latestVersion, latestOccurredAt }) {
    if (isReadOnlyDb() || !hasTable('cognition_memory_meta') || !hasTable('cognition_history')) return;
    if (!metaHasBionicCols()) return;
    const refSec = Math.max(
      resolveWorldRefSec(personaId, latestOccurredAt || 0),
      Number.isFinite(latestOccurredAt) ? latestOccurredAt : 0,
    );
    const sel = db.prepare(`SELECT m.eventId, m.importance, m.recallCount, m.reachability, m.consolidatedAt,
        m.stabilityDays, m.lastRecalledWorldAt, h.version, h.occurredAt
      FROM cognition_memory_meta m
      JOIN cognition_history h
        ON h.worldInstanceId=m.worldInstanceId AND h.personaId=m.personaId AND h.eventId=m.eventId
      WHERE m.worldInstanceId=? AND m.personaId=?
        AND h.permissionVersion=? AND h.session=?
        AND m.reachability IN ('vivid','faded')
        AND (
          (m.reachability='vivid' AND (
            (? - max(h.occurredAt, coalesce(m.lastRecalledWorldAt, 0))) >= 79000 * max(CASE WHEN m.consolidatedAt IS NOT NULL AND m.importance >= 0.85 THEN 45.0 ELSE 1.0 END, CASE WHEN m.stabilityDays IS NULL OR m.stabilityDays <= 0 THEN 2.0 ELSE m.stabilityDays END)
            OR (m.importance < 0.45 AND m.recallCount = 0 AND (? - h.version) >= 80)
          ))
          OR
          (m.reachability='faded' AND (
            (? - max(h.occurredAt, coalesce(m.lastRecalledWorldAt, 0))) >= 183000 * max(CASE WHEN m.consolidatedAt IS NOT NULL AND m.importance >= 0.85 THEN 45.0 ELSE 1.0 END, CASE WHEN m.stabilityDays IS NULL OR m.stabilityDays <= 0 THEN 2.0 ELSE m.stabilityDays END)
            OR (m.importance < 0.45 AND m.recallCount = 0 AND (? - h.version) >= 300)
          ))
        )
      ORDER BY h.version DESC
      LIMIT 512`);
    const upd = db.prepare(`UPDATE cognition_memory_meta SET reachability=?
      WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
    for (let batch = 0; batch < 16; batch++) {
      const rows = sel.all(
        worldInstanceId, personaId, permissionVersion, sessionKeyValue,
        refSec, latestVersion ?? 0, refSec, latestVersion ?? 0,
      );
      if (!rows.length) break;
      let changed = 0;
      for (const row of rows) {
        if (!sessionKeyValue) ageAtHome(personaId,row,refSec,latestVersion);
        const next = effectiveReachability(row, refSec, latestVersion);
        if (REACHABILITY_RANK[next] > REACHABILITY_RANK[row.reachability]) {
          upd.run(next, worldInstanceId, personaId, row.eventId);
          changed++;
        }
      }
      if (rows.length < 512 || changed === 0) break;
    }
  }

  function indexHistoryEntry({ personaId, permissionVersion, session: sessionKeyValue, version, eventId, source, occurredAt, projection }) {
    const importance = computeImportance(source, projection);
    const stabilityDays = computeStabilityDays(importance);
    const existingMeta = db.prepare(`SELECT ftsIndexed FROM cognition_memory_meta
      WHERE worldInstanceId=? AND personaId=? AND eventId=?`).get(worldInstanceId, personaId, eventId);
    const tokens = ftsTokenizeText(descriptionHaystack(projection.description));
    const hasFts = hasFtsTable();
    const ftsTouched = Boolean(hasFts && (tokens || existingMeta?.ftsIndexed === 1));
    if (hasFts && existingMeta?.ftsIndexed === 1) {
      db.prepare('DELETE FROM cognition_fts WHERE worldInstanceId=? AND personaId=? AND eventId=?')
        .run(worldInstanceId, personaId, eventId);
    }
    if (tokens && hasFts) {
      db.prepare(`INSERT INTO cognition_fts(tokens, worldInstanceId, personaId, permissionVersion, session, eventId, category)
        VALUES(?,?,?,?,?,?,?)`).run(tokens, worldInstanceId, personaId, permissionVersion, sessionKeyValue, eventId, projection.category);
    }
    if (ftsTouched) db.exec("INSERT INTO cognition_fts(cognition_fts) VALUES('flush')");
    const ftsDone = hasFts ? 1 : 0;
    if (!existingMeta) {
      db.prepare(`INSERT OR IGNORE INTO cognition_memory_meta(
        worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
      ) VALUES(?,?,?,?,0,NULL,'vivid',NULL,?,?,NULL)`).run(worldInstanceId, personaId, eventId, importance, ftsDone, stabilityDays);
    } else if (existingMeta.ftsIndexed !== ftsDone) {
      db.prepare(`UPDATE cognition_memory_meta SET ftsIndexed=?
        WHERE worldInstanceId=? AND personaId=? AND eventId=?`).run(ftsDone, worldInstanceId, personaId, eventId);
    }
    linkAssociations({ personaId, permissionVersion, session: sessionKeyValue, version, eventId, occurredAt, projection });
    applyDecay({ personaId, permissionVersion, session: sessionKeyValue, latestVersion: version, latestOccurredAt: occurredAt });
  }

  function indexSummaryEntry(row) {
    if (!hasFtsTable()) return false;
    let tags = [];
    try { tags = JSON.parse(row.semanticTags); } catch {}
    const tokens = ftsTokenizeText([row.summaryText, ...(Array.isArray(tags) ? tags : [])].join(' '));
    const ftsEventId = 'summary:' + row.summaryId;
    const existing = db.prepare('SELECT ftsIndexed FROM cognition_summaries WHERE summaryId=?').get(row.summaryId);
    const hadFtsRow = existing?.ftsIndexed === 1 || Boolean(
      db.prepare('SELECT 1 FROM cognition_fts WHERE worldInstanceId=? AND personaId=? AND eventId=? LIMIT 1')
        .get(worldInstanceId, row.personaId, ftsEventId)
    );
    const ftsTouched = Boolean(tokens || hadFtsRow);
    if (hadFtsRow) {
      db.prepare('DELETE FROM cognition_fts WHERE worldInstanceId=? AND personaId=? AND eventId=?')
        .run(worldInstanceId, row.personaId, ftsEventId);
    }
    if (tokens) {
      db.prepare(`INSERT INTO cognition_fts(tokens, worldInstanceId, personaId, permissionVersion, session, eventId, category)
        VALUES(?,?,?,?,?,?,?)`).run(tokens, worldInstanceId, row.personaId, row.permissionVersion, row.session, ftsEventId, 'summary');
    }
    if (ftsTouched) db.exec("INSERT INTO cognition_fts(cognition_fts) VALUES('flush')");
    db.prepare('UPDATE cognition_summaries SET ftsIndexed=1 WHERE summaryId=?').run(row.summaryId);
    return Boolean(tokens);
  }

  function reindexSummary(summaryId) {
    if (!id(summaryId)) throw Error('INVALID_ARGUMENT');
    if (isReadOnlyDb() || !hasTable('cognition_summaries')) return false;
    return write(() => {
      const row = db.prepare('SELECT * FROM cognition_summaries WHERE summaryId=? AND worldInstanceId=?')
        .get(summaryId, worldInstanceId);
      if (!row) return false;
      if (containsToolProtocol(row.summaryText)) throw Error('INVALID_ARGUMENT');
      let tags = [];
      try { tags = JSON.parse(row.semanticTags); } catch {}
      if (Array.isArray(tags) && tags.some(t => typeof t === 'string' && containsToolProtocol(t))) {
        throw Error('INVALID_ARGUMENT');
      }
      indexSummaryEntry(row);
      return true;
    });
  }

  function editSummary(input) {
    if (personal) throw Error('FORBIDDEN');
    return write(() => {
      if (!object(input)) throw Error('INVALID_ARGUMENT');
      const { summaryId, personaId, summaryText, semanticTags } = input;
      if (!id(summaryId) || !id(personaId)) throw Error('INVALID_ARGUMENT');
      if (!person(personaId)?.enabled) throw Error('FORBIDDEN');
      if ((!personal || summaryText!==undefined) && (!text(summaryText, personal?512:1024) || containsToolProtocol(summaryText))) throw Error('INVALID_ARGUMENT');
      let hasExplicitTags = false;
      const cleanTags = [];
      if (semanticTags !== undefined) {
        hasExplicitTags = true;
        if (!Array.isArray(semanticTags) || semanticTags.length > 16) throw Error('INVALID_ARGUMENT');
        const tagSeen = new Set();
        for (const tag of semanticTags) {
          if (!text(tag, 64) || containsToolProtocol(tag)) throw Error('INVALID_ARGUMENT');
          const ct = tag.trim();
          const nt = normalize(ct);
          if (!tagSeen.has(nt)) {
            tagSeen.add(nt);
            cleanTags.push(ct);
          }
        }
      }
      if (isReadOnlyDb()) throw Error('CAPABILITY_UNAVAILABLE');
      if (!hasTable('cognition_summaries')) throw Error('NOT_AVAILABLE');
      const row = db.prepare('SELECT * FROM cognition_summaries WHERE summaryId=? AND worldInstanceId=? AND personaId=?')
        .get(summaryId, worldInstanceId, personaId);
      if (!row) throw Error('NOT_AVAILABLE');
      const cleanSummary = summaryText?.trim();
      let nextTags = cleanTags;
      let nextTagsJson;
      if (hasExplicitTags) {
        nextTagsJson = JSON.stringify(nextTags);
      } else {
        nextTags = [];
        try {
          const parsed = JSON.parse(row.semanticTags);
          if (Array.isArray(parsed)) {
            for (const tag of parsed) {
              if (typeof tag === 'string') {
                if (containsToolProtocol(tag)) throw Error('INVALID_ARGUMENT');
                if (tag.trim()) nextTags.push(tag.trim());
              }
            }
          }
        } catch (err) {
          if (err?.message === 'INVALID_ARGUMENT') throw err;
        }
        nextTagsJson = typeof row.semanticTags === 'string' ? row.semanticTags : JSON.stringify(nextTags);
      }
      const upd = db.prepare(`UPDATE cognition_summaries SET summaryText=?, semanticTags=?
        WHERE summaryId=? AND worldInstanceId=? AND personaId=?`)
        .run(cleanSummary, nextTagsJson, summaryId, worldInstanceId, personaId);
      if (upd.changes !== 1) throw Error('NOT_AVAILABLE');
      indexSummaryEntry({ ...row, summaryText: cleanSummary, semanticTags: nextTagsJson });
      return { summaryId: row.summaryId, summaryText: cleanSummary, semanticTags: nextTags };
    });
  }

  function rebuildIndex(targetPersonaId = null) {
    if (targetPersonaId !== null && targetPersonaId !== undefined && !id(targetPersonaId)) {
      throw Error('INVALID_ARGUMENT');
    }
    if (isReadOnlyDb()) return { indexedHistory: 0, indexedSummaries: 0, metaAdded: 0, associationsAdded: 0 };
    const runBatch = fn => db.isTransaction ? fn() : tx(fn);
    try {
      runBatch(() => {
        db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS cognition_fts USING fts5(
          tokens, worldInstanceId UNINDEXED, personaId UNINDEXED, permissionVersion UNINDEXED,
          session UNINDEXED, eventId UNINDEXED, category UNINDEXED, tokenize='unicode61'
        )`);
      });
      const pidFilter = targetPersonaId ? 'AND h.personaId=?' : '';
      const pidArgs = targetPersonaId ? [worldInstanceId, targetPersonaId] : [worldInstanceId];
      const ftsPidFilter = targetPersonaId ? 'AND personaId=?' : '';

      const existingFts = new Set();
      for (const r of db.prepare(`SELECT personaId, eventId FROM cognition_fts WHERE worldInstanceId=? ${ftsPidFilter}`).all(...pidArgs)) {
        existingFts.add(r.personaId + '\0' + r.eventId);
      }

      let metaAdded = 0, indexedHistory = 0, indexedSummaries = 0, associationsAdded = 0;
      const touchedScopes = new Map();
      const step1Linked = new Set();

      // 1. Backfill missing cognition_memory_meta + memory_associations in batches using rowid cursor
      let lastMetaRowid = 0;
      while (true) {
        const batch = runBatch(() => {
          const rows = db.prepare(`SELECT h.rowid AS _rowid, h.personaId, h.permissionVersion, h.session, h.version, h.eventId, h.source, h.occurredAt, h.projection
            FROM cognition_history h
            WHERE h.worldInstanceId=? ${pidFilter}
              AND h.rowid > ?
              AND NOT EXISTS(
                SELECT 1 FROM cognition_memory_meta m
                WHERE m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
              )
            ORDER BY h.rowid ASC LIMIT 200`).all(...pidArgs, lastMetaRowid);
          if (!rows.length) return 0;
          lastMetaRowid = rows.at(-1)._rowid;
          const insMeta = db.prepare(`INSERT OR IGNORE INTO cognition_memory_meta(
            worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
          ) VALUES(?,?,?,?,0,NULL,'vivid',NULL,0,?,NULL)`);
          for (const r of rows) {
            let proj;
            try { proj = JSON.parse(r.projection); } catch { continue; }
            const imp = computeImportance(r.source, proj);
            metaAdded += insMeta.run(worldInstanceId, r.personaId, r.eventId, imp, computeStabilityDays(imp)).changes;
            associationsAdded += linkAssociations({
              personaId: r.personaId, permissionVersion: r.permissionVersion, session: r.session,
              version: r.version, eventId: r.eventId, occurredAt: r.occurredAt, projection: proj,
            });
            step1Linked.add(r.personaId + '\0' + r.eventId);
            const sk = JSON.stringify([r.personaId, r.permissionVersion, r.session]);
            const prev = touchedScopes.get(sk);
            if (!prev || r.version > prev.latestVersion) {
              touchedScopes.set(sk, { personaId: r.personaId, permissionVersion: r.permissionVersion, session: r.session, latestVersion: r.version, latestOccurredAt: r.occurredAt });
            }
          }
          return rows.length;
        });
        if (batch < 200) break;
      }

      // 2. Backfill missing cognition_fts entries for cognition_history in batches using rowid cursor
      let lastHistRowid = 0;
      while (true) {
        const batch = runBatch(() => {
          const rows = db.prepare(`SELECT h.rowid AS _rowid, h.personaId, h.permissionVersion, h.session, h.version, h.eventId, h.source, h.occurredAt, h.projection,
              coalesce(m.ftsIndexed, 0) AS ftsIndexed
            FROM cognition_history h
            LEFT JOIN cognition_memory_meta m
              ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
            WHERE h.worldInstanceId=? ${pidFilter}
              AND h.rowid > ?
            ORDER BY h.rowid ASC LIMIT 200`).all(...pidArgs, lastHistRowid);
          if (!rows.length) return 0;
          lastHistRowid = rows.at(-1)._rowid;
          const insFts = db.prepare(`INSERT INTO cognition_fts(tokens, worldInstanceId, personaId, permissionVersion, session, eventId, category)
            VALUES(?,?,?,?,?,?,?)`);
          const markIndexed = db.prepare(`UPDATE cognition_memory_meta SET ftsIndexed=1
            WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
          for (const r of rows) {
            const key = r.personaId + '\0' + r.eventId;
            if (existingFts.has(key)) {
              if (r.ftsIndexed !== 1) markIndexed.run(worldInstanceId, r.personaId, r.eventId);
              continue;
            }
            let proj;
            try { proj = JSON.parse(r.projection); } catch { continue; }
            const tokens = ftsTokenizeText(descriptionHaystack(proj.description));
            if (tokens) {
              insFts.run(tokens, worldInstanceId, r.personaId, r.permissionVersion, r.session, r.eventId, proj.category);
              existingFts.add(key);
              indexedHistory++;
            }
            if (r.ftsIndexed !== 1) markIndexed.run(worldInstanceId, r.personaId, r.eventId);
            if (!step1Linked.has(key) && r.ftsIndexed !== 1) {
              associationsAdded += linkAssociations({
                personaId: r.personaId, permissionVersion: r.permissionVersion, session: r.session,
                version: r.version, eventId: r.eventId, occurredAt: r.occurredAt, projection: proj,
              });
              const sk = JSON.stringify([r.personaId, r.permissionVersion, r.session]);
              const prev = touchedScopes.get(sk);
              if (!prev || r.version > prev.latestVersion) {
                touchedScopes.set(sk, { personaId: r.personaId, permissionVersion: r.permissionVersion, session: r.session, latestVersion: r.version, latestOccurredAt: r.occurredAt });
              }
            }
          }
          db.exec("INSERT INTO cognition_fts(cognition_fts) VALUES('flush')");
          return rows.length;
        });
        if (batch < 200) break;
      }

      // 3. Backfill missing cognition_fts entries for cognition_summaries in batches using rowid cursor
      const sumPidFilter = targetPersonaId ? 'AND s.personaId=?' : '';
      let lastSumRowid = 0;
      while (true) {
        const batch = runBatch(() => {
          const rows = db.prepare(`SELECT s.*, s.rowid AS _rowid FROM cognition_summaries s
            WHERE s.worldInstanceId=? ${sumPidFilter}
              AND s.rowid > ?
            ORDER BY s.rowid ASC LIMIT 200`).all(...pidArgs, lastSumRowid);
          if (!rows.length) return 0;
          lastSumRowid = rows.at(-1)._rowid;
          const insFts = db.prepare(`INSERT INTO cognition_fts(tokens, worldInstanceId, personaId, permissionVersion, session, eventId, category)
            VALUES(?,?,?,?,?,?,?)`);
          const markSumIndexed = db.prepare('UPDATE cognition_summaries SET ftsIndexed=1 WHERE summaryId=?');
          for (const s of rows) {
            const ftsEventId = 'summary:' + s.summaryId;
            const key = s.personaId + '\0' + ftsEventId;
            if (existingFts.has(key)) {
              if (s.ftsIndexed !== 1) markSumIndexed.run(s.summaryId);
              continue;
            }
            let tags = [];
            try { tags = JSON.parse(s.semanticTags); } catch {}
            const tokens = ftsTokenizeText([s.summaryText, ...(Array.isArray(tags) ? tags : [])].join(' '));
            if (tokens) {
              insFts.run(tokens, worldInstanceId, s.personaId, s.permissionVersion, s.session, ftsEventId, 'summary');
              existingFts.add(key);
              indexedSummaries++;
            }
            if (s.ftsIndexed !== 1) markSumIndexed.run(s.summaryId);
          }
          db.exec("INSERT INTO cognition_fts(cognition_fts) VALUES('flush')");
          return rows.length;
        });
        if (batch < 200) break;
      }

      if (touchedScopes.size) {
        runBatch(() => {
          for (const info of touchedScopes.values()) applyDecay(info);
        });
      }

      return { indexedHistory, indexedSummaries, metaAdded, associationsAdded };
    } catch (err) {
      if (isReadOnlyError(err)) {
        connectionReadOnly = true;
        return { indexedHistory: 0, indexedSummaries: 0, metaAdded: 0, associationsAdded: 0 };
      }
      throw err;
    }
  }

  if (!isReadOnlyDb()) {
    const needsRebuild = Boolean(
      db.prepare(`SELECT 1 FROM cognition_history h
        WHERE h.worldInstanceId=?
          AND NOT EXISTS(
            SELECT 1 FROM cognition_memory_meta m
            WHERE m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
          )
        LIMIT 1`).get(worldInstanceId) ||
      db.prepare('SELECT 1 FROM cognition_memory_meta WHERE worldInstanceId=? AND ftsIndexed=0 LIMIT 1').get(worldInstanceId) ||
      db.prepare('SELECT 1 FROM cognition_summaries WHERE worldInstanceId=? AND ftsIndexed=0 LIMIT 1').get(worldInstanceId) ||
      (
        (db.prepare('SELECT 1 FROM cognition_history WHERE worldInstanceId=? LIMIT 1').get(worldInstanceId) ||
         db.prepare('SELECT 1 FROM cognition_summaries WHERE worldInstanceId=? LIMIT 1').get(worldInstanceId)) &&
        !db.prepare('SELECT 1 FROM cognition_fts WHERE worldInstanceId=? LIMIT 1').get(worldInstanceId)
      )
    );
    if (needsRebuild) rebuildIndex();
  }

  // A long run of choices in one setting cannot create or erase support
  // from a different setting. Both lookups have a fixed bound.
  function directConflict(params,topic,before=Number.MAX_SAFE_INTEGER) {
    return db.prepare(`SELECT setting FROM cognition_history WHERE ${scope} AND topic=? AND version<?
      AND opposesVersion IS NOT NULL ORDER BY version DESC LIMIT 1`).get(...params,topic,before);
  }
  function habitControl(params,topic) {
    const habitKey=digest(['life-habit',habitPolicy.version,...params,normalize(topic)]);
    const control=hasTable('life_habit_controls')
      ? db.prepare(`SELECT revision,stoppedAt FROM life_habit_controls WHERE
        worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND habitKey=?`)
        .get(...params,habitKey)
      : null;
    return {habitKey,control};
  }
  function habitDecision(params,topic,control,conflict,latestAt) {
    // Only positive evidence can refresh support. Neither display truncation
    // nor the time of a cancellation may erase an earlier conflict.
    const lastSupportAt=db.prepare(`SELECT max(occurredAt) at FROM cognition_history
      WHERE ${scope} AND topic=? AND choice='support' AND version<?`)
      .get(...params,topic,control?.revision??Number.MAX_SAFE_INTEGER).at;
    const reference=clock?.();
    const asOf=Math.max(time(reference)?reference:0,latestAt,lastSupportAt),age=asOf-lastSupportAt;
    const freshness=age>=habitPolicy.stopAfterSec?'inactive':age>=habitPolicy.decayAfterSec?'decaying':'current';
    const state=control?'stopped':freshness!=='current'?freshness:conflict?'disputed':'candidate';
    return {state,decay:{asOf,lastEvidenceAt:latestAt,lastSupportAt,state:freshness}};
  }
  function preference(params, topic) {
    const query = `SELECT version,source,occurredAt,setting,projection FROM cognition_history
      WHERE ${scope} AND topic=? AND choice=?`;
    const latest = (choice,setting) => db.prepare(`${query} AND setting=? ORDER BY version DESC LIMIT 1`)
      .get(...params,topic,choice,setting);
    const first = db.prepare(`${query} ORDER BY version DESC LIMIT 1`).get(...params,topic,'support');
    if (!first) return null;
    const disputed = directConflict(params,topic);
    const other = disputed && disputed.setting !== first.setting ? disputed :
      db.prepare(`${query} AND setting>? ORDER BY setting LIMIT 1`).get(...params,topic,'support',first.setting)
      ?? db.prepare(`${query} AND setting<? ORDER BY setting DESC LIMIT 1`).get(...params,topic,'support',first.setting);
    if (!other) return null;
    const support = [first,latest('support',other.setting)];
    const counter = db.prepare(`${query} ORDER BY version DESC LIMIT ?`).all(...params,topic,'counter',policy.examples);
    // Keep a directly conflicting sample in view even after other refusals.
    const conflict = disputed && latest('counter',disputed.setting);
    if (conflict && !counter.some(c => c.version === conflict.version)) counter[counter.length-1] = conflict;
    function example({version,source,occurredAt,projection}) {
      const {context,status,conditions} = JSON.parse(projection).description;
      return {version,source,occurredAt,context,status,conditions};
    }
    const {control}=habitControl(params,topic);
    const {state}=habitDecision(params,topic,control,conflict,Math.max(...[...support,...counter].map(e=>e.occurredAt)));
    return {topic,policyVersion:policy.version,version:Math.max(first.version,counter[0]?.version ?? 0),
      state,support:support.map(example),counter:counter.map(example)};
  }

  // Compare two indexed endpoints. A delayed observation must still be
  // corrected even if a newer snapshot has left the lexical search window.
  // At equal observation times different values are disputed, never ordered
  // by ingestion time or by the opaque observation version.
  function latestView(params, key) {
    if (!key) return null;
    const last = db.prepare(`SELECT observedAt,claimValue FROM cognition_history
      WHERE ${scope} AND claimKey=? AND observedAt IS NOT NULL ORDER BY observedAt DESC,claimValue DESC LIMIT 1`).get(...params,key);
    if (!last) return null;
    const first = db.prepare(`SELECT claimValue FROM cognition_history
      WHERE ${scope} AND claimKey=? AND observedAt=? ORDER BY claimValue LIMIT 1`).get(...params,key,last.observedAt);
    return {observedAt:last.observedAt,disputed:first.claimValue !== last.claimValue};
  }

  // One scene may contain several independent observations. Its item claim
  // cannot revise a person, and an omitted person supplies no contrary evidence.
  // Compare only the same bounded, authorized history as lexical recall.
  function actorViews(params) {
    const keys = new Map(), latest = new Map();
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_calls'").get()) {
      const rows = db.prepare(`SELECT h.version,h.observedAt,h.projection,json_extract(w.origin,'$.actorScopes') scopes
        FROM (SELECT version,eventId,source,observedAt,projection FROM cognition_history
          WHERE ${scope} ORDER BY version DESC LIMIT ?) h JOIN world_calls w ON w.receipt_id=h.eventId
        WHERE h.source='perception.local' AND h.observedAt IS NOT NULL AND scopes IS NOT NULL`).all(...params,policy.window);
      for (const row of rows) {
        const {description:d} = JSON.parse(row.projection);
        const actors = d.kind === 'actor' ? [d] : d.actors;
        const scopes = JSON.parse(row.scopes);
        if (d.partial || d.visibility === 'limited' || !actors || actors.length !== scopes.length) continue;
        keys.set(row.version,scopes);
        actors.forEach(({wakefulness,ambiguous},i) => {
          const key = scopes[i], prior = latest.get(key);
          if (!key || ambiguous || !wakefulness) return;
          if (!prior || row.observedAt > prior.observedAt) latest.set(key,{observedAt:row.observedAt,wakefulness});
          else if (row.observedAt === prior.observedAt && wakefulness !== prior.wakefulness) prior.disputed = true;
        });
      }
    }
    return (row,actor,i) => {
      const view = latest.get(keys.get(row.version)?.[i]);
      if (!view || !actor.wakefulness || actor.ambiguous) return {state:'historical'};
      return assertion({observedAt:row.observedAt,claim:{subject:actor.name,attribute:'wakefulness'}},view);
    };
  }

  function readable(c, purpose) {
    return c?.worldInstanceId === worldInstanceId && id(c.turnId) && authorized(c) &&
      (c.purpose === undefined || c.purpose === 'memory' || c.purpose === purpose);
  }

  // The host may authorize one private owner conversation to consult the
  // actor's sessionless life. This creates a second, bounded query; it never
  // turns a session key into a wildcard or searches another private session.
  const write = fn => db.isTransaction ? fn() : tx(fn);

  function isPublicContext(c, opts = {}) {
    if (c?.public===true || opts?.isPublic === true || opts?.publicOnly === true) return true;
    if (c?.isPublicRoom === true || c?.room === 'public' || c?.scope === 'public' || c?.scope === 'group') return true;
    if (c?.sessionId === 'public') return true;
    const bv = c?.bindingVersion ?? c?.permissionVersion;
    return !!(c?.sessionId && time(bv) && bv > 0 && c.sessionId === publicSessionKey(bv));
  }

  // The host may authorize one private owner conversation to consult the
  // actor's sessionless life. This creates a second, bounded query; it never
  // turns a session key into a wildcard or searches another private session.
  function readScopes(c, opts = {}) {
    const key = session(c);
    if (key === null) return [];
    const pub = isPublicContext(c, opts);
    if (pub) {
      const scopes = [{ key, lifeOnly: false }];
      if (opts.includePersonalLife === true || (c.chatV4 === true && opts.purpose !== 'context')) {
        scopes.push({ key: '', lifeOnly: true });
      }
      return scopes;
    }
    const scopes = [];
    if (key === '') {
      scopes.push({ key: '', lifeOnly: false });
      if (opts.includePublic === true || c.chatV4 === true) {
        const pubKey = publicMemoryKey(c.permissionVersion);
        if (pubKey !== key) scopes.push({ key: pubKey, lifeOnly: false });
      }
      return scopes;
    }
    scopes.push({ key, lifeOnly: false });
    if (c.privateLifeRecall === true && c.sessionId !== undefined) {
      scopes.push({ key: '', lifeOnly: true });
      if (opts.includePublic === true || c.chatV4 === true) {
        const pubKey = publicMemoryKey(c.permissionVersion);
        if (pubKey !== key) scopes.push({ key: pubKey, lifeOnly: false });
      }
    }
    return scopes;
  }
  const readKeys = c => readScopes(c).map(s=>s.key);

  function buildHistoryFragment(params, row, query, opts, state) {
    const d = row.description;
    row.assertion = assertion(row, latestView(params, row.claimKey));
    if (row.source === 'perception.local' && (d.kind === 'actor' || d.actors?.length)) {
      state.actorAssertion ??= actorViews(params);
      if (d.kind === 'actor') row.assertion = state.actorAssertion(row, d, 0);
      else d.actors.forEach((a, i) => { a.assertion = state.actorAssertion(row, a, i); });
    }
    const item = fragment(row, query);
    if (opts.withShareable) item.shareable = row.session === state.pubKey;
    const { topic } = row.description;
    if (topic && !state.topics.has(topic)) {
      state.topics.add(topic);
      const candidate = preference(params, topic);
      if (candidate) item.preference = candidate;
    }
    return item;
  }

  function buildSummaryFragment(row, pubKey) {
    let semanticTags = [];
    let sourceEventIds = [];
    try { semanticTags = JSON.parse(row.semanticTags); } catch {}
    try { sourceEventIds = JSON.parse(row.sourceEventIds); } catch {}
    return {
      source: 'cognition_summaries',
      category: 'summary',
      occurredAt: row.createdAt,
      learnedAt: row.createdAt,
      scope: row.session ? 'session' : 'personal',
      shareable: row.session === pubKey,
      description: {
        summary: row.summaryText,
        tags: Array.isArray(semanticTags) ? semanticTags : [],
        sourceCount: Array.isArray(sourceEventIds) ? sourceEventIds.length : 0,
      },
      assertion: { state: 'summarized' },
    };
  }

  function reinforced(row,refSec,mode) {
    const current = Math.max(1,Number(row.stabilityDays || computeStabilityDays(row.importance ?? 0.5)));
    const anchor = row.lastRecalledWorldAt ?? row.occurredAt ?? refSec;
    const spaced = (row.elapsedSeconds ?? (refSec-anchor)) >= 21600;
    const reach = effectiveReachability(row,refSec);
    let reachability = row.reachability ?? 'vivid';
    let stability = current;
    if (mode==='recall' && (reach!=='vivid' || spaced)) {
      reachability = 'vivid';
      stability = Math.min(365,current*1.6+3);
    } else if (mode!=='recall' && spaced) {
      stability = Math.min(180,current*1.25+1);
      if (reach==='faded') reachability = 'vivid';
    }
    return {reachability,stabilityDays:Number(stability.toFixed(4))};
  }

  function reinforceEvents(personaId, eventIds, mode = 'emerge') {
    if (!eventIds.length || isReadOnlyDb() || !hasTable('cognition_memory_meta')) return;
    const ts = now();
    if (!time(ts)) return;
    const uniqueIds = [...new Set(eventIds)];
    if (!metaHasBionicCols()) {
      try {
        const stmt = db.prepare(`UPDATE cognition_memory_meta
          SET recallCount=recallCount+1,
              lastRecalledAt=?,
              reachability=CASE WHEN reachability='faded' THEN 'vivid' ELSE reachability END
          WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
        for (const eid of uniqueIds) stmt.run(ts, worldInstanceId, personaId, eid);
      } catch (err) {
        if (isReadOnlyError(err)) connectionReadOnly = true;
      }
      return;
    }
    try {
      const refSec = resolveWorldRefSec(personaId);
      const sel = db.prepare(`SELECT m.importance, m.recallCount, m.reachability, m.consolidatedAt,
          m.stabilityDays, m.lastRecalledWorldAt, h.occurredAt, h.version
        FROM cognition_memory_meta m
        LEFT JOIN cognition_history h
          ON h.worldInstanceId=m.worldInstanceId AND h.personaId=m.personaId AND h.eventId=m.eventId
        WHERE m.worldInstanceId=? AND m.personaId=? AND m.eventId=?`);
      const upd = db.prepare(`UPDATE cognition_memory_meta
        SET recallCount=recallCount+1,
            lastRecalledAt=?,
            lastRecalledWorldAt=?,
            reachability=?,
            stabilityDays=?
        WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
      for (const eid of uniqueIds) {
        const row = sel.get(worldInstanceId, personaId, eid);
        if (!row) continue;
        row.eventId = eid;
        ageAtHome(personaId,row,refSec,null);
        const {reachability,stabilityDays} = reinforced(row,refSec,mode);
        const nextWorldAt = refSec > 0 || row.ageSeconds != null ? refSec : (row.lastRecalledWorldAt ?? null);
        upd.run(ts,nextWorldAt,reachability,stabilityDays,worldInstanceId,personaId,eid);
      }
    } catch (err) {
      if (isReadOnlyError(err)) connectionReadOnly = true;
    }
  }

  function scoreFtsCandidate({ bm25Score, importance, recallCount, reachability, retention }) {
    const bm25Rel = Math.round(Math.max(0, -Number(bm25Score || 0)) * 1000) / 1000;
    const bm25Weight = 1 + Math.log1p(bm25Rel) * 0.2;
    const imp = Number.isFinite(importance) ? importance : 0.5;
    const recallBoost = 1 + Math.min(0.8, Math.log1p(Math.max(0, recallCount || 0)) * 0.06);
    const ret = Number.isFinite(retention) ? retention : 1.0;
    const reachWeight = reachability === 'archived' ? 0.08 : reachability === 'faded' ? 0.35 : 1.0;
    return bm25Weight * imp * recallBoost * (0.3 + 0.7 * ret) * reachWeight;
  }

  function getPriorContinuity(personaId, version, generation) {
    if (!Number.isSafeInteger(version) || !Number.isSafeInteger(generation)) return null;
    const hasSucc = hasTable('cognition_successors');
    const hasCont = hasTable('cognition_continuity');
    if (!hasSucc && !hasCont) return null;
    const args = [personaId, version, generation];
    if (hasSucc && hasCont) {
      return db.prepare(`SELECT * FROM cognition_successors WHERE personaId=? AND permissionVersion=? AND runtimeGeneration=?
        UNION ALL SELECT * FROM cognition_continuity WHERE personaId=? AND permissionVersion=? AND runtimeGeneration=?`).get(...args, ...args);
    }
    const tbl = hasSucc ? 'cognition_successors' : 'cognition_continuity';
    return db.prepare(`SELECT * FROM ${tbl} WHERE personaId=? AND permissionVersion=? AND runtimeGeneration=?`).get(...args);
  }

  function authorizedScopesFor(c, purpose, opts = {}) {
    if (!readable(c, purpose)) return [];
    const baseScopes = Array.isArray(opts.explicitScopes)
      ? opts.explicitScopes
      : readScopes(c, { ...opts, purpose });
    const resolved = [];
    const seen = new Set();
    const pushScope = (pv, rg, key, lifeOnly) => {
      const k = pv + ':' + key + ':' + (lifeOnly ? '1' : '0');
      if (seen.has(k)) return;
      seen.add(k);
      resolved.push({ permissionVersion: pv, runtimeGeneration: rg, key, lifeOnly: Boolean(lifeOnly) });
    };
    for (const { key, lifeOnly } of baseScopes) {
      if (opts.scopeFilter && !opts.scopeFilter(key, lifeOnly)) continue;
      pushScope(c.permissionVersion, c.runtimeGeneration, key, lifeOnly);
      let curKey = key;
      let version = c.permissionVersion;
      let generation = c.runtimeGeneration;
      for (let hop = 0; c.lifeV2 && hop < 64; hop++) {
        const prior = getPriorContinuity(c.personaId, version, generation);
        if (!prior || prior.previousPermission !== version - 1) break;
        curKey = !curKey ? ''
          : curKey === prior.currentSession ? (c.privateLifeRecall ? prior.previousSession : null)
          : curKey === prior.currentPublic ? prior.previousPublic
          : null;
        if (curKey === null) break;
        version--;
        generation--;
        pushScope(version, generation, curKey, lifeOnly);
      }
    }
    return resolved;
  }

  function scopeRuleMap(scopes) {
    const map = new Map();
    for (const s of scopes) {
      const k = s.permissionVersion + ':' + s.key;
      const prev = map.get(k);
      // If both lifeOnly=false and lifeOnly=true exist for the same scope, false (full) wins
      if (!prev) map.set(k, { ...s });
      else if (prev.lifeOnly && !s.lifeOnly) map.set(k, { ...s, lifeOnly: false });
    }
    return map;
  }

  function ftsSearchScopes({ c, scopes, ftsQuery, query, stimuliTokens, limit, withShareable, pub, rankMode = 'relevance', surfaceOnly = false, excludeArchived = false }) {
    if (!hasFtsTable() || !ftsQuery || !scopes.length) return [];
    const pubKey = publicMemoryKey(c.permissionVersion);
    const hasMeta = hasTable('cognition_memory_meta');
    const hasBionicMeta = hasMeta && metaHasBionicCols();
    const hasSummaries = hasTable('cognition_summaries');
    const refSec = resolveWorldRefSec(c.personaId);
    const latestVerStmt = hasTable('cognition_history')
      ? db.prepare('SELECT max(version) v FROM cognition_history WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?')
      : null;
    const candidates = [];
    const seenIds = new Set();
    for (const sc of scopes) {
      const scPubKey = publicMemoryKey(sc.permissionVersion);
      if (pub && sc.key !== scPubKey && sc.key !== '') continue;
      const categoryFilter = sc.lifeOnly ? "AND f.category IN ('activity','action','direct')" : '';
      let rows;
      try {
        rows = db.prepare(`SELECT f.eventId, f.category, bm25(cognition_fts) AS bm25Score
          FROM cognition_fts f
          WHERE cognition_fts MATCH ?
            AND f.worldInstanceId=? AND f.personaId=? AND f.permissionVersion=? AND f.session=? ${categoryFilter}
          ORDER BY bm25Score ASC, f.rowid DESC
          LIMIT 256`).all(ftsQuery, worldInstanceId, c.personaId, sc.permissionVersion, sc.key);
      } catch {
        return [];
      }
      if (!rows.length) continue;
      const histIds = [];
      const sumIds = [];
      const bm25ById = new Map();
      for (const r of rows) {
        if (seenIds.has(r.eventId)) continue;
        seenIds.add(r.eventId);
        bm25ById.set(r.eventId, r.bm25Score);
        if (r.category === 'summary' && r.eventId.startsWith('summary:')) {
          if (!sc.lifeOnly) sumIds.push(r.eventId.slice(8));
        } else {
          histIds.push(r.eventId);
        }
      }
      if (histIds.length && hasTable('cognition_history')) {
        const latestVer = latestVerStmt?.get(worldInstanceId, c.personaId, sc.permissionVersion, sc.key)?.v ?? null;
        const placeholders = histIds.map(() => '?').join(',');
        const metaSelect = hasBionicMeta
          ? 'coalesce(m.importance, 0.5) AS importance, coalesce(m.recallCount, 0) AS recallCount, coalesce(m.reachability, \'vivid\') AS reachability, m.consolidatedAt, m.stabilityDays, m.lastRecalledWorldAt'
          : 'coalesce(m.importance, 0.5) AS importance, coalesce(m.recallCount, 0) AS recallCount, coalesce(m.reachability, \'vivid\') AS reachability, m.consolidatedAt, NULL AS stabilityDays, NULL AS lastRecalledWorldAt';
        const hSql = hasMeta
          ? `SELECT h.eventId, h.permissionVersion, h.session, h.version, h.source, h.occurredAt, h.observedAt, h.learnedAt, h.claimKey, h.projection,
              ${metaSelect}
            FROM cognition_history h
            LEFT JOIN cognition_memory_meta m
              ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
            WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=?
              AND h.eventId IN (${placeholders})`
          : `SELECT h.eventId, h.permissionVersion, h.session, h.version, h.source, h.occurredAt, h.observedAt, h.learnedAt, h.claimKey, h.projection,
              0.5 AS importance, 0 AS recallCount, 'vivid' AS reachability, NULL AS consolidatedAt, NULL AS stabilityDays, NULL AS lastRecalledWorldAt
            FROM cognition_history h
            WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=?
              AND h.eventId IN (${placeholders})`;
        const hRows = db.prepare(hSql).all(worldInstanceId, c.personaId, sc.permissionVersion, sc.key, ...histIds);
        for (const r of hRows) {
          if (pub && r.session !== scPubKey && r.session !== '') continue;
          let proj;
          try { proj = JSON.parse(r.projection); } catch { continue; }
          if (sc.lifeOnly && !['activity', 'action', 'direct'].includes(proj.category)) continue;
          ageAtHome(c.personaId,r,refSec,latestVer);
          const liveReach = effectiveReachability(r, refSec, latestVer);
          if (surfaceOnly && liveReach !== 'vivid') continue;
          if (excludeArchived && liveReach === 'archived') continue;
          const d = proj.description;
          let stimuliMatchScore = 0;
          if (stimuliTokens) {
            stimuliMatchScore = scoreStimuliMatch(d, stimuliTokens);
            if (stimuliTokens.length > 0 && stimuliMatchScore === 0) continue;
          } else if (query && !matchesRecallQuery(d, query)) continue;
          const bm25Score = bm25ById.get(r.eventId) ?? 0;
          const bm25Rel = Math.round(Math.max(0, -Number(bm25Score || 0)) * 1000) / 1000;
          const retention = retentionOf(r, refSec);
          candidates.push({
            kind: 'history',
            sc,
            row: { ...r, ...proj },
            bm25Score,
            bm25Rel,
            stimuliMatchScore,
            importance: r.importance,
            recallCount: r.recallCount,
            reachability: liveReach,
            retention,
            occurredAt: r.occurredAt,
            version: r.version,
          });
        }
      }
      if (sumIds.length && !sc.lifeOnly && hasSummaries) {
        const placeholders = sumIds.map(() => '?').join(',');
        const sRows = db.prepare(`SELECT * FROM cognition_summaries
          WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?
            AND summaryId IN (${placeholders})`).all(worldInstanceId, c.personaId, sc.permissionVersion, sc.key, ...sumIds);
        for (const sr of sRows) {
          if (pub && sr.session !== scPubKey && sr.session !== '') continue;
          let stimuliMatchScore = 0;
          if (stimuliTokens) {
            stimuliMatchScore = scoreSummaryStimuli(sr, stimuliTokens);
            if (stimuliTokens.length > 0 && stimuliMatchScore === 0) continue;
          } else if (query && !matchesSummaryQuery(sr, query)) continue;
          const bm25Score = bm25ById.get('summary:' + sr.summaryId) ?? 0;
          const bm25Rel = Math.round(Math.max(0, -Number(bm25Score || 0)) * 1000) / 1000;
          candidates.push({
            kind: 'summary',
            sc,
            row: sr,
            bm25Score,
            bm25Rel,
            stimuliMatchScore,
            importance: 0.78,
            recallCount: 0,
            reachability: 'vivid',
            retention: 1.0,
            occurredAt: sr.createdAt,
            version: 0,
          });
        }
      }
    }
    if (!candidates.length) return [];
    for (const item of candidates) {
      item.score = scoreFtsCandidate(item);
    }
    if (rankMode === 'recall') {
      const reachRank = x => x.kind === 'summary' ? 0 : x.reachability === 'vivid' ? 0 : x.reachability === 'faded' ? 1 : 2;
      candidates.sort((a, b) => {
        const ra = reachRank(a), rb = reachRank(b);
        if (ra !== rb) return ra - rb;
        if (a.kind !== b.kind) return a.kind === 'summary' ? -1 : 1;
        if (a.kind === 'summary') return (b.occurredAt - a.occurredAt);
        if (a.sc.key === b.sc.key && a.sc.permissionVersion === b.sc.permissionVersion) {
          return (b.version - a.version) || (b.occurredAt - a.occurredAt);
        }
        return (b.occurredAt - a.occurredAt) || (b.version - a.version);
      });
    } else {
      candidates.sort((a, b) => (b.score - a.score) || (b.version - a.version) || (b.occurredAt - a.occurredAt));
    }

    const statesByScope = new Map();
    const getState = sc => {
      const sk = sc.permissionVersion + ':' + sc.key;
      let st = statesByScope.get(sk);
      if (!st) {
        st = { topics: new Set(), actorAssertion: undefined, pubKey: publicMemoryKey(sc.permissionVersion) };
        statesByScope.set(sk, st);
      }
      return st;
    };

    const results = [];
    for (const cand of candidates) {
      if (cand.kind === 'history') {
        const params = [worldInstanceId, c.personaId, cand.sc.permissionVersion, cand.sc.key];
        const frag = buildHistoryFragment(params, cand.row, query || '', { withShareable }, getState(cand.sc));
        results.push({
          fragment: frag,
          eventId: cand.row.eventId,
          permissionVersion: cand.sc.permissionVersion,
          session: cand.sc.key,
          reachability: cand.reachability,
          retention: cand.retention,
          bm25Rel: cand.bm25Rel,
          stimuliMatchScore: cand.stimuliMatchScore,
          importance: cand.importance,
          kind: 'history',
        });
      } else {
        const frag = buildSummaryFragment(cand.row, publicMemoryKey(cand.sc.permissionVersion));
        results.push({
          fragment: frag,
          eventId: 'summary:' + cand.row.summaryId,
          permissionVersion: cand.sc.permissionVersion,
          session: cand.sc.key,
          reachability: 'vivid',
          retention: 1.0,
          bm25Rel: cand.bm25Rel,
          stimuliMatchScore: cand.stimuliMatchScore,
          importance: 0.78,
          kind: 'summary',
        });
      }
      if (results.length >= limit * 2) break;
    }
    return results;
  }

  function scanSummariesInScopes({ c, scopes, query, stimuliTokens, limit, pub }) {
    if (!hasTable('cognition_summaries')) return [];
    const out = [];
    for (const sc of scopes) {
      if (sc.lifeOnly) continue;
      const scPubKey = publicMemoryKey(sc.permissionVersion);
      if (pub && sc.key !== scPubKey && sc.key !== '') continue;
      const rows = db.prepare(`SELECT * FROM cognition_summaries
        WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?
        ORDER BY createdAt DESC LIMIT 32`).all(worldInstanceId, c.personaId, sc.permissionVersion, sc.key);
      for (const sr of rows) {
        if (stimuliTokens) {
          if (stimuliTokens.length > 0 && scoreSummaryStimuli(sr, stimuliTokens) === 0) continue;
        } else if (query && !matchesSummaryQuery(sr, query)) continue;
        out.push({
          fragment: buildSummaryFragment(sr, publicMemoryKey(sc.permissionVersion)),
          eventId: 'summary:' + sr.summaryId,
          permissionVersion: sc.permissionVersion,
          session: sc.key,
          reachability: 'vivid',
          kind: 'summary',
        });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  function expandAssociations({ c, primaryHits, scopes, query, withShareable, limit, pub, surfaceOnly = false, excludeArchived = false }) {
    const primaryIds = primaryHits.filter(h => h.kind === 'history' && h.eventId).map(h => h.eventId);
    if (!primaryIds.length || !scopes.length || !hasTable('memory_associations')) return [];
    const ruleMap = scopeRuleMap(scopes);
    const pubKey = publicMemoryKey(c.permissionVersion);
    const seen = new Set(primaryHits.map(h => h.eventId));
    const placeholders = primaryIds.map(() => '?').join(',');
    const hasMeta = hasTable('cognition_memory_meta');
    const hasBionicMeta = hasMeta && metaHasBionicCols();
    const refSec = resolveWorldRefSec(c.personaId);
    const latestVerStmt = db.prepare('SELECT max(version) v FROM cognition_history WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?');
    const latestVerCache = new Map();
    const getLatestVer = (pv, sk) => {
      const k = pv + ':' + sk;
      if (!latestVerCache.has(k)) latestVerCache.set(k, latestVerStmt.get(worldInstanceId, c.personaId, pv, sk)?.v ?? null);
      return latestVerCache.get(k);
    };
    const metaSelect = hasBionicMeta
      ? 'coalesce(m.importance, 0.5) AS importance, coalesce(m.recallCount, 0) AS recallCount, coalesce(m.reachability, \'vivid\') AS reachability, m.consolidatedAt, m.stabilityDays, m.lastRecalledWorldAt'
      : 'coalesce(m.importance, 0.5) AS importance, coalesce(m.recallCount, 0) AS recallCount, coalesce(m.reachability, \'vivid\') AS reachability, m.consolidatedAt, NULL AS stabilityDays, NULL AS lastRecalledWorldAt';
    const sql = hasMeta
      ? `SELECT a.fromEventId, a.toEventId, a.relation, a.weight,
          h.permissionVersion, h.session, h.version, h.source, h.occurredAt, h.observedAt, h.learnedAt, h.claimKey, h.projection,
          ${metaSelect}
        FROM memory_associations a
        JOIN cognition_history h
          ON h.worldInstanceId=a.worldInstanceId AND h.personaId=a.personaId AND h.eventId=a.toEventId
        LEFT JOIN cognition_memory_meta m
          ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
        WHERE a.worldInstanceId=? AND a.personaId=? AND a.fromEventId IN (${placeholders})
        ORDER BY a.weight DESC, h.version DESC
        LIMIT 32`
      : `SELECT a.fromEventId, a.toEventId, a.relation, a.weight,
          h.permissionVersion, h.session, h.version, h.source, h.occurredAt, h.observedAt, h.learnedAt, h.claimKey, h.projection,
          0.5 AS importance, 0 AS recallCount, 'vivid' AS reachability, NULL AS consolidatedAt, NULL AS stabilityDays, NULL AS lastRecalledWorldAt
        FROM memory_associations a
        JOIN cognition_history h
          ON h.worldInstanceId=a.worldInstanceId AND h.personaId=a.personaId AND h.eventId=a.toEventId
        WHERE a.worldInstanceId=? AND a.personaId=? AND a.fromEventId IN (${placeholders})
        ORDER BY a.weight DESC, h.version DESC
        LIMIT 32`;
    const rows = db.prepare(sql).all(worldInstanceId, c.personaId, ...primaryIds);

    const statesByScope = new Map();
    const getState = (pv, skKey) => {
      const k = pv + ':' + skKey;
      let st = statesByScope.get(k);
      if (!st) {
        st = { topics: new Set(), actorAssertion: undefined, pubKey: publicMemoryKey(pv) };
        statesByScope.set(k, st);
      }
      return st;
    };

    const expanded = [];
    for (const r of rows) {
      if (seen.has(r.toEventId)) continue;
      const rule = ruleMap.get(r.permissionVersion + ':' + r.session);
      if (!rule) continue;
      const rPubKey = publicMemoryKey(r.permissionVersion);
      if (pub && r.session !== rPubKey && r.session !== '') continue;
      let proj;
      try { proj = JSON.parse(r.projection); } catch { continue; }
      if (rule.lifeOnly && !['activity', 'action', 'direct'].includes(proj.category)) continue;
      const latest = getLatestVer(r.permissionVersion,r.session);
      ageAtHome(c.personaId,r,refSec,latest);
      const liveReach = effectiveReachability(r, refSec, latest);
      if (surfaceOnly && liveReach !== 'vivid') continue;
      if (excludeArchived && liveReach === 'archived') continue;
      seen.add(r.toEventId);
      const params = [worldInstanceId, c.personaId, r.permissionVersion, r.session];
      const frag = buildHistoryFragment(params, { ...r, eventId: r.toEventId, ...proj }, query || '', { withShareable }, getState(r.permissionVersion, r.session));
      frag.associated = { relation: r.relation, weight: r.weight };
      expanded.push({
        fragment: frag,
        eventId: r.toEventId,
        permissionVersion: r.permissionVersion,
        session: r.session,
        reachability: liveReach,
        retention: retentionOf(r, refSec),
        importance: r.importance,
        bm25Rel: 0,
        stimuliMatchScore: 0,
        kind: 'history',
      });
      if (expanded.length >= limit) break;
    }
    return expanded;
  }

  function readScope(c, key, query, purpose, lifeOnly = false, opts = {}) {
    if (!hasTable('cognition_history')) return [];
    const limit = opts.limit ?? policy[purpose];
    const scanWindow = opts.window ?? (query ? (purpose === 'recall' || purpose === 'emerge' ? policy.recallWindow : policy.window) : limit);
    const params = binding(c, key);
    const hasMeta = (opts.withMeta || opts.surfaceOnly || opts.excludeArchived) && hasTable('cognition_memory_meta');
    const hasBionicMeta = hasMeta && metaHasBionicCols();
    const category = lifeOnly ? "AND json_extract(h.projection,'$.category') IN ('activity','action','direct')" : '';
    const surfaceFilter = (opts.surfaceOnly && hasMeta)
      ? `AND coalesce(m.reachability, 'vivid')='vivid'`
      : '';
    const metaJoin = hasMeta
      ? `LEFT JOIN cognition_memory_meta m ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId`
      : '';
    const metaCols = hasMeta
      ? (hasBionicMeta
        ? 'coalesce(m.importance, 0.5) AS importance, coalesce(m.recallCount, 0) AS recallCount, coalesce(m.reachability, \'vivid\') AS reachability, m.consolidatedAt, m.stabilityDays, m.lastRecalledWorldAt'
        : 'coalesce(m.importance, 0.5) AS importance, coalesce(m.recallCount, 0) AS recallCount, coalesce(m.reachability, \'vivid\') AS reachability, m.consolidatedAt, NULL AS stabilityDays, NULL AS lastRecalledWorldAt')
      : '0.5 AS importance, 0 AS recallCount, \'vivid\' AS reachability, NULL AS consolidatedAt, NULL AS stabilityDays, NULL AS lastRecalledWorldAt';
    const hScope = 'h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=?';
    const rows = db.prepare(`SELECT h.eventId,h.session,h.version,h.source,h.occurredAt,h.observedAt,h.learnedAt,h.claimKey,h.projection,${metaCols}
      FROM cognition_history h ${metaJoin}
      WHERE ${hScope} ${category} ${surfaceFilter} ORDER BY h.version DESC LIMIT ?`).all(...params, scanWindow)
      .map(({ projection, ...row }) => ({ ...row, ...JSON.parse(projection) }));
    if (query && !key && rows.length === scanWindow) {
      const pages = db.prepare(`SELECT h.eventId,h.session,h.version,h.source,h.occurredAt,h.observedAt,h.learnedAt,h.claimKey,h.projection,${metaCols}
        FROM cognition_history h ${metaJoin} WHERE ${hScope} AND h.version<?
        AND h.source IN ('activity.progressed','activity.paused','activity.ended')
        AND json_extract(h.projection,'$.description.action')='read'
        AND json_extract(h.projection,'$.description.text') IS NOT NULL
        ORDER BY h.version DESC LIMIT ?`).all(...params, rows.at(-1).version, scanWindow);
      for (const { projection, ...row } of pages) {
        const page = JSON.parse(projection);
        if (page.category === 'activity') rows.push({ ...row, ...page });
      }
    }
    const needMetaEval = Boolean(opts.withMeta || opts.surfaceOnly || opts.excludeArchived);
    const refSec = needMetaEval ? resolveWorldRefSec(c.personaId) : 0;
    const latestVersion = needMetaEval ? (rows[0]?.version ?? null) : null;
    const results = [];
    const state = { topics: new Set(), actorAssertion: undefined, pubKey: publicMemoryKey(c.permissionVersion) };
    const stimuliTokens = Array.isArray(opts.tokens) ? opts.tokens : null;
    for (const row of rows) {
      const d = row.description;
      let stimuliMatchScore = 0;
      if (stimuliTokens) {
        stimuliMatchScore = scoreStimuliMatch(d, stimuliTokens);
        if (stimuliTokens.length > 0 && stimuliMatchScore === 0) continue;
      } else if (query && !matchesRecallQuery(d, query)) continue;
      let liveReach = 'vivid';
      let retention = 1.0;
      if (needMetaEval) {
        ageAtHome(c.personaId,row,refSec,latestVersion);
        liveReach = effectiveReachability(row, refSec, latestVersion);
        if (opts.surfaceOnly && liveReach !== 'vivid') continue;
        if (opts.excludeArchived && liveReach === 'archived') continue;
        retention = retentionOf(row, refSec);
      }
      const item = buildHistoryFragment(params, row, query, opts, state);
      if (opts.withMeta) {
        results.push({
          fragment: item,
          eventId: row.eventId,
          permissionVersion: c.permissionVersion,
          session: key,
          kind: 'history',
          reachability: liveReach,
          retention,
          importance: row.importance ?? 0.5,
          stimuliMatchScore,
          bm25Rel: 0,
        });
      } else {
        results.push(item);
      }
      if (results.length === limit) break;
    }
    return results;
  }

  function read(c, query, purpose, opts = {}) {
    if (!readable(c, purpose)) return [];
    const scopes = readScopes(c, { ...opts, purpose });
    return scopes.flatMap(({ key, lifeOnly }) => {
      if (opts.scopeFilter && !opts.scopeFilter(key, lifeOnly)) return [];
      const current = readScope(c, key, query, purpose, lifeOnly, opts);
      let version = c.permissionVersion, generation = c.runtimeGeneration;
      const maxLen = opts.limit ?? policy[purpose];
      for (let hop = 0; c.lifeV2 && hop < 64 && current.length < maxLen; hop++) {
        const prior = getPriorContinuity(c.personaId, version, generation);
        if (!prior || prior.previousPermission !== version - 1) break;
        key = !key ? ''
          : key === prior.currentSession ? (c.privateLifeRecall ? prior.previousSession : null)
          : key === prior.currentPublic ? prior.previousPublic
          : null;
        if (key === null) break;
        version--; generation--;
        const previous = readScope({ ...c, permissionVersion: version, runtimeGeneration: generation }, key, query, purpose, lifeOnly, opts);
        current.push(...previous.slice(0, maxLen - current.length));
      }
      return current;
    });
  }
  function withReadTx(fn) {
    if (db.isTransaction) return fn();
    db.exec('BEGIN DEFERRED');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  const history = (...args) => withReadTx(() => read(...args));
  function context(c) {
    if (!personal) return history(c,'','context',{purpose:'context'});
    if (!readable(c,'context')) return [];
    const hits=foldPersonal(personalHits(c,'context',{surfaceOnly:true})).slice(0,policy.context);
    const result=hits.map(h=>h.fragment);
    selections.set(result,hits);
    return result;
  }

  function getRefKey() {
    if (!hasTable('world_seed')) return null;
    return db.prepare('SELECT ref_key FROM world_seed').get()?.ref_key ?? null;
  }

  function canSignCognitionRef(c) {
    return !!(c && id(c.personaId) && time(c.permissionVersion) && c.permissionVersion &&
      id(c.turnId) && text(c.leaseId) && getRefKey());
  }

  function cognitionRefFor(c, cognitionId) {
    const key = getRefKey();
    if (!key || !c || !id(c.personaId) || !time(c.permissionVersion) || !c.permissionVersion ||
        !id(c.turnId) || !text(c.leaseId) || !text(cognitionId, 128)) {
      return null;
    }
    return createHmac('sha256', key)
      .update(JSON.stringify(['cognition', worldInstanceId, c.personaId, c.permissionVersion, c.turnId, c.leaseId, cognitionId]))
      .digest('base64url');
  }

  function selectActiveCognitions(personaId, { orderBy = 'updatedAt DESC, rowid DESC', limit = 128 } = {}) {
    if (!hasTable('persona_cognitions')) return [];
    const cols = new Set(db.prepare(`PRAGMA table_info('persona_cognitions')`).all().map(r => r.name));
    const hasNew = cols.has('salience') && cols.has('evidenceCount') && cols.has('lastReinforcedAt') &&
      cols.has('supersedesId') && cols.has('targetHint');
    const hasStale = cols.has('contradictedAt') && cols.has('contradictedByEventId') && cols.has('staleHint');
    if (hasNew) {
      const staleCols = hasStale ? ',contradictedAt,contradictedByEventId,staleHint' : '';
      const rows = db.prepare(`SELECT cognitionId,kind,subject,value,confidence,visibility,sourceSessionId,status,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint${staleCols},createdAt,updatedAt
        FROM persona_cognitions WHERE personaId=? AND status='active' ORDER BY ${orderBy} LIMIT ?`).all(personaId, limit);
      return hasStale ? rows : rows.map(r => ({ ...r, contradictedAt: null, contradictedByEventId: null, staleHint: 0 }));
    }
    const rows = db.prepare(`SELECT cognitionId,kind,subject,value,confidence,visibility,sourceSessionId,status,createdAt,updatedAt
      FROM persona_cognitions WHERE personaId=? AND status='active' ORDER BY updatedAt DESC, rowid DESC LIMIT ?`).all(personaId, limit);
    return rows.map(r => ({
      ...r,
      salience: ['self_alias', 'owner_alias'].includes(r.kind) ? 0.95 : 0.8,
      evidenceCount: 1,
      lastReinforcedAt: r.updatedAt ?? r.createdAt,
      supersedesId: null,
      targetHint: null,
      contradictedAt: null,
      contradictedByEventId: null,
      staleHint: 0,
    }));
  }

  function carriedCognitions(c) {
    return foreignRows(c,'cognition','memory').map(r=>({
      ...r.body,status:'active',sourceSessionId:null,pastWorld:true,
      cognitionId:'soul:'+digest([r.origin,r.sourceId]),soulRow:r.rowid,
    }));
  }
  function ownCognitions(c,options) {
    return personal.ownCognitions ? personal.ownCognitions(c,options) : personal.list(c,'cognition',options);
  }
  function availableCognitions(c,opts) {
    if (personal) {
      const ctx=personalContext(c);
      const rows=ownCognitions(ctx,{purpose:opts?.purpose ?? 'memory',limit:opts?.limit ?? 128,
        query:opts?.query ?? '',tokens:opts?.tokens,allTerms:opts?.allTerms,oldest:opts?.oldest,ids:opts?.ids,...(opts?.kind && {kind:opts.kind})});
      return rows.filter(r=>!r.body.habitControl).map(r=>({...r.body,status:'active',record:r,pastWorld:r.pastWorld,
        visibility:r.public ? r.body.visibility : 'personal',sourceSessionId:r.session || null,
        cognitionId:digest([r.memoryId,r.revision])})).sort((a,b)=>b.salience-a.salience || b.updatedAt-a.updatedAt);
    }
    const local = selectActiveCognitions(c.personaId,opts);
    const foreign = carriedCognitions(c);
    if (!foreign.length) return local;
    return [...local,...foreign].sort((a,b)=>(b.salience-a.salience) || (b.updatedAt-a.updatedAt));
  }
  // Reserve part of the same candidate budget for older matches. A common
  // subject is not a substitute for the requested subject AND content.
  function relatedCognitions(c,purpose,query,tokens,limit) {
    const {direct,expanded}=searchClues(query,tokens);
    const bothEnds=opts=>{
      const recent=availableCognitions(c,{purpose,...opts,limit:limit/2});
      const older=recent.length===limit/2 ? availableCognitions(c,{purpose,...opts,limit:limit/2,oldest:true}) : [];
      return [...new Map([...recent,...older].map(r=>[r.cognitionId,r])).values()];
    };
    if (direct.length) {
      const exact=bothEnds({tokens:direct,allTerms:true}).filter(r=>{
        const hay=normalize(`${r.subject} ${r.value}`);
        return direct.every(t=>hay.includes(t));
      });
      if (exact.length) return exact;
    }
    return expanded.length ? bothEnds({tokens:expanded}) : [];
  }
  // Do not make a self alias compete with owner aliases or recent facts.
  function personalAliases(c,purpose) {
    return ['self_alias','owner_alias'].flatMap(kind=>
      availableCognitions(c,{purpose,kind,limit:3}).filter(r=>r.kind===kind).slice(0,3));
  }
  function replaceCognition(c,row,status,ts) {
    if (row.soulRow) {
      return db.prepare(`UPDATE cognition_soul SET status=?,body=NULL WHERE rowid=? AND personaId=?
        AND category='cognition' AND status='active' AND localPermission=?`)
        .run(status,row.soulRow,c.personaId,c.permissionVersion).changes===1;
    }
    return db.prepare(`UPDATE persona_cognitions SET status=?,updatedAt=?
      WHERE cognitionId=? AND personaId=? AND status='active'`).run(status,ts,row.cognitionId,c.personaId).changes===1;
  }

  function sanitizeCognition(row, c = null) {
    const ref = canSignCognitionRef(c) ? cognitionRefFor(c, row.cognitionId) : null;
    const isStale = Boolean(row.staleHint);
    return {
      cognitionId: row.cognitionId,
      ...(row.pastWorld && {pastWorld:true}),
      kind: row.kind,
      subject: row.subject,
      value: row.value,
      confidence: row.confidence,
      visibility: row.visibility,
      status: row.status,
      salience: row.salience ?? (['self_alias', 'owner_alias'].includes(row.kind) ? 0.95 : 0.8),
      evidenceCount: row.evidenceCount ?? 1,
      lastReinforcedAt: row.lastReinforcedAt ?? row.updatedAt ?? row.createdAt,
      ...(row.supersedesId ? { supersedesId: row.supersedesId } : {}),
      ...(row.targetHint ? { targetHint: row.targetHint } : {}),
      ...(isStale ? { staleHint: true } : {}),
      ...(isStale && row.contradictedAt != null ? { contradictedAt: row.contradictedAt } : {}),
      ...(ref ? { cognitionRef: ref } : {}),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  function cognitions(c) {
    if (!c || !id(c.personaId)) return [];
    if (c.worldInstanceId !== undefined && c.worldInstanceId !== worldInstanceId) return [];
    if (c.purpose !== undefined && c.purpose !== 'memory') return [];
    if (c.permissionVersion !== undefined) {
      if (!authorized(c)) return [];
    } else if (!person(c.personaId)?.enabled) {
      return [];
    }
    if (!hasTable('persona_cognitions')) return [];
    return withReadTx(() => availableCognitions(c, { limit: 128 }).map(r => sanitizeCognition(r)));
  }

  function recordCognition({ personaId, kind, subject, value, visibility = 'personal', sourceEventId = null, sourceSessionId = null, confidence = 1.0, at }) {
    if (personal) throw Error('FORBIDDEN');
    if (!id(personaId) || !COGNITION_KINDS.includes(kind) || !COGNITION_VISIBILITIES.includes(visibility)) {
      throw Error('INVALID_ARGUMENT');
    }
    if (!person(personaId)?.enabled) throw Error('FORBIDDEN');
    if (!text(subject, 128) || !text(value, 256) || containsToolProtocol(subject) || containsToolProtocol(value)) {
      throw Error('INVALID_ARGUMENT');
    }
    const cleanSubject = subject.trim();
    const cleanValue = value.trim();
    if ((kind === 'self_alias' || kind === 'owner_alias') && (cleanValue.length > 64 || /[\r\n]/.test(cleanValue))) {
      throw Error('INVALID_ARGUMENT');
    }
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw Error('INVALID_ARGUMENT');
    }
    if (sourceEventId !== null && !text(sourceEventId, 256)) throw Error('INVALID_ARGUMENT');
    if (sourceSessionId !== null && !text(sourceSessionId, 256)) throw Error('INVALID_ARGUMENT');
    const timestamp = at !== undefined ? at : now();
    if (!time(timestamp)) throw Error('INVALID_ARGUMENT');
    const normSubj = normalizeSubjectKey(cleanSubject);
    const normVal = normalize(cleanValue);
    const defaultSalience = ['self_alias', 'owner_alias'].includes(kind) ? 0.95 : 0.8;
    return write(() => {
      const sameSlot = db.prepare(`SELECT cognitionId,kind,subject,value,confidence,visibility,status,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint,createdAt,updatedAt
        FROM persona_cognitions WHERE personaId=? AND status='active' AND kind=? ORDER BY updatedAt DESC, rowid DESC`)
        .all(personaId, kind)
        .filter(r => normalizeSubjectKey(r.subject) === normSubj);
      const existing = sameSlot.find(r => normalize(r.value.trim()) === normVal);
      if (existing) {
        return { ...sanitizeCognition(existing), personaId, deduplicated: true, created: false };
      }
      let supersedesId = null;
      if ((kind === 'self_alias' || kind === 'owner_alias') && sameSlot.length > 0) {
        supersedesId = sameSlot[0].cognitionId;
        const updOld = db.prepare(`UPDATE persona_cognitions SET status='superseded', updatedAt=? WHERE cognitionId=? AND personaId=? AND status='active'`);
        for (const old of sameSlot) updOld.run(timestamp, old.cognitionId, personaId);
      }
      const cognitionId = randomUUID();
      db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,
        sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint)
        VALUES(?,?,?,?,?,?,?,?,?, 'active',?,?,?,?,?,?,NULL)`)
        .run(cognitionId, personaId, kind, cleanSubject, cleanValue, confidence, visibility,
          sourceEventId, sourceSessionId, timestamp, timestamp, defaultSalience, 1, timestamp, supersedesId);
      return {
        cognitionId, personaId, kind, subject: cleanSubject, value: cleanValue, confidence, visibility,
        status: 'active', salience: defaultSalience, evidenceCount: 1, lastReinforcedAt: timestamp,
        ...(supersedesId ? { supersedesId } : {}),
        createdAt: timestamp, updatedAt: timestamp, deduplicated: false, created: true,
      };
    });
  }

  function editCognition(input) {
    if (personal) throw Error('FORBIDDEN');
    return write(() => {
      if (!object(input)) throw Error('INVALID_ARGUMENT');
      const { cognitionId, personaId, subject, value } = input;
      if (!text(cognitionId, 256) || !id(personaId)) throw Error('INVALID_ARGUMENT');
      if (!person(personaId)?.enabled) throw Error('FORBIDDEN');
      if (!text(value, 512) || containsToolProtocol(value)) throw Error('INVALID_ARGUMENT');
      if (subject !== undefined && (typeof subject !== 'string' || subject.length > 128 ||
          !subject.isWellFormed() || subject.includes('\0') || containsToolProtocol(subject))) {
        throw Error('INVALID_ARGUMENT');
      }
      if (isReadOnlyDb()) throw Error('CAPABILITY_UNAVAILABLE');
      if (!hasTable('persona_cognitions')) throw Error('NOT_AVAILABLE');
      const row = db.prepare(`SELECT cognitionId, kind, subject, value
        FROM persona_cognitions WHERE cognitionId=? AND personaId=? AND status='active'`)
        .get(cognitionId, personaId);
      if (!row) throw Error('NOT_AVAILABLE');
      const nextSubject = subject !== undefined ? subject.trim() : row.subject;
      const nextValue = value.trim();
      const updatedAt = now();
      if (!time(updatedAt)) throw Error('INVALID_ARGUMENT');
      const upd = db.prepare(`UPDATE persona_cognitions SET subject=?, value=?, updatedAt=?
        WHERE cognitionId=? AND personaId=? AND status='active'`)
        .run(nextSubject, nextValue, updatedAt, cognitionId, personaId);
      if (upd.changes !== 1) throw Error('NOT_AVAILABLE');
      return { cognitionId: row.cognitionId, kind: row.kind, subject: nextSubject, value: nextValue, updatedAt };
    });
  }

  class RememberBatchAbort extends Error {
    constructor(reasonCode) {
      super(reasonCode);
      this.reasonCode = reasonCode;
    }
  }

  function applyRememberEntry(c, entry, ts, prepare) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const reject = reasonCode => ({ status: 'rejected', reasonCode });
    if (!object(entry) || !['store', 'revise', 'forget'].includes(entry.operation)) {
      return reject('INVALID_ARGUMENT');
    }
    const op = entry.operation;
    const pub = isPublicContext(c);
    const isPrivateSession = Boolean(c.sessionId && !pub);

    if (op === 'store') {
      if (!REMEMBER_KINDS.includes(entry.kind) || !text(entry.subject, 64) || !text(entry.value, 200) ||
          containsToolProtocol(entry.subject) || containsToolProtocol(entry.value) ||
          Object.hasOwn(entry, 'cognitionRef')) {
        return reject('INVALID_ARGUMENT');
      }
      if (entry.visibility !== undefined && !COGNITION_VISIBILITIES.includes(entry.visibility)) {
        return reject('INVALID_ARGUMENT');
      }
      if (entry.salience !== undefined && (!Number.isSafeInteger(entry.salience) || entry.salience < 1 || entry.salience > 10)) {
        return reject('INVALID_ARGUMENT');
      }
      if (entry.targetHint !== undefined && (entry.kind !== 'wish' || !text(entry.targetHint, 128) || containsToolProtocol(entry.targetHint))) {
        return reject('INVALID_ARGUMENT');
      }
      const allowedStoreKeys = new Set(['operation', 'kind', 'subject', 'value', 'visibility', 'salience', 'targetHint']);
      if (Object.keys(entry).some(k => !allowedStoreKeys.has(k))) return reject('INVALID_ARGUMENT');

      const cleanSubject = entry.subject.trim();
      const cleanValue = entry.value.trim();
      if ((entry.kind === 'self_alias' || entry.kind === 'owner_alias') && (cleanValue.length > 64 || /[\r\n]/.test(cleanValue))) {
        return reject('INVALID_ARGUMENT');
      }
      if (isPrivateSession && entry.visibility === 'public') {
        return reject('FORBIDDEN');
      }
      const visibility = entry.visibility ?? (pub ? 'public' : 'personal');
      const reqSalience = Number(((entry.salience ?? 8) / 10).toFixed(4));
      const cleanHint = entry.targetHint !== undefined ? entry.targetHint.trim() : null;
      const sourceEventId = text(c.triggerRef, 256) ? c.triggerRef : null;
      const sourceSessionId = pub ? 'public' : (text(c.sessionId, 256) ? c.sessionId : null);
      if (prepare) return prepare(entry,{subject:cleanSubject,value:cleanValue,visibility,salience:reqSalience,targetHint:cleanHint});
      const normSubj = normalizeSubjectKey(cleanSubject);
      const normVal = normalize(cleanValue);
      const reinforceMatch = row => {
        const nextCount = (row.evidenceCount ?? 1) + 1;
        const nextSalience = Number(Math.min(1.0, Math.max(row.salience ?? 0.8, reqSalience) + 0.05).toFixed(4));
        if (row.soulRow) {
          db.prepare(`UPDATE cognition_soul SET body=json_set(body,'$.evidenceCount',?,'$.salience',?,
            '$.lastReinforcedAt',?,'$.updatedAt',?) WHERE rowid=? AND personaId=? AND status='active'`)
            .run(nextCount,nextSalience,ts,ts,row.soulRow,c.personaId);
        } else {
          db.prepare(`UPDATE persona_cognitions SET evidenceCount=?, salience=?, lastReinforcedAt=?, updatedAt=? WHERE cognitionId=?`)
            .run(nextCount, nextSalience, ts, ts, row.cognitionId);
        }
        const ref = cognitionRefFor(c, row.cognitionId);
        return {
          status: 'deduplicated',
          kind: row.kind,
          subject: row.subject,
          value: row.value,
          visibility: row.visibility,
          salience: nextSalience,
          evidenceCount: nextCount,
          ...(row.targetHint ? { targetHint: row.targetHint } : {}),
          ...(ref ? { cognitionRef: ref } : {}),
        };
      };

      const isAliasKind = entry.kind === 'self_alias' || entry.kind === 'owner_alias';
      const sameKindRows = db.prepare(`SELECT cognitionId,kind,subject,value,confidence,visibility,status,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint,createdAt,updatedAt
        FROM persona_cognitions WHERE personaId=? AND status='active' AND kind=? ORDER BY updatedAt DESC, rowid DESC`)
        .all(c.personaId, entry.kind);
      if (visibility==='personal') sameKindRows.push(...carriedCognitions(c).filter(r=>r.kind===entry.kind));
      const sameSubjRows = sameKindRows.filter(r => normalizeSubjectKey(r.subject) === normSubj);

      if (isAliasKind) {
        const exactAlias = sameSubjRows.find(r => normalize(r.value.trim()) === normVal);
        if (exactAlias) return reinforceMatch(exactAlias);
        if (sameSubjRows.length > 0) {
          const oldAlias = sameSubjRows[0];
          for (const row of sameSubjRows) replaceCognition(c,row,'superseded',ts);
          const newId = randomUUID();
          db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,
            sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint)
            VALUES(?,?,?,?,?,?,?,?,?, 'active',?,?,?,?,?,?,?)`)
            .run(newId, c.personaId, entry.kind, cleanSubject, cleanValue, 1.0, visibility,
              sourceEventId, sourceSessionId, ts, ts, reqSalience, 1, ts, oldAlias.cognitionId, cleanHint);
          const ref = cognitionRefFor(c, newId);
          return {
            status: 'revised',
            kind: entry.kind,
            subject: cleanSubject,
            value: cleanValue,
            visibility,
            salience: reqSalience,
            ...(cleanHint ? { targetHint: cleanHint } : {}),
            ...(ref ? { cognitionRef: ref } : {}),
          };
        }
      } else {
        // Step 1: same (kind, normalizedSubject) with privacy redline
        const isGenericSubj = GENERIC_COGNITION_SUBJECTS.has(normSubj);
        const eligibleSameSubj = sameSubjRows.filter(r => !(r.visibility === 'personal' && visibility === 'public'));
        const exactMatch = eligibleSameSubj.find(r => normalize(r.value.trim()) === normVal);
        if (exactMatch) return reinforceMatch(exactMatch);
        if (eligibleSameSubj.length > 0) {
          const nearMatch = eligibleSameSubj.find(r =>
            !hasConflictingEntities(`${cleanSubject} ${cleanValue}`, `${r.subject} ${r.value}`) &&
            !negPolarityMismatch(cleanValue, r.value) &&
            (bigramDice(cleanValue, r.value) >= 0.45 || samePolarityContainment(cleanValue, r.value))
          );
          if (nearMatch) {
            return reinforceMatch(nearMatch);
          }
          if (!isGenericSubj) {
            const old = eligibleSameSubj[0];
            // State evolution / revision on same (kind, normalizedSubject)
            if (replaceCognition(c,old,'superseded',ts)) {
            const newId = randomUUID();
            const nextCount = (old.evidenceCount ?? 1) + 1;
            db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,
              sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint)
              VALUES(?,?,?,?,?,?,?,?,?, 'active',?,?,?,?,?,?,?)`)
              .run(newId, c.personaId, entry.kind, cleanSubject, cleanValue, 1.0, visibility,
                sourceEventId, sourceSessionId, ts, ts, reqSalience, nextCount, ts, old.cognitionId, cleanHint ?? old.targetHint ?? null);
            const ref = cognitionRefFor(c, newId);
            return {
              status: 'revised',
              kind: entry.kind,
              subject: cleanSubject,
              value: cleanValue,
              visibility,
              salience: reqSalience,
              evidenceCount: nextCount,
              ...((cleanHint ?? old.targetHint) ? { targetHint: cleanHint ?? old.targetHint } : {}),
              ...(ref ? { cognitionRef: ref } : {}),
            };
            }
          }
        }

        // Step 2: cross-subject compatible-kind near-duplicate guard
        const myGroup = COGNITION_COMPAT_GROUP[entry.kind];
        if (myGroup && normVal.length >= 10) {
          const compatRows = db.prepare(`SELECT cognitionId,kind,subject,value,confidence,visibility,status,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint,createdAt,updatedAt
            FROM persona_cognitions WHERE personaId=? AND status='active' AND visibility=?
            ORDER BY salience DESC, updatedAt DESC, rowid DESC`)
            .all(c.personaId, visibility);
          for (const r of compatRows) {
            if (COGNITION_COMPAT_GROUP[r.kind] !== myGroup) continue;
            if (normalize(r.value.trim()).length < 10) continue;
            if (hasConflictingEntities(`${cleanSubject} ${cleanValue}`, `${r.subject} ${r.value}`)) continue;
            if (negPolarityMismatch(cleanValue, r.value)) continue;
            const simSubj = bigramDice(cleanSubject, r.subject);
            const simVal = bigramDice(cleanValue, r.value);
            const cont = containmentRatio(cleanValue, r.value, 12);
            if ((simSubj >= 0.60 && simVal >= 0.38) || simVal >= 0.54 || cont >= 0.80) {
              return reinforceMatch(r);
            }
          }
        }
      }

      const cognitionId = randomUUID();
      db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,
        sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint)
        VALUES(?,?,?,?,?,?,?,?,?, 'active',?,?,?,?,?,NULL,?)`)
        .run(cognitionId, c.personaId, entry.kind, cleanSubject, cleanValue, 1.0, visibility,
          sourceEventId, sourceSessionId, ts, ts, reqSalience, 1, ts, cleanHint);

      const activeCount = db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId=? AND status='active'`).get(c.personaId).n;
      if (activeCount > 96) {
        const overflow = activeCount - 96;
        const toForget = db.prepare(`SELECT cognitionId FROM persona_cognitions
          WHERE personaId=? AND status='active' AND kind NOT IN ('self_alias','owner_alias')
          ORDER BY salience ASC, coalesce(lastReinforcedAt, updatedAt, createdAt) ASC, updatedAt ASC, rowid ASC
          LIMIT ?`).all(c.personaId, overflow);
        const updForget = db.prepare(`UPDATE persona_cognitions SET status='forgotten', updatedAt=? WHERE cognitionId=?`);
        for (const row of toForget) updForget.run(ts, row.cognitionId);
      }

      const ref = cognitionRefFor(c, cognitionId);
      return {
        status: 'remembered',
        kind: entry.kind,
        subject: cleanSubject,
        value: cleanValue,
        visibility,
        salience: reqSalience,
        evidenceCount: 1,
        ...(cleanHint ? { targetHint: cleanHint } : {}),
        ...(ref ? { cognitionRef: ref } : {}),
      };
    }

    if (op === 'revise') {
      if (!text(entry.cognitionRef, 128) || !text(entry.value, 200) || containsToolProtocol(entry.value) ||
          Object.hasOwn(entry, 'kind') || Object.hasOwn(entry, 'targetHint')) {
        return reject('INVALID_ARGUMENT');
      }
      if (entry.subject !== undefined && (!text(entry.subject, 64) || containsToolProtocol(entry.subject))) {
        return reject('INVALID_ARGUMENT');
      }
      if (entry.visibility !== undefined && !COGNITION_VISIBILITIES.includes(entry.visibility)) {
        return reject('INVALID_ARGUMENT');
      }
      if (entry.salience !== undefined && (!Number.isSafeInteger(entry.salience) || entry.salience < 1 || entry.salience > 10)) {
        return reject('INVALID_ARGUMENT');
      }
      const allowedReviseKeys = new Set(['operation', 'cognitionRef', 'subject', 'value', 'visibility', 'salience']);
      if (Object.keys(entry).some(k => !allowedReviseKeys.has(k))) return reject('INVALID_ARGUMENT');
      if (isPrivateSession && entry.visibility === 'public') return reject('FORBIDDEN');
      if (!canSignCognitionRef(c)) return reject('NOT_AVAILABLE');

      const cleanValue = entry.value.trim();
      const sourceEventId = text(c.triggerRef, 256) ? c.triggerRef : null;
      const sourceSessionId = pub ? 'public' : (text(c.sessionId, 256) ? c.sessionId : null);

      const activeRows = referenceCandidates(c);
      const old = activeRows.find(r => cognitionRefFor(c, r.cognitionId) === entry.cognitionRef);
      if (!old) return reject('NOT_AVAILABLE');
      if ((old.kind === 'self_alias' || old.kind === 'owner_alias') && (cleanValue.length > 64 || /[\r\n]/.test(cleanValue))) {
        return reject('INVALID_ARGUMENT');
      }
      const newSubject = entry.subject !== undefined ? entry.subject.trim() : old.subject;
      const newVisibility = entry.visibility ?? old.visibility;
      const newSalience = entry.salience !== undefined
        ? Number((entry.salience / 10).toFixed(4))
        : (old.salience ?? (['self_alias', 'owner_alias'].includes(old.kind) ? 0.95 : 0.8));
      if (prepare) return prepare(entry,{subject:newSubject,value:cleanValue,visibility:newVisibility,salience:newSalience},old);
      const newId = randomUUID();
      if (old.soulRow && newVisibility!=='personal') return reject('FORBIDDEN');
      if (!replaceCognition(c,old,'superseded',ts)) return reject('NOT_AVAILABLE');
      db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,
        sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint)
        VALUES(?,?,?,?,?,?,?,?,?, 'active',?,?,?,?,?,?,?)`)
        .run(newId, c.personaId, old.kind, newSubject, cleanValue, old.confidence ?? 1.0, newVisibility,
          sourceEventId, sourceSessionId, ts, ts, newSalience, 1, ts, old.cognitionId, old.targetHint ?? null);
      const ref = cognitionRefFor(c, newId);
      return {
        status: 'revised',
        kind: old.kind,
        subject: newSubject,
        value: cleanValue,
        visibility: newVisibility,
        salience: newSalience,
        ...(old.targetHint ? { targetHint: old.targetHint } : {}),
        ...(ref ? { cognitionRef: ref } : {}),
      };
    }

    // op === 'forget'
    if (!text(entry.cognitionRef, 128) || Object.keys(entry).some(k => k !== 'operation' && k !== 'cognitionRef')) {
      return reject('INVALID_ARGUMENT');
    }
    if (!canSignCognitionRef(c)) return reject('NOT_AVAILABLE');
    const activeRows = referenceCandidates(c);
    const old = activeRows.find(r => cognitionRefFor(c, r.cognitionId) === entry.cognitionRef);
    if (!old && prepare) {
      const record=personalRelations(c).find(r=>relationRef(c,r)===entry.cognitionRef);
      if (record) return prepare(entry,null,{kind:'relationship_note',record});
    }
    if (!old) return reject('NOT_AVAILABLE');
    if (prepare) return prepare(entry,null,old);
    if (!replaceCognition(c,old,'forgotten',ts)) return reject('NOT_AVAILABLE');
    return {
      status: 'forgotten',
      kind: old.kind,
      subject: old.subject,
      value: old.value,
    };
  }

  // A native profile grant covers sanitized sessionless experiences. It
  // cannot turn a self-only input into an owner-visible derived assertion.
  const ownerInput=r=>!!r && (!!r.owner || (r.category==='history' && r.independent && !r.session));
  function referenceCandidates(c) {
    const rows=availableCognitions(c,{limit:personal ? 512 : 256});
    if (personal && c.turnId && hasTable('soul_turn_sources')) {
      const ids=turnSources(db,c.turnId).filter(r=>r.category==='cognition').map(r=>r.memoryId);
      if (ids.length) rows.push(...availableCognitions(c,{ids,limit:512}));
    }
    return rows;
  }
  function rememberInputs(c,refs) {
    const pools=new Map();
    return refs.map(ref=>{
      if (!pools.has(ref.category)) {
        const rows=ref.category==='cognition'
          ? ownCognitions(c,{limit:512,ids:refs.filter(r=>r.category==='cognition').map(r=>r.memoryId)})
          : personal.list(c,ref.category,{limit:512,ids:refs.filter(r=>r.category===ref.category).map(r=>r.memoryId)});
        pools.set(ref.category,new Map(rows.map(r=>[r.memoryId,r])));
      }
      return pools.get(ref.category).get(ref.memoryId);
    });
  }
  function notebookInputs(c,visible) {
    if (!personal || visible?.status!=='notes' || !visible.entries?.length) return;
    const rows=personal.list(personalContext(c),'note',{purpose:'notebook',limit:512});
    const byRef=new Map(rows.map(r=>[r.body.noteRef,r]));
    const selected=visible.entries.map(e=>byRef.get(e.noteRef));
    if (selected.some(r=>!r)) throw Error('STALE_VERSION');
    turnSources(db,c.turnId,selected);
  }

  function provisional(c,{memoryId,revision},category) {
    db.prepare(`INSERT OR REPLACE INTO soul_turn_grants VALUES(?,?,?,?)`).run(c.turnId,memoryId,revision,category);
  }
  function restrictTurn(c) {
    if (!personal || portableTurn(db,c.turnId)) return;
    // Narrow later descendants before their provisional source. This is
    // an audience restriction, not a retraction of the original choice.
    const grants=db.prepare('SELECT * FROM soul_turn_grants WHERE turnId=? ORDER BY rowid DESC').all(c.turnId);
    for (const grant of grants) {
      const ctx=personalContext(c);
      const row=personal.list(ctx,grant.category,{ids:[grant.memoryId],limit:1}).find(r=>r.memoryId===grant.memoryId);
      if (row?.revision===grant.revision && row.independent) {
        personal.put(ctx,{...revisionOf(row),independent:false,body:row.body,tick:clock(),administrative:true,narrowOnly:true,ownerProof:!!row.owner});
      }
    }
    if (grants.length) db.prepare('DELETE FROM soul_turn_grants WHERE turnId=?').run(c.turnId);
  }

  function pendingNative(c,name,args) {
    if (!db.isTransaction || !id(c.turnId) || !id(c.callId) || !id(c.attemptId) || !c.leaseId || !hasTable('native_calls')) return false;
    return !!db.prepare(`SELECT 1 FROM native_calls n JOIN turns t USING(turnId)
      WHERE n.turnId=? AND n.callId=? AND n.digest=? AND n.attemptId=? AND n.state='pending'
      AND t.personaId=? AND t.leaseId=? AND t.state='running' AND t.expiresAt>?`)
      .get(c.turnId,c.callId,digest([name,args]),c.attemptId,c.personaId,c.leaseId,now());
  }

  // Store is not a correction. Only an explicit revise may replace a different
  // assertion on the same subject. The lookup includes archived assertions.
  function assertionKey({kind,subject,value,targetHint}) {
    return digest([kind,normalizeSubjectKey(subject),normalizeSubjectKey(value),targetHint??null]);
  }
  function exactAssertion(c,item) {
    const {kind,subject,value,targetHint=null}=item;
    const rows=ownCognitions(c,{purpose:'sleep',kind,exact:{subject,value,targetHint},limit:1});
    return rows.find(r=>assertionKey(r.body)===assertionKey(item));
  }

  function rememberPersonal(c,args,ts) {
    const reject=reasonCode=>({status:'rejected',reasonCode});
    if (!pendingNative(c,'remember',args) || !canSignCognitionRef(c)) return reject('FORBIDDEN');
    const ctx=personalContext(c);
    const portable=!ctx.public && !c.sessionId && portableSource(c.turnId,c.personaId,c.permissionVersion,c.triggerRef);
    const targets=new Set(),subjects=new Set(),commands=[];
    const prepare=(entry,fields,old)=>{
      const kind=old?.kind ?? entry.kind;
      let status=entry.operation==='forget' ? 'forgotten' : old ? 'revised' : 'remembered';
      if (fields) {
        const item={kind,targetHint:old?.targetHint,...fields};
        const key=assertionKey(item);
        if (subjects.has(key)) return reject('CONFLICT');
        subjects.add(key);
        const match=exactAssertion(ctx,item);
        if (old && match && old.record.memoryId!==match.memoryId) return reject('CONFLICT');
        if (!old && match) {
          old={...match.body,record:match};
          status='deduplicated';
        }
        if (fields.visibility==='public' && (!ctx.public || old && !old.record.public)) return reject('FORBIDDEN');
      }
      const prior=old?.record;
      if (prior && targets.has(prior.memoryId)) return reject('CONFLICT');
      if (prior) targets.add(prior.memoryId);
      const dedup=status==='deduplicated';
      const body=dedup ? {...prior.body,evidenceCount:(old.evidenceCount ?? 1)+1,lastReinforcedAt:ts,
        salience:Math.min(1,Math.max(old.salience ?? 0.8,fields.salience)+0.05)} :
        fields && {...(prior?.body ?? {}),kind,...fields,confidence:old?.confidence ?? 1,
        evidenceCount:1,createdAt:old?.createdAt ?? ts,updatedAt:ts,lastReinforcedAt:ts,
        staleHint:false,contradictedAt:null,sourceEventId:null};
      const independent=portable && (!prior || !!prior.independent);
      const record=dedup ? {...revisionOf(prior),body,tick:clock(),administrative:true,reinforcementOnly:true} :
        {...(prior ? revisionOf(prior) : {category:'cognition',sourceId:randomUUID()}),
        body,status:body?'active':'forgotten',tick:clock(),session:c.sessionId ?? '',independent,
        public:ctx.public && fields?.visibility==='public',
        owner:!prior || !!prior.owner};
      commands.push({record,status,old});
      return {status};
    };
    // Validate every item, including unknown owner fields and repeated targets,
    // before registering the first command in the outer writer's transaction.
    for (const entry of args.items ?? [args]) {
      const checked=applyRememberEntry(c,entry,ts,prepare);
      if (checked.status==='rejected') return checked;
    }
    if (personal.compatible?.(ctx,[...targets])===false) return reject('CONFLICT');
    const refs=turnSources(db,c.turnId);
    const inputs=rememberInputs(ctx,refs);
    // Never drop an unavailable input or treat it as merely self-only.
    // Pure forgetting can still narrow rights without deriving new content.
    if (commands.some(x=>x.record.body)) {
      if (inputs.some(r=>!r)) return reject('STALE_VERSION');
      if (commands.some(x=>!x.record.body && refs.some(r=>r.memoryId===x.record.memoryId))) return reject('CONFLICT');
    }
    const owner=inputs.every(ownerInput);
    const sources=refs.filter(r=>!targets.has(r.memoryId)).map(sourceOf);
    const results=commands.map(({record,status,old})=>{
      const dedup=status==='deduplicated';
      const allowOwner=record.owner && (dedup || owner);
      const {memoryId,revision}=personal.put(ctx,{...record,owner:allowOwner,
        ownerProof:allowOwner && digest([c.turnId,c.callId,status,'owner-profile']),sources:dedup || !record.body ? [] : sources});
      if (!record.body) return {status,kind:old.kind};
      if (dedup) {
        db.prepare('UPDATE soul_turn_grants SET revision=? WHERE turnId=? AND memoryId=?').run(revision,c.turnId,memoryId);
        turnSources(db,c.turnId,[old.record]);
      } else if (record.independent) provisional(c,{memoryId,revision},'cognition');
      const {kind,subject,value,visibility,salience,evidenceCount,targetHint}=record.body;
      return {status,kind,subject,value,visibility,salience,evidenceCount,
        ...(targetHint && {targetHint}),cognitionRef:cognitionRefFor(c,digest([memoryId,revision]))};
    });
    onCognitionChanged?.(c);
    return args.items ? {status:'batch',count:results.length,results} : results[0];
  }

  function remember(c, args) {
    const reject = reasonCode => ({ status: 'rejected', reasonCode });
    if (isReadOnlyDb()) return reject('CAPABILITY_UNAVAILABLE');
    if (!c || (c.worldInstanceId !== undefined && c.worldInstanceId !== worldInstanceId) ||
        !authorized(c) || (c.purpose !== undefined && c.purpose !== 'memory')) {
      return reject('FORBIDDEN');
    }
    if (!hasTable('persona_cognitions')) return reject('NOT_AVAILABLE');
    if (!object(args)) return reject('INVALID_ARGUMENT');

    const isBatch = Object.hasOwn(args, 'items');
    if (isBatch) {
      if (Object.keys(args).length !== 1 || !Array.isArray(args.items) ||
          args.items.length < 1 || args.items.length > 4) {
        return reject('INVALID_ARGUMENT');
      }
    } else if (!['store', 'revise', 'forget'].includes(args.operation)) {
      return reject('INVALID_ARGUMENT');
    }

    const ts = now();
    if (!time(ts)) return reject('NEEDS_ATTENTION');

    const runAtomic = fn => {
      if (!db.isTransaction) return write(fn);
      db.exec('SAVEPOINT remember_tx');
      try {
        const out = fn();
        db.exec('RELEASE remember_tx');
        return out;
      } catch (err) {
        db.exec('ROLLBACK TO remember_tx; RELEASE remember_tx');
        throw err;
      }
    };

    if (personal) return runAtomic(()=>rememberPersonal(c,args,ts));
    const apply = entry => {
      const before = soulFor && db.prepare('SELECT coalesce(max(rowid),0) n FROM persona_cognitions').get().n;
      const result = applyRememberEntry(c,entry,ts);
      if (result.status==='remembered' || result.status==='revised') grantNewCognition(c,before);
      return result;
    };
    if (!isBatch) {
      return runAtomic(() => {
        const res = apply(args);
        if (res.status === 'rejected') return res;
        onCognitionChanged?.(c);
        return res;
      });
    }

    try {
      return runAtomic(() => {
        const results = [];
        for (const entry of args.items) {
          const res = apply(entry);
          if (res.status === 'rejected') throw new RememberBatchAbort(res.reasonCode);
          results.push(res);
        }
        onCognitionChanged?.(c);
        return { status: 'batch', count: results.length, results };
      });
    } catch (err) {
      if (err instanceof RememberBatchAbort) return reject(err.reasonCode);
      throw err;
    }
  }

  function cleanAliasCandidate(rawCandidate, hadClosingQuote) {
    if (typeof rawCandidate !== 'string') return '';
    let v = rawCandidate.trim().replace(/^[「"'《“‘]+|[」"'》”’]+$/gu, '').trim();
    if (!hadClosingQuote) {
      const suffixRe = /(?:好不好|行不行|可不可以|可以吗|好吗|行吗|对不对|对吗|怎么样|可以不|行不|好不|好呀|好啊|好嘛|好啦|吗|呢|吧|呀|哦|啊|啦|嘛)$/u;
      while (v.length >= 2) {
        const next = v.replace(suffixRe, '');
        if (next === v || !next.length) break;
        v = next;
      }
    }
    return v;
  }

  function extractAndRecord({ personaId, speaker, text: rawText, selfSpoken = false, sourceEventId = null, sourceSessionId = null, at }) {
    if (!id(personaId) || !person(personaId)?.enabled) throw Error('FORBIDDEN');
    if (selfSpoken === true || typeof rawText !== 'string' || !rawText.trim() || containsToolProtocol(rawText)) return [];
    const input = rawText.normalize('NFKC');
    const isNegated = index => /(?:别|不要|别再|不再|不是|勿|莫)$/u.test(input.slice(Math.max(0, index - 6), index));
    const visibility = sourceSessionId === 'public' ? 'public' : 'personal';
    const ownerSubject = !speaker || ['owner', '主人', '来信人', 'user'].includes(String(speaker).trim())
      ? 'owner' : String(speaker).trim().slice(0, 128);
    const timestamp = at !== undefined ? at : now();
    const recorded = [];
    const seen = new Set();

    const tryMatch = (regex, kind, subject) => {
      for (const m of input.matchAll(regex)) {
        if (isNegated(m.index ?? 0)) continue;
        const hadQuote = /[」"'》”’]$/u.test(m[0]);
        const candidate = cleanAliasCandidate(m[1], hadQuote);
        if (!candidate || candidate.length > 24) continue;
        const key = `${kind}:${subject}:${normalize(candidate)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        recorded.push(recordCognition({
          personaId, kind, subject, value: candidate, visibility,
          sourceEventId, sourceSessionId, confidence: 1.0, at: timestamp,
        }));
      }
    };

    tryMatch(/以后(?:就)?(?:叫|称呼)你(?:为|做)?\s*[「"'《“‘]?([\p{L}\p{N}_-]{1,24})[」"'》”’]?/gu, 'self_alias', 'self');
    tryMatch(/从现在开始(?:你)?叫\s*[「"'《“‘]?([^，。！？,.!?\s"'「」《》“”‘’]{1,24})[」"'》”’]?/gu, 'self_alias', 'self');
    tryMatch(/\b(?:call yourself|call you|your name is now)\s+["'“‘]?([^\s.,!?"'”’]{1,24})["'”’]?/giu, 'self_alias', 'self');

    tryMatch(/以后(?:就)?(?:叫|称呼)我(?:为|做)?\s*[「"'《“‘]?([\p{L}\p{N}_-]{1,24})[」"'》”’]?/gu, 'owner_alias', ownerSubject);
    tryMatch(/从现在开始(?:我)?叫\s*[「"'《“‘]?([^，。！？,.!?\s"'「」《》“”‘’]{1,24})[」"'》”’]?/gu, 'owner_alias', ownerSubject);
    tryMatch(/\bcall me\s+["'“‘]?([^\s.,!?"'”’]{1,24})["'”’]?/giu, 'owner_alias', ownerSubject);

    return recorded;
  }

  function rememberOneChat({ personaId, permissionVersion, room, sessionId, bindingVersion, seq, speaker, text: rawText, selfSpoken = false, occurredAt, sourceEventId = null, extract, mention, mentions, sender }) {
    if (!id(personaId)) throw Error('INVALID_ARGUMENT');
    if (extract !== undefined && typeof extract !== 'boolean') throw Error('INVALID_ARGUMENT');
    const p = person(personaId);
    const pv = permissionVersion ?? p?.permissionVersion;
    if (!p?.enabled || !time(pv) || !pv || p.permissionVersion !== pv) throw Error('FORBIDDEN');
    if (typeof rawText !== 'string' || !rawText.trim() || containsToolProtocol(rawText)) {
      return { status: 'skipped', extracted: [] };
    }
    const cleanText = rawText.trim().slice(0, 1024);
    let historySessionKey, sourceSessionId;
    if (room === 'public') {
      historySessionKey = publicMemoryKey(pv);
      sourceSessionId = 'public';
    } else if (id(sessionId)) {
      const bv = bindingVersion ?? pv;
      if (!time(bv) || !bv) throw Error('INVALID_ARGUMENT');
      historySessionKey = digest([sessionId, bv]);
      sourceSessionId = id(room) ? room : sessionId;
    } else if (id(room)) {
      const bv = bindingVersion ?? pv;
      if (!time(bv) || !bv) throw Error('INVALID_ARGUMENT');
      const privKey = sessionKey({
        channelPluginId: 'ema-town',
        accountRef: 'local',
        ownerId: 'owner',
        scope: 'private',
        senderRef: 'owner',
        externalConversationRef: room,
        audienceRef: 'owner',
        bindingVersion: bv,
      });
      historySessionKey = digest([privKey, bv]);
      sourceSessionId = room;
    } else {
      throw Error('NEEDS_ATTENTION');
    }

    const cleanSpeaker = text(speaker) ? speaker.trim() : '来信人';
    const source = selfSpoken === true ? 'speech.self' : 'message.received';
    const description = selfSpoken === true ? { text: cleanText } : { speaker: cleanSpeaker, text: cleanText };
    const ts = time(occurredAt) ? occurredAt : Math.floor(now() / 1000);
    const naturalKey = sourceEventId ?? (seq !== undefined ? `seq:${seq}` : digest([room ?? '', historySessionKey, Boolean(selfSpoken), description]));
    const eventId = digest(['rememberChat', room ?? '', historySessionKey, naturalKey]);
    const commitRef = digest(['rememberChat-commit', personaId, pv, room ?? '', historySessionKey, naturalKey]);
    const params = binding({ personaId, permissionVersion: pv }, historySessionKey);
    const fingerprint = digest([...params, eventId, commitRef, source, ts, description]);

    const hasMentionsArg = Array.isArray(mentions) && mentions.length > 0;
    const mentionMatches = hasMentionsArg
      ? mentions.includes(personaId)
      : (Array.isArray(mentions) && mentions.length === 0 && mention === undefined)
        ? false
        : (mention === undefined || mention === personaId);
    const shouldExtract = !personal && selfSpoken !== true && extract !== false && (
      room !== 'public' ||
      extract === true ||
      (mentionMatches && (sender === undefined || sender == null))
    );

    const priorChain = [];
    let walkKey = historySessionKey;
    let walkVer = pv;
    let walkGen = p.runtimeGeneration;
    for (let hop = 0; hop < 64; hop++) {
      const prior = getPriorContinuity(personaId, walkVer, walkGen);
      if (!prior || prior.previousPermission !== walkVer - 1) break;
      const priorPv = prior.previousPermission;
      let priorKey = null;
      if (room === 'public') {
        priorKey = (walkKey === prior.currentPublic && prior.previousPublic)
          ? prior.previousPublic
          : publicMemoryKey(priorPv);
      } else if (walkKey === prior.currentSession) {
        priorKey = prior.previousSession;
      } else if (id(room)) {
        const priorPrivKey = sessionKey({
          channelPluginId: 'ema-town',
          accountRef: 'local',
          ownerId: 'owner',
          scope: 'private',
          senderRef: 'owner',
          externalConversationRef: room,
          audienceRef: 'owner',
          bindingVersion: priorPv,
        });
        priorKey = digest([priorPrivKey, priorPv]);
      }
      if (!priorKey) break;
      priorChain.push({ priorPv, priorKey });
      walkKey = priorKey;
      walkVer--;
      walkGen--;
    }

    return write(() => {
      const old = db.prepare(`SELECT fingerprint FROM cognition_history WHERE worldInstanceId=? AND personaId=? AND eventId=?`)
        .get(worldInstanceId, personaId, eventId) ??
        db.prepare(`SELECT fingerprint FROM cognition_history WHERE worldInstanceId=? AND commitRef=?`)
          .get(worldInstanceId, commitRef);
      if (old) {
        if (old.fingerprint !== fingerprint) throw Error('CONFLICT');
        const extracted = !shouldExtract ? [] : extractAndRecord({
          personaId, speaker: cleanSpeaker, text: cleanText, selfSpoken: false,
          sourceEventId: eventId, sourceSessionId, at: now(),
        });
        return { status: 'deduplicated', eventId, session: historySessionKey, extracted };
      }
      for (const { priorPv, priorKey } of priorChain) {
        const priorEventId = digest(['rememberChat', room ?? '', priorKey, naturalKey]);
        const priorCommitRef = digest(['rememberChat-commit', personaId, priorPv, room ?? '', priorKey, naturalKey]);
        const priorOld = db.prepare(`SELECT eventId FROM cognition_history WHERE worldInstanceId=? AND personaId=? AND eventId=?`)
          .get(worldInstanceId, personaId, priorEventId) ??
          db.prepare(`SELECT eventId FROM cognition_history WHERE worldInstanceId=? AND commitRef=?`)
            .get(worldInstanceId, priorCommitRef);
        if (priorOld) {
          const extracted = !shouldExtract ? [] : extractAndRecord({
            personaId, speaker: cleanSpeaker, text: cleanText, selfSpoken: false,
            sourceEventId: priorEventId, sourceSessionId, at: now(),
          });
          return { status: 'deduplicated', eventId: priorEventId, session: priorKey, extracted };
        }
      }
      const projection = project(source, description, ts, null);
      const learnedAt = now();
      requireEvidence(time(learnedAt));
      const { version } = db.prepare(`SELECT coalesce(max(version),0)+1 version FROM cognition_history WHERE ${scope}`).get(...params);
      db.prepare(`INSERT INTO cognition_history(worldInstanceId,personaId,permissionVersion,session,version,eventId,
        commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,
        opposesVersion,claimKey,claimValue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(...params, version, eventId, commitRef, fingerprint, source, ts, null, learnedAt, null,
          JSON.stringify(projection), null, null, null, null, null, null);
      indexHistoryEntry({ personaId, permissionVersion: pv, session: historySessionKey, version, eventId, source, occurredAt: ts, projection });
      const extracted = !shouldExtract ? [] : extractAndRecord({
        personaId, speaker: cleanSpeaker, text: cleanText, selfSpoken: false,
        sourceEventId: eventId, sourceSessionId, at: learnedAt,
      });
      return { status: 'remembered', eventId, session: historySessionKey, version, extracted };
    });
  }

  function rememberChat(input) {
    if (!object(input)) throw Error('INVALID_ARGUMENT');
    if (input.extract !== undefined && typeof input.extract !== 'boolean') throw Error('INVALID_ARGUMENT');
    if (input.kind === 'read' && Array.isArray(input.entries)) {
      const results = [];
      for (const entry of input.entries) {
        if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) continue;
        if (entry.extract !== undefined && typeof entry.extract !== 'boolean') throw Error('INVALID_ARGUMENT');
        const entryMentioned = Array.isArray(entry.mentions) && entry.mentions.length > 0
          ? entry.mentions.includes(input.personaId)
          : entry.mention === input.personaId;
        const entryExtract = input.extract === false || entry.extract === false
          ? false
          : input.room === 'public'
            ? (entry.extract === true || (entry.sender == null && entryMentioned))
            : true;
        results.push(rememberOneChat({
          personaId: input.personaId,
          permissionVersion: input.permissionVersion,
          room: input.room,
          seq: entry.seq,
          speaker: entry.speaker ?? entry.sender ?? '来信人',
          text: entry.text,
          selfSpoken: entry.sender === input.personaId,
          occurredAt: entry.at,
          sourceEventId: entry.seq !== undefined ? `msg:${entry.seq}` : null,
          extract: entryExtract,
          mention: entry.mention,
          mentions: entry.mentions,
          sender: entry.sender,
        }));
      }
      return { status: 'remembered', count: results.length, results };
    }
    if (input.kind === 'send' && !input.personaId && input.sender) {
      return rememberOneChat({
        personaId: input.sender,
        permissionVersion: input.permissionVersion,
        room: input.room,
        seq: input.seq,
        speaker: input.sender,
        text: input.text,
        selfSpoken: true,
        occurredAt: time(input.at) ? Math.floor(input.at / 1000) : input.occurredAt,
        sourceEventId: input.seq !== undefined ? `msg:${input.seq}` : input.turnId ?? null,
        extract: input.extract,
      });
    }
    return rememberOneChat(input);
  }

  function syncEditedChatEvent(input) {
    if (!object(input)) throw Error('INVALID_ARGUMENT');
    const { personaId, room, seq, newText } = input;
    if (!id(personaId) || (room !== 'public' && !id(room)) || !time(seq)) {
      throw Error('INVALID_ARGUMENT');
    }
    if (typeof newText !== 'string' || !newText.trim() || !newText.isWellFormed() ||
        newText.includes('\0') || containsToolProtocol(newText)) {
      throw Error('INVALID_ARGUMENT');
    }
    const cleanText = newText.trim().slice(0, 1024);
    const p = person(personaId);
    const pv = p?.permissionVersion;
    if (!p?.enabled || !time(pv) || !pv) throw Error('FORBIDDEN');

    let historySessionKey;
    if (room === 'public') {
      historySessionKey = publicMemoryKey(pv);
    } else {
      const privKey = sessionKey({
        channelPluginId: 'ema-town',
        accountRef: 'local',
        ownerId: 'owner',
        scope: 'private',
        senderRef: 'owner',
        externalConversationRef: room,
        audienceRef: 'owner',
        bindingVersion: pv,
      });
      historySessionKey = digest([privKey, pv]);
    }

    const sessionChain = [{ pv, key: historySessionKey }];
    let walkKey = historySessionKey;
    let walkVer = pv;
    let walkGen = p.runtimeGeneration;
    for (let hop = 0; hop < 64; hop++) {
      let prior = getPriorContinuity(personaId, walkVer, walkGen);
      if (!prior && walkGen === undefined) {
        const hasSucc = hasTable('cognition_successors');
        const hasCont = hasTable('cognition_continuity');
        if (hasSucc && hasCont) {
          prior = db.prepare(`SELECT * FROM cognition_successors WHERE personaId=? AND permissionVersion=?
            UNION ALL SELECT * FROM cognition_continuity WHERE personaId=? AND permissionVersion=? LIMIT 1`)
            .get(personaId, walkVer, personaId, walkVer);
        } else if (hasSucc || hasCont) {
          const tbl = hasSucc ? 'cognition_successors' : 'cognition_continuity';
          prior = db.prepare(`SELECT * FROM ${tbl} WHERE personaId=? AND permissionVersion=? LIMIT 1`)
            .get(personaId, walkVer);
        }
      }
      if (!prior || prior.previousPermission !== walkVer - 1) break;
      const priorPv = prior.previousPermission;
      let priorKey = null;
      if (room === 'public') {
        priorKey = (walkKey === prior.currentPublic && prior.previousPublic)
          ? prior.previousPublic
          : publicMemoryKey(priorPv);
      } else if (walkKey === prior.currentSession) {
        priorKey = prior.previousSession;
      } else if (id(room)) {
        const priorPrivKey = sessionKey({
          channelPluginId: 'ema-town',
          accountRef: 'local',
          ownerId: 'owner',
          scope: 'private',
          senderRef: 'owner',
          externalConversationRef: room,
          audienceRef: 'owner',
          bindingVersion: priorPv,
        });
        priorKey = digest([priorPrivKey, priorPv]);
      }
      if (!priorKey) break;
      sessionChain.push({ pv: priorPv, key: priorKey });
      walkKey = priorKey;
      walkVer--;
      if (Number.isSafeInteger(walkGen)) walkGen--;
    }

    const candidateKeys = [];
    const seenKeys = new Set();
    for (const entry of sessionChain) {
      if (!seenKeys.has(entry.key)) {
        seenKeys.add(entry.key);
        candidateKeys.push(entry.key);
      }
      if (room !== 'public') {
        const rawKey = digest([room, entry.pv]);
        if (!seenKeys.has(rawKey)) {
          seenKeys.add(rawKey);
          candidateKeys.push(rawKey);
        }
      }
    }

    const candidateEventIds = [];
    const seenEventIds = new Set();
    for (const key of candidateKeys) {
      for (const naturalKey of [`msg:${seq}`, `seq:${seq}`]) {
        const eid = digest(['rememberChat', room ?? '', key, naturalKey]);
        if (!seenEventIds.has(eid)) {
          seenEventIds.add(eid);
          candidateEventIds.push(eid);
        }
      }
    }

    return write(() => {
      if (!hasTable('cognition_history')) return { updated: 0 };
      const selHist = db.prepare(`SELECT permissionVersion, session, version, eventId, commitRef, fingerprint, source, occurredAt, projection, claimValue
        FROM cognition_history WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
      const updHist = db.prepare(`UPDATE cognition_history
        SET projection=?, fingerprint=?, claimValue=?
        WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
      const hasFts = hasFtsTable();
      const delFts = hasFts
        ? db.prepare('DELETE FROM cognition_fts WHERE worldInstanceId=? AND personaId=? AND eventId=?')
        : null;
      const insFts = hasFts
        ? db.prepare(`INSERT INTO cognition_fts(tokens, worldInstanceId, personaId, permissionVersion, session, eventId, category)
            VALUES(?,?,?,?,?,?,?)`)
        : null;
      const hasMeta = hasTable('cognition_memory_meta');
      const selMeta = hasMeta
        ? db.prepare('SELECT ftsIndexed FROM cognition_memory_meta WHERE worldInstanceId=? AND personaId=? AND eventId=?')
        : null;
      const insMeta = hasMeta
        ? db.prepare(`INSERT OR IGNORE INTO cognition_memory_meta(
            worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
          ) VALUES(?,?,?,?,0,NULL,'vivid',NULL,?,?,NULL)`)
        : null;
      const updMeta = hasMeta
        ? db.prepare('UPDATE cognition_memory_meta SET ftsIndexed=? WHERE worldInstanceId=? AND personaId=? AND eventId=?')
        : null;

      let updated = 0;
      let ftsTouched = false;
      for (const candidateEventId of candidateEventIds) {
        const row = selHist.get(worldInstanceId, personaId, candidateEventId);
        if (!row) continue;
        let proj;
        try { proj = JSON.parse(row.projection); } catch { continue; }
        if (!object(proj)) continue;
        const prevDesc = object(proj.description) ? proj.description : {};
        const oldText = typeof prevDesc.text === 'string' ? prevDesc.text : null;
        const nextDesc = {
          ...prevDesc,
          text: cleanText,
          ...(typeof prevDesc.summary === 'string' && oldText !== null && prevDesc.summary === oldText ? { summary: cleanText } : {}),
        };
        const nextProj = {
          ...proj,
          description: nextDesc,
          ...(typeof proj.summary === 'string' && oldText !== null && proj.summary === oldText ? { summary: cleanText } : {}),
        };
        const nextProjJson = JSON.stringify(nextProj);
        const nextFp = digest([
          worldInstanceId, personaId, row.permissionVersion, row.session,
          row.eventId, row.commitRef, row.source, row.occurredAt, nextDesc,
        ]);
        let nextClaimValue = row.claimValue;
        if (row.claimValue !== null && row.claimValue !== undefined && oldText !== null) {
          if (row.claimValue === oldText) nextClaimValue = cleanText;
          else if (row.claimValue === digest(oldText)) nextClaimValue = digest(cleanText);
        }
        updHist.run(nextProjJson, nextFp, nextClaimValue, worldInstanceId, personaId, row.eventId);

        if (hasFts) {
          delFts.run(worldInstanceId, personaId, row.eventId);
          const tokens = ftsTokenizeText(descriptionHaystack(nextDesc));
          if (tokens) {
            insFts.run(tokens, worldInstanceId, personaId, row.permissionVersion, row.session, row.eventId, nextProj.category ?? 'reported');
          }
          ftsTouched = true;
        }
        if (hasMeta) {
          const existingMeta = selMeta.get(worldInstanceId, personaId, row.eventId);
          const ftsDone = hasFts ? 1 : 0;
          if (!existingMeta) {
            const importance = computeImportance(row.source, nextProj);
            const stabilityDays = computeStabilityDays(importance);
            insMeta.run(worldInstanceId, personaId, row.eventId, importance, ftsDone, stabilityDays);
          } else if (existingMeta.ftsIndexed !== ftsDone) {
            updMeta.run(ftsDone, worldInstanceId, personaId, row.eventId);
          }
        }
        updated++;
      }
      if (ftsTouched && hasFts) {
        db.exec("INSERT INTO cognition_fts(cognition_fts) VALUES('flush')");
      }
      return { updated };
    });
  }

  function lookupNotes(c, query, tokens, pub) {
    if (!personal && typeof notesLookup !== 'function') return [];
    const raw = personal ? personal.list({...c,public:pub},'note',{purpose:tokens?'context':'recall',query,tokens:tokens??[],limit:64})
      .map(record=>({...record.body,record})) : (notesLookup.length > 0 && notesLookup.length <= 2)
      ? (notesLookup(c, { limit: 64, query, publicOnly: pub }) ?? [])
      : (notesLookup(c.personaId, c.permissionVersion, c.runtimeGeneration, query, { publicOnly: pub }) ?? []);
    if (!Array.isArray(raw)) return [];
    const q = query ? normalize(query.trim()) : '';
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const out = [];
    for (const note of raw) {
      if (!note || (pub && note.audience !== 'owner')) continue;
      if (containsToolProtocol(note.title) || containsToolProtocol(note.text)) continue;
      const hay = normalize(`${note.title ?? ''}\n${note.text ?? ''}`);
      const matched = tokens?.length
        ? tokens.some(t => hay.includes(t))
        : (!q || hay.includes(q) || (terms.length > 1 && terms.every(t => hay.includes(t))));
      if (!matched) continue;
      out.push(note);
    }
    return out;
  }

  // Keep proof alongside the actual projection, outside all model/UI payloads.
  const selections=new WeakMap();
  const personalContext=c=>({...c,public:isPublicContext(c)});
  const revisionOf=r=>({category:r.category,sourceId:r.sourceId,origin:r.origin,memoryId:r.memoryId,
    expectedRevision:r.revision,session:r.session ?? '',independent:!!r.independent,owner:!!r.owner,public:!!r.public});
  const sourceOf=({origin,category,sourceId})=>({origin,category,sourceId});
  // These operators constrain retrieval only. They never create facts or
  // authorize actions. Personal sequence, not a comparison of town clocks,
  // determines the earliest available match.
  const words=new Intl.Segmenter('zh',{granularity:'word'});
  function searchClues(query,tokens) {
    const date=query.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
    const parsed=date ? Date.parse(date+'T00:00:00Z') : undefined;
    const day=date ? (Number.isFinite(parsed) && new Date(parsed).toISOString().startsWith(date) ? parsed/1000 : NaN) : undefined;
    const oldest=/第一次|最早/.test(query);
    const raw=query.replace(date??'','').replace(/第一次|最早/g,' ').trim();
    const direct=raw.split(/\s+/).filter(Boolean).slice(0,8);
    // Keep a short world name intact in e.g. 重返云港: the general word
    // segmenter may split it into two discarded single characters.
    const joined=direct.length===1 ? raw.split(/(首次来到|再次回到|初访|抵达|到达|归来|重返|返回|离开|出发)/u).filter(Boolean) : [];
    const parts=joined.length>1 ? joined : [...words.segment(raw)].filter(s=>s.isWordLike && s.segment.length>=2).map(s=>s.segment);
    const synonyms=expandSynsetTerms(raw);
    const expanded=[...new Set([...parts,...(tokens??[]),...synonyms])].slice(0,24);
    return {day,oldest,direct,synonyms,parts:parts.slice(0,8),expanded,overview:/概览|近况|概况|总结/.test(raw)};
  }
  function covers(summary,event) {
    if (summary.kind!=='summary' || event.kind!=='history' || !event.record) return false;
    const ids=summary.record.body.sourceEventIds??[];
    return ids.includes(event.record.memoryId) ||
      (summary.record.origin===event.record.origin && ids.includes(event.record.sourceId));
  }
  function foldPersonal(hits,shown=[]) {
    const seen=new Set(shown.map(h=>h.eventId)),selected=[...shown];
    // Keep one representative per ordinary completed outcome, not one
    // fictional event. Distinct dates remain addressable by direct lookup.
    const outcomes=new Set();
    const progress=new Set(shown.map(h=>h.record?.body.activityGroup).filter(Boolean));
    for (const h of hits) {
      if (seen.has(h.eventId) || selected.some(s=>covers(s,h) || covers(h,s))) continue;
      const group=h.record?.body.activityGroup;
      if (group && h.fragment.source==='activity.progressed' && progress.has(group)) continue;
      if (group) progress.add(group);
      const d=h.fragment.description;
      if (h.record && h.stimuliMatchScore>0 && h.fragment.source==='activity.ended' &&
          d.status==='completed' && d.action && !d.reasonCode && !d.choice && !d.partial) {
        const key=digest([h.record.origin,h.record.session,d]);
        if (outcomes.has(key)) continue;
        outcomes.add(key);
      }
      seen.add(h.eventId);selected.push(h);
    }
    return selected.slice(shown.length);
  }
  function personalHits(c,purpose,{query='',tokens,surfaceOnly=false,scope='all',ids}={}) {
    const ctx=personalContext(c),hits=[],refSec=clock?.() ?? 0;
    const {day,oldest,direct,synonyms,parts,expanded,overview}=searchClues(query,tokens);
    if (day!==undefined && !Number.isFinite(day)) return [];
    const options={purpose,scope,oldest,day,ids,limit:128};
    const constrained=oldest || day!==undefined;
    for (const category of ids || constrained ? ['history'] : ['history','summary']) {
      const rows=new Map();
      const add=opts=>{
        const split=category==='history' && !oldest && opts.tokens.length>0;
        const recent=personal.list(ctx,category,{...options,...opts,...(split && {limit:64})});
        for (const r of recent) rows.set(r.memoryId,r);
        if (split && recent.length===64) {
          for (const r of personal.list(ctx,category,{...options,...opts,oldest:true,limit:64})) rows.set(r.memoryId,r);
        }
      };
      if (direct.length) add({tokens:direct,allTerms:true});
      const segmented=direct.length===1 && parts.length>1;
      if (segmented && !rows.size) add({tokens:parts,allTerms:true});
      if (constrained && direct.length===1 && !rows.size && synonyms.length) add({tokens:synonyms});
      if (!direct.length || (!constrained && !rows.size && expanded.length)) add({tokens:expanded});
      for (const r of rows.values()) {
        if (ids && !ids.includes(r.memoryId) || scope==='personal' && r.session || scope==='public' && !r.public ||
            scope==='session' && (!ctx.sessionId || r.session!==ctx.sessionId)) continue;
        const row={...r.body,session:r.session};
        const common={record:r,eventId:r.memoryId,kind:category,importance:row.importance ?? 0.5};
        const flags={shareable:!!r.public,...(r.pastWorld && {pastWorld:true})};
        const history=category==='history';
        const hay=history ? historyHaystack(row) : normalize([row.summaryText,...(row.semanticTags??[])].join(' '));
        const exact=direct.length && (direct.every(t=>hay.includes(t)) || segmented && parts.every(t=>hay.includes(t)));
        const matched=expanded.filter(t=>hay.includes(t));
        const synonym=direct.length===1 && synonyms.some(t=>hay.includes(t));
        if (!exact && !synonym && (direct.length || expanded.length) && (constrained || !matched.length)) continue;
        const score=exact ? 100 : synonym ? 2 : matched.reduce((n,t)=>n+(t.length>=3?2:1),0);
        if (history) {
          const reachability=effectiveReachability(row,refSec);
          if (surfaceOnly && reachability!=='vivid' || purpose==='context' && reachability==='archived') continue;
          row.assertion=assertion(row,null);
          hits.push({...common,reachability,stimuliMatchScore:score,fragment:{...fragment(row,query),...flags}});
        } else {
          row.semanticTags=JSON.stringify(row.semanticTags);
          row.sourceEventIds=JSON.stringify(row.sourceEventIds);
          hits.push({...common,stimuliMatchScore:score,fragment:{...buildSummaryFragment(row,null),...flags}});
        }
      }
    }
    // Chat bodies remain local and are never looked up through another session.
    const key=session(c);
    if (!ids && !constrained && key && !ctx.public && ['all','session'].includes(scope)) {
      const seen=new Set(hits.filter(h=>!h.record.pastWorld).map(h=>h.record.sourceId));
      for (const h of readScope(c,key,query,purpose,false,{withMeta:true,surfaceOnly,limit:policy.recallWindow})) {
        if (seen.has(h.eventId) || !['message.received','speech.self'].includes(h.fragment.source)) continue;
        const score=tokens ? scoreStimuliMatch(h.fragment.description,tokens) : 0;
        if (!tokens || score) hits.push({...h,stimuliMatchScore:score});
      }
    }
    // A date plus a tag can refer to an episode whose own words do not
    // contain that tag. Read only explicitly cited, still available originals.
    if (day!==undefined && direct.length && !hits.length) {
      const summaries=personal.list(ctx,'summary',{purpose,scope,tokens:direct,allTerms:true,limit:8});
      for (const source of summaries) {
        const hay=normalize([source.body.summaryText,...(source.body.semanticTags??[])].join(' '));
        if (!direct.every(t=>hay.includes(t))) continue;
        const citations=source.body.sourceEventIds;
        if (!citations?.length) continue;
        const ids=personal.citationIds?.(ctx,source.origin,citations) ?? citations;
        for (const record of personal.list(ctx,'history',{...options,ids,limit:16})) {
          const row={...record.body,session:record.session};
          if (!ids.includes(record.memoryId) || row.occurredAt<day || row.occurredAt>=day+86400) continue;
          const reachability=effectiveReachability(row,refSec);
          if (surfaceOnly && reachability!=='vivid' || purpose==='context' && reachability==='archived') continue;
          row.assertion=assertion(row,null);
          hits.push({record,eventId:record.memoryId,kind:'history',importance:row.importance,reachability,
            association:{source},stimuliMatchScore:2,fragment:{...fragment(row,query),shareable:!!record.public,
              ...(record.pastWorld && {pastWorld:true})}});
        }
      }
    }
    if (oldest) return hits.slice(0,1);
    const strong=purpose==='recall' && hits.some(h=>h.stimuliMatchScore===100);
    const clarity=h=>REACHABILITY_RANK[h.reachability] ?? 0;
    const preferred=h=>Number(h.kind===(overview?'summary':'history'));
    return (strong ? hits.filter(h=>h.stimuliMatchScore===100) : hits).sort((a,b)=>b.stimuliMatchScore-a.stimuliMatchScore || preferred(b)-preferred(a) || clarity(a)-clarity(b) ||
      (query || tokens ? (b.importance ?? 0.5)-(a.importance ?? 0.5) : 0) ||
      (a.fragment.ageSeconds ?? 0)-(b.fragment.ageSeconds ?? 0));
  }
  // Resolve the link and its target independently of recency. The summary's
  // protection dependencies are NOT evidence of an association or coverage.
  function personalAssociations(c,purpose,hits,limit,options={}) {
    const primary=new Set(hits.filter(h=>h.record?.category==='history').map(h=>h.record.memoryId));
    if (!primary.size) return [];
    const links=new Map();
    for (const source of personal.list(personalContext(c),'summary',{purpose,scope:options.scope,tokens:[...primary],limit:64})) {
      for (const {from,to,weight} of source.body.associations ?? []) {
        const peer=primary.has(from) ? to : primary.has(to) ? from : null;
        if (peer && !primary.has(peer) && (!links.has(peer) || links.get(peer).weight<weight)) links.set(peer,{weight,source});
      }
    }
    if (!links.size) return [];
    const ids=[...links.keys()].sort((a,b)=>links.get(b).weight-links.get(a).weight).slice(0,128);
    return foldPersonal(personalHits(c,purpose,{...options,ids}).map(h=>({...h,association:links.get(h.record.memoryId)}))
      .sort((a,b)=>b.association.weight-a.association.weight),hits).slice(0,limit);
  }
  function strengthen(c,hits,mode) {
    const seen=new Set();
    for (const {record:r} of hits) {
      if (r?.category!=='history' || seen.has(r.memoryId)) continue;
      seen.add(r.memoryId);
      personal.reinforce(personalContext(c),r,{...reinforced(r.body,clock(),mode),
        recallCount:(r.body.recallCount ?? 0)+1,lastRecalledAt:now(),elapsedSeconds:0},mode);
    }
  }
  function adopt(c,view,onMaterial) {
    if (!personal) return;
    const hits=[...(selections.get(view.memoryCues) ?? []),...(selections.get(view.memories) ?? [])];
    // Inspect selected originals before prompt compaction drops source/scope.
    // A stable assertion's old session is provenance, not a chat fragment.
    if (onMaterial) for (const {fragment} of hits) if (fragment) onMaterial(fragment);
    const sources=hits.flatMap(h=>[h.record,h.association?.source]);
    turnSources(db,c.turnId,sources);
    adoptPlan(c,view.plan);
    strengthen(c,hits,'emerge');
  }
  function adoptPlan(c,plan) {
    if (!personal || !plan) return;
    const sources=planSources(plan);
    const refs=new Set(plan.relations?.map(r=>r.cognitionRef).filter(Boolean));
    if (refs.size) sources.push(...personalRelations(c).filter(r=>refs.has(relationRef(c,r))));
    if (sources.length) turnSources(db,c.turnId,sources);
  }

  function soulHits(c,query,tokens,surfaceOnly=false) {
    if (!personalReader(c)) return [];
    const refSec = resolveWorldRefSec(c.personaId);
    const latest = personalVersion(c.personaId,c.permissionVersion);
    const hits = [];
    const purpose = query ? 'recall' : 'context';
    for (const r of foreignRows(c,'history',purpose)) {
      const row = r.body;
      const stimuliMatchScore = tokens ? scoreStimuliMatch(row.description,tokens) : 0;
      if (tokens ? !stimuliMatchScore : !matchesRecallQuery(row.description,query)) continue;
      Object.assign(row,advanceAge(r,row,refSec,latest));
      const reachability = effectiveReachability(row,refSec);
      if (surfaceOnly && reachability!=='vivid') continue;
      row.assertion = assertion(row,null);
      const frag = fragment(row,query);
      hits.push({kind:'history',soulRow:r.rowid,body:row,importance:row.importance,reachability,stimuliMatchScore,
        fragment:{...frag,shareable:false,pastWorld:true}});
    }
    for (const r of foreignRows(c,'summary',purpose)) {
      const row = {...r.body,semanticTags:JSON.stringify(r.body.semanticTags),sourceEventIds:JSON.stringify(r.body.sourceEventIds)};
      const stimuliMatchScore = tokens ? scoreSummaryStimuli(row,tokens) : 0;
      if (tokens ? !stimuliMatchScore : !matchesSummaryQuery(row,query)) continue;
      hits.push({kind:'summary',soulRow:r.rowid,stimuliMatchScore,
        fragment:{...buildSummaryFragment(row,null),shareable:false,pastWorld:true}});
    }
    return hits.sort((a,b)=>(b.stimuliMatchScore-a.stimuliMatchScore) ||
      ((a.fragment.ageSeconds ?? 0)-(b.fragment.ageSeconds ?? 0)));
  }
  function reinforceSoul(c,hits,mode) {
    const episodes = hits.filter(h=>h.soulRow && h.kind==='history');
    if (!episodes.length || isReadOnlyDb()) return;
    const refSec = resolveWorldRefSec(c.personaId);
    const latest = personalVersion(c.personaId,c.permissionVersion);
    const update = db.prepare(`UPDATE cognition_soul SET atTick=?,atVersion=?,body=?
      WHERE rowid=? AND personaId=? AND localPermission=? AND category='history'`);
    for (const {soulRow,body} of episodes) {
      const row = {...body,...reinforced(body,refSec,mode),recallCount:body.recallCount+1,lastRecalledAt:now(),elapsedSeconds:0};
      delete row.assertion;
      update.run(refSec,latest,JSON.stringify(row),soulRow,c.personaId,c.permissionVersion);
    }
  }

  function emerge(c, stimuliText = '', opts = {}) {
    const emptyPersonaCognitions = () => ({ aliases: [], preferencesAndTraits: [], relationships: [], wishes: [], facts: [] });
    const includeLegacy = opts.bionicMemory !== true;
    const promptCompact = opts.promptCompact === true;
    const focusGated = promptCompact || opts.focalText !== undefined;
    if (!readable(c, 'context')) {
      return includeLegacy
        ? { selfCognitions: [], personaCognitions: emptyPersonaCognitions(), workingMemory: [], relevantMemories: [], recentLife: [] }
        : { personaCognitions: emptyPersonaCognitions(), workingMemory: [], relevantMemories: [] };
    }
    const pub = isPublicContext(c, opts);
    if (personal && pub) c={...c,isPublicRoom:true};
    const expandedStimuliText = expandTextWithSynsets(stimuliText);
    const tokens = expandTokensWithSynsets(stimuliText, tokenizeStimuli(stimuliText));
    const effectiveFocalRaw = opts.focalText !== undefined ? opts.focalText : stimuliText;
    const strippedFocal = focusGated ? stripGreetingNoise(effectiveFocalRaw) : effectiveFocalRaw;
    const baseFocalTokens = focusGated ? tokenizeStimuli(strippedFocal) : tokenizeStimuli(stimuliText);
    const focalTokens = focusGated
      ? (strippedFocal ? expandTokensWithSynsets(strippedFocal, baseFocalTokens) : [])
      : tokens;
    const cogTokens = focusGated ? focalTokens : tokens;
    return withReadTx(() => {
      let allCognitions = availableCognitions(pub ? {...c,isPublicRoom:true} : c, {
        purpose:'context',orderBy: 'salience DESC, evidenceCount DESC, updatedAt DESC, rowid DESC',
        limit: 128,
      });
      if (personal && cogTokens.length) {
        const related=relatedCognitions(c,'context',normalize(strippedFocal??''),cogTokens,64);
        allCognitions=[...new Map([...related,...allCognitions].map(r=>[r.cognitionId,r])).values()].slice(0,128);
      }
      // Inspect the actual selections before prompt compaction discards their
      // provenance. Never classify an input by matching its rendered words.
      const shownCognitions = new Set(), residueHits = [];
      const toCognitionItem = row => {
        shownCognitions.add(row);
        const san = sanitizeCognition(row, c);
        return promptCompact ? compactCognitionForPrompt(san) : san;
      };
      const aliases = (personal ? personalAliases(c,'context') :
        allCognitions.filter(r=>r.kind==='self_alias' || r.kind==='owner_alias').slice(0,6)).map(toCognitionItem);

      const prefKinds = new Set(['preference', 'trait', 'growth_trait', 'boundary', 'habit']);
      const rawPreferencesAndTraits = allCognitions
        .filter(r => prefKinds.has(r.kind))
        .sort((a, b) => (b.salience - a.salience) || (b.evidenceCount - a.evidenceCount) || (b.updatedAt - a.updatedAt))
        .slice(0, 6);
      const preferencesAndTraits = rawPreferencesAndTraits.map(toCognitionItem);

      const relKinds = new Set(['relationship_note', 'relation_fact']);
      const presentTargets = new Set(['owner', '主人']);
      if (Array.isArray(opts.presentActors)) {
        for (const name of opts.presentActors) {
          if (typeof name === 'string' && name.trim()) presentTargets.add(normalize(name.trim()));
        }
      }
      const relationships = allCognitions
        .filter(r => {
          if (!relKinds.has(r.kind)) return false;
          const ns = normalize(r.subject);
          const nv = normalize(r.value);
          if (presentTargets.has(ns)) return true;
          for (const target of presentTargets) {
            if (ns.includes(target) || target.includes(ns)) return true;
          }
          return cogTokens.length > 0 && cogTokens.some(t => nv.includes(t) || ns.includes(t));
        })
        .sort((a, b) => (b.salience - a.salience) || (b.evidenceCount - a.evidenceCount) || (b.updatedAt - a.updatedAt))
        .slice(0, 4)
        .map(toCognitionItem);

      const rawWishes = allCognitions
        .filter(r => r.kind === 'wish')
        .sort((a, b) => (b.salience - a.salience) || (b.updatedAt - a.updatedAt))
        .slice(0, 4);
      const wishes = rawWishes.map(toCognitionItem);

      const facts = allCognitions
        .filter(r => r.kind === 'fact' && cogTokens.length > 0 && cogTokens.some(t => normalize(r.value).includes(t) || normalize(r.subject).includes(t)))
        .sort((a, b) => (b.salience - a.salience) || (b.updatedAt - a.updatedAt))
        .slice(0, 4)
        .map(toCognitionItem);

      const personaCognitions = { aliases, preferencesAndTraits, relationships, wishes, facts };
      let selfCognitions;
      if (includeLegacy) {
        selfCognitions = [];
        const seenCogIds = new Set();
        for (const item of [...aliases, ...preferencesAndTraits, ...relationships, ...wishes, ...facts]) {
          if (seenCogIds.has(item.cognitionId)) continue;
          seenCogIds.add(item.cognitionId);
          selfCognitions.push(item);
        }
      }

      const relevantHits = [];
      const currentKey = session(c);
      const pubKey = publicMemoryKey(c.permissionVersion);
      const refSec = resolveWorldRefSec(c.personaId);

      // L1 workingMemory: <= 48h (172800s), max 8 items (current session non-lifeOnly + personal physical lifeOnly)
      const wmScopes = [];
      if (pub) {
        wmScopes.push({ key: pubKey, lifeOnly: false });
        if (pubKey !== '') wmScopes.push({ key: '', lifeOnly: true });
      } else if (currentKey === '') {
        wmScopes.push({ key: '', lifeOnly: false });
      } else if (currentKey !== null) {
        wmScopes.push({ key: currentKey, lifeOnly: false });
        if (c.privateLifeRecall === true) wmScopes.push({ key: '', lifeOnly: true });
      }
      const wmScopeTargets = wmScopes.map(s => ({
        ...s,
        permissionVersion: c.permissionVersion,
        runtimeGeneration: c.runtimeGeneration,
      }));
      const priorWm = !personal && getPriorContinuity(c.personaId, c.permissionVersion, c.runtimeGeneration);
      if (priorWm && priorWm.previousPermission === c.permissionVersion - 1) {
        for (const s of wmScopes) {
          let priorKey = null;
          if (s.key === '') priorKey = '';
          else if (s.key === priorWm.currentSession) priorKey = c.privateLifeRecall ? priorWm.previousSession : null;
          else if (s.key === priorWm.currentPublic) priorKey = priorWm.previousPublic;
          if (priorKey !== null) {
            wmScopeTargets.push({
              key: priorKey,
              lifeOnly: s.lifeOnly,
              permissionVersion: priorWm.previousPermission,
              runtimeGeneration: priorWm.runtimeGeneration - 1,
            });
          }
        }
      }
      const wmSeen = new Set();
      const candidates=personal ? personalHits(c,'context') : [];
      let wmCandidates = candidates.filter(h=>h.kind==='history' && h.reachability==='vivid' &&
        (h.fragment.ageSeconds ?? refSec-h.fragment.occurredAt)<=172800);
      for (const { key, lifeOnly, permissionVersion: wmPv, runtimeGeneration: wmRg } of personal ? [] : wmScopeTargets) {
        const rows = readScope({ ...c, permissionVersion: wmPv, runtimeGeneration: wmRg }, key, '', 'emerge', lifeOnly, {
          window: 16,
          limit: 16,
          withMeta: true,
        });
        for (const h of rows) {
          const occ = h.fragment?.occurredAt ?? 0;
          if ((h.fragment.ageSeconds ?? (refSec - occ)) > 172800) continue;
          const k = h.eventId ?? `${h.fragment.source}:${occ}:${JSON.stringify(h.fragment.description)}`;
          if (wmSeen.has(k)) continue;
          wmSeen.add(k);
          wmCandidates.push(h);
        }
      }
      if (personal) wmCandidates.sort((a,b)=>(a.fragment.ageSeconds ?? refSec-a.fragment.occurredAt)-(b.fragment.ageSeconds ?? refSec-b.fragment.occurredAt));
      else if (promptCompact) {
        wmCandidates = foldWorkingMemoryCandidates(wmCandidates);
      } else {
        wmCandidates.sort((a, b) => ((b.fragment.occurredAt ?? 0) - (a.fragment.occurredAt ?? 0)) || ((b.fragment.version ?? 0) - (a.fragment.version ?? 0)));
      }
      const wmShown = (personal ? foldPersonal(wmCandidates) : wmCandidates).slice(0, 8);
      const workingMemory = wmShown.map(h =>
        promptCompact ? compactMemoryForPrompt(h.fragment, refSec, { clipLong: false }) : h.fragment
      );

      const emergeScopes = [];
      if (pub) {
        emergeScopes.push({ key: pubKey, lifeOnly: false });
        emergeScopes.push({ key: '', lifeOnly: true });
      } else {
        if (currentKey === '') {
          emergeScopes.push({ key: '', lifeOnly: false });
          if (pubKey !== '') emergeScopes.push({ key: pubKey, lifeOnly: false });
        } else if (currentKey !== null) {
          emergeScopes.push({ key: currentKey, lifeOnly: false });
          if (c.privateLifeRecall === true) emergeScopes.push({ key: '', lifeOnly: true });
          if (pubKey !== currentKey) emergeScopes.push({ key: pubKey, lifeOnly: false });
        }
      }
      const authorizedScopes = personal ? [] : authorizedScopesFor(c, 'context', { explicitScopes: emergeScopes });

      const maxRelevant = promptCompact ? 8 : 12;
      const maxVividPlusSummary = promptCompact ? 6 : 12;
      const maxVivid = promptCompact ? 6 : 8;
      const maxSummary = 4;
      const seenEvents = new Set();
      if (personal || promptCompact) {
        for (const h of wmShown) {
          if (h.eventId) seenEvents.add(h.eventId);
        }
      }
      let vividCount = 0;
      let fadedCount = 0;
      let summaryCount = 0;
      const pushEmergeHit = (h, { isAssociation = false, activeTokens = focalTokens } = {}) => {
        const k = h.eventId ?? `${h.fragment.scope}:${h.fragment.version}:${h.fragment.occurredAt}`;
        if (seenEvents.has(k)) return;
        if (h.kind === 'history') {
          if (h.reachability === 'archived') return;
          if (h.reachability === 'faded') {
            if (activeTokens.length < 2) return;
            if (!isAssociation && !((h.bm25Rel ?? 0) >= 1.5 || (h.stimuliMatchScore ?? 0) >= 2 || (h.importance ?? 0.5) >= 0.78)) {
              return;
            }
            if (fadedCount >= 2) return;
            fadedCount++;
            h = { ...h, fragment: { ...h.fragment, clarity: 'fuzzy' } };
          } else {
            if (vividCount >= maxVivid || (vividCount + summaryCount) >= maxVividPlusSummary) return;
            vividCount++;
          }
        } else if (h.kind === 'summary') {
          if (summaryCount >= maxSummary || (vividCount + summaryCount) >= maxVividPlusSummary) return;
          summaryCount++;
          h = { ...h, fragment: { ...h.fragment, clarity: 'summary' } };
        }
        seenEvents.add(k);
        relevantHits.push(h);
      };

      const runTokenSearch = (searchText, searchTokens, { maxAdd = maxRelevant, allowFaded = true } = {}) => {
        if (!searchTokens.length) return;
        const startLen = relevantHits.length;
        const ftsSearchText = expandTextWithSynsets(searchText);
        const ftsQuery = !isSingleCharQuery(searchText) ? ftsQueryFor(ftsSearchText, { mode: 'or' }) : '';
        if (ftsQuery && hasFtsTable()) {
          const ftsHits = ftsSearchScopes({
            c, scopes: authorizedScopes, ftsQuery, query: '', stimuliTokens: searchTokens,
            limit: maxRelevant, withShareable: true, pub, excludeArchived: true,
          });
          for (const h of ftsHits) {
            if (relevantHits.length - startLen >= maxAdd) break;
            pushEmergeHit(h, { activeTokens: allowFaded ? searchTokens : [] });
          }
        }

        if (relevantHits.length === startLen) {
          for (const { key, lifeOnly } of emergeScopes) {
            const hits = readScope(c, key, '', 'emerge', lifeOnly, {
              window: policy.recallWindow,
              limit: maxRelevant,
              tokens: searchTokens,
              withShareable: true,
              withMeta: true,
              excludeArchived: true,
            });
            for (const h of hits) {
              if (relevantHits.length - startLen >= maxAdd) break;
              pushEmergeHit(h, { activeTokens: allowFaded ? searchTokens : [] });
            }
          }
          for (const h of scanSummariesInScopes({ c, scopes: authorizedScopes, query: '', stimuliTokens: searchTokens, limit: 4, pub })) {
            if (relevantHits.length - startLen >= maxAdd) break;
            pushEmergeHit(h, { activeTokens: searchTokens });
          }
        }
      };

      if (!personal && !pub && focalTokens.length) {
        for (const hit of soulHits(c,'',focalTokens)) pushEmergeHit(hit);
      }
      if (personal) {
        const clues=focalTokens.length ? focalTokens : opts.isInitiative ? tokenizeStimuli(opts.placeName ?? '') : [];
        const hits=clues.length ? personalHits(c,'context',{tokens:clues,query:normalize(strippedFocal??'')}) : candidates.filter(h=>h.kind==='summary');
        for (const h of foldPersonal(hits,wmShown)) pushEmergeHit(h,{activeTokens:clues});
        const seeds=hits.filter(h=>seenEvents.has(h.eventId));
        for (const h of personalAssociations(c,'context',seeds,4)) pushEmergeHit(h,{isAssociation:true,activeTokens:clues});
        if (clues.length && !pub) {
          for (const note of lookupNotes(c,'',clues,pub).slice(0,2)) {
            const {kind,title,text,progress}=note;
            relevantHits.push({kind:'note',record:note.record,fragment:{source:'town_notes',category:'note',kind,audience:note.audience,
              shareable:false,occurredAt:note.at,description:{kind,title,text,...(progress && {progress})},assertion:{state:'selfReported'}}});
          }
        }
      } else if (focusGated) {
        if (focalTokens.length > 0) {
          runTokenSearch(strippedFocal, focalTokens, { maxAdd: maxRelevant });
        }
        // Only during initiative turns with insufficient focal hits, supplement up to 3 items from scene.place.name
        if (opts.isInitiative === true && relevantHits.length < 3) {
          const placeText = typeof opts.placeName === 'string' ? opts.placeName.trim() : '';
          const placeTokens = placeText ? tokenizeStimuli(placeText) : [];
          if (placeTokens.length > 0) {
            runTokenSearch(placeText, placeTokens, { maxAdd: 3 - relevantHits.length, allowFaded: false });
          }
        }

        // 1-hop memory_associations diffusion (strictly within authorizedScopes)
        if (relevantHits.length > 0 && relevantHits.length < maxRelevant) {
          const assoc = expandAssociations({
            c, primaryHits: relevantHits, scopes: authorizedScopes, query: '',
            withShareable: true, limit: Math.min(4, maxRelevant - relevantHits.length), pub, excludeArchived: true,
          });
          for (const h of assoc) pushEmergeHit(h, { isAssociation: true, activeTokens: focalTokens });
        }

        if (focalTokens.length > 0 && typeof notesLookup === 'function') {
          const matchedNotes = new Map();
          const noteQueries = !(notesLookup.length > 0 && notesLookup.length <= 2)
            ? [normalize(strippedFocal).slice(0, 128), ...focalTokens.slice(0, 6)]
            : [normalize(strippedFocal).slice(0, 128)];
          for (const nq of noteQueries) {
            if (!nq) continue;
            for (const note of lookupNotes(c, nq, focalTokens, pub)) {
              const nk = `${note.kind}:${note.title}:${note.at}`;
              if (!matchedNotes.has(nk)) {
                matchedNotes.set(nk, {
                  fragment: {
                    source: 'town_notes',
                    category: 'note',
                    kind: note.kind,
                    audience: note.audience,
                    shareable: note.audience === 'owner',
                    occurredAt: note.at,
                    description: { kind: note.kind, title: note.title, text: note.text, ...(note.progress && { progress: note.progress }) },
                    assertion: { state: 'selfReported' },
                  },
                  kind: 'note',
                });
              }
            }
          }
          const noteLimit = promptCompact ? 2 : 4;
          for (const nh of [...matchedNotes.values()].slice(0, noteLimit)) {
            if (relevantHits.length >= maxRelevant) {
              const replaceIdx = relevantHits.findLastIndex(x => x.kind === 'history' && x.reachability !== 'faded');
              if (replaceIdx >= 0) relevantHits.splice(replaceIdx, 1, nh);
            } else {
              relevantHits.push(nh);
            }
          }
        }
      } else if (tokens.length > 0) {
        const ftsQuery = !isSingleCharQuery(stimuliText) ? ftsQueryFor(expandedStimuliText, { mode: 'or' }) : '';
        if (ftsQuery && hasFtsTable()) {
          const ftsHits = ftsSearchScopes({
            c, scopes: authorizedScopes, ftsQuery, query: '', stimuliTokens: tokens,
            limit: policy.emerge, withShareable: true, pub, excludeArchived: true,
          });
          for (const h of ftsHits) pushEmergeHit(h, { activeTokens: tokens });
        }

        if (relevantHits.length === 0) {
          for (const { key, lifeOnly } of emergeScopes) {
            const hits = readScope(c, key, '', 'emerge', lifeOnly, {
              window: policy.recallWindow,
              limit: policy.emerge,
              tokens,
              withShareable: true,
              withMeta: true,
              excludeArchived: true,
            });
            for (const h of hits) pushEmergeHit(h, { activeTokens: tokens });
          }
          for (const h of scanSummariesInScopes({ c, scopes: authorizedScopes, query: '', stimuliTokens: tokens, limit: 4, pub })) {
            pushEmergeHit(h, { activeTokens: tokens });
          }
        }

        // 1-hop memory_associations diffusion (strictly within authorizedScopes)
        if (relevantHits.length > 0 && relevantHits.length < 12) {
          const assoc = expandAssociations({
            c, primaryHits: relevantHits, scopes: authorizedScopes, query: '',
            withShareable: true, limit: Math.min(4, 12 - relevantHits.length), pub, excludeArchived: true,
          });
          for (const h of assoc) pushEmergeHit(h, { isAssociation: true, activeTokens: tokens });
        }

        if (typeof notesLookup === 'function') {
          const matchedNotes = new Map();
          const noteQueries = !(notesLookup.length > 0 && notesLookup.length <= 2)
            ? [normalize(stimuliText.trim()).slice(0, 128), ...tokens.slice(0, 6)]
            : [normalize(stimuliText.trim()).slice(0, 128)];
          for (const nq of noteQueries) {
            if (!nq) continue;
            for (const note of lookupNotes(c, nq, tokens, pub)) {
              const nk = `${note.kind}:${note.title}:${note.at}`;
              if (!matchedNotes.has(nk)) {
                matchedNotes.set(nk, {
                  fragment: {
                    source: 'town_notes',
                    category: 'note',
                    kind: note.kind,
                    audience: note.audience,
                    shareable: note.audience === 'owner',
                    occurredAt: note.at,
                    description: { kind: note.kind, title: note.title, text: note.text, ...(note.progress && { progress: note.progress }) },
                    assertion: { state: 'selfReported' },
                  },
                  kind: 'note',
                });
              }
            }
          }
          for (const nh of [...matchedNotes.values()].slice(0, 4)) relevantHits.push(nh);
        }
      } else {
        const primaryKey = pub ? pubKey : (currentKey ?? '');
        const hits = readScope(c, primaryKey, '', 'emerge', false, {
          window: policy.recallWindow,
          limit: 5,
          withShareable: true,
          withMeta: true,
          excludeArchived: true,
        });
        for (const h of hits) pushEmergeHit(h, { activeTokens: tokens });
      }

      const finalRelevant = relevantHits.slice(0, maxRelevant);
      const reinforceIds = finalRelevant.filter(h => h.kind === 'history' && h.eventId).map(h => h.eventId);
      if (!personal) reinforceSoul(c,finalRelevant,'emerge');
      if (!personal) reinforceEvents(c.personaId, reinforceIds, 'emerge');

      const moodResidue = [];
      if (!pub && (opts.isInitiative === true || currentKey !== null)) {
        let refMs = 0;
        if (!isReadOnlyDb()) {
          try { refMs = now(); } catch {}
        }
        if (!Number.isFinite(refMs) || refMs <= 0) {
          refMs = allCognitions.reduce((m, r) => Math.max(m, r.lastReinforcedAt ?? 0, r.updatedAt ?? 0, r.createdAt ?? 0), 0);
          if (refSec > 0) refMs = Math.max(refMs, refSec * 1000);
        }
        const cutoffMs = refMs - 6 * 3600 * 1000;
        const seenResidue = new Set();
        const pushResidue = line => {
          if (moodResidue.length >= 2 || typeof line !== 'string') return;
          const clean = line.trim();
          if (!clean) return;
          const clipped = Array.from(clean).length > 72 ? Array.from(clean).slice(0, 70).join('') + '…' : clean;
          if (!seenResidue.has(clipped)) {
            seenResidue.add(clipped);
            moodResidue.push(clipped);
            return true;
          }
        };
        const isAllowedCogInScope = row => {
          if (row.staleHint) return false;
          if (personal || opts.isInitiative === true) return true;
          if (row.visibility === 'public') return true;
          if (!row.sourceSessionId) return c.privateLifeRecall === true || currentKey === '';
          if (row.sourceSessionId === currentKey || (typeof c?.sessionId === 'string' && row.sourceSessionId === c.sessionId)) return true;
          return false;
        };
        const recentCogResidue = allCognitions
          .filter(r => {
            if (!isAllowedCogInScope(r)) return false;
            const ts = r.lastReinforcedAt ?? r.updatedAt ?? r.createdAt ?? 0;
            if (!Number.isFinite(ts) || ts < cutoffMs || ts > refMs) return false;
            if (r.kind === 'boundary') return (r.salience ?? 0.8) >= 0.85;
            return r.kind === 'wish' || r.kind === 'relationship_note';
          })
          .sort((a, b) => ((b.lastReinforcedAt ?? b.updatedAt ?? b.createdAt ?? 0) - (a.lastReinforcedAt ?? a.updatedAt ?? a.createdAt ?? 0)) || ((b.salience ?? 0) - (a.salience ?? 0)));
        for (const r of recentCogResidue) {
          if (moodResidue.length >= 2) break;
          const line = r.kind === 'boundary' ? `在意边界：${r.value}`
            : r.kind === 'wish' ? `心头惦记：${r.value}` : `对${r.subject}的余韵：${r.value}`;
          if (pushResidue(line)) shownCognitions.add(r);
        }
        if (moodResidue.length < 2) {
          for (const h of wmCandidates) {
            if (moodResidue.length >= 2) break;
            const age = h.fragment.ageSeconds ?? (refSec - h.fragment.occurredAt);
            if (age > 6 * 3600) continue;
            const fd = h.fragment?.description ?? {};
            const isSetback = fd.status === 'rejected' ||
              (h.fragment?.source === 'activity.paused' && ['TOO_DARK', 'NOISE', 'NOT_AVAILABLE'].includes(fd.reasonCode)) ||
              (h.fragment?.source === 'activity.ended' && fd.status === 'cancelled' && Boolean(fd.reasonCode));
            if (isSetback && pushResidue(`近期受阻：${summarizeMemoryWhat(h.fragment)}`)) residueHits.push(h);
          }
        }
      }

      let familiarPlaceHint = null;
      if (opts.isInitiative === true && typeof opts.placeName === 'string' && opts.placeName.trim() && hasTable('cognition_history')) {
        const targetPlace = normalize(opts.placeName.trim());
        const cutoff24h = refSec > 0 ? refSec - 86400 : 0;
        const placeEvents = [];
        for (const sc of authorizedScopes) {
          const rows = db.prepare(`SELECT version, source, occurredAt, projection FROM cognition_history
            WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND occurredAt>=?
            ORDER BY version DESC LIMIT 48`).all(worldInstanceId, c.personaId, sc.permissionVersion, sc.key, cutoff24h);
          for (const r of rows) {
            let proj;
            try { proj = JSON.parse(r.projection); } catch { continue; }
            if (sc.lifeOnly && !['activity', 'action', 'direct'].includes(proj.category)) continue;
            placeEvents.push({ version: r.version, source: r.source, occurredAt: r.occurredAt, description: proj.description ?? {} });
          }
        }
        placeEvents.sort((a, b) => (b.occurredAt - a.occurredAt) || (b.version - a.version));
        const curActorsKey = [...presentTargets].filter(t => t !== 'owner' && t !== '主人').sort().join('\0');
        let streak = 0;
        let seenActorsKey = null;
        for (const ev of placeEvents) {
          const d = ev.description;
          if (ev.source === 'social.spoken' || ev.source === 'invitation.changed' || d.action === 'joint') break;
          if (ev.source === 'perception.local' && Array.isArray(d.actors)) {
            const evActorsKey = d.actors.map(a => normalize(a?.name ?? '')).filter(Boolean).sort().join('\0');
            if (evActorsKey !== curActorsKey && !(curActorsKey === '' && evActorsKey === '')) break;
            if (seenActorsKey !== null && evActorsKey !== seenActorsKey) break;
            seenActorsKey = evActorsKey;
          }
          if (ev.source === 'presence.moved') {
            break;
          }
          const evPlaceRaw = typeof d.place === 'string' ? d.place.trim() : (ev.source === 'perception.local' && d.kind === 'place' && typeof d.name === 'string' ? d.name.trim() : '');
          if (evPlaceRaw) {
            if (normalize(evPlaceRaw) !== targetPlace) break;
            if (ev.source !== 'activity.progressed' && ev.source !== 'activity.started') streak++;
          } else if (ev.source === 'activity.ended' && d.action !== 'sleep') {
            streak++;
          }
          if (streak >= 4) {
            familiarPlaceHint = '过去24小时内在此处有多次连续记录';
            break;
          }
        }
      }

      const result = {
        ...(personal?.searchReady?.()===false && {incomplete:true}),
        ...(includeLegacy && { selfCognitions }),
        personaCognitions,
        ...(moodResidue.length > 0 && { moodResidue }),
        ...(familiarPlaceHint && { familiarPlaceHint }),
        workingMemory,
        relevantMemories: finalRelevant.map(h =>
          promptCompact ? compactMemoryForPrompt(h.fragment, refSec, { clipLong: true }) : h.fragment
        ),
        ...(includeLegacy && {
          recentLife: personal ? wmShown.map(h=>h.fragment) : readScope(c, '', '', 'emerge', true, {
            window: policy.emerge,
            limit: policy.emerge,
          }),
        }),
      };
      if (opts.isInitiative === true) {
        const unreadTargets = new Set();
        if (Array.isArray(opts.unreadSenders)) {
          for (const s of opts.unreadSenders) {
            if (typeof s === 'string' && s.trim()) {
              const ns = normalize(s.trim());
              unreadTargets.add(ns);
              if (ns === '来信人' || ns === '主人' || ns === 'user') unreadTargets.add('owner');
            }
          }
        }
        const matchesUnread = row => {
          if (!unreadTargets.size) return false;
          const ns = normalize(row.subject);
          if (unreadTargets.has(ns)) return true;
          for (const t of unreadTargets) {
            if (ns.includes(t) || t.includes(ns)) return true;
          }
          return false;
        };
        const pendingSocialThreads = allCognitions
          .filter(r => relKinds.has(r.kind))
          .map(r => ({ row: r, hasUnread: matchesUnread(r) }))
          .sort((a, b) => (Number(b.hasUnread) - Number(a.hasUnread)) || (b.row.salience - a.row.salience) || (b.row.evidenceCount - a.row.evidenceCount) || (b.row.updatedAt - a.row.updatedAt))
          .slice(0, 4)
          .map(({ row, hasUnread }) => {
            shownCognitions.add(row);
            return {subject:row.subject,value:row.value,...(hasUnread && {unread:true})};
          });
        result.personalDrivers = {
          preferencesAndTraits: rawPreferencesAndTraits.map(item => ({
            kind: item.kind,
            subject: item.subject,
            value: item.value,
            ...(promptCompact ? {} : { salience: item.salience }),
          })),
          activeWishes: wishes.map(item => ({
            ...(item.cognitionRef && { cognitionRef: item.cognitionRef }),
            subject: item.subject,
            value: item.value,
            ...(item.targetHint && { targetHint: item.targetHint }),
            ...(promptCompact ? {} : { salience: item.salience }),
          })),
          pendingSocialThreads,
        };
      }
      if (personal) selections.set(result,[...wmShown,...finalRelevant,...residueHits,...shownCognitions]);
      if (opts.onPortableInputs) {
        const proven = (category,sourceId)=>permitsSoul(c.personaId,c.permissionVersion,{category,sourceId,purpose:'context'});
        const allowedHit = h=>personal ? !!h.record?.independent && (!h.association || h.association.source.independent) : h.soulRow || (h.kind==='history' && h.fragment.scope==='personal' &&
          derivable(h.fragment.source,h.fragment.description) && proven('history',h.eventId));
        opts.onPortableInputs(!includeLegacy && !pub && currentKey==='' &&
          [...shownCognitions].every(r=>personal ? !!r.record.independent : r.soulRow || proven('cognition',r.cognitionId)) &&
          [...wmShown,...finalRelevant,...residueHits].every(allowedHit));
      }
      return result;
    });
  }

  const ALLOWED_RECALL_SCOPES = new Set(['all', 'personal', 'public', 'session', 'cognitions', 'notes']);
  const ALLOWED_RECALL_DEPTHS = new Set(['surface', 'deep']);
  function recall(c, args) {
    const keys = object(args) ? Object.keys(args) : [];
    const valid = keys.length >= 1 && keys.length <= 3 &&
      Object.hasOwn(args, 'query') && text(args.query, 128) &&
      keys.every(k => k === 'query' || k === 'scope' || k === 'depth') &&
      (args.scope === undefined || (typeof args.scope === 'string' && ALLOWED_RECALL_SCOPES.has(args.scope))) &&
      (args.depth === undefined || (typeof args.depth === 'string' && ALLOWED_RECALL_DEPTHS.has(args.depth)));
    if (!valid || !readable(c, 'recall')) {
      return { status: 'unknown', mode: 'lexical', memories: [] };
    }
    if (personal && c.callId && !pendingNative(c,'recall',args)) return {status:'unknown',mode:'lexical',memories:[]};
    const q = normalize(args.query.trim());
    const reqScope = args.scope ?? 'all';
    const depth = args.depth ?? 'deep';
    const surfaceOnly = depth === 'surface';
    const pub = isPublicContext(c);
    const terms = q.split(/\s+/).filter(Boolean);

    return withReadTx(() => {
      const collected = [], adopted=[], associatedSources=[];
      let associatedMemories = [];
      const reinforceIds = [];

      const synsetTerms = expandSynsetTerms(q);
      const synsetTokens = synsetTerms.length ? tokenizeStimuli(synsetTerms.join(' ')) : [];
      if ((reqScope === 'all' || reqScope === 'cognitions') && hasTable('persona_cognitions')) {
        const aliases=personal ? personalAliases(c,'recall') : [];
        const candidates=personal ? relatedCognitions(c,'recall',q,[],128) :
          availableCognitions(c,{limit:128,purpose:'recall',query:q});
        const rows=aliases.concat(candidates.filter(r=>!aliases.some(a=>a.cognitionId===r.cognitionId)));
        const qTokens = tokenizeStimuli(q);
        const cogMatches = [];
        for (let idx = 0; idx < rows.length; idx++) {
          const row = rows[idx];
          const nv = normalize(row.value);
          const ns = normalize(row.subject);
          const exactHit = nv.includes(q) || ns.includes(q) ||
            (nv.length >= 2 && q.includes(nv)) ||
            (terms.length > 1 && terms.some(t => t.length >= 2 && (nv.includes(t) || ns.includes(t))));
          let matchScore = 0;
          if (exactHit) {
            matchScore = (nv.includes(q) || ns.includes(q)) ? 100 : 50;
          } else if (qTokens.length > 0) {
            const hay = `${ns} ${nv}`;
            const hitTokens = qTokens.filter(t => hay.includes(t));
            const coverage = hitTokens.length / qTokens.length;
            const ok = qTokens.length === 1 ? hitTokens.length >= 1 : (hitTokens.length >= 2 || coverage >= 0.5);
            if (ok) {
              matchScore = Number((hitTokens.length + coverage * 10).toFixed(4));
            } else if (synsetTerms.length > 0) {
              const directSynHits = synsetTerms.filter(t => hay.includes(t));
              if (directSynHits.length > 0) {
                matchScore = Number((0.5 + directSynHits.length * 0.4).toFixed(4));
              }
            }
          }
          if (matchScore <= 0) continue;
          cogMatches.push({ row, idx, matchScore });
        }
        cogMatches.sort((a, b) =>
          (b.matchScore - a.matchScore) ||
          ((b.row.salience ?? 0.8) - (a.row.salience ?? 0.8)) ||
          ((b.row.updatedAt ?? 0) - (a.row.updatedAt ?? 0)) ||
          (a.idx - b.idx)
        );
        for (const { row } of cogMatches.slice(0, policy.recall)) {
          if (personal) adopted.push(row.record);
          const ref = canSignCognitionRef(c) ? cognitionRefFor(c, row.cognitionId) : null;
          collected.push({
            source: 'persona_cognitions',
            ...(row.pastWorld && {pastWorld:true}),
            category: 'cognition',
            kind: row.kind,
            subject: row.subject,
            value: row.value,
            confidence: row.confidence,
            visibility: row.visibility,
            salience: row.salience,
            evidenceCount: row.evidenceCount,
            ...(row.supersedesId ? { supersedesId: row.supersedesId } : {}),
            ...(row.targetHint ? { targetHint: row.targetHint } : {}),
            ...(ref ? { cognitionRef: ref } : {}),
            shareable: personal ? !!row.record.public : row.visibility === 'public',
            occurredAt: row.createdAt,
            learnedAt: row.updatedAt,
            description: { kind: row.kind, subject: row.subject, value: row.value },
            assertion: { state: 'asKnown' },
          });
        }
      }

      if (personal && ['all','personal','public','session'].includes(reqScope)) {
        const hits=foldPersonal(personalHits(c,'recall',{query:q,surfaceOnly,scope:reqScope})).slice(0,policy.recall);
        const visible=h=>h.kind==='history' && h.reachability!=='vivid' ? {...h.fragment,clarity:'fuzzy_recalled'} : h.fragment;
        collected.push(...hits.map(visible));
        const associated=personalAssociations(c,'recall',hits,policy.recall,{surfaceOnly,scope:reqScope});
        associatedMemories=associated.map(visible);
        if (c.callId) {
          adopted.push(...[...hits,...associated].map(h=>h.record));
          associatedSources.push(...[...hits,...associated].flatMap(h=>h.association ? [h.association.source] : []));
          strengthen(c,[...hits,...associated],'recall');
        }
      } else if (['all', 'personal', 'public', 'session'].includes(reqScope)) {
        const pubKey = publicMemoryKey(c.permissionVersion);
        const curKey = session(c);
        const scopeFilter = k => {
          if (reqScope === 'personal') return k === '';
          if (reqScope === 'public') return k === pubKey;
          if (reqScope === 'session') return k === curKey;
          return true;
        };
        const scopeOpts = {
          window: policy.recallWindow,
          limit: policy.recall,
          withShareable: true,
          includePersonalLife: reqScope === 'personal' || c.chatV4 === true,
          includePublic: reqScope === 'public' || (reqScope === 'all' && c.chatV4 === true),
          scopeFilter,
          surfaceOnly,
        };
        const authorizedScopes = authorizedScopesFor(c, 'recall', scopeOpts);
        const ftsQuery = !isSingleCharQuery(q) ? ftsQueryFor(q, { mode: 'and' }) : '';
        let historyHits = [];
        if (ftsQuery && hasFtsTable()) {
          historyHits = ftsSearchScopes({
            c, scopes: authorizedScopes, ftsQuery, query: q, stimuliTokens: null,
            limit: policy.recall, withShareable: true, pub, rankMode: 'recall', surfaceOnly,
          }).slice(0, policy.recall);
        }
        if (historyHits.length === 0) {
          // Smooth fallback to bounded scan + summaries scan
          const boundedHits = read(c, q, 'recall', { ...scopeOpts, withMeta: true }).slice(0, policy.recall);
          const sumHits = scanSummariesInScopes({ c, scopes: authorizedScopes, query: q, stimuliTokens: null, limit: policy.recall, pub });
          historyHits = [...boundedHits, ...sumHits].slice(0, policy.recall);
        }
        if (historyHits.length < policy.recall && synsetTerms.length > 0) {
          const seenHistIds = new Set(historyHits.map(h => h.eventId ?? JSON.stringify(h.fragment?.description ?? {})));
          const synQueryText = synsetTerms.join(' ');
          const synTokens = [...new Set([...synsetTerms, ...synsetTokens])].slice(0, 96);
          const ftsSynQuery = synQueryText && !isSingleCharQuery(synQueryText) ? ftsQueryFor(synQueryText, { mode: 'or' }) : '';
          let synHits = [];
          if (ftsSynQuery && hasFtsTable()) {
            synHits = ftsSearchScopes({
              c, scopes: authorizedScopes, ftsQuery: ftsSynQuery, query: '', stimuliTokens: synTokens,
              limit: policy.recall, withShareable: true, pub, rankMode: 'recall', surfaceOnly,
            });
          }
          if (synHits.length === 0) {
            const boundSyn = [];
            for (const sc of authorizedScopes) {
              boundSyn.push(...readScope({ ...c, permissionVersion: sc.permissionVersion }, sc.key, '', 'recall', sc.lifeOnly, {
                window: policy.recallWindow, limit: policy.recall, tokens: synTokens, withShareable: true, withMeta: true, surfaceOnly,
              }));
            }
            const sumSyn = scanSummariesInScopes({ c, scopes: authorizedScopes, query: '', stimuliTokens: synTokens, limit: policy.recall, pub });
            synHits = [...boundSyn, ...sumSyn];
          }
          for (const h of synHits) {
            if (historyHits.length >= policy.recall) break;
            const k = h.eventId ?? JSON.stringify(h.fragment?.description ?? {});
            if (seenHistIds.has(k)) continue;
            seenHistIds.add(k);
            historyHits.push(h);
          }
        }
        if (!pub && (reqScope==='personal' || reqScope==='all')) {
          const remote = soulHits(c,q,null,surfaceOnly);
          historyHits = [...historyHits,...remote].slice(0,policy.recall);
          reinforceSoul(c,historyHits,'recall');
        }
        for (const h of historyHits) {
          const frag = (depth === 'deep' && h.kind === 'history' && h.reachability && h.reachability !== 'vivid')
            ? { ...h.fragment, clarity: 'fuzzy_recalled' }
            : h.fragment;
          collected.push(frag);
          if (h.kind === 'history' && h.eventId) reinforceIds.push(h.eventId);
        }
        if (historyHits.some(h => h.kind === 'history')) {
          const assoc = expandAssociations({
            c, primaryHits: historyHits, scopes: authorizedScopes, query: q,
            withShareable: true, limit: policy.recall, pub, surfaceOnly,
          });
          associatedMemories = assoc.map(h =>
            (depth === 'deep' && h.kind === 'history' && h.reachability && h.reachability !== 'vivid')
              ? { ...h.fragment, clarity: 'fuzzy_recalled' }
              : h.fragment
          );
          for (const h of assoc) if (h.kind === 'history' && h.eventId) reinforceIds.push(h.eventId);
        }
      }

      if ((reqScope === 'all' || reqScope === 'notes') && (personal || typeof notesLookup === 'function')) {
        const noteRows = lookupNotes(c, args.query.trim(), null, pub);
        for (const note of noteRows.slice(0, policy.recall)) {
          if (personal) adopted.push(note.record);
          collected.push({
            source: 'town_notes',
            category: 'note',
            kind: note.kind,
            audience: note.audience,
            title: note.title,
            text: note.text,
            shareable: personal ? !!note.record.public : note.audience === 'owner',
            occurredAt: note.at,
            description: { kind: note.kind, title: note.title, text: note.text, ...(note.progress && { progress: note.progress }) },
            assertion: { state: 'selfReported' },
          });
        }
      }

      if (personal && c.callId) turnSources(db,c.turnId,[...adopted,...associatedSources]);
      if (!personal) reinforceEvents(c.personaId, reinforceIds, 'recall');
      const incomplete=personal?.searchReady?.()===false ? {incomplete:true} : {};
      if (!collected.length) {
        return { status: 'unknown', mode: 'lexical', memories: [], ...incomplete };
      }
      const result={
        status: 'recalled',
        ...incomplete,mode: 'lexical',
        memories: collected,
        ...(associatedMemories.length > 0 && { associatedMemories }),
      };
      if (personal && c.callId && !pub && !c.sessionId && adopted.length===collected.length+associatedMemories.length &&
          [...adopted,...associatedSources].every(r=>r?.independent && !r.session)) {
        db.prepare('INSERT OR IGNORE INTO soul_recall_proofs VALUES(?,?,?)').run(c.turnId,c.callId,digest(result));
      }
      return result;
    });
  }

  function pendingSleepConsolidation(allowPersona = () => true) {
    return withReadTx(() => {
      const hasMat = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_activities'").get();
      if (!hasMat) return [];
      const rows = db.prepare(`SELECT a.activityId AS sleepActivityId, a.personaId, p.permissionVersion, p.runtimeGeneration, p.toolCatalogVersion, a.since
        FROM mat_activities a
        JOIN people p ON p.personaId=a.personaId
        WHERE a.action='sleep' AND a.status='active' AND a.stage='asleep'
          AND p.enabled=1 AND a.permissionVersion=p.permissionVersion AND a.runtimeGeneration=p.runtimeGeneration
          AND NOT EXISTS(
            SELECT 1 FROM cognition_sleep_jobs j
            WHERE j.worldInstanceId=? AND j.personaId=a.personaId AND j.sleepActivityId=a.activityId
              AND (j.status IN ('completed','degraded','NEEDS_ATTENTION') OR (? AND j.status='running'))
          )
          AND (? OR EXISTS(
            SELECT 1 FROM cognition_history h
            LEFT JOIN cognition_memory_meta m
              ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
            WHERE h.worldInstanceId=? AND h.personaId=a.personaId AND h.permissionVersion=p.permissionVersion
              AND m.consolidatedAt IS NULL
          ))
        ORDER BY a.since ASC, a.rowid ASC`).all(worldInstanceId, +!!personal, +!!personal, worldInstanceId);
      const allow = typeof allowPersona === 'function' ? allowPersona : () => true;
      return rows.filter(r => allow(r.personaId, r));
    });
  }

  // One bounded, sessionless prompt. The proof covers every input shown,
  // including prior summaries and anchors omitted from a model's citations.
  // Mix the head, tail and a rotating backlog page before limiting distinct
  // representatives. Even an omitted head cannot monopolize the next sleep.
  function sleepGroups(c) {
    const {n}=db.prepare(`SELECT count(*) n FROM cognition_sleep_jobs
      WHERE worldInstanceId=? AND personaId=? AND status='completed'`).get(worldInstanceId,c.personaId);
    const size=16; // Allow repeats to fold; each of three pages gets eight distinct slots.
    const page=(oldest,offset=0)=>personal.list(c,'history',{purpose:'sleep',consolidated:false,oldest,offset,limit:size});
    const pages=[page(true),page(false),page(true,8*(1+n%4096))];
    const seen=new Set(),groups=new Map();
    for (let i=0;i<size;i++) for (const rows of pages) {
      const row=rows[i];
      if (!row || seen.has(row.memoryId) || row.session || row.body.consolidatedAt!=null) continue;
      seen.add(row.memoryId);
      const {source,category,description,importance}=row.body;
      if (containsToolProtocol(descriptionHaystack(description))) continue;
      // Do not conflate distinct interactions or progress records. For ordinary
      // actions compare the *entire* visible result, not a topic or a name.
      const routine=['presence.moved','item.consumed','item.transferred','object.changed'].includes(source) ||
        (source==='activity.ended' && description.status==='completed' && ['rest','sleep','eat','drink'].includes(description.action));
      const key=routine ? digest([row.origin,source,category,description,importance]) : row.memoryId;
      if (!groups.has(key) && groups.size<24) groups.set(key,[]);
      groups.get(key)?.push(row);
    }
    return [...groups.values()];
  }

  function sleepInputs(personaId,p,sleepActivityId) {
    const {permissionVersion,runtimeGeneration}=p;
    const c={personaId,permissionVersion,runtimeGeneration,sleepActivityId,public:false};
    const groups=sleepGroups(c),fresh=groups.flat();
    const cues=new Set();
    for (const [row] of groups) {
      const {actors,topics,places}=extractEventFeatures(row.body);
      for (const token of [...actors,...topics,...places]) if (token.length<=128) cues.add(token);
    }
    const tokens=[...cues].slice(0,24);
    const anchors=fresh.length ? personal.list(c,'history',{purpose:'sleep',consolidated:true,limit:12})
      .filter(r=>!r.session && r.body.consolidatedAt!=null && !containsToolProtocol(descriptionHaystack(r.body.description))) : [];
    function related(category,limit) {
      if (!fresh.length) return [];
      const select=opts=>{
        const query={purpose:'sleep',...opts};
        return category==='cognition' ? ownCognitions(c,query).filter(r=>!r.body.habitControl)
          : personal.list(c,category,query).filter(r=>!r.session);
      };
      const matches=tokens.length ? [true,false].flatMap(oldest=>select({tokens,oldest,limit:Math.max(1,Math.floor(limit/3))})) : [];
      return [...new Map([...matches,...select({limit})].map(r=>[r.memoryId,r])).values()].slice(0,limit);
    }
    const summaries=related('summary',3);
    // At most 128 protected inputs and at most 128 commands, even if all
    // selected beliefs change, all groups are covered and three anchors replay.
    const reserve=Math.max(8,anchors.length+summaries.length+1); // One extra dependency for a new summary.
    const cognitions=related('cognition',Math.min(96,128-fresh.length-reserve));
    const inputs=[...fresh,...anchors,...summaries,...cognitions];
    const eventRefMap={},cogRefMap={};
    const ref=(prefix,i)=>prefix+String(i+1).padStart(2,'0');
    const events=groups.map((members,i)=>{
      const {memoryId,body}=members[0];
      const eventRef=ref('E',i),{version,source,category,occurredAt,importance,description}=body;
      eventRefMap[eventRef]=memoryId;
      const times=members.map(r=>r.body.occurredAt);
      return {eventRef,eventId:memoryId,version,source,category,occurredAt,importance,description,
        ...(times.length>1 && {repeatCount:times.length,firstOccurredAt:Math.min(...times),lastOccurredAt:Math.max(...times)})};
    });
    const recentAnchors=anchors.map(({memoryId,body},i)=>{
      const eventRef=ref('H',i);
      eventRefMap[eventRef]=memoryId;
      return {eventRef,occurredAt:body.occurredAt,summarySnippet:anchorSnippet(body.description)};
    });
    const existingCognitions=cognitions.map(({memoryId,body,public:shared},i)=>{
      const cogRef=ref('C',i),{kind,subject,value,visibility,salience,evidenceCount,updatedAt}=body;
      cogRefMap[cogRef]=memoryId;
      return {cogRef,kind,subject,value,visibility:shared ? visibility : 'personal',salience,evidenceCount,updatedAt};
    });
    const recentSummaries=summaries.map(({body},i)=>({summaryRef:ref('S',i),summaryText:body.summaryText,tags:body.semanticTags}));
    const inputProof=digest([worldInstanceId,c,personal.fence?.(personaId),groups.map(g=>g.length),inputs.map(r=>[r.memoryId,r.revision,r.independent,r.owner,r.public,r.session,r.body.consolidatedAt])]);
    const scope={...c,session:'',scopeKind:'personal',inputProof,portableInputs:inputs.every(r=>r.independent),
      events,recentAnchors,recentSummaries,existingCognitions,eventRefMap,cogRefMap};
    return {scope,inputs,c,groups,fresh,cognitions,anchors,summaries};
  }

  function commitPersonalSleep({personaId,p,sleepActivityId,inputProof,summaryText,summaryRef,semanticTags,sourceEventIds,
    covered,items,updates,merges,prunes,ts,replayEventIds,associations,sleepLease,proposal}) {
    const {scope,inputs,c,groups,fresh,cognitions,anchors,summaries}=sleepInputs(personaId,p,sleepActivityId);
    if (scope.inputProof!==inputProof || !fresh.length) throw Error('STALE_VERSION');
    const require=(ok,reason='INVALID_ARGUMENT')=>{if (!ok) throw Error(reason);};
    const validText=(v,n)=>text(v,n) && !containsToolProtocol(v);
    const unique=xs=>new Set(xs).size===xs.length;
    // Only a presented representative may be cited. Membership is recomputed
    // under inputProof, never supplied by the caller/model.
    const members=new Map(groups.map(g=>[g[0].memoryId,g.map(r=>r.memoryId)]));
    const expand=ids=>ids.flatMap(id=>{require(members.has(id),'STALE_VERSION');return members.get(id);});
    const coverage=new Set(expand(covered));
    sourceEventIds=expand(sourceEventIds);
    require(sourceEventIds.every(id=>coverage.has(id)),'STALE_VERSION');
    require(merges.length<=8 && prunes.length<=5 && updates.length<=8 && replayEventIds.length<=3 && associations.length<=4);
    require(summaryText ? sourceEventIds.length : !summaryRef && !semanticTags.length && !associations.length);
    require(covered.length || merges.length || prunes.length || replayEventIds.length);
    const refs=(list,from,limit)=>{
      require(Array.isArray(list) && list.length && list.length<=limit && unique(list));
      return list.map(ref=>{
        require(typeof ref==='string' && from.has(ref),'STALE_VERSION');return from.get(ref);
      });
    };
    const events=new Map(scope.events.map(e=>[e.eventRef,e.eventId]));
    const evidence=list=>{
      const ids=list===undefined ? sourceEventIds : expand(refs(list,events,24));
      require(ids.length && ids.every(id=>coverage.has(id)));return ids;
    };
    const previous=summaryRef===undefined ? null : summaries[scope.recentSummaries.findIndex(r=>r.summaryRef===summaryRef)];
    if (summaryRef!==undefined) require(previous,'STALE_VERSION');
    const replay=replayEventIds.length ? refs(replayEventIds,new Map(scope.recentAnchors.map((a,i)=>[a.eventRef,anchors[i]])),3) : [];
    const linked=new Set();
    const links=associations.map(entry=>{
      require(object(entry) && (entry.relation===undefined || entry.relation==='sleep_theme'));
      const [from,to]=refs([entry.fromRef,entry.toRef],new Map(Object.entries(scope.eventRefMap)),2);
      const weight=entry.weight===undefined?0.7:entry.weight,key=[from,to].sort().join(':');
      require(!linked.has(key) && Number.isFinite(weight) && weight>0 && weight<=1);
      linked.add(key);return {from,to,weight};
    });
    // Citations are content evidence. Protection always covers the complete
    // prompt, including unquoted anchors, contrary views and prior summaries.
    const sources=inputs.map(r=>({...sourceOf(r),...(r.category!=='history' && {inputRevision:r.revision})}));
    const owner=inputs.every(ownerInput),root=digest(['sleep-summary',worldInstanceId,personaId,sleepActivityId]);
    const common={author:'sleep',owner,ownerProof:owner && digest([root,inputProof,'owner-growth']),tick:clock(),
      independent:scope.portableInputs,public:false};
    const changes=[],targets=new Set();
    const byRef=new Map(scope.existingCognitions.map((item,i)=>[item.cogRef,cognitions[i]]));
    function target(ref) {
      const row=byRef.get(ref);require(row,'STALE_VERSION');
      require(!targets.has(ref),'CONFLICT');targets.add(ref);return row;
    }
    const result={status:'committed',session:'',summaryId:null,sourceCount:sourceEventIds.length,coveredCount:coverage.size,
      crystallizedCount:0,mergedCount:0,prunedCount:0,archivedCount:0,demotedCount:0,revisedCount:0,reinforcedCount:0,
      replayedCount:replay.length,associatedCount:links.length};
    function revise(row,patch) {
      const deps=sources.filter((_,i)=>inputs[i]!==row);
      changes.push({...revisionOf(row),...common,body:{...row.body,...patch,updatedAt:ts},sources:deps});
    }
    // Similarity (including the broad retrieval synsets) cannot establish
    // equivalence. Only accept a declared paraphrase if the whole sequence
    // still matches after conservative, whole-word lexical normalization.
    // This comparison never supplies text to write or creates a suggestion.
    const words=new Intl.Segmenter('zh',{granularity:'word'});
    const variants=new Map([['早晨','早上'],['晨间','早上'],['夜晚','晚上'],['每晚','每夜'],
      ['每日','每天'],['时常','经常'],['有时','有时候'],['周末','双休日'],['一同','一起']]);
    const wording=(v,kind)=>Array.from(words.segment(normalize(v.trim())),({segment:w})=>
      kind==='preference' && w==='爱' ? '喜欢' : variants.get(w)??w);
    const compatibleWording=(a,b,kind)=>!negPolarityMismatch(a,b) && !hasConflictingEntities(a,b) &&
      digest(wording(a,kind))===digest(wording(b,kind));
    for (const merge of merges) {
      require(object(merge) && merge.equivalent===true && (merge.mergedValue===undefined || validText(merge.mergedValue,200)));
      const keep=target(merge.keepRef),b=keep.body;
      require(['fact','preference','relationship_note'].includes(b.kind) && !b.staleHint,'CONFLICT');
      refs(merge.dropRefs,byRef,16);
      const drops=merge.dropRefs.map(target);
      const value=merge.mergedValue?.trim()??b.value;
      require(compatibleWording(b.value,value,b.kind),'CONFLICT');
      for (const row of drops) {
        const d=row.body;
        require(d.kind===b.kind && !d.staleHint && normalizeSubjectKey(d.subject)===normalizeSubjectKey(b.subject) &&
          compatibleWording(b.value,d.value,b.kind) &&
          (!keep.public || row.public) && ['targetHint','validFrom','validUntil','conditions'].every(k=>digest([b[k]])===digest([d[k]])),'CONFLICT');
      }
      revise(keep,{value,mergedInputs:drops.map(r=>r.memoryId),...(value!==b.value && {previousValue:b.value}),
        salience:Math.max(...[keep,...drops].map(r=>r.body.salience??0.8))});
      for (const row of drops) revise(row,{sleepState:'merged',mergedInto:keep.memoryId});
      result.mergedCount++;
    }
    for (const prune of prunes) {
      require(object(prune) && ['archive','demote'].includes(prune.action));
      const row=target(prune.cogRef);
      require(row.body.kind==='fact','CONFLICT');
      if (prune.action==='archive') {revise(row,{sleepState:'archived'});result.archivedCount++;}
      else {revise(row,{salience:(row.body.salience??0.8)*0.5});result.demotedCount++;}
      result.prunedCount++;
    }
    for (const update of updates) {
      require(object(update) && ['revise','reinforce'].includes(update.action) && Array.isArray(update.sourceRefs));
      const row=target(update.cogRef),b=row.body;
      require(['fact','preference','relationship_note'].includes(b.kind),'CONFLICT');
      const ids=evidence(update.sourceRefs);
      const known=new Set([...(b.evidenceIds??[]),b.sourceEventId]);
      for (const r of fresh) if (r.origin===row.origin && r.sourceId===b.sourceEventId) known.add(r.memoryId);
      const added=ids.filter(id=>!known.has(id));
      if (update.action==='reinforce') {
        require(update.value===undefined);
        if (!added.length) continue;
        revise(row,{evidenceIds:[...(b.evidenceIds??[]),...added],evidenceCount:(b.evidenceCount??1)+added.length,
          lastReinforcedAt:ts,salience:Math.min(1,(b.salience??0.8)+0.05)});
        result.reinforcedCount++;
      } else {
        require(validText(update.value,200));
        if (normalize(update.value.trim())===normalize(b.value)) continue;
        revise(row,{value:update.value.trim(),previousValue:b.value,evidenceIds:ids,evidenceCount:ids.length,lastReinforcedAt:ts});
        result.revisedCount++;
      }
    }
    if (summaryText) {
      const summaryId=previous?.sourceId??root;
      const body={summaryText,semanticTags,createdAt:previous?.body.createdAt??ts,updatedAt:ts,
        sourceEventIds:[...new Set([...(previous?.body.sourceEventIds??[]),...sourceEventIds])],
        associations:[...(previous?.body.associations??[]),...links]};
      if (previous) revise(previous,body);
      else changes.push({...common,category:'summary',sourceId:summaryId,sources,body});
      result.summaryId=summaryId;
    }
    const subjects=new Set(changes.filter(x=>x.category==='cognition').map(x=>assertionKey(x.body)));
    for (const {sourceRefs,...item} of items) {
      const ids=evidence(sourceRefs),key=assertionKey(item);
      if (subjects.has(key) || exactAssertion(c,item)) continue;
      subjects.add(key);
      const deps=result.summaryId ? [...sources,{category:'summary',origin:previous?.origin??worldInstanceId,sourceId:result.summaryId}] : sources;
      changes.push({...common,category:'cognition',sourceId:digest([root,key]),sources:deps,
        body:{...item,visibility:'personal',confidence:1,evidenceIds:ids,evidenceCount:ids.length,createdAt:ts,updatedAt:ts,lastReinforcedAt:ts}});
      result.crystallizedCount++;
    }
    // Stage only after validating the entire proposal. The personal journal
    // trials every write and fence before appending the first barrier.
    require(changes.length+coverage.size+replay.length+1<=128,'CONFLICT');
    for (const change of changes) personal.put(c,change);
    for (const r of fresh) if (coverage.has(r.memoryId)) personal.reinforce(c,r,{consolidatedAt:ts},'sleep');
    for (const r of replay) personal.reinforce(c,r,{...reinforced(r.body,clock(),'recall'),
      recallCount:(r.body.recallCount ?? 0)+1,lastRecalledAt:ts,elapsedSeconds:0},'sleep-replay');
    if (changes.some(x=>x.category==='cognition')) onCognitionChanged?.({personaId});
    personal.sleepReceipt?.({...c,sleepLease},proposal,result);
    finishSleepJob({personaId,permissionVersion:p.permissionVersion,sleepActivityId,status:'completed',scopesTotal:1,scopesCompleted:1});
    return result;
  }

  function sleepConsolidationPlan(personaId, sleepActivityId) {
    if (!id(personaId) || !id(sleepActivityId)) return null;
    const p = person(personaId);
    if (!p?.enabled) return null;
    return withReadTx(() => {
      const done = db.prepare(`SELECT status FROM cognition_sleep_jobs
        WHERE worldInstanceId=? AND personaId=? AND sleepActivityId=? AND status IN ('completed','degraded','NEEDS_ATTENTION')`)
        .get(worldInstanceId, personaId, sleepActivityId);
      if (done) return null;
      const hasMat = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_activities'").get();
      if (hasMat) {
        const act = db.prepare(`SELECT 1 FROM mat_activities
          WHERE activityId=? AND personaId=? AND action='sleep' AND status='active' AND stage='asleep'
            AND permissionVersion=? AND runtimeGeneration=?`).get(sleepActivityId, personaId, p.permissionVersion, p.runtimeGeneration);
        if (!act) return null;
      }
      if (personal) {
        const {scope}=sleepInputs(personaId,p,sleepActivityId);
        return {personaId,permissionVersion:p.permissionVersion,sleepActivityId,scopes:scope.events.length ? [scope] : []};
      }
      const activeSessions = db.prepare(`SELECT h.session, MAX(h.version) AS maxVer
        FROM cognition_history h
        LEFT JOIN cognition_memory_meta m
          ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
        WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=?
          AND m.consolidatedAt IS NULL
          AND NOT EXISTS(
            SELECT 1 FROM cognition_summaries s
            WHERE s.worldInstanceId=h.worldInstanceId AND s.personaId=h.personaId
              AND s.sleepActivityId=? AND s.session=h.session
          )
        GROUP BY h.session
        ORDER BY maxVer DESC
        LIMIT 3`).all(worldInstanceId, personaId, p.permissionVersion, sleepActivityId);
      if (!activeSessions.length) {
        return { personaId, permissionVersion: p.permissionVersion, sleepActivityId, scopes: [] };
      }
      const pubKey = publicMemoryKey(p.permissionVersion);
      const allActiveCogs = hasTable('persona_cognitions')
        ? selectActiveCognitions(personaId, { orderBy: 'salience DESC, updatedAt DESC, rowid DESC', limit: 512 })
        : [];
      const sumStmt = db.prepare(`SELECT summaryText, semanticTags FROM cognition_summaries
        WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?
        ORDER BY createdAt DESC, rowid DESC LIMIT 3`);
      const anchorStmt = db.prepare(`SELECT h.eventId, h.occurredAt, h.projection,
          coalesce(m.importance, 0.5) AS importance
        FROM cognition_history h
        LEFT JOIN cognition_memory_meta m
          ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
        WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=?
        ORDER BY CASE WHEN coalesce(m.importance, 0.5) >= 0.6 THEN 1 ELSE 0 END DESC,
                 h.occurredAt DESC,
                 h.version DESC
        LIMIT 64`);
      const loadRecentSummaries = sk => {
        const curRows = sumStmt.all(worldInstanceId, personaId, p.permissionVersion, sk);
        let picked = curRows;
        if (!picked.length) {
          let walkSk = sk;
          let walkPv = p.permissionVersion;
          let walkRg = p.runtimeGeneration;
          const acc = [];
          for (let hop = 0; hop < 64 && acc.length < 3; hop++) {
            const prior = getPriorContinuity(personaId, walkPv, walkRg);
            if (!prior || prior.previousPermission !== walkPv - 1) break;
            let priorSk = null;
            if (walkSk === '') priorSk = '';
            else if (walkSk === prior.currentSession) priorSk = prior.previousSession;
            else if (walkSk === prior.currentPublic) priorSk = prior.previousPublic;
            if (priorSk === null) break;
            walkPv = prior.previousPermission;
            walkRg = prior.runtimeGeneration - 1;
            walkSk = priorSk;
            const prevRows = sumStmt.all(worldInstanceId, personaId, walkPv, walkSk);
            for (const r of prevRows) {
              acc.push(r);
              if (acc.length >= 3) break;
            }
          }
          picked = acc;
        }
        return picked.slice(0, 3).map(r => {
          let tags = [];
          try { tags = JSON.parse(r.semanticTags); } catch {}
          return { summaryText: r.summaryText, tags: Array.isArray(tags) ? tags : [] };
        });
      };
      const scopes = [];
      for (const { session: sk } of activeSessions) {
        const rows = db.prepare(`SELECT h.eventId, h.version, h.source, h.occurredAt, h.projection,
            coalesce(m.importance, 0.5) AS importance
          FROM cognition_history h
          LEFT JOIN cognition_memory_meta m
            ON m.worldInstanceId=h.worldInstanceId AND m.personaId=h.personaId AND m.eventId=h.eventId
          WHERE h.worldInstanceId=? AND h.personaId=? AND h.permissionVersion=? AND h.session=?
            AND m.consolidatedAt IS NULL
          ORDER BY h.version DESC
          LIMIT 24`).all(worldInstanceId, personaId, p.permissionVersion, sk);
        const events = [];
        const eventRefMap = {};
        const currentEventIds = new Set();
        for (const r of rows.reverse()) {
          let proj;
          try { proj = JSON.parse(r.projection); } catch { continue; }
          const hay = descriptionHaystack(proj.description);
          if (containsToolProtocol(hay)) continue;
          const eventRef = `E${String(events.length + 1).padStart(2, '0')}`;
          eventRefMap[eventRef] = r.eventId;
          currentEventIds.add(r.eventId);
          events.push({
            eventRef,
            eventId: r.eventId,
            version: r.version,
            source: r.source,
            category: proj.category,
            occurredAt: r.occurredAt,
            importance: r.importance,
            description: proj.description,
          });
        }
        if (events.length) {
          const scopeKind = sk === '' ? 'personal' : sk === pubKey ? 'public' : 'private_session';
          const cogPool = scopeKind === 'public'
            ? allActiveCogs.filter(r => r.visibility === 'public')
            : [
                ...allActiveCogs.filter(r => r.kind !== 'self_alias' && r.kind !== 'owner_alias'),
                ...allActiveCogs.filter(r => r.kind === 'self_alias' || r.kind === 'owner_alias'),
              ];
          const cogRefMap = {};
          const existingCognitions = cogPool.slice(0, 96).map((r, idx) => {
            const cogRef = `C${String(idx + 1).padStart(2, '0')}`;
            cogRefMap[cogRef] = r.cognitionId;
            return {
              cogRef,
              kind: r.kind,
              subject: r.subject,
              value: r.value,
              visibility: r.visibility,
              salience: r.salience,
              evidenceCount: r.evidenceCount,
              updatedAt: r.updatedAt,
            };
          });
          const recentAnchors = [];
          const anchorRows = anchorStmt.all(worldInstanceId, personaId, p.permissionVersion, sk);
          for (const ar of anchorRows) {
            if (recentAnchors.length >= 12) break;
            if (currentEventIds.has(ar.eventId)) continue;
            let proj;
            try { proj = JSON.parse(ar.projection); } catch { continue; }
            const hay = descriptionHaystack(proj.description);
            if (containsToolProtocol(hay)) continue;
            const eventRef = `H${String(recentAnchors.length + 1).padStart(2, '0')}`;
            eventRefMap[eventRef] = ar.eventId;
            recentAnchors.push({
              eventRef,
              occurredAt: ar.occurredAt,
              summarySnippet: anchorSnippet(proj.description),
            });
          }
          const recentSummaries = loadRecentSummaries(sk);
          // A model's selected sourceEventIds do not account for the other
          // events, anchors and prior cognitions in its consolidation prompt.
          const portableInputs = !!soulFor && sk==='' && !recentSummaries.length &&
            Object.values(eventRefMap).every(e=>episode(personaId,p.permissionVersion,e,true)) &&
            Object.values(cogRefMap).every(sourceId=>permitsSoul(personaId,p.permissionVersion,
              {category:'cognition',sourceId,purpose:'context'}));
          scopes.push({
            ...(soulFor && {portableInputs}),
            personaId,
            permissionVersion: p.permissionVersion,
            sleepActivityId,
            session: sk,
            scopeKind,
            existingCognitions,
            recentSummaries,
            events,
            recentAnchors,
            cogRefMap: Object.freeze(cogRefMap),
            eventRefMap: Object.freeze(eventRefMap),
          });
        }
      }
      return { personaId, permissionVersion: p.permissionVersion, sleepActivityId, scopes };
    });
  }

  function commitSleepConsolidation({ personaId, permissionVersion, sleepActivityId, session: targetSession, portableInputs=false, inputProof, summaryText, summaryRef, semanticTags=[], sourceEventIds=[], coveredEventIds, updates=[], sleepLease, crystallizedCognitions = [], merges = [], prunes = [], replayEventIds = [], associations = [], cogRefMap = null, eventRefMap = null, at }) {
    if (!id(personaId) || !time(permissionVersion) || !permissionVersion || !id(sleepActivityId) || typeof targetSession !== 'string') {
      throw Error('INVALID_ARGUMENT');
    }
    const p = person(personaId);
    if (!p?.enabled || p.permissionVersion !== permissionVersion) throw Error('FORBIDDEN');
    if ((!personal || summaryText!==undefined) && (!text(summaryText, personal?512:1024) || containsToolProtocol(summaryText))) throw Error('INVALID_ARGUMENT');
    if (!Array.isArray(semanticTags) || semanticTags.length > 16) throw Error('INVALID_ARGUMENT');
    if (!Array.isArray(sourceEventIds) || (!personal && !sourceEventIds.length) || sourceEventIds.length > 24 || !Array.isArray(updates)) throw Error('INVALID_ARGUMENT');
    if (!Array.isArray(crystallizedCognitions) || crystallizedCognitions.length > 3) throw Error('INVALID_ARGUMENT');
    if (!Array.isArray(merges) || !Array.isArray(prunes) || !Array.isArray(replayEventIds) || !Array.isArray(associations)) {
      throw Error('INVALID_ARGUMENT');
    }
    if ((cogRefMap !== null && !object(cogRefMap)) || (eventRefMap !== null && !object(eventRefMap))) {
      throw Error('INVALID_ARGUMENT');
    }
    const resolveCogRef = ref => {
      if (!text(ref, 128) || containsToolProtocol(ref)) return null;
      const key = ref.trim();
      if (cogRefMap != null) {
        return Object.hasOwn(cogRefMap, key) && text(cogRefMap[key], 128) ? cogRefMap[key] : null;
      }
      return id(key) ? key : null;
    };
    const resolveEventRef = ref => {
      if (!text(ref, 128) || containsToolProtocol(ref)) return null;
      const key = ref.trim();
      if (eventRefMap != null) {
        return Object.hasOwn(eventRefMap, key) && id(eventRefMap[key]) ? eventRefMap[key] : null;
      }
      return id(key) ? key : null;
    };
    const cleanCognitions = [];
    const allowedSleepKeys = new Set(['kind', 'subject', 'value', 'salience', 'targetHint', 'visibility']);
    if (personal) allowedSleepKeys.add('sourceRefs');
    for (const entry of crystallizedCognitions) {
      if (!object(entry) || Object.keys(entry).some(k => !allowedSleepKeys.has(k))) throw Error('INVALID_ARGUMENT');
      if (!SLEEP_COGNITION_KINDS.includes(entry.kind)) throw Error('INVALID_ARGUMENT');
      if (!text(entry.subject, 64) || containsToolProtocol(entry.subject)) throw Error('INVALID_ARGUMENT');
      if (!text(entry.value, 200) || containsToolProtocol(entry.value)) throw Error('INVALID_ARGUMENT');
      if (entry.salience !== undefined && (!Number.isSafeInteger(entry.salience) || entry.salience < 1 || entry.salience > 10)) {
        throw Error('INVALID_ARGUMENT');
      }
      if (entry.targetHint !== undefined && (entry.kind !== 'wish' || !text(entry.targetHint, 128) || containsToolProtocol(entry.targetHint))) {
        throw Error('INVALID_ARGUMENT');
      }
      if (entry.visibility !== undefined && !COGNITION_VISIBILITIES.includes(entry.visibility)) {
        throw Error('INVALID_ARGUMENT');
      }
      cleanCognitions.push({
        ...(personal && entry.sourceRefs!==undefined && {sourceRefs:entry.sourceRefs}),
        kind: entry.kind,
        subject: entry.subject.trim(),
        value: entry.value.trim(),
        salience: Number(((entry.salience ?? 8) / 10).toFixed(4)),
        targetHint: entry.targetHint !== undefined ? entry.targetHint.trim() : null,
      });
    }
    const cleanSummary = summaryText?.trim();
    const cleanTags = [];
    const tagSeen = new Set();
    for (const tag of semanticTags) {
      if (!text(tag, 64) || containsToolProtocol(tag)) throw Error('INVALID_ARGUMENT');
      const ct = tag.trim();
      const nt = normalize(ct);
      if (!tagSeen.has(nt)) { tagSeen.add(nt); cleanTags.push(ct); }
    }
    const cleanEventIds = [];
    const eidSeen = new Set();
    for (const eid of sourceEventIds) {
      if (!id(eid)) throw Error('INVALID_ARGUMENT');
      if (!eidSeen.has(eid)) { eidSeen.add(eid); cleanEventIds.push(eid); }
    }
    let cleanCoveredIds = [];
    if (coveredEventIds !== undefined) {
      if (!Array.isArray(coveredEventIds)) throw Error('INVALID_ARGUMENT');
      const covSeen = new Set();
      for (const eid of coveredEventIds) {
        if (!id(eid)) throw Error('INVALID_ARGUMENT');
        if (!covSeen.has(eid)) { covSeen.add(eid); cleanCoveredIds.push(eid); }
      }
    }
    const ts = at !== undefined ? at : now();
    if (!time(ts)) throw Error('INVALID_ARGUMENT');

    if (personal) return write(()=>{
      if (new Set(sourceEventIds).size!==sourceEventIds.length || cleanCoveredIds.length!==(coveredEventIds?.length??0)) throw Error('INVALID_ARGUMENT');
      const proposal=digest([inputProof,targetSession,cleanSummary,summaryRef,cleanTags,cleanEventIds,cleanCoveredIds,
        cleanCognitions,updates,merges,prunes,replayEventIds,associations]);
      const receipt=personal.sleepReceipt?.({personaId,permissionVersion,sleepActivityId},proposal);
      if (receipt) return receipt;
      if (hasTable('mat_activities') && !sleepLease) throw Error('FORBIDDEN');
      const current=sleepConsolidationPlan(personaId,sleepActivityId);
      if (targetSession || !current?.scopes.length || current.scopes[0].inputProof!==inputProof) throw Error('STALE_VERSION');
      return commitPersonalSleep({personaId,p,sleepActivityId,inputProof,summaryText:cleanSummary,semanticTags:cleanTags,
        sourceEventIds:cleanEventIds,covered:coveredEventIds===undefined?cleanEventIds:cleanCoveredIds,
        items:cleanCognitions,ts,replayEventIds,associations,summaryRef,updates,merges,prunes,sleepLease,proposal});
    });
    const pubKey = publicMemoryKey(permissionVersion);
    const forcedVisibility = targetSession === pubKey ? 'public' : 'personal';
    const cogSourceSession = targetSession === pubKey ? 'public' : (targetSession || null);
    const cogSourceEvent = cleanEventIds[0] ?? null;

    const committed = write(() => {
      // Strictly verify EVERY sourceEventId and coveredEventId belongs to (worldInstanceId, personaId, permissionVersion, targetSession)
      const checkStmt = db.prepare(`SELECT source, projection FROM cognition_history
        WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND eventId=?`);
      for (const eid of cleanEventIds) {
        const row = checkStmt.get(worldInstanceId, personaId, permissionVersion, targetSession, eid);
        if (!row) throw Error('FORBIDDEN');
      }
      for (const eid of cleanCoveredIds) {
        if (eidSeen.has(eid)) continue;
        const row = checkStmt.get(worldInstanceId, personaId, permissionVersion, targetSession, eid);
        if (!row) throw Error('FORBIDDEN');
      }
      const tagsJson = JSON.stringify(cleanTags);
      const eventsJson = JSON.stringify(cleanEventIds);
      const existing = db.prepare(`SELECT * FROM cognition_summaries
        WHERE worldInstanceId=? AND personaId=? AND sleepActivityId=? AND session=?`)
        .get(worldInstanceId, personaId, sleepActivityId, targetSession);
      if (existing) {
        if (existing.summaryText === cleanSummary && existing.semanticTags === tagsJson && existing.sourceEventIds === eventsJson) {
          return { status: 'deduplicated', summaryId: existing.summaryId, session: targetSession, sourceCount: cleanEventIds.length, crystallizedCount: 0, mergedCount: 0, prunedCount: 0, replayedCount: 0, associatedCount: 0 };
        }
        throw Error('CONFLICT');
      }
      const summaryId = digest(['sleep-summary', worldInstanceId, personaId, permissionVersion, sleepActivityId, targetSession]);
      // Preserve the full local memory, but never let a mixed-input summary,
      // new crystallization or rewritten value inherit a single clean event.
      const restrictOutput=key=>{
        if (soulFor && portableInputs!==true) db.prepare(`INSERT INTO cognition_soul_grants
          (cognitionId,permissionVersion,fingerprint,turnId) VALUES(?,?,'restricted',NULL)
          ON CONFLICT(cognitionId) DO UPDATE SET fingerprint='restricted',turnId=NULL`).run(key,permissionVersion);
        return key;
      };
      restrictOutput('summary:'+summaryId);
      db.prepare(`INSERT INTO cognition_summaries(
        summaryId, worldInstanceId, personaId, permissionVersion, session, sleepActivityId, summaryText, semanticTags, sourceEventIds, createdAt
      ) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(summaryId, worldInstanceId, personaId, permissionVersion, targetSession, sleepActivityId, cleanSummary, tagsJson, eventsJson, ts);

      indexSummaryEntry({
        summaryId, personaId, permissionVersion, session: targetSession,
        summaryText: cleanSummary, semanticTags: tagsJson,
      });

      const insMeta = db.prepare(`INSERT OR IGNORE INTO cognition_memory_meta(
        worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
      ) VALUES(?,?,?,0.5,0,NULL,'vivid',?,0,8.4,NULL)`);
      const updMeta = db.prepare(`UPDATE cognition_memory_meta
        SET consolidatedAt=coalesce(consolidatedAt, ?),
            stabilityDays=min(365.0, round(coalesce(stabilityDays, 7.0) * 1.2, 4))
        WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
      for (const eid of cleanEventIds) {
        const res = updMeta.run(ts, worldInstanceId, personaId, eid);
        if (res.changes === 0) insMeta.run(worldInstanceId, personaId, eid, ts);
      }
      if (cleanCoveredIds.length > 0) {
        const insCovMeta = db.prepare(`INSERT OR IGNORE INTO cognition_memory_meta(
          worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
        ) VALUES(?,?,?,0.5,0,NULL,'vivid',?,0,7.0,NULL)`);
        const updCovMeta = db.prepare(`UPDATE cognition_memory_meta
          SET consolidatedAt=coalesce(consolidatedAt, ?)
          WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
        for (const eid of cleanCoveredIds) {
          if (eidSeen.has(eid)) continue;
          const res = updCovMeta.run(ts, worldInstanceId, personaId, eid);
          if (res.changes === 0) insCovMeta.run(worldInstanceId, personaId, eid, ts);
        }
      }

      const isPublicScope = targetSession === pubKey;
      const expectedVis = isPublicScope ? 'public' : 'personal';

      let mergedCount = 0;
      if (merges.length > 0 && hasTable('persona_cognitions')) {
        const selCogStmt = db.prepare(`SELECT cognitionId, personaId, kind, subject, value, visibility, status, salience, evidenceCount, sourceEventId
          FROM persona_cognitions WHERE cognitionId=?`);
        const updDropStmt = db.prepare(`UPDATE persona_cognitions
          SET status='superseded', supersedesId=?, updatedAt=?
          WHERE cognitionId=? AND personaId=? AND status='active'`);
        const updKeepValueStmt = db.prepare(`UPDATE persona_cognitions
          SET value=?, evidenceCount=?, salience=?, lastReinforcedAt=?, updatedAt=?
          WHERE cognitionId=? AND personaId=? AND status='active'`);
        const updKeepNoValStmt = db.prepare(`UPDATE persona_cognitions
          SET evidenceCount=?, salience=?, lastReinforcedAt=?, updatedAt=?
          WHERE cognitionId=? AND personaId=? AND status='active'`);
        const isSameTopicForFactMerge = (keepSubj, dropSubj) => {
          const nk = normalizeSubjectKey(keepSubj);
          const nd = normalizeSubjectKey(dropSubj);
          if (!nk || !nd) return false;
          if (nk === nd) return true;
          if (bigramDice(keepSubj, dropSubj) >= 0.5) return true;
          const sk = stripPunct(keepSubj);
          const sd = stripPunct(dropSubj);
          if (sk.length >= 2 && sd.length >= 2 && (sk.includes(sd) || sd.includes(sk))) return true;
          return false;
        };

        for (const entry of merges) {
          if (mergedCount >= 8) break;
          if (!object(entry)) continue;
          const keepId = resolveCogRef(entry.keepRef);
          if (!keepId || !Array.isArray(entry.dropRefs) || !entry.dropRefs.length || entry.dropRefs.length > 16) continue;

          let nextMergedValue = null;
          if (entry.mergedValue !== undefined) {
            if (typeof entry.mergedValue !== 'string' || !text(entry.mergedValue.trim(), 200) || containsToolProtocol(entry.mergedValue)) {
              continue;
            }
            nextMergedValue = entry.mergedValue.trim();
          }

          let rawDropsValid = true;
          const dropIds = [];
          const dropSeen = new Set();
          for (const dRef of entry.dropRefs) {
            const dId = resolveCogRef(dRef);
            if (!dId) { rawDropsValid = false; break; }
            if (dId === keepId || dropSeen.has(dId)) continue;
            dropSeen.add(dId);
            dropIds.push(dId);
          }
          if (!rawDropsValid || !dropIds.length) continue;

          const keepRow = selCogStmt.get(keepId);
          if (!keepRow || keepRow.personaId !== personaId || keepRow.status !== 'active') continue;
          if (keepRow.kind === 'self_alias' || keepRow.kind === 'owner_alias') continue;
          if (keepRow.visibility !== expectedVis) continue;

          const dropRows = [];
          let dropsOk = true;
          const keepGroup = COGNITION_COMPAT_GROUP[keepRow.kind];
          for (const dId of dropIds) {
            const dRow = selCogStmt.get(dId);
            if (!dRow || dRow.personaId !== personaId || dRow.status !== 'active') { dropsOk = false; break; }
            if (dRow.kind === 'self_alias' || dRow.kind === 'owner_alias') { dropsOk = false; break; }
            if (dRow.visibility !== expectedVis) { dropsOk = false; break; }
            if (keepRow.visibility === 'public' && dRow.visibility === 'personal') { dropsOk = false; break; }
            if (keepRow.kind !== dRow.kind) {
              const dropGroup = COGNITION_COMPAT_GROUP[dRow.kind];
              if (!keepGroup || !dropGroup) { dropsOk = false; break; }
              if (keepGroup !== dropGroup) {
                if (dRow.kind !== 'fact' || !isSameTopicForFactMerge(keepRow.subject, dRow.subject)) {
                  dropsOk = false;
                  break;
                }
              }
            }
            dropRows.push(dRow);
          }
          if (!dropsOk || !dropRows.length) continue;

          let droppedHere = 0;
          for (const dRow of dropRows) {
            const r = updDropStmt.run(keepId, ts, dRow.cognitionId, personaId);
            if (r.changes === 1) droppedHere++;
          }
          if (droppedHere > 0) {
            const nextEvidence = (keepRow.evidenceCount ?? 1) + droppedHere;
            const maxDropSal = Math.max(...dropRows.map(d => d.salience ?? 0.5));
            const nextSalience = Number(Math.min(1.0, Math.max(keepRow.salience ?? 0.8, maxDropSal)).toFixed(4));
            if (nextMergedValue !== null) {
              updKeepValueStmt.run(nextMergedValue, nextEvidence, nextSalience, ts, ts, keepId, personaId);
              restrictOutput(keepId);
            } else {
              updKeepNoValStmt.run(nextEvidence, nextSalience, ts, ts, keepId, personaId);
            }
            mergedCount++;
          }
        }
      }

      let prunedCount = 0;
      if (prunes.length > 0 && hasTable('persona_cognitions')) {
        const selPruneStmt = db.prepare(`SELECT cognitionId, personaId, kind, visibility, status, salience
          FROM persona_cognitions WHERE cognitionId=?`);
        const updDemoteStmt = db.prepare(`UPDATE persona_cognitions
          SET salience=?, updatedAt=? WHERE cognitionId=? AND personaId=? AND status='active'`);
        const updArchiveStmt = db.prepare(`UPDATE persona_cognitions
          SET status='forgotten', updatedAt=? WHERE cognitionId=? AND personaId=? AND status='active'`);
        const seenPruned = new Set();

        for (const entry of prunes) {
          if (prunedCount >= 5) break;
          if (!object(entry)) continue;
          if (entry.action !== 'demote' && entry.action !== 'archive') continue;
          const cogId = resolveCogRef(entry.cogRef);
          if (!cogId || seenPruned.has(cogId)) continue;
          const row = selPruneStmt.get(cogId);
          if (!row || row.personaId !== personaId || row.status !== 'active') continue;
          if (row.kind !== 'fact') continue;
          if (row.visibility !== expectedVis) continue;

          const curSal = row.salience ?? 0.5;
          if (entry.action === 'archive' && curSal < 0.75) {
            const r = updArchiveStmt.run(ts, cogId, personaId);
            if (r.changes === 1) { seenPruned.add(cogId); prunedCount++; }
          } else {
            const nextSal = Number(Math.max(0.2, curSal - 0.3).toFixed(4));
            const r = updDemoteStmt.run(nextSal, ts, cogId, personaId);
            if (r.changes === 1) { seenPruned.add(cogId); prunedCount++; }
          }
        }
      }

      let crystallizedCount = 0;
      if (cleanCognitions.length > 0 && hasTable('persona_cognitions')) {
        const updSame = db.prepare(`UPDATE persona_cognitions
          SET evidenceCount=?, salience=?, lastReinforcedAt=?, updatedAt=? WHERE cognitionId=?`);
        const updSup = db.prepare(`UPDATE persona_cognitions
          SET status='superseded', updatedAt=? WHERE cognitionId=? AND personaId=? AND status='active'`);
        const insCog = db.prepare(`INSERT INTO persona_cognitions(
          cognitionId,personaId,kind,subject,value,confidence,visibility,
          sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt,supersedesId,targetHint
        ) VALUES(?,?,?,?,?,?,?,?,?,'active',?,?,?,?,?,?,?)`);
        for (const item of cleanCognitions) {
          const normSubj = normalizeSubjectKey(item.subject);
          const normVal = normalize(item.value);
          const allActive = db.prepare(`SELECT cognitionId,kind,subject,value,visibility,salience,evidenceCount,targetHint
            FROM persona_cognitions WHERE personaId=? AND status='active' ORDER BY salience DESC, updatedAt DESC, rowid DESC`).all(personaId);
          const sameSubjRows = allActive.filter(r =>
            r.kind === item.kind &&
            normalizeSubjectKey(r.subject) === normSubj &&
            !(r.visibility === 'personal' && forcedVisibility === 'public')
          );
          const exactMatch = sameSubjRows.find(r => normalize(r.value.trim()) === normVal);
          if (exactMatch) {
            const nextCount = (exactMatch.evidenceCount ?? 1) + 1;
            const nextSalience = Number(Math.min(1.0, Math.max(exactMatch.salience ?? 0.8, item.salience) + 0.05).toFixed(4));
            updSame.run(nextCount, nextSalience, ts, ts, exactMatch.cognitionId);
            crystallizedCount++;
            continue;
          }
          const isGenericSubj = GENERIC_COGNITION_SUBJECTS.has(normSubj);
          if (sameSubjRows.length > 0) {
            const nearMatch = sameSubjRows.find(r =>
              !hasConflictingEntities(`${item.subject} ${item.value}`, `${r.subject} ${r.value}`) &&
              !negPolarityMismatch(item.value, r.value) &&
              (bigramDice(item.value, r.value) >= 0.45 || samePolarityContainment(item.value, r.value))
            );
            if (nearMatch) {
              const nextCount = (nearMatch.evidenceCount ?? 1) + 1;
              const nextSalience = Number(Math.min(1.0, Math.max(nearMatch.salience ?? 0.8, item.salience) + 0.05).toFixed(4));
              updSame.run(nextCount, nextSalience, ts, ts, nearMatch.cognitionId);
              crystallizedCount++;
              continue;
            }
            if (!isGenericSubj) {
              const old = sameSubjRows[0];
              updSup.run(ts, old.cognitionId, personaId);
              const nextCount = (old.evidenceCount ?? 1) + 1;
              insCog.run(restrictOutput(randomUUID()), personaId, item.kind, item.subject, item.value, 1.0, forcedVisibility,
                cogSourceEvent, cogSourceSession, ts, ts, item.salience, nextCount, ts, old.cognitionId, item.targetHint ?? old.targetHint ?? null);
              crystallizedCount++;
              continue;
            }
          }
          let mergedCross = false;
          const myGroup = COGNITION_COMPAT_GROUP[item.kind];
          if (myGroup && normVal.length >= 10) {
            for (const r of allActive) {
              if (COGNITION_COMPAT_GROUP[r.kind] !== myGroup) continue;
              if (r.visibility !== forcedVisibility) continue;
              if (normalize(r.value.trim()).length < 10) continue;
              if (hasConflictingEntities(`${item.subject} ${item.value}`, `${r.subject} ${r.value}`)) continue;
              if (negPolarityMismatch(item.value, r.value)) continue;
              const simSubj = bigramDice(item.subject, r.subject);
              const simVal = bigramDice(item.value, r.value);
              const cont = containmentRatio(item.value, r.value, 12);
              if ((simSubj >= 0.60 && simVal >= 0.38) || simVal >= 0.54 || cont >= 0.80) {
                const nextCount = (r.evidenceCount ?? 1) + 1;
                const nextSalience = Number(Math.min(1.0, Math.max(r.salience ?? 0.8, item.salience) + 0.05).toFixed(4));
                updSame.run(nextCount, nextSalience, ts, ts, r.cognitionId);
                mergedCross = true;
                break;
              }
            }
          }
          if (!mergedCross) {
            insCog.run(restrictOutput(randomUUID()), personaId, item.kind, item.subject, item.value, 1.0, forcedVisibility,
              cogSourceEvent, cogSourceSession, ts, ts, item.salience, 1, ts, null, item.targetHint);
          }
          crystallizedCount++;
        }
        const activeCount = db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId=? AND status='active'`).get(personaId).n;
        if (activeCount > 96) {
          const overflow = activeCount - 96;
          const toForget = db.prepare(`SELECT cognitionId FROM persona_cognitions
            WHERE personaId=? AND status='active' AND kind NOT IN ('self_alias','owner_alias')
            ORDER BY salience ASC, coalesce(lastReinforcedAt, updatedAt, createdAt) ASC, updatedAt ASC, rowid ASC
            LIMIT ?`).all(personaId, overflow);
          const updForget = db.prepare(`UPDATE persona_cognitions SET status='forgotten', updatedAt=? WHERE cognitionId=?`);
          for (const row of toForget) updForget.run(ts, row.cognitionId);
        }
      }


      let replayedCount = 0;
      if (replayEventIds.length > 0 && hasTable('cognition_memory_meta')) {
        const worldSec = resolveWorldRefSec(personaId);
        const insReplayMeta = db.prepare(`INSERT OR IGNORE INTO cognition_memory_meta(
          worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
        ) VALUES(?,?,?,0.5,0,NULL,'vivid',NULL,0,8.75,?)`);
        const updReplayMeta = db.prepare(`UPDATE cognition_memory_meta
          SET stabilityDays=min(365.0, round(coalesce(stabilityDays, 7.0) * 1.25, 4)),
              reachability='vivid',
              lastRecalledWorldAt=max(coalesce(lastRecalledWorldAt, 0), ?)
          WHERE worldInstanceId=? AND personaId=? AND eventId=?`);
        const seenReplayed = new Set();
        for (const ref of replayEventIds) {
          if (replayedCount >= 3) break;
          const eid = resolveEventRef(ref);
          if (!eid || seenReplayed.has(eid)) continue;
          const hRow = checkStmt.get(worldInstanceId, personaId, permissionVersion, targetSession, eid);
          if (!hRow) continue;
          seenReplayed.add(eid);
          const res = updReplayMeta.run(worldSec, worldInstanceId, personaId, eid);
          if (res.changes === 0) insReplayMeta.run(worldInstanceId, personaId, eid, worldSec);
          replayedCount++;
        }
      }

      let associatedCount = 0;
      if (associations.length > 0 && hasTable('memory_associations')) {
        const insAssoc = db.prepare(`INSERT OR IGNORE INTO memory_associations(
          worldInstanceId, personaId, fromEventId, toEventId, relation, weight
        ) VALUES(?,?,?,?,'sleep_theme',?)`);
        const seenPairs = new Set();
        for (const entry of associations) {
          if (associatedCount >= 4) break;
          if (!object(entry)) continue;
          if (entry.relation !== undefined && entry.relation !== 'sleep_theme') continue;
          const fromId = resolveEventRef(entry.fromRef);
          const toId = resolveEventRef(entry.toRef);
          if (!fromId || !toId || fromId === toId) continue;
          const pairKey = fromId < toId ? `${fromId}\0${toId}` : `${toId}\0${fromId}`;
          if (seenPairs.has(pairKey)) continue;
          const fromRow = checkStmt.get(worldInstanceId, personaId, permissionVersion, targetSession, fromId);
          const toRow = checkStmt.get(worldInstanceId, personaId, permissionVersion, targetSession, toId);
          if (!fromRow || !toRow) continue;
          let w = 0.7;
          if (entry.weight !== undefined) {
            if (typeof entry.weight !== 'number' || !Number.isFinite(entry.weight)) continue;
            w = entry.weight || 0.7;
          }
          const clampedWeight = Number(Math.min(0.85, Math.max(0.4, w)).toFixed(4));
          insAssoc.run(worldInstanceId, personaId, fromId, toId, clampedWeight);
          insAssoc.run(worldInstanceId, personaId, toId, fromId, clampedWeight);
          seenPairs.add(pairKey);
          associatedCount++;
        }
      }

      if (crystallizedCount > 0 || mergedCount > 0 || prunedCount > 0) {
        onCognitionChanged?.({ personaId });
      }
      return {
        status: 'committed',
        summaryId,
        session: targetSession,
        sourceCount: cleanEventIds.length,
        crystallizedCount,
        mergedCount,
        prunedCount,
        replayedCount,
        associatedCount,
      };
    });

    return committed;
  }

  function finishSleepJob({ personaId, sleepActivityId, permissionVersion, status, reason = null, scopesTotal = 0, scopesCompleted = 0 }) {
    if (!id(personaId) || !id(sleepActivityId) || !['running', 'completed', 'degraded', 'NEEDS_ATTENTION'].includes(status)) {
      throw Error('INVALID_ARGUMENT');
    }
    const p = person(personaId);
    const pv = permissionVersion ?? p?.permissionVersion ?? 1;
    const ts = now();
    if (!time(ts)) throw Error('INVALID_ARGUMENT');
    const cleanReason = reason != null ? String(reason).slice(0, 128) : null;
    return write(() => {
      db.prepare(`INSERT INTO cognition_sleep_jobs(
        worldInstanceId, personaId, sleepActivityId, permissionVersion, status, reason, scopesTotal, scopesCompleted, createdAt, updatedAt
      ) VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(worldInstanceId, personaId, sleepActivityId) DO UPDATE SET
        status=excluded.status,
        reason=excluded.reason,
        scopesTotal=excluded.scopesTotal,
        scopesCompleted=excluded.scopesCompleted,
        updatedAt=excluded.updatedAt
        WHERE cognition_sleep_jobs.status='running'`)
        .run(worldInstanceId, personaId, sleepActivityId, pv, status, cleanReason, scopesTotal, scopesCompleted, ts, ts);
      return { personaId, sleepActivityId, status, reason: cleanReason, scopesTotal, scopesCompleted };
    });
  }

  function habitExample(row) {
    const {context,status,conditions} = JSON.parse(row.projection).description;
    return {source:row.source,occurredAt:row.occurredAt,context,status,conditions};
  }

  function personalHabits(c,includeStopped) {
    const ctx=personalContext(c),groups=new Map(),asOf=clock();
    const history=personal.list(ctx,'history',{purpose:'context',limit:512});
    const controls=personal.list(ctx,'cognition',{purpose:'context',limit:512}).filter(r=>r.body.habitControl);
    for (const r of history) {
      const {topic,choice,context}=r.body.description;
      if (!text(topic) || !text(context) || !['support','counter','limited'].includes(choice)) continue;
      const key=digest([habitPolicy.version,r.session ?? '',normalize(topic)]);
      if (!groups.has(key)) groups.set(key,{topic,session:r.session ?? '',support:new Map(),counter:new Map(),limited:new Map()});
      const bucket=groups.get(key)[choice],setting=normalize(context);
      if (!bucket.has(setting) && bucket.size<habitPolicy.contexts) bucket.set(setting,r);
    }
    const result=[];
    for (const [habitRef,group] of groups) {
      if (group.support.size<2) continue;
      const control=controls.find(r=>r.body.habitControl===habitRef)?.body;
      if (control && !includeStopped) continue;
      const rows=[...group.support.values(),...group.counter.values(),...group.limited.values()];
      const disputed=[...group.counter.keys()].some(key=>group.support.has(key));
      const age=Math.min(...[...group.support.values()].map(r=>r.body.ageSeconds));
      const freshness=age>=habitPolicy.stopAfterSec?'inactive':age>=habitPolicy.decayAfterSec?'decaying':'current';
      const state=control?'stopped':freshness!=='current'?freshness:disputed?'disputed':'candidate';
      const examples=map=>[...map.values()].slice(0,habitPolicy.examples).map(({body,pastWorld})=>({
        source:body.source,occurredAt:body.occurredAt,context:body.description.context,status:body.description.status,
        ...(pastWorld && {pastWorld:true})}));
      const boundary=examples(group.limited);
      const revision=Number.parseInt(digest(rows.map(r=>[r.memoryId,r.revision])).slice(0,12),16);
      result.push({habitRef,topic:group.topic,policyVersion:habitPolicy.version,revision:control?.revision ?? revision,
        state,scope:group.session?'session':'personal',applicability:{contexts:[...group.support.keys()],boundaries:boundary.map(e=>e.context)},
        decay:{asOf,lastSupportAt:asOf-age,lastEvidenceAt:asOf-Math.min(...rows.map(r=>r.body.ageSeconds)),state:freshness},
        stopConditions:['explicit-withdrawal','context-mismatch','constraint-present','safety-limit','evidence-decayed'],
        evidence:{support:examples(group.support),counter:examples(group.counter),boundary},automatic:false,
        ...(control && {stoppedAt:control.stoppedAt}),_session:group.session,_evidenceVersion:revision,_rows:rows});
      if (result.length>=habitPolicy.topics) break;
    }
    return result;
  }

  function habitCandidates(c, includeStopped = true) {
    if (!readable(c,'context')) return [];
    if (personal) return personalHabits(c,includeStopped);
    const result = [];
    for (const key of readKeys(c)) {
      const params = binding(c,key);
      const topics = db.prepare(`SELECT topic,max(version) evidenceVersion FROM cognition_history
        WHERE ${scope} AND topic IS NOT NULL AND choice IS NOT NULL GROUP BY topic
        ORDER BY evidenceVersion DESC LIMIT ?`).all(...params,habitPolicy.topics);
      for (const {topic,evidenceVersion:latestEvidenceVersion} of topics) {
        const {habitKey,control}=habitControl(params,topic);
        if (control && !includeStopped) continue;
        const byChoice = kind => {
          const cutoff=control ? 'AND version<?' : '';
          return db.prepare(`SELECT version,source,occurredAt,topic,choice,setting,projection FROM (
            SELECT version,source,occurredAt,topic,choice,setting,projection,
              row_number() OVER (PARTITION BY setting ORDER BY version DESC) rank
            FROM cognition_history WHERE ${scope} AND topic=? AND choice=? ${cutoff}
          ) WHERE rank=1 ORDER BY version DESC LIMIT ?`).all(...params,topic,kind,
            ...(control?[control.revision]:[]),habitPolicy.contexts);
        };
        // One latest row per context prevents repetition in a single setting
        // from erasing independent support or a contextual counterexample.
        const supportRows=byChoice('support'), counterRows=byChoice('counter'), boundaryRows=byChoice('limited');
        if (supportRows.length < 2) continue;
        const supportSettings = new Set(supportRows.map(e=>e.setting));
        const evidence=[...supportRows,...counterRows,...boundaryRows];
        const supports=supportRows.slice(0,habitPolicy.examples).map(habitExample);
        const conflict=directConflict(params,topic,control?.revision);
        const counter=counterRows.slice(0,habitPolicy.examples);
        if (conflict && !counter.some(row=>row.setting===conflict.setting)) {
          const row=db.prepare(`SELECT version,source,occurredAt,setting,projection FROM cognition_history
            WHERE ${scope} AND topic=? AND choice='counter' AND setting=? AND version<? ORDER BY version DESC LIMIT 1`)
            .get(...params,topic,conflict.setting,control?.revision??Number.MAX_SAFE_INTEGER);
          if (row) counter[Math.max(0,counter.length-1)]=row;
        }
        const boundaries=boundaryRows.slice(0,habitPolicy.examples).map(habitExample);
        const evidenceVersion=control ? control.revision-1 : latestEvidenceVersion;
        const latestAt=Math.max(...evidence.map(e=>e.occurredAt));
        const {state,decay}=habitDecision(params,topic,control,conflict,latestAt);
        result.push({habitRef:habitKey,topic,policyVersion:habitPolicy.version,
          revision:control?.revision ?? evidenceVersion,state,scope:key?'session':'personal',
          applicability:{contexts:[...supportSettings],boundaries:boundaries.map(e=>e.context)},
          decay,
          stopConditions:['explicit-withdrawal','context-mismatch','constraint-present','safety-limit','evidence-decayed'],
          evidence:{support:supports,counter:counter.map(habitExample),boundary:boundaries},automatic:false,
          ...(control && {stoppedAt:control.stoppedAt}),
          _session:key,_evidenceVersion:evidenceVersion});
      }
    }
    return result;
  }

  function habits(c) {
    return habitCandidates(c).map(({_session,_evidenceVersion,_rows,...habit})=>habit);
  }

  // Called by the world-owned rememberIntent transaction. The withdrawal is
  // a control record only: source experiences and preference evidence remain.
  function stopHabit(c,habitRef,receiptId) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!id(habitRef) || !id(receiptId) || !readable(c,'context')) return false;
    const candidate=habitCandidates(c).find(h=>h.habitRef===habitRef);
    if (!candidate) return false;
    if (personal) {
      if (candidate.state==='stopped') return false;
      const stoppedAt=clock();
      personal.put(personalContext(c),{category:'cognition',sourceId:receiptId,tick:stoppedAt,
        session:candidate._session,independent:!candidate._session && candidate._rows.every(r=>r.independent),
        sources:candidate._rows.map(sourceOf),body:{kind:'habit',habitControl:habitRef,revision:candidate.revision+1,stoppedAt}});
      return true;
    }
    const params=binding(c,candidate._session);
    const priorReceipt=db.prepare(`SELECT habitKey FROM life_habit_controls WHERE worldInstanceId=? AND receiptId=?`)
      .get(worldInstanceId,receiptId);
    if (priorReceipt) return priorReceipt.habitKey===habitRef;
    const old=db.prepare(`SELECT receiptId FROM life_habit_controls WHERE
      worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND habitKey=?`)
      .get(...params,habitRef);
    if (old) return old.receiptId===receiptId;
    const clockValue=clock?.();
    const stoppedAt=time(clockValue) ? clockValue : Math.max(0,...candidate.evidence.support.map(e=>e.occurredAt));
    const recordedAt=now();
    if (!time(stoppedAt) || !time(recordedAt)) return false;
    const inserted=db.prepare(`INSERT INTO life_habit_controls(worldInstanceId,personaId,permissionVersion,session,
      habitKey,revision,state,receiptId,stoppedAt,recordedAt) VALUES(?,?,?,?,?,?,'stopped',?,?,?)`)
      .run(...params,habitRef,candidate._evidenceVersion+1,receiptId,stoppedAt,recordedAt);
    return inserted.changes===1;
  }

  function requireIngestedEvent(c, eventId, source, targetSubjectId) {
    const key = session(c);
    requireEvidence(key !== null);
    const row = db.prepare(`SELECT source,projection,occurredAt FROM cognition_history
      WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND (session='' OR session=?) AND eventId=?`)
      .get(worldInstanceId, c.personaId, c.permissionVersion, key, eventId);
    requireEvidence(!!row && row.source === source);
    if (relationPeer?.(eventId, c.personaId) !== targetSubjectId) throw Error('FORBIDDEN');
    if (personal) {
      const ctx=personalContext(c),peer=soul.bound(targetSubjectId),owner=soul.bound(c.personaId);
      if (!owner || !peer || peer===owner || c.soulId && c.soulId!==owner) throw Error('FORBIDDEN');
      const ids=personal.citationIds?.(ctx,worldInstanceId,[eventId]);
      if (!personal.list(ctx,'history',{ids}).some(r=>r.origin===worldInstanceId && r.sourceId===eventId &&
          r.body.source===source && r.body.occurredAt===row.occurredAt)) throw Error('FORBIDDEN');
    }
    return { ...row, projection: JSON.parse(row.projection) };
  }

  function recordRelation(c, input) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!authorized(c) || (c.worldInstanceId !== undefined && c.worldInstanceId !== worldInstanceId) ||
        (c.purpose !== undefined && c.purpose !== 'memory')) throw Error('FORBIDDEN');
    requireEvidence(object(input));
    const targetSubjectId = input.targetSubjectId ?? input.subjectId;
    const { eventId, evidenceId, source, polarity, dimension, uncertain, occurredAt, interpretation } = input;
    requireEvidence(id(targetSubjectId) && targetSubjectId !== c.personaId && id(eventId) && id(evidenceId) &&
      text(source) && REL_POLARITIES.includes(polarity) && REL_DIMENSIONS.includes(dimension) &&
      typeof uncertain === 'boolean' && time(occurredAt) && text(interpretation, 512));

    if (input.automatic === true || legacyContact(c.personaId,c.permissionVersion,targetSubjectId,eventId,evidenceId)) throw Error('FORBIDDEN');
    const ingested = requireIngestedEvent(c, eventId, source, targetSubjectId);
    const desc = ingested.projection.description;
    if (polarity === 'negative' && (
        ['declined', 'silence', 'delivery_failed', 'fatigue'].includes(input.reason) ||
        (source === 'invitation.changed' && (desc.state === 'declined' || desc.decision === 'decline')) ||
        (source === 'activity.ended' && desc.status === 'declined'))) {
      throw Error('FORBIDDEN');
    }
    requireEvidence(occurredAt === ingested.occurredAt);
    if (source === 'social.spoken' && desc.status === 'heard' && desc.muffled === true) {
      requireEvidence(uncertain === true);
    }

    return saveRelation(c,targetSubjectId,input);
  }

  function saveRelation(c,peer,input,prior=null) {
    const {eventId,evidenceId,source,polarity,dimension,occurredAt,interpretation}=input;
    const uncertain=prior ? 0 : +input.uncertain;
    const fields=[source,polarity,dimension,uncertain,occurredAt,interpretation,prior?.version ?? null];
    const extraKey=evidenceId+'#'+digest(fields);
    const params=binding(c,peer);
    const rows=db.prepare(`SELECT * FROM relationship_evidence WHERE worldInstanceId=? AND ownerPersonaId=?
      AND permissionVersion=? AND targetSubjectId=? AND eventId=? AND evidenceId IN (?,?)`)
      .all(...params,eventId,evidenceId,extraKey);
    const old=rows.find(r=>r.source===source && r.polarity===polarity && r.dimension===dimension &&
      r.uncertain===uncertain && r.occurredAt===occurredAt && r.interpretation===interpretation &&
      r.clarifiesVersion===(prior?.version ?? null));
    const receipt={targetSubjectId:peer,...(prior && {clarifiedVersion:prior.version})};
    // Never use a surviving local row as authority to re-grant a protected
    // original or change a different person's similarly numbered version.
    const current=row=>{
      if (!personal || !row) return null;
      const peerSoul=soul.bound(peer);
      const record=personal.list(personalContext(c),'relation').find(r=>r.origin===worldInstanceId &&
        r.sourceId===digest([peerSoul,row.version]) && r.body.peerSoul===peerSoul &&
        digest(relationBody(r.body,peerSoul))===digest(relationBody(row,peerSoul)));
      if (!record) throw Error('FORBIDDEN');
      return record;
    };
    if (old) {
      const source=current(old);
      if (source && c.callId) turnSources(db,c.turnId,[source]);
      return {...receipt,version:old.version,replayed:true};
    }
    if (prior?.clarifiedByVersion!=null || rows.some(r=>r.evidenceId===extraKey)) throw Error('CONFLICT');
    const previous=current(prior);
    const recordedAt=now();
    requireEvidence(time(recordedAt));
    const {version}=db.prepare(`SELECT coalesce(max(version),0)+1 version FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=?`).get(...params);
    const key=rows.length ? extraKey : evidenceId;
    db.prepare(`INSERT INTO relationship_evidence(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,
      version,eventId,evidenceId,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,
      clarifiedByVersion,clarifiesVersion) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?)`)
      .run(...params,version,eventId,key,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,prior?.version ?? null);
    if (prior) {
      const updated=db.prepare(`UPDATE relationship_evidence SET clarifiedByVersion=?
        WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND version=? AND clarifiedByVersion IS NULL`)
        .run(version,...params,prior.version);
      if (updated.changes!==1) throw Error('CONFLICT');
    }
    grantRelation(c,peer,version,eventId,key,previous);
    return {...receipt,version,replayed:false};
  }

  function clarifyRelation(c, input) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!authorized(c) || (c.worldInstanceId !== undefined && c.worldInstanceId !== worldInstanceId) ||
        (c.purpose !== undefined && c.purpose !== 'memory')) throw Error('FORBIDDEN');
    requireEvidence(object(input));
    const targetSubjectId = input.targetSubjectId ?? input.subjectId;
    const { targetVersion, eventId, evidenceId, source, polarity, dimension, occurredAt, interpretation } = input;
    requireEvidence(id(targetSubjectId) && targetSubjectId !== c.personaId && id(eventId) && id(evidenceId) &&
      text(source) && ['positive', 'neutral', 'negative'].includes(polarity) &&
      REL_DIMENSIONS.includes(dimension) && time(occurredAt) && text(interpretation, 512));

    if (input.automatic === true || legacyContact(c.personaId,c.permissionVersion,targetSubjectId,eventId,evidenceId)) throw Error('FORBIDDEN');
    const ingested = requireIngestedEvent(c, eventId, source, targetSubjectId);
    const desc = ingested.projection.description;
    if (desc.muffled || (polarity === 'negative' && (desc.state === 'declined' || desc.decision === 'decline'))) {
      throw Error('FORBIDDEN');
    }
    let prior;
    if (time(targetVersion) && targetVersion >= 1) {
      prior = db.prepare(`SELECT * FROM relationship_evidence
        WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND version=?`)
        .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, targetVersion);
    } else if (id(input.priorEventId)) {
      const candidates=db.prepare(`SELECT * FROM relationship_evidence
        WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND eventId=?
          AND uncertain=1 AND dimension=? LIMIT 2`).all(...binding(c,targetSubjectId),input.priorEventId,dimension);
      if (candidates.length!==1) throw Error('CONFLICT');
      [prior]=candidates;
    }
    requireEvidence(!!prior && Boolean(prior.uncertain));
    if (prior.clarifiedByVersion!=null && occurredAt!==ingested.occurredAt) throw Error('CONFLICT');
    if (prior.dimension!==dimension || eventId===prior.eventId || occurredAt<prior.occurredAt) throw Error('FORBIDDEN');
    requireEvidence(occurredAt===ingested.occurredAt);
    return saveRelation(c,targetSubjectId,input,prior);
  }

  function emptyRelationView(policyVersion = DEFAULT_DECAY.version, referenceTime = 0) {
    const dimensions = Object.fromEntries(REL_DIMENSIONS.map(d => [d, {
      polarity: null, positiveWeight: 0, negativeWeight: 0, neutralWeight: 0, uncertainWeight: 0, net: 0, count: 0,
    }]));
    return { status: 'unknown', policyVersion, referenceTime, clarified: false, uncertainCount: 0, dimensions, evidence: [] };
  }

  function personalRelations(c,targetSubjectId) {
    if (!authorized(c) || c.worldInstanceId!==worldInstanceId || session(c)===null ||
        c.soulId && c.soulId!==soul.bound(c.personaId)) return [];
    return personal.list(personalContext(c),'relation',{purpose:'context'}).filter(r=>{
      const peer=localFor?.(r.body.peerSoul);
      if (!id(peer) || peer===c.personaId || (targetSubjectId && peer!==targetSubjectId) || soul.bound(peer)!==r.body.peerSoul) return false;
      return !r.pastWorld || (hasTable('social_event_peers') && db.prepare(`SELECT 1 FROM social_event_peers p
        JOIN cognition_history h USING(personaId,eventId) WHERE h.worldInstanceId=? AND h.personaId=?
        AND h.permissionVersion=? AND h.session='' AND p.peerId=? LIMIT 1`).get(...binding(c,peer)));
    });
  }
  const relationRef=(c,r)=>r.body.clarifiedByVersion==null && cognitionRefFor(c,digest([r.memoryId,r.revision]));

  function soulRelations(c,targetSubjectId) {
    if (personal) {
      const records=personalRelations(c,targetSubjectId);
      if (!records.length) return [];
      const matches=[];
      const anchors=new Map(personal.list(personalContext(c),'history',{purpose:'context',limit:512})
        .map(r=>[digest([r.origin,r.sourceId]),r.body.ageSeconds]));
      for (const r of records) {
        const {peerSoul,...body}=r.body;
        const peer=localFor(peerSoul),cognitionRef=relationRef(c,r);
        const ageSeconds=anchors.get(digest([r.origin,body.eventId])) ?? body.ageSeconds;
        const scopeKey=digest([worldInstanceId,c.personaId,c.permissionVersion,c.runtimeGeneration,c.sessionId??'',c.bindingVersion??0]);
        const priorRef=!r.pastWorld && body.uncertain && cognitionRef && createHmac('sha256',getRefKey())
          .update(JSON.stringify([scopeKey,c.turnId,c.leaseId,'prior',peer,body.version])).digest('base64url');
        matches.push({...body,evidenceId:receiptEvidence(body.evidenceId),targetSubjectId:peer,pastWorld:r.pastWorld,
          ageSeconds,...(cognitionRef && {cognitionRef}),...(priorRef && {priorRef})});
      }
      return matches;
    }
    if (!personalReader(c)) return [];
    const matches = [];
    for (const r of foreignRows(c,'relation','memory')) {
      const peer = localFor(r.body.peerSoul);
      if (!id(peer) || peer===c.personaId || (targetSubjectId && peer!==targetSubjectId) ||
          soul.bound(peer)!==r.body.peerSoul) continue;
      // A binding alone does not establish that the traveller knows whom
      // she met here. Require a local, actually perceived peer event.
      if (!hasTable('social_event_peers') || !db.prepare(`SELECT 1 FROM social_event_peers p
          JOIN cognition_history h USING(personaId,eventId) WHERE h.worldInstanceId=? AND h.personaId=?
          AND h.permissionVersion=? AND h.session='' AND p.peerId=? LIMIT 1`)
        .get(worldInstanceId,c.personaId,c.permissionVersion,peer)) continue;
      const anchor = db.prepare(`SELECT body,atTick FROM cognition_soul WHERE soulId=? AND origin=? AND category='history'
        AND sourceId=? AND localPermission=?`).get(soul.bound(c.personaId),r.origin,r.body.eventId,c.permissionVersion);
      if (!anchor) continue;
      const ageSeconds = JSON.parse(anchor.body).ageSeconds+Math.max(0,resolveWorldRefSec(c.personaId)-anchor.atTick);
      const {peerSoul,...body} = r.body;
      matches.push({...body,targetSubjectId:peer,pastWorld:true,ageSeconds});
    }
    return matches;
  }

  function readRelationView(c, targetSubjectId, decayPolicy = {}) {
    const pVersion = time(decayPolicy?.version) && decayPolicy.version >= 1 ? decayPolicy.version : DEFAULT_DECAY.version;
    const halfLifeSec = typeof decayPolicy?.halfLifeSec === 'number' && Number.isFinite(decayPolicy.halfLifeSec) && decayPolicy.halfLifeSec > 0
      ? decayPolicy.halfLifeSec : DEFAULT_DECAY.halfLifeSec;
    const minWeight = typeof decayPolicy?.minWeight === 'number' && Number.isFinite(decayPolicy.minWeight) &&
      decayPolicy.minWeight >= 0 && decayPolicy.minWeight <= 1 ? decayPolicy.minWeight : DEFAULT_DECAY.minWeight;

    if (c?.worldInstanceId !== worldInstanceId || !id(c?.turnId) || !id(targetSubjectId) ||
        !authorized(c) || session(c) === null || (c.purpose !== undefined && c.purpose !== 'memory')) {
      return emptyRelationView(pVersion, time(decayPolicy?.referenceTime) ? decayPolicy.referenceTime : 0);
    }

    const rows = personal ? [] : db.prepare(`SELECT * FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=?
      ORDER BY version DESC`).all(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId)
      .filter(r=>!legacyContact(c.personaId,c.permissionVersion,targetSubjectId,r.eventId,r.evidenceId));
    rows.push(...soulRelations(c,targetSubjectId));
    if (!rows.length) {
      const refT = time(decayPolicy?.referenceTime) ? decayPolicy.referenceTime : (clock?.() ?? 0);
      return emptyRelationView(pVersion, time(refT) ? refT : 0);
    }

    const latestOccurredAt = rows.reduce((m, r) => r.pastWorld ? m : Math.max(m, r.occurredAt), 0);
    const referenceTime = time(decayPolicy?.referenceTime)
      ? decayPolicy.referenceTime
      : Math.max(latestOccurredAt, time(clock?.()) ? clock() : 0);

    const dims = Object.fromEntries(REL_DIMENSIONS.map(d => [d, {
      positiveWeight: 0, negativeWeight: 0, neutralWeight: 0, uncertainWeight: 0, count: 0,
    }]));
    let hasClarified = false;
    let uncertainCount = 0;

    const evidence = rows.map(row => {
      if (!personal && !row.pastWorld) ageAtHome(c.personaId,row,referenceTime,null);
      const age = row.ageSeconds ?? (row.pastWorld ? Infinity : Math.max(0, referenceTime - row.occurredAt));
      const weight = Number((minWeight + (1 - minWeight) * Math.pow(0.5, age / halfLifeSec)).toFixed(6));
      const isSuperseded = row.clarifiedByVersion != null;
      if (isSuperseded || row.clarifiesVersion != null) hasClarified = true;
      if (!isSuperseded) {
        if (row.uncertain) uncertainCount++;
        const bucket = dims[row.dimension];
        bucket.count++;
        bucket[`${row.polarity}Weight`] = Number((bucket[`${row.polarity}Weight`] + weight).toFixed(6));
      }
      return {
        version: row.version,
        eventId: row.eventId,
        evidenceId: receiptEvidence(row.evidenceId),
        ...(row.pastWorld && {pastWorld:true}),
        source: row.source,
        subjectId: row.targetSubjectId,
        polarity: row.polarity,
        dimension: row.dimension,
        uncertain: Boolean(row.uncertain),
        occurredAt: row.occurredAt,
        recordedAt: row.recordedAt,
        interpretation: row.interpretation,
        weight,
        ...(row.clarifiedByVersion != null && { clarifiedByVersion: row.clarifiedByVersion }),
        ...(row.clarifiesVersion != null && { clarifiesVersion: row.clarifiesVersion }),
      };
    });

    const dimensions = Object.fromEntries(REL_DIMENSIONS.map(d => {
      const b = dims[d];
      const net = Number((b.positiveWeight - b.negativeWeight).toFixed(6));
      let polarity = b.count ? 'neutral' : null;
      if (b.positiveWeight > b.negativeWeight) polarity = 'positive';
      else if (b.negativeWeight > b.positiveWeight) polarity = 'negative';
      else if ((b.positiveWeight > 0 && b.negativeWeight > 0) || (b.uncertainWeight > 0 && b.positiveWeight === 0 && b.negativeWeight === 0)) polarity = 'uncertain';
      return [d, { ...b, net, polarity }];
    }));

    return {
      status: hasClarified && uncertainCount === 0 ? 'clarified' : 'known',
      policyVersion: pVersion,
      referenceTime,
      clarified: hasClarified,
      uncertainCount,
      dimensions,
      evidence,
    };
  }

  function relationView(...args) {
    if (db.isTransaction) return readRelationView(...args);
    db.exec('BEGIN DEFERRED');
    try {
      const result = readRelationView(...args);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  // A return visit must not spend a fresh continuation on the old local copy.
  const currentStay=personal ? `JOIN people p ON p.personaId=i.personaId JOIN world_calls w ON w.receipt_id=i.receiptId
    AND json_extract(w.origin,'$.runtimeGeneration')=p.runtimeGeneration` : '';
  function canShortContinue(personaId, at = now()) {
    if (!id(personaId) || !Number.isSafeInteger(at) || at < 0) return false;
    const p = person(personaId);
    if (!p?.enabled || !hasTable('intentions')) return false;
    return withReadTx(() => {
      const cols = new Set(db.prepare("PRAGMA table_info('intentions')").all().map(r => r.name));
      if (!cols.has('scope')) return false;
      const hasContTbl = hasTable('intent_continuations');
      if (hasContTbl) {
        const recent = db.prepare(`SELECT 1 FROM intent_continuations
          WHERE personaId=? AND lastContinuedAt IS NOT NULL AND lastContinuedAt > ? LIMIT 1`)
          .get(personaId, at - 60000);
        if (recent) return false;
      }
      const curTick = clock?.();
      const expCond = cols.has('expiresAt') && Number.isSafeInteger(curTick) ? 'AND (i.expiresAt IS NULL OR i.expiresAt > ?)' : '';
      const args = expCond ? [personaId, p.permissionVersion, curTick] : [personaId, p.permissionVersion];
      const row = hasContTbl
        ? db.prepare(`SELECT i.* FROM intentions i ${currentStay}
            LEFT JOIN intent_continuations ic ON ic.intentId=i.intentId
            WHERE i.personaId=? AND i.permissionVersion=? AND i.active=1 AND i.scope='personal'
              AND coalesce(ic.continuationCount, 0) < 1 ${expCond}
            ORDER BY i.rowid ASC LIMIT 32`).all(...args).find(i=>!personal || personal.localIntent(i))
        : db.prepare(`SELECT i.* FROM intentions i ${currentStay}
            WHERE i.personaId=? AND i.permissionVersion=? AND i.active=1 AND i.scope='personal' ${expCond}
            ORDER BY i.rowid ASC LIMIT 32`).all(...args).find(i=>!personal || personal.localIntent(i));
      return Boolean(row);
    });
  }

  function markIntentionContinuation(personaId, at = now()) {
    if (!id(personaId) || !Number.isSafeInteger(at) || at < 0) return { continued: false };
    if (isReadOnlyDb() || !hasTable('intentions')) return { continued: false };
    const p = person(personaId);
    if (!p?.enabled) return { continued: false };
    return write(() => {
      const cols = new Set(db.prepare("PRAGMA table_info('intentions')").all().map(r => r.name));
      if (!cols.has('scope')) return { continued: false };
      db.exec(`CREATE TABLE IF NOT EXISTS intent_continuations(
        intentId TEXT PRIMARY KEY REFERENCES intentions(intentId),
        personaId TEXT NOT NULL,
        continuationCount INTEGER NOT NULL DEFAULT 0,
        lastContinuedAt INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS intent_cont_persona ON intent_continuations(personaId, lastContinuedAt);`);
      const recent = db.prepare(`SELECT 1 FROM intent_continuations
        WHERE personaId=? AND lastContinuedAt IS NOT NULL AND lastContinuedAt > ? LIMIT 1`)
        .get(personaId, at - 60000);
      if (recent) return { continued: false };
      const curTick = clock?.();
      const expCond = cols.has('expiresAt') && Number.isSafeInteger(curTick) ? 'AND (i.expiresAt IS NULL OR i.expiresAt > ?)' : '';
      const selArgs = expCond ? [personaId, p.permissionVersion, curTick] : [personaId, p.permissionVersion];
      const target = db.prepare(`SELECT i.* FROM intentions i ${currentStay}
        LEFT JOIN intent_continuations ic ON ic.intentId=i.intentId
        WHERE i.personaId=? AND i.permissionVersion=? AND i.active=1 AND i.scope='personal'
          AND coalesce(ic.continuationCount, 0) < 1 ${expCond}
        ORDER BY i.rowid ASC LIMIT 32`).all(...selArgs).find(i=>!personal || personal.localIntent(i));
      if (!target) return { continued: false };
      const upd = db.prepare(`INSERT INTO intent_continuations(intentId, personaId, continuationCount, lastContinuedAt)
        VALUES(?,?,1,?)
        ON CONFLICT(intentId) DO UPDATE SET
          continuationCount=intent_continuations.continuationCount+1,
          lastContinuedAt=excluded.lastContinuedAt
        WHERE intent_continuations.continuationCount < 1`)
        .run(target.intentId, personaId, at);
      if (upd.changes !== 1) return { continued: false };
      return { continued: true, intentId: target.intentId };
    });
  }

  const microDream = () => ({status:'disabled'});
  return Object.freeze({adopt,adoptPlan,notebookInputs,restrictTurn,growthProjection,soulSnapshot,stageSoul,activateSoul,permitsSoul,soulRelations,ingest,context,recall,remember,habits,stopHabit,microDream,recordRelation,clarifyRelation,relationView,recordCognition,editCognition,editSummary,extractAndRecord,cognitions,rememberChat,emerge,rebuildIndex,reindexSummary,syncEditedChatEvent,pendingSleepConsolidation,sleepConsolidationPlan,commitSleepConsolidation,finishSleepJob,canShortContinue,markIntentionContinuation});
}

// I05/I06: only a v2 create in solitude may cross this specific host grant.
// Neither the original receipt nor its audiences acquire the new authority.
function checkSolo(ok) {
  if (!ok) throw Error('UPGRADE_CONFLICT');
}

function soloProof(db, intent, {runtimeGeneration,previewDigest,previousTools}) {
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const {intentId,personaId,permissionVersion,revision,receiptId}=intent;
  const scope=get('SELECT * FROM intent_scope WHERE intentId=?',intentId);
  checkSolo(id(intentId) && id(personaId) && id(receiptId) && text(intent.text) &&
    intent.active===1 && revision===1 && intent.scope==='session' && scope?.sessionId==='' &&
    intent.reconsiderAt===null && intent.expiresAt===null && intent.targetKind===null &&
    intent.targetId===null && intent.targetLabel===null && intent.sourceEventId===null);

  const fact=get('SELECT * FROM facts WHERE streamId=? AND streamSeq=1',intentId);
  checkSolo(fact?.kind==='intent.changed' && fact.schemaVersion===1 && fact.receiptId===receiptId &&
    time(fact.occurredAt) && !get('SELECT 1 FROM facts WHERE streamId=? AND streamSeq<>1 LIMIT 1',intentId));
  const {eventId,turnId,rootEventId}=fact;
  const audience=get('SELECT * FROM fact_scope WHERE eventId=?',eventId);
  const turn=get('SELECT * FROM turns WHERE turnId=?',turnId);
  checkSolo(audience?.sessionId==='' && audience.bindingVersion===0 && turn?.personaId===personaId &&
    turn.rootEventId===rootEventId && ['completed','silent'].includes(turn.state));
  const wake=get('SELECT * FROM wake_scope WHERE wakeId=?',turn.wakeId);
  const seal=get('SELECT proof FROM scope_proof WHERE wakeId=?',turn.wakeId);
  const stimulus=get('SELECT * FROM stimuli WHERE wakeId=?',turn.wakeId);
  checkSolo(wake?.sessionId===null && wake.bindingVersion===null && wake.reminderId===null &&
    seal?.proof===digest(wake) && stimulus?.personaId===personaId && stimulus.confirmed===1 &&
    stimulus.parentTaskRef===turn.parentTaskRef && stimulus.permissionVersion===permissionVersion &&
    stimulus.runtimeGeneration===runtimeGeneration);
  // A private ingress cannot become a solo wake by clearing just its scope.
  const signal={personaId,contentRef:stimulus.contentRef,deadline:stimulus.deadline,
    parentTaskRef:stimulus.parentTaskRef,route:null};
  checkSolo(stimulus.payloadDigest===digest(signal) || stimulus.payloadDigest===digest({...signal,worldCausal:true}));

  const call=get('SELECT * FROM world_calls WHERE receipt_id=?',receiptId);
  let origin,response;
  try { origin=JSON.parse(call.origin); response=JSON.parse(call.response); }
  catch { throw Error('UPGRADE_CONFLICT'); }
  const {callId,attemptId}=origin??{};
  const worldInstanceId='seaside-town-1', name='rememberIntent';
  const payload=digest([name,{operation:'create',text:intent.text}]);
  checkSolo(id(callId) && id(attemptId) && digest(origin)===digest({worldInstanceId,personaId,turnId,
    rootEventId,callId,name,runtimeGeneration,permissionVersion,attemptId}) &&
    call.business_key===digest([worldInstanceId,personaId,turnId,callId]) && call.payload_digest===payload &&
    call.scope===digest([worldInstanceId,personaId,turnId,runtimeGeneration,permissionVersion,
      turn.leaseId,rootEventId,turn.expiresAt]));
  const native=get('SELECT * FROM native_calls WHERE turnId=? AND callId=?',turnId,callId);
  const visible=response?.visible;
  checkSolo(native?.state==='returned' && native.receiptId===receiptId && native.attemptId===attemptId &&
    native.digest===payload && response?.receiptId===receiptId && response.callId===callId &&
    response.businessKey===call.business_key && response.payloadDigest===payload && response.outcome==='committed' &&
    digest(response.eventIds??null)===digest([eventId]) && visible?.status==='committed' &&
    visible.operation==='create' && visible.state==='active' && visible.text===intent.text);
  return digest({intent,scope,fact,audience,turn,wake,seal,stimulus,call,native,previewDigest,previousTools});
}

export function previewSoloIntentions(db,actors) {
  checkSolo(db.isTransaction && Array.isArray(actors) && actors.length<=16);
  // Match the I03 retained window per actor. SELECT * also permits an empty
  // old table before personalIntentions.migrate() has added the v3 columns.
  const rows=db.prepare('SELECT * FROM intentions WHERE active<>0 ORDER BY intentId LIMIT ?').all(actors.length*32+1);
  checkSolo(rows.length<=actors.length*32);
  if (!rows.length) return [];
  const store=db.prepare('SELECT project_id projectId,world_instance_id worldInstanceId FROM ema_store').get();
  checkSolo(store?.worldInstanceId==='seaside-town-1');
  const grants=new Map();
  for (const a of actors) {
    if (!a.previewDigest) continue;
    const p=db.prepare('SELECT * FROM people WHERE personaId=?').get(a.personaId);
    checkSolo(!grants.has(a.personaId) && a.enabled===1 && currentPolicy(p)?.catalogVersion===lifeCatalogVersion &&
      p.toolCatalogDigest===a.catalog && p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration);
    const plan=previewPolicy(store,p,p.permissionVersion,{tools:sceneTownTools,catalogVersion:sceneCatalogVersion});
    checkSolo(plan.previewDigest===a.previewDigest && !plan.removed.length && plan.added.join(',')==='focus');
    grants.set(a.personaId,{...a,previousTools:JSON.stringify(plan.currentTools),count:0});
  }
  return rows.map(intent=>{
    const {intentId,personaId,permissionVersion,revision}=intent;
    const grant=grants.get(personaId);
    checkSolo(grant?.permissionVersion===permissionVersion && ++grant.count<=32);
    return {intentId,personaId,permissionVersion,revision,proof:soloProof(db,intent,grant)};
  });
}

export function carrySoloIntention(db,{intentId,personaId,permissionVersion,revision,proof}) {
  checkSolo(db.isTransaction);
  const p=db.prepare('SELECT * FROM people WHERE personaId=?').get(personaId);
  const migration=db.prepare(`SELECT * FROM tool_migrations WHERE personaId=? AND permissionVersion=?
    AND source='host'`).get(personaId,permissionVersion+1);
  checkSolo(currentPolicy(p)?.catalogVersion===sceneCatalogVersion && migration &&
    p.permissionVersion===migration.permissionVersion && p.runtimeGeneration===migration.runtimeGeneration &&
    p.tools===migration.approvedTools && p.tools===JSON.stringify(sceneTownTools) &&
    p.toolCatalogVersion===migration.catalogVersion &&
    p.toolCatalogDigest===migration.catalogDigest);
  const intent=db.prepare('SELECT * FROM intentions WHERE intentId=?').get(intentId);
  checkSolo(intent?.personaId===personaId && intent.permissionVersion===permissionVersion && intent.revision===revision &&
    proof===soloProof(db,intent,{...migration,runtimeGeneration:p.runtimeGeneration-1}));
  checkSolo(db.prepare(`UPDATE intentions SET permissionVersion=permissionVersion+1
    WHERE intentId=? AND personaId=? AND permissionVersion=? AND revision=? AND active=1 AND receiptId=?`)
    .run(intentId,personaId,permissionVersion,revision,intent.receiptId).changes===1);
}

// I06. The caller supplies the current, already resolved temporary reference.
// Save in the command transaction so a failed publication also rolls this back.
export function personalIntentions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS intentions(
    intentId TEXT PRIMARY KEY, personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
    text TEXT NOT NULL, revision INTEGER NOT NULL, active INTEGER NOT NULL, receiptId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intent_scope(intentId TEXT PRIMARY KEY REFERENCES intentions,sessionId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intent_continuations(
      intentId TEXT PRIMARY KEY REFERENCES intentions(intentId),
      personaId TEXT NOT NULL,
      continuationCount INTEGER NOT NULL DEFAULT 0,
      lastContinuedAt INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS intent_cont_persona ON intent_continuations(personaId, lastContinuedAt);
    CREATE INDEX IF NOT EXISTS intent_owner ON intentions(personaId,active)`);
  const extraColumns = [
    ["reconsiderAt", "INTEGER"],
    ["expiresAt", "INTEGER"],
    ["targetKind", "TEXT"],
    ["targetId", "TEXT"],
    ["targetLabel", "TEXT"],
    ["sourceEventId", "TEXT"],
    ["scope", "TEXT NOT NULL DEFAULT 'session'"],
  ];
  const cols = () => new Set(db.prepare("PRAGMA table_info(intentions)").all().map(r => r.name));
  const hasExtended = () => cols().has("scope");
  function migrate() {
    const present = cols();
    for (const [name, type] of extraColumns) {
      if (!present.has(name)) db.exec(`ALTER TABLE intentions ADD COLUMN ${name} ${type}`);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS intent_continuations(
      intentId TEXT PRIMARY KEY REFERENCES intentions(intentId),
      personaId TEXT NOT NULL,
      continuationCount INTEGER NOT NULL DEFAULT 0,
      lastContinuedAt INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS intent_cont_persona ON intent_continuations(personaId, lastContinuedAt);`);
  }
  function save(c,{intentId,revision,keep,text,receiptId,operation,reconsiderAt,expiresAt,target,sourceEventId,scope}) {
    if (!db.isTransaction) throw Error("TRANSACTION_REQUIRED");
    const needsV3 = c?.lifeV3 === true || reconsiderAt !== undefined || expiresAt !== undefined ||
      target !== undefined || sourceEventId !== undefined || scope !== undefined;
    if (needsV3) migrate();
    const extended = hasExtended();
    if (operation==="create" && revision===1 && keep) {
      if (extended) {
        db.prepare(`INSERT INTO intentions(intentId,personaId,permissionVersion,text,revision,active,receiptId,
          reconsiderAt,expiresAt,targetKind,targetId,targetLabel,sourceEventId,scope)
          VALUES(?,?,?,?,1,1,?,?,?,?,?,?,?,?)`)
          .run(intentId,c.personaId,c.permissionVersion,text,receiptId,
            reconsiderAt??null,expiresAt??null,target?.targetKind??null,target?.targetId??null,target?.targetLabel??null,
            sourceEventId??null,scope??"session");
      } else {
        db.prepare("INSERT INTO intentions VALUES(?,?,?,?,1,1,?)").run(intentId,c.personaId,c.permissionVersion,text,receiptId);
      }
      db.prepare("INSERT INTO intent_scope VALUES(?,?)").run(intentId,c.sessionId??"");
      intentionWriters.get(db)?.saveIntent(c,intentId,operation);
      return;
    }
    const prior=db.prepare("SELECT * FROM intentions WHERE intentId=?").get(intentId);
    const current=prior?.active;
    const allowed=keep ? ["revise",current===2?"resume":"suspend"] : ["withdraw"];
    const next=!keep?0:operation==="revise"?current:operation==="suspend"?2:1;
    const isPersonal = extended && prior?.scope === "personal";
    const scopeCheck = isPersonal
      ? "EXISTS(SELECT 1 FROM intent_scope WHERE intentId=?)"
      : "EXISTS(SELECT 1 FROM intent_scope WHERE intentId=? AND sessionId=?)";
    const scopeArgs = isPersonal ? [intentId] : [intentId, c.sessionId??""];
    if (![1,2].includes(current) || !allowed.includes(operation)) throw Error("STALE_VERSION");
    const changed = extended && operation === "revise"
      ? db.prepare(`UPDATE intentions SET text=coalesce(?,text),active=?,revision=?,receiptId=?,
          reconsiderAt=?,expiresAt=?,targetKind=?,targetId=?,targetLabel=?,scope=?
          WHERE intentId=? AND revision=? AND active=? AND personaId=? AND permissionVersion=? AND ${scopeCheck}`)
          .run(text??null,next,revision,receiptId,
            reconsiderAt!==undefined?reconsiderAt:(prior.reconsiderAt??null),
            expiresAt!==undefined?expiresAt:(prior.expiresAt??null),
            target?target.targetKind:(prior.targetKind??null),
            target?target.targetId:(prior.targetId??null),
            target?target.targetLabel:(prior.targetLabel??null),
            scope??prior.scope??"session",
            intentId,revision-1,current,c.personaId,c.permissionVersion,...scopeArgs).changes
      : db.prepare(`UPDATE intentions SET text=coalesce(?,text),active=?,revision=?,receiptId=?
          WHERE intentId=? AND revision=? AND active=? AND personaId=? AND permissionVersion=? AND ${scopeCheck}`)
          .run(text??null,next,revision,receiptId,intentId,revision-1,current,c.personaId,c.permissionVersion,...scopeArgs).changes;
    if (!changed) throw Error("STALE_VERSION");
    intentionWriters.get(db)?.saveIntent(c,intentId,operation,prior.scope);
  }
  function choose(c,prior,operation,receiptId) {
    return intentionWriters.get(db).choose(c,prior,operation,receiptId);
  }
  return Object.freeze({save,migrate,choose});
}


export function remediateMemoryDuplicates(db, { worldInstanceId = 'seaside-town-1', apply = false, at = Date.now(), personaIds = null } = {}) {
  const hasTbl = name => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  const targetSet = Array.isArray(personaIds) ? new Set(personaIds) : null;
  const isSha256Hex = s => typeof s === 'string' && /^[0-9a-f]{64}$/i.test(s);
  const rankReach = r => REACHABILITY_RANK[r] ?? 0;

  const cogClusters = [];
  const histClusters = [];
  const summaryRemaps = [];
  const assocSummary = { scanned: 0, remapped: 0, deletedSelfLoops: 0, insertedEdges: 0, deletedOldEdges: 0 };
  const speakerUpdates = [];
  let cogSupersededCount = 0;
  let histRemovedCount = 0;

  // --- Plan Phase 1: persona_cognitions ---
  if (hasTbl('persona_cognitions')) {
    const pcCols = new Set(db.prepare("PRAGMA table_info('persona_cognitions')").all().map(r => r.name));
    const hasExtendedPc = pcCols.has('salience') && pcCols.has('evidenceCount') && pcCols.has('lastReinforcedAt') && pcCols.has('supersedesId');
    const selectSql = hasExtendedPc
      ? "SELECT rowid AS _rowid, cognitionId, personaId, kind, subject, value, visibility, status, salience, evidenceCount, lastReinforcedAt, supersedesId, createdAt, updatedAt FROM persona_cognitions WHERE status='active' ORDER BY personaId ASC, rowid ASC"
      : "SELECT rowid AS _rowid, cognitionId, personaId, kind, subject, value, visibility, status, createdAt, updatedAt FROM persona_cognitions WHERE status='active' ORDER BY personaId ASC, rowid ASC";
    const allRows = db.prepare(selectSql).all().map(r => ({
      ...r,
      salience: r.salience ?? (['self_alias', 'owner_alias'].includes(r.kind) ? 0.95 : 0.8),
      evidenceCount: r.evidenceCount ?? 1,
      lastReinforcedAt: r.lastReinforcedAt ?? r.updatedAt ?? r.createdAt,
      supersedesId: r.supersedesId ?? null,
    }));

    const byPersona = new Map();
    for (const r of allRows) {
      if (targetSet && !targetSet.has(r.personaId)) continue;
      if (!byPersona.has(r.personaId)) byPersona.set(r.personaId, []);
      byPersona.get(r.personaId).push(r);
    }

    for (const [pid, rows] of byPersona.entries()) {
      // 1A) Alias slots (self_alias / owner_alias) by (kind, normalizeSubjectKey)
      const aliasGroups = new Map();
      const nonAliasRows = [];
      for (const r of rows) {
        if (r.kind === 'self_alias' || r.kind === 'owner_alias') {
          const k = `${r.kind}\0${normalizeSubjectKey(r.subject)}`;
          if (!aliasGroups.has(k)) aliasGroups.set(k, []);
          aliasGroups.get(k).push(r);
        } else {
          nonAliasRows.push(r);
        }
      }
      for (const group of aliasGroups.values()) {
        if (group.length < 2) continue;
        const sorted = [...group].sort((a, b) =>
          (a.value.trim().length - b.value.trim().length) ||
          ((b.salience ?? 0.95) - (a.salience ?? 0.95)) ||
          ((b.updatedAt ?? 0) - (a.updatedAt ?? 0)) ||
          (b._rowid - a._rowid)
        );
        const winner = sorted[0];
        const losers = sorted.slice(1);
        const latestLoser = [...losers].sort((a, b) => ((b.updatedAt ?? 0) - (a.updatedAt ?? 0)) || (b._rowid - a._rowid))[0];
        cogClusters.push({
          personaId: pid,
          kind: winner.kind,
          visibility: winner.visibility,
          reason: 'alias_slot',
          winnerId: winner.cognitionId,
          winnerSubject: winner.subject,
          winnerValue: winner.value,
          supersededIds: losers.map(l => l.cognitionId),
          evidenceCount: sorted.reduce((s, r) => s + (r.evidenceCount ?? 1), 0),
          salience: Number(Math.min(1.0, Math.max(...sorted.map(r => r.salience ?? 0.95))).toFixed(4)),
          lastReinforcedAt: Math.max(...sorted.map(r => r.lastReinforcedAt ?? r.updatedAt ?? r.createdAt ?? 0)),
          supersedesId: winner.supersedesId || latestLoser.cognitionId,
        });
        cogSupersededCount += losers.length;
      }

      // 1B) Non-alias rows grouped strictly within visibility
      const byVis = new Map();
      for (const r of nonAliasRows) {
        if (!byVis.has(r.visibility)) byVis.set(r.visibility, []);
        byVis.get(r.visibility).push(r);
      }
      for (const [vis, visRows] of byVis.entries()) {
        const n = visRows.length;
        const parent = Array.from({ length: n }, (_, i) => i);
        const find = x => {
          while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
          return x;
        };
        const components = new Map();
        for (let i = 0; i < n; i++) components.set(i, [i]);
        const union = (a, b) => {
          const ra = find(a);
          const rb = find(b);
          if (ra === rb) return;
          parent[rb] = ra;
          components.get(ra).push(...components.get(rb));
          components.delete(rb);
        };

        // Exact (kind, normalizeSubjectKey(subject)) within same visibility (skip generic fallback subjects)
        const exactBuckets = new Map();
        for (let i = 0; i < n; i++) {
          const normSubj = normalizeSubjectKey(visRows[i].subject);
          if (GENERIC_COGNITION_SUBJECTS.has(normSubj)) continue;
          const k = `${visRows[i].kind}\0${normSubj}`;
          if (!exactBuckets.has(k)) exactBuckets.set(k, []);
          exactBuckets.get(k).push(i);
        }
        for (const idxs of exactBuckets.values()) {
          for (let j = 1; j < idxs.length; j++) union(idxs[0], idxs[j]);
        }

        // Cross-subject safe similarity within same (visibility, compatGroup)
        const crossMatch = (a, b) => {
          if (!COGNITION_COMPAT_GROUP[a.kind] || COGNITION_COMPAT_GROUP[a.kind] !== COGNITION_COMPAT_GROUP[b.kind]) return false;
          if (normalize(a.value.trim()).length < 10 || normalize(b.value.trim()).length < 10) return false;
          if (hasConflictingEntities(`${a.subject} ${a.value}`, `${b.subject} ${b.value}`)) return false;
          if (negPolarityMismatch(a.value, b.value)) return false;
          const simSubj = bigramDice(a.subject, b.subject);
          const simVal = bigramDice(a.value, b.value);
          const cont = containmentRatio(a.value, b.value, 12);
          return (simSubj >= 0.60 && simVal >= 0.38) || simVal >= 0.54 || cont >= 0.80;
        };
        const componentCompatible = (ra, rb) => {
          const listA = components.get(ra);
          const listB = components.get(rb);
          for (const ia of listA) {
            for (const ib of listB) {
              const a = visRows[ia];
              const b = visRows[ib];
              if (hasConflictingEntities(`${a.subject} ${a.value}`, `${b.subject} ${b.value}`)) return false;
              if (negPolarityMismatch(a.value, b.value)) return false;
            }
          }
          return true;
        };

        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const ri = find(i);
            const rj = find(j);
            if (ri === rj) continue;
            if (crossMatch(visRows[i], visRows[j]) && componentCompatible(ri, rj)) {
              union(ri, rj);
            }
          }
        }

        for (const idxs of components.values()) {
          if (idxs.length < 2) continue;
          const clusterRows = idxs.map(i => visRows[i]);
          const sorted = [...clusterRows].sort((a, b) =>
            ((b.salience ?? 0.8) - (a.salience ?? 0.8)) ||
            (b.value.trim().length - a.value.trim().length) ||
            ((b.updatedAt ?? 0) - (a.updatedAt ?? 0)) ||
            (b._rowid - a._rowid)
          );
          const winner = sorted[0];
          const losers = sorted.slice(1);
          const latestLoser = [...losers].sort((a, b) => ((b.updatedAt ?? 0) - (a.updatedAt ?? 0)) || (b._rowid - a._rowid))[0];
          const exactSameSubj = clusterRows.every(r => r.kind === winner.kind && normalizeSubjectKey(r.subject) === normalizeSubjectKey(winner.subject));
          cogClusters.push({
            personaId: pid,
            kind: winner.kind,
            visibility: vis,
            reason: exactSameSubj ? 'same_kind_subject' : 'safe_semantic_cluster',
            winnerId: winner.cognitionId,
            winnerSubject: winner.subject,
            winnerValue: winner.value,
            supersededIds: losers.map(l => l.cognitionId),
            evidenceCount: sorted.reduce((s, r) => s + (r.evidenceCount ?? 1), 0),
            salience: Number(Math.min(1.0, Math.max(...sorted.map(r => r.salience ?? 0.8))).toFixed(4)),
            lastReinforcedAt: Math.max(...sorted.map(r => r.lastReinforcedAt ?? r.updatedAt ?? r.createdAt ?? 0)),
            supersedesId: winner.supersedesId || latestLoser.cognitionId,
          });
          cogSupersededCount += losers.length;
        }
      }
    }
  }

  // --- Plan Phase 2: cognition_history & associations/summaries ---
  const hasHist = hasTbl('cognition_history');
  const hasMeta = hasTbl('cognition_memory_meta');
  const hasSummaries = hasTbl('cognition_summaries');
  const hasAssoc = hasTbl('memory_associations');
  const hasFts = hasTbl('cognition_fts');
  const hasCont = hasTbl('cognition_continuity');
  const hasSucc = hasTbl('cognition_successors');

  const histPlanByPersona = new Map();
  if (hasHist) {
    const histPersonas = db.prepare("SELECT DISTINCT personaId FROM cognition_history WHERE worldInstanceId=? ORDER BY personaId ASC")
      .all(worldInstanceId).map(r => r.personaId);
    for (const pid of histPersonas) {
      if (targetSet && !targetSet.has(pid)) continue;
      // Build scope equivalence Union-Find for pid
      const ufParent = new Map();
      const ufFind = k => {
        if (!ufParent.has(k)) ufParent.set(k, k);
        let cur = k;
        while (ufParent.get(cur) !== cur) cur = ufParent.get(cur);
        let walk = k;
        while (ufParent.get(walk) !== cur) { const nxt = ufParent.get(walk); ufParent.set(walk, cur); walk = nxt; }
        return cur;
      };
      const ufUnion = (a, b) => {
        const ra = ufFind(a);
        const rb = ufFind(b);
        if (ra !== rb) ufParent.set(rb, ra);
      };
      const linkContRows = [];
      if (hasCont) linkContRows.push(...db.prepare("SELECT * FROM cognition_continuity WHERE personaId=?").all(pid));
      if (hasSucc) linkContRows.push(...db.prepare("SELECT * FROM cognition_successors WHERE personaId=?").all(pid));
      for (const r of linkContRows) {
        ufUnion(`${r.previousPermission}\0`, `${r.permissionVersion}\0`);
        if (r.previousSession && r.currentSession) {
          ufUnion(`${r.previousPermission}\0${r.previousSession}`, `${r.permissionVersion}\0${r.currentSession}`);
        }
        if (r.previousPublic && r.currentPublic) {
          ufUnion(`${r.previousPermission}\0${r.previousPublic}`, `${r.permissionVersion}\0${r.currentPublic}`);
        }
      }

      const rows = db.prepare(`SELECT rowid AS _rowid, permissionVersion, session, version, eventId, commitRef, fingerprint, source, occurredAt, projection
        FROM cognition_history WHERE worldInstanceId=? AND personaId=?
        ORDER BY occurredAt ASC, permissionVersion ASC, version ASC, rowid ASC`).all(worldInstanceId, pid);

      for (const r of rows) {
        try { r._proj = JSON.parse(r.projection); } catch { r._proj = null; }
      }

      const removedSet = new Set();
      const remap = new Map();
      const speakerRepairs = new Map();
      const clusterReasons = new Map();
      const effSpeaker = r => speakerRepairs.get(r.eventId) ?? r._proj?.description?.speaker ?? '来信人';

      // Step 2.1: same-scope ingest UUID vs rememberChat sha256 on message.received
      const byScope = new Map();
      for (const r of rows) {
        if (r.source !== 'message.received' || typeof r._proj?.description?.text !== 'string') continue;
        const sk = `${r.permissionVersion}\0${r.session}`;
        if (!byScope.has(sk)) byScope.set(sk, []);
        byScope.get(sk).push(r);
      }
      for (const scopeRows of byScope.values()) {
        const ingestRows = scopeRows.filter(r => !isSha256Hex(r.eventId));
        const chatBuckets = new Map();
        for (const r of scopeRows) {
          if (!isSha256Hex(r.eventId)) continue;
          const nt = normalize(r._proj.description.text.trim());
          if (!chatBuckets.has(nt)) chatBuckets.set(nt, []);
          chatBuckets.get(nt).push(r);
        }
        const matchedChats = new Set();
        for (const ing of ingestRows) {
          const nt = normalize(ing._proj.description.text.trim());
          const candidates = chatBuckets.get(nt) ?? [];
          let best = null;
          let bestDt = Infinity;
          for (const ch of candidates) {
            if (matchedChats.has(ch.eventId)) continue;
            const dt = Math.abs(ing.occurredAt - ch.occurredAt);
            if (dt <= 120 && (dt < bestDt || (dt === bestDt && ch.version < best.version))) {
              best = ch;
              bestDt = dt;
            }
          }
          if (best) {
            matchedChats.add(best.eventId);
            removedSet.add(best.eventId);
            remap.set(best.eventId, ing.eventId);
            clusterReasons.set(best.eventId, 'same_scope_ingest_rememberChat');
            const chSp = best._proj.description.speaker;
            if (chSp && chSp !== '来信人' && effSpeaker(ing) === '来信人') {
              speakerRepairs.set(ing.eventId, chSp);
            }
          }
        }
      }

      // Step 2.2: cross-pv replay & overlap for message.received / speech.self within equivalence chain
      const msgBuckets = new Map();
      for (const r of rows) {
        if (removedSet.has(r.eventId)) continue;
        if (!['message.received', 'speech.self'].includes(r.source)) continue;
        const txt = r._proj?.description?.text;
        if (typeof txt !== 'string' || !txt.trim()) continue;
        const chain = ufFind(`${r.permissionVersion}\0${r.session}`);
        const bk = `${chain}\0${r.source}\0${normalize(txt.trim())}`;
        if (!msgBuckets.has(bk)) msgBuckets.set(bk, []);
        msgBuckets.get(bk).push(r);
      }
      for (const bucketRows of msgBuckets.values()) {
        if (bucketRows.length < 2) continue;
        const clusters = [];
        for (const r of bucketRows) {
          let placed = false;
          for (const cl of clusters) {
            if (Math.abs(r.occurredAt - cl.anchorOccurredAt) <= 120) {
              cl.items.push(r);
              placed = true;
              break;
            }
          }
          if (!placed) clusters.push({ anchorOccurredAt: r.occurredAt, items: [r] });
        }
        for (const cl of clusters) {
          if (cl.items.length < 2) continue;
          const ingestItems = cl.items.filter(r => !isSha256Hex(r.eventId));
          const pool = ingestItems.length > 0 ? ingestItems : cl.items;
          const kept = [...pool].sort((a, b) =>
            (a.permissionVersion - b.permissionVersion) ||
            (a.version - b.version) ||
            (a._rowid - b._rowid)
          )[0];
          for (const item of cl.items) {
            if (item.eventId === kept.eventId) continue;
            removedSet.add(item.eventId);
            remap.set(item.eventId, kept.eventId);
            clusterReasons.set(item.eventId, 'cross_pv_replay');
            if (kept.source === 'message.received' && effSpeaker(kept) === '来信人') {
              const sp = effSpeaker(item);
              if (sp && sp !== '来信人') speakerRepairs.set(kept.eventId, sp);
            }
          }
        }
      }

      // Step 2.3: same-scope same-second identical perception.local
      const percBuckets = new Map();
      for (const r of rows) {
        if (removedSet.has(r.eventId) || r.source !== 'perception.local') continue;
        const bk = `${r.permissionVersion}\0${r.session}\0${r.occurredAt}\0${r.projection}`;
        if (!percBuckets.has(bk)) percBuckets.set(bk, []);
        percBuckets.get(bk).push(r);
      }
      for (const pRows of percBuckets.values()) {
        if (pRows.length < 2) continue;
        const sorted = [...pRows].sort((a, b) => (a.version - b.version) || (a._rowid - b._rowid));
        const kept = sorted[0];
        for (const rem of sorted.slice(1)) {
          removedSet.add(rem.eventId);
          remap.set(rem.eventId, kept.eventId);
          clusterReasons.set(rem.eventId, 'duplicate_perception_local');
        }
      }

      const finalTarget = eid => {
        let cur = eid;
        const seen = new Set();
        while (remap.has(cur) && !seen.has(cur)) {
          seen.add(cur);
          cur = remap.get(cur);
        }
        return cur;
      };

      const rowByEventId = new Map(rows.map(r => [r.eventId, r]));
      const groupsByKept = new Map();
      for (const remId of removedSet) {
        const keptId = finalTarget(remId);
        if (!groupsByKept.has(keptId)) groupsByKept.set(keptId, []);
        groupsByKept.get(keptId).push(remId);
      }

      for (const [keptId, remIds] of groupsByKept.entries()) {
        const reasons = [...new Set(remIds.map(id => clusterReasons.get(id)).filter(Boolean))];
        histClusters.push({
          personaId: pid,
          keptEventId: keptId,
          removedEventIds: remIds,
          reasons,
          ...(speakerRepairs.has(keptId) && !removedSet.has(keptId) ? { updatedSpeaker: speakerRepairs.get(keptId) } : {}),
        });
        histRemovedCount += remIds.length;
      }

      const personaSpeakerRepairs = [];
      for (const [keptId, newSpeaker] of speakerRepairs.entries()) {
        if (removedSet.has(keptId)) continue;
        const row = rowByEventId.get(keptId);
        if (!row || !row._proj?.description) continue;
        const nextProj = {
          ...row._proj,
          description: { ...row._proj.description, speaker: newSpeaker },
        };
        const nextProjJson = JSON.stringify(nextProj);
        const nextFp = digest([worldInstanceId, pid, row.permissionVersion, row.session, row.eventId, row.commitRef, row.source, row.occurredAt, nextProj.description]);
        personaSpeakerRepairs.push({
          personaId: pid,
          permissionVersion: row.permissionVersion,
          session: row.session,
          eventId: keptId,
          category: nextProj.category ?? 'reported',
          projection: nextProj,
          projectionJson: nextProjJson,
          fingerprint: nextFp,
          newSpeaker,
        });
        speakerUpdates.push({ personaId: pid, eventId: keptId, speaker: newSpeaker });
      }

      // Plan summary remaps
      const pidSumRemaps = [];
      if (hasSummaries && removedSet.size > 0) {
        const sumRows = db.prepare("SELECT summaryId, sourceEventIds FROM cognition_summaries WHERE worldInstanceId=? AND personaId=?")
          .all(worldInstanceId, pid);
        for (const sr of sumRows) {
          let arr;
          try { arr = JSON.parse(sr.sourceEventIds); } catch { continue; }
          if (!Array.isArray(arr)) continue;
          let changed = false;
          const remaps = [];
          const mapped = [];
          const seenIds = new Set();
          for (const eid of arr) {
            const target = finalTarget(eid);
            if (target !== eid) {
              changed = true;
              remaps.push({ from: eid, to: target });
            }
            if (!seenIds.has(target)) {
              seenIds.add(target);
              mapped.push(target);
            } else if (target !== eid) {
              changed = true;
            }
          }
          if (changed) {
            const entry = {
              summaryId: sr.summaryId,
              personaId: pid,
              replacedCount: remaps.length,
              beforeCount: arr.length,
              afterCount: mapped.length,
              remaps,
              nextSourceEventIdsJson: JSON.stringify(mapped),
            };
            pidSumRemaps.push(entry);
            summaryRemaps.push({
              summaryId: entry.summaryId,
              personaId: entry.personaId,
              replacedCount: entry.replacedCount,
              beforeCount: entry.beforeCount,
              afterCount: entry.afterCount,
              remaps: entry.remaps,
            });
          }
        }
      }

      // Plan association remaps
      const pidAssocOps = [];
      if (hasAssoc && removedSet.size > 0) {
        const assocRows = db.prepare("SELECT fromEventId, toEventId, relation, weight FROM memory_associations WHERE worldInstanceId=? AND personaId=?")
          .all(worldInstanceId, pid);
        for (const edge of assocRows) {
          if (!removedSet.has(edge.fromEventId) && !removedSet.has(edge.toEventId)) continue;
          assocSummary.scanned++;
          const newFrom = finalTarget(edge.fromEventId);
          const newTo = finalTarget(edge.toEventId);
          const selfLoop = newFrom === newTo;
          if (selfLoop) assocSummary.deletedSelfLoops++;
          else {
            assocSummary.remapped++;
            assocSummary.insertedEdges++;
          }
          assocSummary.deletedOldEdges++;
          pidAssocOps.push({ oldFrom: edge.fromEventId, oldTo: edge.toEventId, relation: edge.relation, weight: edge.weight, newFrom, newTo, selfLoop });
        }
      }

      if (removedSet.size > 0 || personaSpeakerRepairs.length > 0) {
        histPlanByPersona.set(pid, {
          groupsByKept,
          removedIds: [...removedSet],
          personaSpeakerRepairs,
          pidSumRemaps,
          pidAssocOps,
        });
      }
    }
  }

  const totalChanges = cogSupersededCount + histRemovedCount + summaryRemaps.length + assocSummary.deletedOldEdges + speakerUpdates.length;

  if (apply === true && totalChanges > 0) {
    const execApply = () => {
      // Apply Phase 1: persona_cognitions
      if (cogClusters.length > 0 && hasTbl('persona_cognitions')) {
        const pcCols = new Set(db.prepare("PRAGMA table_info('persona_cognitions')").all().map(r => r.name));
        const hasExtendedPc = pcCols.has('salience') && pcCols.has('evidenceCount') && pcCols.has('lastReinforcedAt') && pcCols.has('supersedesId');
        const updLoser = db.prepare("UPDATE persona_cognitions SET status='superseded', updatedAt=? WHERE cognitionId=? AND status='active'");
        const updWinnerExt = hasExtendedPc
          ? db.prepare("UPDATE persona_cognitions SET evidenceCount=?, salience=?, lastReinforcedAt=?, supersedesId=? WHERE cognitionId=? AND status='active'")
          : null;
        for (const cl of cogClusters) {
          for (const lid of cl.supersededIds) updLoser.run(at, lid);
          if (updWinnerExt) {
            updWinnerExt.run(cl.evidenceCount, cl.salience, cl.lastReinforcedAt, cl.supersedesId, cl.winnerId);
          }
        }
      }

      // Apply Phase 2: cognition_history, meta, summaries, associations, fts
      let ftsTouched = false;
      const hasBionicMeta = hasMeta && (() => {
        const cols = new Set(db.prepare("PRAGMA table_info('cognition_memory_meta')").all().map(r => r.name));
        return cols.has('stabilityDays') && cols.has('lastRecalledWorldAt');
      })();

      for (const [pid, plan] of histPlanByPersona.entries()) {
        // 2a. Merge cognition_memory_meta
        if (hasMeta) {
          const selMeta = db.prepare("SELECT * FROM cognition_memory_meta WHERE worldInstanceId=? AND personaId=? AND eventId=?");
          const delMeta = db.prepare("DELETE FROM cognition_memory_meta WHERE worldInstanceId=? AND personaId=? AND eventId=?");
          const upsertMeta = hasBionicMeta
            ? db.prepare(`INSERT INTO cognition_memory_meta(
                worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt
              ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
              ON CONFLICT(worldInstanceId, personaId, eventId) DO UPDATE SET
                importance=excluded.importance,
                recallCount=excluded.recallCount,
                lastRecalledAt=excluded.lastRecalledAt,
                reachability=excluded.reachability,
                consolidatedAt=excluded.consolidatedAt,
                stabilityDays=excluded.stabilityDays,
                lastRecalledWorldAt=excluded.lastRecalledWorldAt`)
            : db.prepare(`INSERT INTO cognition_memory_meta(
                worldInstanceId, personaId, eventId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed
              ) VALUES(?,?,?,?,?,?,?,?,?)
              ON CONFLICT(worldInstanceId, personaId, eventId) DO UPDATE SET
                importance=excluded.importance,
                recallCount=excluded.recallCount,
                lastRecalledAt=excluded.lastRecalledAt,
                reachability=excluded.reachability,
                consolidatedAt=excluded.consolidatedAt`);

          for (const [keptId, remIds] of plan.groupsByKept.entries()) {
            const metas = [keptId, ...remIds]
              .map(eid => selMeta.get(worldInstanceId, pid, eid))
              .filter(Boolean);
            if (metas.length > 0) {
              const keptMeta = metas.find(m => m.eventId === keptId);
              const importance = Math.max(...metas.map(m => m.importance ?? 0.5));
              const recallCount = metas.reduce((s, m) => s + (m.recallCount ?? 0), 0);
              const reachability = metas.reduce((best, m) =>
                rankReach(m.reachability ?? 'vivid') < rankReach(best) ? (m.reachability ?? 'vivid') : best,
                metas[0].reachability ?? 'vivid',
              );
              const consVals = metas.map(m => m.consolidatedAt).filter(v => v != null);
              const consolidatedAt = consVals.length ? Math.min(...consVals) : null;
              const recVals = metas.map(m => m.lastRecalledAt).filter(v => v != null);
              const lastRecalledAt = recVals.length ? Math.max(...recVals) : null;
              const ftsIndexed = keptMeta?.ftsIndexed ?? (hasFts ? 1 : 0);
              if (hasBionicMeta) {
                const stabilityDays = Math.max(...metas.map(m => m.stabilityDays ?? 7.0));
                const worldRecVals = metas.map(m => m.lastRecalledWorldAt).filter(v => v != null);
                const lastRecalledWorldAt = worldRecVals.length ? Math.max(...worldRecVals) : null;
                upsertMeta.run(worldInstanceId, pid, keptId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed, stabilityDays, lastRecalledWorldAt);
              } else {
                upsertMeta.run(worldInstanceId, pid, keptId, importance, recallCount, lastRecalledAt, reachability, consolidatedAt, ftsIndexed);
              }
            }
            for (const rid of remIds) delMeta.run(worldInstanceId, pid, rid);
          }
        }

        // 2b. Remap cognition_summaries.sourceEventIds
        if (hasSummaries && plan.pidSumRemaps.length > 0) {
          const updSum = db.prepare("UPDATE cognition_summaries SET sourceEventIds=? WHERE summaryId=?");
          for (const sr of plan.pidSumRemaps) updSum.run(sr.nextSourceEventIdsJson, sr.summaryId);
        }

        // 2c. Remap memory_associations
        if (hasAssoc && plan.pidAssocOps.length > 0) {
          const delEdge = db.prepare("DELETE FROM memory_associations WHERE worldInstanceId=? AND personaId=? AND fromEventId=? AND toEventId=? AND relation=?");
          const insEdge = db.prepare("INSERT OR IGNORE INTO memory_associations(worldInstanceId, personaId, fromEventId, toEventId, relation, weight) VALUES(?,?,?,?,?,?)");
          for (const op of plan.pidAssocOps) {
            delEdge.run(worldInstanceId, pid, op.oldFrom, op.oldTo, op.relation);
            if (!op.selfLoop) {
              insEdge.run(worldInstanceId, pid, op.newFrom, op.newTo, op.relation, op.weight);
            }
          }
        }

        // 2d. Speaker repairs on kept rows + FTS update
        if (plan.personaSpeakerRepairs.length > 0) {
          const updHist = db.prepare("UPDATE cognition_history SET projection=?, fingerprint=? WHERE worldInstanceId=? AND personaId=? AND eventId=?");
          const delFts = hasFts ? db.prepare("DELETE FROM cognition_fts WHERE worldInstanceId=? AND personaId=? AND eventId=?") : null;
          const insFts = hasFts ? db.prepare("INSERT INTO cognition_fts(tokens, worldInstanceId, personaId, permissionVersion, session, eventId, category) VALUES(?,?,?,?,?,?,?)") : null;
          for (const rep of plan.personaSpeakerRepairs) {
            updHist.run(rep.projectionJson, rep.fingerprint, worldInstanceId, pid, rep.eventId);
            if (hasFts) {
              delFts.run(worldInstanceId, pid, rep.eventId);
              const tokens = ftsTokenizeText(descriptionHaystack(rep.projection.description));
              if (tokens) insFts.run(tokens, worldInstanceId, pid, rep.permissionVersion, rep.session, rep.eventId, rep.category);
              ftsTouched = true;
            }
          }
        }

        // 2e. Delete removed rows from FTS and cognition_history
        if (plan.removedIds.length > 0) {
          const delFts = hasFts ? db.prepare("DELETE FROM cognition_fts WHERE worldInstanceId=? AND personaId=? AND eventId=?") : null;
          const delHist = db.prepare("DELETE FROM cognition_history WHERE worldInstanceId=? AND personaId=? AND eventId=?");
          for (const rid of plan.removedIds) {
            if (delFts) {
              delFts.run(worldInstanceId, pid, rid);
              ftsTouched = true;
            }
            delHist.run(worldInstanceId, pid, rid);
          }
        }
      }

      if (ftsTouched && hasFts) {
        db.exec("INSERT INTO cognition_fts(cognition_fts) VALUES('flush')");
      }
    };

    if (db.isTransaction) {
      db.exec("SAVEPOINT remediate_memory_dedupe");
      try {
        execApply();
        db.exec("RELEASE remediate_memory_dedupe");
      } catch (err) {
        db.exec("ROLLBACK TO remediate_memory_dedupe; RELEASE remediate_memory_dedupe");
        throw err;
      }
    } else {
      db.exec("BEGIN IMMEDIATE");
      try {
        execApply();
        db.exec("COMMIT");
      } catch (err) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw err;
      }
    }
  }

  return {
    apply: Boolean(apply),
    worldInstanceId,
    personaCognitions: {
      clusterCount: cogClusters.length,
      supersededCount: cogSupersededCount,
      clusters: cogClusters,
    },
    cognitionHistory: {
      clusterCount: histClusters.length,
      removedCount: histRemovedCount,
      speakerUpdatedCount: speakerUpdates.length,
      clusters: histClusters,
      speakerUpdates,
    },
    summaryRemaps,
    associationRemaps: assocSummary,
    totalChanges,
  };
}
