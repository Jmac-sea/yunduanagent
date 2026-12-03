/**
 * 右栏预览器
 *
 * 分发规则（agents/05-frontend.md §3）：
 *   .md            → 渲染 / 源码切换（react-markdown + GFM）
 *   .html          → iframe sandbox="allow-scripts"（不加 allow-same-origin）
 *   .csv / .tsv    → 前 200 行表格 / 源码切换
 *   代码、json、txt → 高亮 + 复制
 *   图片           → <img>（svg 也按 img 加载）
 *   其它           → 元信息 + 下载
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  ExternalLink,
  FileWarning,
  Loader2,
  X,
} from 'lucide-react';
import { api } from '../api.js';
import { useStore } from '../store.js';
import Markdown from './Markdown.jsx';
import { formatBytes } from './ui.jsx';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i;
const MD_EXT = /\.(md|markdown)$/i;
const HTML_EXT = /\.(html?)$/i;
const CSV_EXT = /\.(csv|tsv)$/i;

/** 简单 CSV 解析：支持双引号包裹与转义 */
function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/** 源码视图：等宽 + 复制 */
function SourceView({ text, truncated }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用时静默失败 */
    }
  };

  return (
    <div className="relative h-full">
      <button
        type="button"
        onClick={() => void copy()}
        className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded border border-slate-200 bg-white/90 px-2 py-1 text-[11px] text-slate-500 shadow-sm hover:text-slate-700"
      >
        {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
        {copied ? '已复制' : '复制'}
      </button>
      <pre className="h-full overflow-auto whitespace-pre-wrap break-words bg-slate-50 p-3 pr-16 font-mono text-[11px] leading-relaxed text-slate-600">
        {text}
      </pre>
      {truncated && (
        <div className="absolute bottom-0 left-0 right-0 bg-amber-50 px-3 py-1 text-[11px] text-amber-700">
          文件较大，仅显示前 1MB。可下载查看完整内容。
        </div>
      )}
    </div>
  );
}

