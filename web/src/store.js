/**
 * 全局状态（Zustand）
 *
 * 结构对齐 agents/05-frontend.md §4：
 *   sessions[] / activeSessionId
 *   byId[sessionId] = { messages, runs, events, lastSeq, connection, loading, error }
 *   tree[sessionId][dirPath] = FileNode[]
 *   preview / rightTab / health
 *
 * 实时同步规则见 §5：
 *   - 切换会话：关旧 EventSource → 拉详情 → 以 after=lastSeq 重新订阅
 *   - 事件按 seq 去重
 *   - file_change 触发文件树刷新（500ms 节流）
 *   - 非当前会话状态：5s 轮询会话列表
 */
import { create } from 'zustand';
import { api, ApiError } from './api.js';

/** 单会话默认值（避免组件里到处判空） */
const emptySessionState = () => ({
  messages: [],
  runs: [],
  events: [],
  lastSeq: 0,
  connection: 'closed',
  loading: false,
  loaded: false,
  error: null,
});

let eventSource = null;
let subscribedSessionId = null;
let pollTimer = null;
let treeRefreshTimer = null;

/** 把事件按 seq 去重后追加 */
function mergeEvents(existing, incoming) {
  if (!incoming?.length) return existing;
  const seen = new Set(existing.map((event) => event.seq));
  const added = incoming.filter((event) => !seen.has(event.seq));
  if (added.length === 0) return existing;
  const next = existing.concat(added);
  next.sort((a, b) => a.seq - b.seq);
  return next;
}

/** 从事件数组里取最大 seq */
function maxSeq(events, fallback = 0) {
  let max = fallback;
  for (const event of events) {
    if (typeof event.seq === 'number' && event.seq > max) max = event.seq;
  }
  return max;
}

/**
 * 依据事件更新会话里对应 run 的状态，避免每来一个事件就重拉整页。
 * @param {object} state 当前会话状态
 * @param {object} event
 */
function patchRun(state, event) {
  if (!event?.runId) return state;
  const runs = state.runs.map((run) => {
    if (run.id !== event.runId) return run;

    if (event.type === 'run_status') {
      const patch = { status: event.status };
      if (['completed', 'failed', 'cancelled', 'timeout', 'interrupted'].includes(event.status)) {
        patch.finished_at = event.ts ?? run.finished_at;
      }
      return { ...run, ...patch };
    }

    if (event.type === 'file_change' && event.final) {
      return { ...run, changed_files: event.changed ?? run.changed_files ?? [] };
    }

    if (event.type === 'error') {
      return { ...run, error: event.message ?? run.error };
    }

    if (event.type === 'result') {
      return { ...run, usage: { ...(run.usage || {}), ...stripEventMeta(event) } };
    }

    return run;
  });

  return { ...state, runs };
}

/** 去掉事件的结构字段，只留业务 payload */
function stripEventMeta(event) {
  const { seq, runId, type, ts, ...rest } = event;
  return rest;
}

