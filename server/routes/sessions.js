/**
 * 会话与消息路由
 *
 * 依赖 M2 提供的 runner 接口。为了让 M3 能在 M2 完成前独立测试，
 * 这里通过一个可注入的 runner 引用解耦：
 *   - 生产：server/index.js 初始化时注入真实 runner
 *   - 测试：注入 fake runner，不 spawn 任何进程
 *
 * runner 契约（M2 实现）：
 *   runner.enqueue(sessionId, runId)     入队执行
 *   runner.cancel(sessionId)             取消当前 run，返回 boolean
 *   runner.isRunning(sessionId)          是否在执行
 */
import { z } from 'zod';
import { config, credentialsConfigured } from '../config.js';
import {
  createSession,
  getSession,
  listSessions,
  updateSession,
  deleteSession,
  addMessage,
  listMessages,
  listRuns,
  createRun,
  getActiveRun,
  lastSeq,
  listEventsAfter,
} from '../sessions.js';
import { fail, parse } from './_helpers.js';

/** 会话标题上限，避免超长标题撑破侧栏 */
const MAX_TITLE = 120;
/** 单条消息上限，防止误粘贴超大内容 */
const MAX_CONTENT = 100_000;

const createSessionBody = z.object({
  title: z.string().trim().max(MAX_TITLE).optional(),
});

const patchSessionBody = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE).optional(),
  archived: z.boolean().optional(),
});

const sendMessageBody = z.object({
  content: z.string().min(1).max(MAX_CONTENT),
  attachments: z.array(z.string()).max(50).optional(),
});

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {{ runner: any }} deps
 */
export default async function sessionRoutes(app, { runner }) {
  /** 列表 */
  app.get('/api/sessions', async (request) => {
    const archived = request.query?.archived === '1' || request.query?.archived === 'true';
    return listSessions({ archived });
  });

  /** 新建 */
  app.post('/api/sessions', async (request, reply) => {
    const body = parse(createSessionBody, request.body ?? {});
    const session = createSession({ title: body.title, provider: config.agentProvider });
    reply.code(201);
    return session;
  });

  /** 详情：可选带事件（历史回放） */
  app.get('/api/sessions/:id', async (request) => {
    const { id } = request.params;
    const session = getSession(id);
    if (!session) throw fail.notFound('会话不存在');

    const withEvents = request.query?.withEvents === '1' || request.query?.withEvents === 'true';
    const result = {
      session,
      messages: listMessages(id),
      runs: listRuns(id),
      lastSeq: lastSeq(id),
    };

    if (withEvents) {
      const rows = listEventsAfter(id, 0);
      result.events = rows.map(serializeEvent);
    }

    return result;
  });

  /** 改名 / 归档 */
  app.patch('/api/sessions/:id', async (request) => {
    const { id } = request.params;
    if (!getSession(id)) throw fail.notFound('会话不存在');

    const body = parse(patchSessionBody, request.body ?? {});
    if (Object.keys(body).length === 0) throw fail.badRequest('没有需要更新的字段');

    return updateSession(id, body);
  });

  /** 删除：先终止运行中的任务，再清理数据（目录清理由 files 模块负责） */
  app.delete('/api/sessions/:id', async (request, reply) => {
    const { id } = request.params;
    const session = getSession(id);
    if (!session) throw fail.notFound('会话不存在');

    // 运行中的会话必须先停下，否则子进程会继续写已删除的目录
    if (runner?.cancel) {
      const cancelled = runner.cancel(id);
      if (cancelled) {
        // 给进程一点退出时间，避免删除时文件句柄仍被占用
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }

    if (app.cleanupSessionFiles) {
      await app.cleanupSessionFiles(id);
    }

    deleteSession(id);
    reply.code(200);
    return { ok: true };
  });

  /** 发消息：创建 run 并入队 */
  app.post('/api/sessions/:id/messages', async (request, reply) => {
    const { id } = request.params;
    const session = getSession(id);
    if (!session) throw fail.notFound('会话不存在');

    if (!credentialsConfigured()) {
      throw fail.noCredentials('模型凭据未配置，请检查 .env 中的 MODEL_API_KEY');
    }

    const body = parse(sendMessageBody, request.body ?? {});

    // 会话级互斥：数据库唯一索引是最后防线，这里先给可读的错误
    const active = getActiveRun(id);
    if (active) {
      throw fail.runActive('上一个任务还在执行，请等待完成或先停止');
    }

    const message = addMessage({
      sessionId: id,
      role: 'user',
      content: body.content,
      attachments: body.attachments?.map((name) => ({
        name,
        path: `${config.uploadsDirName}/${name}`,
      })),
    });

    const run = createRun({ sessionId: id });

    // 首条消息用内容做标题，便于侧栏识别
    if (session.title === '新会话') {
      const title = body.content.replace(/\s+/g, ' ').trim().slice(0, 40);
      if (title) updateSession(id, { title });
    }

    updateSession(id, { status: 'queued' });

    reply.code(202);

    // 入队放在响应之后，避免执行过快导致前端拿不到 runId
    setImmediate(() => {
      try {
        runner?.enqueue?.(id, run.id);
      } catch (error) {
        request.log.error({ err: error, sessionId: id }, 'enqueue failed');
      }
    });

    return { runId: run.id, message };
  });

  /** 取消当前 run */
  app.post('/api/sessions/:id/cancel', async (request) => {
    const { id } = request.params;
    if (!getSession(id)) throw fail.notFound('会话不存在');

    const active = getActiveRun(id);
    if (!active) throw fail.noActiveRun('当前没有正在执行的任务');

    const cancelled = runner?.cancel?.(id);
    if (!cancelled) throw fail.noActiveRun('任务已结束');

    return { ok: true, runId: active.id };
  });
}

/** 事件行 → 对外 DTO（payload 展开，seq 与 type 提到顶层） */
export function serializeEvent(row) {
  let payload = {};
  try {
    payload = JSON.parse(row.payload);
  } catch {
    payload = { raw: row.payload };
  }
  return {
    seq: row.seq,
    runId: row.run_id,
    type: row.type,
    ...payload,
  };
}
