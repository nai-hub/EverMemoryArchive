import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BlindReaderForgettingTeacher,
  EmaActivityStore,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  PenguinServerLLMClient,
  RandomTrajectorySelector,
  appendColdArchiveRecord,
  createInitialPersonalityTemplate,
  emptyMetrics,
  findLatestAssistantForkPositionInTrace,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  parseSessionTraceTurns,
  planIndexMigration,
  readColdArchiveRecords,
  renderCompanionAgentsMd,
  remediateDuplicateOpenLoopsAndNoiseMemory,
  remediateNoiseMemoryIndex,
  buildWorldAgentTurnPrompt,
  buildWorldIdleWakeupPrompt,
  saveCognitiveState,
  selectRelevantMemories,
  type ForkCompleteOptions,
  type ForkCompleteResponse,
  type LlmCallOptions,
  type LlmCallResponse,
} from "../src/index.js";

const tmpDirs: string[] = [];

function mkTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-micro-dream-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function writeSampleTrace(tracePath: string, turns: Array<{ user: string; assistant: string }>): void {
  const lines: string[] = [
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-12-07T01:00:00Z",
      payload: { type: "session_meta", session_id: "sess-test-1" },
    }),
  ];
  for (let i = 0; i < turns.length; i++) {
    lines.push(
      JSON.stringify({
        type: "model_msg",
        timestamp: `2026-12-07T01:0${i}:00Z`,
        origin: [],
        payload: { type: "text", role: "user", text: turns[i].user },
      }),
    );
    lines.push(
      JSON.stringify({
        type: "model_msg",
        timestamp: `2026-12-07T01:0${i}:05Z`,
        origin: [],
        payload: { type: "text", role: "assistant", text: turns[i].assistant },
      }),
    );
  }
  fs.writeFileSync(tracePath, `${lines.join("\n")}\n`, "utf8");
}