export default function Previewer() {
  const preview = useStore((s) => s.preview);
  const closePreview = useStore((s) => s.closePreview);

  const [state, setState] = useState({ status: 'idle', data: null, error: null });
  const [mode, setMode] = useState('render');
  const sessionRef = useRef(null);

  const ext = preview?.path.split('.').pop()?.toLowerCase() ?? '';

  // 换文件时重置视图模式
  useEffect(() => {
    setMode('render');
    if (!preview) {
      setState({ status: 'idle', data: null, error: null });
      return;
    }

    let cancelled = false;
    setState({ status: 'loading', data: null, error: null });

    api
      .fileContent(preview.sessionId, preview.path)
      .then((data) => {
        if (!cancelled) setState({ status: 'ready', data, error: null });
      })
      .catch((error) => {
        if (!cancelled) {
          // 415（不可预览）等：退化为元信息 + 下载
          setState({ status: 'unsupported', data: null, error: error.message });
        }
      });

    sessionRef.current = preview.sessionId;

    return () => {
      cancelled = true;
    };
  }, [preview?.sessionId, preview?.path]);

  const isImage = IMAGE_EXT.test(preview?.path ?? '');
  const isMd = MD_EXT.test(preview?.path ?? '');
  const isHtml = HTML_EXT.test(preview?.path ?? '');
  const isCsv = CSV_EXT.test(preview?.path ?? '');

  const csvRows = useMemo(() => {
    if (!isCsv || state.status !== 'ready' || !state.data?.content) return null;
    const rows = parseCsv(state.data.content.slice(0, 200_000), ext === 'tsv' ? '\t' : ',');
    return rows.slice(0, 200);
  }, [isCsv, state, ext]);

  if (!preview) return null;

  const title = preview.path.split('/').pop();

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 头部 */}
      <div className="flex items-center gap-1.5 border-b border-slate-100 px-2 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-600" title={preview.path}>
          {preview.path}
        </span>

        {(isMd || isHtml || isCsv) && (
          <div className="flex shrink-0 rounded border border-slate-200 p-0.5">
            <button
              type="button"
              onClick={() => setMode('render')}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                mode === 'render' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              <Eye size={10} /> 预览
            </button>
            <button
              type="button"
              onClick={() => setMode('source')}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                mode === 'source' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              <Code2 size={10} /> 源码
            </button>
          </div>
        )}

        <a
          href={api.downloadUrl(preview.sessionId, preview.path)}
          className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          title="下载该文件"
        >
          <Download size={13} />
        </a>
        <a
          href={api.rawUrl(preview.sessionId, preview.path)}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          title="新窗口打开"
        >
          <ExternalLink size={13} />
        </a>
        <button
          type="button"
          onClick={closePreview}
          className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          title="关闭预览"
        >
          <X size={13} />
        </button>
      </div>

      {/* 内容 */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {state.status === 'loading' && (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 size={14} className="animate-spin" /> 读取文件…
          </div>
        )}

        {state.status === 'unsupported' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <FileWarning size={22} className="text-slate-300" />
            <div className="text-xs text-slate-500">{state.error || '该文件类型不支持在线预览'}</div>
            <a
              href={api.downloadUrl(preview.sessionId, preview.path)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white hover:bg-slate-700"
            >
              <Download size={12} /> 下载文件
            </a>
          </div>
        )}

        {state.status === 'ready' && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1 overflow-hidden">
              {isImage && (
                <div className="flex h-full items-center justify-center overflow-auto bg-[repeating-conic-gradient(#f1f5f9_0%_25%,white_0%_50%)] bg-[length:16px_16px] p-3">
                  <img
                    src={api.rawUrl(preview.sessionId, preview.path)}
                    alt={title}
                    className="max-h-full max-w-full object-contain shadow-sm"
                  />
                </div>
              )}

              {!isImage && isMd && mode === 'render' && (
                <div className="h-full overflow-y-auto px-4 py-3">
                  <Markdown>{state.data.content || ''}</Markdown>
                </div>
              )}

              {!isImage && isMd && mode === 'source' && (
                <SourceView text={state.data.content || ''} truncated={state.data.truncated} />
              )}

              {!isImage && isHtml && mode === 'render' && (
                <iframe
                  title={title}
                  src={api.rawUrl(preview.sessionId, preview.path)}
                  sandbox="allow-scripts"
                  className="h-full w-full border-0 bg-white"
                />
              )}

              {!isImage && isHtml && mode === 'source' && (
                <SourceView text={state.data.content || ''} truncated={state.data.truncated} />
              )}

              {!isImage && isCsv && mode === 'render' && csvRows && (
                <div className="h-full overflow-auto">
                  <table className="min-w-full border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-slate-50">
                      <tr>
                        {(csvRows[0] || []).map((cell, index) => (
                          <th
                            key={index}
                            className="whitespace-nowrap border border-slate-200 px-2 py-1 text-left font-medium text-slate-600"
                          >
                            {cell}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {csvRows.slice(1).map((row, rowIndex) => (
                        <tr key={rowIndex} className="odd:bg-white even:bg-slate-50/60">
                          {row.map((cell, cellIndex) => (
                            <td
                              key={cellIndex}
                              className="max-w-[280px] truncate whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-600"
                              title={cell}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {csvRows.length >= 200 && (
                    <div className="px-3 py-2 text-[11px] text-slate-400">仅显示前 200 行</div>
                  )}
                </div>
              )}

              {!isImage && isCsv && mode === 'source' && (
                <SourceView text={state.data.content || ''} truncated={state.data.truncated} />
              )}

              {!isImage && !isMd && !isHtml && !isCsv && (
                <SourceView text={state.data.content || ''} truncated={state.data.truncated} />
              )}
            </div>

            {/* 元信息条 */}
            <div className="shrink-0 border-t border-slate-100 bg-white px-3 py-1 text-[10px] text-slate-400">
              {formatBytes(state.data.size)}
              {state.data.truncated ? '（已截断）' : ''}
              {state.data.contentType ? ` · ${state.data.contentType}` : ''}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
