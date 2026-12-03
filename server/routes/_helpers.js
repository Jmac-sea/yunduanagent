/**
 * HTTP 层错误与通用工具
 *
 * 与 M2 的 server/errors.js 分工：
 * - errors.js 负责「从 CLI 输出/SDK 错误里分类出语义」（M2）
 * - 本文件负责「把语义变成 HTTP 响应」（M3）
 *
 * 对外错误格式统一为：{ error: { code, message } }（见 agents/04-api.md）
 */
import { redact } from '../config.js';

/** 业务错误，带 HTTP 状态码与稳定错误码 */
export class AppError extends Error {
  /**
   * @param {string} code  稳定错误码，前端可据此分支
   * @param {string} message 人类可读说明
   * @param {number} status HTTP 状态码
   * @param {Record<string, unknown>} [extra] 附加字段（如 stderrTail）
   */
  constructor(code, message, status = 400, extra = undefined) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

/** 常用错误的快捷构造 */
export const fail = {
  badRequest: (message = '请求参数不合法') => new AppError('BAD_REQUEST', message, 400),
  notFound: (message = '资源不存在') => new AppError('NOT_FOUND', message, 404),
  runActive: (message = '上一个任务还在执行') => new AppError('RUN_ACTIVE', message, 409),
  noActiveRun: (message = '当前没有正在执行的任务') => new AppError('NO_ACTIVE_RUN', message, 409),
  noCredentials: (message = '模型凭据未配置') => new AppError('NO_CREDENTIALS', message, 503),
  pathForbidden: (message = '非法路径') => new AppError('PATH_FORBIDDEN', message, 400),
  fileTooLarge: (message = '文件过大') => new AppError('FILE_TOO_LARGE', message, 413),
  unsupportedType: (message = '不支持预览该类型') => new AppError('UNSUPPORTED_TYPE', message, 415),
  internal: (message = '服务内部错误') => new AppError('INTERNAL', message, 500),
};

/**
 * Fastify 统一错误处理器。
 * 未预期错误一律 500，并且详情要脱敏后再返回。
 */
export function errorHandler(error, request, reply) {
  if (error instanceof AppError) {
    const payload = { error: { code: error.code, message: error.message, ...(error.extra || {}) } };
    reply.code(error.status).send(payload);
    return;
  }

  // Fastify 自带的校验/解析错误
  const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
  const code =
    status === 404
      ? 'NOT_FOUND'
      : status === 413
        ? 'FILE_TOO_LARGE'
        : status === 415
          ? 'UNSUPPORTED_TYPE'
          : status < 500
            ? 'BAD_REQUEST'
            : 'INTERNAL';

  if (status >= 500) {
    request.log?.error({ err: error }, 'unhandled error');
  }

  reply.code(status).send({
    error: {
      code,
      message: redact(error.message || '服务内部错误'),
    },
  });
}

/**
 * 简易 zod 校验包装：校验失败抛 AppError。
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} value
 * @returns {T}
 */
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path?.join('.') || '(root)';
    throw fail.badRequest(`${where}: ${first?.message || '校验失败'}`);
  }
  return result.data;
}
