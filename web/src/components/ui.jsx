/**
 * 通用小组件：状态点、状态徽章、时间格式化、空状态
 */
import { AlertCircle, CheckCircle2, Clock, Loader2, XCircle, PauseCircle, Inbox } from 'lucide-react';

/** 会话 / run 状态对应的颜色与文案 */
const STATUS_META = {
  idle: { dot: 'bg-slate-300', text: '空闲', tone: 'text-slate-500' },
  queued: { dot: 'bg-amber-400 animate-pulse', text: '排队中', tone: 'text-amber-600' },
  running: { dot: 'bg-blue-500 animate-pulse', text: '执行中', tone: 'text-blue-600' },
  error: { dot: 'bg-red-500', text: '出错', tone: 'text-red-600' },
  interrupted: { dot: 'bg-orange-400', text: '已中断', tone: 'text-orange-600' },
  completed: { dot: 'bg-emerald-500', text: '完成', tone: 'text-emerald-600' },
  failed: { dot: 'bg-red-500', text: '失败', tone: 'text-red-600' },
  cancelled: { dot: 'bg-slate-400', text: '已停止', tone: 'text-slate-500' },
  timeout: { dot: 'bg-orange-500', text: '超时', tone: 'text-orange-600' },
};

/** 状态圆点（侧栏列表用） */
export function StatusDot({ status, className = '' }) {
  const meta = STATUS_META[status] || STATUS_META.idle;
  return (
    <span
      title={meta.text}
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${meta.dot} ${className}`}
    />
  );
}

/** 状态徽章（会话标题栏用） */
export function StatusBadge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.idle;
  const Icon =
    status === 'running' || status === 'queued'
      ? Loader2
      : status === 'error'
        ? XCircle
        : status === 'interrupted'
          ? PauseCircle
          : status === 'completed'
            ? CheckCircle2
            : Clock;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs ${meta.tone}`}
    >
      <Icon size={12} className={status === 'running' ? 'animate-spin' : ''} />
      {meta.text}
    </span>
  );
}

/** 毫秒 → 相对时间 */
export function relativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

/** 毫秒 → 时长文案 */
export function formatDuration(ms) {
  if (!ms || ms < 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

/** 字节数 → 可读大小 */
export function formatBytes(bytes) {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 空状态 */
export function EmptyState({ title, description, icon: Icon = Inbox, children }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="rounded-full bg-slate-100 p-3 text-slate-400">
        <Icon size={22} />
      </div>
      <div className="text-sm font-medium text-slate-600">{title}</div>
      {description && <p className="max-w-md text-xs leading-relaxed text-slate-400">{description}</p>}
      {children}
    </div>
  );
}

export { STATUS_META, AlertCircle };
