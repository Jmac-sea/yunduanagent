/**
 * SSE 事件流路由
 *
 * 关键点（对应 agents/04-api.md §2 与 06-errors.md #3）：
 * 1. 先补发 seq > after 的历史事件，再转入实时
 * 2. 补发与订阅之间不能丢事件 —— 二者在同一同步段内完成
 * 3. 心跳 15s，防止中间代理掐断空闲连接
 * 4. 连接断开只移除订阅者，**不影响正在执行的 run**
 */
import { getSession, listEventsAfter } from '../sessions.js';
import { subscribe } from '../bus.js';
import { fail } from './_helpers.js';
import { serializeEvent } from './sessions.js';

const HEARTBEAT_MS = 15_000;

/**
 * @param {import('fastify').FastifyInstance} app
 */
export default async function eventRoutes(app) {
  app.get('/api/sessions/:id/events', (request, reply) => {
    const { id } = request.params;
    if (!getSession(id)) throw fail.notFound('会话不存在');

    // 重连时浏览器会带 Last-Event-ID，也允许用 ?after= 显式指定
    const headerLast = request.headers['last-event-id'];
    const queryAfter = request.query?.after;
    const after = Number.parseInt(headerLast ?? queryAfter ?? '0', 10);
    const from = Number.isFinite(after) && after > 0 ? after : 0;

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // 关掉 Nginx 一类反向代理的缓冲，否则事件会被攒着一起发
      'x-accel-buffering': 'no',
    });

    const send = (event) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`id: ${event.seq}\nevent: message\ndata: ${JSON.stringify(event)}\n\n`);
    };

    // 补发历史 + 订阅，放在同一个同步段里：
    // 中间没有 await，所以不会有事件在这两步之间插入而丢失。
    const backlog = listEventsAfter(id, from);
    for (const row of backlog) {
      send({ ...serializeEvent(row), _replay: true });
    }
    const unsubscribe = subscribe(id, {
      send: (event) => send({ ...serializeEvent(event), seq: event.seq }),
    });

    // 心跳
    const heartbeat = setInterval(() => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(': ping\n\n');
    }, HEARTBEAT_MS);

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };

    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
    reply.raw.on('error', cleanup);

    // 交给 Fastify 之外自行管理响应生命周期
    return reply;
  });
}

export { HEARTBEAT_MS };
