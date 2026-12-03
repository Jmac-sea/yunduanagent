/**
 * 错误类型与分类
 *
 * 原则（agents/06-errors.md）：
 * - 失败必须可见
 * - 不自动重试付费请求
 * - 错误文本落库前脱敏
 */
import { redact } from './config.js';

/** 统一错误码（与 agents/04-api.md §5 对齐） */
export const ERROR_CODE = {
  BAD_REQUEST: 'BAD_REQUEST',
  NOT_FOUND: 'NOT_FOUND',
  RUN_ACTIVE: 'RUN_ACTIVE',
  NO_ACTIVE_RUN: 'NO_ACTIVE_RUN',
  NO_CREDENTIALS: 'NO_CREDENTIALS',
  PATH_FORBIDDEN: 'PATH_FORBIDDEN',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  UNSUPPORTED_TYPE: 'UNSUPPORTED_TYPE',
  AUTH_FAILED: 'AUTH_FAILED',
  RATE_LIMITED: 'RATE_LIMITED',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  TIMEOUT: 'TIMEOUT',
  CLI_EXIT: 'CLI_EXIT',
  INTERNAL: 'INTERNAL',
};

/** 默认 HTTP 状态码 */
const DEFAULT_STATUS = {
  [ERROR_CODE.BAD_REQUEST]: 400,
  [ERROR_CODE.NOT_FOUND]: 404,
  [ERROR_CODE.RUN_ACTIVE]: 409,
  [ERROR_CODE.NO_ACTIVE_RUN]: 409,
  [ERROR_CODE.NO_CREDENTIALS]: 503,
  [ERROR_CODE.PATH_FORBIDDEN]: 400,
  [ERROR_CODE.FILE_TOO_LARGE]: 413,
  [ERROR_CODE.UNSUPPORTED_TYPE]: 415,
  [ERROR_CODE.AUTH_FAILED]: 502,
  [ERROR_CODE.RATE_LIMITED]: 502,
  [ERROR_CODE.UPSTREAM_ERROR]: 502,
  [ERROR_CODE.TIMEOUT]: 504,
  [ERROR_CODE.CLI_EXIT]: 502,
  [ERROR_CODE.INTERNAL]: 500,
};

export class AppError extends Error {
  /**
   * @param {string} code
   * @param {string} message 面向用户的中文说明（已脱敏）
   * @param {number} [status]
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, status, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status ?? DEFAULT_STATUS[code] ?? 500;
    this.details = details;
  }

  /** 统一错误响应体 */
  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

/** 文本分类规则，顺序敏感：先鉴权，再限流，最后上游 */
const RULES = [
  {
    code: ERROR_CODE.AUTH_FAILED,
    test: /(401|unauthori[sz]ed|invalid api key|authentication_error|invalid x-api-key|api key.*invalid)/i,
    message: '模型凭据无效，请检查 .env 中的 MODEL_API_KEY',
    suggestion: '确认凭据未过期，并重启服务使其生效',
  },
  {
    code: ERROR_CODE.RATE_LIMITED,
    test: /(429|rate limit|rate_limit|quota|too many requests)/i,
    message: '模型服务繁忙或额度受限，请稍后重试',
    suggestion: '本轮不自动重试，以免产生额外费用',
  },
  {
    code: ERROR_CODE.UPSTREAM_ERROR,
    test: /(\b5\d\d\b|overloaded|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|socket hang up|fetch failed|upstream)/i,
    message: '模型服务暂时不可用，请稍后重试',
    suggestion: '检查网络与上游服务状态',
  },
];

/**
 * 从 stderr / result 文本里判断失败原因。
 * 无法归类时给 `CLI_EXIT`（进程异常退出）。
 *
 * @param {string} stderr
 * @param {string} [resultText]
 * @returns {{ code: string, message: string, suggestion?: string, stderrTail?: string }}
 */
export function classifyError(stderr, resultText = '') {
  const haystack = `${stderr || ''}\n${resultText || ''}`;
  const clean = redact(haystack);

  for (const rule of RULES) {
    if (rule.test.test(haystack)) {
      return {
        code: rule.code,
        message: rule.message,
        suggestion: rule.suggestion,
        stderrTail: tailLines(clean, 50),
      };
    }
  }

  return {
    code: ERROR_CODE.CLI_EXIT,
    message: '助手执行失败（进程异常退出）',
    stderrTail: tailLines(clean, 50),
  };
}

/**
 * 取末尾若干行，供诊断展示。超长时保留尾部（最接近报错的信息）。
 *
 * @param {string} text
 * @param {number} [lines]
 * @returns {string}
 */
export function tailLines(text, lines = 50) {
  const value = redact(text || '').trimEnd();
  if (!value) return '';
  const parts = value.split('\n');
  return parts.slice(-lines).join('\n').slice(-8000);
}

/** SSE / 路由层共用的错误包装 */
export function toAppError(err) {
  if (err instanceof AppError) return err;
  const message = redact(err?.message || '服务内部错误');
  return new AppError(ERROR_CODE.INTERNAL, message, 500);
}
