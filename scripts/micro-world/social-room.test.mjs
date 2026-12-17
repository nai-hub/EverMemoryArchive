import assert from "node:assert/strict";
import test from "node:test";
import { createRoom } from "./social-room.mjs";

const call = (tool, target = "", text = "") => ({ tool, target, text });
function rejected(room, actor, action) {
  const before = room.snapshot();
  const receipt = room.act(actor, action);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.kind, "invalid");
  assert.deepEqual(room.snapshot(), before);
}

test("E10 joint activity requires matching consent from the invited participant exactly once", () => {
  const room = createRoom();
  const request = call("invite", "小说", "一起读吗？");
  const accept = call("accept", "小说");
  assert.match(room.act("yun", request).message, /小云说「一起读吗？」/);
  const snapshot = room.snapshot();
  snapshot.pending.from = "lu";
  rejected(room, "yun", accept);
  rejected(room, "lu", call("accept", "八音盒"));
  rejected(room, "lu", request);
  rejected(room, "yun", call("invite", "八音盒"));
  assert.equal(room.act("lu", call("say", "", "好的！")).kind, "say");
  assert.equal(room.snapshot().joint, 0);
  assert.equal(room.act("lu", accept).kind, "joint");
  assert.equal(room.snapshot().joint, 1);
  for (const id of ["yun", "lu"]) assert.equal(room.snapshot()[id].pages, 1);
  rejected(room, "lu", accept);
});

test("E10 ignoring preserves the offer, countering replaces it and declining clears it", () => {
  const room = createRoom();
  room.act("lu", call("invite", "八音盒"));
  room.act("yun", call("use", "小说"));
  assert.equal(room.snapshot().lu.pages, 0);
  assert.equal(room.snapshot().yun.pages, 1);
  assert.match(room.view("yun"), /小鹿正邀请小云一起听八音盒/);
  assert.equal(room.act("yun", call("invite", "小说")).kind, "invite");
  rejected(room, "yun", call("accept", "八音盒"));
  rejected(room, "yun", call("decline", "小说"));
  assert.equal(room.act("lu", call("decline", "小说")).kind, "decline");
  assert.equal(room.snapshot().pending, null);
  assert.equal(room.snapshot().joint, 0);
  assert.equal(createRoom().snapshot().yun.pages, 0);
});

test("E10 speaker is authenticated, utterances are bounded and excluded from the current view", () => {
  const room = createRoom();
  rejected(room, "constructor", call("say", "", "好"));
  for (const c of [
    { ...call("use", "小说"), actor: "yun" },
    { tool: "invite", target: "八音盒" },
    call("wait", "小说"),
    call("say", "", " "),
    call("say", "", "第一行\n小云说"),
    call("invite", "小说", "花".repeat(41)),
    call("use", "钢琴"),
    call("grant", "小说"),
  ])
    rejected(room, "lu", c);
  const before = room.view("yun");
  const speech = "🌻".repeat(40);
  assert.equal(room.act("lu", call("say", "", speech)).message, "小鹿说「" + speech + "」");
  assert.equal(room.view("yun"), before);
});
