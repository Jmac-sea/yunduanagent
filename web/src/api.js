/**
 * 前端 API 封装
 *
 * 只做三件事：
 *   1. 统一拼 URL、带 JSON 头
 *   2. 把后端的 { error: { code, message } } 转成 ApiError
 *   3. 提供 EventSource / 下载等不能走 fetch JSON 的地址
 *
 * 规范见 agents/04-api.md。
 */

/** 后端业务错误：前端按 code 分支处理（如 RUN_ACTIVE 不清空输入） */
export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, status?: number, details?: unknown }} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = info.code || 'INTERNAL';
    this.status = info.status ?? 0;
    this.details = info.details;
  }
}

/**
 * 基础请求。
 * @param {string} path
 * @param {{ method?: string, body?: unknown, signal?: AbortSignal }} [options]
 */
async function request(path, options = {}) {
  const { method = 'GET', body, signal } = options;

  /** @type {RequestInit} */
  const init = { method, signal, headers: {} };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError('无法连接服务，请确认后端已启动', { code: 'NETWORK_ERROR' });
  }

  // 204 / 空响应
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    const error = data?.error ?? {};
    throw new ApiError(error.message || `请求失败（HTTP ${response.status}）`, {
      code: error.code || 'INTERNAL',
      status: response.status,
      details: error.details,
    });
  }

  return data;
}

/** 上传：multipart，不设 content-type 让浏览器自己带 boundary */
async function upload(sessionId, files) {
  const form = new FormData();
  for (const file of files) form.append('files', file, file.name);

  let response;
  try {
    response = await fetch(`/api/sessions/${sessionId}/upload`, {
      method: 'POST',
      body: form,
    });
  } catch {
    throw new ApiError('上传失败：无法连接服务', { code: 'NETWORK_ERROR' });
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new ApiError(data?.error?.message || `上传失败（HTTP ${response.status}）`, {
      code: data?.error?.code || 'INTERNAL',
      status: response.status,
    });
  }
  return data;
}

const base = (sessionId) => `/api/sessions/${encodeURIComponent(sessionId)}`;
const q = (value) => `?path=${encodeURIComponent(value ?? '')}`;

export const api = {
  /** 健康状态 */
  health: () => request('/api/health'),

  /** 会话 */
  listSessions: () => request('/api/sessions'),
  createSession: (title) => request('/api/sessions', { method: 'POST', body: { title } }),
  getSession: (id) => request(`${base(id)}?withEvents=1`),
  renameSession: (id, title) =>
    request(base(id), { method: 'PATCH', body: { title } }),
  deleteSession: (id) => request(base(id), { method: 'DELETE' }),

  /** 消息与运行 */
  sendMessage: (id, content, attachments) =>
    request(`${base(id)}/messages`, { method: 'POST', body: { content, attachments } }),
  cancelRun: (id) => request(`${base(id)}/cancel`, { method: 'POST', body: {} }),

  /** 文件 */
  listFiles: (id, path = '') => request(`${base(id)}/files${q(path)}`),
  fileContent: (id, path) => request(`${base(id)}/files/content${q(path)}`),
  upload,

  /** 不能走 fetch 的直接地址 */
  rawUrl: (id, path) => `${base(id)}/files/raw${q(path)}`,
  downloadUrl: (id, path) => `${base(id)}/files/download${q(path)}`,
  archiveUrl: (id) => `${base(id)}/archive`,

  /** SSE 地址：用 ?after= 而不是 Last-Event-ID，浏览器才能控制起点 */
  eventsUrl: (id, after = 0) => `${base(id)}/events?after=${after}`,
};
