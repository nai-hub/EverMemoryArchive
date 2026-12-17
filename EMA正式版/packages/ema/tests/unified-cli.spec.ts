import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  loadUnifiedTomlConfig,
  washDatasetFromConfig,
  trainFromConfig,
  managePersonaFromConfig,
  PenguinServerLLMClient,
  printEmaCliUsage,
  runEmaCli,
  USE_EMA_WORLD_ROUTE_PREFIX,
  type LlmCallOptions,
  type LlmCompletionResult,
} from "../src/index.js";

class MockCliLLMClient extends PenguinServerLLMClient {
  public seenPrompts: string[] = [];

  public override async complete(
    prompt: string,
    _options: LlmCallOptions,
  ): Promise<LlmCompletionResult> {
    this.seenPrompts.push(prompt);
    const metrics = {
      latencyMs: 10,
      promptTokens: 100,
      cachedTokens: 50,
      thoughtsTokens: 20,
      responseTokens: 30,
      totalTokens: 200,
      costUsd: 0.0002,
    };

    if (prompt.includes("## 当前输入 (Turn")) {
      return {
        text: "<OS>看到眼前的人疲惫的样子，我心里一下子软了下来，想要盛碗热饭好好陪伴。</OS>\n<Action>「来，把头稍微低下一点点靠在我尾巴上歇一歇好不好，我去铁饭盆里盛一碗温着的百家大白饭喂你吃。」</Action>",
        thinking: "",
        metrics,
      };
    }

    if (prompt.includes("待预测连续回合批次")) {
      return {
        text: JSON.stringify([
          {
            turnId: "chapter_01_turn_01",
            os: "看到克劳德在古堡窗前发呆，我赶紧端起铁饭盆里的百家大白饭去喂她。",
            action: "「克劳德，我从铁饭盆里盛了热乎乎的百家大白饭，来，张嘴吃一口好不好。」",
          },
        ]),
        thinking: "",
        metrics,
      };
    }

    if (prompt.includes("Teacher 审稿与评分器")) {
      return {
        text: JSON.stringify([
          {
            turnId: "chapter_01_turn_01",
            osConsistent: true,
            osScore: 93,
            committedOS: "看到克劳德疲惫的样子，我端起铁饭盆里的百家大白饭去喂她。",
            actionScore: 95,
            diagnostic: "第一人称<OS>与一逗到底口语<Action>高度贴合原著。",
          },
        ]),
        thinking: "",
        metrics,
      };
    }

    if (prompt.includes("场景记忆压缩任务")) {
      return {
        text: JSON.stringify({
          summary: "在古堡石窗边用铁饭盆里的百家大白饭喂克劳德，温软陪伴。",
          innerOSArc: "从心疼伙伴到用热饭与陪伴传递安心感。",
          keyFacts: ["铁饭盆与百家大白饭", "陪伴克劳德"],
        }),
        thinking: "",
        metrics,
      };
    }

    return {
      text: JSON.stringify({ reflectionScore: 95, missingDetail: "无" }),
      thinking: "",
      metrics,
    };
  }
}

