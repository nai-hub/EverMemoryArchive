import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../packages");
function json(dir, name) {
  return JSON.parse(readFileSync(join(dir, name), "utf8"));
}

test("Penguin discovers three personas and three worlds through the built studio module", async () => {
  const main = join(root, "use-ema");
  const {
    default: studio,
    USE_EMA_PACKAGE,
    USE_EMA_API_PREFIX,
  } = await import(pathToFileURL(join(main, "dist/index.js")));
  const name = studio.modules[0].name;
  assert.equal(USE_EMA_PACKAGE, "@local/ema-formal");
  assert.equal(json(main, "package.json").name, USE_EMA_PACKAGE);
  const contributions = json(main, "ifaces.json").modules[name].contributes;
  const [card] = contributions["PluginLibraryModule.cards"];
  const [workbench] = contributions["PluginLibraryModule.workbenches"];
  const [skill] = contributions["PluginLibraryModule.skills"];
  const [route] = contributions["HttpModule.routes"];
  assert.equal(route.auth, "user");
  assert.equal(route.prefix, USE_EMA_API_PREFIX);
  assert.equal(route.prefix, "/api/plugins/" + USE_EMA_PACKAGE);
  assert.equal(card.onboarding, workbench.name);
  assert.equal(json(main, workbench.path + "/package.json").penguin.appCenter.tab, workbench.name);
  for (const file of [
    card.icon,
    skill.path + "/SKILL.md",
    workbench.path + "/ui/index.html",
    workbench.path + "/ui/dist/app.js",
    "dist/silk.wasm",
  ]) {
    assert.ok(existsSync(join(main, file)), file);
  }
  for (const [folder, slot, key, expected] of [
    ["persona-aoi-rei", "personas", "personaId", "aoi_rei"],
    ["persona-atori", "personas", "personaId", "atori"],
    ["persona-sakana", "personas", "personaId", "sakana-kawaii"],
    ["world-web", "worlds", "worldId", "web"],
    ["world-qqbot", "worlds", "worldId", "qqbot"],
    ["world-bilibili", "worlds", "worldId", "bilibili"],
  ]) {
    const dir = join(root, "ema-" + folder);
    const { default: plugin } = await import(pathToFileURL(join(dir, "dist/index.js")));
    const [Module] = plugin.modules;
    const { contributes } = json(dir, "ifaces.json").modules[Module.name];
    const entries = contributes[name + "." + slot];
    assert.equal(entries?.length, 1, folder);
    assert.equal(entries[0][key], expected);
    assert.equal(entries[0].packageName, json(dir, "package.json").name);
    const instance = new Module();
    if (slot === "personas") assert.equal(instance.persona().personaDir, join(dir, "persona"));
    else assert.equal(typeof instance.world, "function");
  }
});
