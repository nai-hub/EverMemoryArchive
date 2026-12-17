// Offline builder. Requires already unpacked three@0.180.0 and a local esbuild binary.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
const [run, three, bin] = process.argv.slice(2).map((x) => resolve(x));
const src = import.meta.dirname;
assert.equal(JSON.parse(readFileSync(join(three, "package.json"))).version, "0.180.0");
const frames = JSON.parse(readFileSync(join(run, "attention-8", "frames.json"))).slice(0, -1);
const bundle = (entry, format) =>
  execFileSync(
    bin,
    [
      join(src, entry),
      "--bundle",
      "--minify",
      "--format=" + format,
      "--alias:three=" + join(three, "build/three.module.js"),
    ],
    { encoding: "utf8", maxBuffer: 3000000 },
  );
const code = bundle("three-scene.mjs", "esm");
const { island } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
const { position } = island();
for (const f of frames) {
  assert.equal(position(f, false) === "book", f.visible.includes("book"));
  if (f.room === "living") assert.equal(position(f, true), "screen");
}
const hits = [false, true, false].map((b) => position(frames[0], b));
assert.deepEqual(hits, ["book", "screen", "book"]);
console.log("Node Three.js PASS", frames.length, "frames", hits);
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;"><title>岸边小屋 · 立体视角</title>
<style>*{box-sizing:border-box}body{background:#eef4ef;color:#184343;font:16px/1.6 system-ui;margin:16px auto;padding:0 14px;max-width:1060px}h1{font-size:24px;margin:.3em 0}small{font-size:13px;color:#47706e}canvas{width:100%;height:clamp(275px,52vw,550px);display:block;border-radius:16px;background:#a3dfed}div,nav{display:flex;align-items:center;flex-wrap:wrap;gap:10px;justify-content:space-between;margin:10px 0}button{border:0;border-radius:24px;color:#fff;background:#176c68;font:inherit;padding:7px 14px;cursor:pointer}button:hover{background:#255658}input{accent-color:#c95837;vertical-align:middle}#seek{width:100%}#hit{color:#ae4423}pre{white-space:pre-wrap}</style>
<div><h1>岸边小屋 · 立体视角</h1><small>THREE.JS 180　/　GODOT × EMA　/　8 次档</small></div>
<p id="fallback">需要支持 WebGL 2 的浏览器。若画面未载入，请使用平面回放。</p>
<canvas id="scene"></canvas><div><strong id="now"></strong><span id="goal"></span><b id="hit"></b></div>
<input id="seek" aria-label="时间" type="range" min="0" value="0">
<nav><button id="play">播放</button><button id="eye">角色视角</button><button id="home">定位图鉴</button><button id="wall">放下挡板</button><label>旋转 <input id="angle" type="range" min="-120" max="120" value="38"></label></nav>
<p>试试「定位图鉴」再开合挡板，比较眼前画面与中心射线。挡板只用于视觉实验，不会改变存档。</p><small>合成策略七日回放 · 场景为固定布景，位置按房间映射，未模拟每件物品或完整视野。角色朝向为演示设定，非模型真实视觉。</small>
<details><summary>Three.js 许可</summary><pre>${readFileSync(join(three, "LICENSE"), "utf8")}</pre></details>
<script id="frames" type="application/json">${JSON.stringify(frames).replaceAll("<", "\\u003c")}</script>
<script>${bundle("three-view.mjs", "iife").replaceAll("</script", "<\\/script")}</script></html>`;
writeFileSync(join(run, "three.html"), html, { flag: "wx" });
