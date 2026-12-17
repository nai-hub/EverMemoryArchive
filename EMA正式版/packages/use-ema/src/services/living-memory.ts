import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";
import {
  loadOrCreateCognitiveState,
  mutateCognitiveStateAtomic,
  type CompanionPersonality,
  type EmaGlobalConfig,
  type SceneMemoryIndexItem,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, toAgentId } from "../shared.js";

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);
type Scene = Pick<SceneMemoryIndexItem, "sceneId" | "title" | "summary" | "scope">;
function writeScenes(cfg: EmaGlobalConfig, id: string, scenes: Scene[], seq?: number) {
  const dir = join(cfg.personasDir, assertSafeId(id, "persona id"));
  if (!lstatSync(cfg.personasDir).isDirectory() || !lstatSync(dir).isDirectory())
    throw Error("Invalid actor directory");
  const statePath = join(dir, "cognitive-state.json");
  const agentId = toAgentId(id);
  const card = join(dir, "persona.toml");
  const file = join(dir, "trained-checkpoint.json");
  for (const f of [statePath, card, file]) {
    const st = lstatSync(f, { throwIfNoEntry: false });
    if (st && (!st.isFile() || st.nlink !== 1 || st.size > 8388608))
      throw Error("Invalid persona source");
  }
  const cursor = "formal:living:v1:" + seq;
  if (existsSync(statePath)) {
    const old = JSON.parse(readFileSync(statePath, "utf8"));
    if (
      !old?.personality ||
      typeof old.personality !== "object" ||
      (old.agentId && ![agentId, id].includes(old.agentId)) ||
      ["memoryIndex", "l1MemoryIndex"].some((k) => old[k] !== undefined && !Array.isArray(old[k]))
    )
      throw Error("Invalid cognitive state");
    if (seq !== undefined && old.sessionTurnCursors?.[cursor] === seq) return;
  }
  const profile = parse(readFileSync(card, "utf8")).persona as Record<string, unknown>;
  const checkpoint = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const trained = checkpoint.personality ?? checkpoint.trainedPersonality ?? {};
  const name = String(profile.display_name || profile.name || id);
  const initialPersonality: CompanionPersonality = {
    version: "P_1_0",
    coreIdentity: String(profile.summary || name),
    speechStyleRules: [],
    emotionalDynamics: [],
    cognitiveOSPatterns: [],
    behavioralHabits: [],
    antiOocConstraints: [],
    mutationHistory: [],
    ...trained,
    name,
  };
  const fallback = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: name,
    protagonistName: String(profile.owner || "主人"),
    initialPersonality,
  });
  mutateCognitiveStateAtomic(statePath, fallback, (latest) => {
    if (latest.agentId && ![agentId, id].includes(latest.agentId))
      throw Error("Cognitive state mismatch");
    if (seq !== undefined && latest.sessionTurnCursors[cursor] === seq)
      return { nextState: latest, result: false };
    let order = latest.memoryIndex.reduce((max, m) => Math.max(max, m.order || 0), 0);
    const index = latest.memoryIndex.slice();
    for (const scene of scenes) {
      const prior = index.find((m) => m.sceneId === scene.sceneId);
      if (prior) {
        if (seq === undefined && prior.summary !== scene.summary)
          throw Error("Duplicate request id");
        continue;
      }
      if (index.length >= 2000) throw Error("Memory index full");
      index.push({
        ...scene,
        order: ++order,
        chapter: seq === undefined ? "工坊单聊" : "轻世界",
        setting: seq === undefined ? "私聊" : "亲历",
        innerOSArc: "",
        keyFacts: [],
      });
    }
    return {
      nextState: {
        ...latest,
        memoryIndex: index,
        sessionTurnCursors:
          seq === undefined
            ? latest.sessionTurnCursors
            : { ...latest.sessionTurnCursors, [cursor]: seq },
      },
      result: true,
    };
  });
}
export function rememberPrivate(cfg: EmaGlobalConfig, id: string, requestId: string, text: string) {
  const fact = text.trim().replace(/\s+/g, " ");
  if (!fact || fact.length > 500) throw Error("Invalid memory");
  writeScenes(cfg, id, [
    {
      sceneId: "studio_dm_" + hash(id + "/" + requestId),
      title: "对方告诉我",
      summary: fact,
      scope: "private:studio:" + id,
    },
  ]);
}
export function recordExperiences(
  cfg: EmaGlobalConfig,
  id: string,
  seq: number,
  experiences: string[],
) {
  if (!experiences.length) return;
  writeScenes(
    cfg,
    id,
    experiences.map((summary, i) => ({
      sceneId: "life_" + hash(id + "/" + seq + "/" + i),
      title: "我的生活",
      summary: summary.slice(0, 180),
      scope: "living:" + id,
    })),
    seq,
  );
}
