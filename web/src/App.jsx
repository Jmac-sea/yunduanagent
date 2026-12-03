/**
 * 应用外壳：三栏工作台（5a 阶段：左栏 + 会话工作区占位）
 *
 * 5b 接入对话流与 SSE，5c 接入文件树与预览。
 * 布局规范见 agents/05-frontend.md §1。
 */
import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useStore } from './store.js';
import SessionList from './components/SessionList.jsx';
import HealthBar from './components/HealthBar.jsx';

/** 全局提示条 */
function Banner() {
  const banner = useStore((s) => s.banner);
  const setBanner = useStore((s) => s.setBanner);

  useEffect(() => {
    if (!banner) return undefined;
    const timer = setTimeout(() => setBanner(null), banner.type === 'error' ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [banner, setBanner]);

  if (!banner) return null;

  const tone =
    banner.type === 'error'
      ? 'bg-red-600'
      : banner.type === 'warn'
        ? 'bg-amber-500'
        : banner.type === 'success'
          ? 'bg-emerald-600'
          : 'bg-slate-800';

  const Icon = banner.type === 'error' ? AlertTriangle : banner.type === 'success' ? CheckCircle2 : Info;

  return (
    <div className={`flex items-center gap-2 px-4 py-2 text-xs text-white ${tone}`}>
      <Icon size={13} />
      <span className="min-w-0 flex-1">{banner.text}</span>
      <button type="button" onClick={() => setBanner(null)} className="rounded p-0.5 hover:bg-white/20">
        <X size={13} />
      </button>
    </div>
  );
}

export default function App() {
  const activeSessionId = useStore((s) => s.activeSessionId);
  const sessions = useStore((s) => s.sessions);

  const loadHealth = useStore((s) => s.loadHealth);
  const loadSessions = useStore((s) => s.loadSessions);
  const startPolling = useStore((s) => s.startPolling);
  const stopPolling = useStore((s) => s.stopPolling);

  // 启动：健康检查 + 会话列表 + 5s 轮询
  useEffect(() => {
    void loadHealth();
    void loadSessions();
    startPolling();

    const healthTimer = setInterval(() => void loadHealth(), 60_000);

    return () => {
      clearInterval(healthTimer);
      stopPolling();
      useStore.getState().closeActiveStream();
    };
  }, [loadHealth, loadSessions, startPolling, stopPolling]);

  // 首次加载后自动选中最近会话（刷新页面恢复上下文）
  useEffect(() => {
    if (activeSessionId || sessions.length === 0) return;
    void useStore.getState().selectSession(sessions[0].id);
  }, [sessions, activeSessionId]);

  const active = sessions.find((item) => item.id === activeSessionId) || null;

  return (
    <div className="flex h-full flex-col bg-slate-100 text-slate-800">
      <Banner />

      <div className="flex min-h-0 flex-1">
        {/* 左栏 */}
        <aside className="flex w-[260px] shrink-0 flex-col border-r border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2 px-3 pt-3">
            <span className="text-sm font-semibold tracking-tight text-slate-800">云端 Agent 工作台</span>
          </div>
          <p className="px-3 pb-1 pt-0.5 text-[11px] text-slate-400">把任务交给助手，随时回来继续</p>
          <SessionList />
          <HealthBar />
        </aside>

        {/* 中栏：对话流与输入区在 5b 接入 */}
        <main className="flex min-w-0 flex-1 flex-col bg-slate-50">
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <div className="text-center">
              <div className="text-sm font-medium text-slate-600">
                {active ? active.title : '选择或新建一个会话'}
              </div>
              <p className="mt-1 text-xs text-slate-400">对话流与实时状态将在下一步接入。</p>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
