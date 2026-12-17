import fs from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import type { EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recallPersona } from "../src/services/cognition.js";

let root: string, dir: string, cfg: EmaGlobalConfig;
function put(file: string, value: unknown) {
  fs.writeFileSync(join(dir, file), typeof value === "string" ? value : JSON.stringify(value));
}
beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), "ema-recall-"));
  dir = join(root, "sample");
  fs.mkdirSync(dir);
  cfg = { personasDir: root } as EmaGlobalConfig;
  put("persona.toml", '[persona]\nname="小辛"\nowner="私密称呼"\nsummary="喜欢看星星"');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

it.each([
  ["personality", "retainedMemoryIndex"],
  ["trainedPersonality", "deployedPeerMemoryIndex"],
])("uses %s and preserves slots for live L0, L1 and shared context", (profile, index) => {
  put("trained-checkpoint.json", {
    [profile]: { coreIdentity: "旅行家", speechStyleRules: ["爱用短句"] },
    [index]: [{ id: "ancient", content: "星图来自外婆" }],
  });
  put("cognitive-state.json", {
    agentId: "ema_formal_sample",
    personality: { behavioralHabits: ["晚间阅读"], coreIdentity: "现在是学生" },
    memoryIndex: [
      ...Array.from({ length: 10 }, (_, i) => ({
        sceneId: String(i),
        summary: "旧闻".repeat(100),
      })),
      { sceneId: "new", summary: "今晚在屋顶" },
      { sceneId: "noise", summary: "cooldown_active" },
    ],
    l1MemoryIndex: [{ epochId: "epoch", title: "星图", summary: "夏天学会辨认星座" }],
    softThreads: [{ topic: "郊游", context: "明天出发" }],
    commonGround: { explored: [{ dimension: "饮食", summary: "都爱薄荷" }] },
  });
  const result = recallPersona(cfg, "sample", "星图", "private");
  expect(result.length).toBeLessThanOrEqual(850);
  for (const fact of [
    "小辛",
    "旅行家",
    "晚间阅读",
    "现在是学生",
    "星图来自外婆",
    "今晚在屋顶",
    "夏天学会辨认星座",
    "明天出发",
    "都爱薄荷",
  ])
    expect(result).toContain(fact);
  expect(result).not.toContain("cooldown");
  const life = recallPersona(cfg, "sample", "星图", "life");
  expect(life).toContain("晚间阅读");
  expect(life).toContain("今晚在屋顶");
  expect(life).not.toMatch(/明天出发|都爱薄荷/);
});

it("opens only the static card and checkpoint for group style", () => {
  put("trained-checkpoint.json", {
    trainedPersonality: {
      speechStyleRules: ["语速慢".repeat(300)],
      coreIdentity: "私密背景",
      goldenExemplars: [{ input: "私密范例" }],
    },
    retainedMemoryIndex: [{ summary: "私密回忆" }],
  });
  put("cognitive-state.json", { personality: { speechStyleRules: ["私密提示"] } });
  put("chat-session.json", { messages: [{ text: "私密对话" }] });
  const spy = vi.spyOn(fs, "openSync");
  const result = recallPersona(cfg, "sample", "私密", "group");
  const files = spy.mock.calls.map(([path]) => basename(String(path)));
  expect(files).toEqual(["persona.toml", "trained-checkpoint.json"]);
  expect(result).toMatch(/小辛.*语速慢/);
  expect(result).not.toContain("私密");
  expect(result.length).toBeLessThanOrEqual(340);
});

it("ignores mismatched identities, symlinks, malformed and missing optional files", () => {
  put("cognitive-state.json", { agentId: "other", memoryIndex: [{ summary: "别人的事" }] });
  put("trained-checkpoint.json", "{broken");
  const baseline = recallPersona(cfg, "sample", "", "private");
  expect(baseline).toContain("小辛");
  expect(baseline).not.toContain("别人的事");
  fs.symlinkSync(dir, join(root, "alias"), "dir");
  expect(recallPersona(cfg, "alias", "", "private")).toBe("");
  expect(recallPersona(cfg, "../sample", "", "private")).toBe("");
  fs.writeFileSync(join(root, "external"), JSON.stringify({ memoryIndex: [{ summary: "外部" }] }));
  fs.unlinkSync(join(dir, "cognitive-state.json"));
  fs.symlinkSync(join(root, "external"), join(dir, "cognitive-state.json"));
  expect(recallPersona(cfg, "sample", "", "private")).toBe(baseline);
  expect(recallPersona(cfg, "missing", "", "private")).toBe("");
});
