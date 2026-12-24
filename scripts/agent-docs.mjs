// The short entry is the routing table. Keep trigger checks here, not a
// second set of instructions for agents to load on every conversation.
export const agentLimit = 1600;
const topics = new Map([
  ['开发与验收规范', ['开发', '验收', '热更新']],
  ['多智能体协作规范', ['委派', '独立 QA']],
  ['实库安全与数据保护', ['数据库', '实库', '热更新', '数据修复']],
  ['受管发布与热更新', ['发布', '热更新', '恢复']],
  ['事故防复发规范', ['模型调用', 'Embedding', '活动提交', '存储适配器', '调度', '数据修复']],
]);
const safeguards = [
  '改变原则须先获产品负责人批准', '跨领域合并执行', '范围变化时重新匹配',
  '未经明确请求不得提交', '不得泄露凭据', '真实回执', '模拟与真实证据',
  '必须经过 `src/gate.mjs`', '独立临时 `HOME`', '禁止删库、重建、覆盖、绕锁直写或启动第二写者',
  '数据异常立即停止后续写入', '禁止杀停非本次启动的进程', '加密备份复验',
  'pnpm friends:install -- --hot', 'pnpm docs:governance',
];

export function checkAgentDocs(text, entries, fail) {
  const length = [...text.replaceAll('\r\n', '\n')].length;
  if (length > agentLimit) fail(`AGENTS.md exceeds ${agentLimit} characters (${length})`);
  for (const phrase of safeguards) {
    if (!text.includes(phrase)) fail(`missing AGENTS.md safeguard: ${phrase}`);
  }

  const manuals = new Map(entries.filter(e => typeof e.path === 'string' && e.path.startsWith('docs/engineering/') && e.path.endsWith('.md'))
    .map(e => [e.path, e.status]));
  for (const name of topics.keys()) {
    const file = `docs/engineering/${name}.md`;
    if (!manuals.has(file)) fail(`missing engineering manual: ${file}`);
  }
  const routes = new Map();
  for (const line of text.split(/\r?\n/)) {
    const row = line.match(/^\|\s*([^|]+?)\s*\|\s*\[([^\]]+)\]\((docs\/engineering\/[^)]+\.md)\)\s*\|$/);
    if (!row) continue;
    const [, trigger, name, file] = row;
    if (file !== `docs/engineering/${name}.md` || !manuals.has(file)) fail(`invalid AGENTS.md route: ${file}`);
    if (routes.has(file)) fail(`duplicate AGENTS.md route: ${file}`);
    routes.set(file, trigger.trim());
    for (const term of topics.get(name) ?? []) {
      if (!trigger.includes(term)) fail(`missing task trigger for ${name}: ${term}`);
    }
  }
  for (const [file, status] of manuals) {
    if (status !== 'active') fail(`inactive engineering manual: ${file}`);
    if (!routes.get(file)) fail(`missing AGENTS.md task route: ${file}`);
  }
  return length;
}
