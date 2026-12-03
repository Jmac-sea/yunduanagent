/**
 * 左栏会话列表
 *
 * 职责（agents/05-frontend.md §2）：
 *   - 新建会话
 *   - 会话项：标题、状态圆点、相对时间
 *   - 重命名（双击或菜单）
 *   - 删除（二次确认，运行中的会话给出更明确的警告）
 */
import { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, MoreHorizontal, Pencil, Trash2, Loader2 } from 'lucide-react';
import { useStore } from '../store.js';
import { StatusDot, relativeTime, EmptyState } from './ui.jsx';

export default function SessionList() {
  const sessions = useStore((s) => s.sessions);
  const sessionsLoading = useStore((s) => s.sessionsLoading);
  const activeSessionId = useStore((s) => s.activeSessionId);
  const selectSession = useStore((s) => s.selectSession);
  const createSession = useStore((s) => s.createSession);
  const renaming = useStore((s) => s.pendingRename);

  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [menuOpenId, setMenuOpenId] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  /** 点空白处关闭菜单 */
  useEffect(() => {
    if (!menuOpenId) return undefined;
    const onClick = () => setMenuOpenId(null);
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [menuOpenId]);

  const startRename = (session) => {
    setEditingId(session.id);
    setDraft(session.title);
    setMenuOpenId(null);
  };

  const commitRename = async () => {
    const id = editingId;
    const title = draft.trim();
    setEditingId(null);
    if (!id || !title) return;
    await useStore.getState().renameSession(id, title);
  };

  const askDelete = (session) => {
    setMenuOpenId(null);
    setConfirmDelete(session);
  };

  const doDelete = async () => {
    const session = confirmDelete;
    setConfirmDelete(null);
    if (!session) return;
    await useStore.getState().deleteSession(session.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 新建 */}
      <div className="p-3">
        <button
          type="button"
          onClick={() => void createSession()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-slate-700 disabled:opacity-60"
        >
          <MessageSquarePlus size={15} />
          新建会话
        </button>
      </div>

      {/* 列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {sessionsLoading && sessions.length === 0 && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-400">
            <Loader2 size={13} className="animate-spin" /> 加载中…
          </div>
        )}

        {!sessionsLoading && sessions.length === 0 && (
          <EmptyState
            title="还没有会话"
            description="新建一个会话，交给助手开发工具、整理材料或分析数据。"
          />
        )}

        <ul className="space-y-0.5">
          {sessions.map((session) => {
            const isActive = session.id === activeSessionId;
            const isEditing = editingId === session.id;
            const busy = session.status === 'running' || session.status === 'queued';

            return (
              <li key={session.id} className="relative">
                {isEditing ? (
                  <input
                    ref={inputRef}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={() => void commitRename()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void commitRename();
                      }
                      if (event.key === 'Escape') setEditingId(null);
                    }}
                    className="w-full rounded-md border border-blue-300 bg-white px-2 py-1.5 text-sm outline-none ring-2 ring-blue-100"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => void selectSession(session.id)}
                    onDoubleClick={() => startRename(session)}
                    className={`group flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition ${
                      isActive ? 'bg-white shadow-sm ring-1 ring-slate-200' : 'hover:bg-slate-200/60'
                    }`}
                  >
                    <StatusDot status={session.status} className="mt-1.5" />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-sm ${
                          isActive ? 'font-medium text-slate-900' : 'text-slate-600'
                        }`}
                        title={session.title}
                      >
                        {session.title || '未命名会话'}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                        <span>{relativeTime(session.updated_at)}</span>
                        {busy && <span className="text-blue-500">进行中</span>}
                        {session.status === 'error' && <span className="text-red-500">需处理</span>}
                      </span>
                    </span>

                    <span
                      role="button"
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenuOpenId(menuOpenId === session.id ? null : session.id);
                      }}
                      className="mt-0.5 shrink-0 rounded p-1 text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-600 group-hover:opacity-100"
                      title="更多操作"
                    >
                      <MoreHorizontal size={14} />
                    </span>
                  </button>
                )}

                {menuOpenId === session.id && (
                  <div className="absolute right-1 top-9 z-20 w-32 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                    <button
                      type="button"
                      onClick={() => startRename(session)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-600 hover:bg-slate-50"
                    >
                      <Pencil size={12} /> 重命名
                    </button>
                    <button
                      type="button"
                      onClick={() => askDelete(session)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-red-600 hover:bg-red-50"
                    >
                      <Trash2 size={12} /> 删除
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* 删除确认 */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
            <div className="text-sm font-semibold text-slate-800">删除会话？</div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              将删除「{confirmDelete.title}」的对话记录与工作目录中的全部文件，且不可恢复。
              {confirmDelete.status === 'running' && (
                <span className="mt-1 block font-medium text-orange-600">
                  该会话正在执行任务，删除会先停止当前任务。
                </span>
              )}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void doDelete()}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
