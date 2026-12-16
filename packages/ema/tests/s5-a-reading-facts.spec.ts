import { describe, it, expect } from "vitest";
import { EmaActivityStore, validateOutboundRealityClaims as guard, matchCommitmentRequiredEffects as match,
  type CommitmentSpec, type EffectEvidence } from "../src/index.js";

const id = "item:short-story-book";
const actionId = `use:read:${id}`;
const now = Date.parse("2026-12-15T12:00:00+08:00");
const read: EffectEvidence = {
  worldId: "default_world", actorId: "alpha", personaId: "alpha", actionId, activityId: "act1", stepId: "s1",
  itemId: id, targetRef: id, locationId: "balcony", primitive: "use:read", evidenceId: "read", eventId: "evt1",
  factToken: "fact1", outcome: "committed", preRevision: 1, postRevision: 2, occurredAt: now,
};
const spec: CommitmentSpec = {
  commitmentId: "read", actorId: "alpha", obligationKind: "use_read", requiredActionId: actionId, targetItemId: id,
  targetDayDate: "2026-12-15", windowStartMinute: 720, windowEndMinute: 780, targetLocationId: "balcony",
  requiredEffects: [{kind: "item_used", itemId: id}],
};
const facts = [{ itemId: id, title: "短篇集", day: "today", current: true }] as const;

describe("S5-A · no progress by narration", () => {
  it.each(["我读完了《短篇集》！", "刚读完那本书", "《短篇集》我已经看完了。", "我已经读完了。", "我读到第三章了", "短篇集我读了10页"])("blocks unsupported completion: %s", text => {
    expect(guard({ text, mode: "controlled_world_turn", readingFacts: facts, turnEvidences: [read] }).ok).toBe(false);
  });
  it.each(["我没读完短篇集。", "你读完《短篇集》了吗？", "想读完这本书。", "我想看书。", "如果我读完这本书的话", "我看完了那部电影。", "我正在读你的消息。", "你说“我读完了短篇集”", "还未确认读完。"])("allows conversation: %s", text => {
    expect(guard({ text, mode: "casual_chat" }).ok).toBe(true);
  });
  it("reassembles predicates and rejects stale, foreign, generic and narrative evidence", () => {
    const mode = "proactive";
    expect(guard({ mode, bubbles: ["我读", "完了《短篇集》"] }).ok).toBe(false);
    expect(guard({ mode, bubbles: ["我还没", "读完了《短篇集》"] }).ok).toBe(true);
    expect(guard({ mode, text: "我读过短篇集。", turnEvidences: [read], snapshot: {
      todayEvents: [{ kind: "item_used", summary: "读过短篇集" }], recentEvents: [{ kind: "activity_completed", summary: "读完短篇集" }],
    }}).ok).toBe(false);
    for (const text of ["昨天我读过那本书", "我读过《另一本》", "我正在读《短篇集》"]) {
      expect(guard({mode, text, readingFacts: [{...facts[0], current: false}]}).ok).toBe(false);
    }
    expect(guard({mode, text: "我昨天读过《短篇集》", readingFacts: [{...facts[0], day: "yesterday", current: false}]}).ok).toBe(true);
    expect(guard({mode, text: "我正在读短篇集。", readingFacts: facts}).ok).toBe(true);
  });
  it("matches the exact actor, book, action, day and half-open window", () => {
    expect(match(spec, [read]).matched).toBe(true);
    for (const override of [ {actorId:"other"}, {personaId:"other"}, {actorId:""}, {worldId:"elsewhere"},
      {primitive:"use"}, {actionId:"action:read_book"}, {itemId:"other"}, {targetRef:"other"}, {locationId:"kitchen"},
      {occurredAt: now - 1}, {occurredAt: now + 3_600_000}, {occurredAt: now - 86_400_000}, {outcome:"result_unknown" as const}]) {
      expect(match(spec, [{...read, ...override}]).matched).toBe(false);
    }
    expect(match({...spec, requiredEffects:[{kind:"activity_completed"}]}, [read]).matched).toBe(false);
    const twice = {...spec, requiredEffects: [...spec.requiredEffects, ...spec.requiredEffects]};
    expect(match(twice, [read, {...read, evidenceId:"copy"}]).matched).toBe(false);
    expect(match(twice, [read, {...read, evidenceId:"copy", eventId:"evt2", activityId:"other"}]).matched).toBe(false);
  });
  it("cannot substitute a stored obligation, point to a different receipt or fulfill twice", () => {
    const s = new EmaActivityStore(":memory:");
    try {
      s.upsertOpenLoop({ id: spec.commitmentId, title:"共读", summary:"在阳台看书", scope:"web:test", world:"web",
        channelId:"web:test", sourceRef:"test", loopKind:"action_commitment", targetDayDate: spec.targetDayDate,
        commitmentSpecJson: JSON.stringify(spec), verificationStatus:"verified_spec" });
      const mark = (eventId: string) => s.markCommitmentFulfilled(spec.commitmentId, {eventId, evidences:[read], nowMs: now});
      expect(s.markCommitmentFulfilled(spec.commitmentId, { spec: {...spec, targetLocationId:"kitchen"},
        evidences:[{...read, locationId:"kitchen"}] })).toBe(false);
      expect(mark("wrong")).toBe(false);
      expect(mark(read.eventId)).toBe(true);
      expect(mark(read.eventId)).toBe(false);
      expect(s.resolveCommitmentById(spec.commitmentId)).toBe(true);
      expect(s.resolveCommitmentById(spec.commitmentId)).toBe(false);
    } finally { s.dispose(); }
  });
});
