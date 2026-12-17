import { it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeAllKernelStores,
  resolveEmaConfig,
  createPersona,
  getOrCreateKernelStore,
} from "../src/module.js";
import { lifeView, groupChat, tickClock, tickLiving } from "../src/services/living.js";
let dir: string;
function fixture() {
  dir = mkdtempSync(join(tmpdir(), "formal-live-"));
  const cfg = resolveEmaConfig({ dataRoot: dir });
  for (const id of ["aa", "bb", "cc"])
    createPersona({ id, name: id, summary: "爱读书" }, cfg.personasDir, cfg);
  return cfg;
}
afterEach(() => {
  closeAllKernelStores();
  rmSync(dir, { recursive: true, force: true });
});
it("limits group turns to recipients and fences replay, sleep and pause", async () => {
  const cfg = fixture();
  const group = vi.fn(async () => ({ reply: "你好", action: "none" }));
  const send = (id: string, text: string) =>
    groupChat(cfg, { group }, { id, text, targets: ["bb"] });
  const first = await send("one", "你好");
  expect(first.messages.map((m) => m.from)).toEqual(["me", "bb"]);
  await send("one", "你好");
  await expect(send("one", "不同内容")).rejects.toThrow();
  await send("two", "@bb，状态");
  await send("three", "睡觉");
  expect(lifeView(cfg).actors.find((a) => a.id === "bb")?.activity).toBe("睡觉");
  await send("four", "早上好");
  expect(group).toHaveBeenCalledTimes(1);
  getOrCreateKernelStore(cfg).setKillSwitch("world_evolution", true);
  const expected = lifeView(cfg).seq;
  expect(() => lifeView(cfg, { id: "stop", expected, actor: "aa", command: "拿书" })).toThrow();
  tickClock(cfg, 60000);
  expect(lifeView(cfg).seq).toBe(expected);
});
it("keeps a shared clock independent from actor count and decision intervals", () => {
  const cfg = fixture();
  for (let m = 1; m <= 30; m++) {
    for (const id of ["aa", "bb", "cc"]) {
      tickClock(cfg, m * 60000);
      if (m % 3 === 0) tickLiving(cfg, id, m * 60000);
    }
  }
  expect(lifeView(cfg).minute).toBe(30);
});

it("records the completed activity only for the participant and handles duplicate clock delivery", async () => {
  const cfg = fixture();
  const { recallPersona } = await import("../src/services/cognition.js");
  lifeView(cfg, { actor: "aa", id: "tea", command: "泡茶", expected: lifeView(cfg).seq });
  const req = { advance: 5, id: "advance", minute: 0, expected: lifeView(cfg).seq };
  lifeView(cfg, req);
  lifeView(cfg, req);
  expect(recallPersona(cfg, "aa", "泡茶", "private").match(/完成了泡茶/g)).toHaveLength(1);
  expect(recallPersona(cfg, "bb", "泡茶", "private")).not.toContain("完成了泡茶");
});
