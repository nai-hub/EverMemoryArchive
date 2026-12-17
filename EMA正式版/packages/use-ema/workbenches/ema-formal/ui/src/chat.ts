import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type { ChatMessageItem, ChatSessionState } from "./types.js";

const BUBBLE_REVEAL_INTERVAL_MS = 380;
const HISTORY_PAGE_LIMIT = 50;

let activeRevealTimers: Array<ReturnType<typeof setTimeout>> = [];
let pendingFullChatAfterReveal: ChatSessionState | null = null;
let pendingRevealTargetPersonaId = "";
let pendingRevealSeq = 0;
let activeSendSeq = 0;
let pendingSseSyncAfterReveal = false;
let sseSyncAbortController: AbortController | null = null;
let sseSyncInFlightPersonaId: string | null = null;
let sseSyncQueuedPersonaId: string | null = null;
let historyAbortController: AbortController | null = null;
let isLoadingOlderChat = false;
let pendingSseSyncAfterOlderLoad = false;

function getMessageKey(m: ChatMessageItem): string {
  if (m.id && String(m.id).trim()) return `id:${m.id}`;
  return `fallback:${m.role}|${m.at || m.timestamp || ""}|${m.text}`;
}

function dedupeMessages(messages: ChatMessageItem[]): ChatMessageItem[] {
  const seen = new Set<string>();
  const out: ChatMessageItem[] = [];
  for (const msg of messages) {
    const key = getMessageKey(msg);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(msg);
  }
  return out;
}

function normalizeChronologicalOrder(messages: ChatMessageItem[]): ChatMessageItem[] {
  if (messages.length < 2) return messages;
  const firstAt = Date.parse(messages[0]?.at || messages[0]?.timestamp || "");
  const lastAt = Date.parse(
    messages[messages.length - 1]?.at || messages[messages.length - 1]?.timestamp || "",
  );
  if (Number.isFinite(firstAt) && Number.isFinite(lastAt) && firstAt > lastAt) {
    return [...messages].reverse();
  }
  return messages;
}

function extractArchivedMeta(
  rawChat: ChatSessionState,
  payload?: Record<string, unknown>,
): { archivedCount: number; hasMoreHistory: boolean } {
  const rawCount =
    typeof rawChat.archivedCount === "number"
      ? rawChat.archivedCount
      : typeof payload?.archivedCount === "number"
        ? payload.archivedCount
        : 0;
  const archivedCount = Math.max(0, Math.floor(rawCount));
  const hasMoreHistory =
    typeof rawChat.hasMoreHistory === "boolean"
      ? rawChat.hasMoreHistory
      : typeof payload?.hasMoreHistory === "boolean"
        ? payload.hasMoreHistory
        : archivedCount > 0;
  return { archivedCount, hasMoreHistory };
}

function buildInitialChatState(
  rawChat: ChatSessionState,
  payload?: Record<string, unknown>,
): ChatSessionState {
  const { archivedCount, hasMoreHistory } = extractArchivedMeta(rawChat, payload);
  return {
    ...rawChat,
    messages: Array.isArray(rawChat.messages) ? rawChat.messages : [],
    archivedCount,
    hasMoreHistory,
    loadedArchivedOffset: 0,
  };
}

