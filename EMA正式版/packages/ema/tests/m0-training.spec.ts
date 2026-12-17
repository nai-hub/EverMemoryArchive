import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";
import { buildPersonaTomlDataset } from "../src/training/persona-toml.js";

describe("M0 persona training cards", () => {
  it.each([
    ["aoi-rei", "aoi_rei", "苍星怜", 1],
    ["atori", "atori", "亚托莉", 3],
    ["sakana", "sakana-kawaii", "大肥鱼", 25],
  ] as const)("washes %s using only its own target lines", (pkg, personaId, name, count) => {
    const dir = new URL(`../../ema-persona-${pkg}/persona/`, import.meta.url);
    const read = (file: string) => parse(readFileSync(new URL(file, dir), "utf8"));
    const bundle = buildPersonaTomlDataset({
      personaId,
      parsedPersonaToml: read("persona.toml"),
      parsedChaptersToml: read("script/chapters.toml"),
      parsedAutonomyToml: pkg === "sakana" ? read("script/autonomy.toml") : null,
    });
    expect(bundle.washedDataset.targetCharacter).toBe(name);
    expect(bundle.washedDataset.scenes).toHaveLength(count);
    for (const scene of bundle.washedDataset.scenes) {
      expect(scene.turns.length).toBeGreaterThan(0);
      for (const turn of scene.turns) {
        expect(turn.gtActionLines.every((line) => line.speaker === name)).toBe(true);
      }
    }
    if (pkg === "sakana") {
      expect(bundle.initialPersonality.goldenExemplars?.length).toBeGreaterThan(0);
    } else {
      expect(bundle.washedDataset.stats.explicitTargetMonologues).toBe(count);
      expect(bundle.washedDataset.stats.totalTurnBundles).toBe(count);
      expect(JSON.stringify(bundle.initialPersonality)).not.toMatch(/鱼鱼|铁饭盆|大肥鱼/);
      expect(bundle.washedDataset.scenes[0].setting).not.toBe("未知");
    }
  });

  it("keeps another card's dialogue out of target actions", () => {
    const options = {
      personaId: "atori",
      parsedPersonaToml: {
        persona: { id: "atori", name: "亚托莉" },
        dataset: { target_character: "小亚", protagonist_character: "小云" },
      },
      parsedChaptersToml: {
        chapters: [{
          id: "chapter_06",
          lines: [
            { speaker: "player", type: "dialogue", text: "早" },
            { speaker: "sakana", type: "dialogue", text: "别人的台词" },
            { speaker: "atori", type: "monologue", text: "天气很好" },
            { speaker: "atori", type: "dialogue", text: "暖和" },
          ],
        }],
      },
    };
    const bundle = buildPersonaTomlDataset(options);
    const [turn] = bundle.washedDataset.scenes[0].turns;
    expect(turn.inputLines.map((line) => line.speaker)).toEqual(["小云", "sakana"]);
    expect(turn.gtActionLines.map((line) => line.speaker)).toEqual(["小亚", "小亚"]);
    expect(bundle.initialPersonality.goldenExemplars).toBeUndefined();
    expect(() => buildPersonaTomlDataset({ ...options, personaId: "aoi_rei" })).toThrow(/Persona ID/);
  });
});
