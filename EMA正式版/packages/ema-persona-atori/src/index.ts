/**
 * @local/ema-formal-persona-atori — Built-in EMA Studio character card plugin for Atori (`atori`).
 *
 * Contributes the character card to `EmaFormalPlugin.personas` so `@local/ema-formal`
 * discovers and serves 亚托莉 automatically without copying package assets until mutated.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";

export const PACKAGE_NAME = "@local/ema-formal-persona-atori";
export const PERSONA_ID = "atori";

export function resolveAtoriPersonaDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../persona");
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "formal-ema-persona-atori.card",
        title: "EMA Persona · Atori",
        titleZh: "EMA 角色卡 · 亚托莉 (ATRI)",
        descriptionZh:
          "EMA 正式版 角色卡：亚托莉（ATRI -My Dear Moments-，自称「高性能」的元气仿生人少女），注册至 EmaFormalPlugin.personas。",
        shortDescription: "Built-in EMA Studio companion character card: Atori (亚托莉).",
        shortDescriptionZh: "EMA 正式版 角色卡：亚托莉（高性能仿生人少女）。",
        category: "learning-life",
        icon: "avatar.png",
        preinstall: false,
      },
    ],
    "EmaFormalPlugin.personas": [
      {
        id: "formal-ema-persona-atori.persona",
        personaId: "atori",
        name: "亚托莉",
        displayName: "亚托莉",
        description:
          "《ATRI -My Dear Moments-》的高性能仿生人少女。元气直率、骄傲自豪又温柔细腻，喜欢螃蟹料理、看书和与重要之人共度每一天。",
        packageName: "@local/ema-formal-persona-atori",
      },
    ],
  },
})
export class EmaPersonaAtoriPlugin {
  @Bind("formal-ema-persona-atori.persona") persona = () => ({
    personaDir: resolveAtoriPersonaDir(),
    packageName: PACKAGE_NAME,
  });
}

const plugin: Plugin = { modules: [EmaPersonaAtoriPlugin] };
export default plugin;