function mergeChatWithHotWindow(
  prevChat: ChatSessionState | null,
  nextHotChat: ChatSessionState,
  payload?: Record<string, unknown>,
): ChatSessionState {
  const { archivedCount: backendTotalArchived, hasMoreHistory: backendHasMore } =
    extractArchivedMeta(nextHotChat, payload);
  const nextMessages = Array.isArray(nextHotChat.messages) ? nextHotChat.messages : [];
  const prevMessages = Array.isArray(prevChat?.messages) ? prevChat.messages : [];
  const prevLoadedOffset = Math.max(0, prevChat?.loadedArchivedOffset ?? 0);

  if (
    prevChat &&
    prevLoadedOffset > 0 &&
    prevMessages.length > 0 &&
    nextMessages.length > 0 &&
    (prevChat.sessionId ?? null) === (nextHotChat.sessionId ?? null)
  ) {
    const nextKeySet = new Set(nextMessages.map(getMessageKey));
    const firstOverlapIdx = prevMessages.findIndex((m) => nextKeySet.has(getMessageKey(m)));
    if (firstOverlapIdx > 0) {
      const preservedPrefix = prevMessages
        .slice(0, firstOverlapIdx)
        .filter((m) => !String(m.id || "").startsWith("temp_"));
      const mergedMessages = dedupeMessages([...preservedPrefix, ...nextMessages]);
      const loadedArchivedOffset = Math.max(0, mergedMessages.length - nextMessages.length);
      const remainingArchived = Math.max(0, backendTotalArchived - loadedArchivedOffset);
      const hasMoreHistory =
        backendTotalArchived > 0 ? remainingArchived > 0 : Boolean(backendHasMore);
      return {
        ...nextHotChat,
        messages: mergedMessages,
        archivedCount: remainingArchived,
        hasMoreHistory,
        loadedArchivedOffset,
      };
    }
  }

  return {
    ...nextHotChat,
    messages: nextMessages,
    archivedCount: backendTotalArchived,
    hasMoreHistory: backendHasMore,
    loadedArchivedOffset: 0,
  };
}

function abortPendingHistoryLoad(): void {
  isLoadingOlderChat = false;
  pendingSseSyncAfterOlderLoad = false;
  if (historyAbortController) {
    historyAbortController.abort();
    historyAbortController = null;
  }
}

function getMessageSourceKind(m: ChatMessageItem | undefined): "qq" | "web" | "" {
  if (!m) return "";
  if (m.world === "qqbot" || m.channel?.startsWith("qqbot:")) return "qq";
  if (m.world === "studio") return "web";
  return "";
}

function renderMessageSourceBadge(m: ChatMessageItem): string {
  const kind = getMessageSourceKind(m);
  if (kind === "qq") {
    return `<span class="msg-source-badge is-qq">${escapeHtml("QQ")}</span>`;
  }
  if (kind === "web") {
    return `<span class="msg-source-badge is-web">${escapeHtml("网页")}</span>`;
  }
  return "";
}

function restoreSendButtonState(): void {
  state.chatSending = false;
  const useBtn = buttonById("btn-use-send");
  if (useBtn) {
    useBtn.disabled = false;
    useBtn.textContent = "发送";
  }
}

export function cancelPendingChatReveal(options?: { commitPending?: boolean }): void {
  for (const timer of activeRevealTimers) {
    clearTimeout(timer);
  }
  activeRevealTimers = [];
  if (
    options?.commitPending &&
    pendingFullChatAfterReveal &&
    state.currentId === pendingRevealTargetPersonaId &&
    state.chatRequestSeq === pendingRevealSeq
  ) {
    state.chat = pendingFullChatAfterReveal;
  }
  pendingFullChatAfterReveal = null;
  pendingRevealTargetPersonaId = "";
  pendingRevealSeq = 0;
}

export function invalidatePendingChatActivity(): void {
  cancelPendingChatReveal();
  abortPendingHistoryLoad();
  state.chatRequestSeq += 1;
  activeSendSeq = 0;
  pendingSseSyncAfterReveal = false;
  sseSyncQueuedPersonaId = null;
  if (sseSyncAbortController) {
    sseSyncAbortController.abort();
    sseSyncAbortController = null;
  }
  if (state.chatAbortController) {
    state.chatAbortController.abort();
    state.chatAbortController = null;
  }
  restoreSendButtonState();
}

