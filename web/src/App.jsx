/**
 * 应用入口（M0 阶段占位）
 *
 * 完整的「三栏工作台」在 M5 实现：
 *   左栏 SessionList / 中栏 ChatView / 右栏 FileTree + Previewer
 * 规范见 agents/05-frontend.md。
 *
 * 当前只保证：
 *   - 构建链路可用（T-WEB-BUILD）
 *   - 能显示健康状态，便于 M0 阶段肉眼确认服务已启动
 */
import { useEffect, useState } from 'react';

export default function App() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!cancelled) setHealth(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-slate-50 text-slate-700">
      <h1 className="text-2xl font-semibold">云端 Agent 助手工作台</h1>
      <p className="text-sm text-slate-500">M0 骨架 · 三栏工作台将在 M5 实现</p>

      <div className="w-96 rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-sm">
        <div className="mb-2 font-medium text-slate-600">服务健康状态</div>
        {error && <div className="text-red-600">连接失败：{error}</div>}
        {!error && !health && <div className="text-slate-400">检测中…</div>}
        {health && (
          <ul className="space-y-1 text-slate-600">
            <li>服务：{health.ok ? '正常' : '异常'}</li>
            <li>CLI：{health.cli?.name} {health.cli?.version}</li>
            <li>模型：{health.model || '未配置'}</li>
            <li>凭据：{health.credentialsConfigured ? '已配置' : '未配置'}</li>
          </ul>
        )}
      </div>
    </div>
  );
}
