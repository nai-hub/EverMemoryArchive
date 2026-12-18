import { fmtClock, state } from "./state.js";

// GETs and mutations for one view share a sequence. The selection generation
// also changes on A → B → A, even though the final persona ID is unchanged.
export function lifeRequests() {
  let sequence = 0;
  return {
    invalidate() { ++sequence; },
    begin() {
      const pid = state.currentId;
      const selection = state.personaRequestSeq;
      const request = ++sequence;
      const current = () => request === sequence && selection === state.personaRequestSeq &&
        !!pid && pid === state.currentId && (!state.loadingPersonaId || state.loadingPersonaId === pid);
      return { pid, current };
    },
  };
}

export interface DailyPlan {
  personaId?: string;
  source: string;
  items: Array<{
    status: string;
    timeLabel: string;
    placeId: string;
    note: string;
    rejectReason?: string;
  }>;
}

export interface DailyPlanResponse {
  ok?: boolean;
  personaId?: string;
  reason?: string;
  plan: DailyPlan | null;
}

// Missing/invalid response is not the same as a successful read of no record.
export function dailyPlanFor(data: DailyPlanResponse | null, pid: string): DailyPlan | null | undefined {
  if (!data || data.ok === false || (data.personaId !== undefined && data.personaId !== pid)) return;
  const plan = data.plan;
  if (plan === null) return null;
  if (!Array.isArray(plan?.items) || (plan.personaId !== undefined && plan.personaId !== pid)) return;
  return plan;
}

export function describeDailyPlan(plan: DailyPlan | null | undefined): string {
  if (plan === undefined) return "日程读取失败";
  if (plan === null) return "今日尚未规划";
  const source = plan.source === "llm" ? "大模型规划" : plan.source === "fallback" ? "兜底日程" : "来源未知";
  const completed = plan.items.filter((item) => item?.status === "completed").length;
  const pending = plan.items.filter((item) => item?.status === "pending").length;
  const rejected = plan.items.filter((item) => item?.status === "rejected").length;
  const mode = plan.items.length === 0 ? "自由生活 · " : "";
  return `${mode}${source} · 完成 ${completed} / 有效 ${completed + pending} · 驳回 ${rejected}`;
}

const MODEL_REASONS = {
  MODEL_RESELECTION_REQUIRED: "原模型已停用，请在角色设置中重选 Penguin 模型",
  MODEL_CALLS_DISABLED: "模型调用已关闭",
  BOUNDED_TEXT_UNAVAILABLE: "有界文本服务不可用",
  BOUNDED_TEXT_AVAILABLE: "有界文本服务可用",
  BOUNDED_TEXT_NOT_AUTHORIZED: "有界文本服务未授权",
};

export interface LifeRhythm {
  ok?: boolean;
  personaId: string;
  enabled: boolean;
  engineActive: boolean;
  modelAvailable: boolean;
  modelReason: keyof typeof MODEL_REASONS;
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
  lastTick: { tier: string; atMs: number; lastToolAtMs?: number } | null;
  nextLifeStepAtMs: number | null;
}

export function describeLifeRhythm(data: LifeRhythm | null, pid: string) {
  if (!data || data.ok === false || data.personaId !== pid || typeof data.enabled !== "boolean" ||
      typeof data.engineActive !== "boolean" || typeof data.modelAvailable !== "boolean") return null;
  const active = data.enabled && data.engineActive;
  const stops = [!data.enabled && "角色开关", !data.engineActive && "总闸"].filter(Boolean);
  const status = active ? "运行中" : `已暂停（${stops.join("、")}关闭）`;
  const model = `${data.modelAvailable ? "模型可用" : "模型不可用"}（${MODEL_REASONS[data.modelReason] ?? "原因未知"}）`;
  const tick = data.lastTick;
  const last = tick ? `${tick.tier} · ${fmtClock(tick.atMs)}` : "暂无记录";
  const tool = tick?.lastToolAtMs ? ` · 最近工具调用 ${fmtClock(tick.lastToolAtMs)}` : "";
  const next = data.nextLifeStepAtMs ? fmtClock(data.nextLifeStepAtMs) : "未安排";
  const interval = Number.isFinite(data.minIntervalMinutes) && Number.isFinite(data.maxIntervalMinutes)
    ? ` · 个人节拍 ${data.minIntervalMinutes}–${data.maxIntervalMinutes} 分钟` : "";
  return { active, status, model, last: last + tool, next: next + interval };
}
