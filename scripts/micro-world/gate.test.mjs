import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openGate } from "./gate.mjs";

test("one dispatch under contention, no replay after restart or an unknown result", async () => {
  const dir = mkdtempSync(join(tmpdir(), "micro-test-"));
  let calls = 0,
    actions = 0;
  const apply = () => ++actions;
  const generate = () => ++calls;
  const first = openGate(dir),
    second = openGate(dir);
  try {
    let resume;
    const pending = first.step(
      "abc",
      0,
      () =>
        new Promise((resolve) => {
          generate();
          resume = resolve;
        }),
      apply,
    );
    await assert.rejects(second.step("abc", 0, generate, apply), /LEASE_ACTIVE/);
    resume();
    await pending;
    await assert.rejects(
      second.step(
        "abc",
        1,
        () => {
          throw Error("timeout");
        },
        apply,
      ),
      /timeout/,
    );
  } finally {
    first.close();
    second.close();
  }
  const third = openGate(dir);
  try {
    await assert.rejects(third.step("abc", 0, generate, apply), /ALREADY_COMPLETED/);
    await assert.rejects(third.step("abc", 1, generate, apply), /QUARANTINED/);
    await assert.rejects(third.step("abc", 6, generate, apply), /Step limit/);
    assert.deepEqual([calls, actions], [1, 1]);
  } finally {
    third.close();
  }
});
