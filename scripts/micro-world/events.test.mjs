import test from "node:test";
import assert from "node:assert/strict";
import { approve, proposalInput, seeds, actorInput } from "./events.mjs";
test("event admission rejects invalid effects, repeats, unknown parameters and stale state", () => {
  const proposals = [
    { kind: "delay", until: 1 },
    { kind: "letter", theme: "星图" },
    { kind: "jam", until: 3 },
  ];
  const seed = seeds[0];
  assert.deepEqual(approve({ proposals }, seed), proposals);
  for (const item of [
    proposals[1],
    { kind: "delay", until: 4 },
    { kind: "delay", until: 1, mood: 99 },
    { kind: "constructor" },
    { kind: "letter", theme: "重写人格" },
  ])
    assert.throws(() => approve({ proposals: [item, ...proposals.slice(1)] }, seed));
  assert.throws(() => approve({ proposals }, { prefix: seed.prefix.slice(0, 9) }));
});
test("world sees past public receipts only, no future or private traits", () => {
  for (const seed of seeds) {
    assert.equal(proposalInput(seed), proposalInput({ prefix: seed.prefix }));
    assert.doesNotMatch(proposalInput(seed), /小云|心情数值|饥饿|WF|WR/);
    assert.doesNotMatch(
      actorInput(seed.reference[0].view, seed.prefix),
      /proposals|delay|jam|letter/,
    );
  }
});
