import { WebGLRenderer } from "three";
import { island, places } from "./three-scene.mjs";
const $ = (id) => document.getElementById(id);
const frames = JSON.parse($("frames").textContent);
const { scene, wide, eyes, actor, position } = island();
const canvas = $("scene");
const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
let first = false,
  blocked = false,
  timer;
$("seek").max = frames.length - 1;
function display() {
  const i = Number($("seek").value),
    f = frames[i],
    aspect = canvas.clientWidth / canvas.clientHeight;
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  const hit = position(f, blocked, aspect, +$("angle").value / 100);
  actor.visible = !first;
  renderer.render(scene, first ? eyes : wide);
  canvas.dataset.hit = hit;
  const clock = [Math.floor(f.minute / 60) % 24, f.minute % 60]
    .map((t) => String(t).padStart(2, "0"))
    .join(":");
  $("now").textContent =
    `第 ${1 + Math.floor(f.minute / 1440)} 天 · ${clock}　${places[f.room][2]} ｜ ${f.action}`;
  $("goal").textContent = f.goal + " · 今日判断 " + f.used + "/8";
  $("hit").textContent =
    "视线中心：" + { book: "红色图鉴", screen: "实验挡板", other: "其他景物" }[hit];
  $("eye").textContent = first ? "切回全景" : "角色视角";
  $("wall").textContent = blocked ? "移开挡板" : "放下挡板";
  $("angle").disabled = first;
}
function stop() {
  clearInterval(timer);
  timer = null;
  $("play").textContent = "播放";
}
$("eye").onclick = () => {
  first = !first;
  display();
};
$("wall").onclick = () => {
  blocked = !blocked;
  display();
};
$("home").onclick = () => {
  stop();
  $("seek").value = 0;
  first = true;
  blocked = false;
  display();
};
$("seek").oninput = () => {
  stop();
  display();
};
$("angle").oninput = display;
$("play").onclick = () => {
  if (timer) return stop();
  if ($("seek").value === $("seek").max) $("seek").value = 0;
  $("play").textContent = "暂停";
  timer = setInterval(() => {
    if ($("seek").value === $("seek").max) return stop();
    $("seek").stepUp();
    display();
  }, 650);
};
window.onresize = display;
display();
$("fallback").hidden = true;
