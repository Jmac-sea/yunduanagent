/**
 * 一个 run 的时间轴
 *
 * 内容：thinking（折叠）、text、ToolCard、error、成果芯片、耗时/用量
 * 结束状态：completed / failed / cancelled / timeout / interrupted 各有可读文案
 */
import { useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  FilePlus2,
  FilePenLine,
  AlertTriangle,
  Ban,
  TimerOff,
  PlugZap,
} from 'lucide-react';
import ToolCard from './ToolCard.jsx';
import { buildTimeline, findRunStatus, findResultEvent, formatTokens, formatCost } from './format.js';
import { formatDuration } from './ui.jsx';

/** run 终态文案 */
const STATUS_TEXT = {
  completed: { label: '完成', tone: 'text-emerald-600' },
  failed: { label: '失败', tone: 'text-red-600' },
  cancelled: { label: '已停止', tone: 'text-slate-500' },
  timeout: { label: '超时终止', tone: 'text-orange-600' },
  interrupted: { label: '服务重启导致中断', tone: 'text-orange-600' },
  running: { label: '执行中', tone: 'text-blue-600' },
  queued: { label: '排队中', tone: 'text-amber-600' },
};

/** thinking 折叠块 */
function ThinkingBlock({ text }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] text-slate-500 hover:text-slate-700"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Brain size={12} />
        思考过程
        <span className="ml-auto shrink-0 text-slate-400">{open ? '收起' : '展开'}</span>
      </button>
      {open && (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap px-3 pb-2 text-[11px] leading-relaxed text-slate-500">
          {text}
        </pre>
      )}
    </div>
  );
}

/** 成果芯片：点击右栏预览 */
function ChangedFiles({ files, onOpenFile }) {
  if (!files?.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.map((file) => {
        const isNew = file.change === 'added';
        const Icon = isNew ? FilePlus2 : FilePenLine;
        return (
          <button
            key={file.path}
            type="button"
            onClick={() => onOpenFile?.(file.path)}
            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700 transition hover:bg-emerald-100"
            title={`${isNew ? '新增' : '修改'}：${file.path}`}
          >
            <Icon size={11} />
            <span className="max-w-[220px] truncate font-mono">{file.path}</span>
            {file.size != null && <span className="text-emerald-500">{Math.max(1, Math.round(file.size / 1024))}KB</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * @param {{ run: object, events: object[], onOpenFile?: (path: string) => void }} props
 */
export default function RunBlock({ run, events, onOpenFile }) {
  const timeline = buildTimeline(events, run.id);
  const liveStatus = findRunStatus(events, run.id);
  const status = liveStatus || run.status || 'running';
  const result = findResultEvent(events, run.id);

  const meta = STATUS_TEXT[status] || STATUS_TEXT.running;
  const duration =
    run.usage?.durationMs ??
    result?.durationMs ??
    (run.started_at && run.finished_at ? run.finished_at - run.started_at : null);

  const changedFiles = run.changed_files?.length
    ? run.changed_files
    : collectFinalFiles(events, run.id);

  const hasBody = timeline.length > 0;

  return (
    <div className="space-y-2">
      {/* 时间轴 */}
      {hasBody && (
        <div className="space-y-2">
          {timeline.map((item) => {
            if (item.kind === 'thinking') return <ThinkingBlock key={item.id} text={item.text} />;
            if (item.kind === 'text') {
              return (
                <div key={item.id} className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                  {item.text}
                </div>
              );
            }
            if (item.kind === 'tool') return <ToolCard key={item.id} tool={item} />;
            if (item.kind === 'error') {
              return (
                <div key={item.id} className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-red-700">
                    <AlertTriangle size={13} />
                    {item.message || '执行出错'}
                    {item.code && (
                      <span className="rounded bg-red-100 px-1 py-0.5 font-mono text-[10px] text-red-600">
                        {item.code}
                      </span>
                    )}
                  </div>
                  {item.stderrTail && (
                    <pre className="mt-1.5 max-h-40 overflow-auto rounded bg-white/70 p-2 font-mono text-[10px] leading-relaxed text-red-600">
                      {item.stderrTail}
                    </pre>
                  )}
                </div>
              );
            }
            return null;
          })}
        </div>
      )}

      {/* 成果芯片 */}
      {changedFiles.length > 0 && <ChangedFiles files={changedFiles} onOpenFile={onOpenFile} />}

      {/* 状态行 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
        <span className={`inline-flex items-center gap-1 font-medium ${meta.tone}`}>
          {status === 'interrupted' ? (
            <PlugZap size={12} />
          ) : status === 'timeout' ? (
            <TimerOff size={12} />
          ) : status === 'cancelled' ? (
            <Ban size={12} />
          ) : (
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                status === 'running' ? 'animate-pulse bg-blue-500' : 'bg-current opacity-60'
              }`}
            />
          )}
          {meta.label}
        </span>

        {duration != null && (
          <span className="inline-flex items-center gap-1">
            <Clock size={11} /> {formatDuration(duration)}
          </span>
        )}

        {(result?.inputTokens != null || result?.outputTokens != null) && (
          <span className="inline-flex items-center gap-1" title="输入 / 输出 token">
            {formatTokens(result.inputTokens) ?? '—'} / {formatTokens(result.outputTokens) ?? '—'} tokens
          </span>
        )}

        {result?.costUsd != null && (
          <span className="inline-flex items-center gap-1">
            <Coins size={11} /> {formatCost(result.costUsd)}
          </span>
        )}

        {status === 'interrupted' && (
          <span className="text-orange-500">服务重启导致本轮中断，可直接继续提问</span>
        )}
        {status === 'timeout' && <span className="text-orange-500">本轮超时已终止</span>}
      </div>
    </div>
  );
}

/** 从 file_change(final) 事件里兜底取成果清单 */
function collectFinalFiles(events, runId) {
  let files = [];
  for (const event of events) {
    if (event.type !== 'file_change' || !event.final) continue;
    if (runId && event.runId !== runId) continue;
    if (Array.isArray(event.changed)) files = event.changed;
  }
  return files;
}