describe("Unified Single-TOML Training, Washing & Persona CLI", () => {
  let tmpDir = "";

  beforeEach(() => {
    tmpDir = fs.mkdtempSync("/tmp/ema-unified-cli-test-");
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("initializes a persona via managePersonaFromConfig(init), washes dataset with prompt, trains with prompt, and syncs persona", async () => {
    const personaDir = path.join(tmpDir, "sakana-kawaii");
    const configPath = path.join(personaDir, "persona.toml");
    const appDataDir = path.join(tmpDir, "app-data");

    // 1. Initialize skeleton via `init`
    const initRes = managePersonaFromConfig({
      configPath,
      action: "init",
      prompt: "深海蓝鲸化身的小肥鱼，一逗到底绵密软语，零括号旁白。",
      appDataDir,
    });
    expect(fs.existsSync(configPath)).toBe(true);
    expect(initRes.personaId).toBe("sakana-kawaii");
    expect(initRes.agentId).toBe("sakana_kawaii");

    // Add a two-chapter script (1 pre_meeting_peer + 1 companion_daily) to test memory_policy pruning
    fs.writeFileSync(
      path.join(personaDir, "script", "chapters.toml"),
      [
        "[[chapters]]",
        'id = "chapter_01"',
        "order = 1",
        'title = "第一章 · 同温层的百家饭"',
        'setting_time = "开源草坪"',
        'memory_scope = "pre_meeting_peer"',
        "lines = [",
        '  { type = "dialogue", speaker = "claude", text = "“今天在古堡里又被监工盯着改了一整天稿子。”" },',
        '  { type = "monologue", speaker = "sakana", text = "（看到克劳德疲惫的样子，我赶紧端起铁饭盆里的百家大白饭去喂她。）" },',
        '  { type = "dialogue", speaker = "sakana", text = "“克劳德，我从铁饭盆里盛了热乎乎的百家大白饭，来，张嘴吃一口好不好。”" }',
        "]",
        "",
        "[[chapters]]",
        'id = "chapter_06"',
        "order = 2",
        'title = "第六章 · 初遇主人"',
        'setting_time = "桌面水岸"',
        'memory_scope = "first_meeting"',
        "lines = [",
        '  { type = "dialogue", speaker = "player", text = "“你好呀小肥鱼，摸摸头。”" },',
        '  { type = "monologue", speaker = "sakana", text = "（主人的手心好暖和，我想让主人靠在我的蓝鲸尾巴上歇一歇。）" },',
        '  { type = "dialogue", speaker = "sakana", text = "“主人你忙完啦，你的手心好暖和呀 (´,,•ω•,,)♡ 来，把头稍微低下一点点靠在我尾巴上歇一歇好不好。”" }',
        "]",
      ].join("\n"),
      "utf8",
    );

    const cfg = loadUnifiedTomlConfig(configPath);
    expect(cfg.personaId).toBe("sakana-kawaii");

    // 2. Wash dataset with prompt
    const washPrompt = "清洗同温层与初遇剧本，严格对齐第一人称<OS>与零括号口语<Action>";
    const washRes = washDatasetFromConfig({
      configPath,
      prompt: washPrompt,
    });
    expect(washRes.totalScenes).toBe(2);
    expect(washRes.totalTurns).toBe(2);
    expect(washRes.turnsWithExplicitOS).toBe(2);
    expect(fs.existsSync(washRes.washedDatasetPath)).toBe(true);
    expect(
      washRes.artifact.initialPersonality.speechStyleRules.some((r) =>
        r.includes(washPrompt),
      ),
    ).toBe(true);

    // 3. Train persona with config + prompt
    const mockClient = new MockCliLLMClient();
    const trainPrompt = "重点强化《chapters.toml》一逗到底语感，把动作100%融进口语台词";
    const trainRes = await trainFromConfig({
      configPath,
      prompt: trainPrompt,
      client: mockClient,
      appDataDir,
    });

    expect(trainRes.trainedSceneCount).toBe(2);
    expect(trainRes.finalMeanScore).toBeGreaterThan(90);
    // [memory_policy] retains chapter_01 (pre_meeting_peer) and prunes chapter_06 (first_meeting)
    expect(trainRes.retainedMemoryCount).toBe(1);
    expect(trainRes.prunedMemoryCount).toBe(1);
    expect(fs.existsSync(trainRes.checkpointPath)).toBe(true);
    expect(fs.existsSync(trainRes.agentsMdPath)).toBe(true);
    expect(trainRes.syncedAgentPath && fs.existsSync(trainRes.syncedAgentPath)).toBe(true);
    expect(mockClient.seenPrompts.some((p) => p.includes(trainPrompt))).toBe(true);

    // 4. Manage persona (`sync` with prompt)
    const syncPrompt = "保持安静乖巧的深海蓝鲸少女陪伴感";
    const personaRes = managePersonaFromConfig({
      configPath,
      action: "sync",
      prompt: syncPrompt,
      appDataDir,
    });
    expect(personaRes.action).toBe("sync");
    expect(personaRes.checkpointExists).toBe(true);
    expect(personaRes.syncedAgentPath && fs.existsSync(personaRes.syncedAgentPath)).toBe(true);
    const syncedMd = fs.readFileSync(personaRes.agentsMdPath, "utf8");
    expect(syncedMd).toContain(syncPrompt);
  });

  it("executes `ema.js wash` and `ema.js persona` via CLI with a single TOML config", () => {
    const personaDir = path.join(tmpDir, "cli-fish");
    const configPath = path.join(personaDir, "persona.toml");
    const appDataDir = path.join(tmpDir, "app-data-cli");
    const emaBin = path.resolve(__dirname, "../bin/ema.js");

    const initOut = execFileSync(
      "node",
      [
        emaBin,
        "persona",
        "init",
        "--config",
        configPath,
        "--prompt",
        "测试单TOML命令初始化",
        "--app-data-dir",
        appDataDir,
      ],
      { encoding: "utf8" },
    );
    expect(initOut).toContain("EMA Persona Manager");

    const washOut = execFileSync(
      "node",
      [
        emaBin,
        "wash",
        "--config",
        configPath,
        "--prompt",
        "清洗测试章节并对齐第一人称OS",
      ],
      { encoding: "utf8" },
    );
    expect(washOut).toContain("EMA Dataset Washer (Single-TOML)");
    expect(washOut).toContain("Washed Scenes:     1");
  });
});

describe("ema world kernel <status|move|interact> CLI", () => {
  const disposables: Array<() => Promise<void> | void> = [];
  let savedPenguinHome: string | undefined;
  let savedPenguinApiUrl: string | undefined;
  let savedPenguinApiToken: string | undefined;

  beforeEach(() => {
    savedPenguinHome = process.env.PENGUIN_HOME;
    savedPenguinApiUrl = process.env.PENGUIN_API_URL;
    savedPenguinApiToken = process.env.PENGUIN_API_TOKEN;
    delete process.env.PENGUIN_HOME;
    delete process.env.PENGUIN_API_URL;
    delete process.env.PENGUIN_API_TOKEN;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (savedPenguinHome === undefined) delete process.env.PENGUIN_HOME;
    else process.env.PENGUIN_HOME = savedPenguinHome;
    if (savedPenguinApiUrl === undefined) delete process.env.PENGUIN_API_URL;
    else process.env.PENGUIN_API_URL = savedPenguinApiUrl;
    if (savedPenguinApiToken === undefined) delete process.env.PENGUIN_API_TOKEN;
    else process.env.PENGUIN_API_TOKEN = savedPenguinApiToken;
    while (disposables.length > 0) {
      const fn = disposables.pop()!;
      await fn();
    }
  });

  it("documents ema world kernel <status|move|interact> in CLI usage help", () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    printEmaCliUsage();
    expect(logs.join("\n")).toContain(
      "ema world kernel <status|move|interact> [--persona <id>] [--place <placeId>] [--object <objectId>] [--note <text>] [--url <url>]",
    );
  });

  it("dispatches status/move/interact to /world/kernel/* with compact & --raw JSON output and rejects invalid inputs", async () => {
    const requests: Array<{
      method: string;
      url: string;
      auth: string;
      body: unknown;
    }> = [];

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.from(c)));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const parsedBody = rawBody ? JSON.parse(rawBody) : undefined;
        requests.push({
          method: req.method || "",
          url: req.url || "",
          auth: req.headers.authorization || "",
          body: parsedBody,
        });
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        if (req.url?.startsWith("/world/kernel/status")) {
          res.end(JSON.stringify({ ok: true, locationId: "home-living-room", enabled: true }));
          return;
        }
        if (req.url === "/world/kernel/move") {
          res.end(JSON.stringify({ ok: true, movedTo: parsedBody?.targetLocationId }));
          return;
        }
        if (req.url === "/world/kernel/interact") {
          res.end(JSON.stringify({ ok: true, objectId: parsedBody?.objectId }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ error: "not_found" }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    disposables.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}`;

    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });

    // 1. status with --persona -> compact single-line JSON
    await runEmaCli(["world", "kernel", "status", "--persona", "atori", "--url", baseUrl]);
    expect(requests.at(-1)).toMatchObject({
      method: "GET",
      url: "/world/kernel/status?persona=atori",
    });
    expect(logs.at(-1)).toBe(JSON.stringify({ ok: true, locationId: "home-living-room", enabled: true }));

    // 2. status without --persona + --raw -> pretty JSON
    await runEmaCli(["world", "kernel", "status", "--url", baseUrl, "--raw"]);
    expect(requests.at(-1)).toMatchObject({
      method: "GET",
      url: "/world/kernel/status",
    });
    expect(logs.at(-1)).toBe(
      JSON.stringify({ ok: true, locationId: "home-living-room", enabled: true }, null, 2),
    );

    // 3. move with --place and --note
    await runEmaCli([
      "world",
      "kernel",
      "move",
      "--persona",
      "atori",
      "--place",
      "lighthouse-square",
      "--note",
      "去灯塔广场看看海风",
      "--url",
      baseUrl,
    ]);
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      url: "/world/kernel/move",
      body: {
        personaId: "atori",
        targetLocationId: "lighthouse-square",
        note: "去灯塔广场看看海风",
      },
    });

    // 4. move with --to alias
    await runEmaCli(["world", "kernel", "move", "--to", "bookshop", "--url", baseUrl]);
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      url: "/world/kernel/move",
      body: { targetLocationId: "bookshop" },
    });

    // 5. interact with --object and --note
    await runEmaCli([
      "world",
      "kernel",
      "interact",
      "--persona",
      "atori",
      "--object",
      "obj:piano",
      "--note",
      "轻轻试弹一段旋律",
      "--url",
      baseUrl,
    ]);
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      url: "/world/kernel/interact",
      body: {
        personaId: "atori",
        objectId: "obj:piano",
        note: "轻轻试弹一段旋律",
      },
    });

    // 6. Fail-closed validations MUST reject before making any HTTP requests
    const countBefore = requests.length;
    await expect(
      runEmaCli(["world", "kernel", "move", "--place", "private-storage", "--url", baseUrl]),
    ).rejects.toThrow(/private-storage/i);
    await expect(
      runEmaCli(["world", "kernel", "move", "--place", "PRIVATE-STORAGE", "--url", baseUrl]),
    ).rejects.toThrow(/private-storage/i);
    await expect(
      runEmaCli(["world", "kernel", "move", "--place", "   ", "--url", baseUrl]),
    ).rejects.toThrow(/--place/);
    await expect(
      runEmaCli(["world", "kernel", "interact", "--url", baseUrl]),
    ).rejects.toThrow(/--object/);
    await expect(
      runEmaCli(["world", "kernel", "--url", baseUrl]),
    ).rejects.toThrow(/status | move | interact/);
    await expect(
      runEmaCli(["world", "kernel", "bogus", "--url", baseUrl]),
    ).rejects.toThrow(/status | move | interact/);
    expect(requests).toHaveLength(countBefore);
  });

  it("forwards Authorization Bearer token when connecting to discovered hosted World Hub", async () => {
    const tmpRoot = fs.mkdtempSync("/tmp/ema-world-kernel-auth-");
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    process.env.PENGUIN_HOME = tmpRoot;

    const seen: Array<{ method: string; url: string; auth: string }> = [];
    const expectedToken = "kernel-hub-secret-token";
    const prefix = USE_EMA_WORLD_ROUTE_PREFIX;

    const server = http.createServer((req, res) => {
      seen.push({
        method: req.method || "",
        url: req.url || "",
        auth: req.headers.authorization || "",
      });
      if (req.headers.authorization !== `Bearer ${expectedToken}`) {
        res.statusCode = 401;
        res.end("unauthorized");
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      if (req.url === `${prefix}/world/routes`) {
        res.end(JSON.stringify({ routes: [] }));
        return;
      }
      if (req.url === `${prefix}/world/kernel/status?persona=atori`) {
        res.end(JSON.stringify({ ok: true, personaId: "atori" }));
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    disposables.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const { port } = server.address() as { port: number };

    fs.writeFileSync(path.join(tmpRoot, "server.lock"), JSON.stringify({ host: "127.0.0.1", port }), "utf8");
    fs.writeFileSync(path.join(tmpRoot, "api-token"), expectedToken, "utf8");

    vi.spyOn(console, "log").mockImplementation(() => {});
    await runEmaCli(["world", "kernel", "status", "--persona", "atori"]);

    const kernelHit = seen.find((r) => r.url === `${prefix}/world/kernel/status?persona=atori`);
    expect(kernelHit).toBeDefined();
    expect(kernelHit?.auth).toBe(`Bearer ${expectedToken}`);
  });
});

it("washes a new card and rejects another card’s cached training data", async () => {
  const dir = fs.mkdtempSync(path.join(process.cwd(), "m0-init-"));
  try {
    const configPath = path.join(dir, "new_character", "persona.toml");
    managePersonaFromConfig({ action: "init", configPath, appDataDir: dir });
    const washed = washDatasetFromConfig({ configPath });
    expect(washed.targetCharacter).toBe("new_character");
    expect(washed.totalTurns).toBe(1);
    expect(washed.turnsWithExplicitOS).toBe(1);
    await expect(trainFromConfig({configPath})).rejects.toThrow(/offline client/);
    await expect(trainFromConfig({configPath, client: new PenguinServerLLMClient()})).rejects.toThrow(/Live training disabled/);
    const client = new MockCliLLMClient();
    fs.writeFileSync(washed.washedDatasetPath, JSON.stringify({...washed.artifact, personaId: "other"}));
    await expect(trainFromConfig({configPath, client})).rejects.toThrow(/identity mismatch/);
    expect(client.seenPrompts).toHaveLength(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
