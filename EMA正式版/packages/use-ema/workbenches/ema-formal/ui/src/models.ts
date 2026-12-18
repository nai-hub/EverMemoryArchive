import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type {
  ChatModelOption,
  PersonaDetail,
  PersonaEffectiveLightModel,
  PersonaEffectiveModel,
  PersonaLightModelSource,
  PersonaModelConfig,
  PersonaModelSource,
} from "./types.js";

export type LightModelSelection =
  | { mode: "auto" }
  | { mode: "custom"; provider: string; modelId: string };

export function isPersonaModelSaving(personaId: string = state.currentId): boolean {
  return Boolean(personaId && state.savingModelPersonaIds.has(personaId));
}

export function modelKeyOf(
  m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined,
): string {
  return m && m.provider && m.modelId ? `${m.provider}::${m.modelId}` : "";
}

export function parseModelKey(val: string): PersonaModelConfig | null {
  const idx = val.indexOf("::");
  if (idx <= 0 || idx + 2 >= val.length) return null;
  const provider = val.slice(0, idx).trim();
  const modelId = val.slice(idx + 2).trim();
  if (!provider || !modelId) return null;
  return { provider, modelId };
}

export function findModelOption(
  m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined,
): ChatModelOption | undefined {
  const key = modelKeyOf(m);
  if (!key) return undefined;
  return state.models.find((item) => modelKeyOf(item) === key);
}

export function modelDisplayName(
  m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined,
): string {
  if (!m) return "";
  return findModelOption(m)?.displayName || m.modelId;
}

export function closeModelDropdown(): void {}

// A model list supplies choices, never confirmation of a role's effective model.
interface RequiredSelection {
  main: boolean;
  light: boolean;
}
const requiredSelections = new Map<string, RequiredSelection>();

function updateRequiredSelection(personaId: string, data: {
  requiresModelSelection?: boolean;
  requiresLightModelSelection?: boolean;
}): void {
  const main = data.requiresModelSelection === true;
  const light = data.requiresLightModelSelection === true;
  if (!main && !light) {
    requiredSelections.delete(personaId);
    return;
  }
  requiredSelections.set(personaId, { main, light });
  for (const entry of [state.persona, state.personas.find((p) => p.id === personaId)]) {
    if (entry?.id !== personaId) continue;
    if (main) delete entry.model;
    if (light) delete entry.lightModel;
  }
  if (state.currentId !== personaId) return;
  if (main) {
    state.selectedModel = null;
    state.personaModelSource = null;
  }
  if (light) {
    state.selectedLightModel = null;
    state.personaLightModelSource = null;
  }
}

function getPersonaModelBadgeMeta(
  pendingChanges: boolean,
): { text: string; toneClass: "" | "status-configured" | "status-pending" } {
  if (state.identityMode === "create") {
    if (!state.models.length) {
      return { text: "未配置模型", toneClass: "" };
    }
    if (state.createModelPreset) {
      return { text: "已预设初始模型", toneClass: "status-configured" };
    }
    const targetKey = modelKeyOf(state.createModel || state.recommendedModel || state.models[0]);
    const recKey = modelKeyOf(state.recommendedModel);
    if (recKey && targetKey === recKey) {
      return { text: "系统推荐默认", toneClass: "" };
    }
    return { text: "待确认初始模型", toneClass: "status-pending" };
  }

  if (isPersonaModelSaving()) {
    return { text: "保存中...", toneClass: "" };
  }
  if (pendingChanges) {
    return { text: "待保存", toneClass: "status-pending" };
  }
  if (requiredSelections.get(state.currentId)?.main) {
    return { text: "待重选", toneClass: "status-pending" };
  }
  const source = state.personaModelSource;
  if (source === "configured") {
    return { text: "已设为角色默认", toneClass: "status-configured" };
  }
  if (source === "override") {
    return { text: "会话临时覆盖", toneClass: "" };
  }
  if (source === "recommended") {
    return { text: "系统推荐默认", toneClass: "" };
  }
  if (source === "fallback") {
    return { text: "系统兜底默认", toneClass: "" };
  }
  if (!state.models.length) {
    return { text: "未配置模型", toneClass: "" };
  }
  return { text: "加载中...", toneClass: "" };
}

