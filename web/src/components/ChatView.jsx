/**
 * 中栏对话流
 *
 * 渲染顺序：user 消息 / system 提示 / run 时间轴（assistant 汇总文本已由
 * run 的 text 事件覆盖时不再重复渲染），按 created_at 归并排序。
 *
 * 滚动规则（agents/05-frontend.md §5.6）：用户位于底部时跟随；上滚后停止
 * 跟随并显示「回到底部」。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Loader2, WifiOff, Sparkles } from 'lucide-react';
import { useStore } from '../store.js';
import RunBlock from './RunBlock.jsx';
import Markdown from './Markdown.jsx';
import Composer from './Composer.jsx';
import { EmptyState, StatusBadge } from './ui.jsx';

/** 判断某个 run 是否已经有 text 事件（有则 assistant 汇总不再重复显示） */
function runHasText(events, runId) {
  return events.some((event) => event.type === 'text' && event.runId === runId);
}

export default function ChatView() {
  const activeSessionId = useStore((s) => s.activeSessionId);
  const sessions = useStore((s) => s.sessions);
  const sessionState = useStore((s) => (s.activeSessionId ? s.byId[s.activeSessionId] : null));
  const openPreview = useStore((s) => s.openPreview);
  const selectSession = useStore((s) => s.selectSession);

  const scrollRef = useRef(null);
  const [atBottom, setAtBottom] = useState(true);

  const session = sessions.find((item) => item.id === activeSessionId) || null;
  const messages = sessionState?.messages ?? [];
  const runs = sessionState?.runs ?? [];
  const events = sessionState?.events ?? [];

  /** 组装时间轴 */
  const items = useMemo(() => {
    const list = [];

    for (const message of messages) {
      if (message.role === 'assistant') {
        // run 已通过 text 事件渲染过正文时跳过，避免重复
        if (message.run_id && runHasText(events, message.run_id)) continue;
        list.push({ kind: 'assistant', id: message.id, at: message.created_at, message });
      } else {
        list.push({ kind: message.role, id: message.id, at: message.created_at, message });
      }
    }

    for (const run of runs) {
      list.push({ kind: 'run', id: `run-${run.id}`, at: run.created_at, run });
    }

    list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    return list;
  }, [messages, runs, events]);

  // 新内容到达时：若在底部则跟随
  useEffect(() => {
    if (!atBottom) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [items, events.length, atBottom]);

  // 切换会话时回到顶部
  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
    setAtBottom(true);
  }, [activeSessionId]);

  const onScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
    setAtBottom(distance < 80);
  };

  if (!activeSessionId) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState
          icon={Sparkles}
          title="开始一段新的工作"
          description="在左侧新建会话，然后告诉助手你希望它做什么。可以开发一个小工具，也可以上传材料请它分析整理。"
        >
          <div className="mt-2 grid w-full max-w-lg gap-2">
            <button
              type="button"
              onClick={async () => {
                const created = await useStore.getState().createSession();
                if (created) {
                  await useStore.getState().sendMessage(
                    created.id,
                    '帮我写一个小工具：读取 public 目录下的 CSV 并汇总成一份 Markdown 报告。',
                  );
                }
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-600 shadow-sm transition hover:border-blue-300 hover:text-slate-900"
            >
              <span className="font-medium">示例：开发一个小工具</span>
              <span className="mt-0.5 block text-slate-400">
                帮我写一个小工具：读取 public 目录下的 CSV 并汇总成一份 Markdown 报告。
              </span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const created = await useStore.getState().createSession();
                if (created) {
                  await useStore.getState().sendMessage(
                    created.id,
                    '我这里有一份销售数据和一份会议记录，帮我整理成一份要点清晰的周报。',
                  );
                }
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-600 shadow-sm transition hover:border-blue-300 hover:text-slate-900"
            >
              <span className="font-medium">示例：整理工作材料</span>
              <span className="mt-0.5 block text-slate-400">
                我这里有一份销售数据和一份会议记录，帮我整理成一份要点清晰的周报。
              </span>
            </button>
          </div>
        </EmptyState>
      </div>
    );
  }

  const connection = sessionState?.connection ?? 'closed';
  const loading = sessionState?.loading;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 标题栏 */}
      <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium text-slate-800" title={session?.title}>
            {session?.title || '未命名会话'}
          </h2>
        </div>
        {connection === 'reconnecting' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-600">
            <WifiOff size={11} /> 重连中
          </span>
        )}
        <StatusBadge status={session?.status ?? 'idle'} />
      </header>

      {/* 消息流 */}
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto px-4 py-4">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
              <Loader2 size={14} className="animate-spin" /> 加载对话…
            </div>
          )}

          {!loading && items.length === 0 && (
            <EmptyState
              title="这个会话还没有内容"
              description="在下方输入框描述你的需求，助手会在会话工作目录里执行任务。"
              icon={Sparkles}
            />
          )}

          <div className="mx-auto max-w-3xl space-y-4">
            {items.map((item) => {
              if (item.kind === 'user') {
                return (
                  <div key={item.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-slate-900 px-3.5 py-2 text-sm leading-relaxed text-white">
                      <div className="whitespace-pre-wrap break-words">{item.message.content}</div>
                      {item.message.attachments?.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1 border-t border-white/15 pt-1.5">
                          {item.message.attachments.map((file) => (
                            <button
                              key={file.path}
                              type="button"
                              onClick={() => openPreview(activeSessionId, file.path)}
                              className="rounded bg-white/15 px-1.5 py-0.5 text-[11px] hover:bg-white/25"
                            >
                              📎 {file.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              }

              if (item.kind === 'system') {
                return (
                  <div key={item.id} className="flex justify-center">
                    <div className="rounded-full bg-slate-100 px-3 py-1 text-[11px] text-slate-500">
                      {item.message.content}
                    </div>
                  </div>
                );
              }

              if (item.kind === 'assistant') {
                return (
                  <div key={item.id} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                    <Markdown>{item.message.content}</Markdown>
                  </div>
                );
              }

              return (
                <div key={item.id} className="rounded-xl border border-slate-200 bg-white/60 px-3.5 py-3">
                  <RunBlock
                    run={item.run}
                    events={events}
                    onOpenFile={(path) => openPreview(activeSessionId, path)}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {!atBottom && (
          <button
            type="button"
            onClick={() => {
              const node = scrollRef.current;
              if (node) node.scrollTop = node.scrollHeight;
              setAtBottom(true);
            }}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 shadow-md hover:bg-slate-50"
          >
            <span className="inline-flex items-center gap-1">
              <ArrowDown size={12} /> 回到最新
            </span>
          </button>
        )}
      </div>

      <Composer sessionId={activeSessionId} sessionStatus={session?.status} />
    </div>
  );
}
