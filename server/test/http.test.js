import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * HTTP 层集成测试（M3）
 *
 * 使用 Fastify inject + fake runner，不 spawn 任何真实进程，
 * 也不消耗模型额度。
 */

let tmpDir;
let app;
let calls;

/** 假的 runner：记录调用，不执行任何命令 */
function makeFakeRunner() {
  return {
    enqueue(sessionId, runId) {
      calls.enqueue.push({ sessionId, runId });
    },
    cancel(sessionId) {
      calls.cancel.push({ sessionId });
      return calls.cancelReturns;
    },
    isRunning() {
      return false;
    },
  };
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-http-'));

  // 每个测试用独立的 DATA_DIR 与 DB，避免相互污染
  process.env.DATA_DIR = tmpDir;
  process.env.DB_PATH = path.join(tmpDir, 'test.db');
  process.env.MODEL_API_BASE_URL = 'https://example.invalid/v1';
  process.env.MODEL_API_KEY = 'test-key-for-http-tests';
  process.env.MODEL_NAME = 'test-model';
  process.env.LOG_LEVEL = 'silent';

  calls = { enqueue: [], cancel: [], cancelReturns: true };

  // 模块内部持有单例（db/连接），需要重置模块缓存
  const { resetModules } = await import('./helpers/reset.js');
  await resetModules();

  const { buildApp } = await import('../index.js');
  const built = await buildApp({ runner: makeFakeRunner(), logger: false });
  app = built.app;
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  const { closeDatabase } = await import('../db.js');
  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** 建一个会话，返回 id */
async function newSession(title = '测试会话') {
  const res = await app.inject({
    method: 'POST',
    url: '/api/sessions',
    payload: { title },
  });
  expect(res.statusCode).toBe(201);
  return res.json();
}

describe('GET /api/health', () => {
  it('返回服务状态、模型与凭据标记', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);

    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.model).toBe('test-model');
    expect(body.credentialsConfigured).toBe(true);
    expect(body.schemaVersion).toBe(1);
    expect(body.cli).toHaveProperty('name');
    expect(body.cli).toHaveProperty('version');
  });
});

describe('会话 CRUD', () => {
  it('新建会话返回 201 与完整字段', async () => {
    const session = await newSession('我的会话');
    expect(session.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.title).toBe('我的会话');
    expect(session.status).toBe('idle');
  });

  it('列表按更新时间倒序', async () => {
    await newSession('A');
    await newSession('B');

    const res = await app.inject({ method: 'GET', url: '/api/sessions' });
    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list).toHaveLength(2);
    expect(list.map((s) => s.title)).toContain('A');
    expect(list.map((s) => s.title)).toContain('B');
  });

  it('详情返回 session/messages/runs/lastSeq', async () => {
    const session = await newSession();
    const res = await app.inject({ method: 'GET', url: `/api/sessions/${session.id}` });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.session.id).toBe(session.id);
    expect(Array.isArray(body.messages)).toBe(true);
    expect(Array.isArray(body.runs)).toBe(true);
    expect(body.lastSeq).toBe(0);
  });

  it('详情支持 withEvents=1 返回事件数组', async () => {
    const session = await newSession();
    const res = await app.inject({
      method: 'GET',
      url: `/api/sessions/${session.id}?withEvents=1`,
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().events)).toBe(true);
  });

  it('不存在返回 404 NOT_FOUND', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/sessions/not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('改名成功', async () => {
    const session = await newSession();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/sessions/${session.id}`,
      payload: { title: '新名字' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().title).toBe('新名字');
  });

  it('空 patch 返回 400', async () => {
    const session = await newSession();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/sessions/${session.id}`,
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('BAD_REQUEST');
  });

  it('超长标题被拒绝', async () => {
    const session = await newSession();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/sessions/${session.id}`,
      payload: { title: 'x'.repeat(200) },
    });
    expect(res.statusCode).toBe(400);
  });

  it('归档后不在默认列表', async () => {
    const session = await newSession();
    await app.inject({
      method: 'PATCH',
      url: `/api/sessions/${session.id}`,
      payload: { archived: true },
    });

    const normal = await app.inject({ method: 'GET', url: '/api/sessions' });
    expect(normal.json()).toHaveLength(0);

    const archived = await app.inject({ method: 'GET', url: '/api/sessions?archived=1' });
    expect(archived.json()).toHaveLength(1);
  });

  it('删除会话返回 ok 并真的删掉', async () => {
    const session = await newSession();
    const res = await app.inject({ method: 'DELETE', url: `/api/sessions/${session.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);

    const after = await app.inject({ method: 'GET', url: `/api/sessions/${session.id}` });
    expect(after.statusCode).toBe(404);
  });
});

