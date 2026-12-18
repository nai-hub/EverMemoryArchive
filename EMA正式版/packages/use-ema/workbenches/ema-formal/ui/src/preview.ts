import { escapeHtml } from "./state.js";
import { renderWorldConfigFields, WORLD_CATALOG } from "./worlds.js";

export function initLocalPreview(): void {
  const note = document.getElementById("local-preview-note");
  if (note) note.hidden = false;
  const stream = document.getElementById("use-messages-stream");
  if (stream) {
    stream.innerHTML = `
      <div class="preview-welcome">
        <img src="./icon.svg" width="60" height="60" alt="">
        <h1>EMA 伴侣工坊</h1>
        <p>与当前角色对话，请从 Penguin 打开 EMA 正式版。</p>
      </div>`;
  }
  const worlds = document.getElementById("world-installed-list");
  if (worlds) {
    worlds.innerHTML = WORLD_CATALOG.map(({ key, name }) => `
      <details class="world-list-item" id="preview-${escapeHtml(key)}">
        <summary class="world-item-row">${escapeHtml(name)}<span class="status-badge">配置预览</span></summary>
        <div class="world-item-config">${renderWorldConfigFields(key, {})}</div>
      </details>`).join("");
  }
  for (const id of [
    "model-trigger-label", "memory-count-label", "persona-model-status", "persona-thinking-status", "persona-light-model-status",
    "life-rhythm-meta", "kernel-builder-budget-pill", "kernel-sse-status", "world-status-text",
  ]) {
    const el = document.getElementById(id);
    if (el) el.textContent = "未连接宿主";
  }
  const stage = document.getElementById("world-stage-container");
  if (stage) stage.textContent = "连接宿主后，这里会显示当前角色的地图与活动。";
  const chat = document.querySelector<HTMLTextAreaElement>("#use-chat-input");
  if (chat) chat.placeholder = "当前角色对话需要连接宿主";

  // Keep navigation, disclosures and inspection available. Host actions stay read-only.
  const enabled = [
    ".wf-step", ".persona-subtab", ".archive-tab", "[data-session-filter]",
    "[data-world-shortcut]", "#topbar-budget-pill", "#btn-toggle-memory",
    "#btn-close-memory", "#btn-open-world-catalog", "#btn-close-world-catalog", "#btn-toggle-workspace",
    "#kernel-bilibili-mode", ".budget-filter-btn",
  ].join(",");
  document.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    ".ema-shell button, .ema-shell input, .ema-shell select, .ema-shell textarea",
  ).forEach((element) => {
    if (!element.matches(enabled)) element.disabled = true;
  });
  document.addEventListener("submit", (event) => event.preventDefault());
}
