import {
  apiUrl,
  buttonById,
  escapeHtml,
  inputById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import { renderMemoryDrawer } from "./archive.js";

const drafts = new Map<string, { prompt: string; open: boolean; epochs: number }>();
const pendingTraining = new Set<string>();
let previewSeq = 0;
export function clearArtifactPreview() {
  previewSeq++;
  const modal = document.getElementById("artifact-preview-modal");
  if (modal) modal.style.display = "none";
  for (const id of ["artifact-modal-title", "artifact-modal-path", "artifact-modal-content"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = "";
  }
}
export function stashTrainingDraft() {
  if (!state.currentId) return;
  drafts.set(state.currentId, {
    prompt: inputById("new-playscript-prompt")?.value || "",
    open: document.getElementById("new-playscript-drawer")?.style.display === "flex",
    epochs: state.selectedEpochs,
  });
}
function renderPending() {
  const pending = pendingTraining.has(state.currentId);
  for (const id of ["btn-create-playscript", "btn-start-training", "btn-sync-persona"]) {
    const btn = buttonById(id);
    if (btn) btn.disabled = pending;
  }
  const input = inputById("new-playscript-prompt");
  if (input) input.readOnly = pending;
}
export function restoreTrainingDraft() {
  const draft = drafts.get(state.currentId);
  const input = inputById("new-playscript-prompt");
  if (input) input.value = draft?.prompt || "";
  const drawer = document.getElementById("new-playscript-drawer");
  if (drawer) drawer.style.display = draft?.open ? "flex" : "none";
  state.selectedEpochs = draft?.epochs || 1;
  document
    .querySelectorAll<HTMLElement>("[data-epochs]")
    .forEach((el) =>
      el.classList.toggle("active", Number(el.dataset.epochs) === state.selectedEpochs),
    );
  renderPending();
}
export function renderTrainView() {
  const p = state.persona;
  if (!p) return;

  const syncStatus = document.getElementById("train-sync-status");
  const synced = p.trainedSummary?.syncedAgentExists ? "已同步" : "待同步";
  if (syncStatus) {
    syncStatus.textContent = synced;
  }

  const verBadge = document.getElementById("train-version-badge");
  if (verBadge) {
    verBadge.textContent = p.trainedSummary
      ? "检查点 · " + (p.training?.scores?.version || "已载入")
      : "暂无检查点";
  }

  renderTrainSessionsList();
  renderTrainSetupAndScores();
  renderTrainArtifacts();
}

export function renderTrainSessionsList() {
  const listEl = document.getElementById("train-sessions-list");
  if (!listEl || !state.persona) return;

  const allSessions = state.persona.training?.sessions ?? state.persona.sessions ?? [];
  const countLabel = document.getElementById("session-count-label");
  if (countLabel) {
    countLabel.textContent = `${allSessions.length} 条记录`;
  }

  if (allSessions.length === 0) {
    listEl.innerHTML = `
      <div class="meta-label" style="padding: 32px 16px; text-align: center;">
        暂无记录，可点击右上角「塑造人格」开始。
      </div>
    `;
    return;
  }

  listEl.innerHTML = allSessions
    .map((s) => {
      const sessionLabel = s.label || (s.type === "training" ? "训练" : "剧本");
      const isTrain = sessionLabel === "训练" || s.type === "training";
      return `
        <div class="session-card">
          <div class="session-card-head">
            <div class="session-badges">
              <span class="session-type-tag ${isTrain ? "training" : "playscript"}">${escapeHtml(sessionLabel)}</span>
              <span class="session-title">${escapeHtml(s.title)}</span>
              ${s.scoreSummary ? `<span class="session-score-pill">${escapeHtml(s.scoreSummary)}</span>` : ""}
            </div>
            <div class="pane-header-right">
              <span class="session-time">${escapeHtml(s.createdAt || "")}</span>
              ${
                s.status === "saved"
                  ? "已保存"
                  : `<a class="btn btn-secondary btn-sm session-open-link" href="/chat/${encodeURIComponent(
                      s.sessionId,
                    )}" target="_blank" rel="noopener">打开</a>`
              }
            </div>
          </div>
          <div class="session-summary">${escapeHtml(s.summary || "")}</div>
        </div>
      `;
    })
    .join("");
}

export function renderTrainSetupAndScores() {
  const p = state.persona;
  if (!p) return;
  const scores = p.training?.scores || {};
  const overall = scores.overall || {};

  const corpusScaleEl = document.getElementById("setup-corpus-scale");
  if (corpusScaleEl) {
    corpusScaleEl.textContent = `${p.stats?.chapterCount || 0} 幕剧情`;
  }

  const finalS = overall.finalMeanScore;
  const overallValEl = document.getElementById("score-overall-val");
  if (overallValEl)
    overallValEl.textContent = Number.isFinite(finalS) ? `${finalS} 分` : "暂无评分";
  const curveContainer = document.getElementById("bench-curve-container");
  if (curveContainer) {
    curveContainer.classList.remove("pulse-checkpoint");
    const pts = (scores.benchCurve ?? []).filter((pt) => Number.isFinite(pt.score));
    if (!pts.length) {
      curveContainer.textContent = "暂无评分曲线";
      return;
    }
    const vals = pts.map((pt) => Number(pt.score) || 0);
    const minV = Math.min(...vals) - 0.5;
    const maxV = Math.max(...vals) + 0.7;
    const span = Math.max(1, maxV - minV);
    const W = 356;
    const H = 108;
    const padX = 40;
    const padTop = 26;
    const padBottom = 26;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBottom;

    const coords = pts.map((pt, i) => {
      const x = padX + (pts.length > 1 ? (i / (pts.length - 1)) * plotW : plotW / 2);
      const y = padTop + (1 - (Number(pt.score) - minV) / span) * plotH;
      return { ...pt, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });

    // Build smooth cubic Bezier path
    let curvePath = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      const dx = (p1.x - p0.x) * 0.45;
      curvePath += ` C ${Math.round((p0.x + dx) * 10) / 10} ${p0.y}, ${Math.round((p1.x - dx) * 10) / 10} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    const baseLineY = H - padBottom;
    const midLineY = Math.round((padTop + plotH * 0.5) * 10) / 10;
    const areaPath = `${curvePath} L ${coords[coords.length - 1].x} ${baseLineY} L ${coords[0].x} ${baseLineY} Z`;

    curveContainer.innerHTML = `
      <svg class="bench-curve-svg" viewBox="0 0 ${W} ${H}" aria-label="训练分数曲线">
        <defs>
          <linearGradient id="benchAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.20"/>
            <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        <line x1="${padX - 10}" y1="${padTop}" x2="${W - padX + 10}" y2="${padTop}" stroke="rgba(255,255,255,0.04)" stroke-width="1" stroke-dasharray="3 3"/>
        <line x1="${padX - 10}" y1="${midLineY}" x2="${W - padX + 10}" y2="${midLineY}" stroke="rgba(255,255,255,0.04)" stroke-width="1" stroke-dasharray="3 3"/>
        <line x1="${padX - 10}" y1="${baseLineY}" x2="${W - padX + 10}" y2="${baseLineY}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <path d="${areaPath}" fill="url(#benchAreaGrad)"/>
        <path d="${curvePath}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${coords
          .map((c) => {
            if (c.isCheckpoint) {
              return `
                <g class="ckpt-node-group">
                  <circle class="ckpt-ring" cx="${c.x}" cy="${c.y}" r="7.5" fill="rgba(56,189,248,0.16)" stroke="rgba(56,189,248,0.55)" stroke-width="1.4"/>
                  <circle cx="${c.x}" cy="${c.y}" r="3.8" fill="#38bdf8" stroke="#09090b" stroke-width="1.2"/>
                  <text x="${c.x}" y="${Math.max(13, c.y - 11)}" text-anchor="middle" fill="#38bdf8" font-size="10.5" font-weight="600" font-family="var(--font-mono)">${c.score}</text>
                  <text x="${c.x}" y="${H - 8}" text-anchor="middle" fill="#38bdf8" font-size="9.5" font-weight="600" font-family="var(--font-mono)">${escapeHtml(c.label)}</text>
                </g>
              `;
            }
            return `
              <g>
                <circle cx="${c.x}" cy="${c.y}" r="3.2" fill="#09090b" stroke="#71717a" stroke-width="1.6"/>
                <text x="${c.x}" y="${Math.max(13, c.y - 9)}" text-anchor="middle" fill="#a1a1aa" font-size="10" font-family="var(--font-mono)">${c.score}</text>
                <text x="${c.x}" y="${H - 8}" text-anchor="middle" fill="#71717a" font-size="9.5" font-family="var(--font-mono)">${escapeHtml(c.label)}</text>
              </g>
            `;
          })
          .join("")}
      </svg>
    `;
  }
}

