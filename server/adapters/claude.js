/**
 * Claude Code 适配器
 *
 * 输入：`claude -p ... --output-format stream-json --verbose` 的逐行 JSONL
 * 输出：shared/events.js 定义的归一化事件
 *
 * 这里只做「翻译」。哪些事件落库、什么时候改 run 状态，由 runner 决定。
 */
import { EVENT, FILE_MUTATING_TOOLS, summarizeTool, truncateUtf8 } from '../../shared/events.js';
import { INTERNAL_EVENT } from './types.js';

export const name = 'claude-code';

/** 工具结果里常见的结构性字段，用于从 content 数组拼出可读文本 */
function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : String(content);

  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text') parts.push(block.text || '');
    else if (block.type === 'image') parts.push('[image]');
    else parts.push(JSON.stringify(block));
  }
  return parts.join('\n');
}

/** 把 assistant/user 消息里的 content 数组拆成归一化事件 */
function mapContentBlocks(content) {
  const events = [];
  if (!Array.isArray(content)) return events;

  for (const block of content) {
    if (!block || typeof block !== 'object') continue;

    switch (block.type) {
      case 'thinking': {
        const text = block.thinking || block.text || '';
        if (text) events.push({ type: EVENT.THINKING, text });
        break;
      }
      case 'text': {
        if (block.text) events.push({ type: EVENT.TEXT, text: block.text });
        break;
      }
      case 'tool_use': {
        const toolName = String(block.name || 'tool');
        events.push({
          type: EVENT.TOOL_USE,
          toolId: String(block.id || ''),
          name: toolName,
          input: block.input ?? {},
          summary: summarizeTool(toolName, block.input),
        });
        // Write/Edit 执行前先预告文件变动，前端可即时刷新文件树；最终清单以快照 diff 为准
        if (FILE_MUTATING_TOOLS.has(toolName)) {
          const changed = block.input?.file_path || block.input?.path;
          if (changed) events.push({ type: EVENT.FILE_CHANGE, paths: [String(changed)], final: false });
        }
        break;
      }
      case 'tool_result': {
        const { text, truncated } = truncateUtf8(toolResultText(block.content));
        events.push({
          type: EVENT.TOOL_RESULT,
          toolId: String(block.tool_use_id || ''),
          isError: Boolean(block.is_error),
          content: text,
          truncated,
        });
        break;
      }
      default:
        break;
    }
  }

  return events;
}

/** 从 result 事件里提取耗时与用量 */
function mapResult(raw) {
  const usage = raw.usage || {};
  const events = [
    {
      type: EVENT.RESULT,
      durationMs: raw.duration_ms ?? raw.durationMs,
      inputTokens: usage.input_tokens ?? usage.inputTokens,
      outputTokens: usage.output_tokens ?? usage.outputTokens,
      costUsd: raw.total_cost_usd ?? raw.cost_usd ?? raw.costUsd,
    },
  ];

  if (raw.is_error) {
    const text = typeof raw.result === 'string' ? raw.result : '这一轮执行失败';
    events.push({
      type: EVENT.ERROR,
      code: 'CLI_RESULT_ERROR',
      message: truncateUtf8(text, 4000).text,
    });
  }

  return events;
}

/**
 * 解析一行 CLI 输出。
 * 任何无法识别的行都返回空数组（不抛错），由 runner 记 debug 日志。
 *
 * @param {string} line
 * @returns {Array<Record<string, unknown>>}
 */
export function parseLine(line) {
  const trimmed = (line || '').trim();
  if (!trimmed.startsWith('{')) return [];

  let raw;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!raw || typeof raw !== 'object') return [];

  switch (raw.type) {
    case 'system':
      // init 携带 CLI 会话 id，代表 --resume 从这一轮起可用
      if (raw.subtype === 'init' && raw.session_id) {
        return [{ type: INTERNAL_EVENT.SESSION_INIT, sessionId: String(raw.session_id) }];
      }
      return [];

    case 'assistant':
      return mapContentBlocks(raw.message?.content);

    case 'user':
      return mapContentBlocks(raw.message?.content);

    case 'result':
      return mapResult(raw);

    default:
      return [];
  }
}

/**
 * 拼命令。首轮用 --session-id 建立会话，之后就绪后只传 --resume。
 *
 * @param {import('./types.js').RunContext} ctx
 * @returns {import('./types.js').CommandSpec}
 */
export function buildCommand(ctx) {
  const args = [
    '-p',
    ctx.prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--dangerously-skip-permissions',
  ];

  if (ctx.model) args.push('--model', ctx.model);
  if (ctx.resume) args.push('--resume', ctx.sessionId);
  else args.push('--session-id', ctx.sessionId);

  const env = {};

  if (ctx.protocol === 'openai') {
    // 上游只有 OpenAI 协议：CLI 指向容器内的转换代理
    env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${ctx.proxyPort}`;
    env.ANTHROPIC_AUTH_TOKEN = ctx.apiKey || '';
  } else if (ctx.baseUrl) {
    env.ANTHROPIC_BASE_URL = ctx.baseUrl;
    env.ANTHROPIC_AUTH_TOKEN = ctx.apiKey || '';
  }
  if (ctx.model) env.ANTHROPIC_MODEL = ctx.model;
  // 残留的代理配置会让 CLI 绕过上面设的地址
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';

  return { cmd: ctx.bin, args, env };
}

/** Claude Code 找不到会话时的典型报错 */
const RESUME_ERROR_PATTERNS = [
  /No conversation found/i,
  /no conversation found with session id/i,
  /Session.*not found/i,
  /--resume.*(not found|invalid)/i,
];

/**
 * 判断 stderr 是否是「--resume 的会话不存在」。
 * 只有这类错误才允许重建会话；鉴权/限流类错误一律不重试。
 *
 * @param {string} stderr
 * @returns {boolean}
 */
export function isResumeError(stderr) {
  if (!stderr) return false;
  return RESUME_ERROR_PATTERNS.some((re) => re.test(stderr));
}
