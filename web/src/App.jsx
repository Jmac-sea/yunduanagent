/**
 * 应用外壳：三栏工作台
 *
 * ┌ 左栏 260px ───┬ 中栏 flex ─────────────────────┬ 右栏 ≥420px 可折叠 ─────┐
 * │ + 新建会话     │ 顶部：会话标题 / 状态徽章        │ 标签：文件 | 预览        │
 * │ 会话列表       │ 消息与 run 时间轴（滚动）        │ 文件树（uploads/ 区分）  │
 * │ （状态圆点）   │ 底部：输入区 + 附件 + 发送/停止  │ 预览器                  │
 * │ 底部：健康条   │                                 │ [上传] [下载 zip]        │
 * └───────────────┴─────────────────────────────────┴─────────────────────────┘
 *
 * 规范见 agents/05-frontend.md。
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { useStore } from './store.js';
import SessionList from './components/SessionList.jsx';
import HealthBar from './components/HealthBar.jsx';
import ChatView from './components/ChatView.jsx';
import FileTree from './components/FileTree.jsx';
import Previewer from './components/Previewer.jsx';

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

/** 右栏：文件 / 预览 标签 */
function SidePanel() {
  const rightTab = useStore((s) => s.rightTab);
  const setRightTab = useStore((s) => s.setRightTab);
  const preview = useStore((s) => s.preview);
  const activeSessionId = useStore((s) => s.activeSessionId);

  const tabs = [
    { key: 'files', label: '文件' },
    { key: 'preview', label: '预览', disabled: !preview },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            disabled={tab.disabled}
            onClick={() => setRightTab(tab.key)}
            className={`relative px-2.5 py-2 text-xs transition ${
              rightTab === tab.key
                ? 'font-medium text-slate-900'
                : 'text-slate-500 hover:text-slate-700'
            } ${tab.disabled ? 'cursor-not-allowed opacity-40' : ''}`}
          >
            {tab.label}
            {tab.key === 'preview' && preview && (
              <span className="ml-1 max-w-[110px] truncate text-[10px] text-slate-400">
                {preview.path.split('/').pop()}
              </span>
            )}
            {rightTab === tab.key && (
              <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-slate-900" />
            )}
          </button>
        ))}
        <span className="ml-auto pr-1 text-[10px] text-slate-400">
          {activeSessionId ? '会话工作目录' : ''}
        </span>
      </div>

      <div className="min-h-0 flex-1">
        {rightTab === 'preview' && preview ? <Previewer /> : <FileTree />}
      </div>
    </div>
  );
}

export default function App() {
  const [panelOpen, setPanelOpen] = useState(true);
  const activeSessionId = useStore((s) => s.activeSessionId);
  const preview = useStore((s) => s.preview);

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

  // 有预览时自动切到预览标签
  useEffect(() => {
    if (preview) {
      setPanelOpen(true);
      useStore.getState().setRightTab('preview');
    }
  }, [preview]);

  // 首次加载后自动选中最近会话（刷新页面恢复上下文）
  const sessions = useStore((s) => s.sessions);
  useEffect(() => {
    if (activeSessionId || sessions.length === 0) return;
    void useStore.getState().selectSession(sessions[0].id);
  }, [sessions, activeSessionId]);

  return (
    // fixed inset-0：不依赖 html/body/#root 的高度链，任何窗口尺寸或缩放变化都铺满视口
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-slate-100 text-slate-800">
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

        {/* 中栏 */}
        <main className="flex min-w-0 flex-1 flex-col bg-slate-50">
          <ChatView />
        </main>

        {/* 右栏 */}
        <aside
          className={`hidden shrink-0 flex-col border-l border-slate-200 bg-white lg:flex ${
            panelOpen ? 'w-[440px]' : 'w-0 border-l-0'
          } transition-all duration-200`}
        >
          {panelOpen && <SidePanel />}
        </aside>

        {/* 右栏折叠开关 */}
        <button
          type="button"
          onClick={() => setPanelOpen((value) => !value)}
          className="hidden w-8 shrink-0 items-center justify-center border-l border-slate-200 bg-white text-slate-400 hover:text-slate-600 lg:flex"
          title={panelOpen ? '收起右栏' : '展开右栏'}
        >
          {panelOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
        </button>
      </div>
    </div>
  );
}
