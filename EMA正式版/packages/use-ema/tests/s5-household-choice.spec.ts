import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { bindBudgetFixture } from "./budget-fixture.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeAllKernelStores,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
  type WorkbenchHost,
} from "../src/index.js";
import { createPersona, setPersonaModelConfig } from "../src/services/persona-store.js";
import { runAutonomousWorldCycle } from "../src/services/autonomous-life.js";

const id = "choice_reader";
const book = "item:short-story-book";
const desk = "slot:study-desk:surface";
const box = "container:choice-box";
let root: string;
let globalCfg: ReturnType<typeof resolveEmaConfig>;
let store: ReturnType<typeof getOrCreateKernelStore>;
let reply: (prompt: string) => string;
let prompts: string[];

// Only the actor session is simulated: use real opportunities, execution guard, budget and reducer.
const host: WorkbenchHost = {
  createSession: async () => ({ sessionId: "isolated" }),
  run: async (sessionId, inputs) => {
    prompts.push(inputs[0]!.text);
    return { sessionId, queued: true };
  },
  sessionResult: async () => ({ status: "completed", text: reply(prompts.at(-1)!), error: null }),
};

bindBudgetFixture(host.run!);

function cycle(answer: string | typeof reply, cycleKey?: string) {
  reply = typeof answer === "string" ? () => answer : answer;
  return runAutonomousWorldCycle(id, { globalCfg, host, cycleKey });
}

function addBox(label: string, containerId = box) {
  return store.upsertContainer({
    containerId,
    placeId: "study-desk",
    label,
    containerKind: "container_object",
    capacity: 1,
    acceptedTypes: ["book"],
    isOpen: true,
  });
}

