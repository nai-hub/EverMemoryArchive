import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  EMA_WORLD_SKILL_NAME,
  assertSafeId,
  getAgentStateDir,
  getPersonasDir,
  toAgentId,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import {
  compileAndSyncPersona,
  getPersona,
  patchCompanionSystemConfigYaml,
  syncCompanionWorldSkill,
} from "./persona-store.js";

function resolveSourceWorldSkillPath(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) {
      const candidate = path.join(dir, "skills", EMA_WORLD_SKILL_NAME, "SKILL.md");
      return fs.existsSync(candidate) ? candidate : null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
import { resolvePenguinServerConnection } from "./model-catalog.js";

export interface PersonaChatMessage {
  id: string;
  role: "user" | "companion";
  speaker: string;
  os?: string;
  action?: string;
  text: string;
  at: string;
  /** Optional World origin metadata for RFC-0001 XML Input serialization. */
  world?: string;
  channel?: string;
  senderId?: string;
  senderName?: string;
}

export interface PersonaChatSession {
  personaId: string;
  agentId: string;
  sessionId?: string;
  hostSessionId?: string;
  /** Persistent Penguin Agent Session ID for this companion's unified foreground route session (`actor.session`). */
  worldRouteSessionId?: string;
  /** SHA-256 hash of `AGENTS.md` personality/style sections (before `## 7.`); triggers session rotation when style changes. */
  worldRouteStyleHash?: string;
  title: string;
  updatedAt: string;
  messages: PersonaChatMessage[];
}

export const DEFAULT_HOT_CHAT_LIMIT = 200;

function getChatArchiveDbPath(personaPath: string): string {
  return path.join(personaPath, "chat-archive.sqlite");
}

function archiveOverflowChatMessages(
  personaPath: string,
  overflow: PersonaChatMessage[],
): void {
  if (overflow.length === 0) return;
  const archiveDbPath = getChatArchiveDbPath(personaPath);
  const db = new DatabaseSync(archiveDbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
    `);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS chat_messages_archive (
          id TEXT PRIMARY KEY,
          seq INTEGER NOT NULL,
          role TEXT NOT NULL,
          speaker TEXT NOT NULL,
          os TEXT,
          action TEXT,
          text TEXT NOT NULL,
          at_iso TEXT NOT NULL,
          world TEXT,
          channel TEXT,
          sender_id TEXT,
          sender_name TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_chat_messages_archive_seq
          ON chat_messages_archive (seq DESC);
      `);
      const maxRow = db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM chat_messages_archive")
        .get() as { max_seq?: number } | undefined;
      let nextSeq = Number(maxRow?.max_seq ?? 0) + 1;
      const insertStmt = db.prepare(`
        INSERT OR IGNORE INTO chat_messages_archive (
          id, seq, role, speaker, os, action, text, at_iso, world, channel, sender_id, sender_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const msg of overflow) {
        const msgId = (msg.id || "").trim() || `msg_${crypto.randomUUID()}`;
        const res = insertStmt.run(
          msgId,
          nextSeq,
          msg.role,
          msg.speaker,
          msg.os ?? null,
          msg.action ?? null,
          msg.text,
          msg.at,
          msg.world ?? null,
          msg.channel ?? null,
          msg.senderId ?? null,
          msg.senderName ?? null,
        );
        if (Number(res.changes ?? 0) > 0) {
          nextSeq += 1;
        }
      }
      db.exec("COMMIT");
    } catch (txErr) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw txErr;
    }
  } finally {
    db.close();
  }
}

export function countArchivedChatMessages(personaPath: string): number {
  const archiveDbPath = getChatArchiveDbPath(personaPath);
  if (!fs.existsSync(archiveDbPath)) return 0;
  const db = new DatabaseSync(archiveDbPath, { readOnly: true });
  try {
    const tbl = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages_archive'")
      .get() as { name?: string } | undefined;
    if (!tbl?.name) return 0;
    const row = db
      .prepare("SELECT COUNT(*) AS cnt FROM chat_messages_archive")
      .get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  } finally {
    db.close();
  }
}

export interface ArchivedChatHistoryPage {
  messages: PersonaChatMessage[];
  archivedCount: number;
  remainingCount: number;
  hasMore: boolean;
}

export function readArchivedChatHistoryPage(
  personaPath: string,
  options?: { offset?: number; limit?: number; beforeId?: string },
): ArchivedChatHistoryPage {
  const archiveDbPath = getChatArchiveDbPath(personaPath);
  if (!fs.existsSync(archiveDbPath)) {
    return { messages: [], archivedCount: 0, remainingCount: 0, hasMore: false };
  }
  const limit =
    typeof options?.limit === "number" && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(500, Math.floor(options.limit))
      : 50;
  const offset =
    typeof options?.offset === "number" && Number.isFinite(options.offset) && options.offset >= 0
      ? Math.floor(options.offset)
      : 0;
  const db = new DatabaseSync(archiveDbPath, { readOnly: true });
  try {
    const tbl = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages_archive'")
      .get() as { name?: string } | undefined;
    if (!tbl?.name) {
      return { messages: [], archivedCount: 0, remainingCount: 0, hasMore: false };
    }
    const countRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM chat_messages_archive")
      .get() as { cnt?: number } | undefined;
    const archivedCount = Number(countRow?.cnt ?? 0);
    if (archivedCount === 0) {
      return { messages: [], archivedCount: 0, remainingCount: 0, hasMore: false };
    }

    const beforeId = typeof options?.beforeId === "string" ? options.beforeId.trim() : "";
    let rows: Array<Record<string, unknown>> = [];
    let usedBeforeAnchor = false;
    if (beforeId) {
      const anchor = db
        .prepare(`SELECT seq FROM chat_messages_archive WHERE id = ? LIMIT 1`)
        .get(beforeId) as { seq?: number } | undefined;
      if (typeof anchor?.seq === "number" && Number.isFinite(anchor.seq)) {
        usedBeforeAnchor = true;
        rows = db
          .prepare(
            `SELECT seq, id, role, speaker, os, action, text, at_iso, world, channel, sender_id, sender_name
             FROM chat_messages_archive
             WHERE seq < ?
             ORDER BY seq DESC
             LIMIT ?`,
          )
          .all(anchor.seq, limit) as Array<Record<string, unknown>>;
      }
    }
    if (!usedBeforeAnchor) {
      rows = db
        .prepare(
          `SELECT seq, id, role, speaker, os, action, text, at_iso, world, channel, sender_id, sender_name
           FROM chat_messages_archive
           ORDER BY seq DESC
           LIMIT ? OFFSET ?`,
        )
        .all(limit, offset) as Array<Record<string, unknown>>;
    }
    rows.reverse();

    let remainingCount = 0;
    if (rows.length > 0) {
      const oldestSeq = Number(rows[0]!.seq);
      const remRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM chat_messages_archive WHERE seq < ?`)
        .get(oldestSeq) as { cnt?: number } | undefined;
      remainingCount = Number(remRow?.cnt ?? 0);
    }

    const messages: PersonaChatMessage[] = rows.map((r) => ({
      id: String(r.id),
      role: r.role === "user" ? "user" : "companion",
      speaker: String(r.speaker),
      ...(r.os !== null && r.os !== undefined ? { os: String(r.os) } : {}),
      ...(r.action !== null && r.action !== undefined ? { action: String(r.action) } : {}),
      text: String(r.text),
      at: String(r.at_iso),
      ...(r.world !== null && r.world !== undefined ? { world: String(r.world) } : {}),
      ...(r.channel !== null && r.channel !== undefined ? { channel: String(r.channel) } : {}),
      ...(r.sender_id !== null && r.sender_id !== undefined ? { senderId: String(r.sender_id) } : {}),
      ...(r.sender_name !== null && r.sender_name !== undefined
        ? { senderName: String(r.sender_name) }
        : {}),
    }));

    return {
      messages,
      archivedCount,
      remainingCount,
      hasMore: remainingCount > 0,
    };
  } catch {
    return { messages: [], archivedCount: 0, remainingCount: 0, hasMore: false };
  } finally {
    db.close();
  }
}