export function renderTrainArtifacts() {
  const listEl = document.getElementById("train-artifacts-list");
  if (!listEl || !state.persona) return;
  const artifacts = state.persona.training?.artifacts ?? state.persona.artifacts ?? [];
  listEl.innerHTML = artifacts
    .map((art) => {
      const isCkpt = Boolean(art.highlightInCurve || art.file === "checkpoint");
      return `
        <div class="artifact-row ${isCkpt ? "is-checkpoint-row" : ""}" ${isCkpt ? 'data-checkpoint-row="true"' : ""}>
          <div class="artifact-info">
            <div class="artifact-title-row">
              <span class="pane-title">${escapeHtml(art.label)}</span>
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" data-preview-artifact="${escapeHtml(
            art.file,
          )}" type="button" ${art.exists ? "" : "disabled"}>${
            art.exists ? "查看" : "未生成"
          }</button>
        </div>
      `;
    })
    .join("");

  const ckptRow = listEl.querySelector('[data-checkpoint-row="true"]');
  const curveContainer = document.getElementById("bench-curve-container");
  if (ckptRow && curveContainer) {
    ckptRow.addEventListener("mouseenter", () => {
      curveContainer.classList.add("pulse-checkpoint");
    });
    ckptRow.addEventListener("mouseleave", () => {
      curveContainer.classList.remove("pulse-checkpoint");
    });
  }

  const leftCol = document.querySelector(".train-col-left");
  (leftCol || listEl).querySelectorAll<HTMLElement>("[data-preview-artifact]").forEach((btn) => {
    btn.onclick = () => {
      const file = btn.getAttribute("data-preview-artifact");
      if (file) void openArtifactPreview(file);
    };
  });
}