export const useStore = create((set, get) => ({
  /* ------------------------------------------------------------ 基础状态 */
  health: null,
  healthError: null,
  sessions: [],
  sessionsLoading: false,
  activeSessionId: null,
  byId: {},
  tree: {},
  preview: null,
  rightTab: 'files',
  banner: null,
  /** 空状态示例点选后写入的一次性草稿，由 Composer 消费 */
  draft: '',

  /** 临时提示（自动消失由组件负责） */
  setBanner(banner) {
    set({ banner });
  },

  /** 写入草稿（只消费一次） */
  setDraft(draft) {
    set({ draft });
  },

  /* -------------------------------------------------------------- 健康 */
  async loadHealth() {
    try {
      const health = await api.health();
      set({ health, healthError: null });
    } catch (error) {
      set({ healthError: error.message });
    }
  },

  /* -------------------------------------------------------------- 会话 */
  async loadSessions() {
    set({ sessionsLoading: true });
    try {
      const sessions = await api.listSessions();
      const { activeSessionId } = get();
      set({ sessions, sessionsLoading: false });
      if (activeSessionId && !sessions.some((session) => session.id === activeSessionId)) {
        get().closeActiveStream();
        set({ activeSessionId: null, preview: null, rightTab: 'files' });
      }
    } catch (error) {
      set({ sessionsLoading: false, banner: { type: 'error', text: error.message } });
    }
  },

  async createSession() {
    try {
      const session = await api.createSession();
      set((state) => ({ sessions: [session, ...state.sessions] }));
      await get().selectSession(session.id);
      return session;
    } catch (error) {
      set({ banner: { type: 'error', text: error.message } });
      return null;
    }
  },

  async renameSession(id, title) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return;
    try {
      const updated = await api.renameSession(id, trimmed);
      set((state) => ({
        sessions: state.sessions.map((item) => (item.id === id ? updated : item)),
      }));
    } catch (error) {
      set({ banner: { type: 'error', text: error.message } });
    }
  },

  async deleteSession(id) {
    try {
      await api.deleteSession(id);
      const { activeSessionId } = get();
      if (activeSessionId === id) {
        get().closeActiveStream();
        set({ activeSessionId: null, preview: null, rightTab: 'files' });
      }
      set((state) => {
        const byId = { ...state.byId };
        const tree = { ...state.tree };
        delete byId[id];
        delete tree[id];
        return {
          sessions: state.sessions.filter((item) => item.id !== id),
          byId,
          tree,
        };
      });
    } catch (error) {
      set({ banner: { type: 'error', text: error.message } });
    }
  },

  /* ------------------------------------------------- 选中会话 + 实时订阅 */
  closeActiveStream() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    subscribedSessionId = null;
  },

  async selectSession(id) {
    if (!id) return;
    const { activeSessionId, byId } = get();
    if (activeSessionId === id && byId[id]?.loaded) return;

    get().closeActiveStream();
    set((state) => ({
      activeSessionId: id,
      preview: null,
      rightTab: 'files',
      byId: {
        ...state.byId,
        [id]: { ...(state.byId[id] || emptySessionState()), loading: true, error: null },
      },
    }));

    try {
      const detail = await api.getSession(id);
      const events = (detail.events || []).slice().sort((a, b) => a.seq - b.seq);
      const lastSeq = Math.max(detail.lastSeq || 0, maxSeq(events));

      set((state) => ({
        byId: {
          ...state.byId,
          [id]: {
            messages: detail.messages || [],
            runs: detail.runs || [],
            events,
            lastSeq,
            connection: 'closed',
            loading: false,
            loaded: true,
            error: null,
          },
        },
        sessions: state.sessions.map((item) => (item.id === id ? detail.session : item)),
      }));

      get().subscribe(id, lastSeq);
      get().loadTree(id, '');
    } catch (error) {
      set((state) => ({
        byId: {
          ...state.byId,
          [id]: {
            ...(state.byId[id] || emptySessionState()),
            loading: false,
            error: error.message,
          },
        },
      }));
    }
  },

  /**
   * 建立 SSE 连接。
   * 浏览器 EventSource 自带断线重连，但重连时不会自动带 after 参数，
   * 后端会用 Last-Event-ID（浏览器自动带）——两者都支持。
   */
  subscribe(sessionId, after) {
    get().closeActiveStream();
    subscribedSessionId = sessionId;

    const source = new EventSource(api.eventsUrl(sessionId, after));
    eventSource = source;

    source.onopen = () => {
      set((state) => {
        const current = state.byId[sessionId];
        if (!current) return {};
        return { byId: { ...state.byId, [sessionId]: { ...current, connection: 'open' } } };
      });
    };

    source.onerror = () => {
      set((state) => {
        const current = state.byId[sessionId];
        if (!current) return {};
        return {
          byId: { ...state.byId, [sessionId]: { ...current, connection: 'reconnecting' } },
        };
      });
    };

    source.onmessage = (message) => {
      let event;
      try {
        event = JSON.parse(message.data);
      } catch {
        return;
      }
      // 用事件里的 seq 而不是 message.lastEventId：补发事件同样有 seq
      get().applyEvent(sessionId, event);
    };
  },

  /** 收到一条事件：去重、追加、联动状态 */
  applyEvent(sessionId, event) {
    if (!event || typeof event.seq !== 'number') return;

    const state = get();
    const current = state.byId[sessionId] || emptySessionState();
    if (current.events.some((item) => item.seq === event.seq)) return;

    const events = current.events.concat(event);
    let nextState = { ...current, events, lastSeq: Math.max(current.lastSeq, event.seq) };

    // 实时事件里出现未知 run（发送后尚未 reloadDetail）：先占位，时间轴立刻可见
    if (event.runId && !nextState.runs.some((run) => run.id === event.runId)) {
      nextState.runs = nextState.runs.concat({
        id: event.runId,
        status: event.type === 'run_status' ? event.status : 'running',
        created_at: event.ts ?? Date.now(),
        virtual: true,
      });
    }

    nextState = patchRun(nextState, event);

    set((store) => ({
      byId: { ...store.byId, [sessionId]: nextState },
    }));

    // 会话状态圆点：run_status 直接改本列表项
    if (event.type === 'run_status' && typeof event.status === 'string') {
      const derived = deriveSessionStatus(event.status);
      if (derived) {
        set((store) => ({
          sessions: store.sessions.map((item) =>
            item.id === sessionId ? { ...item, status: derived, updated_at: event.ts ?? item.updated_at } : item,
          ),
        }));
      }
    }

    // 新用户消息 / 新 run 不在本地：跑完一轮后重新拉详情（拿到 assistant 消息与 run 汇总）
    if (event.type === 'run_status' && isTerminal(event.status)) {
      void get().reloadDetail(sessionId);
    }

    // 文件变动：节流刷新已加载的目录
    if (event.type === 'file_change') {
      scheduleTreeRefresh(get, sessionId);
    }
  },

  /** 重新拉取会话详情（历史 + run 汇总），保留实时连接 */
  async reloadDetail(sessionId) {
    try {
      const detail = await api.getSession(sessionId);
      const events = (detail.events || []).slice().sort((a, b) => a.seq - b.seq);
      set((state) => {
        const current = state.byId[sessionId];
        if (!current) return {};
        const merged = mergeEvents(events, current.events);
        return {
          byId: {
            ...state.byId,
            [sessionId]: {
              ...current,
              messages: detail.messages || [],
              runs: detail.runs || [],
              events: merged,
              lastSeq: Math.max(maxSeq(merged), detail.lastSeq || 0),
            },
          },
          sessions: state.sessions.map((item) => (item.id === sessionId ? detail.session : item)),
        };
      });
    } catch {
      /* 会话可能刚被删除，忽略 */
    }
  },

  /* -------------------------------------------------------------- 发送 */
  async sendMessage(sessionId, content, attachments = []) {
    const text = String(content || '').trim();
    if (!text) return { ok: false };

    try {
      const result = await api.sendMessage(sessionId, text, attachments);
      // 立即把用户消息放进本地时间轴（事件流里没有 user 消息事件）
      set((state) => {
        const current = state.byId[sessionId] || emptySessionState();
        return {
          byId: {
            ...state.byId,
            [sessionId]: { ...current, messages: current.messages.concat(result.message) },
          },
          sessions: state.sessions.map((item) =>
            item.id === sessionId ? { ...item, status: 'queued' } : item,
          ),
        };
      });
      return { ok: true, runId: result.runId };
    } catch (error) {
      if (error instanceof ApiError && error.code === 'RUN_ACTIVE') {
        set({ banner: { type: 'warn', text: '上一轮还在执行，请等待完成或先停止' } });
        return { ok: false, code: error.code };
      }
      set({ banner: { type: 'error', text: error.message } });
      return { ok: false, code: error.code };
    }
  },

  async cancelRun(sessionId) {
    try {
      await api.cancelRun(sessionId);
      return true;
    } catch (error) {
      set({ banner: { type: 'warn', text: error.message } });
      return false;
    }
  },

  /* -------------------------------------------------------------- 文件 */
  async loadTree(sessionId, path = '') {
    try {
      const nodes = await api.listFiles(sessionId, path);
      set((state) => {
        const sessionTree = { ...(state.tree[sessionId] || {}) };
        sessionTree[path] = nodes;
        return { tree: { ...state.tree, [sessionId]: sessionTree } };
      });
      return nodes;
    } catch (error) {
      set((state) => {
        const sessionTree = { ...(state.tree[sessionId] || {}) };
        sessionTree[path] = [];
        return {
          tree: { ...state.tree, [sessionId]: sessionTree },
          banner: { type: 'error', text: `文件列表加载失败：${error.message}` },
        };
      });
      return [];
    }
  },

  /** 刷新该会话所有已展开目录（file_change 后调用） */
  async refreshTree(sessionId) {
    const sessionTree = get().tree[sessionId];
    if (!sessionTree) return;
    const paths = Object.keys(sessionTree);
    await Promise.all(paths.map((path) => get().loadTree(sessionId, path)));
  },

  refreshTreeNow(sessionId) {
    void get().refreshTree(sessionId);
  },

  openPreview(sessionId, path) {
    set({ preview: { sessionId, path }, rightTab: 'preview' });
  },

  closePreview() {
    set({ preview: null, rightTab: 'files' });
  },

  setRightTab(tab) {
    set({ rightTab: tab });
  },

  /* -------------------------------------------------------------- 轮询 */
  startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      // 只在有其他会话可能变化时刷新；简单可靠优先
      void get().loadSessions();
    }, 5000);
  },

  stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  },
}));

/** run 终态 → session.status（与后端 deriveSessionStatus 一致） */
function deriveSessionStatus(runStatus) {
  switch (runStatus) {
    case 'completed':
    case 'cancelled':
      return 'idle';
    case 'failed':
    case 'timeout':
      return 'error';
    case 'interrupted':
      return 'interrupted';
    case 'queued':
    case 'running':
      return runStatus;
    default:
      return null;
  }
}

function isTerminal(status) {
  return ['completed', 'failed', 'cancelled', 'timeout', 'interrupted'].includes(status);
}

/** 文件树刷新节流：500ms 内多次 file_change 合并为一次 */
function scheduleTreeRefresh(get, sessionId) {
  if (treeRefreshTimer) clearTimeout(treeRefreshTimer);
  treeRefreshTimer = setTimeout(() => {
    treeRefreshTimer = null;
    void get().refreshTree(sessionId);
  }, 500);
}