describe("Micro-Dreaming D_0 & Forgetting-Checked Compression D_1", () => {
  it("finds exact 0-based root assistant ordinal while skipping compaction spans, scalars, and subagents", () => {
    const trace = [
      JSON.stringify({ type: "event_msg", payload: { type: "session_meta" } }), // 0
      "123", // scalar JSON ignored
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "user", text: "hi" } }), // 1
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "hello!" } }), // 2
      JSON.stringify({ type: "event_msg", payload: { type: "compaction_begin" } }), // 3
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "[summary] inside compaction" } }), // 4 (skip)
      JSON.stringify({ type: "event_msg", payload: { type: "compaction_end" } }), // 5
      JSON.stringify({ type: "model_msg", origin: ["sub-1"], payload: { type: "text", role: "assistant", text: "subagent reply" } }), // 6 (skip)
    ].join("\n");

    expect(findLatestAssistantForkPositionInTrace(trace)).toBe(2);

    const trace2 = [
      trace,
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "user", text: "next" } }), // 7
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "final root reply" } }), // 8
    ].join("\n");

    expect(findLatestAssistantForkPositionInTrace(trace2)).toBe(8);
  });

  it("samples distinct archived trajectories without replacement via RandomTrajectorySelector", () => {
    const records = Array.from({ length: 10 }, (_, idx) => ({
      archiveId: `arc_${idx}`,
      sceneId: `live_${idx}`,
      title: `Scene ${idx}`,
      setting: "2026-12-07 · dm",
      archivedAt: "2026-12-07T01:00:00Z",
      items: [],
    }));

    let seed = 42;
    const deterministicRng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const selector = new RandomTrajectorySelector(deterministicRng);
    const picked = selector.select(records, 4);
    expect(picked).toHaveLength(4);
    expect(new Set(picked.map((r) => r.sceneId)).size).toBe(4);
    expect(selector.select(records, 99)).toHaveLength(10);
  });

  it("enforces closed structural migration in planIndexMigration (rejects missing/duplicate/unknown IDs and preserves archiveRef)", () => {
    const snapshotL0 = [
      {
        sceneId: "s1",
        order: 1,
        chapter: "live_runtime",
        title: "Scene 1",
        setting: "dm",
        summary: "First",
        innerOSArc: "os1",
        keyFacts: ["f1"],
        archiveRef: "archive://L0/s1",
      },
      {
        sceneId: "s2",
        order: 2,
        chapter: "live_runtime",
        title: "Scene 2",
        setting: "dm",
        summary: "Second",
        innerOSArc: "os2",
        keyFacts: ["f2"],
        archiveRef: "archive://L0/s2",
      },
    ];

    // Missing s2 -> rejected!
    const missing = planIndexMigration({
      snapshotMemoryIndex: snapshotL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        { epochId: "L1_1", title: "E1", sourceSceneIds: ["s1"], summary: "rolled s1" },
      ],
      rawCandidateL0: [],
    });
    expect(missing.valid).toBe(false);
    expect(missing.reason).toContain("unaccounted_active_l0_scenes:s2");

    // Unknown ID -> rejected!
    const unknown = planIndexMigration({
      snapshotMemoryIndex: snapshotL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        { epochId: "L1_1", title: "E1", sourceSceneIds: ["s1", "s2", "s999"], summary: "bad" },
      ],
      rawCandidateL0: [],
    });
    expect(unknown.valid).toBe(false);
    expect(unknown.reason).toContain("unknown_source_scene_id:s999");

    // Valid closed migration: s1 rolled up into L1_1, s2 kept in L0 (LLM tried to tamper archiveRef -> code preserves real archiveRef)
    const valid = planIndexMigration({
      snapshotMemoryIndex: snapshotL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        { epochId: "L1_1", title: "E1", sourceSceneIds: ["s1"], summary: "rolled s1" },
      ],
      rawCandidateL0: [
        { sceneId: "s2", summary: "concise s2", archiveRef: "archive://TAMPERED" },
      ],
    });
    expect(valid.valid).toBe(true);
    expect(valid.candidateActiveL0).toHaveLength(1);
    expect(valid.candidateActiveL0[0].archiveRef).toBe("archive://L0/s2");
    expect(valid.candidateActiveL0[0].order).toBe(2);
    const rolled = valid.nextMemoryIndex.find((m) => m.sceneId === "s1");
    expect(rolled?.rolledUpIntoEpochId).toBe("L1_1");
  });

  it("runs D_0 via fork at exact snapshot position, rejects invalid JSON without advancing cursor, and flushes AGENTS.md via coordinator idle flush", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
    fs.writeFileSync(agentsMdPath, "ORIGINAL_AGENTS_MD", "utf8");

    const tracePath = path.join(tmp, "sess-test-1_001.jsonl");
    writeSampleTrace(tracePath, [
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我的试讲从周五改到下周三了</Message></Input>",
        assistant: "<OS>记下试讲改到下周三</OS><Action>好呀，我记着下周三给你加油！</Action>",
      },
    ]);

    const forkCalls: Array<{ sourceSessionId: string; options?: ForkCompleteOptions }> = [];
    let returnMalformed = true;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (
      sourceSessionId: string,
      _prompt: string,
      opts?: ForkCompleteOptions,
    ): Promise<ForkCompleteResponse> => {
      forkCalls.push({ sourceSessionId, options: opts });
      if (returnMalformed) {
        return {
          text: "NOT VALID JSON",
          thinking: "",
          sessionId: "fork-bad",
          usedFork: true,
          forkedFromSessionId: sourceSessionId,
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "试讲改期下周三",
          summary: "主人私聊告诉我试讲从周五改到了下周三，我答应下周三给他加油。",
          innerOSArc: "认真记住改期并温柔鼓励。",
          keyFacts: ["主人试讲从周五改期至下周三（来源：qqbot私聊）"],
        }),
        thinking: "",
        sessionId: "fork-session-1",
        usedFork: true,
        forkedFromSessionId: sourceSessionId,
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: true,
        syncAgentsPolicy: "on_idle_or_d1",
        maxIndexBytes: 32 * 1024,
        targetIndexBytes: 24 * 1024,
      },
      { client: fakeClient },
    );

    // 1. Malformed D_0 JSON is rejected and does NOT advance cursor
    const badRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-1",
      tracePathOverride: tracePath,
    });
    expect(badRes.status).toBe("rejected_invalid_output");
    expect(state.memoryIndex).toHaveLength(0);
    expect(state.sessionTurnCursors["sess-test-1"]).toBeUndefined();
    expect(forkCalls[0].options?.forkPosition).toEqual({ fileIndex: 1, ordinal: 2 });

    // 2. Valid D_0 commits via coordinator, defers AGENTS.md sync, and flushes cleanly on flushOnIdle()
    returnMalformed = false;
    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    const d0 = await coordinator.triggerD0("sess-test-1", { tracePathOverride: tracePath });
    expect(d0?.status).toBe("committed");
    expect(d0?.usedFork).toBe(true);
    expect(d0?.agentsMdSynced).toBe(false);
    expect(state.memoryIndex).toHaveLength(1);
    expect(state.memoryIndex[0].sceneId).toBe("live_s-test-1_1_1");
    expect(state.sessionTurnCursors["sess-test-1"]).toBe(1);

    // Cold archive holds idempotent raw trajectory (no duplicate even after failed attempt!)
    const archived = readColdArchiveRecords(archiveDbPath);
    expect(archived).toHaveLength(1);
    expect(archived[0].items[0].inputText).toContain("下周三");

    // AGENTS.md untouched during active burst, coordinator status tracks pending revision
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("ORIGINAL_AGENTS_MD");
    expect(coordinator.getStatus().agentsSyncPending).toBe(true);

    // Coordinator flushOnIdle writes deferred AGENTS.md and clears pending revision
    await coordinator.flushOnIdle();
    expect(fs.readFileSync(agentsMdPath, "utf8")).toContain("试讲改期下周三");
    expect(coordinator.getStatus().agentsSyncPending).toBe(false);
    coordinator.dispose();
  });

  it("triggers D_1 when index exceeds maxIndexBytes, retries with Judge feedback, enforces neutral Blind Reader isolation, and uses distinct prompt headers", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const tracePath = path.join(tmp, "sess-test-2_001.jsonl");
    const rawSecretToken = "RAW_TRAJECTORY_UNIQUE_MARKER_847291";
    const judgeUniqueMarker = "JUDGE_MISSING_FACT_TOKEN_9911";
    writeSampleTrace(tracePath, [
      {
        user: `请一定记住：我过敏不能吃花生，而且周三下午三点要开架构评审会。(${rawSecretToken})`,
        assistant: "<OS>认真记下花生过敏与周三三点评审会</OS><Action>记牢啦，绝不提花生，周三三点前我提醒你！</Action>",
      },
    ]);

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    for (let i = 1; i <= 5; i++) {
      state.memoryIndex.push({
        sceneId: `seed_00${i}`,
        order: i,
        chapter: "live_runtime",
        title: `日常长聊天记录_${i}`,
        setting: `2026-12-0${i} · qqbot:c2c:owner`,
        summary: `这是一段故意写得很冗长的日常寒暄记录，用来模拟多天累积后 Memory Index 超过上限的场景编号 ${i}。`,
        innerOSArc: `陪伴主人的日常细碎心情记录编号 ${i}。`,
        keyFacts: [`日常观察事实_${i}：主人晚上十一点后不喝咖啡`],
        archiveRef: `archive://L0/seed_00${i}`,
      });
    }

    const expectedNewSceneId = "live_s-test-2_1_1";
    let compressionAttempt = 0;
    let blindReaderSawRawMarker = false;
    let blindReaderAgentId = "";
    let judgeCalls = 0;
    let secondCompressionSawJudgeMarker = false;

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (): Promise<ForkCompleteResponse> => ({
      text: JSON.stringify({
        title: "花生过敏与周三评审",
        summary: "主人明确交代自己花生过敏，并且周三下午三点有架构评审会需要记住。",
        innerOSArc: "高度重视健康禁忌与重要日程。",
        keyFacts: ["主人花生过敏", "周三下午三点架构评审会"],
      }),
      thinking: "",
      sessionId: "fork-2",
      usedFork: true,
      metrics: emptyMetrics(),
    });

    fakeClient.complete = async (prompt: string, opts?: LlmCallOptions): Promise<LlmCallResponse> => {
      if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
        compressionAttempt += 1;
        if (compressionAttempt === 2 && prompt.includes(judgeUniqueMarker)) {
          secondCompressionSawJudgeMarker = true;
        }
        const allSceneIds = ["seed_001", "seed_002", "seed_003", "seed_004", "seed_005", expectedNewSceneId];
        if (compressionAttempt === 1) {
          return {
            text: JSON.stringify({
              l1MemoryIndex: [
                {
                  epochId: "L1_001",
                  title: "十二月初日常",
                  timeSpan: "2026-12-01~07",
                  sourceSceneIds: allSceneIds,
                  summary: "近期日常陪伴与周三三点架构评审会安排。",
                  emotionalEvolutionArc: "稳定温暖陪伴。",
                  consolidatedKeyFacts: ["晚11点后不喝咖啡", "周三15:00架构评审会"],
                },
              ],
              activeL0: [],
            }),
            thinking: "",
            sessionId: `d1-comp-${compressionAttempt}`,
            metrics: emptyMetrics(),
          };
        }
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "十二月初日常与禁忌",
                timeSpan: "2026-12-01~07",
                sourceSceneIds: allSceneIds,
                summary: "近期日常陪伴、健康禁忌与周三三点评审会。",
                emotionalEvolutionArc: "细心护持。",
                consolidatedKeyFacts: ["主人花生过敏", "晚11点后不喝咖啡", "周三15:00架构评审会"],
              },
            ],
            activeL0: [],
          }),
          thinking: "",
          sessionId: `d1-comp-${compressionAttempt}`,
          metrics: emptyMetrics(),
        };
      }

      if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
        return {
          text: JSON.stringify({
            probes: [
              {
                sceneId: expectedNewSceneId,
                probeQuestion: "主人有哪些饮食过敏禁忌，周三下午三点有什么安排？",
              },
            ],
          }),
          thinking: "",
          sessionId: "teacher-probe",
          metrics: emptyMetrics(),
        };
      }

      if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
        blindReaderAgentId = opts?.agentId || "";
        if (prompt.includes(rawSecretToken)) {
          blindReaderSawRawMarker = true;
        }
        const recallsPeanut = prompt.includes("花生过敏");
        return {
          text: JSON.stringify({
            answers: [
              {
                sceneId: expectedNewSceneId,
                recall: recallsPeanut
                  ? "主人花生过敏，周三下午三点有架构评审会。"
                  : "只记得周三下午三点有架构评审会，饮食过敏禁忌未提及。",
              },
            ],
          }),
          thinking: "",
          sessionId: "blind-reader",
          metrics: emptyMetrics(),
        };
      }

      if (prompt.startsWith("[EMA_FACT_TEACHER_JUDGE]")) {
        judgeCalls += 1;
        const recalledPeanut = prompt.includes("盲读回忆: 主人花生过敏");
        return {
          text: JSON.stringify({
            verdicts: [
              {
                sceneId: expectedNewSceneId,
                forgotten: !recalledPeanut,
                score: recalledPeanut ? 96 : 45,
                missingFact: recalledPeanut ? "" : `主人花生过敏 (${judgeUniqueMarker})`,
                reason: recalledPeanut ? "关键禁忌与日程均无损保留" : "遗漏了主人花生过敏这一关键事实",
              },
            ],
          }),
          thinking: "",
          sessionId: "teacher-judge",
          metrics: emptyMetrics(),
        };
      }

      throw new Error(`Unexpected prompt: ${prompt.slice(0, 120)}`);
    };

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        // Default evaluatorAgentId MUST be neutral "default_agent", not "sakana_test"
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: true,
        maxIndexBytes: 900,
        targetIndexBytes: 600,
        d1MaxAttempts: 3,
        d1SampleCount: 3,
        d1PassMinScore: 85,
        selector: new RandomTrajectorySelector(() => 0.1),
      },
      { client: fakeClient },
    );

    const res = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-2",
      tracePathOverride: tracePath,
    });

    expect(res.d1Triggered).toBe(true);
    expect(res.d1Result?.accepted).toBe(true);
    expect(res.d1Result?.attemptsRun).toBe(2);
    expect(res.d1Result?.bestForgottenCount).toBe(0);
    expect(res.d1Result?.bestAvgScore).toBe(96);
    expect(judgeCalls).toBe(2);
    expect(blindReaderAgentId).toBe("default_agent");
    expect(blindReaderSawRawMarker).toBe(false);
    expect(secondCompressionSawJudgeMarker).toBe(true);
    expect(measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex)).toBeLessThanOrEqual(600);

    const agentsMd = fs.readFileSync(
      path.join(appDataDir, "agents", "sakana_test", "agent_state", "AGENTS.md"),
      "utf8",
    );
    expect(agentsMd).toContain("主人花生过敏");
  });

  it("NEVER commits D_1 when all attempts fail forgetting check (leaves state and AGENTS.md untouched)", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
    fs.writeFileSync(agentsMdPath, "UNTOUCHED_AGENTS_MD", "utf8");

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    for (let i = 1; i <= 4; i++) {
      state.memoryIndex.push({
        sceneId: `s${i}`,
        order: i,
        chapter: "live_runtime",
        title: `Scene ${i}`,
        setting: "dm",
        summary: `很长的原始场景描述，用于触发超过 500 字节上限的测试条目 ${i}，需要严格验证失败时不写入。`,
        innerOSArc: `os ${i}`,
        keyFacts: [`fact ${i}`],
        archiveRef: `archive://L0/s${i}`,
      });
    }
    appendColdArchiveRecord(archiveDbPath, {
      archiveId: "arc_s1",
      sceneId: "s1",
      title: "Scene 1",
      setting: "dm",
      items: [
        {
          turnId: "t1",
          sceneId: "s1",
          turnIndexInScene: 1,
          inputText: "我周五去体检",
          predictedOS: "记下",
          committedOS: "记下",
          predictedAction: "好",
          gtActionText: "好",
          osConsistent: true,
          osScore: 100,
          actionScore: 100,
          combinedScore: 100,
          diagnostic: "",
        },
      ],
    });

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (prompt: string): Promise<LlmCallResponse> => {
      if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "压缩版",
                timeSpan: "recent",
                sourceSceneIds: ["s1", "s2", "s3", "s4"],
                summary: "非常短但丢了体检事实。",
                emotionalEvolutionArc: "平静",
                consolidatedKeyFacts: [],
              },
            ],
            activeL0: [],
          }),
          thinking: "",
          sessionId: "c1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
        return {
          text: JSON.stringify({ probes: [{ sceneId: "s1", probeQuestion: "周五去干嘛？" }] }),
          thinking: "",
          sessionId: "p1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
        return {
          text: JSON.stringify({ answers: [{ sceneId: "s1", recall: "不记得" }] }),
          thinking: "",
          sessionId: "b1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_JUDGE]")) {
        return {
          text: JSON.stringify({
            verdicts: [
              {
                sceneId: "s1",
                forgotten: true,
                score: 20,
                missingFact: "周五去体检",
                reason: "完全遗忘",
              },
            ],
          }),
          thinking: "",
          sessionId: "j1",
          metrics: emptyMetrics(),
        };
      }
      throw new Error("unexpected");
    };

    const bytesBefore = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        appDataDir,
        maxIndexBytes: 900,
        targetIndexBytes: 700,
        d1MaxAttempts: 2,
        d1SampleCount: 1,
      },
      { client: fakeClient },
    );

    const d1 = await engine.runCompressionDreamD1(state, { force: true });
    expect(d1.accepted).toBe(false);
    expect(d1.attemptsRun).toBe(2);
    expect(d1.rejectReason).toContain("forgetting_gate_failed");
    expect(d1.bytesAfter).toBe(bytesBefore);
    expect(state.memoryIndex).toHaveLength(4);
    expect(state.l1MemoryIndex).toHaveLength(0);
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("UNTOUCHED_AGENTS_MD");
  });

  it("marks BlindReaderForgettingTeacher inconclusive (passed=false) on empty trajectories or malformed JSON", async () => {
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (): Promise<LlmCallResponse> => ({
      text: "BROKEN JSON",
      thinking: "",
      sessionId: "bad",
      metrics: emptyMetrics(),
    });
    const teacher = new BlindReaderForgettingTeacher({ client: fakeClient });

    const emptyRes = await teacher.evaluateForgetting({
      candidateIndexMarkdown: "idx",
      sampledTrajectories: [],
      targetCharacter: "鱼鱼",
    });
    expect(emptyRes.inconclusive).toBe(true);
    expect(emptyRes.passed).toBe(false);

    const badJsonRes = await teacher.evaluateForgetting({
      candidateIndexMarkdown: "idx",
      sampledTrajectories: [
        {
          archiveId: "a1",
          sceneId: "s1",
          title: "S1",
          setting: "dm",
          archivedAt: "2026-12-07T00:00:00Z",
          items: [],
        },
      ],
      targetCharacter: "鱼鱼",
    });
    expect(badJsonRes.inconclusive).toBe(true);
    expect(badJsonRes.passed).toBe(false);
    expect(badJsonRes.inconclusiveReason).toBe("probes_json_parse_failed");
  });

  it("coalesces D0 runs with d0MinBatchTurns=4, triggers after d0BatchDelayMs debounce, flushes pending D0 on flushOnIdle, resolves dynamic d0ModelResolver, and records provider/modelId in dream-telemetry.jsonl", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
    fs.writeFileSync(agentsMdPath, "INITIAL_AGENTS_MD", "utf8");

    const tracePath = path.join(tmp, "sess-batch_001.jsonl");
    let turnCounter = 0;
    const appendTurn = () => {
      turnCounter += 1;
      const lines = fs.existsSync(tracePath) ? fs.readFileSync(tracePath, "utf8") : "";
      const newLines = [
        JSON.stringify({
          type: "model_msg",
          timestamp: new Date(Date.UTC(2026, 11, 11, 1, turnCounter)).toISOString(),
          payload: {
            type: "text",
            role: "user",
            text: `<Input><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message id="m${turnCounter}">第${turnCounter}轮消息</Message></Input>`,
          },
        }),
        JSON.stringify({
          type: "model_msg",
          timestamp: new Date(Date.UTC(2026, 11, 11, 1, turnCounter, 2)).toISOString(),
          payload: {
            type: "text",
            role: "assistant",
            text: `<OS>记住第${turnCounter}轮</OS><Action>收到第${turnCounter}轮啦</Action>`,
          },
        }),
      ].join("\n") + "\n";
      fs.writeFileSync(tracePath, lines + newLines, "utf8");
    };

    const completeCalls: Array<{ options?: LlmCallOptions }> = [];
    let currentDynamicModel = {
      provider: "penguin-go",
      modelId: "deepseek-flash",
      thinkingLevel: "low" as const,
    };
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      sessionId: sid,
      agentId: "sakana_test",
      projectId: "default_project",
      status: "idle",
      tracePath,
    });
    fakeClient.complete = async (_prompt, opts) => {
      completeCalls.push({ options: opts });
      return {
        text: JSON.stringify({
          title: `归档#${completeCalls.length}`,
          summary: `合并归档第${completeCalls.length}批`,
          innerOSArc: "稳定记录",
          keyFacts: [`事实${completeCalls.length}`],
        }),
        thinking: "",
        sessionId: `d0-ep-${completeCalls.length}`,
        metrics: {
          ...emptyMetrics(),
          promptTokens: 1100,
          cachedTokens: 400,
          responseTokens: 150,
        },
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: true,
        syncAgentsPolicy: "on_idle_or_d1",
        d0ExecutionMode: "incremental",
        d0ModelResolver: () => currentDynamicModel,
      },
      { client: fakeClient },
    );

    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    try {
      // 1. 3 notifications (< 4) do not trigger D0 immediately
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      await new Promise((r) => setTimeout(r, 15));
      expect(completeCalls).toHaveLength(0);

      // 2. 4th notification immediately triggers 1 coalesced D0 run (not 4!)
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      await new Promise((r) => setTimeout(r, 40));
      expect(completeCalls).toHaveLength(1);
      expect(completeCalls[0].options?.agentId).toBe("ema_d0_summarizer");
      expect(completeCalls[0].options?.provider).toBe("penguin-go");
      expect(completeCalls[0].options?.modelId).toBe("deepseek-flash");

      // 3. 2 notifications (< 4) trigger after d0BatchDelayMs debounce using updated d0ModelResolver
      currentDynamicModel = {
        provider: "penguin-go",
        modelId: "gemini-3.1-flash-lite",
        thinkingLevel: "low",
      };
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      expect(completeCalls).toHaveLength(1);
      await new Promise((r) => setTimeout(r, 100));
      expect(completeCalls).toHaveLength(2);
      expect(completeCalls[1].options?.modelId).toBe("gemini-3.1-flash-lite");

      // 4. Pending batch notifications (< 4) are flushed immediately by flushOnIdle() before AGENTS.md sync
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      expect(completeCalls).toHaveLength(2);
      await coordinator.flushOnIdle();
      expect(completeCalls).toHaveLength(3);
      expect(fs.readFileSync(agentsMdPath, "utf8")).toContain("归档#3");

      // 5. dream-telemetry.jsonl writes provider and modelId on every D0 entry
      const telemetryLines = fs
        .readFileSync(telemetryPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l));
      expect(telemetryLines).toHaveLength(3);
      expect(telemetryLines[0].provider).toBe("penguin-go");
      expect(telemetryLines[0].modelId).toBe("deepseek-flash");
      expect(telemetryLines[1].provider).toBe("penguin-go");
      expect(telemetryLines[1].modelId).toBe("gemini-3.1-flash-lite");
    } finally {
      coordinator.dispose();
    }
  });

  it("queues a second D0 run when 4 notifyBatchProcessed calls arrive while a previous D0 is still in-flight without losing turns or sticking pendingD0", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });
    const tracePath = path.join(tmp, "sess-overlap_001.jsonl");
    let turnCounter = 0;
    const appendTurn = () => {
      turnCounter += 1;
      const prev = fs.existsSync(tracePath) ? fs.readFileSync(tracePath, "utf8") : "";
      fs.writeFileSync(
        tracePath,
        prev +
          [
            JSON.stringify({
              type: "model_msg",
              timestamp: new Date(Date.UTC(2026, 11, 11, 2, turnCounter)).toISOString(),
              payload: {
                type: "text",
                role: "user",
                text: `<Input><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message id="o${turnCounter}">并发消息${turnCounter}</Message></Input>`,
              },
            }),
            JSON.stringify({
              type: "model_msg",
              timestamp: new Date(Date.UTC(2026, 11, 11, 2, turnCounter, 1)).toISOString(),
              payload: {
                type: "text",
                role: "assistant",
                text: `<OS>收到${turnCounter}</OS><Action>回复${turnCounter}</Action>`,
              },
            }),
          ].join("\n") + "\n",
        "utf8",
      );
    };

    let releaseFirstD0!: () => void;
    const firstD0Gate = new Promise<void>((resolve) => {
      releaseFirstD0 = resolve;
    });
    let firstD0EnteredResolve!: () => void;
    const firstD0Entered = new Promise<void>((resolve) => {
      firstD0EnteredResolve = resolve;
    });

    let callSeq = 0;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      sessionId: sid,
      agentId: "sakana_test",
      projectId: "default_project",
      status: "idle",
      tracePath,
    });
    fakeClient.complete = async (): Promise<LlmCallResponse> => {
      callSeq += 1;
      const mySeq = callSeq;
      if (mySeq === 1) {
        firstD0EnteredResolve();
        await firstD0Gate;
      }
      return {
        text: JSON.stringify({
          title: `并发归档#${mySeq}`,
          summary: `归档批次#${mySeq}`,
          innerOSArc: "稳定",
          keyFacts: [`事实${mySeq}`],
        }),
        thinking: "",
        sessionId: `d0-ov-${mySeq}`,
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        d0ExecutionMode: "incremental",
      },
      { client: fakeClient },
    );

    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60_000,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    try {
      // Seed turn 1 and start D0 #1 (blocks inside complete)
      appendTurn();
      const firstRunPromise = coordinator.triggerD0("sess-overlap");
      await firstD0Entered;
      expect(coordinator.getStatus().running).toBe(true);

      // While D0 #1 is still in-flight, 4 new batches arrive
      for (let i = 0; i < 4; i++) {
        appendTurn();
        coordinator.notifyBatchProcessed("sess-overlap");
      }
      expect(coordinator.getStatus().pendingD0).toBe(true);

      // Release D0 #1 -> queued D0 #2 MUST execute automatically and clear pendingD0
      releaseFirstD0();
      await firstRunPromise;
      await coordinator.flushOnIdle();

      expect(callSeq).toBe(2);
      expect(coordinator.getStatus().d0Runs).toBe(2);
      expect(coordinator.getStatus().pendingD0).toBe(false);
      expect(state.sessionTurnCursors["sess-overlap"]).toBe(5);
    } finally {
      coordinator.dispose();
    }
  });

  it("flushes buffered turns of previous session on routeSessionId switch and passes explicit d0ModelResolver model to D1", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });
    const traceA = path.join(tmp, "sess-A_001.jsonl");
    const traceB = path.join(tmp, "sess-B_001.jsonl");
    const writeTrace = (filePath: string, prefix: string) => {
      fs.writeFileSync(
        filePath,
        [
          JSON.stringify({
            type: "model_msg",
            timestamp: "2026-12-11T03:00:00Z",
            payload: {
              type: "text",
              role: "user",
              text: `<Input><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message id="${prefix}1">${prefix}内容</Message></Input>`,
            },
          }),
          JSON.stringify({
            type: "model_msg",
            timestamp: "2026-12-11T03:00:01Z",
            payload: {
              type: "text",
              role: "assistant",
              text: `<OS>记住${prefix}</OS><Action>好的${prefix}</Action>`,
            },
          }),
        ].join("\n") + "\n",
        "utf8",
      );
    };
    writeTrace(traceA, "A");
    writeTrace(traceB, "B");

    const seenCalls: Array<{ promptHead: string; provider?: string; modelId?: string }> = [];
    let lastProbedSceneId = "";
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      sessionId: sid,
      agentId: "sakana_test",
      projectId: "default_project",
      status: "idle",
      tracePath: sid === "sess-A" ? traceA : traceB,
    });
    fakeClient.complete = async (prompt, opts): Promise<LlmCallResponse> => {
      seenCalls.push({
        promptHead: prompt.slice(0, 24),
        provider: opts?.provider,
        modelId: opts?.modelId,
      });
      if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "合并阶段",
                timeSpan: "今天",
                sourceSceneIds: state.memoryIndex.map((m) => m.sceneId),
                summary: "浓缩记忆",
                emotionalEvolutionArc: "平稳",
                consolidatedKeyFacts: ["核心事实"],
              },
            ],
            activeL0: [],
          }),
          thinking: "",
          sessionId: "d1-comp",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
        const sceneMatch = prompt.match(/### Scene ([^\s(]+)/);
        lastProbedSceneId = sceneMatch ? sceneMatch[1] : state.memoryIndex[0].sceneId;
        return {
          text: JSON.stringify({
            probes: [{ sceneId: lastProbedSceneId, probeQuestion: "发生了什么？" }],
          }),
          thinking: "",
          sessionId: "p1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
        return {
          text: JSON.stringify({
            answers: [{ sceneId: lastProbedSceneId || state.memoryIndex[0].sceneId, recall: "浓缩记忆与核心事实" }],
          }),
          thinking: "",
          sessionId: "b1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_JUDGE]")) {
        return {
          text: JSON.stringify({
            verdicts: [
              {
                sceneId: lastProbedSceneId || state.memoryIndex[0].sceneId,
                forgotten: false,
                score: 95,
                reason: "一致",
              },
            ],
          }),
          thinking: "",
          sessionId: "j1",
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: prompt.includes("A内容") ? "归档A" : "归档B",
          summary: prompt.includes("A内容") ? "来自会话A的事实" : "来自会话B的事实",
          innerOSArc: "记住",
          keyFacts: [prompt.includes("A内容") ? "A事实" : "B事实"],
        }),
        thinking: "",
        sessionId: "d0-ok",
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        maxIndexBytes: 500,
        targetIndexBytes: 350,
        d1SampleCount: 1,
        d0ExecutionMode: "incremental",
        d0ModelResolver: () => ({
          provider: "penguin-go",
          modelId: "deepseek-flash",
          thinkingLevel: "low",
        }),
      },
      { client: fakeClient },
    );

    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60_000,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    try {
      // Buffer 1 turn on sess-A (< 4), then switch directly to sess-B
      coordinator.notifyBatchProcessed("sess-A");
      coordinator.notifyBatchProcessed("sess-B");
      await coordinator.flushOnIdle();

      expect(state.sessionTurnCursors["sess-A"]).toBe(1);
      expect(state.sessionTurnCursors["sess-B"]).toBe(1);
      expect(state.memoryIndex.map((m) => m.title)).toEqual(["归档A", "归档B"]);

      // Also verify D1 passes the explicit resolved model to client.complete + telemetry
      state.memoryIndex.push(
        {
          sceneId: "extra_pad_1",
          order: 3,
          chapter: "live_runtime",
          title: "填充长度用于触发D1压缩阈值检查",
          setting: "dm",
          summary: "这是一段足够长的摘要文本用于超过900字节触发D1压缩阈值".repeat(12),
          innerOSArc: "记录",
          keyFacts: ["事实X", "事实Y"],
        },
      );
      seenCalls.length = 0;
      const d1 = await engine.runCompressionDreamD1(state, { force: true });
      expect(d1.accepted).toBe(true);
      const d1CompCall = seenCalls.find((c) => c.promptHead.startsWith("[EMA_D1_COMPRESS]"));
      expect(d1CompCall?.provider).toBe("penguin-go");
      expect(d1CompCall?.modelId).toBe("deepseek-flash");

      const telemetryLines = fs
        .readFileSync(telemetryPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l));
      const d1Record = telemetryLines.find((r) => r.kind === "D1");
      expect(d1Record?.provider).toBe("penguin-go");
      expect(d1Record?.modelId).toBe("deepseek-flash");
    } finally {
      coordinator.dispose();
    }
  });

  it("extracts action_commitment fields on single-scope batches, preserves mixed-scope isolation, and accelerates D0 via urgent notifyBatchProcessed", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "app_data");
    const traceSingle = path.join(tmp, "sess-act-single_001.jsonl");
    const traceMixed = path.join(tmp, "sess-act-mixed_001.jsonl");

    const writeTrace = (filePath: string, entries: Array<{ user: string; assistant: string }>) => {
      const lines = [
        JSON.stringify({ type: "event_msg", payload: { type: "session_meta" } }),
        ...entries.flatMap((e, idx) => [
          JSON.stringify({
            type: "model_msg",
            timestamp: `2026-12-12T12:0${idx}:00Z`,
            origin: [],
            payload: { type: "text", role: "user", text: e.user },
          }),
          JSON.stringify({
            type: "model_msg",
            timestamp: `2026-12-12T12:0${idx}:05Z`,
            origin: [],
            payload: { type: "text", role: "assistant", text: e.assistant },
          }),
        ]),
      ];
      fs.writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
    };

    writeTrace(traceSingle, [
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>周日我想出门看风景，你去逛逛回来跟我分享呀</Message></Input>",
        assistant: "<OS>好耶，周日出门逛逛</OS><Action>好呀，我周日去海边看风景再回来跟你说！</Action>",
      },
    ]);
    writeTrace(traceMixed, [
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊约定明早去买蟹</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里聊聊</Message></Input>",
        assistant: "<OS>回应</OS><Action>哈哈</Action>",
      },
    ]);

    const promptsSeen: string[] = [];
    const extractedPayloads: Array<Parameters<NonNullable<ConstructorParameters<typeof EmaMicroDreamEngine>[0]["onOpenLoopsExtracted"]>>[0]> = [];

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      agentId: "sakana_test",
      sessionId: sid,
      tracePath: sid === "sess-act-single" ? traceSingle : traceMixed,
    });
    fakeClient.complete = async (prompt) => {
      promptsSeen.push(prompt);
      return {
        text: JSON.stringify({
          title: "周日看风景之约",
          summary: "约定周日出门看风景并回来分享见闻。",
          innerOSArc: "满怀期待",
          keyFacts: ["周日出门看风景"],
          openLoops: [
            {
              title: "周日出门看风景",
              summary: "周日出门去海边看风景回来分享",
              loopKind: "action_commitment",
              dayOffset: 1,
              placeHint: "coast",
              actionHint: "看海拍照",
              notifyOnComplete: true,
              dedupKey: "sunday-coast-walk",
            },
          ],
          resolvedLoopIds: [],
        }),
        thinking: "",
        sessionId: "d0-act",
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        d0ExecutionMode: "incremental",
        onOpenLoopsExtracted: (payload) => {
          extractedPayloads.push(payload);
        },
      },
      { client: fakeClient },
    );

    // 1. Mixed-scope batch still blocks openLoops extraction (no cross-channel leak)
    const mixedRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-act-mixed",
      tracePathOverride: traceMixed,
    });
    expect(mixedRes.status).toBe("committed");
    expect(mixedRes.extractedOpenLoops).toBeUndefined();
    expect(extractedPayloads).toHaveLength(0);
    expect(promptsSeen[0]).not.toContain("action_commitment");

    // 2. Urgent coordinator notification fires D0 within <= 4000ms despite 60s d0BatchDelayMs & d0MinBatchTurns=4
    vi.useFakeTimers();
    let d0Completed = false;
    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60_000,
      idleFlushMs: 120_000,
      refreshSessionOnIdle: false,
      onD0: () => {
        d0Completed = true;
      },
    });

    try {
      coordinator.notifyBatchProcessed("sess-act-single", { urgent: true });
      await vi.advanceTimersByTimeAsync(3900);
      expect(d0Completed).toBe(false);

      await vi.advanceTimersByTimeAsync(200);
      await Promise.resolve();
      expect(d0Completed).toBe(true);

      expect(promptsSeen[1]).toContain("action_commitment");
      expect(promptsSeen[1]).toContain("dayOffset");
      expect(extractedPayloads).toHaveLength(1);
      expect(extractedPayloads[0].extracted).toEqual([
        {
          title: "周日出门看风景",
          summary: "周日出门去海边看风景回来分享",
          loopKind: "action_commitment",
          dayOffset: 1,
          placeHint: "coast",
          actionHint: "看海拍照",
          notifyOnComplete: true,
          dedupKey: "sunday-coast-walk",
        },
      ]);
    } finally {
      coordinator.dispose();
    }
  });

  it("filters silent idle_wakeup/defer_elapsed events in parseSessionTraceTurns and marks real proactive outbound cleanly", () => {
    const traceLines = [
      // 1. Real user inbound turn
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:00:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>早呀，今天准备出门</Message></Input>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:00:05Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>记下主人今天出门</OS><Action>早安呀，路上注意安全！</Action>",
        },
      }),
      // 2. Silent idle_wakeup during cooldown_active (no ema world post) -> MUST be dropped
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:15:00Z",
        payload: {
          type: "text",
          role: "user",
          text: [
            "当前本地时间: 2026-12-14 09:15 (周一)",
            "",
            "<Event type=\"idle_wakeup\">",
            "  <World>qqbot</World>",
            "  <Channel>qqbot:c2c:owner</Channel>",
            "  <CanPostProactive>false</CanPostProactive>",
            "  <PolicyReason>cooldown_active</PolicyReason>",
            "  <HoursSinceLastUserMessage>0.2h</HoursSinceLastUserMessage>",
            "</Event>",
            "当前受静默策略限制（原因：cooldown_active，剩余15分钟），本轮不要发群消息，安静记在心里即可。",
          ].join("\n"),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:15:02Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>冷却中，保持静默。</OS>",
        },
      }),
      // 3. Silent defer_elapsed (no ema world post) -> MUST be dropped
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:20:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Event type=\"defer_elapsed\"><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><WaitedSeconds>120</WaitedSeconds></Event>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:20:03Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>不需要插话</OS>",
        },
      }),
      // 4. Proactive idle_wakeup that DOES call ema world post -> MUST be kept as proactive_outbound without PolicyReason noise
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:30:00Z",
        payload: {
          type: "text",
          role: "user",
          text: [
            "当前本地时间: 2026-12-14 11:30 (周一)",
            "",
            "<Event type=\"idle_wakeup\">",
            "  <World>qqbot</World>",
            "  <Channel>qqbot:c2c:owner</Channel>",
            "  <CanPostProactive>true</CanPostProactive>",
            "  <PolicyReason>ok_proactive_window</PolicyReason>",
            "</Event>",
          ].join("\n"),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:30:02Z",
        payload: {
          type: "tool_call",
          name: "exec_command",
          arguments: JSON.stringify({
            cmd: "ema world post /world/qqbot/actions/message.post --channel \"qqbot:c2c:owner\" --proactive --message \"中午啦，记得好好吃午饭哦\"",
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:30:04Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>趁午饭前轻声惦记一下主人</OS>",
        },
      }),
      // 5. Proactive idle_wakeup with ema world post and NO <OS> tag -> uses neutral latentOS, not raw thinking
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T14:00:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Event type=\"idle_wakeup\"><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><PolicyReason>cooldown_active_bypassed_剩余10分钟</PolicyReason></Event>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T14:00:01Z",
        payload: {
          type: "thinking",
          role: "assistant",
          thinking: "Internal tool check PolicyReason cooldown_active",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T14:00:02Z",
        payload: {
          type: "tool_call",
          name: "exec_command",
          arguments: JSON.stringify({
            cmd: "ema world post /world/qqbot/actions/message.post --channel \"qqbot:c2c:owner\" --proactive --message \"下午茶时间到啦\"",
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T14:00:03Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "已发送",
        },
      }),
    ].join("\n");

    const turns = parseSessionTraceTurns(traceLines, {
      sessionId: "sess-idle-filter",
      defaultSender: "主人",
    });

    expect(turns).toHaveLength(3);

    expect(turns[0].turnIndex).toBe(1);
    expect(turns[0].turnSource).toBe("user_inbound");
    expect(turns[0].channel).toBe("qqbot:c2c:owner");
    expect(turns[0].inputText).toBe("早呀，今天准备出门");

    expect(turns[1].turnIndex).toBe(2);
    expect(turns[1].turnSource).toBe("proactive_outbound");
    expect(turns[1].channel).toBe("qqbot:c2c:owner");
    expect(turns[1].inputText).toBe("[自主冒泡 (qqbot:c2c:owner)]");
    expect(turns[1].inputText).not.toContain("PolicyReason");
    expect(turns[1].latentOS).toBe("趁午饭前轻声惦记一下主人");
    expect(turns[1].actionText).toBe("中午啦，记得好好吃午饭哦");

    expect(turns[2].turnIndex).toBe(3);
    expect(turns[2].turnSource).toBe("proactive_outbound");
    expect(turns[2].inputText).toBe("[自主冒泡 (qqbot:c2c:owner)]");
    expect(turns[2].inputText).not.toContain("PolicyReason");
    expect(turns[2].inputText).not.toContain("剩余10分钟");
    expect(turns[2].latentOS).not.toContain("PolicyReason");
    expect(turns[2].latentOS).not.toContain("cooldown_active");
    expect(turns[2].actionText).toBe("下午茶时间到啦");
  });

  it("blocks new openLoops extraction on proactive_outbound-only D0 batches while allowing resolvedLoopIds and updates", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "app_data");
    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const extractedPayloads: Array<
      Parameters<
        NonNullable<ConstructorParameters<typeof EmaMicroDreamEngine>[0]["onOpenLoopsExtracted"]>
      >[0]
    > = [];
    const promptsSeen: string[] = [];

    let mode: "proactive_only" | "empty_proactive" | "user_update" = "proactive_only";
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.readRouteSessionTurns = async (_agentId, sid) => {
      if (mode === "empty_proactive") {
        return {
          sessionId: sid,
          tracePaths: [],
          forkPosition: null,
          turns: [
            {
              turnIndex: 1,
              turnId: "t-empty-1",
              timestamp: "2026-12-14T10:00:00Z",
              sender: "主人",
              channel: "qqbot:c2c:owner",
              inputText: "[自主冒泡 (qqbot:c2c:owner)]",
              latentOS: "",
              actionText: "   ",
              turnSource: "proactive_outbound",
            },
          ],
        };
      }
      if (mode === "proactive_only") {
        return {
          sessionId: sid,
          tracePaths: [],
          forkPosition: null,
          turns: [
            {
              turnIndex: 1,
              turnId: "t-pro-1",
              timestamp: "2026-12-14T11:30:00Z",
              sender: "主人",
              channel: "qqbot:c2c:owner",
              inputText: "[自主冒泡 (qqbot:c2c:owner)]",
              latentOS: "按约定去问候一下主人午饭",
              actionText: "中午啦，记得按时吃饭哦～",
              turnSource: "proactive_outbound",
            },
          ],
        };
      }
      return {
        sessionId: sid,
        tracePaths: [],
        forkPosition: null,
        turns: [
          {
            turnIndex: 1,
            turnId: "t-usr-1",
            timestamp: "2026-12-14T15:00:00Z",
            sender: "主人",
            channel: "qqbot:c2c:owner",
            inputText: "我改到晚上七点再去看电影啦",
            latentOS: "记下时间改到了晚上七点",
            actionText: "好呀，那晚上七点出门前我再提醒你～",
            turnSource: "user_inbound",
          },
        ],
      };
    };

    fakeClient.complete = async (prompt) => {
      promptsSeen.push(prompt);
      if (mode === "proactive_only") {
        return {
          text: JSON.stringify({
            title: "午饭问候冒泡",
            summary: "中午主动问候主人按时吃饭。",
            innerOSArc: "温柔惦记",
            keyFacts: ["主动问候午饭"],
            // Even if model tries to self-replicate openLoops on proactive-only batch, engine MUST block them!
            openLoops: [
              { title: "自我复制待办", summary: "不该在纯主动冒泡时创建新待办", dueInMinutes: 30 },
            ],
            resolvedLoopIds: ["loop-lunch-1"],
          }),
          thinking: "",
          sessionId: "d0-pro",
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "看电影时间微调",
          summary: "主人把看电影的时间改到了晚上七点。",
          innerOSArc: "记下新的时间",
          keyFacts: ["看电影改到晚上七点"],
          openLoops: [],
          updates: [
            { loopId: "loop-movie-1", summary: "改为晚上七点去看电影", dueInMinutes: 180 },
            { loopId: "loop-nonexistent", summary: "不在当前作用域的id必须被过滤", dueInMinutes: 60 },
          ],
          resolvedLoopIds: [],
        }),
        thinking: "",
        sessionId: "d0-upd",
        metrics: emptyMetrics(),
      };
    };

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        d0ExecutionMode: "incremental",
        getOpenLoopsForScope: () => [
          { id: "loop-lunch-1", title: "午饭关怀", summary: "中午问候主人吃饭" },
          { id: "loop-movie-1", title: "看电影", summary: "下午去看电影" },
        ],
        onOpenLoopsExtracted: (payload) => {
          extractedPayloads.push(payload);
        },
      },
      { client: fakeClient },
    );

    // 1. Defensive skip on empty proactive_outbound without actionText
    mode = "empty_proactive";
    const emptyRes = await engine.runMicroDreamD0(state, { routeSessionId: "sess-empty-pro" });
    expect(emptyRes.status).toBe("no_work");
    expect(emptyRes.skipped).toBe(true);
    expect(promptsSeen).toHaveLength(0);

    // 2. Proactive-outbound-only batch: blocks new openLoops, allows resolvedLoopIds
    mode = "proactive_only";
    const proRes = await engine.runMicroDreamD0(state, { routeSessionId: "sess-pro-only" });
    expect(proRes.status).toBe("committed");
    expect(proRes.extractedOpenLoops).toBeUndefined();
    expect(proRes.resolvedLoopIds).toEqual(["loop-lunch-1"]);
    expect(extractedPayloads).toHaveLength(1);
    expect(extractedPayloads[0].extracted).toEqual([]);
    expect(extractedPayloads[0].resolvedLoopIds).toEqual(["loop-lunch-1"]);
    expect(promptsSeen[0]).toContain("严禁在 openLoops 里重复再写一条");

    // 3. User-inbound batch returning updates: validates loopId against existingOpenLoops and forwards to onOpenLoopsExtracted
    mode = "user_update";
    const updRes = await engine.runMicroDreamD0(state, { routeSessionId: "sess-user-upd" });
    expect(updRes.status).toBe("committed");
    expect(updRes.updatedOpenLoops).toEqual([
      { loopId: "loop-movie-1", summary: "改为晚上七点去看电影", dueInMinutes: 180 },
    ]);
    expect(extractedPayloads).toHaveLength(2);
    expect(extractedPayloads[1].extracted).toEqual([]);
    expect(extractedPayloads[1].updates).toEqual([
      { loopId: "loop-movie-1", summary: "改为晚上七点去看电影", dueInMinutes: 180 },
    ]);
  });

  it("P1-1: preserves traceOrdinal across filtered silent idle_wakeup turns so legacy sessionTurnCursors never drop subsequent real user turns", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "app_data");
    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const tracePath = path.join(tmp, "legacy-session.jsonl");
    const sid = "sess-legacy-cursor";

    // Legacy trace before upgrade: 2 real turns + 2 silent idle_wakeup turns = 4 committed turns,
    // so legacy D0 recorded sessionTurnCursors[sid] = 4.
    const lines = [
      // Turn 1 (real user)
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T08:00:00Z",
        payload: { type: "text", role: "user", text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>早上好</Message></Input>" },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T08:00:05Z",
        payload: { type: "text", role: "assistant", text: "<OS>早安问候</OS><Action>早安呀主人！</Action>" },
      }),
      // Turn 2 (silent idle_wakeup)
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T08:30:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Event type=\"idle_wakeup\"><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><PolicyReason>cooldown_active</PolicyReason></Event>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T08:30:02Z",
        payload: { type: "text", role: "assistant", text: "<OS>冷却中保持静默</OS>" },
      }),
      // Turn 3 (real user)
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:00:00Z",
        payload: { type: "text", role: "user", text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我去买杯咖啡</Message></Input>" },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:00:05Z",
        payload: { type: "text", role: "assistant", text: "<OS>主人去买咖啡</OS><Action>慢走呀，喝点热的～</Action>" },
      }),
      // Turn 4 (silent idle_wakeup)
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:15:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Event type=\"idle_wakeup\"><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><PolicyReason>cooldown_active</PolicyReason></Event>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T09:15:02Z",
        payload: { type: "text", role: "assistant", text: "<OS>还在冷却期</OS>" },
      }),
      // Turn 5 (NEW real user message after upgrade)
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T10:00:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>周日我想去海边看日落，回来给你带照片</Message></Input>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T10:00:06Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>记下周日海边看日落</OS><Action>好呀！周日海边风大记得带外套，回来给我看看照片～</Action>",
        },
      }),
    ];
    fs.writeFileSync(tracePath, lines.join("\n") + "\n", "utf8");

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });
    state.sessionTurnCursors[sid] = 4;
    saveCognitiveState(statePath, state);

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://127.0.0.1:19999", token: "t" });
    fakeClient.complete = async () => ({
      text: JSON.stringify({
        title: "周日海边看日落约定",
        summary: "主人说周日想去海边看日落并回来分享照片，我叮嘱主人带外套。",
        innerOSArc: "满心期待主人的日落照片",
        keyFacts: ["周日去海边看日落", "约定回来分享照片"],
      }),
      thinking: "",
      sessionId: "d0-p1-1",
      metrics: emptyMetrics(),
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        d0ExecutionMode: "incremental",
      },
      { client: fakeClient },
    );

    const res = await engine.runMicroDreamD0(state, {
      routeSessionId: sid,
      tracePathOverride: tracePath,
    });

    expect(res.status).toBe("committed");
    expect(res.archivedTurnsCount).toBe(1);
    expect(res.newSceneItem?.summary).toContain("海边看日落");
    expect(res.newSceneItem?.sceneId).toMatch(/_5_5$/);
    expect(state.sessionTurnCursors[sid]).toBe(5);

    const archived = readColdArchiveRecords(archiveDbPath);
    expect(archived).toHaveLength(1);
    expect(archived[0].items).toHaveLength(1);
    expect(archived[0].items[0].inputText).toContain("周日我想去海边看日落");
  });

  it("P2-3: parseSessionTraceTurns discards failed ema world post tool calls based on tool_call_output", () => {
    const traceLines = [
      // 1. idle_wakeup with failed ema world post (403 / Error:) -> must NOT be counted as proactive_outbound
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T10:00:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Event type=\"idle_wakeup\"><World>qqbot</World><Channel>qqbot:c2c:owner</Channel></Event>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T10:00:01Z",
        payload: {
          type: "tool_call",
          call_id: "call_fail_403",
          name: "exec_command",
          arguments: JSON.stringify({
            command: "ema world post /world/qqbot/actions/message.post --channel \"qqbot:c2c:owner\" --message \"这条应该发送失败\"",
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T10:00:02Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_fail_403",
          output: "Error: HTTP 403 Forbidden - ACTOR_DISABLED_FAIL_CLOSED",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T10:00:03Z",
        payload: { type: "text", role: "assistant", text: "<OS>被拦住了，保持静默</OS>" },
      }),
      // 2. idle_wakeup with one failed post (ok:false) and one succeeded post -> keeps only succeeded message
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:00:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Event type=\"idle_wakeup\"><World>qqbot</World><Channel>qqbot:c2c:owner</Channel></Event>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:00:01Z",
        payload: {
          type: "tool_call",
          call_id: "call_fail_json",
          name: "exec_command",
          arguments: JSON.stringify({
            cmd: "ema world post /world/qqbot/actions/message.post --channel \"qqbot:c2c:owner\" --message \"失败的那条\"",
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:00:02Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_fail_json",
          output: JSON.stringify({ ok: false, error: "KILL_SWITCH_ACTIVE" }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:00:03Z",
        payload: {
          type: "tool_call",
          call_id: "call_ok_1",
          name: "exec_command",
          arguments: JSON.stringify({
            cmd: "ema world post /world/qqbot/actions/message.post --channel \"qqbot:c2c:owner\" --message \"午安呀，记得吃午饭\"",
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:00:04Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_ok_1",
          output: JSON.stringify({ ok: true, id: "msg-ok-1" }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:00:05Z",
        payload: { type: "text", role: "assistant", text: "<OS>顺利送出午安问候</OS>" },
      }),
      // 3. Real user turn after failed + ok internal turns -> traceOrdinal advances to 3
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:05:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>吃过啦</Message></Input>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-14T11:05:03Z",
        payload: { type: "text", role: "assistant", text: "<OS>开心</OS><Action>真棒！</Action>" },
      }),
    ].join("\n");

    const turns = parseSessionTraceTurns(traceLines, {
      sessionId: "sess-failed-post",
      defaultSender: "主人",
    });

    expect(turns).toHaveLength(2);
    expect(turns[0].turnIndex).toBe(1);
    expect(turns[0].traceOrdinal).toBe(2);
    expect(turns[0].turnSource).toBe("proactive_outbound");
    expect(turns[0].actionText).toBe("午安呀，记得吃午饭");
    expect(turns[0].actionText).not.toContain("失败的那条");
    expect(turns[0].actionText).not.toContain("应该发送失败");

    expect(turns[1].turnIndex).toBe(2);
    expect(turns[1].traceOrdinal).toBe(3);
    expect(turns[1].turnSource).toBe("user_inbound");
    expect(turns[1].inputText).toBe("吃过啦");
  });

  it("P1-2: remediateDuplicateOpenLoopsAndNoiseMemory defaults to dryRun, cleans only unrolled noise L0 and duplicate care loops, and is idempotent", () => {
    const tmp = mkTmpDir();
    const statePath = path.join(tmp, "cognitive-state.json");
    const activitiesDbPath = path.join(tmp, "activities.sqlite");
    const baseMs = Date.parse("2026-12-14T10:00:00Z");

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });
    state.sessionTurnCursors["sess-keep"] = 42;
    state.personality.speechStyleRules = ["保持温柔自然"];
    state.l1MemoryIndex = [
      {
        epochId: "epoch_001",
        order: 1,
        title: "初冬相伴",
        timeSpan: "2026-12-01..2026-12-07",
        sourceSceneIds: ["scene_rolled_noise_like"],
        summary: "已上卷的阶段记忆",
        emotionalEvolutionArc: "温暖熟悉",
        consolidatedKeyFacts: ["喜欢热奶茶"],
      },
    ];
    state.memoryIndex = [
      // Rolled-up L0 (even with noise words, must NEVER be touched!)
      {
        sceneId: "scene_rolled_noise_like",
        order: 1,
        chapter: "live_runtime",
        title: "静默期记录",
        setting: "2026-12-07 · qqbot:c2c:owner",
        summary: "已上卷历史里的空闲唤醒静默期记录",
        innerOSArc: "安静等待",
        keyFacts: ["cooldown_active"],
        rolledUpIntoEpochId: "epoch_001",
      },
      // Real user interaction L0 (must be kept!)
      {
        sceneId: "scene_real_interaction",
        order: 2,
        chapter: "live_runtime",
        title: "聊起热可可",
        setting: "2026-12-14 · qqbot:c2c:owner",
        summary: "主人说今天加班有点冷，我提醒他喝杯热可可。",
        innerOSArc: "心疼想照顾主人",
        keyFacts: ["主人说冷", "喝热可可"],
      },
      // action_commitment L0 (must be kept!)
      {
        sceneId: "scene_commitment",
        order: 3,
        chapter: "live_runtime",
        title: "周日海边拍景约定",
        setting: "2026-12-14 · qqbot:c2c:owner",
        summary: "主人约定周日去海边拍景，答应回来分享给我。",
        innerOSArc: "满心期待",
        keyFacts: ["约定周日海边拍景", "action_commitment"],
      },
      // Noise L0 #1
      {
        sceneId: "scene_noise_1",
        order: 4,
        chapter: "live_runtime",
        title: "静默清晨等待",
        setting: "2026-12-14 · qqbot:c2c:owner",
        summary: "空闲唤醒触发，但处于静默期且冷却剩余 15 分钟，不能主动发消息。",
        innerOSArc: "安静记在心里",
        keyFacts: ["cooldown_active", "不能主动发消息"],
      },
      // Noise L0 #2
      {
        sceneId: "scene_noise_2",
        order: 5,
        chapter: "live_runtime",
        title: "冷却中无法出声",
        setting: "2026-12-14 · qqbot:c2c:owner",
        summary: "再次空闲唤醒被静默拦住，冷却中无法出声。",
        innerOSArc: "默默等待",
        keyFacts: ["静默中"],
      },
    ];
    saveCognitiveState(statePath, state);
    const rawStateBefore = fs.readFileSync(statePath, "utf8");

    const seedStore = new EmaActivityStore(activitiesDbPath);
    seedStore.upsertOpenLoop({
      world: "qqbot",
      channelId: "qqbot:c2c:owner",
      scope: "qqbot:c2c:owner",
      title: "喝水提醒",
      summary: "提醒主人喝温水",
      sourceRef: "archive://L0/care1",
      nowMs: baseMs - 20_000,
    });
    seedStore.upsertOpenLoop({
      world: "qqbot",
      channelId: "qqbot:c2c:owner",
      scope: "qqbot:c2c:owner",
      title: "喝水提醒",
      summary: "记得提醒主人多喝温水",
      sourceRef: "archive://L0/care2",
      nowMs: baseMs - 10_000,
    });
    const commitment = seedStore.upsertOpenLoop({
      world: "qqbot",
      channelId: "qqbot:c2c:owner",
      scope: "qqbot:c2c:owner",
      title: "周日海边拍景",
      summary: "周日去海边拍景回来分享",
      sourceRef: "archive://L0/commitment1",
      loopKind: "action_commitment",
      notifyOnComplete: true,
      nowMs: baseMs - 5_000,
    });
    seedStore.dispose();

    // 1. Default dryRun: true -> zero writes!
    const dryReport = remediateDuplicateOpenLoopsAndNoiseMemory({
      activitiesDbPath,
      statePath,
      nowMs: baseMs,
    });
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.memory.dryRun).toBe(true);
    expect(dryReport.memory.removedCount).toBe(2);
    expect(dryReport.memory.removedSceneIds).toEqual(["scene_noise_1", "scene_noise_2"]);
    expect(dryReport.memory.preservedRolledUpCount).toBe(1);
    expect(dryReport.memory.preservedL1Count).toBe(1);
    expect(dryReport.openLoops.dryRun).toBe(true);
    expect(dryReport.openLoops.expiredCount).toBe(1);
    expect(dryReport.openLoops.preservedCommitmentIds).toContain(commitment.id);
    expect(fs.readFileSync(statePath, "utf8")).toBe(rawStateBefore);

    // 2. Apply dryRun: false -> removes only noise L0 & duplicate care loop
    const applyReport = remediateDuplicateOpenLoopsAndNoiseMemory({
      activitiesDbPath,
      statePath,
      dryRun: false,
      nowMs: baseMs,
    });
    expect(applyReport.dryRun).toBe(false);
    expect(applyReport.memory.removedCount).toBe(2);
    expect(applyReport.memory.removedSceneIds).toEqual(["scene_noise_1", "scene_noise_2"]);
    expect(applyReport.openLoops.expiredCount).toBe(1);

    const afterState = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(afterState.memoryIndex.map((m: any) => m.sceneId)).toEqual([
      "scene_rolled_noise_like",
      "scene_real_interaction",
      "scene_commitment",
    ]);
    expect(afterState.l1MemoryIndex).toHaveLength(1);
    expect(afterState.sessionTurnCursors["sess-keep"]).toBe(42);
    expect(afterState.personality.speechStyleRules).toEqual(["保持温柔自然"]);

    // 3. Re-run -> strictly idempotent (0 changes)
    const rerunReport = remediateDuplicateOpenLoopsAndNoiseMemory({
      activitiesDbPath,
      statePath,
      dryRun: false,
      nowMs: baseMs + 1000,
    });
    expect(rerunReport.memory.removedCount).toBe(0);
    expect(rerunReport.memory.removedSceneIds).toEqual([]);
    expect(rerunReport.openLoops.expiredCount).toBe(0);
    expect(remediateNoiseMemoryIndex({ statePath, dryRun: true }).removedCount).toBe(0);
  });
  it("selectRelevantMemories recalls recent 3 unrolled L0 + keyword-matched early L0 and L1 while filtering cooldown noise", () => {
    const memoryIndex = Array.from({ length: 15 }, (_, idx) => {
      const n = idx + 1;
      if (n === 2) {
        return {
          sceneId: "scene_02",
          order: 2,
          chapter: "live_runtime",
          title: "冬日雪山滑雪计划",
          setting: "2026-11-20 · qqbot:c2c:owner",
          summary: "聊起今年冬天想一起去北坡雪山滑雪，说好提前练好平衡感。",
          innerOSArc: "满心期待一起去看雪",
          keyFacts: ["想去雪山滑雪", "练好平衡感"],
          rolledUpIntoEpochId: "epoch_01",
        };
      }
      if (n === 13) {
        return {
          sceneId: "scene_13_noise",
          order: 13,
          chapter: "live_runtime",
          title: "静默冷却日志",
          setting: "2026-12-13 · qqbot:c2c:owner",
          summary: "cooldown_active 触发，剩余 12 分钟，被静默拦住未能主动发消息，哪怕提了雪山也不该召回。",
          innerOSArc: "等待冷却结束",
          keyFacts: ["cooldown_active", "静默拦住", "雪山"],
        };
      }
      return {
        sceneId: `scene_${String(n).padStart(2, "0")}`,
        order: n,
        chapter: "live_runtime",
        title: `日常片段 ${n}`,
        setting: "2026-12-10 · qqbot:c2c:owner",
        summary: `第 ${n} 次一起散步喝热茶聊家常。`,
        innerOSArc: "平静温暖",
        keyFacts: [`片段${n}`],
        ...(n <= 6 ? { rolledUpIntoEpochId: "epoch_01" } : {}),
      };
    });

    const l1MemoryIndex = [
      {
        epochId: "epoch_01",
        order: 1,
        title: "海边灯塔约定",
        timeSpan: "2026-11-01..2026-11-30",
        sourceSceneIds: ["scene_01", "scene_02"],
        summary: "在海边散步时立下灯塔约定，说好晴天要再去一次看日落。",
        emotionalEvolutionArc: "从试探变得笃定",
        consolidatedKeyFacts: ["灯塔约定", "晴天去看日落"],
      },
      {
        epochId: "epoch_02",
        order: 2,
        title: "平凡冬日日常",
        timeSpan: "2026-12-01..2026-12-10",
        sourceSceneIds: ["scene_03", "scene_04", "scene_05", "scene_06"],
        summary: "一起做晚饭和听音乐的平淡日子。",
        emotionalEvolutionArc: "安稳陪伴",
        consolidatedKeyFacts: ["听民谣"],
      },
    ];

    const softThreads = [
      { topic: "雪山缆车攻略", context: "之前查过北坡雪山滑雪缆车票价" },
      { topic: "冷却统计", context: "cooldown_active 剩余 5 分钟静默拦住" },
      { topic: "热可可配方", context: "加一点肉桂粉更好喝" },
      { topic: "晚安歌单", context: "睡前循环的钢琴曲" },
      { topic: "阳台的绿萝", context: "最近新长了两片叶子" },
    ];

    const commonGround = {
      explored: [
        { dimension: "户外愿望", summary: "很想一起去雪山滑雪和看灯塔约定", updatedAt: "2026-11-20T10:00:00Z" },
        { dimension: "系统噪音", summary: "剩余 8 分钟 静默拦住", updatedAt: "2026-12-01T10:00:00Z" },
        { dimension: "饮食偏好", summary: "冬天喜欢热可可", updatedAt: "2026-12-05T10:00:00Z" },
        { dimension: "音乐品味", summary: "喜欢安静的钢琴曲", updatedAt: "2026-12-08T10:00:00Z" },
        { dimension: "作息习惯", summary: "晚上十一点半前准备睡觉", updatedAt: "2026-12-12T10:00:00Z" },
      ],
      openDimensions: ["喜欢的电影"],
    };

    const selected = selectRelevantMemories({
      memoryIndex,
      l1MemoryIndex,
      softThreads,
      commonGround,
      queryText: "周末想去雪山滑雪，还记得灯塔约定吗？",
      maxMemories: 6,
    });

    const ids = selected.memories.map((m) => m.id);
    // Recent 3 unrolled L0 (scene_13_noise is skipped, so 12, 14, 15)
    expect(ids).toContain("scene_12");
    expect(ids).toContain("scene_14");
    expect(ids).toContain("scene_15");
    // Early keyword-matched L0 (scene_02) and L1 (epoch_01) are recalled beyond last 3
    expect(ids).toContain("scene_02");
    expect(ids).toContain("epoch_01");
    // Noise entry never enters results even though it contains keyword "雪山"
    expect(ids).not.toContain("scene_13_noise");
    expect(selected.memories.length).toBeLessThanOrEqual(6);

    const earlyHit = selected.memories.find((m) => m.id === "scene_02");
    const epochHit = selected.memories.find((m) => m.id === "epoch_01");
    expect(earlyHit?.level).toBe("L0");
    expect(earlyHit?.score).toBeGreaterThan(0);
    expect(epochHit?.level).toBe("L1");
    expect(epochHit?.score).toBeGreaterThan(0);

    // softThreads & commonGround capped at 3, keep keyword-relevant + recent, and drop noise
    expect(selected.threads).toHaveLength(3);
    expect(selected.threads.some((t) => t.topic === "雪山缆车攻略")).toBe(true);
    expect(selected.threads.some((t) => t.topic === "冷却统计")).toBe(false);

    expect(selected.commonGround).toHaveLength(3);
    expect(selected.commonGround.some((g) => g.dimension === "户外愿望")).toBe(true);
    expect(selected.commonGround.some((g) => g.dimension === "系统噪音")).toBe(false);
  });

  it("buildWorldAgentTurnPrompt injects escaped <TimeGapContext> before <Input> and stays unchanged when omitted", () => {
    const batch = [
      {
        world: "qqbot",
        partId: "c2c-owner",
        sender: { id: "owner", name: "主人" },
        text: "早上好呀",
        timestamp: Date.UTC(2026, 11, 14, 9, 0, 0),
      },
    ];
    const nowMs = Date.UTC(2026, 11, 14, 9, 5, 0);

    const baseline = buildWorldAgentTurnPrompt(batch, nowMs, "http://127.0.0.1:3000", {
      personaId: "atori",
    });
    expect(baseline).not.toContain("<TimeGapContext>");

    const withGap = buildWorldAgentTurnPrompt(batch, nowMs, "http://127.0.0.1:3000", {
      personaId: "atori",
      timeGapContext: "距离上次对话已过去 14 小时（跨过了一晚）<note>",
    });
    const gapIdx = withGap.indexOf("<TimeGapContext>");
    const inputIdx = withGap.indexOf("<Input>");
    expect(gapIdx).toBeGreaterThan(0);
    expect(inputIdx).toBeGreaterThan(gapIdx);
    expect(withGap).toContain("<TimeGapContext>\n距离上次对话已过去 14 小时（跨过了一晚）&lt;note&gt;\n</TimeGapContext>");
  });

  it("buildWorldIdleWakeupPrompt includes anti-fabrication reality constraints against ungrounded trips", () => {
    const prompt = buildWorldIdleWakeupPrompt(
      {
        targetWorld: "qqbot",
        targetChannelId: "c2c-owner",
        targetScope: "qqbot:c2c:owner",
        hoursSinceLastUserMessage: 3.2,
        canPostProactive: true,
        policyReason: "ok",
      },
      Date.UTC(2026, 11, 14, 15, 0, 0),
      "http://127.0.0.1:3000",
      "atori",
    );

    expect(prompt).toContain("<KernelRealityManifest>");
    expect(prompt).toContain("<TodayEvents>");
    expect(prompt).toMatch(/不得.*编造|严禁编造/);
    expect(prompt).toContain("打算去/之前聊过");
    expect(prompt).toContain("今天真去了");
  });

  it("maxSection7L0Count caps rendered unrolled L0 in AGENTS.md ## 7. while keeping pre-Section-7 prefix byte-identical and preserving full memoryIndex", () => {
    const personality = createInitialPersonalityTemplate({
      name: "亚托莉",
      protagonistName: "夏生",
    });
    const l1MemoryIndex = [
      {
        epochId: "epoch_01",
        order: 1,
        title: "夏初海边初遇",
        timeSpan: "2026-11-01..2026-11-10",
        sourceSceneIds: ["scene_01", "scene_02"],
        summary: "在海边打捞与灯塔散步的初遇记忆。",
        emotionalEvolutionArc: "从好奇到安心",
        consolidatedKeyFacts: ["海边灯塔约定"],
      },
    ];
    const memoryIndex = Array.from({ length: 8 }, (_, idx) => {
      const n = idx + 1;
      const id = `scene_${String(n).padStart(2, "0")}`;
      return {
        sceneId: id,
        order: n,
        chapter: "live_runtime",
        title: `场景标题_${n}`,
        setting: "2026-12-10 · qqbot:c2c:owner",
        summary: `第 ${n} 幕独一无二的场景摘要_KEY_${n}`,
        innerOSArc: `内心独白_${n}`,
        keyFacts: [`事实_${n}`],
        ...(n <= 2 ? { rolledUpIntoEpochId: "epoch_01" } : {}),
      };
    });

    const fullMd = renderCompanionAgentsMd(personality, memoryIndex, {
      protagonistName: "夏生",
      l1MemoryIndex,
    });
    const cappedMd = renderCompanionAgentsMd(personality, memoryIndex, {
      protagonistName: "夏生",
      l1MemoryIndex,
      maxSection7L0Count: 2,
    });

    // 1. Pre-Section-7 prefix stays byte-for-byte identical
    expect(cappedMd.slice(0, cappedMd.indexOf("## 7."))).toBe(
      fullMd.slice(0, fullMd.indexOf("## 7.")),
    );

    // 2. Full render without cap preserves all 6 unrolled L0 scenes
    for (let n = 3; n <= 8; n++) {
      expect(fullMd).toContain(`scene_${String(n).padStart(2, "0")}`);
    }

    // 3. Capped render preserves L1 + only latest 2 unrolled L0 (scene_07, scene_08)
    expect(cappedMd).toContain("epoch_01");
    expect(cappedMd).toContain("scene_07");
    expect(cappedMd).toContain("scene_08");
    expect(cappedMd).not.toContain("scene_03");
    expect(cappedMd).not.toContain("scene_04");
    expect(cappedMd).not.toContain("scene_05");
    expect(cappedMd).not.toContain("scene_06");

    // 4. Section 7 heading notes total scene count and guides <RecentMemory> / ema memory read
    const sec7Heading = cappedMd.split("\n").find((l) => l.startsWith("## 7.")) || "";
    expect(sec7Heading).toContain("8");
    expect(sec7Heading).toContain("<RecentMemory>");
    expect(sec7Heading).toContain("ema memory read");

    // 5. EmaMicroDreamEngine forwards maxSection7L0Count to syncCompanionAgentState without mutating state.memoryIndex
    const dir = mkTmpDir();
    const appDataDir = path.join(dir, "app-data");
    const statePath = path.join(dir, "cognitive-state.json");
    const archiveDbPath = path.join(dir, "cold-archive.sqlite");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "atori",
      companionName: "亚托莉",
      protagonistName: "夏生",
    });
    state.personality = personality;
    state.l1MemoryIndex = l1MemoryIndex;
    state.memoryIndex = memoryIndex.map((m) => ({ ...m }));
    saveCognitiveState(statePath, state);

    const engineFull = new EmaMicroDreamEngine({
      targetCharacter: "亚托莉",
      protagonistCharacter: "夏生",
      companionAgentId: "atori",
      archiveDbPath,
      statePath,
      appDataDir,
    });
    engineFull.syncAgentsMd(state);
    const diskFull = fs.readFileSync(
      path.join(appDataDir, "agents", "atori", "agent_state", "AGENTS.md"),
      "utf8",
    );

    const engineCapped = new EmaMicroDreamEngine({
      targetCharacter: "亚托莉",
      protagonistCharacter: "夏生",
      companionAgentId: "atori",
      archiveDbPath,
      statePath,
      appDataDir,
      maxSection7L0Count: 2,
    });
    engineCapped.syncAgentsMd(state);
    const diskCapped = fs.readFileSync(
      path.join(appDataDir, "agents", "atori", "agent_state", "AGENTS.md"),
      "utf8",
    );

    expect(diskCapped.slice(0, diskCapped.indexOf("## 7."))).toBe(
      diskFull.slice(0, diskFull.indexOf("## 7.")),
    );
    expect(diskCapped).toContain("epoch_01");
    expect(diskCapped).toContain("scene_07");
    expect(diskCapped).toContain("scene_08");
    expect(diskCapped).not.toContain("scene_03");
    expect(diskCapped).not.toContain("scene_06");
    expect(state.memoryIndex).toHaveLength(8);

    // maxSection7L0Count: 0 cleanly hides all unrolled L0 entries while keeping L1 & header intact
    const engineZero = new EmaMicroDreamEngine({
      targetCharacter: "亚托莉",
      protagonistCharacter: "夏生",
      companionAgentId: "atori",
      archiveDbPath,
      statePath,
      appDataDir,
      maxSection7L0Count: 0,
    });
    engineZero.syncAgentsMd(state);
    const diskZero = fs.readFileSync(
      path.join(appDataDir, "agents", "atori", "agent_state", "AGENTS.md"),
      "utf8",
    );
    expect(diskZero).toContain("epoch_01");
    expect(diskZero).not.toContain("scene_07");
    expect(diskZero).not.toContain("scene_08");
  });

  it("S5 A02: buildWorldAgentTurnPrompt injects ema world kernel rules, wish-vs-immediate-action distinction, and KnownWorldPlaces boundary", () => {
    const batch = [
      {
        world: "qqbot",
        partId: "c2c-owner",
        sender: { id: "owner", name: "主人" },
        text: "去阳台看看吧",
        timestamp: Date.UTC(2026, 11, 15, 10, 0, 0),
      },
    ];
    const prompt = buildWorldAgentTurnPrompt(
      batch,
      Date.UTC(2026, 11, 15, 10, 1, 0),
      "http://127.0.0.1:3000",
      { personaId: "atori" },
    );

    expect(prompt).toContain("ema world kernel status");
    expect(prompt).toContain("ema world kernel move");
    expect(prompt).toContain("ema world kernel interact");
    expect(prompt).toContain("factToken");
    expect(prompt).toContain("<KnownWorldPlaces>");
    expect(prompt).toContain("只聊聊/愿望");
    expect(prompt).toContain("决定此刻立即去做");
    expect(prompt).toContain("菜市场");
  });

  it("S5 A04: D0 distinguishes wishes from grounded commitments, rejects ungrounded salmon action_commitment, and preserves structured commitmentSpec", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "app_data");
    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "ema_formal_atori",
      companionName: "亚托莉",
      protagonistName: "夏生",
    });

    const promptsSeen: string[] = [];
    const extractedPayloads: Array<
      Parameters<
        NonNullable<ConstructorParameters<typeof EmaMicroDreamEngine>[0]["onOpenLoopsExtracted"]>
      >[0]
    > = [];
    let scenario: "salmon_wish" | "grounded_book" = "salmon_wish";

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.readRouteSessionTurns = async (_agentId, sid) => {
      if (scenario === "salmon_wish") {
        return {
          sessionId: sid,
          turns: [
            {
              turnIndex: 1,
              traceOrdinal: 1,
              turnId: "t-salmon-1",
              timestamp: "2026-12-15T04:00:00Z",
              sender: "夏生",
              channel: "qqbot:c2c:owner",
              inputText: "今晚好想吃三文鱼啊",
              latentOS: "记下夏生想吃三文鱼的愿望",
              actionText: "我也很想尝尝，可惜还不知道镇上哪里能买到三文鱼。",
              turnSource: "user_inbound",
            },
          ],
        };
      }
      return {
        sessionId: sid,
        turns: [
          {
            turnIndex: 2,
            traceOrdinal: 2,
            turnId: "t-book-2",
            timestamp: "2026-12-15T05:00:00Z",
            sender: "夏生",
            channel: "qqbot:c2c:owner",
            inputText: "下午把短篇书带去阳台读吧",
            latentOS: "记下带短篇书去阳台读的约定",
            actionText: "好呀，下午我们就去阳台读那本短篇书。",
            turnSource: "user_inbound",
          },
        ],
      };
    };

    fakeClient.complete = async (prompt) => {
      promptsSeen.push(prompt);
      if (scenario === "salmon_wish") {
        return {
          text: JSON.stringify({
            title: "聊起想吃三文鱼",
            summary: "夏生随口聊起今晚想吃三文鱼，但目前不知道哪里能买。",
            innerOSArc: "记下愿望但保持坦诚",
            keyFacts: ["聊起想吃三文鱼（仅对话愿望）"],
            // Even if model mistakenly tries to emit an action_commitment for a wish / fictional market, D0 must drop it!
            openLoops: [
              {
                title: "去菜市场买三文鱼",
                summary: "好想吃三文鱼，去菜市场买回来",
                loopKind: "action_commitment",
                dayOffset: 0,
                placeHint: "菜市场",
                actionHint: "买三文鱼",
                commitmentSpec: {
                  obligationKind: "acquire",
                  targetLocationId: "菜市场",
                  targetItemId: "item:salmon",
                  requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
                },
              },
            ],
            softThreads: [{ topic: "想吃三文鱼", context: "夏生说今晚有点想吃三文鱼" }],
            resolvedLoopIds: [],
          }),
          thinking: "",
          sessionId: "d0-s5-a04",
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "阳台读短篇书约定",
          summary: "约定下午把短篇书带到阳台去读。",
          innerOSArc: "期待午后阳光下读书",
          keyFacts: ["约定下午在阳台读短篇书"],
          openLoops: [
            {
              title: "去阳台读短篇书",
              summary: "下午把短篇书带去阳台阅读",
              loopKind: "action_commitment",
              dayOffset: 0,
              placeHint: "balcony",
              actionHint: "阳台读短篇书",
              notifyOnComplete: true,
              dedupKey: "balcony-read-book",
              commitmentSpec: {
                obligationKind: "use_read",
                requiredActionId: "use:read:item:short-story-book",
                targetLocationId: "balcony",
                targetItemId: "item:short-story-book",
                requiredEffects: [
                  { kind: "moved_to", targetId: "balcony", locationId: "balcony" },
                  { kind: "item_used", itemId: "item:short-story-book", locationId: "balcony" },
                ],
              },
            },
          ],
          resolvedLoopIds: [],
        }),
        thinking: "",
        sessionId: "d0-s5-a04-2",
        metrics: emptyMetrics(),
      };
    };

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "亚托莉",
        protagonistCharacter: "夏生",
        companionAgentId: "ema_formal_atori",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        d0ExecutionMode: "incremental",
        onOpenLoopsExtracted: (payload) => {
          extractedPayloads.push(payload);
        },
      },
      { client: fakeClient },
    );

    // 1. Wish / ungrounded venue: D0 preserves memory summary & softThreads, rejects action_commitment
    scenario = "salmon_wish";
    const wishRes = await engine.runMicroDreamD0(state, { routeSessionId: "sess-s5-wish" });
    expect(wishRes.status).toBe("committed");
    expect(wishRes.newSceneItem?.summary).toContain("想吃三文鱼");
    expect(wishRes.extractedOpenLoops).toBeUndefined();
    expect(extractedPayloads).toHaveLength(0);
    expect(state.softThreads?.some((t) => t.topic === "想吃三文鱼")).toBe(true);
    expect(promptsSeen[0]).toContain("聊过/表达愿望");
    expect(promptsSeen[0]).toContain("commitmentSpec");
    expect(promptsSeen[0]).not.toContain("明早去买蟹");

    // 2. Grounded commitment: D0 attaches structured commitmentSpec & verified_spec status
    scenario = "grounded_book";
    const bookRes = await engine.runMicroDreamD0(state, { routeSessionId: "sess-s5-book" });
    expect(bookRes.status).toBe("committed");
    expect(bookRes.extractedOpenLoops).toHaveLength(1);
    const loop = bookRes.extractedOpenLoops![0]!;
    expect(loop.loopKind).toBe("action_commitment");
    expect(loop.verificationStatus).toBe("verified_spec");
    expect(loop.sourceTurnId).toBe("t-book-2");
    expect(loop.commitmentSpec?.actorId).toBe("atori");
    expect(loop.commitmentSpec?.obligationKind).toBe("use_read");
    expect(loop.commitmentSpec?.targetLocationId).toBe("balcony");
    expect(loop.commitmentSpec?.targetItemId).toBe("item:short-story-book");
    expect(loop.commitmentSpec?.requiredEffects).toHaveLength(2);
    expect(extractedPayloads).toHaveLength(1);
    expect(extractedPayloads[0]!.extracted[0]!.commitmentSpecJson).toBeTruthy();
  });

  it("S5 A04: parseSessionTraceTurns filters outbound-guard rejected drafts and unverified failed kernel claims on user_inbound turns", () => {
    const traceLines = [
      // 1. user_inbound where ema world post was blocked by outbound guard -> draft <Action> must NOT leak
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:00:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>今晚吃啥</Message></Input>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:00:01Z",
        payload: {
          type: "tool_call",
          call_id: "call_guard_reject",
          name: "exec_command",
          arguments: JSON.stringify({
            command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:owner" --message "我刚去菜市场买了三文鱼"',
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:00:02Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_guard_reject",
          output: JSON.stringify({ ok: false, blocked: true, reasonCode: "CLAIM_UNGROUNDED_PLACE_OR_ITEM" }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:00:03Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>写了一句不该发的草稿</OS><Action>我刚去菜市场买了三文鱼</Action>",
        },
      }),
      // 2. user_inbound where ema world kernel move failed (ACTOR_SLEEPING_LOCKED) and assistant hallucinated arrival without world post
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:05:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>去阳台吧</Message></Input>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:05:01Z",
        payload: {
          type: "tool_call",
          call_id: "call_kernel_fail",
          name: "exec_command",
          arguments: JSON.stringify({
            command: "ema world kernel move --place balcony",
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:05:02Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_kernel_fail",
          output: JSON.stringify({ ok: false, reasonCode: "ACTOR_SLEEPING_LOCKED" }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:05:03Z",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>假装去了</OS><Action>我已经到达阳台啦</Action>",
        },
      }),
      // 3. user_inbound with one rejected post and one approved safeFallback post -> keeps ONLY approved text
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:10:00Z",
        payload: {
          type: "text",
          role: "user",
          text: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>买到了吗</Message></Input>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:10:01Z",
        payload: {
          type: "tool_call",
          call_id: "call_bad_draft",
          name: "exec_command",
          arguments: JSON.stringify({
            command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:owner" --message "买到三文鱼啦"',
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:10:02Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_bad_draft",
          output: JSON.stringify({ ok: false, reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM" }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:10:03Z",
        payload: {
          type: "tool_call",
          call_id: "call_good_fallback",
          name: "exec_command",
          arguments: JSON.stringify({
            command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:owner" --message "还没买到，我也不知道哪里有卖"',
          }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:10:04Z",
        payload: {
          type: "tool_call_output",
          call_id: "call_good_fallback",
          output: JSON.stringify({ ok: true, id: "msg-safe-1" }),
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-15T10:10:05Z",
        payload: { type: "text", role: "assistant", text: "<OS>诚实说明还没买到</OS>" },
      }),
    ].join("\n");

    const turns = parseSessionTraceTurns(traceLines, {
      sessionId: "sess-s5-filter",
      defaultSender: "主人",
    });

    expect(turns).toHaveLength(1);
    expect(turns[0]!.traceOrdinal).toBe(3);
    expect(turns[0]!.actionText).toBe("还没买到，我也不知道哪里有卖");
    expect(turns[0]!.actionText).not.toContain("菜市场");
    expect(turns[0]!.actionText).not.toContain("到达阳台");
    expect(turns[0]!.actionText).not.toContain("买到三文鱼啦");
  });
});