export function readArchivedChatMessages(
  personaPath: string,
  options?: { offset?: number; limit?: number; beforeId?: string },
): PersonaChatMessage[] {
  const archiveDbPath = getChatArchiveDbPath(personaPath);
  if (!fs.existsSync(archiveDbPath)) return [];
  const limit =
    typeof options?.limit === "number" && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(500, Math.floor(options.limit))
      : 50;
  const offset =
    typeof options?.offset === "number" && Number.isFinite(options.offset) && options.offset >= 0
      ? Math.floor(options.offset)
      : 0;
  const db = new DatabaseSync(archiveDbPath, { readOnly: true });
  try {
    const tbl = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages_archive'")
      .get() as { name?: string } | undefined;
    if (!tbl?.name) return [];
    const beforeId = typeof options?.beforeId === "string" ? options.beforeId.trim() : "";
    let rows: Array<Record<string, unknown>> = [];
    if (beforeId) {
      const anchor = db
        .prepare(`SELECT seq FROM chat_messages_archive WHERE id = ? LIMIT 1`)
        .get(beforeId) as { seq?: number } | undefined;
      if (typeof anchor?.seq === "number" && Number.isFinite(anchor.seq)) {
        rows = db
          .prepare(
            `SELECT id, role, speaker, os, action, text, at_iso, world, channel, sender_id, sender_name
             FROM chat_messages_archive
             WHERE seq < ?
             ORDER BY seq DESC
             LIMIT ?`,
          )
          .all(anchor.seq, limit) as Array<Record<string, unknown>>;
      } else {
        rows = db
          .prepare(
            `SELECT id, role, speaker, os, action, text, at_iso, world, channel, sender_id, sender_name
             FROM chat_messages_archive
             ORDER BY seq DESC
             LIMIT ? OFFSET ?`,
          )
          .all(limit, offset) as Array<Record<string, unknown>>;
      }
    } else {
      rows = db
        .prepare(
          `SELECT id, role, speaker, os, action, text, at_iso, world, channel, sender_id, sender_name
           FROM chat_messages_archive
           ORDER BY seq DESC
           LIMIT ? OFFSET ?`,
        )
        .all(limit, offset) as Array<Record<string, unknown>>;
    }
    rows.reverse();
    return rows.map((r) => ({
      id: String(r.id),
      role: r.role === "user" ? "user" : "companion",
      speaker: String(r.speaker),
      ...(r.os !== null && r.os !== undefined ? { os: String(r.os) } : {}),
      ...(r.action !== null && r.action !== undefined ? { action: String(r.action) } : {}),
      text: String(r.text),
      at: String(r.at_iso),
      ...(r.world !== null && r.world !== undefined ? { world: String(r.world) } : {}),
      ...(r.channel !== null && r.channel !== undefined ? { channel: String(r.channel) } : {}),
      ...(r.sender_id !== null && r.sender_id !== undefined ? { senderId: String(r.sender_id) } : {}),
      ...(r.sender_name !== null && r.sender_name !== undefined
        ? { senderName: String(r.sender_name) }
        : {}),
    }));
  } finally {
    db.close();
  }
}

