import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "smol-toml";

const required = [
  "package.json",
  "persona.toml",
  "trained-checkpoint.json",
  "script/index.toml",
  "script/chapters.toml",
  "avatar.png",
] as const;

// Read only the card itself, never its model config, agent workspace or chat store.
export function readPersonaAssets(directory: string, id: string) {
  const root = resolve(directory);
  const files = new Map<string, Buffer>();
  const digests: Record<string, string> = {};
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || realpathSync(root) !== root) {
    throw new Error("Invalid persona path or ID");
  }
  for (const name of [...required, "script/autonomy.toml"]) {
    const path = join(root, name);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info && name === "script/autonomy.toml") continue;
    if (!info?.isFile() || realpathSync(path) !== path) {
      throw new Error(`Missing or unsafe persona asset: ${name}`);
    }
    const bytes = readFileSync(path);
    if (!bytes.length) throw new Error(`Empty persona asset: ${name}`);
    files.set(name, bytes);
    digests[name] = createHash("sha256").update(bytes).digest("hex");
  }
  const text = (key: string) => files.get(key)!.toString("utf8");
  try {
    const pkg = JSON.parse(text("package.json"));
    const meta = parse(text("persona.toml")).persona as {
      id?: string;
      name?: string;
      display_name?: string;
      short_name?: string;
    };
    const checkpoint = JSON.parse(text("trained-checkpoint.json"));
    const personality = checkpoint.personality ?? checkpoint.trainedPersonality;
    if (
      meta?.id !== id ||
      pkg.name !== id ||
      !meta.name ||
      (checkpoint.personaId !== undefined && checkpoint.personaId !== id) ||
      (personality?.name &&
        ![id, meta.name, meta.display_name, meta.short_name].includes(personality.name)) ||
      !personality ||
      typeof personality !== "object" ||
      Array.isArray(personality) ||
      !Object.keys(personality).length
    )
      throw new Error();
    for (const name of files.keys()) {
      if (name.startsWith("script/")) parse(text(name));
    }
    const identityEvidence = checkpoint.personaId
      ? "id"
      : personality.name
        ? "name"
        : "source-only";
    return { id, name: meta.name, identityEvidence, personality, checkpoint, files, digests };
  } catch {
    // Do not log the parser's input excerpts from private cards.
    throw new Error(`Invalid persona or conflicting identity: ${id}`);
  }
}
