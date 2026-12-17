import { isDeepStrictEqual } from "node:util";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readPersonaAssets } from "../packages/ema/dist/training/persona-assets.js";

const project = resolve(import.meta.dirname, "..");
const cards = [
  ["ema-beta", "atori"],
  ["ema", "sakana-kawaii"],
];
const defaultRoot = join(
  homedir(),
  ".penguin/data/projects/default_project/agents/system_agent/app/data",
);
const privateRoot = resolve(project, "../.ema_dev/m0-personas");

function requireRealDir(path) {
  if (realpathSync(path) !== path || !lstatSync(path).isDirectory())
    throw new Error("Unsafe directory");
}

export function inspectCards(root = privateRoot) {
  return cards.map(([app, id]) => {
    const dir = join(root, app, "personas", id);
    return { app, dir, ...readPersonaAssets(dir, id) };
  });
}

function manifest(assets) {
  return assets.map(({ app, id, digests }) => ({ app, id, digests }));
}

export function verify(root = privateRoot) {
  const assets = inspectCards(root);
  const index = join(root, "manifest.json");
  if (
    realpathSync(index) !== index ||
    !lstatSync(index).isFile() ||
    !isDeepStrictEqual(JSON.parse(readFileSync(index, "utf8")), manifest(assets))
  ) {
    throw new Error("Persona snapshot integrity check failed");
  }
  return assets;
}

// Only a new, private destination can be published. No mutation of existing records.
export function stage(source = defaultRoot, destination = privateRoot, apply = false) {
  const assets = inspectCards(source);
  const expected = manifest(assets);
  if (lstatSync(destination, { throwIfNoEntry: false })) {
    if (!isDeepStrictEqual(expected, manifest(verify(destination)))) {
      throw new Error("Different snapshot exists. Retaining both sources unchanged.");
    }
    return "unchanged";
  }
  if (!apply) return "dry-run";
  const parent = dirname(destination);
  requireRealDir(parent);
  const temp = mkdtempSync(join(parent, ".m0-cards-"));
  try {
    for (const { app, id, files } of assets) {
      const dir = join(temp, app, "personas", id);
      mkdirSync(join(dir, "script"), { recursive: true, mode: 0o700 });
      for (const [name, data] of files) {
        writeFileSync(join(dir, name), data, { flag: "wx", mode: 0o600 });
      }
    }
    writeFileSync(join(temp, "manifest.json"), JSON.stringify(expected), {
      flag: "wx",
      mode: 0o600,
    });
    if (!isDeepStrictEqual(manifest(verify(temp)), manifest(inspectCards(source)))) {
      throw new Error("Source changed while copying");
    }
    renameSync(temp, destination);
    return "staged";
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] ?? "--dry-run";
  if (process.argv.length > 3 || !["--dry-run", "--apply", "--verify"].includes(mode))
    throw new Error("Invalid arguments");
  if (mode === "--verify") {
    for (const { app, id, files } of verify()) console.log(app, id, files.size, "verified");
  } else console.log(stage(defaultRoot, privateRoot, mode === "--apply"));
}
