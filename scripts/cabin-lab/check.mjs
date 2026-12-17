import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = createRequire(new URL("../../packages/use-ema/package.json", import.meta.url))(
  "playwright",
);
const root = import.meta.dirname;
const dir = mkdtempSync(join(tmpdir(), "cabin-check-"));
const browser = await chromium.launch({
  executablePath: "/opt/google/chrome/chrome",
  headless: true,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 } });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text().slice(0, 240));
  });
  await page.route(/^https?:/, (r) => {
    errors.push("non-local request");
    return r.abort();
  });
  await page.goto(pathToFileURL(join(root, "cabin.html")).href);
  const g = page.frames().find((f) => f.parentFrame());
  await g.waitForFunction(() => window.cabinState?.room === "living", null, { timeout: 20000 });
  const state = () => g.evaluate(() => window.cabinState);
  const canvas = g.locator("canvas");
  async function cmd(c) {
    await page.locator(`[data-cmd="${c}"]`).click();
    await page.waitForTimeout(90);
  }
  async function point(x, y) {
    const r = await canvas.boundingBox();
    return [r.x + (x * r.width) / 480, r.y + (y * r.height) / 270];
  }
  async function interact(id, x, y) {
    await page.mouse.click(...(await point(x, y)));
    await g.waitForFunction((id) => window.cabinState.active === id, id);
  }
  async function shot(name) {
    await page.waitForTimeout(250);
    await canvas.screenshot({ path: join(dir, name + ".png") });
  }
  const rooms = JSON.parse(readFileSync(join(root, "game/rooms.json"))),
    manifest = JSON.parse(readFileSync(join(root, "assets.json")));
  let count = 0;
  for (const [room, r] of Object.entries(rooms)) {
    await cmd("room:" + room);
    assert.equal((await state()).place, r.place);
    for (const [id, x, y, label] of r.sprites) {
      if (!label) continue;
      const h = manifest.assets[id].size[1];
      await page.mouse.move(...(await point(x, y - h / 2)));
      await g.waitForFunction((label) => window.cabinState.focus === label, label);
      count++;
    }
  }
  console.log(count, "interactive targets");
  await cmd("reset");
  await shot("living");
  await cmd("sound");
  assert((await state()).sound);
  await interact("piano", 78, 104);
  await interact("sofa", 230, 135);
  await cmd("room:bedroom");
  await interact("book", 135, 116);
  assert.equal((await state()).reading, 1);
  await shot("study");
  await cmd("phase:night");
  assert.equal((await state()).active, "");
  await page.mouse.click(...(await point(136, 114)));
  await page.waitForTimeout(450);
  assert.equal((await state()).reading, 1);
  await interact("desk_lamp", 90, 106);
  assert((await state()).light);
  await interact("book", 135, 114);
  assert.equal((await state()).reading, 2);
  await shot("night");
  await cmd("room:kitchen");
  await cmd("phase:dusk");
  await interact("tea", 210, 174);
  await interact("plate", 260, 180);
  await shot("kitchen");
  await cmd("room:garden");
  await cmd("rain");
  assert((await state()).rain);
  await interact("chime", 291, 43);
  await interact("swing", 86, 139);
  await shot("garden");
  await page.locator("#expand").click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#expand").getAttribute("aria-pressed"), "false");
  await page.evaluate(() => (document.querySelector("#screen").style.display = "none"));
  await g.waitForFunction(() => window.cabinState.paused);
  const t = await g.evaluate(() => window.cabinTick);
  await page.waitForTimeout(650);
  assert.equal(t, await g.evaluate(() => window.cabinTick));
  await page.evaluate(() => (document.querySelector("#screen").style.display = ""));
  await g.waitForFunction((t) => !window.cabinState.paused && window.cabinTick > t, t);
  await cmd("reset");
  assert.equal((await state()).reading, 0);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await cmd("room:bedroom");
  await interact("telescope", 284, 125);
  assert.deepEqual(errors, []);
  console.log(browser.version(), "PASS", dir);
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
