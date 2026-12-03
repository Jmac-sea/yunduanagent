/**
 * 输入区（Composer）
 *
 * - 多行输入：Enter 发送 / Shift+Enter 换行
 * - 拖拽或点击选择上传附件；上传成功后作为附件随消息发送
 * - 运行中按钮变「停止」
 * - 凭据缺失时禁用发送并说明原因
 */
import { useEffect, useRef, useState } from 'react';
import { Paperclip, SendHorizontal, Square, X, Loader2, AlertCircle } from 'lucide-react';
import { useStore } from '../store.js';
import { api } from '../api.js';
import { formatBytes } from './ui.jsx';

export default function Composer({ sessionId, sessionStatus }) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);

  const textareaRef = useRef(null);
  const fileRef = useRef(null);

  const sendMessage = useStore((s) => s.sendMessage);
  const cancelRun = useStore((s) => s.cancelRun);
  const health = useStore((s) => s.health);
  const draft = useStore((s) => s.draft);
  const setDraft = useStore((s) => s.setDraft);

  const busy = sessionStatus === 'running' || sessionStatus === 'queued';
  const credentialsConfigured = health?.credentialsConfigured !== false;
  const canSend = text.trim().length > 0 && !busy && !sending && credentialsConfigured;

  // 切换会话时清空草稿（草稿不跨会话共享，避免发错地方）
  useEffect(() => {
    setText('');
    setAttachments([]);
  }, [sessionId]);

  // 空状态示例点选：填入输入框等待用户确认，而不是直接发送
  useEffect(() => {
    if (!draft) return;
    setText(draft);
    setDraft('');
  }, [draft, setDraft]);

  /** 输入框自适应高度 */
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 180)}px`;
  }, [text]);

  const uploadFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0 || !sessionId) return;

    setUploading(true);
    try {
      const result = await api.upload(sessionId, files);
      const saved = result.files || [];
      setAttachments((prev) => {
        const names = new Set(prev.map((file) => file.name));
        return prev.concat(saved.filter((file) => !names.has(file.name)));
      });
      if (result.rejected?.length) {
        useStore.getState().setBanner({
          type: 'warn',
          text: `部分文件未上传：${result.rejected.map((item) => item.name).join('、')}`,
        });
      }
      if (saved.length > 0) {
        // 上传后文件树立即可见
        useStore.getState().refreshTreeNow(sessionId);
      }
    } catch (error) {
      useStore.getState().setBanner({ type: 'error', text: error.message });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const doSend = async () => {
    if (!canSend) return;
    const content = text.trim();
    const names = attachments.map((file) => file.name);

    setSending(true);
    const result = await sendMessage(sessionId, content, names);
    setSending(false);

    // 409 等失败：不清空输入
    if (result?.ok) {
      setText('');
      setAttachments([]);
    }
  };

  const doStop = async () => {
    setStopping(true);
    await cancelRun(sessionId);
    setStopping(false);
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void doSend();
    }
  };

  return (
    <div className="border-t border-slate-200 bg-white px-4 py-3">
      <div className="mx-auto max-w-3xl">
        {!credentialsConfigured && (
          <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-600">
            <AlertCircle size={12} />
            模型凭据未配置，暂时无法发送。请在 .env 中设置 MODEL_API_KEY 后重启服务。
          </div>
        )}

        {/* 附件标签 */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((file) => (
              <span
                key={file.path}
                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600"
              >
                <Paperclip size={10} />
                <span className="max-w-[220px] truncate" title={file.path}>
                  {file.name}
                </span>
                <span className="text-slate-400">{formatBytes(file.size)}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((item) => item.path !== file.path))}
                  className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
                  title="移除"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void uploadFiles(event.dataTransfer.files);
          }}
          className={`rounded-xl border bg-white transition ${
            dragging ? 'border-blue-400 bg-blue-50/40 ring-2 ring-blue-100' : 'border-slate-300'
          }`}
        >
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={
              busy ? '助手正在执行，可先输入下一轮内容…' : '描述你的需求，Enter 发送 / Shift+Enter 换行'
            }
            className="max-h-[180px] w-full resize-none rounded-t-xl bg-transparent px-3 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400"
          />

          <div className="flex items-center gap-1.5 px-2 pb-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading || !sessionId}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
              title="上传附件"
            >
              {uploading ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
              {uploading ? '上传中' : '附件'}
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => void uploadFiles(event.target.files)}
            />

            {/* 提示文字只占剩余空间，窄栏时自己截断，不会把按钮挤成竖排 */}
            <span className="min-w-0 flex-1 truncate text-[11px] text-slate-400">
              {text.length > 0 ? `${text.length} 字` : '支持拖拽文件到此处上传'}
            </span>

            {busy ? (
              <button
                type="button"
                onClick={() => void doStop()}
                disabled={stopping}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-500 disabled:opacity-60"
              >
                {stopping ? <Loader2 size={13} className="animate-spin" /> : <Square size={12} />}
                停止
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void doSend()}
                disabled={!canSend}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {sending ? <Loader2 size={13} className="animate-spin" /> : <SendHorizontal size={13} />}
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
