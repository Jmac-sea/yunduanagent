/**
 * 左栏底部健康条：CLI 版本、模型名、凭据状态
 *
 * 凭据缺失时标红——发送按钮也会同步禁用（见 Composer）。
 */
import { AlertTriangle, CheckCircle2, RefreshCw, Server } from 'lucide-react';
import { useStore } from '../store.js';

export default function HealthBar() {
  const health = useStore((s) => s.health);
  const healthError = useStore((s) => s.healthError);
  const loadHealth = useStore((s) => s.loadHealth);

  const ok = health?.ok && health?.credentialsConfigured;

  return (
    <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs">
      {healthError && (
        <div className="flex items-center gap-1.5 text-red-600">
          <AlertTriangle size={12} />
          <span className="truncate" title={healthError}>
            服务连接失败
          </span>
          <button
            type="button"
            onClick={() => void loadHealth()}
            className="ml-auto rounded p-0.5 text-slate-400 hover:text-slate-600"
            title="重试"
          >
            <RefreshCw size={12} />
          </button>
        </div>
      )}

      {!healthError && !health && <div className="text-slate-400">检测服务状态…</div>}

      {!healthError && health && (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-slate-500">
            <Server size={12} className="shrink-0" />
            <span className="truncate" title={`${health.cli?.name ?? 'CLI'} ${health.cli?.version ?? ''}`}>
              {health.cli?.name ?? 'CLI'} {health.cli?.version ? `v${health.cli.version}` : '未安装'}
            </span>
            <span
              className={`ml-auto shrink-0 ${ok ? 'text-emerald-600' : 'text-red-600'}`}
              title={ok ? '凭据已配置' : '凭据未配置'}
            >
              {ok ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-slate-500">
            <span className="truncate" title={health.model || '未配置模型'}>
              模型：{health.model || '未配置'}
            </span>
          </div>

          {!health.credentialsConfigured && (
            <div className="rounded border border-red-200 bg-red-50 px-2 py-1 text-red-600">
              模型凭据未配置，请在 .env 中设置 MODEL_API_KEY 后重启
            </div>
          )}
        </div>
      )}
    </div>
  );
}
