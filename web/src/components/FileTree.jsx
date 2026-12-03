/**
 * 右栏文件树
 *
 * - 惰性展开：点目录才加载下一层（GET /files?path=）
 * - uploads/ 标注「上传材料」
 * - 新增/修改项高亮（依据最近一次 file_change）
 * - 刷新按钮 / 上传 / 下载 zip
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  File as FileIcon,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { useStore } from '../store.js';
import { api } from '../api.js';
import { formatBytes } from './ui.jsx';

/** 依据扩展名给图标 */
function iconFor(node) {
  if (node.type === 'dir') return null;
  const name = node.name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp|ico|svg)$/.test(name)) return FileImage;
  if (/\.(js|jsx|ts|tsx|py|go|rs|java|c|cpp|h|css|scss|json|yaml|yml|sh|ps1|sql|html|xml)$/.test(name))
    return FileCode2;
  if (/\.(md|markdown|txt|log|csv|tsv)$/.test(name)) return FileText;
  return FileIcon;
}

/** 单行 */
function TreeRow({ node, depth, expanded, loading, onToggle, onOpen, active, highlight }) {
  const isDir = node.type === 'dir';
  const Icon = isDir ? (expanded ? FolderOpen : Folder) : iconFor(node) || FileIcon;
  const isUploads = node.path === 'uploads';

  return (
    <button
      type="button"
      onClick={() => (isDir ? onToggle(node.path) : onOpen(node.path))}
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs transition ${
        active ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100'
      } ${highlight ? 'ring-1 ring-inset ring-emerald-200' : ''}`}
      title={node.path}
    >
      {isDir ? (
        loading ? (
          <Loader2 size={12} className="shrink-0 animate-spin text-slate-400" />
        ) : expanded ? (
          <ChevronDown size={12} className="shrink-0 text-slate-400" />
        ) : (
          <ChevronRight size={12} className="shrink-0 text-slate-400" />
        )
      ) : (
        <span className="w-3 shrink-0" />
      )}

      <Icon size={13} className={`shrink-0 ${isDir ? 'text-amber-500' : 'text-slate-400'}`} />

      <span className="min-w-0 flex-1 truncate">{node.name}</span>

      {isUploads && (
        <span className="shrink-0 rounded bg-blue-50 px-1 text-[10px] text-blue-600">上传材料</span>
      )}
      {!isDir && node.size != null && (
        <span className="shrink-0 text-[10px] text-slate-400">{formatBytes(node.size)}</span>
      )}
    </button>
  );
}

export default function FileTree() {
  const activeSessionId = useStore((s) => s.activeSessionId);
  const tree = useStore((s) => (s.activeSessionId ? s.tree[s.activeSessionId] : null));
  const preview = useStore((s) => s.preview);
  const loadTree = useStore((s) => s.loadTree);
  const openPreview = useStore((s) => s.openPreview);

  const [expanded, setExpanded] = useState(() => new Set());
  const [loadingPaths, setLoadingPaths] = useState(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [highlight, setHighlight] = useState(() => new Set());

  // 会话切换：重置展开状态
  useEffect(() => {
    setExpanded(new Set());
    setLoadingPaths(new Set());
    setHighlight(new Set());
  }, [activeSessionId]);

  // 最近一次 file_change 的路径高亮 3 秒
  const events = useStore((s) => (s.activeSessionId ? s.byId[s.activeSessionId]?.events : null));

  useEffect(() => {
    if (!events?.length) return;
    const last = [...events].reverse().find((event) => event.type === 'file_change');
    if (!last) return;
    const paths = Array.isArray(last.paths) ? last.paths : [];
    if (paths.length === 0) return;

    setHighlight(new Set(paths));
    const timer = setTimeout(() => setHighlight(new Set()), 3000);
    return () => clearTimeout(timer);
  }, [events]);

  const toggleDir = useCallback(
    async (path) => {
      if (expanded.has(path)) {
        const next = new Set(expanded);
        next.delete(path);
        setExpanded(next);
        return;
      }

      const next = new Set(expanded);
      next.add(path);
      setExpanded(next);

      if (!tree?.[path]) {
        setLoadingPaths((prev) => new Set(prev).add(path));
        await loadTree(activeSessionId, path);
        setLoadingPaths((prev) => {
          const copy = new Set(prev);
          copy.delete(path);
          return copy;
        });
      }
    },
    [activeSessionId, expanded, loadTree, tree],
  );

  const refresh = async () => {
    setRefreshing(true);
    await useStore.getState().refreshTree(activeSessionId);
    setRefreshing(false);
  };

  const uploadFiles = async (files) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const result = await api.upload(activeSessionId, Array.from(files));
      if (result.files?.length) {
        await useStore.getState().refreshTree(activeSessionId);
        useStore.getState().setBanner({
          type: 'success',
          text: `已上传 ${result.files.length} 个文件到 uploads/`,
        });
      }
      if (result.rejected?.length) {
        useStore.getState().setBanner({
          type: 'warn',
          text: `部分文件未上传：${result.rejected.map((item) => item.name).join('、')}`,
        });
      }
    } catch (error) {
      useStore.getState().setBanner({ type: 'error', text: error.message });
    } finally {
      setUploading(false);
    }
  };

  /** 递归渲染某一层 */
  const renderLevel = (path, depth) => {
    const nodes = tree?.[path];
    if (!nodes) return null;

    return nodes.map((node) => {
      const isExpanded = expanded.has(node.path);
      const row = (
        <div key={node.path}>
          <TreeRow
            node={node}
            depth={depth}
            expanded={isExpanded}
            loading={loadingPaths.has(node.path)}
            onToggle={(target) => void toggleDir(target)}
            onOpen={(target) => openPreview(activeSessionId, target)}
            active={preview?.path === node.path}
            highlight={highlight.has(node.path)}
          />
          {node.type === 'dir' && isExpanded && renderLevel(node.path, depth + 1)}
        </div>
      );
      return row;
    });
  };

  const rootNodes = tree?.[''];
  const isEmpty = rootNodes && rootNodes.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 工具条 */}
      <div className="flex items-center gap-1 border-b border-slate-100 px-2 py-1.5">
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={!activeSessionId || refreshing}
          className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          title="刷新文件树"
        >
          {refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          刷新
        </button>

        <label className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100">
          {uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
          上传
          <input
            type="file"
            multiple
            className="hidden"
            disabled={!activeSessionId || uploading}
            onChange={(event) => {
              void uploadFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </label>

        <a
          href={activeSessionId ? api.archiveUrl(activeSessionId) : '#'}
          className={`ml-auto inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100 ${
            activeSessionId ? '' : 'pointer-events-none opacity-40'
          }`}
          title="下载整个会话工作目录（zip）"
        >
          <Download size={12} /> zip
        </a>
      </div>

      {/* 树 */}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {!activeSessionId && <div className="px-3 py-4 text-[11px] text-slate-400">先选择一个会话</div>}

        {activeSessionId && !rootNodes && (
          <div className="flex items-center gap-2 px-3 py-4 text-[11px] text-slate-400">
            <Loader2 size={12} className="animate-spin" /> 加载中…
          </div>
        )}

        {activeSessionId && isEmpty && (
          <div className="px-3 py-6 text-center text-[11px] leading-relaxed text-slate-400">
            工作目录还是空的。
            <br />
            助手产出的文件会出现在这里。
          </div>
        )}

        {activeSessionId && rootNodes && rootNodes.length > 0 && renderLevel('', 0)}
      </div>
    </div>
  );
}
