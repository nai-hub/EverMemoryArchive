import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const failures = [];
const allowedRootMarkdown = new Set([
  "AGENTS.md",
  "README.md",
  "CHANGELOG.md",
]);
const registryPath = "docs/project/document-registry.json";
const principles = "EMA正式版/设计哲学与架构原则.md";
const suiteGuide = "EMA正式版/文档体系的成套性原则.md";
const suiteRoot = "EMA正式版/docs";
const suiteSections = ["architecture", "contracts", "verification"];
const requiredPaths = [
  suiteGuide,
  ...suiteSections.map((name) => `${suiteRoot}/${name}`),
  principles,
  "EMA正式版/README.md",
  "docs/index.md",
  "docs/project/STATUS.md",
  "docs/project/INDEX.md",
  "docs/project/GOVERNANCE.md",
  registryPath,
  "docs/archive/completed",
  "docs/archive/superseded",
  "docs/operations",
  "docs/contracts",
];

const abs = (value) => path.join(root, value);
const fail = (message) => failures.push(message);

async function exists(value) {
  try {
    await lstat(abs(value));
    return true;
  } catch {
    return false;
  }
}

async function walk(dir) {
  const result = [];
  for (const item of await readdir(abs(dir), { withFileTypes: true })) {
    const relative = path.posix.join(dir, item.name);
    if (item.isDirectory()) result.push(...(await walk(relative)));
    else result.push(relative);
  }
  return result;
}

for (const required of requiredPaths) {
  if (!(await exists(required))) fail(`missing required path: ${required}`);
}

for (const item of await readdir(root, { withFileTypes: true })) {
  if (!item.isFile() || !/\.mdx?$/i.test(item.name)) continue;
  if (!allowedRootMarkdown.has(item.name)) {
    fail(`unexpected root Markdown document: ${item.name}`);
  }
  const stat = await lstat(abs(item.name));
  if (stat.isSymbolicLink()) fail(`root document must not be a symlink: ${item.name}`);
}
for (const expected of allowedRootMarkdown) {
  if (!(await exists(expected))) fail(`missing allowed root document: ${expected}`);
}

if (await exists("docs/archive/superseded-development-plans")) {
  fail("obsolete archive directory still exists: docs/archive/superseded-development-plans");
}

let registry;
try {
  registry = JSON.parse(await readFile(abs(registryPath), "utf8"));
} catch (error) {
  fail(`cannot parse ${registryPath}: ${error.message}`);
  registry = { entries: [] };
}

const validStatuses = new Set([
  "canonical",
  "active",
  "living",
  "reference",
  "completed",
  "superseded",
]);
const seen = new Set();
let canonicalCount = 0;
for (const entry of registry.entries ?? []) {
  if (!entry.path || seen.has(entry.path)) {
    fail(`missing or duplicate registry path: ${entry.path ?? "<empty>"}`);
    continue;
  }
  seen.add(entry.path);
  if (!validStatuses.has(entry.status)) fail(`invalid status for ${entry.path}: ${entry.status}`);
  if (!(await exists(entry.path))) fail(`registry path does not exist: ${entry.path}`);
  if (entry.status === "canonical") canonicalCount += 1;
  const expectedPrefix = {
    canonical: principles,
    completed: "docs/archive/completed/",
    superseded: "docs/archive/superseded/",
    living: "docs/operations/",
  }[entry.status];
  if (expectedPrefix) {
    const valid = entry.status === "canonical"
      ? entry.path === expectedPrefix
      : entry.path.startsWith(expectedPrefix);
    if (!valid) fail(`status/path mismatch for ${entry.path}: ${entry.status}`);
  }
  if (entry.status === "active") {
    const activeArchiveReadmes = new Set([
      "docs/archive/completed/README.md",
      "docs/archive/superseded/README.md",
    ]);
    const valid = entry.path.startsWith("docs/project/")
      || entry.path.startsWith("docs/contracts/")
      || suiteSections.some((name) => entry.path.startsWith(`${suiteRoot}/${name}/`))
      || activeArchiveReadmes.has(entry.path);
    if (!valid) fail(`status/path mismatch for ${entry.path}: active`);
  }
  if (entry.status === "superseded") {
    if (!entry.supersededBy || !(await exists(entry.supersededBy))) {
      fail(`superseded entry lacks a valid replacement: ${entry.path}`);
    }
  }
  if (["completed", "superseded"].includes(entry.status)) {
    if (!entry.sha256) {
      fail(`frozen archive entry lacks sha256: ${entry.path}`);
    } else if (await exists(entry.path)) {
      const digest = createHash("sha256")
        .update(await readFile(abs(entry.path)))
        .digest("hex");
      if (digest !== entry.sha256) fail(`archive hash mismatch: ${entry.path}`);
    }
  }
}
if (canonicalCount !== 1) fail(`expected exactly one canonical plan, found ${canonicalCount}`);
if (registry.canonicalPlan !== principles) {
  fail(`unexpected canonicalPlan: ${registry.canonicalPlan}`);
}