export function writeChatSessionAtomic(
  personaPath: string,
  chat: PersonaChatSession,
  options?: { hotWindowLimit?: number },
): void {
  if (!fs.existsSync(personaPath)) return;
  const rawLimit = options?.hotWindowLimit;
  const hotWindowLimit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.floor(rawLimit)
      : DEFAULT_HOT_CHAT_LIMIT;
  if (Array.isArray(chat.messages) && chat.messages.length > hotWindowLimit) {
    const splitIdx = chat.messages.length - hotWindowLimit;
    const overflow = chat.messages.slice(0, splitIdx);
    const hot = chat.messages.slice(splitIdx);
    archiveOverflowChatMessages(personaPath, overflow);
    chat.messages = hot;
  }
  const target = path.join(personaPath, "chat-session.json");
  const tmp = path.join(
    personaPath,
    `.chat-session.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    fs.writeFileSync(tmp, JSON.stringify(chat, null, 2), { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (cleanupErr) {
      warnNonFatal("chat-session", cleanupErr);
    }
    throw err;
  }
}

function getDefaultChatSeed(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const persona = getPersona(safeId, personasDir);
  const displayName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const firstDialogue = persona?.parsed?.chapters?.chapters?.[0]?.lines?.find(
    (l: any) => l.type === "dialogue" && l.text,
  );
  const greetingText = firstDialogue?.text
    ? String(firstDialogue.text).replace(/^[「“]+|[」”]+$/g, "")
    : `你好，我是${displayName}。`;

  return {
    personaId: safeId,
    agentId: toAgentId(safeId),
    title: `与 ${displayName} 对话`,
    updatedAt: new Date().toISOString(),
    messages: [
      {
        id: "msg_greeting_1",
        role: "companion",
        speaker: safeId,
        text: greetingText,
        at: new Date().toISOString(),
      },
    ],
  };
}

export function getPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const personaPath = path.join(personasDir, safeId);
  const chatPath = path.join(personaPath, "chat-session.json");
  if (fs.existsSync(chatPath)) {
    const parsed = JSON.parse(fs.readFileSync(chatPath, "utf-8")) as PersonaChatSession;
    if (parsed && Array.isArray(parsed.messages)) {
      return parsed;
    }
  }
  const seed = getDefaultChatSeed(safeId, personasDir);
  if (fs.existsSync(personaPath)) {
    writeChatSessionAtomic(personaPath, seed);
  }
  return seed;
}

// Carry a completed conversation into the next ordinary decision without creating
// a second request. Only the same actor/route's turn identity crosses the boundary:
// user text, stage directions and even an exact option in a bubble are not choices.
export function recentConversationTurn(personaId: string, personasDir: string): string | undefined {
  const chat = getPersonaChatState(personaId, personasDir);
  if (chat.personaId !== personaId) return;
  const reply = chat.messages.at(-1);
  if (!reply || reply.role !== "companion" || reply.speaker !== personaId) return;
  const age = Date.now() - Date.parse(reply.at);
  if (!(age >= 0 && age < 3_600_000)) return;
  for (const row of chat.messages.slice(-4, -1).reverse()) {
    if (row.world !== reply.world || row.channel !== reply.channel) return;
    if (row.role === "user" && Date.parse(row.at) <= Date.parse(reply.at)) {
      return JSON.stringify([row.world, row.channel, row.id, reply.id, reply.at]);
    }
  }
  return undefined;
}

export function resetPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const personaPath = path.join(personasDir, safeId);
  const seed = getDefaultChatSeed(safeId, personasDir);
  if (fs.existsSync(personaPath)) {
    const archiveBase = getChatArchiveDbPath(personaPath);
    for (const suffix of ["", "-wal", "-shm"]) {
      const candidate = `${archiveBase}${suffix}`;
      try {
        if (fs.existsSync(candidate)) {
          fs.rmSync(candidate, { force: true });
        }
      } catch (err) {
        warnNonFatal("chat-session:reset-archive", err);
      }
    }
    writeChatSessionAtomic(personaPath, seed);
  }
  return seed;
}

function cleanBubbleText(rawBubble: string): string {
  let s = rawBubble.trim();
  while (
    (s.startsWith("「") && s.endsWith("」")) ||
    (s.startsWith("“") && s.endsWith("”")) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    const inner = s.slice(1, -1).trim();
    if (!inner) {
      s = "";
      break;
    }
    s = inner;
  }
  return s.replace(/」\s*「/g, " ").trim();
}

export function parseCompanionChatReply(
  rawText: string,
  options?: { allowSilent?: boolean },
): {
  os: string;
  action: string;
  text: string;
  bubbles: string[];
} {
  const raw = (rawText || "").trim();
  if (!raw) {
    if (options?.allowSilent) {
      return { os: "", action: "", text: "", bubbles: [] };
    }
    throw new Error("Empty companion chat reply");
  }
  const osMatch = raw.match(/<OS>([\s\S]*?)<\/OS>/i);
  const actionMatch = raw.match(/<Action>([\s\S]*?)<\/Action>/i);

  const osText = osMatch
    ? osMatch[1].trim().replace(/^[（(]+|[）)]+$/g, "").trim()
    : "";

  let actionBody = actionMatch
    ? actionMatch[1].trim()
    : raw.replace(/<OS>[\s\S]*?<\/OS>/gi, "").trim();

  let action = "";
  let bubbles: string[] = [];

  const bubbleMatches = Array.from(actionBody.matchAll(/<Bubble>([\s\S]*?)<\/Bubble>/gi));
  if (bubbleMatches.length > 0) {
    const firstBubbleIdx = actionBody.search(/<Bubble>/i);
    if (firstBubbleIdx > 0) {
      const prefixStage = actionBody.slice(0, firstBubbleIdx).trim().match(/^[（(]([^）)]+)[）)]$/);
      if (prefixStage) {
        action = prefixStage[1].trim();
      }
    }
    bubbles = bubbleMatches
      .map((m) => cleanBubbleText(m[1] || ""))
      .filter(Boolean)
      .slice(0, 3);
  } else {
    const leadingStageMatch = actionBody.match(/^[（(]([^）)]+)[）)]\s*([\s\S]*)$/);
    if (leadingStageMatch && leadingStageMatch[2].trim()) {
      action = leadingStageMatch[1].trim();
      actionBody = leadingStageMatch[2].trim();
    }

    actionBody = actionBody.replace(/<\/?Bubble>/gi, "").trim();
    const parts = actionBody.split(/\r?\n\s*\r?\n/);
    bubbles = parts
      .map((p) => cleanBubbleText(p))
      .filter(Boolean)
      .slice(0, 3);

    if (bubbles.length === 0 && action) {
      const stageOnly = `（${action}）`;
      action = "";
      bubbles = [stageOnly];
    }
  }

  const text = bubbles[0] || "";
  if (!text) {
    if (options?.allowSilent) {
      return { os: osText, action: "", text: "", bubbles: [] };
    }
    throw new Error(`Invalid companion chat reply: missing spoken text in ${raw.slice(0, 120)}`);
  }

  return {
    os: osText,
    action,
    text,
    bubbles,
  };
}

const inFlightAgentRegistrations = new Map<string, Promise<void>>();

function healCompanionSystemConfigOnDisk(
  agentStateDir: string,
  charName: string,
  agentsRootDir: string | null,
): boolean {
  try {
    for (const sub of ["hooks", "memory/user", "tools"]) {
      fs.mkdirSync(path.join(agentStateDir, sub), { recursive: true });
    }
    const targetYaml = path.join(agentStateDir, "system_config.yaml");
    if (fs.existsSync(targetYaml)) return true;

    const templateCandidates: string[] = [];
    if (agentsRootDir) {
      templateCandidates.push(
        path.join(agentsRootDir, "default_agent", "agent_state", "system_config.yaml"),
        path.join(agentsRootDir, "ema_formal_agent", "agent_state", "system_config.yaml"),
      );
    }
    const existingTemplate = templateCandidates.find((p) => fs.existsSync(p));
    if (existingTemplate) {
      let yaml = fs.readFileSync(existingTemplate, "utf8");
      if (/^name:\s*.*$/m.test(yaml)) {
        yaml = yaml.replace(/^name:\s*.*$/m, `name: ${charName.replace(/[\r\n]/g, " ")}`);
      } else {
        yaml += `\nname: ${charName.replace(/[\r\n]/g, " ")}\n`;
      }
      fs.writeFileSync(targetYaml, yaml, "utf8");
      patchCompanionSystemConfigYaml(targetYaml, charName);
      return true;
    }

    const fallbackYaml = [
      "version: 1",
      "kernel_version: 2026-11-26",
      "system_prompt: |",
      "  You are PenguinHarness, an agent that completes the user's requests.",
      "compaction:",
      "  mode: discard",
      "memory:",
      "  enabled: false",
      `name: ${charName.replace(/[\r\n]/g, " ")}`,
      "author: user",
      "",
    ].join("\n");
    fs.writeFileSync(targetYaml, fallbackYaml, "utf8");
    patchCompanionSystemConfigYaml(targetYaml, charName);
    return true;
  } catch (err) {
    warnNonFatal("chat-session:healCompanionSystemConfigOnDisk", err);
    return false;
  }
}

export async function ensureRegisteredPenguinAgent(
  personaId: string,
  charName: string,
  personasDir: string,
  globalCfg: EmaGlobalConfig | undefined,
  runtime: UseEmaRuntimeOptions | undefined,
  projectId: string,
): Promise<void> {
  const safeId = assertSafeId(personaId, "persona id");
  const agentId = toAgentId(safeId);
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  const agentRootDir = globalCfg ? path.join(globalCfg.appDataDir, "agents", agentId) : null;
  const lockKey = `${projectId}::${agentId}::${agentRootDir || baseUrl}`;
  const existingInFlight = inFlightAgentRegistrations.get(lockKey);
  if (existingInFlight) {
    await existingInFlight;
    return;
  }

  const task = (async () => {
    const agentSystemConfigFile = agentRootDir
      ? path.join(agentRootDir, "agent_state", "system_config.yaml")
      : null;
    const agentAlreadyValid = Boolean(agentSystemConfigFile && fs.existsSync(agentSystemConfigFile));

    if (!agentAlreadyValid && baseUrl !== "http://127.0.0.1:0") {
      try {
        const createRes = await fetch(
          `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ agentId, name: charName, defaultPlugins: false }),
            signal: AbortSignal.timeout(4000),
          },
        );
        // Self-heal if Penguin DB reports 409 agent_exists while system_config.yaml is missing on disk
        if (createRes.status === 409 && globalCfg && agentSystemConfigFile && !fs.existsSync(agentSystemConfigFile)) {
          healCompanionSystemConfigOnDisk(
            getAgentStateDir(safeId, globalCfg),
            charName,
            path.join(globalCfg.appDataDir, "agents"),
          );
        }
      } catch (err) {
        warnNonFatal("chat-session", err);
      }
    }

    if (globalCfg) {
      const agentStateDir = getAgentStateDir(safeId, globalCfg);
      const agentAgentsMd = path.join(agentStateDir, "AGENTS.md");
      const agentWorldSkill = path.join(agentStateDir, "skills", EMA_WORLD_SKILL_NAME, "SKILL.md");
      const agentSysCfg = path.join(agentStateDir, "system_config.yaml");
      const needsAgentsSync =
        !fs.existsSync(agentAgentsMd) || fs.statSync(agentAgentsMd).size === 0;
      const sourceWorldSkillPath = resolveSourceWorldSkillPath();
      let needsSkillSync = !fs.existsSync(agentWorldSkill);
      if (!needsSkillSync && sourceWorldSkillPath) {
        try {
          const srcContent = fs.readFileSync(sourceWorldSkillPath, "utf8");
          const dstContent = fs.readFileSync(agentWorldSkill, "utf8");
          if (srcContent !== dstContent) {
            needsSkillSync = true;
          }
        } catch {
          needsSkillSync = true;
        }
      }
      const sysCfgText = fs.existsSync(agentSysCfg) ? fs.readFileSync(agentSysCfg, "utf8") : "";
      const needsSysPromptPatch =
        Boolean(sysCfgText) &&
        (sysCfgText.includes("You are PenguinHarness, an agent that completes") ||
          /compaction:\s*\n(?:[ \t]+[^\n]*\n)*?[ \t]+mode:\s*summarize\b/.test(sysCfgText) ||
          /^memory:\s*\n(?:[ \t]+[^\n]*\n)*?[ \t]+enabled:\s*true\b/m.test(sysCfgText));
      if (needsAgentsSync || needsSysPromptPatch) {
        try {
          compileAndSyncPersona(safeId, personasDir, globalCfg);
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
      } else if (needsSkillSync) {
        try {
          syncCompanionWorldSkill(agentStateDir);
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
      }
    }
  })();

  inFlightAgentRegistrations.set(lockKey, task);
  try {
    await task;
  } finally {
    if (inFlightAgentRegistrations.get(lockKey) === task) {
      inFlightAgentRegistrations.delete(lockKey);
    }
  }
}

