import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const { chromium } = createRequire(new URL("../../packages/use-ema/package.json", import.meta.url))(
  "playwright",
);
const browser = await chromium.launch({
  executablePath: "/opt/google/chrome/chrome",
  headless: true,
  timeout: 12000,
  args: ["--use-gl=angle", "--use-angle=swiftshader"],
});
try {
  console.log(browser.version());
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } }),
      errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (!r.url().startsWith("file:")) errors.push(r.url());
    });
    await page.goto(pathToFileURL(resolve(process.argv[2])).href);
    assert.deepEqual(errors, []);
    assert(await page.isHidden("#fallback"));
    const probe = () =>
      page.evaluate(() => {
        const canvas = document.getElementById("scene"),
          gl = canvas.getContext("webgl2");
        const rgba = new Uint8Array(4);
        gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        return {
          hit: canvas.dataset.hit,
          pixel: Array.from(rgba),
          error: gl.getError(),
          w: document.documentElement.scrollWidth,
        };
      });
    await page.click("#home");
    const a = await probe();
    await page.click("#wall");
    const b = await probe();
    await page.click("#wall");
    const c = await probe();
    console.log(width, a, b, c);
    assert.deepEqual(a, c);
    assert.equal(a.hit, "book");
    assert.equal(b.hit, "screen");
    assert(a.pixel[0] > 220 && a.pixel[1] < 80 && b.pixel[0] < 100 && b.pixel[1] > b.pixel[0]);
    assert(a.w <= width && !a.error && !b.error);
    await page.click("#eye");
    await page.click("#play");
    await page.waitForFunction(() => document.getElementById("seek").value !== "0");
    await page.click("#play");
    await page.locator("#seek").press("End");
    assert.match(await page.innerText("#now"), /第 7 天/);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Three WebGL PASS");
} finally {
  await browser.close();
}