export async function loadChatSession(personaId: string): Promise<void> {
  if (!personaId) return;
  cancelPendingChatReveal();
  abortPendingHistoryLoad();
  if (state.chatAbortController) {
    state.chatAbortController.abort();
  }
  const controller = new AbortController();
  state.chatAbortController = controller;
  const reqSeq = ++state.chatRequestSeq;

  try {
    const res = await fetch(apiUrl(`persona/chat?id=${encodeURIComponent(personaId)}`), {
      signal: controller.signal,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (reqSeq !== state.chatRequestSeq || state.currentId !== personaId) return;
    if (res.ok && data.chat) {
      if (!state.chatSending && activeRevealTimers.length === 0) {
        pendingSseSyncAfterReveal = false;
      }
      state.chat = buildInitialChatState(data.chat as ChatSessionState, data);
      renderUseChatStream();
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    // Non-fatal
  }
}

export async function syncChatSessionFromSse(personaId: string): Promise<void> {
  if (!personaId || state.currentId !== personaId) return;
  if (state.chatSending || activeRevealTimers.length > 0) {
    pendingSseSyncAfterReveal = true;
    return;
  }
  if (isLoadingOlderChat) {
    pendingSseSyncAfterOlderLoad = true;
    return;
  }
  if (sseSyncInFlightPersonaId === personaId) {
    sseSyncQueuedPersonaId = personaId;
    return;
  }

  if (sseSyncAbortController) {
    sseSyncAbortController.abort();
  }
  const controller = new AbortController();
  sseSyncAbortController = controller;
  sseSyncInFlightPersonaId = personaId;
  const seqSnapshot = state.chatRequestSeq;

  try {
    const res = await fetch(apiUrl(`persona/chat?id=${encodeURIComponent(personaId)}`), {
      signal: controller.signal,
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (state.currentId !== personaId) return;
    if (state.chatSending || activeRevealTimers.length > 0 || isLoadingOlderChat || state.chatRequestSeq !== seqSnapshot) {
      if (state.chatSending || activeRevealTimers.length > 0) {
        pendingSseSyncAfterReveal = true;
      }
      if (isLoadingOlderChat) {
        pendingSseSyncAfterOlderLoad = true;
      }
      return;
    }
    if (res.ok && data.chat) {
      const nextHotChat = data.chat as ChatSessionState;
      const mergedChat = mergeChatWithHotWindow(state.chat, nextHotChat, data);
      const prevMessages = Array.isArray(state.chat?.messages) ? state.chat.messages : [];
      const mergedMessages = Array.isArray(mergedChat.messages) ? mergedChat.messages : [];
      const prevLast = prevMessages.length > 0 ? prevMessages[prevMessages.length - 1] : undefined;
      const mergedLast =
        mergedMessages.length > 0 ? mergedMessages[mergedMessages.length - 1] : undefined;
      const changed =
        !state.chat ||
        prevMessages.length !== mergedMessages.length ||
        (prevLast?.id ?? "") !== (mergedLast?.id ?? "") ||
        (prevLast?.at ?? "") !== (mergedLast?.at ?? "") ||
        (state.chat.archivedCount ?? 0) !== (mergedChat.archivedCount ?? 0) ||
        Boolean(state.chat.hasMoreHistory) !== Boolean(mergedChat.hasMoreHistory) ||
        (state.chat.loadedArchivedOffset ?? 0) !== (mergedChat.loadedArchivedOffset ?? 0);
      if (changed) {
        const stream = document.getElementById("use-messages-stream");
        const wasNearBottom =
          !stream || stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 120;
        state.chat = mergedChat;
        renderUseChatStream({ preserveScroll: !wasNearBottom });
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    // Non-fatal
  } finally {
    if (sseSyncAbortController === controller) {
      sseSyncAbortController = null;
    }
    if (sseSyncInFlightPersonaId === personaId) {
      sseSyncInFlightPersonaId = null;
    }
    const queued = sseSyncQueuedPersonaId;
    sseSyncQueuedPersonaId = null;
    if (queued && queued === state.currentId) {
      void syncChatSessionFromSse(queued);
    }
  }
}

export async function loadOlderChatHistory(): Promise<void> {
  if (isLoadingOlderChat) return;
  const targetPersonaId = state.currentId;
  const currentChat = state.chat;
  if (!targetPersonaId || !currentChat || !currentChat.hasMoreHistory) return;

  if (historyAbortController) {
    historyAbortController.abort();
  }
  const controller = new AbortController();
  historyAbortController = controller;
  isLoadingOlderChat = true;
  const seqSnapshot = state.chatRequestSeq;
  const offset = Math.max(0, currentChat.loadedArchivedOffset ?? 0);

  const loadBtn = buttonById("btn-load-older-chat");
  if (loadBtn) {
    loadBtn.disabled = true;
    loadBtn.textContent = "正在加载更早聊天记录...";
  }

  try {
    const firstMsgId = currentChat.messages[0]?.id;
    const beforeParam =
      offset > 0 && firstMsgId && !String(firstMsgId).startsWith("temp_")
        ? `&beforeId=${encodeURIComponent(firstMsgId)}`
        : "";
    const res = await fetch(
      apiUrl(
        `persona/chat/history?id=${encodeURIComponent(targetPersonaId)}&limit=${HISTORY_PAGE_LIMIT}&offset=${offset}${beforeParam}`,
      ),
      { signal: controller.signal },
    );
    const data = (await res.json()) as Record<string, unknown>;
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== seqSnapshot) {
      return;
    }
    if (!res.ok) {
      throw new Error(
        typeof data.error === "string" && data.error ? data.error : `HTTP ${res.status}`,
      );
    }

    const rawPage = Array.isArray(data.messages)
      ? (data.messages as ChatMessageItem[])
      : Array.isArray(data.items)
        ? (data.items as ChatMessageItem[])
        : Array.isArray((data.chat as { messages?: unknown } | undefined)?.messages)
          ? ((data.chat as { messages: ChatMessageItem[] }).messages)
          : [];

    const orderedPage = normalizeChronologicalOrder(rawPage);
    const latestChat = state.chat;
    if (!latestChat) return;

    const existingMessages = Array.isArray(latestChat.messages) ? latestChat.messages : [];
    const existingKeys = new Set(existingMessages.map(getMessageKey));
    const seenInPage = new Set<string>();
    const uniqueOlder: ChatMessageItem[] = [];
    for (const msg of orderedPage) {
      const key = getMessageKey(msg);
      if (existingKeys.has(key) || seenInPage.has(key)) continue;
      seenInPage.add(key);
      uniqueOlder.push(msg);
    }

    const nextMessages = [...uniqueOlder, ...existingMessages];
    const nextOffset =
      typeof data.nextOffset === "number"
        ? Math.max(offset, Math.floor(data.nextOffset))
        : offset + orderedPage.length;

    const prevRemaining = Math.max(0, latestChat.archivedCount ?? 0);
    let nextRemaining: number;
    if (typeof data.remainingCount === "number") {
      nextRemaining = Math.max(0, Math.floor(data.remainingCount));
    } else if (typeof data.remaining === "number") {
      nextRemaining = Math.max(0, Math.floor(data.remaining));
    } else if (typeof data.total === "number") {
      nextRemaining = Math.max(0, Math.floor(data.total) - nextOffset);
    } else if (typeof data.archivedCount === "number") {
      nextRemaining = Math.max(0, Math.floor(data.archivedCount) - nextOffset);
    } else {
      nextRemaining = Math.max(0, prevRemaining - orderedPage.length);
    }

    let nextHasMore: boolean;
    if (orderedPage.length === 0) {
      nextHasMore = false;
      nextRemaining = 0;
    } else if (typeof data.hasMoreHistory === "boolean") {
      nextHasMore = data.hasMoreHistory;
    } else if (typeof data.hasMore === "boolean") {
      nextHasMore = data.hasMore;
    } else {
      nextHasMore = nextRemaining > 0;
    }

    if (!nextHasMore) {
      nextRemaining = 0;
    }

    state.chat = {
      ...latestChat,
      messages: nextMessages,
      archivedCount: nextRemaining,
      hasMoreHistory: nextHasMore,
      loadedArchivedOffset: nextOffset,
    };

    isLoadingOlderChat = false;
    renderUseChatStream({ preserveScroll: true });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== seqSnapshot) return;
    showError(`加载更早聊天记录失败: ${toErrorMessage(err)}`);
  } finally {
    if (historyAbortController === controller) {
      historyAbortController = null;
    }
    if (isLoadingOlderChat) {
      isLoadingOlderChat = false;
      if (state.currentId === targetPersonaId && state.chatRequestSeq === seqSnapshot) {
        renderUseChatStream({ preserveScroll: true });
      }
    }
    const shouldSyncAfter = pendingSseSyncAfterOlderLoad;
    pendingSseSyncAfterOlderLoad = false;
    if (
      shouldSyncAfter &&
      !isLoadingOlderChat &&
      state.currentId === targetPersonaId &&
      state.chatRequestSeq === seqSnapshot
    ) {
      void syncChatSessionFromSse(targetPersonaId);
    }
  }
}

export function renderUseChatStream(options?: {
  enteringMsgIndex?: number;
  preserveScroll?: boolean;
}): void {
  const stream = document.getElementById("use-messages-stream");
  if (!stream) return;
  const prevScrollHeight = stream.scrollHeight;
  const prevScrollTop = stream.scrollTop;

  const messages = state.chat?.messages || [];
  const charName = state.persona?.profile?.displayName || state.currentId;
  const avatarUrl = state.persona?.avatarDataUrl || "./icon.svg";
  const enteringMsgIndex =
    typeof options?.enteringMsgIndex === "number" ? options.enteringMsgIndex : -1;

  const hasMoreHistory = Boolean(state.chat?.hasMoreHistory);
  const remainingArchived = Math.max(0, Number(state.chat?.archivedCount ?? 0) || 0);
  const loadOlderLabel = isLoadingOlderChat
    ? "正在加载更早聊天记录..."
    : remainingArchived > 0
      ? `加载更早聊天记录（还有 ${remainingArchived} 条已归档）`
      : "加载更早聊天记录";
  const loadOlderHtml = hasMoreHistory
    ? `<button type="button" id="btn-load-older-chat" class="btn-load-older-chat"${
        isLoadingOlderChat ? " disabled" : ""
      }>${escapeHtml(loadOlderLabel)}</button>`
    : "";

  const isCompanionRole = (msg: ChatMessageItem | undefined): boolean =>
    Boolean(msg && msg.role !== "user");

  const messagesHtml = messages
    .map((m, idx) => {
      const enteringClass = idx === enteringMsgIndex ? "is-entering" : "";
      const sourceBadge = renderMessageSourceBadge(m);
      if (m.role === "user") {
        const userClasses = ["msg-row", "user", enteringClass].filter(Boolean).join(" ");
        return `
          <div class="${userClasses}">
            <div class="msg-content">
              <div class="msg-bubble">${escapeHtml(m.text)}</div>
              ${sourceBadge ? `<div class="msg-user-meta">${sourceBadge}</div>` : ""}
            </div>
          </div>
        `;
      }
      const msgId = m.id || "";
      const hasOs = Boolean(m.os && m.os.trim());
      const showOs = state.showOsByDefault || (Boolean(msgId) && state.expandedOsIds.has(msgId));
      const prevMsg = idx > 0 ? messages[idx - 1] : undefined;
      const nextMsg = idx + 1 < messages.length ? messages[idx + 1] : undefined;
      const sourceKind = getMessageSourceKind(m);
      const isContinuation =
        isCompanionRole(prevMsg) && !hasOs && getMessageSourceKind(prevMsg) === sourceKind;
      const hasNextContinuation =
        isCompanionRole(nextMsg) &&
        !Boolean(nextMsg?.os && nextMsg.os.trim()) &&
        getMessageSourceKind(nextMsg) === sourceKind;
      const rowClasses = [
        "msg-row",
        "companion",
        isContinuation ? "is-continuation" : "",
        hasNextContinuation ? "has-next-continuation" : "",
        enteringClass,
      ]
        .filter(Boolean)
        .join(" ");

      return `
        <div class="${rowClasses}">
          ${
            isContinuation
              ? '<span class="msg-avatar-spacer" aria-hidden="true"></span>'
              : `<img class="msg-avatar" src="${escapeHtml(avatarUrl)}" alt="">`
          }
          <div class="msg-content">
            ${
              isContinuation
                ? ""
                : `<div class="msg-meta">
              <span class="msg-speaker">${escapeHtml(charName)}</span>
              ${sourceBadge}
              ${
                hasOs
                  ? `<button class="msg-os-toggle" data-toggle-os="${escapeHtml(m.id)}" type="button">${
                      showOs ? "收起独白" : "内心独白"
                    }</button>`
                  : ""
              }
            </div>`
            }
            ${hasOs && showOs ? `<div class="msg-os-box">${escapeHtml(m.os)}</div>` : ""}
            <div class="msg-bubble">${escapeHtml(m.text)}</div>
          </div>
        </div>
      `;
    })
    .join("");

  stream.innerHTML = loadOlderHtml + messagesHtml;

  const loadOlderBtn = document.getElementById("btn-load-older-chat");
  if (loadOlderBtn) {
    loadOlderBtn.addEventListener("click", () => {
      void loadOlderChatHistory();
    });
  }

  stream.querySelectorAll("[data-toggle-os]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-os");
      if (!id) return;
      if (state.expandedOsIds.has(id)) {
        state.expandedOsIds.delete(id);
      } else {
        state.expandedOsIds.add(id);
      }
      const wasNearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 40;
      renderUseChatStream({ preserveScroll: !wasNearBottom });
    });
  });

  if (options?.preserveScroll) {
    const delta = stream.scrollHeight - prevScrollHeight;
    stream.scrollTop = Math.max(0, prevScrollTop + delta);
  } else {
    stream.scrollTop = stream.scrollHeight;
  }
}

const uncertainSends = new Map<string,{text:string;requestId:string}>();
export async function sendChatMessage(rawText: string): Promise<void> {
  const text = (rawText || "").trim();
  if (!text || state.chatSending) return;

  cancelPendingChatReveal({ commitPending: true });
  abortPendingHistoryLoad();
  const targetPersonaId = state.currentId;
  const startChatSeq = ++state.chatRequestSeq;
  activeSendSeq = startChatSeq;
  state.chatSending = true;

  const useBtn = buttonById("btn-use-send");
  if (useBtn) {
    useBtn.disabled = true;
    useBtn.textContent = "思考中...";
  }

  // Optimistic append
  if (state.chat && Array.isArray(state.chat.messages)) {
    state.chat.messages.push({
      id: `temp_${Date.now()}`,
      role: "user",
      speaker: "player",
      text,
      at: new Date().toISOString(),
      world: "studio",
    });
    renderUseChatStream();
  }

  const previous = uncertainSends.get(targetPersonaId);
  const requestId = previous?.text === text ? previous.requestId : crypto.randomUUID();
  uncertainSends.set(targetPersonaId, {text, requestId});
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: targetPersonaId,
        message: text,
        requestId,
        projectId: CURRENT_PROJECT_ID,
      }),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (res.ok || res.status === 400) uncertainSends.delete(targetPersonaId);
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== startChatSeq) {
      return;
    }
    if (!res.ok) {
      throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
    }

    const fullChat = data.chat as ChatSessionState | undefined;
    const replies: ChatMessageItem[] = Array.isArray(data.replies)
      ? (data.replies as ChatMessageItem[])
      : [];
    const fullMessages = Array.isArray(fullChat?.messages) ? fullChat.messages : [];
    const mergedFullChat = fullChat ? mergeChatWithHotWindow(state.chat, fullChat, data) : null;
    const mergedMessages = mergedFullChat ? mergedFullChat.messages : [];
    const preservedPrefixCount = Math.max(0, mergedMessages.length - fullMessages.length);

    let baseCount = fullMessages.length - replies.length;
    if (replies.length > 1 && replies[0]?.id) {
      const firstReplyIdx = fullMessages.findIndex((m) => m.id === replies[0].id);
      if (firstReplyIdx >= 0 && firstReplyIdx <= fullMessages.length - replies.length) {
        baseCount = firstReplyIdx;
      }
    }
    const adjustedBaseCount = preservedPrefixCount + baseCount;

    if (
      mergedFullChat &&
      replies.length > 1 &&
      baseCount >= 0 &&
      mergedMessages.length >= adjustedBaseCount + replies.length
    ) {
      state.chat = {
        ...mergedFullChat,
        messages: mergedMessages.slice(0, adjustedBaseCount + 1),
      };
      renderUseChatStream({ enteringMsgIndex: adjustedBaseCount });

      pendingFullChatAfterReveal = mergedFullChat;
      pendingRevealTargetPersonaId = targetPersonaId;
      pendingRevealSeq = startChatSeq;

      for (let step = 1; step < replies.length; step++) {
        const isFinalStep = step === replies.length - 1;
        const timer = setTimeout(() => {
          if (state.currentId !== targetPersonaId || state.chatRequestSeq !== startChatSeq) {
            cancelPendingChatReveal();
            return;
          }
          if (isFinalStep) {
            state.chat = mergedFullChat;
            pendingFullChatAfterReveal = null;
            pendingRevealTargetPersonaId = "";
            pendingRevealSeq = 0;
            activeRevealTimers = [];
          } else {
            state.chat = {
              ...mergedFullChat,
              messages: mergedMessages.slice(0, adjustedBaseCount + step + 1),
            };
          }
          renderUseChatStream({ enteringMsgIndex: adjustedBaseCount + step });
          if (isFinalStep && pendingSseSyncAfterReveal && !state.chatSending) {
            pendingSseSyncAfterReveal = false;
            void syncChatSessionFromSse(targetPersonaId);
          }
        }, step * BUBBLE_REVEAL_INTERVAL_MS);
        activeRevealTimers.push(timer);
      }
    } else if (mergedFullChat) {
      state.chat = mergedFullChat;
      const lastIdx = mergedMessages.length - 1;
      renderUseChatStream(lastIdx >= 0 ? { enteringMsgIndex: lastIdx } : undefined);
    }
  } catch (err) {
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== startChatSeq) {
      return;
    }
    showError(`对话请求失败: ${toErrorMessage(err)}`);
    activeSendSeq = 0;
    restoreSendButtonState();
    await loadChatSession(targetPersonaId);
  } finally {
    if (state.currentId === targetPersonaId && state.chatRequestSeq === startChatSeq) {
      activeSendSeq = 0;
      restoreSendButtonState();
      if (pendingSseSyncAfterReveal && activeRevealTimers.length === 0) {
        pendingSseSyncAfterReveal = false;
        void syncChatSessionFromSse(targetPersonaId);
      }
    }
  }
}