/**
 * Computes a deterministic SHA-256 hash of the personality & style sections of `AGENTS.md`
 * (everything before `## 7.`). Normal memory index updates in Section 7 do not change this hash
 * (preserving KV cache), while edits to `persona.toml`, speech style rules, or `EMA_PERSONA_STYLE_ANCHOR`
 * change it and automatically rotate the persistent World session so new style rules take effect immediately.
 */

const CHAT_WORLD_INTENT_RE =
  /(?:泡(?:一?[壶杯]|点)?(?:茶|乌龙茶|热茶)|煮(?:茶|牛奶|咖啡|面|饭)|热(?:一?杯)?牛奶|吃(?:点|些|饭|吐司|蛋糕|三文鱼|东西)|喝(?:点|杯|茶|牛奶|咖啡|水)|尝尝|试试|烹饪|做饭|料理|煎(?:三文鱼|鱼)|看(?:看|一下)?(?:冰箱|书架|衣柜|玄关架)|打开(?:冰箱|书架|衣柜)|翻(?:翻)?冰箱|去(?:厨房|书房|客厅|阳台|卧室|广场|灯塔|公园|书店|咖啡馆|海边|市集)|出门|散步|逛逛|看书|读书|写手账|写日记|小憩|休息|躺(?:会|一会儿)|睡(?:觉|一觉)|开灯|关灯|浇水|弹琴|拿(?:一下|点)|买(?:点|些|个))/u;

