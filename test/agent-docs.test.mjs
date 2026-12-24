import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {agentLimit, checkAgentDocs} from '../scripts/agent-docs.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const root = read('AGENTS.md').replaceAll('\r\n', '\n');
const manuals = JSON.parse(read('docs/stages/document-registry.json')).entries
  .filter(entry => entry.path.startsWith('docs/engineering/'));
function check(text, entries = manuals) {
  const errors = [];
  const length = checkAgentDocs(text, entries, message => errors.push(message));
  return {errors, length};
}
function rejected(text, pattern, entries) {
  assert.match(check(text, entries).errors.join('\n'), pattern);
}

test('agent docs: the working entry fits the code point budget with either line ending', () => {
  const actual = check(root);
  assert.deepEqual(actual.errors, []);
  assert.deepEqual(check(root.replaceAll('\n', '\r\n')), actual);
  const full = root + '🌊'.repeat(agentLimit - actual.length);
  assert.deepEqual(check(full), {length:agentLimit, errors:[]});
  rejected(full + '字', /exceeds/);
});

test('agent docs: missing, inactive and newly registered manuals require matching routes', () => {
  const [first, ...rest] = manuals;
  rejected(root, /missing engineering manual/, rest);
  rejected(root, /inactive engineering manual/, [{...first,status:'reference'},...rest]);
  rejected(root, /missing AGENTS.md task route/, [...manuals,{path:'docs/engineering/新手册.md',status:'active'}]);
});

test('agent docs: hot updates require all three routes and a correctly named destination', () => {
  for (const title of ['开发与验收规范', '实库安全与数据保护', '受管发布与热更新']) {
    const line = root.split('\n').find(row => row.includes(`[${title}]`));
    rejected(root.replace(line, line.replace('热更新', '操作')), /missing task trigger/);
    rejected(root.replace(line, ''), /missing AGENTS.md task route/);
    rejected(root.replace(line, `${line}\n${line}`), /duplicate AGENTS.md route/);
    rejected(root.replace(`[${title}]`, '[错误入口]'), /invalid AGENTS.md route/);
  }
});

test('agent docs: a link alone cannot replace an always-visible safeguard', () => {
  for (const phrase of ['范围变化时重新匹配', '绕锁直写或启动第二写者', '必须经过 `src/gate.mjs`', '加密备份复验']) {
    rejected(root.replace(phrase, ''), /missing AGENTS.md safeguard/);
  }
});