export async function resetChatSession() {
  const targetPersonaId = state.currentId;
  invalidatePendingChatActivity();
  state.expandedOsIds.clear();
  const resetSeq = state.chatRequestSeq;
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetPersonaId, reset: true }),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== resetSeq) {
      return;
    }
    if (res.ok && data.chat) {
      state.expandedOsIds.clear();
      state.chat = buildInitialChatState(data.chat as ChatSessionState, data);
      renderUseChatStream();
      showToast("会话已重置");
    }
  } catch (err) {
    if (state.currentId !== targetPersonaId || state.chatRequestSeq !== resetSeq) {
      return;
    }
    showError(toErrorMessage(err));
  }
}

export function renderWorkspaceBar(): void {
  const ws = state.persona?.workspace || { mode: "gallery", path: "~/work/ema-gallery" };
  const modeLabel = document.getElementById("workspace-mode-label");
  const pathLabel = document.getElementById("workspace-path-label");
  const modeSelect = selectById("workspace-mode-select");
  const pathInput = inputById("workspace-path-input");

  if (modeLabel) modeLabel.textContent = ws.mode === "repo" ? "代码仓库协作" : "日常交付目录";
  if (pathLabel) pathLabel.textContent = ws.path || "";
  if (modeSelect) modeSelect.value = ws.mode || "gallery";
  if (pathInput) pathInput.value = ws.path || "";
}

export async function saveWorkspaceConfig(): Promise<void> {
  const mode = selectById("workspace-mode-select")?.value || "gallery";
  const pathVal = (inputById("workspace-path-input")?.value || "").trim();
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "workspace",
        workspaceMode: mode,
        workspacePath: pathVal,
      }),
    });
    const data = (await res.json()) as { error?: string; workspace?: { mode?: string; path?: string; enabled?: boolean } };
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (state.persona) state.persona.workspace = data.workspace;
    renderWorkspaceBar();
    const editorEl = document.getElementById("workspace-editor");
    if (editorEl) editorEl.style.display = "none";
    showToast("工作区配置已更新");
  } catch (err) {
    showError(toErrorMessage(err));
  }
}