export function recordChatWorldIntentCue(
  store: {
    recordActorExperience: (input: {
      personaId: string;
      kind: "thought";
      reasonCode: string;
      summary: string;
      subjectiveNote?: string;
      occurredAt: number;
    }) => { experienceId?: string } | null | undefined;
    setMeta: (key: string, value: string) => void;
  },
  personaId: string,
  userMessage: string,
  createdMsgs: ReadonlyArray<PersonaChatMessage>,
  nowMs: number = Date.now(),
): { recorded: boolean; summary?: string; experienceId?: string } {
  const safeId = assertSafeId(personaId, "persona id");
  const cleanUser = String(userMessage || "").replace(/\s+/g, " ").trim();
  const cleanReply = createdMsgs
    .map((m) => String(m?.text || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  const cleanOs = createdMsgs
    .map((m) => String(m?.os || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  const combined = [cleanUser, cleanReply, cleanOs].filter(Boolean).join(" | ");
  if (!combined || !CHAT_WORLD_INTENT_RE.test(combined)) {
    return { recorded: false };
  }

  const userPart = cleanUser ? cleanUser.slice(0, 80) : "";
  const replyPart = cleanReply ? cleanReply.slice(0, 80) : "";
  const summary = userPart
    ? `聊天产生生活想法：${userPart}${replyPart ? `（回应：${replyPart}）` : ""}`
    : `聊天产生生活想法：${replyPart}`;

  const exp = store.recordActorExperience({
    personaId: safeId,
    kind: "thought",
    reasonCode: "CHAT_WORLD_INTENT",
    summary: summary.slice(0, 180),
    ...(replyPart ? { subjectiveNote: replyPart } : {}),
    occurredAt: nowMs,
  });

  store.setMeta(
    `pending_chat_intent:${safeId}`,
    JSON.stringify({
      personaId: safeId,
      recordedAt: nowMs,
      summary: summary.slice(0, 180),
      userText: userPart,
      replyText: replyPart,
      ...(exp?.experienceId ? { experienceId: exp.experienceId } : {}),
    }),
  );

  return {
    recorded: true,
    summary: summary.slice(0, 180),
    ...(exp?.experienceId ? { experienceId: exp.experienceId } : {}),
  };
}