for (const dir of [
  suiteRoot,
  "docs/project",
  "docs/contracts",
  "docs/operations",
  "docs/archive/completed",
  "docs/archive/superseded",
]) {
  if (!(await exists(dir))) continue;
  for (const file of await walk(dir)) {
    if (!/\.md$/i.test(file)) continue;
    if (!seen.has(file)) fail(`governed Markdown missing from registry: ${file}`);
  }
}

// The author-maintained set specification lists the filenames in their directory
// tree and the module headings in a numbered table. Check against that source
// even when a missing file was also accidentally dropped from the registry.
if (await exists(suiteGuide) && await exists("EMA正式版/README.md")) {
  const guide = await readFile(abs(suiteGuide), "utf8");
  const nav = await readFile(abs("EMA正式版/README.md"), "utf8");
  const statuses = new Map(registry.entries.map(({ path, status }) => [path, status]));
  if (statuses.get(suiteGuide) !== "reference") fail(`expected reference: ${suiteGuide}`);
  const template = Array.from(guide.matchAll(/^\| (\d+\. [^|]+?) *\|/gm), (m) => m[1]);
  const tree = guide.match(/```text\s*([\s\S]*?)```/)?.[1] ?? "";
  const expected = new Set();
  let section;
  for (const line of tree.split(/\r?\n/)) {
    const item = line.replace(/^[\s│├└─]+/u, "").trim();
    if (item.endsWith("/")) section = item.slice(0, -1);
    if (suiteSections.includes(section) && item.endsWith(".md")) {
      expected.add(`${suiteRoot}/${section}/${item}`);
    }
  }
  if (template.length !== 15 || suiteSections.some((name) =>
    ![...expected].some((file) => file.startsWith(`${suiteRoot}/${name}/`)))) {
    fail(`cannot identify the module template or directory tree in ${suiteGuide}`);
  }
  for (const file of expected) {
    if (statuses.get(file) !== "active") fail(`missing active design registration: ${file}`);
    if (!nav.includes(`](${path.posix.relative("EMA正式版", file)})`)) fail(`missing design link: ${file}`);
    if (!(await exists(file))) continue; // Missing registered files already fail above.
    const text = (await readFile(abs(file), "utf8")).replaceAll("\r\n", "\n");
    if (file.startsWith(`${suiteRoot}/architecture/`)) {
      const headings = Array.from(text.matchAll(/^## (.+)$/gm), (m) => m[1].trim());
      if (headings.join("\n") !== template.join("\n")) fail(`module template mismatch: ${file}`);
    }
    const targets = new Set();
    for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(?:[a-z]+:|#)/i.test(link)) continue;
      const target = path.posix.join(path.posix.dirname(file), link.split("#")[0]);
      if (target.startsWith("../") || !(await exists(target))) fail(`broken link in ${file}: ${link}`);
      targets.add(target);
    }
    if (!targets.has(principles)) fail(`missing L0 reference: ${file}`);
  }
}

// Historical paths may remain as redirects, never as competing instructions.
for (const file of [
  "AGENTS.md", "README.md", "EMA正式版/README.md", "docs/index.md",
  "docs/project/INDEX.md",
  "docs/project/STATUS.md", "docs/project/GOVERNANCE.md",
]) {
  if (!(await exists(file))) continue;
  const link = path.relative(path.dirname(file), principles).split(path.sep).join("/");
  const text = await readFile(abs(file), "utf8");
  if (!text.includes(`](${link})`)) fail(`missing principles link: ${file}`);
}
const archive = "docs/archive/superseded/ema-principles-20261218.zip";
const backup = registry.entries.find((entry) => entry.path === archive);
if (backup?.status !== "superseded" || backup.supersededBy !== principles) {
  fail(`missing or invalid principles archive registration: ${archive}`);
}
const retiredPages = [
  "docs/project/EXPERIENCE_OBSERVATION_POLICY.md",
  "docs/project/RB2_EXECUTION_PLAN.md",
  "docs/project/S0_EXECUTION_PLAN.md",
  "docs/project/S1_EXECUTION_PLAN.md",
  "docs/project/S2_EXECUTION_PLAN.md",
  "docs/project/S3_EXECUTION_PLAN.md",
  "docs/project/S3_PK_EXECUTION_PLAN.md",
  "docs/project/S4_EXECUTION_PLAN.md",
  "docs/project/S5_5_EXECUTION_PLAN.md",
  "docs/project/S5_EXECUTION_PLAN.md",
  "docs/project/SINGLE_MIND_EXECUTION_PLAN.md"
];
for (const file of retiredPages) {
  if (registry.entries.find((entry) => entry.path === file)?.status !== "reference") {
    fail(`retired page must remain reference-only: ${file}`);
  }
  if (!(await exists(file))) continue; // Missing pages already fail registry validation.
  const link = path.relative(path.dirname(file), principles).split(path.sep).join("/");
  const expected = `# 已停用 · 测试版历史路径\n\n原件已封存。此页不含计划、接口或授权；后续工作只读[EMA 正式版设计哲学与架构原则](${link})。`;
  const actual = (await readFile(abs(file), "utf8")).replaceAll("\r\n", "\n").trim();
  if (actual !== expected) fail(`invalid retired redirect: ${file}`);
}
for (const retired of [
  "EMA_PRODUCT_DEVELOPMENT_PLAN.md",
  "EMA正式版/EMA正式版设计文档.md",
  "EMA正式版/docs/M0迁移与恢复.md",
  "EMA正式版/docs/M1书房验收.md",
  "EMA正式版/docs/M2时间与活动验收.md",
  "EMA正式版/docs/M3角色决策验收.md",
  "EMA正式版/docs/M4共同生活验收.md",
  "EMA正式版/docs/M5长期运行与工坊验收.md",
  "EMA正式版/docs/M6多角色工坊与本地推理.md",
  "EMA正式版/docs/M7角色人格记忆与设置验收.md",
  "EMA正式版/docs/M8手机界面.png",
  "EMA正式版/docs/M8朋友圈与多角色渠道验收.md",
  "EMA正式版/docs/世界验收场景.md",
  "EMA正式版/docs/内核契约与恢复.md",
  "EMA正式版/docs/开发路线.md",
  "产品核心设计思路.md"
]) {
  if (await exists(retired)) fail(`retired design restored: ${retired}`);
}

const stalePaths = [
  "docs/archive/superseded-development-plans/",
];
for (const file of [
  "docs/project/STATUS.md",
  "docs/project/INDEX.md",
  "docs/project/GOVERNANCE.md",
  "docs/index.md",
]) {
  if (!(await exists(file))) continue;
  const text = await readFile(abs(file), "utf8");
  for (const stale of stalePaths) {
    if (text.includes(stale)) fail(`stale path reference '${stale}' in ${file}`);
  }
}

if (failures.length) {
  console.error("Document governance check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`Document governance check passed (${seen.size} registered documents).`);