async function submitTraining(action: "shape" | "train" | "sync") {
  const id = state.currentId;
  if (
    !id ||
    state.persona?.id !== id ||
    state.loadingPersonaId ||
    pendingTraining.has(id) ||
    state.identityMode === "create"
  )
    return;
  const epochs = state.selectedEpochs;
  const input = inputById("new-playscript-prompt");
  const prompt = input?.value.trim() || "";
  const training = action === "train" || /训练|蒸馏|评分|epoch/i.test(prompt);
  const body =
    action === "sync"
      ? { id, epochs }
      : action === "train"
        ? { id, type: "training", epochs }
        : { id, type: training ? "training" : "playscript", prompt };
  const active = () =>
    state.currentId === id && state.persona?.id === id && !state.loadingPersonaId;
  pendingTraining.add(id);
  renderPending();
  try {
    const res = await fetch(apiUrl(action === "sync" ? "persona/train" : "persona/session"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.persona?.id !== id) throw new Error("返回的角色资料与请求不一致");
    if (action === "shape") {
      drafts.delete(id);
      if (active()) {
        if (input) input.value = "";
        const drawer = document.getElementById("new-playscript-drawer");
        if (drawer) drawer.style.display = "none";
      }
    }
    if (!active()) return;
    state.persona = data.persona;
    renderTrainView();
    renderMemoryDrawer();
    if (state.step === "train")
      showToast(
        action === "sync"
          ? "记忆与训练产物已同步至 Agent"
          : training
            ? "已保存训练方向"
            : "已保存人格塑造方向",
      );
  } catch (error) {
    if (active()) showError(toErrorMessage(error));
  } finally {
    pendingTraining.delete(id);
    if (active()) renderPending();
  }
}
export const createPlayscriptSession = () => submitTraining("shape");
export const startTrainingSession = () => submitTraining("train");
export const syncAndTrainPersona = () => submitTraining("sync");

export async function openArtifactPreview(file: string): Promise<void> {
  if (!state.currentId || state.loadingPersonaId || state.persona?.id !== state.currentId) return;
  const seq = ++previewSeq;
  try {
    const res = await fetch(
      apiUrl(
        `persona/artifact?id=${encodeURIComponent(state.currentId)}&file=${encodeURIComponent(file)}`,
      ),
    );
    const data = await res.json();
    if (seq !== previewSeq || state.step !== "train") return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const titleEl = document.getElementById("artifact-modal-title");
    const pathEl = document.getElementById("artifact-modal-path");
    const contentEl = document.getElementById("artifact-modal-content");
    const modal = document.getElementById("artifact-preview-modal");
    if (titleEl) titleEl.textContent = `训练产物预览 · ${data.file}`;
    if (pathEl) pathEl.textContent = data.path || "";
    if (contentEl) contentEl.textContent = data.content || "";
    if (modal) modal.style.display = "flex";
  } catch (err) {
    if (seq === previewSeq && state.step === "train")
      showError(`读取产物失败: ${toErrorMessage(err)}`);
  }
}

/* ============================================================================
 * STEP 3: USE (COMPANION STAGE & MEMORY DRAWER)
 * ========================================================================== */
