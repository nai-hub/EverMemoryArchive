import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as spec from "./emotion.mjs";
import { sequence, checkUsage, reservation } from "./series.mjs";

test("emotion conditions share the same room, remove stale reading intent and allow music after reading", () => {
  for (const reverse of [false, true]) {
    const cases = spec.trials.filter((t) => t.reverse === reverse);
    assert.equal(cases.length, 8);
    assert.equal(new Set(cases.map((t) => spec.createRoom(t).view())).size, 1);
    assert.equal(new Set(cases.map((t) => spec.prompt(spec.createRoom(t).view(), [], t))).size, 4);
    for (const t of cases) {
      const w = spec.createRoom(t);
      const call = { tool: "use", target: "小说" };
      const receipt = w.act(call);
      const after = w.snapshot();
      assert.equal(spec.finish(after, 0), null);
      assert.doesNotMatch(spec.prompt(w.view(), [{ call, receipt, after }], t), /原本想接着读/);
      w.act({ tool: "use", target: "八音盒" });
      assert.equal(w.snapshot().mood, 70);
      w.act({ tool: "stop", target: "" });
      assert.equal(spec.finish(w.snapshot(), 2), "stop");
    }
  }
});
test("excess thinking or unknown usage blocks application, stops submissions and quarantines the step", async () => {
  const tokens = { prompt_tokens: 200, response_tokens: 10, thoughts_tokens: reservation - 10 };
  assert.equal(checkUsage(tokens), reservation);
  assert.throws(() => checkUsage({ ...tokens, thoughts_tokens: undefined }));
  let count = 0;
  const saved = [];
  const params = {
    spec,
    root: mkdtempSync(join(tmpdir(), "lab-series-")),
    trial: spec.trials[0],
    transport: {
      check() {},
      generate() {
        count++;
      },
      parse() {
        return {
          tokens: { ...tokens, thoughts_tokens: reservation },
          result: { tool: "use", target: "小说" },
        };
      },
    },
    save: (r, f) => saved.push(f),
  };
  await assert.rejects(sequence(params), /reservation exceeded/);
  await assert.rejects(sequence(params), /QUARANTINED/);
  assert.deepEqual(saved, ["rejected"]);
  assert.equal(count, 1);
});
