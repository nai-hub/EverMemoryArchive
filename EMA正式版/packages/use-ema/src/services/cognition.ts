import fs from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";
import { selectRelevantMemories, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { SAFE_SEGMENT_RE, toAgentId } from "../shared.js";

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

function rows(value: unknown): Fields[] {
  return Array.isArray(value) ? value.slice(-2048).map(fields) : [];
}

function clean(value: unknown, limit = 512): string {
  return typeof value === "string"
    ? value
        .slice(0, limit)
        .replace(/[\uD800-\uDBFF]$/, "")
        .replace(/\s+/g, " ")
        .trim()
    : "";
}

function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value.slice(0, 16) : [value]).map((v) => clean(v)).filter(Boolean);
}

// Never initialize or repair files on a recall. A broken optional source only loses its own context.
function read(dir: string, file: string): Fields {
  try {
    const path = join(dir, file);
    const before = fs.lstatSync(path);
    if (!before.isFile() || before.nlink !== 1) return {};
    const fd = fs.openSync(
      path,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const stat = fs.fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.ino !== before.ino ||
        stat.dev !== before.dev ||
        stat.size > (file === "persona.toml" ? 128 * 1024 : 8 * 1024 * 1024)
      )
        return {};
      const data = Buffer.alloc(stat.size);
      if (fs.readSync(fd, data) !== data.length) return {};
      const raw = data.toString("utf8");
      return file === "training-sessions.json"
        ? { sessions: JSON.parse(raw) }
        : fields(file === "persona.toml" ? parse(raw) : JSON.parse(raw));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return {};
  }
}

function select(source: Fields, queryText: string, privateChat: boolean) {
  const scenes = [
    source.memoryIndex,
    source.retainedMemoryIndex,
    source.deployedPeerMemoryIndex,
    source.fullTrainedMemoryIndex,
    source.allSceneMemoryIndex,
  ].find((v) => Array.isArray(v) && v.length);
  const selected = selectRelevantMemories({
    queryText,
    memoryIndex: rows(scenes)
      .map((m, order) => ({
        order,
        sceneId: clean(m.sceneId ?? m.id) || String(order),
        title: clean(m.title ?? m.chapterTitle ?? m.scene),
        summary: clean(m.summary ?? m.content),
        keyFacts: strings(m.keyFacts),
        rolledUpIntoEpochId: clean(m.rolledUpIntoEpochId),
        innerOSArc: clean(m.innerOSArc),
        chapter: "",
        setting: "",
      }))
      .filter((m) => m.title || m.summary || m.keyFacts.length),
    l1MemoryIndex: rows(source.l1MemoryIndex).map((m, order) => ({
      order,
      epochId: clean(m.epochId ?? m.id) || String(order),
      title: clean(m.title),
      summary: clean(m.summary),
      emotionalEvolutionArc: clean(m.emotionalEvolutionArc),
      consolidatedKeyFacts: strings(m.consolidatedKeyFacts),
      timeSpan: "",
      sourceSceneIds: [],
    })),
    softThreads: privateChat
      ? rows(source.softThreads).map((t) => ({
          topic: clean(t.topic),
          context: clean(t.context),
        }))
      : [],
    commonGround: {
      explored: privateChat
        ? rows(fields(source.commonGround).explored).map((g) => ({
            dimension: clean(g.dimension),
            summary: clean(g.summary),
            updatedAt: "",
          }))
        : [],
      openDimensions: [],
    },
  });
  // Recent L0 anchors are returned oldest first. Favor the newest on ties and keep
  // a slot for an older query hit even when all three recent slots are occupied.
  const recent = selected.memories.filter((m) => m.level === "L0" && m.score > 0).slice(0, 3);
  const memories = [...recent.reverse(), ...selected.memories.filter((m) => !recent.includes(m))];
  memories.sort((a, b) => b.score - a.score);
  return { ...selected, memories };
}

/** Read-only, deterministic context. Life text is for internal preference scoring only. */
export function recallPersona(
  cfg: EmaGlobalConfig,
  id: string,
  query: string,
  scope: "private" | "group" | "life",
): string {
  if (
    typeof id !== "string" ||
    !SAFE_SEGMENT_RE.test(id) ||
    !["private", "group", "life"].includes(scope)
  )
    return "";
  const dir = join(cfg.personasDir, id);
  try {
    if (!fs.lstatSync(cfg.personasDir).isDirectory() || !fs.lstatSync(dir).isDirectory()) return "";
  } catch {
    return "";
  }
  const card = read(dir, "persona.toml");
  const persona = fields(card.persona);
  const checkpoint = read(dir, "trained-checkpoint.json");
  const trained = fields(checkpoint.personality ?? checkpoint.trainedPersonality);
  const lines: string[] = [];
  function add(label: string, limit: number, ...values: unknown[]) {
    const text = clean([...new Set(values.flatMap(strings))].join("；"), limit);
    if (text) lines.push("【" + label + "】" + text);
  }
  const traits = persona.traits ?? card.traits;
  add(
    "人设",
    scope === "group" ? 175 : 110,
    clean(persona.display_name ?? persona.name, 24),
    clean(persona.summary, 52),
    clean(fields(card.speech_style).tone, 24),
    traits,
    ...Object.values(fields(traits)).slice(0, 8),
  );
  if (scope === "group") {
    add("语气", 145, trained.speechStyleRules);
    return clean(lines.join(" "), 340);
  }

  const raw = read(dir, "cognitive-state.json");
  const state = !raw.agentId || raw.agentId === id || raw.agentId === toAgentId(id) ? raw : {};
  const current = fields(state.personality);
  for (const [label, p] of [
    ["当前人格", current],
    ["训练人格", trained],
  ] as const) {
    add(
      label,
      110,
      clean(strings(p.behavioralHabits).join("；"), 38),
      clean(p.coreIdentity, 36),
      p.speechStyleRules,
      p.emotionalDynamics,
      p.antiOocConstraints,
    );
  }
  if (scope === "private") {
    const hints = rows(read(dir, "training-sessions.json").sessions);
    add("塑造方向", 64, hints.find((s) => s.status === "saved")?.summary);
  }
  const visible = rows(state.memoryIndex).filter(
    (m) =>
      !m.scope ||
      m.scope === "living:" + id ||
      (scope === "private" && m.scope === "private:studio:" + id),
  );
  const eligible = new Set(visible.map((m) => m.sceneId));
  const epochs = rows(state.l1MemoryIndex).filter(
    (m) =>
      !m.scope &&
      (!Array.isArray(m.sourceSceneIds) || m.sourceSceneIds.every((s) => eligible.has(s))),
  );
  const live = select(
    {
      memoryIndex: visible,
      l1MemoryIndex: epochs,
      softThreads: state.softThreads,
      commonGround: state.commonGround,
    },
    clean(query),
    scope === "private",
  );
  const past = select(checkpoint, clean(query), scope === "private");
  const describe = (a: string, b: string) => [clean(a, 22), b].filter(Boolean).join("，");
  for (const [label, result] of [
    ["经历", live],
    ["训练经历", past],
  ] as const) {
    for (const m of result.memories.slice(0, 2))
      add(label + m.level, 75, describe(m.title, m.summary));
  }
  if (scope === "private") {
    const thread = live.threads[0] ?? past.threads[0];
    const ground = live.commonGround[0] ?? past.commonGround[0];
    if (thread) add("线索", 68, describe(thread.topic, thread.context));
    if (ground) add("共同点", 68, describe(ground.dimension, ground.summary));
  }
  return clean(lines.join(" "), 850);
}