function getPersonaLightModelBadgeMeta(
  pendingChanges: boolean,
): { text: string; toneClass: "" | "status-configured" | "status-pending" | "status-auto" } {
  const autoTarget = state.recommendedLight || state.recommendedModel || state.models[0] || null;
  const autoTargetName = autoTarget ? modelDisplayName(autoTarget) : "";

  if (state.identityMode === "create") {
    if (!state.models.length) {
      return { text: "未配置模型", toneClass: "" };
    }
    return {
      text: autoTargetName ? `自动低价 (${autoTargetName})` : "自动低价",
      toneClass: "status-auto",
    };
  }

  if (isPersonaModelSaving()) {
    return { text: "保存中...", toneClass: "" };
  }
  if (pendingChanges) {
    return { text: "待保存", toneClass: "status-pending" };
  }
  if (requiredSelections.get(state.currentId)?.light) {
    return { text: "待重选", toneClass: "status-pending" };
  }
  const source = state.personaLightModelSource;
  if (source === "configured" && state.selectedLightModel) {
    return { text: "已指定", toneClass: "status-configured" };
  }
  if (source === "auto_light" || source === "recommended" || source === "fallback") {
    return {
      text: autoTargetName ? `自动低价 (${autoTargetName})` : "自动低价",
      toneClass: "status-auto",
    };
  }
  if (!state.models.length) {
    return { text: "未配置模型", toneClass: "" };
  }
  return { text: "加载中...", toneClass: "" };
}

type ThinkingLevel = "low" | "medium" | "high" | "xhigh" | "max";
interface ThinkingSetting {
  personaId: string;
  level: ThinkingLevel | null;
  status: "自动保存" | "保存中…" | "已保存" | "保存失败" | "读取失败";
}

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return value === "low" || value === "medium" || value === "high" || value === "xhigh" || value === "max";
}

let thinking: ThinkingSetting | null = null;
const thinkingWrites = new Map<string, ThinkingSetting>();

function currentThinking(): ThinkingSetting | null {
  return state.identityMode === "edit" && !state.loadingPersonaId && thinking?.personaId === state.currentId
    ? thinking : null;
}

export function renderThinkingLevel(): void {
  const select = selectById("select-persona-thinking-level");
  const badge = document.getElementById("persona-thinking-status");
  const hint = document.getElementById("persona-thinking-hint");
  const retry = buttonById("btn-retry-persona-thinking");
  if (!select || !badge || !hint || !retry) return;

  const create = state.identityMode === "create";
  const setting = currentThinking();
  const picked = parseModelKey(selectById("select-persona-model")?.value || "");
  const required = !create && !state.loadingPersonaId && requiredSelections.get(state.currentId);
  const busy = isPersonaModelSaving() || thinkingWrites.has(state.currentId);
  select.disabled = !setting?.level || !picked || !!required || busy;
  select.value = create ? "low" : required ? "" : setting?.level ?? "";
  retry.hidden = setting?.status !== "读取失败";
  retry.disabled = busy;

  let status: string = setting?.status ?? "加载中…";
  let message = "思考强度仅用于网页、QQ 等主对话，不影响后台轻量模型。实际效果取决于模型支持。";
  if (create) {
    status = "默认低";
    message = "新角色的思考强度默认为低，创建后可在这里调整。";
  } else if (required) {
    status = "待重选";
    const target = required.main && required.light ? "主对话模型和后台轻量模型"
      : required.main ? "主对话模型" : "后台轻量模型";
    message = `原模型已停用，请重选 Penguin ${target}并点击「保存模型」后再调整思考强度。`;
    if (required.light) message += "后台轻量模型也可选「自动选择低价模型」。";
  } else if (setting?.status === "读取失败") {
    message = "未能读取思考强度，请重新加载后再调整。";
  } else if (setting && !picked) {
    status = "未配置模型";
    message = "请先配置主对话模型。";
  } else if (setting?.status === "保存失败") {
    message = "思考强度保存失败，已恢复原值。请重新选择。";
  }
  hint.textContent = message;
  badge.textContent = status;
  badge.classList.toggle("status-configured", status === "已保存");
  badge.classList.toggle("status-pending", status === "保存失败" || status === "读取失败");
}

