import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../workbenches/ema-formal/ui/src/types.js";

const cloud = { provider: "penguin-go", modelId: "main" };
const other = { provider: "penguin-go", modelId: "other" };
const retired = { provider: "retired", modelId: "old" };
const available = { models: [cloud, other], recommended: cloud, recommendedLight: other };
const request = vi.fn();
const response = (data: object, ok = true) => ({ ok, json: async () => data });
const config = (thinkingLevel?: string, model = cloud) => response({
  model: { ...model, source: "configured" }, available, thinkingLevel, requiresModelSelection: false, requiresLightModelSelection: false,
});
function needsSelection(main: boolean, light: boolean) {
  return response({
    model: main ? null : { ...cloud, source: "configured" },
    lightModel: light ? null : { ...other, source: "configured" },
    requiresModelSelection: main, requiresLightModelSelection: light, available, thinkingLevel: "high",
  });
}
const field = () => ({
  value: "", textContent: "", innerHTML: "", disabled: false, hidden: false, style: {},
  classList: { add() {}, remove() {}, toggle() {} },
});
const fields = new Map<string, ReturnType<typeof field>>();
function el(id: string) {
  if (!fields.has(id)) fields.set(id, field());
  return fields.get(id)!;
}
const level = () => el("select-persona-thinking-level");
const status = () => el("persona-thinking-status").textContent;
const main = () => el("select-persona-model");
const light = () => el("select-persona-light-model");
const saveModel = () => el("btn-save-persona-model");
const posted = () => JSON.parse(request.mock.lastCall![1].body);
let state: AppState;
let ui: typeof import("../workbenches/ema-formal/ui/src/models.js");

function switchTo(id: string) {
  state.personaRequestSeq++;
  state.currentId = id;
  state.persona = { id, name: id };
  ui.resetPersonaModelSettings();
  ui.renderPersonaModelSettings();
}
function load(id: string, value?: string, model = cloud) {
  switchTo(id);
  request.mockResolvedValueOnce(config(value, model));
  return ui.loadPersonaModel(id);
}
function change(value: string) {
  level().value = value;
  return ui.savePersonaThinkingLevel();
}