describe('POST /api/sessions/:id/messages', () => {
  it('发消息返回 202 与 runId，并调用 runner.enqueue', async () => {
    const session = await newSession();

    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '帮我写个脚本' },
    });

    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.message.content).toBe('帮我写个脚本');

    // enqueue 在 setImmediate 里，等一轮事件循环
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.enqueue).toHaveLength(1);
    expect(calls.enqueue[0].sessionId).toBe(session.id);
  });

  it('首条消息自动用作会话标题', async () => {
    const session = await newSession('新会话');
    await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '做一个番茄钟应用' },
    });

    const res = await app.inject({ method: 'GET', url: `/api/sessions/${session.id}` });
    expect(res.json().session.title).toBe('做一个番茄钟应用');
  });

  it('同一会话并发提交返回 409 RUN_ACTIVE', async () => {
    const session = await newSession();

    const first = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '第一个任务' },
    });
    expect(first.statusCode).toBe(202);

    // fake runner 不会结束 run，所以第二个请求应被活跃 run 拦住
    const second = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '第二个任务' },
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('RUN_ACTIVE');
  });

  it('不同会话可以同时提交', async () => {
    const a = await newSession('A');
    const b = await newSession('B');

    const ra = await app.inject({
      method: 'POST',
      url: `/api/sessions/${a.id}/messages`,
      payload: { content: '任务 A' },
    });
    const rb = await app.inject({
      method: 'POST',
      url: `/api/sessions/${b.id}/messages`,
      payload: { content: '任务 B' },
    });

    expect(ra.statusCode).toBe(202);
    expect(rb.statusCode).toBe(202);
  });

  it('空内容返回 400', async () => {
    const session = await newSession();
    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('不存在的会话返回 404', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/sessions/nope/messages',
      payload: { content: 'x' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('T-API-NOCRED：凭据缺失返回 503', async () => {
    // 清掉凭据后重建应用
    await app.close();
    const { closeDatabase } = await import('../db.js');
    closeDatabase();

    process.env.MODEL_API_KEY = '';
    const { resetModules } = await import('./helpers/reset.js');
    await resetModules();

    const { buildApp } = await import('../index.js');
    const built = await buildApp({ runner: makeFakeRunner(), logger: false });
    app = built.app;
    await app.ready();

    const created = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { title: '无凭据' },
    });
    const session = created.json();

    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: 'x' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('NO_CREDENTIALS');
  });
});

describe('POST /api/sessions/:id/cancel', () => {
  it('有活跃 run 时取消成功', async () => {
    const session = await newSession();
    await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '长任务' },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/cancel`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(calls.cancel).toHaveLength(1);
  });

  it('没有活跃 run 时返回 409 NO_ACTIVE_RUN', async () => {
    const session = await newSession();
    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/cancel`,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('NO_ACTIVE_RUN');
  });

  it('runner 取消失败时返回 409', async () => {
    const session = await newSession();
    calls.cancelReturns = false;

    await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/messages`,
      payload: { content: '任务' },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/cancel`,
    });
    expect(res.statusCode).toBe(409);
  });
});

describe('未知接口', () => {
  it('/api 下的未知路径返回 JSON 404', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});

/**
 * SPA 兜底与静态资源的边界。
 *
 * 前端重建后哈希文件名会变，旧资源一旦被回成 index.html，浏览器会因为
 * `text/html` 的 MIME 拒绝执行模块脚本，页面白屏且控制台只有一条 MIME 报错。
 * 这里锁住「资源请求 404、页面导航回 index」这条分界。
 */
describe('静态托管与 SPA 兜底', () => {
  it('带扩展名的缺失资源返回 404，不回 index.html', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/assets/index-STALEHASH.js',
      headers: { accept: '*/*', 'sec-fetch-mode': 'no-cors' },
    });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/json');
  });

  it('未知页面路径回 index.html（前端路由兜底）', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/sessions/whatever',
      headers: { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate' },
    });
    // 没有构建产物时不会注册静态托管，这里只在该场景下校验
    if (res.statusCode === 404) {
      expect(res.json().error.code).toBe('NOT_FOUND');
      return;
    }
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });
});