export async function savePersonaThinkingLevel(): Promise<void> {
  const select = selectById("select-persona-thinking-level");
  const setting = currentThinking();
  const level = select?.value;
  if (
    !select || select.disabled || !setting?.level || !isThinkingLevel(level) ||
    level === setting.level || requiredSelections.has(setting.personaId) ||
    thinkingWrites.has(setting.personaId) || isPersonaModelSaving()
  ) {
    renderThinkingLevel();
    return;
  }

  const { personaId, level: previous } = setting;
  const seq = state.personaRequestSeq;
  setting.level = level;
  setting.status = "保存中…";
  thinkingWrites.set(personaId, setting);
  renderPersonaModelSettings(true);
  try {
    const res = await fetch(apiUrl("persona/model"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: personaId, thinkingLevel: level }),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false || data.thinkingLevel !== level) throw new Error("未确认思考强度");
    setting.status = "已保存";
  } catch {
    setting.level = previous;
    setting.status = "保存失败";
  } finally {
    thinkingWrites.delete(personaId);
    if (state.currentId === personaId && state.identityMode === "edit") {
      renderPersonaModelSettings(true);
      if (setting === currentThinking() && seq === state.personaRequestSeq) {
        if (setting.status === "已保存") showToast("已保存主对话思考强度");
        else showError("思考强度保存失败，已恢复原值");
      }
    }
  }
}

export function resetPersonaModelSettings(): void {
  thinking = null;
  state.selectedModel = null;
  state.selectedLightModel = null;
  state.personaModelSource = null;
  state.personaLightModelSource = null;
}

export function renderPersonaModelSettings(preserveSelectValue = false): void {
  const select = selectById("select-persona-model");
  const statusEl = document.getElementById("persona-model-status");
  const saveBtn = buttonById("btn-save-persona-model");
  if (!select || !statusEl || !saveBtn) return;

  const isCreate = state.identityMode === "create";
  const savingCurrent = !isCreate && isPersonaModelSaving();
  const required = isCreate ? undefined : requiredSelections.get(state.currentId);
  const targetModel = isCreate
    ? state.createModel || state.recommendedModel || state.models[0]
    : required?.main ? null : state.selectedModel;
  const activeKey = modelKeyOf(targetModel);
  const draft = preserveSelectValue && findModelOption(parseModelKey(select.value));
  const chosenKey = draft ? select.value : activeKey;
  const options = state.models.map((m) => {
    const label = `${m.displayName || m.modelId} (${m.provider})`;
    return `<option value="${escapeHtml(modelKeyOf(m))}">${escapeHtml(label)}</option>`;
  });
  const mainPlaceholder = !options.length ? "未配置可用模型"
    : required?.main ? "请重选 Penguin 主对话模型" : "请选择主对话模型";
  select.innerHTML = [
    `<option value="" disabled>${mainPlaceholder}</option>`,
    ...options,
  ].join("");
  select.value = chosenKey;
  select.disabled = !options.length || savingCurrent || (!isCreate && !state.currentId);
  saveBtn.disabled = select.disabled || (!isCreate && thinkingWrites.has(state.currentId));

  saveBtn.textContent = savingCurrent ? "保存中..." : "保存模型";

  const pendingChanges = !isCreate && Boolean(select.value) && select.value !== activeKey;
  const badge = getPersonaModelBadgeMeta(pendingChanges);
  statusEl.textContent = badge.text;
  statusEl.classList.remove("status-configured", "status-pending");
  if (badge.toneClass) {
    statusEl.classList.add(badge.toneClass);
  }

  renderThinkingLevel();

  const lightSelect = selectById("select-persona-light-model");
  const lightStatusEl = document.getElementById("persona-light-model-status");
  const lightHintEl = document.getElementById("persona-light-model-hint");
  if (lightSelect && lightStatusEl) {
    const autoTarget = state.recommendedLight || state.recommendedModel || state.models[0] || null;
    const autoLabel = autoTarget
      ? `自动选择低价模型（推荐：${modelDisplayName(autoTarget)}）`
      : "自动选择低价模型";

    const activeLightKey = isCreate ? "auto" : required?.light ? ""
      : state.selectedLightModel ? modelKeyOf(state.selectedLightModel)
      : state.personaLightModelSource ? "auto" : "";
    const lightDraft = !isCreate && preserveSelectValue &&
      (lightSelect.value === "auto" || findModelOption(parseModelKey(lightSelect.value)));
    const lightKey = lightDraft ? lightSelect.value : activeLightKey;
    const placeholder = required?.light ? "请重选 Penguin 后台轻量模型" : "请选择后台轻量模型";
    lightSelect.innerHTML = [
      `<option value="" disabled>${placeholder}</option>`,
      `<option value="auto">${escapeHtml(autoLabel)}</option>`,
      ...options,
    ].join("");
    lightSelect.value = lightKey;
    lightSelect.disabled = isCreate || savingCurrent || !state.currentId || !state.models.length;

    if (lightHintEl) {
      lightHintEl.style.display = isCreate ? "block" : "none";
    }

    const pendingLightChanges =
      !isCreate && Boolean(lightSelect.value) && lightSelect.value !== activeLightKey;
    const lightBadge = getPersonaLightModelBadgeMeta(pendingLightChanges);
    lightStatusEl.textContent = lightBadge.text;
    lightStatusEl.classList.remove("status-configured", "status-pending", "status-auto");
    if (lightBadge.toneClass) {
      lightStatusEl.classList.add(lightBadge.toneClass);
    }
  }
}

