import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { agentLimit, checkAgentDocs } from "./agent-docs.mjs";

const root = process.cwd();
const failures = [];
const allowedRootMarkdown = new Set([
  "AGENTS.md",
  "README.md",
]);
const registryPath = "docs/stages/document-registry.json";
const principles = "docs/design/设计哲学与架构原则.md";
const suiteGuide = "docs/design/文档体系的成套性原则.md";
const suiteRoot = "docs/design";
const suiteSections = ["architecture", "contracts", "verification"];
const requiredPaths = [
  "docs/README.md",
  "docs/engineering",
  suiteGuide,
  ...suiteSections.map((name) => `${suiteRoot}/${name}`),
  principles,
  "docs/design/README.md",
  "docs/stages/STATUS.md",
  "docs/stages/GOVERNANCE.md",
  registryPath,
  "docs/stages/coordination/EMA_CODEX_TEAM.md",
  "docs/stages/rebuild/开发计划.md",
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

let registry;
try {
  registry = JSON.parse(await readFile(abs(registryPath), "utf8"));
} catch (error) {
  fail(`cannot parse ${registryPath}: ${error.message}`);
  registry = { entries: [] };
}

let agentLength;
const seen = new Set();
let canonicalCount = 0;
for (const entry of registry.entries) {
  const file = entry.path;
  if (!file || seen.has(file) || path.isAbsolute(file) || path.normalize(file) !== file || file.startsWith("../")) {
    fail(`invalid or duplicate registry path: ${file}`);
    continue;
  }
  seen.add(file);
  if (!["canonical", "active", "reference"].includes(entry.status)) fail(`invalid status: ${file}`);
  if (entry.status === "canonical") {
    canonicalCount++;
    if (file !== principles) fail(`unexpected canonical document: ${file}`);
  }
  if (!(await exists(file)) || !(await lstat(abs(file))).isFile()) {
    fail(`missing document: ${file}`);
    continue;
  }
  const text = await readFile(abs(file), "utf8");
  if (file === "AGENTS.md") agentLength = checkAgentDocs(text, registry.entries, fail);
  if (file.startsWith("docs/engineering/") && file.endsWith(".md")) {
    if (!text.replaceAll("\r\n", "\n").startsWith(`# ${path.basename(file, ".md")}\n`) || !text.includes("](../../AGENTS.md)")) {
      fail(`missing engineering title or return link: ${file}`);
    }
  }
  for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^(?:[a-z]+:|#)/i.test(link)) continue;
    const target = path.posix.join(path.posix.dirname(file), link.split("#")[0]);
    if (target.startsWith("../") || !(await exists(target))) fail(`broken link in ${file}: ${link}`);
  }
}
if (canonicalCount !== 1 || registry.canonicalPlan !== principles) fail("expected one canonical L0");
for (const file of [...allowedRootMarkdown, ...await walk("docs")]) {
  if (file.endsWith(".md") && !seen.has(file)) fail(`missing registration: ${file}`);
}

// The author-maintained set specification lists the filenames in their directory
// tree and the module headings in a numbered table. Check against that source
// even when a missing file was also accidentally dropped from the registry.
if (await exists(suiteGuide) && await exists("docs/design/README.md")) {
  const guide = await readFile(abs(suiteGuide), "utf8");
  const nav = await readFile(abs("docs/design/README.md"), "utf8");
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
    if (!nav.includes(`](${path.posix.relative("docs/design", file)})`)) fail(`missing design link: ${file}`);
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

// Keep the design authority accessible from every entry point.
for (const file of [
  "AGENTS.md", "README.md", "docs/README.md", "docs/design/README.md",
  "docs/stages/STATUS.md", "docs/stages/GOVERNANCE.md",
]) {
  if (!(await exists(file))) continue;
  const link = path.relative(path.dirname(file), principles).split(path.sep).join("/");
  const text = await readFile(abs(file), "utf8");
  if (!text.includes(`](${link})`)) fail(`missing principles link: ${file}`);
}
if (failures.length) {
  console.error("Document governance check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`Document governance check passed (${seen.size} registered documents, AGENTS.md ${agentLength}/${agentLimit} characters).`);
