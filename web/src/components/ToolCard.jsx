/**
 * 工具调用卡片
 *
 * 展示：工具名 + summary；运行中呼吸动画；展开显示 input 与 result
 * （默认 20 行，可展开全部）。规范见 agents/05-frontend.md §2。
 */
import { useState } from 'react';
import {
  Terminal,
  FileText,
  FilePen,
  Search,
  FolderSearch,
  Globe,
  Wrench,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { truncatePreview } from './format.js';

/** 工具名 → 图标 */
function iconFor(name) {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return Terminal;
    case 'Read':
      return FileText;
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return FilePen;
    case 'Grep':
      return Search;
    case 'Glob':
      return FolderSearch;
    case 'WebFetch':
    case 'WebSearch':
      return Globe;
    default:
      return Wrench;
  }
}

/** 工具名 → 中文动作词 */
function verbFor(name) {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return '执行命令';
    case 'Read':
      return '读取文件';
    case 'Write':
      return '写入文件';
    case 'Edit':
      return '修改文件';
    case 'Grep':
      return '搜索内容';
    case 'Glob':
      return '查找文件';
    case 'WebFetch':
      return '抓取网页';
    case 'WebSearch':
      return '联网搜索';
    default:
      return '调用工具';
  }
}

const DEFAULT_LINES = 20;

export default function ToolCard({ tool }) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const Icon = iconFor(tool.name);
  const running = tool.status === 'running';
  const isError = tool.status === 'error';

  const inputText = tool.input == null ? '' : JSON.stringify(tool.input, null, 2);
  const resultText = tool.result?.content ?? '';
  const resultLines = resultText ? resultText.split('\n') : [];
  const clipped = showAll ? resultText : resultLines.slice(0, DEFAULT_LINES).join('\n');
  const hiddenLines = Math.max(0, resultLines.length - DEFAULT_LINES);

  return (
    <div
      className={`overflow-hidden rounded-lg border text-xs ${
        isError ? 'border-red-200 bg-red-50/40' : 'border-slate-200 bg-white'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition hover:bg-slate-50"
      >
        {open ? (
          <ChevronDown size={13} className="shrink-0 text-slate-400" />
        ) : (
          <ChevronRight size={13} className="shrink-0 text-slate-400" />
        )}

        <Icon size={13} className={`shrink-0 ${isError ? 'text-red-500' : 'text-slate-500'}`} />

        <span className="shrink-0 font-medium text-slate-700">{verbFor(tool.name)}</span>
        <span className="shrink-0 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-500">
          {tool.name}
        </span>

        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-500" title={tool.summary}>
          {tool.summary || '—'}
        </span>

        {running && (
          <span className="flex shrink-0 items-center gap-1 text-[10px] text-blue-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
            运行中
          </span>
        )}
        {isError && <AlertTriangle size={13} className="shrink-0 text-red-500" />}
        {!running && !isError && tool.status === 'done' && (
          <CheckCircle2 size={13} className="shrink-0 text-emerald-500" />
        )}
      </button>

      {open && (
        <div className="space-y-2 border-t border-slate-100 px-2.5 py-2">
          {inputText && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">参数</div>
              <pre className="max-h-56 overflow-auto rounded bg-slate-50 p-2 font-mono text-[11px] leading-relaxed text-slate-600">
                {truncatePreview(inputText, 4000)}
              </pre>
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between text-[10px] font-medium uppercase tracking-wide text-slate-400">
              <span>结果</span>
              {tool.result?.truncated && <span className="text-orange-500">原始输出已截断</span>}
            </div>
            {resultText ? (
              <>
                <pre
                  className={`max-h-72 overflow-auto rounded p-2 font-mono text-[11px] leading-relaxed ${
                    isError ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-600'
                  }`}
                >
                  {clipped}
                </pre>
                {hiddenLines > 0 && !showAll && (
                  <button
                    type="button"
                    onClick={() => setShowAll(true)}
                    className="mt-1 text-[11px] text-blue-600 hover:underline"
                  >
                    展开全部（还有 {hiddenLines} 行）
                  </button>
                )}
                {showAll && hiddenLines > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAll(false)}
                    className="mt-1 text-[11px] text-blue-600 hover:underline"
                  >
                    收起
                  </button>
                )}
              </>
            ) : (
              <div className="rounded bg-slate-50 p-2 text-[11px] text-slate-400">
                {running ? '等待工具返回…' : '没有输出'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