export function onPersonaModelSelectChange(): void {
  const select = selectById("select-persona-model");
  if (!select) return;
  const picked = parseModelKey(select.value);
  if (state.identityMode === "create") {
    state.createModel = picked ? { provider: picked.provider, modelId: picked.modelId } : null;
    state.createModelPreset = false;
    renderPersonaModelSettings();
    return;
  }
  renderPersonaModelSettings(true);
}

export function onPersonaLightModelSelectChange(): void {
  if (state.identityMode === "create") {
    renderPersonaModelSettings();
    return;
  }
  renderPersonaModelSettings(true);
}

export async function persistPersonaModel(
  personaId: string,
  model: PersonaModelConfig,
  lightSelection?: LightModelSelection,
): Promise<{
  model: PersonaEffectiveModel;
  lightModel: PersonaEffectiveLightModel | null;
  switchedSession: boolean;
}> {
  const payload: Record<string, unknown> = {
    id: personaId,
    provider: model.provider,
    modelId: model.modelId,
    projectId: CURRENT_PROJECT_ID,
  };
  if (lightSelection) {
    if (lightSelection.mode === "auto") {
      payload.lightMode = "auto";
    } else {
      payload.lightMode = "custom";
      payload.lightProvider = lightSelection.provider;
      payload.lightModelId = lightSelection.modelId;
    }
  }

  const res = await fetch(apiUrl("persona/model"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.ok === false || (data.persona?.id && data.persona.id !== personaId)) {
    throw new Error(data.error || "模型配置未保存");
  }
  updateRequiredSelection(personaId, data);
  if (requiredSelections.has(personaId)) {
    throw new Error("原模型已停用，请重选并保存 Penguin 模型");
  }

  const effective: PersonaEffectiveModel = {
    provider: data.model?.provider || model.provider,
    modelId: data.model?.modelId || model.modelId,
    source: (data.model?.source as PersonaModelSource) || "configured",
  };
  const effectiveLight: PersonaEffectiveLightModel | null =
    data.lightModel?.provider && data.lightModel?.modelId
      ? {
          provider: data.lightModel.provider,
          modelId: data.lightModel.modelId,
          source: (data.lightModel.source as PersonaLightModelSource) || "auto_light",
        }
      : null;

  if (state.currentId === personaId) {
    // A confirmed model POST supersedes a still-pending initial GET for this persona.
    state.personaModelRequestSeq++;
    if (isThinkingLevel(data.thinkingLevel) && !thinkingWrites.has(personaId)) {
      thinking = { personaId, level: data.thinkingLevel, status: "自动保存" };
    }
    state.selectedModel = {
      provider: effective.provider,
      modelId: effective.modelId,
    };
    state.personaModelSource = effective.source;

    if (effectiveLight) {
      state.personaLightModelSource = effectiveLight.source;
      state.selectedLightModel =
        effectiveLight.source === "configured"
          ? { provider: effectiveLight.provider, modelId: effectiveLight.modelId }
          : null;
    } else if (lightSelection?.mode === "auto") {
      state.selectedLightModel = null;
      state.personaLightModelSource = state.recommendedLight ? "auto_light" : "recommended";
    }

    const nextPersona: PersonaDetail =
      data.persona && typeof data.persona === "object"
        ? { ...(state.persona || {}), ...data.persona }
        : { ...(state.persona || { id: personaId, name: personaId }) };
    nextPersona.model = {
      provider: effective.provider,
      modelId: effective.modelId,
    };
    if (effectiveLight && effectiveLight.source === "configured") {
      nextPersona.lightModel = {
        provider: effectiveLight.provider,
        modelId: effectiveLight.modelId,
      };
    } else if (
      (data.persona && typeof data.persona === "object" && !("lightModel" in data.persona)) ||
      lightSelection?.mode === "auto" ||
      (effectiveLight && effectiveLight.source !== "configured")
    ) {
      delete nextPersona.lightModel;
    }
    state.persona = nextPersona;
  }

  const listEntry = state.personas.find((p) => p.id === personaId);
  if (listEntry) {
    listEntry.model = {
      provider: effective.provider,
      modelId: effective.modelId,
    };
    if (effectiveLight && effectiveLight.source === "configured") {
      listEntry.lightModel = {
        provider: effectiveLight.provider,
        modelId: effectiveLight.modelId,
      };
    } else if (
      (data.persona && typeof data.persona === "object" && !("lightModel" in data.persona)) ||
      lightSelection?.mode === "auto" ||
      (effectiveLight && effectiveLight.source !== "configured")
    ) {
      delete listEntry.lightModel;
    }
  }

  return {
    model: effective,
    lightModel: effectiveLight,
    switchedSession: Boolean(data.switchedSession),
  };
}

export async function savePersonaModelFromSettings(): Promise<void> {
  const select = selectById("select-persona-model");
  const picked = parseModelKey(select?.value || "");
  if (!picked || !findModelOption(picked)) {
    showError("请选择一个可用的 Penguin 主对话模型");
    return;
  }

  if (state.identityMode === "create") {
    state.createModel = { provider: picked.provider, modelId: picked.modelId };
    state.createModelPreset = true;
    renderPersonaModelSettings();
    showToast(`已预设新建角色初始模型：${modelDisplayName(picked)}`);
    return;
  }

  const lightSelect = selectById("select-persona-light-model");
  const lightVal = lightSelect?.value || "";
  let lightSelection: LightModelSelection;
  if (lightVal === "auto") {
    lightSelection = { mode: "auto" };
  } else {
    const pickedLight = parseModelKey(lightVal);
    if (!pickedLight || !findModelOption(pickedLight)) {
      showError("请选择 Penguin 后台轻量模型或自动选择低价模型");
      return;
    }
    lightSelection = {
      mode: "custom",
      provider: pickedLight.provider,
      modelId: pickedLight.modelId,
    };
  }

  const targetPersonaId = state.currentId;
  if (!targetPersonaId) {
    showError("请先选择或创建角色");
    return;
  }
  if (isPersonaModelSaving(targetPersonaId) || thinkingWrites.has(targetPersonaId)) return;

  if (state.loadingPersonaId) return;
  const seq = state.personaRequestSeq;
  const stillHere = () => state.currentId === targetPersonaId && state.identityMode === "edit" &&
    state.personaRequestSeq === seq && !state.loadingPersonaId;
  let saved = false;
  state.savingModelPersonaIds.add(targetPersonaId);
  renderModelSelector();
  renderPersonaModelSettings(true);

  try {
    await persistPersonaModel(targetPersonaId, picked, lightSelection);
    saved = true;
    if (stillHere()) {
      const pEntry = state.personas.find((p) => p.id === targetPersonaId);
      const personaName =
        state.persona?.profile?.displayName ||
        state.persona?.profile?.name ||
        pEntry?.name ||
        targetPersonaId;
      showToast(`已保存「${personaName}」的模型配置`);
    }
  } catch (err) {
    if (stillHere()) {
      showError(`保存模型失败: ${toErrorMessage(err)}`);
    }
  } finally {
    state.savingModelPersonaIds.delete(targetPersonaId);
    if (state.currentId === targetPersonaId) {
      renderModelSelector();
      // Only POST confirmation updates the effective state. Keep failed choices as editable drafts.
      renderPersonaModelSettings(!saved && stillHere());
    }
  }
}

let studioModel = "";
const READONLY_MODEL_HINT = "在「设置 → 角色设置」中修改该角色的模型";

export function renderModelSelector(): void {
  const trig = document.getElementById("model-trigger");
  const labelEl = document.getElementById("model-trigger-label");
  if (!trig || !labelEl) return;

  trig.title = READONLY_MODEL_HINT;

  if (requiredSelections.get(state.currentId)?.main) {
    labelEl.textContent = "原模型已停用，请重选";
  } else if (isPersonaModelSaving()) {
    labelEl.textContent = "保存中...";
  } else if (state.selectedModel) {
    labelEl.textContent = `${modelDisplayName(state.selectedModel)} (${state.selectedModel.provider})`;
  } else {
    labelEl.textContent = state.currentId && !currentThinking() ? "加载中..." : studioModel || "未配置模型";
  }
}

export async function loadPersonaModel(personaId: string, preserveSelectValue = false): Promise<void> {
  if (!personaId || personaId !== state.currentId) return;
  if (state.personaModelAbortController) {
    state.personaModelAbortController.abort();
  }
  const controller = new AbortController();
  state.personaModelAbortController = controller;
  const reqSeq = ++state.personaModelRequestSeq;
  // A → B → A: a GET started during the first save may return its pre-save value even after POST.
  const pendingWrite = thinkingWrites.get(personaId);
  thinking = null;
  renderThinkingLevel();

  try {
    const res = await fetch(
      apiUrl(
        `persona/model?id=${encodeURIComponent(personaId)}&projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`,
      ),
      { signal: controller.signal },
    );
    const data = await res.json();
    if (reqSeq !== state.personaModelRequestSeq || state.currentId !== personaId) return;
    if (controller.signal.aborted || !res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    thinking = pendingWrite ?? {
      personaId,
      level: isThinkingLevel(data.thinkingLevel) ? data.thinkingLevel : "low",
      status: "自动保存",
    };

    if (Array.isArray(data.available?.models)) {
      state.models = data.available.models;
    }
    if (data.available && "recommended" in data.available) {
      state.recommendedModel = data.available.recommended || null;
    }
    if (data.available && "recommendedLight" in data.available) {
      state.recommendedLight = data.available.recommendedLight || null;
    }
    const previous = requiredSelections.get(personaId);
    updateRequiredSelection(personaId, data);
    const required = requiredSelections.get(personaId);
    // Never carry an implicit recommendation or automatic light choice into a newly retired slot.
    if ((required?.main && !previous?.main) || (required?.light && !previous?.light)) {
      preserveSelectValue = false;
    }
    if (!required?.main) {
      const model = data.model;
      state.selectedModel = model?.provider && model?.modelId
        ? { provider: model.provider, modelId: model.modelId } : null;
      state.personaModelSource = state.selectedModel ? model.source || "recommended" : null;
      if (state.persona?.id === personaId && state.selectedModel && state.personaModelSource === "configured") {
        state.persona.model = { ...state.selectedModel };
      }
    }
    if (!required?.light) {
      const light = data.lightModel;
      state.personaLightModelSource = light?.source || (state.recommendedLight ? "auto_light"
        : state.recommendedModel ? "recommended" : state.models.length ? "fallback" : null);
      state.selectedLightModel = light?.source === "configured" && light.provider && light.modelId
        ? { provider: light.provider, modelId: light.modelId } : null;
      if (!state.recommendedLight && light?.source === "auto_light" && light.provider && light.modelId) {
        state.recommendedLight = { provider: light.provider, modelId: light.modelId };
      }
      if (state.persona?.id === personaId) {
        if (state.selectedLightModel) state.persona.lightModel = { ...state.selectedLightModel };
        else delete state.persona.lightModel;
      }
    }
  } catch {
    if (reqSeq !== state.personaModelRequestSeq || state.currentId !== personaId) return;
    thinking = pendingWrite ?? { personaId, level: null, status: "读取失败" };
    if (controller.signal.aborted) {
      renderThinkingLevel();
      return;
    }
  }

  if (reqSeq !== state.personaModelRequestSeq || state.currentId !== personaId) return;
  renderModelSelector();
  renderPersonaModelSettings(preserveSelectValue);
}

export async function loadAvailableModels(): Promise<void> {
  try {
    const res = await fetch(
      apiUrl(`models?projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`),
    );
    if (!res.ok) return;
    const data = await res.json();
    studioModel = data.studioModel || "";
    state.models = Array.isArray(data.models) ? data.models : [];
    state.recommendedModel = data.recommended || null;
    state.recommendedLight = data.recommendedLight || null;

    renderModelSelector();
    renderPersonaModelSettings(state.identityMode === "edit");
  } catch {
    renderModelSelector();
    renderPersonaModelSettings(state.identityMode === "edit");
  }
}