beforeEach(async () => {
  vi.resetModules();
  fields.clear();
  request.mockReset();
  vi.stubGlobal("window", { location: { pathname: "/projects/test/" } });
  vi.stubGlobal("document", { getElementById: el });
  vi.stubGlobal("fetch", request);
  ({ state } = await import("../workbenches/ema-formal/ui/src/state.js"));
  ui = await import("../workbenches/ema-formal/ui/src/models.js");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("角色设置 · 主对话思考强度", () => {
  it("defaults legacy data to low and saves all five levels independently of both model drafts", async () => {
    await load("a");
    expect(level()).toMatchObject({ value: "low", disabled: false });
    expect(el("persona-thinking-hint").textContent).toMatch(/主对话.*不影响后台/);
    main().value = "penguin-go::other";
    ui.onPersonaModelSelectChange();
    light().value = "penguin-go::main";
    ui.onPersonaLightModelSelectChange();
    for (const value of ["medium", "high", "xhigh", "max", "low"]) {
      request.mockResolvedValueOnce(config(value, other));
      await change(value);
      expect(request.mock.lastCall![0]).toMatch(/\/persona\/model$/);
      expect(request.mock.lastCall![1].method).toBe("POST");
      expect(posted()).toEqual({ id: "a", thinkingLevel: value });
      expect(status()).toBe("已保存");
      expect(level()).toMatchObject({ value, disabled: false });
      expect(state.selectedModel).toEqual(cloud);
      expect(state.selectedLightModel).toBeNull();
      expect(main().value).toBe("penguin-go::other");
      expect(light().value).toBe("penguin-go::main");
    }
    await change("low");
    await change("invalid");
    expect(request).toHaveBeenCalledTimes(6);
    expect(level().value).toBe("low");
    expect(el("toast").textContent).toContain("已保存");
  });

  it("locks duplicate writes, rolls back failed or unconfirmed saves and permits retry", async () => {
    await load("a", "high");
    const post = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(post.promise);
    const saving = change("max");
    expect(level().disabled).toBe(true);
    expect(status()).toContain("保存中");
    expect(saveModel().disabled).toBe(true);
    await change("medium");
    await ui.savePersonaModelFromSettings();
    expect(request).toHaveBeenCalledTimes(2);
    post.resolve(response({}, false));
    await saving;
    expect(level()).toMatchObject({ value: "high", disabled: false });
    expect(saveModel().disabled).toBe(false);
    expect(el("toast").textContent).toContain("已恢复");
    request.mockResolvedValueOnce(response({ ok: true }));
    await change("medium");
    expect(level().value).toBe("high");
    request.mockResolvedValueOnce(config("medium"));
    await change("medium");
    expect(level().value).toBe("medium");
  });

  it("clears the field before the next persona's GET, ignores stale reads, and recovers from a read error", async () => {
    await load("a", "max");
    state.loadingPersonaId = "b";
    ui.renderThinkingLevel();
    expect(level()).toMatchObject({ value: "", disabled: true });
    state.loadingPersonaId = null;
    switchTo("b");
    expect(level()).toMatchObject({ value: "", disabled: true });
    const slow = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(slow.promise);
    const first = ui.loadPersonaModel("b");
    await change("low");
    expect(request).toHaveBeenCalledTimes(2);
    await load("c", "medium");
    slow.resolve(needsSelection(true, true));
    await first;
    expect(level()).toMatchObject({ value: "medium", disabled: false });
    request.mockRejectedValueOnce(new Error("offline"));
    await ui.loadPersonaModel("c");
    expect(level()).toMatchObject({ value: "", disabled: true });
    expect(el("btn-retry-persona-thinking").hidden).toBe(false);
    request.mockResolvedValueOnce(config("xhigh"));
    await ui.loadPersonaModel("c", true);
    expect(level()).toMatchObject({ value: "xhigh", disabled: false });
    expect(el("btn-retry-persona-thinking").hidden).toBe(true);
  });

  it("does not overwrite a model and level saved before the initial model GET finishes", async () => {
    state.models = available.models;
    switchTo("a");
    const initial = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(initial.promise);
    const reading = ui.loadPersonaModel("a");
    main().value = "penguin-go::other";
    ui.onPersonaModelSelectChange();
    light().value = "auto";
    ui.onPersonaLightModelSelectChange();
    request.mockResolvedValueOnce(config("low", other));
    await ui.savePersonaModelFromSettings();
    request.mockResolvedValueOnce(config("high", other));
    await change("high");
    initial.resolve(config("low", cloud));
    await reading;
    expect(state.selectedModel).toEqual(other);
    expect(level()).toMatchObject({ value: "high", disabled: false });
  });

  it("isolates a late failure from another persona's in-flight save", async () => {
    await load("a", "low");
    const a = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(a.promise);
    const first = change("max");
    await load("b", "high");
    const b = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(b.promise);
    const second = change("xhigh");
    expect(posted()).toEqual({ id: "b", thinkingLevel: "xhigh" });
    a.reject(new Error("offline"));
    await first;
    expect(el("toast").textContent).toBe("");
    expect(level()).toMatchObject({ value: "xhigh", disabled: true });
    b.resolve(config("xhigh"));
    await second;
    expect(level()).toMatchObject({ value: "xhigh", disabled: false });
  });

  it("ignores a stale GET crossing an A → B → A save", async () => {
    await load("a", "low");
    const post = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(post.promise);
    const saving = change("high");
    await load("b", "medium");
    switchTo("a");
    const get = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(get.promise);
    const reloading = ui.loadPersonaModel("a");
    post.resolve(config("high"));
    await saving;
    get.resolve(config("low"));
    await reloading;
    expect(level()).toMatchObject({ value: "high", disabled: false });
    expect(el("toast").textContent).toBe("");
  });

  it("keeps model-only POST and create presets separate from thinking", async () => {
    await load("a", "max");
    main().value = "penguin-go::other";
    ui.onPersonaModelSelectChange();
    expect(level().disabled).toBe(false);
    request.mockResolvedValueOnce(config("max", other));
    const saving = ui.savePersonaModelFromSettings();
    expect(level().disabled).toBe(true);
    await saving;
    expect(posted()).toEqual({ id: "a", ...other, projectId: "test", lightMode: "auto" });
    expect(level()).toMatchObject({ value: "max", disabled: false });
    state.identityMode = "create";
    ui.renderPersonaModelSettings();
    expect(level()).toMatchObject({ value: "low", disabled: true });
    await change("medium");
    main().value = "penguin-go::other";
    ui.onPersonaModelSelectChange();
    await ui.savePersonaModelFromSettings();
    expect(state.createModel).toEqual(other);
    expect(state.createModelPreset).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    state.identityMode = "edit";
    ui.renderPersonaModelSettings();
    expect(level().value).toBe("max");
  });

  it.each([[true, false], [false, true], [true, true]])(
    "clears only retired slots (main=%s, light=%s) and requires an explicit Penguin choice",
    async (needsMain, needsLight) => {
      switchTo("a");
      const stale = { id: "a", name: "a", model: needsMain ? retired : cloud, lightModel: needsLight ? retired : other };
      const b = { id: "b", name: "b", model: other, lightModel: cloud };
      state.persona = { ...stale };
      state.personas = [{ ...stale }, { ...b }];
      state.selectedModel = stale.model;
      state.selectedLightModel = stale.lightModel;
      state.personaModelSource = state.personaLightModelSource = "configured";
      request.mockResolvedValueOnce(needsSelection(needsMain, needsLight));
      await ui.loadPersonaModel("a");
      request.mockResolvedValueOnce(response(available));
      await ui.loadAvailableModels();
      expect(state.selectedModel).toEqual(needsMain ? null : cloud);
      expect(state.selectedLightModel).toEqual(needsLight ? null : other);
      expect(state.personaModelSource).toBe(needsMain ? null : "configured");
      expect(state.personaLightModelSource).toBe(needsLight ? null : "configured");
      for (const entry of [state.persona, state.personas[0]]) {
        expect(entry.model).toEqual(needsMain ? undefined : cloud);
        expect(entry.lightModel).toEqual(needsLight ? undefined : other);
      }
      expect(state.personas[1]).toEqual(b);
      expect(main()).toMatchObject({ disabled: false, value: needsMain ? "" : "penguin-go::main" });
      expect(light()).toMatchObject({ disabled: false, value: needsLight ? "" : "penguin-go::other" });
      expect(main().innerHTML + light().innerHTML).not.toContain("retired");
      expect(el("persona-thinking-hint").textContent).toMatch(/已停用.*Penguin.*保存/);
      if (needsMain) expect(el("model-trigger-label").textContent).toContain("重选");
      if (needsLight) expect(el("persona-light-model-status").textContent).toContain("重选");
      await change("max");
      await ui.savePersonaModelFromSettings();
      expect(request).toHaveBeenCalledTimes(2);
      if (needsMain) {
        main().value = "penguin-go::other";
        ui.onPersonaModelSelectChange();
      }
      if (needsLight) {
        expect(light().value).toBe("");
        light().value = "auto";
        ui.onPersonaLightModelSelectChange();
      }
      expect(level().disabled).toBe(true);
      expect(saveModel().disabled).toBe(false);
      const selected = needsMain ? other : cloud;
      request.mockResolvedValueOnce(response({
        model: { ...selected, source: "configured" }, thinkingLevel: "high",
        lightModel: { ...other, source: needsLight ? "auto_light" : "configured" },
        requiresModelSelection: false, requiresLightModelSelection: false,
      }));
      await ui.savePersonaModelFromSettings();
      expect(posted()).toEqual({
        id: "a", ...selected, projectId: "test",
        ...(needsLight ? { lightMode: "auto" } : { lightMode: "custom", lightProvider: other.provider, lightModelId: other.modelId }),
      });
      expect(state.selectedModel).toEqual(selected);
      expect(level()).toMatchObject({ disabled: false, value: "high" });
      expect(el("persona-thinking-hint").textContent).not.toContain("已停用");
    },
  );

  it("ignores a late model save for A while B still needs to reselect its light model", async () => {
    switchTo("a");
    request.mockResolvedValueOnce(needsSelection(true, false));
    await ui.loadPersonaModel("a");
    main().value = "penguin-go::other";
    ui.onPersonaModelSelectChange();
    const post = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(post.promise);
    const saving = ui.savePersonaModelFromSettings();
    switchTo("b");
    request.mockResolvedValueOnce(needsSelection(false, true));
    await ui.loadPersonaModel("b");
    post.resolve(config("max", other));
    await saving;
    expect(state.selectedModel).toEqual(cloud);
    expect(state.selectedLightModel).toBeNull();
    expect(light().value).toBe("");
    expect(level().disabled).toBe(true);
    expect(el("persona-thinking-hint").textContent).toContain("后台轻量模型");
    expect(el("toast").textContent).toBe("");
  });

  it("keeps reselection pending after failure and isolates it from create and other personas", async () => {
    switchTo("a");
    request.mockResolvedValueOnce(needsSelection(true, true));
    await ui.loadPersonaModel("a");
    main().value = "penguin-go::main";
    ui.onPersonaModelSelectChange();
    light().value = "penguin-go::other";
    ui.onPersonaLightModelSelectChange();
    request.mockResolvedValueOnce(response({ ok: false }, false));
    await ui.savePersonaModelFromSettings();
    expect(posted()).toMatchObject({ lightMode: "custom", lightModelId: "other" });
    expect(main().value).toBe("penguin-go::main");
    expect(light().value).toBe("penguin-go::other");
    request.mockResolvedValueOnce(needsSelection(true, true));
    await ui.savePersonaModelFromSettings();
    expect(el("toast").textContent).toContain("保存模型失败");
    expect(state.selectedModel).toBeNull();
    expect(state.selectedLightModel).toBeNull();
    expect(level().disabled).toBe(true);
    expect(el("persona-thinking-hint").textContent).toContain("已停用");
    state.identityMode = "create";
    ui.renderPersonaModelSettings();
    expect(main().value).toBe("penguin-go::main");
    expect(level()).toMatchObject({ disabled: true, value: "low" });
    state.identityMode = "edit";
    await load("b", "max");
    expect(level()).toMatchObject({ disabled: false, value: "max" });
    expect(el("persona-thinking-hint").textContent).not.toContain("已停用");
  });
});