function option(prompt: string, label: string) {
  const entry = prompt.split("\n").find((line) => line.endsWith(`. ${label}`));
  const match = entry?.match(/^([A-Z]+)\/(\d+)\. /);
  expect(match, label).toBeTruthy();
  return { letter: match![1]!, number: match![2]! };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-choice-"));
  setDataRootOverride(root);
  prompts = [];
  globalCfg = resolveEmaConfig({ dataRoot: root });
  store = getOrCreateKernelStore(globalCfg);
  store.migrateLegacyShortStoryBook({ dryRun: false });
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  expect(
    store.submitIntent({
      personaId: id,
      actionId: "move:study-desk",
      targetLocationId: "study-desk",
      expectedFactToken: store.ensurePresence(id).factToken,
      idempotencyKey: "study",
    }).accepted,
  ).toBe(true);
  addBox("收纳盒");
  createPersona({ id, name: "读者", owner: "测试" }, globalCfg.personasDir, globalCfg);
  setPersonaModelConfig(id, { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" }, globalCfg.personasDir);
});

afterEach(() => {
  vi.restoreAllMocks();
  closeAllKernelStores();
  closeAllBudgetLedgers();
  setDataRootOverride(null);
  setPersonasDirOverride(null);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("S5 household choices through L2", () => {
  it("binds the displayed letter/number to the original opportunity and exact placement, not just actionId", async () => {
    const initial = store.getItemProjection(book)!;
    const opportunities = vi.spyOn(store, "computeDecisionOpportunity");
    const submit = vi.spyOn(store, "submitIntent");
    const result = await cycle((prompt) => {
      expect(prompt).not.toMatch(
        /actionId|targetItemId|JSON|item:|slot:|container:|action:|move:|FactToken/,
      );
      return option(prompt, `拿起「${initial.name}」`).letter;
    }, "once");
    expect(result).toMatchObject({ ok: true, choicesApplied: 1, authorityDelta: 1 });
    const first = opportunities.mock.results[0]!.value;
    expect(submit.mock.calls[0]![0]).toMatchObject({
      opportunityId: first.opportunityId,
      expectedFactToken: first.factToken,
      expectedGeneration: first.runtimeGeneration,
      actionId: `take:${book}`,
      targetItemId: book,
      targetContainerId: desk,
      expectedItemRevision: initial.revision,
      expectedPlacementRevision: initial.placementRevision,
    });
    const held = store.getItemProjection(book)!;
    expect(held.holderPersonaId).toBe(id);
    await expect(cycle("A", "once")).rejects.toThrow("EXECUTION_GUARD_BLOCKED");
    expect(prompts).toHaveLength(1);

    const placements = result.snapshot.opportunity.allowedTransitions.filter(
      (t) => t.actionId === `place:${book}`,
    );
    expect(placements.length).toBeGreaterThan(1);
    const second = placements[1]!;
    const destination = store.getContainer(second.targetContainerId!)!;
    const placed = await cycle((prompt) => option(prompt, second.label).number);
    expect(placed).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(submit.mock.calls[1]![0]).toMatchObject({
      targetItemId: book,
      targetContainerId: destination.containerId,
      expectedItemRevision: held.revision,
      expectedPlacementRevision: held.placementRevision,
      expectedContainerRevision: destination.revision,
    });
    expect(store.getItemProjection(book)?.containerId).toBe(destination.containerId);
    expect(prompts).toHaveLength(2);
  });

  it("moves and uses an installed household item through actual kernel steps; the old label then expires", async () => {
    const installed = store.installHousehold({ personaId: id, dryRun: false });
    expect(installed.applied).toBe(true);
    const lamp = installed.itemIds
      .map((key) => store.getItemProjection(key))
      .find((it) => it?.name === "床头灯")!;
    const move = store
      .computeDecisionOpportunity(id)
      .allowedTransitions.find((t) => t.kind === "move" && t.targetLocationId === lamp.placeId)!;
    expect(await cycle((prompt) => `我选 ${option(prompt, move.label).letter}。`)).toMatchObject({
      ok: true,
      choicesApplied: 1,
    });
    const submit = vi.spyOn(store, "submitIntent");
    const on = await cycle("我想打开「床头灯」吧。");
    expect(on).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(submit.mock.calls[0]![0]).toMatchObject({
      targetLocationId: lamp.placeId,
      targetItemId: lamp.itemId,
      targetContainerId: lamp.containerId,
      expectedItemRevision: lamp.revision,
      expectedPlacementRevision: lamp.placementRevision,
    });
    expect(store.getItemProjection(lamp.itemId)?.meta.powered).toBe(true);
    expect(await cycle("打开「床头灯」")).toMatchObject({ ok: false, choicesApplied: 0 });
    expect(prompts[2]).toContain("关闭「床头灯」");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(prompts).toHaveLength(3);
  });

  it("accepts a short natural selection, a full label, and an explicit abstention without substituting an action", async () => {
    const name = store.getItemProjection(book)!.name;
    expect(await cycle("我选观察「收纳盒」。")).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.getItemObservation(id, box).status).toBe("observed");
    expect(await cycle(`阅读「${name}」`)).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.listItemLedger().filter((row) => row.primitive === "use:read")).toHaveLength(1);
    const before = store.ensurePresence(id);
    expect(await cycle("暂不行动。")).toMatchObject({
      ok: true,
      choicesApplied: 0,
      authorityDelta: 0,
      receipts: [],
    });
    expect(store.ensurePresence(id)).toEqual(before);
    expect(prompts).toHaveLength(3);
  });

  it.each([
    { reason: "ambiguous", invalid: ["观察「收纳盒」", "A 或 B", "我选1，然后回家", "收纳盒"] },
    {
      reason: "not offered",
      invalid: [
        "9999",
        `take:${book}`,
        '{"choices":[{"actionId":"action:rest"}]}',
        "我想拿本书再出去走走",
      ],
    },
  ])("rejects $reason responses without retry", async ({ invalid }) => {
    addBox("收纳盒", "container:other");
    const before = store.ensurePresence(id);
    const submit = vi.spyOn(store, "submitIntent");
    for (const text of invalid) {
      expect(await cycle(text), text).toMatchObject({
        ok: false,
        reasonCode: "invalid_model_choice",
        authorityDelta: 0,
      });
    }
    expect(submit).not.toHaveBeenCalled();
    expect(store.ensurePresence(id)).toEqual(before);
    expect(prompts).toHaveLength(invalid.length);
  });

  it("rejects a stale revision, a revoked option and an intervening turn instead of rebinding", async () => {
    const submit = vi.spyOn(store, "submitIntent");
    const before = store.getContainer(box)!.revision;
    const stale = await cycle((prompt) => {
      const code = option(prompt, "观察「收纳盒」").letter;
      addBox("收纳盒");
      return code;
    });
    expect(store.getContainer(box)!.revision).toBeGreaterThan(before);
    expect(stale).toMatchObject({ ok: false, choicesApplied: 0 });
    const revoked = await cycle((prompt) => {
      const code = option(prompt, `拿起「${store.getItemProjection(book)!.name}」`).number;
      store.setKillSwitch("s5_item_writes", true);
      return code;
    });
    expect(revoked).toMatchObject({ ok: false, choicesApplied: 0 });
    expect(submit).not.toHaveBeenCalled();
    const intervened = await cycle(() => {
      expect(
        store.submitIntent({
          personaId: id,
          actionId: "action:rest",
          idempotencyKey: "other",
          expectedFactToken: store.ensurePresence(id).factToken,
        }).accepted,
      ).toBe(true);
      return "我选 A。";
    });
    expect(intervened).toMatchObject({ ok: false, choicesApplied: 0 });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(prompts).toHaveLength(3);
  });

  it("keeps sequential explicit move, interact and rest choices without calling the model", async () => {
    const result = await runAutonomousWorldCycle(id, {
      globalCfg,
      host,
      explicitChoices: [
        { actionId: "move:home-living-room", targetLocationId: "home-living-room" },
        { actionId: "move:lighthouse-square", targetLocationId: "lighthouse-square" },
        { actionId: "interact:obj:lighthouse-vane", note: "吹了会儿海风" },
        { actionId: "action:rest" },
      ],
    });
    expect(result).toMatchObject({ ok: true, choicesApplied: 4, authorityDelta: 4 });
    expect(result.snapshot.objects.find((o) => o.objectId === "obj:lighthouse-vane")?.stateText).toBe(
      "吹了会儿海风",
    );
    expect(prompts).toHaveLength(0);
  });

  it("does not retry abstentions or invoke the model after the existing daily limit", async () => {
    for (let i = 0; i < 6; i++) {
      expect(await cycle("不选")).toMatchObject({ ok: true, choicesApplied: 0, receipts: [] });
    }
    expect(await cycle("A")).toMatchObject({
      ok: false,
      reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts",
    });
    expect(prompts).toHaveLength(6);
  });

  it("obeys projection/write switches and never infers missing explicit destinations", async () => {
    const label = `拿起「${store.getItemProjection(book)!.name}」`;
    store.setKillSwitch("s5_reality_projection", true);
    expect((await cycle(label)).ok).toBe(false);
    expect(prompts[0]).not.toContain("观察「收纳盒」");
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", true);
    expect((await cycle(label)).ok).toBe(false);
    expect(prompts[1]).toContain("观察「收纳盒」");
    expect(prompts[1]).not.toContain(label);
    store.setKillSwitch("s5_item_writes", false);
    const explicit = (actionId: string, targetContainerId?: string) =>
      runAutonomousWorldCycle(id, {
        globalCfg,
        host,
        explicitChoices: [{ actionId, targetItemId: book, targetContainerId }],
      });
    expect((await explicit(`take:${book}`, desk)).ok).toBe(true);
    expect((await explicit(`place:${book}`)).ok).toBe(false);
    expect((await explicit(`place:${book}`, "unknown")).ok).toBe(false);
    expect((await explicit(`place:${book}`, box)).ok).toBe(true);
    expect(store.getItemProjection(book)?.containerId).toBe(box);
    expect(prompts).toHaveLength(2);
  });
});
