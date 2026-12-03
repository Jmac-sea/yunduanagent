/**
 * 归一化事件契约（前端与后端共享）
 *
 * CLI 的原始事件结构随版本可能变化，这里收敛成稳定的 UI 事件。
 * 前端只依赖此处定义的类型，不感知 CLI 细节。
 *
 * @typedef {'queued'|'running'|'completed'|'failed'|'cancelled'|'timeout'|'interrupted'} RunStatus
 *
 * @typedef {Object} NormalizedEvent
 * @property {number} [seq]        事件序号，由 storage 层写入
 * @property {string} [runId]
 * @property {number} [ts]         毫秒时间戳
 * @property {string} type
 */

/** 事件类型常量 */
export const EVENT = {
  RUN_STATUS: 'run_status',
  THINKING: 'thinking',
  TEXT: 'text',
  TOOL_USE: 'tool_use',
  TOOL_RESULT: 'tool_result',
  FILE_CHANGE: 'file_change',
  RESULT: 'result',
  ERROR: 'error',
};

/** run 状态常量 */
export const RUN_STATUS = {
  QUEUED: 'queued',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  TIMEOUT: 'timeout',
  INTERRUPTED: 'interrupted',
};

/** 终态集合：进入后不可再变 */
export const TERMINAL_STATUSES = new Set([
  RUN_STATUS.COMPLETED,
  RUN_STATUS.FAILED,
  RUN_STATUS.CANCELLED,
  RUN_STATUS.TIMEOUT,
  RUN_STATUS.INTERRUPTED,
]);

/**
 * 工具调用摘要，用于工具卡片标题
 * @param {string} name 工具名
 * @param {unknown} input 工具入参
 * @returns {string}
 */
export function summarizeTool(name, input) {
  const args = input && typeof input === 'object' ? input : {};
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return String(args.command || '').split('\n')[0].slice(0, 120);
    case 'Write':
    case 'Edit':
    case 'Read':
    case 'NotebookEdit':
      return String(args.file_path || args.path || '');
    case 'Glob':
    case 'Grep':
      return String(args.pattern || '');
    case 'WebFetch':
      return String(args.url || '');
    case 'WebSearch':
      return String(args.query || '');
    default:
      return name;
  }
}

/** 会改动文件的工具 */
export const FILE_MUTATING_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit']);

/** 事件内容截断上限（字节） */
export const MAX_EVENT_CONTENT = 50 * 1024;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

/**
 * 按 UTF-8 字节数截断文本，避免单条事件把库撑大。
 * 不会切断多字节字符（回退到最近的字符边界）。
 *
 * @param {unknown} input
 * @param {number} [maxBytes]
 * @returns {{ text: string, truncated: boolean }}
 */
export function truncateUtf8(input, maxBytes = MAX_EVENT_CONTENT) {
  const text = typeof input === 'string' ? input : String(input ?? '');
  const bytes = utf8Encoder.encode(text);
  if (bytes.length <= maxBytes) return { text, truncated: false };

  let end = maxBytes;
  // 0b10xxxxxx 是多字节字符的后续字节，回退到字符边界
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;

  return { text: utf8Decoder.decode(bytes.subarray(0, end)), truncated: true };
}

/** 是否为 run 终态 */
export function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(status);
}
