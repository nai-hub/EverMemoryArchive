// The very same geometry drives Node raycasts and both browser cameras.
import * as T from "three";
export const places = {
  bedroom: [-4, -2, "卧室"],
  living: [0, -2, "客厅"],
  kitchen: [0, 2, "厨房"],
  garden: [4, -2, "庭院"],
  beach: [8, -2, "海滩"],
};
export function island() {
  const scene = new T.Scene(),
    unit = new T.BoxGeometry(),
    crown = new T.IcosahedronGeometry(0.5),
    colors = new Map();
  function tile(color, x, y, z, w, h, d, parent = scene, geo = unit) {
    if (!colors.has(color))
      colors.set(color, new T.MeshLambertMaterial({ color, flatShading: true }));
    const obj = new T.Mesh(geo, colors.get(color));
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    parent.add(obj);
    return obj;
  }
  const sky = new T.HemisphereLight(0xfff8df, 0xdab79c, 2),
    sun = new T.DirectionalLight(0xfff2d0, 2.2);
  sun.position.set(-4, 9, 6);
  scene.add(sky, sun);
  const sea = tile(0x76cece, 1, -0.54, 0, 50, 0.3, 42);
  for (let i = 0; i < 70; i++)
    tile(
      0xa1e2d6,
      ((i * 13) % 29) - 13,
      -0.38,
      ((i * 11) % 23) - 11,
      0.35 + (i % 5) * 0.2,
      0.01,
      0.06,
    );
  for (const [room, [x, z]] of Object.entries(places)) {
    const inside = x < 4;
    tile(0xd59467, x, -0.31, z, 4, 0.45, 4);
    tile(inside ? 0xf2cb98 : x === 4 ? 0x94bc68 : 0xffdf9f, x, -0.06, z, 4, 0.12, 4);
    if (inside) {
      for (let j = 0; j < 8; j++) tile(0xe4b37c, x, 0.003, z + j * 0.5 - 1.99, 3.98, 0.005, 0.025);
      if (z < 0) {
        tile(0xffecd5, x, 1, z - 1.95, 4, 2, 0.12);
        tile(0xc87e55, x, 2, z - 1.95, 4, 0.12, 0.2);
        tile(0xb4775a, x, 1.18, z - 1.87, 1.5, 1.13, 0.11);
        tile(0x8ed5e9, x, 1.18, z - 1.8, 1.35, 0.97, 0.08);
        tile(0xffecd5, x, 1.18, z - 1.74, 0.07, 1, 0.05);
        tile(0xffecd5, x, 1.18, z - 1.74, 1.4, 0.07, 0.05);
      }
      tile(0xffefd5, x - 1.95, 0.91, z, 0.13, 1.82, 4);
      tile(0xbc7550, x - 1.95, 1.85, z, 0.19, 0.1, 4);
    }
  }
  for (const [x, z] of [
    [-4, 2],
    [-8, -2],
    [4, 2],
  ]) {
    tile(0xe4b486, x, -0.29, z, 4, 0.46, 4);
    tile(0x87b569, x, -0.06, z, 4, 0.12, 4);
    for (const k of [-1, 0.8]) {
      tile(0x815d42, x + k, 0.62, z + k, 0.27, 1.24, 0.25);
      tile(0x4c9764, x + k, 1.58, z + k, 1.85, 2.1, 1.85, scene, crown);
      tile(0x81b956, x + k, 2.32, z + k, 1.32, 1.65, 1.32, scene, crown);
    }
  }
  tile(0xb87754, -4.6, 0.22, -2.5, 1.6, 0.44, 2.6);
  tile(0x7094bc, -4.6, 0.55, -2.5, 1.57, 0.27, 2.4);
  tile(0xfff6ed, -4.6, 0.74, -3.2, 1.22, 0.18, 0.56);
  tile(0x608882, 0, 0.43, 1, 3.3, 0.86, 1);
  tile(0xf0e7d1, 0, 0.89, 1, 3.5, 0.11, 1.1);
  for (const x of [-1, -0.27]) tile(0x384852, x, 0.96, 1, 0.58, 0.03, 0.54);
  for (let i = 0; i < 12; i++)
    tile(
      i % 2 ? 0xf2b043 : 0xf38f96,
      3 + (i % 4) * 0.51,
      0.19,
      -3.6 + Math.floor(i / 4) * 0.41,
      0.25,
      0.36,
      0.24,
      scene,
      crown,
    );
  tile(0x86502f, 8, 1, -3, 0.08, 2, 0.08);
  tile(0xff765c, 8, 2, -3, 2, 0.12, 2);
  tile(0xffedd4, 8, 2.08, -3, 0.65, 0.05, 2);
  tile(0x925d49, 0, 0.34, -2.9, 0.22, 0.68, 0.22);
  tile(0xd89261, 0, 0.7, -2.9, 1.9, 0.12, 0.9);
  const book = tile(0xfb274b, 0, 0.88, -2.85, 0.72, 0.23, 0.48);
  book.material = new T.MeshBasicMaterial({ color: 0xfb274b });
  const screen = tile(0x267078, 3, 0.95, -1.98, 1.65, 1.9, 0.1);
  const actor = new T.Group();
  scene.add(actor);
  for (const x of [-0.12, 0.12]) tile(0x354959, x, 0.19, 0, 0.17, 0.38, 0.17, actor);
  tile(0xe56542, 0, 0.59, 0, 0.58, 0.56, 0.42, actor);
  tile(0xffcb91, 0, 1.11, 0, 0.59, 0.52, 0.52, actor);
  tile(0x493141, 0, 1.39, 0, 0.68, 0.2, 0.62, actor);
  tile(0xfebb3e, 0, 1.53, 0, 0.85, 0.11, 0.8, actor);
  for (const x of [-0.13, 0.13]) tile(0x412936, x, 1.14, 0.267, 0.06, 0.09, 0.02, actor);
  const eyes = new T.PerspectiveCamera(62, 1, 0.04, 70),
    wide = new T.OrthographicCamera(-12, 12, 7, -7, 0.1, 80);
  const ray = new T.Raycaster();
  function position(f, blocked, aspect = 1.7, azimuth = 0.38) {
    const [x, z] = places[f.room];
    actor.position.set(x, 0, z + 1.04);
    actor.rotation.y = Math.PI;
    eyes.position.set(x, 1.15, z + 1.04);
    eyes.lookAt(x, 0.88, z - 0.85);
    eyes.aspect = aspect;
    eyes.updateProjectionMatrix();
    eyes.updateMatrixWorld();
    wide.position.set(1 + 19 * Math.sin(azimuth), 15, 19 * Math.cos(azimuth));
    wide.lookAt(1, 0, -0.15);
    const size = Math.max(6.8, 11.8 / aspect);
    wide.top = size;
    wide.bottom = -size;
    wide.left = -size * aspect;
    wide.right = size * aspect;
    wide.updateProjectionMatrix();
    screen.visible = blocked;
    screen.position.x = 0;
    sea.position.y = f.tide === "high" ? -0.54 : -0.65;
    const day = f.light;
    scene.background = new T.Color(day ? 0xa3dfed : 0x394f75);
    sky.intensity = day ? 2 : 0.75;
    sun.intensity = !day ? 0.14 : f.weather === "rain" ? 0.65 : 2.2;
    scene.updateMatrixWorld(true);
    ray.setFromCamera(new T.Vector2(0, 0), eyes);
    const objects = scene.children.filter((obj) => obj.isMesh && obj.visible);
    const hit = ray.intersectObjects(objects, false)[0]?.object;
    return hit === book ? "book" : hit === screen ? "screen" : "other";
  }
  return { scene, wide, eyes, actor, position };
}
