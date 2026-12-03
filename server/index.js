/**
 * 服务入口（M3）
 *
 * 启动顺序（agents/02-architecture.md §6）：
 *   配置校验 → 数据目录 → DB 迁移 → 启动回收 → CLI 自检 → 注册路由 → 监听
 *
 * 与 M2 的衔接：
 * - runner 通过动态 import 懒加载。M2 尚未合并时服务仍可启动，
 *   只是发消息会返回 503，便于 M3/M4 独立开发与测试。
 */
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, credentialsConfigured } from './config.js';
import { openDatabase, closeDatabase, schemaVersion } from './db.js';
import { recoverOnStartup } from './recovery.js';
import { errorHandler } from './routes/_helpers.js';
import healthRoutes, { detectCli } from './routes/health.js';
import sessionRoutes from './routes/sessions.js';
import eventRoutes from './routes/events.js';
import fileRoutes, { cleanupSessionFiles } from './routes/files.js';

const webDist = fileURLToPath(new URL('../web/dist', import.meta.url));

/**
 * 是否是「打开页面」的请求（而不是取 js/css/图片等静态资源）。
 *
 * 判断依据：
 * - 浏览器导航请求带 Sec-Fetch-Mode: navigate
 * - 兜底看 Accept 里是否要 html
 * - 带扩展名的路径一律当成资源，避免 /assets/old-hash.js 回成 index.html
 *
 * @param {import('fastify').FastifyRequest} request
 * @returns {boolean}
 */
function isPageNavigation(request) {
  const pathname = (request.url || '').split('?')[0];

  // 有扩展名的按静态资源处理（.js/.css/.png/.map/.ico ...）
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
  if (lastSegment.includes('.')) return false;

  const fetchMode = request.headers['sec-fetch-mode'];
  if (fetchMode) return fetchMode === 'navigate';

  return String(request.headers.accept || '').includes('text/html');
}

/**
 * 懒加载 runner。
 * M2 未就绪时返回一个「不可用」的实现，让服务照常启动、
 * health 可用、其它接口可测，只有发消息会被拒绝。
 */
async function loadRunner() {
  try {
    const mod = await import('./runner.js');
    if (typeof mod.enqueue !== 'function' && typeof mod.default?.enqueue !== 'function') {
      throw new Error('runner 模块未导出 enqueue');
    }
    const runner = typeof mod.enqueue === 'function' ? mod : mod.default;
    return { runner, available: true };
  } catch (error) {
    return {
      available: false,
      reason: error.message,
      runner: {
        enqueue() {
          const err = new Error('执行器尚未就绪');
          err.code = 'RUNNER_UNAVAILABLE';
          throw err;
        },
        cancel() {
          return false;
        },
        isRunning() {
          return false;
        },
      },
    };
  }
}

/**
 * 构建 Fastify 应用（不监听端口，便于测试 inject）。
 * @param {{ runner?: any, logger?: boolean }} [options]
 */
export async function buildApp(options = {}) {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: config.logLevel,
            // 双保险：日志里不出现凭据
            redact: ['req.headers.authorization', 'req.headers["x-api-key"]'],
          },
    bodyLimit: 2 * 1024 * 1024,
    // 上传走 multipart 流式处理，这里不限制整体大小
    disableRequestLogging: true,
  });

  app.setErrorHandler(errorHandler);

  // 依赖注入：测试可传入 fake runner
  const injected = options.runner;
  const resolved = injected
    ? { runner: injected, available: true }
    : await loadRunner();

  app.decorate('runner', resolved.runner);
  app.decorate('runnerAvailable', resolved.available);
  app.decorate('cleanupSessionFiles', cleanupSessionFiles);

  // 上传：单文件上限，超出由路由捕获并转成 413
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: config.maxUploadBytes,
      files: 20,
      fields: 20,
    },
  });

  // 业务路由
  await app.register(healthRoutes);
  await app.register(sessionRoutes, { runner: resolved.runner });
  await app.register(eventRoutes);
  await app.register(fileRoutes);

  // 静态资源：web/dist 存在才挂载，避免开发期报错
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      // 用通配路由按需读盘：前端重新构建后哈希文件名会变，
      // 若在启动时一次性登记文件，新产物要重启才能访问。
      wildcard: true,
    });

    // SPA 兜底：只把「页面导航」交还给前端路由，其余的 404 就如实 404。
    //
    // 这里必须区分资源请求与页面请求：前端重建后 index.html 引用的哈希会变，
    // 浏览器或缓存仍可能请求旧资源。若把 /assets/*.js 也回成 index.html，
    // 浏览器会因 MIME 是 text/html 而拒绝执行模块脚本，页面直接白屏且没有报错提示。
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        reply.code(404).send({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
        return;
      }

      if (isPageNavigation(request)) {
        reply.type('text/html').send(fs.createReadStream(path.join(webDist, 'index.html')));
        return;
      }

      reply.code(404).send({ error: { code: 'NOT_FOUND', message: '资源不存在' } });
    });
  }

  return { app, runnerAvailable: resolved.available, runnerReason: resolved.reason };
}

/**
 * 启动服务。
 */
export async function start() {
  // 1. 数据目录
  fs.mkdirSync(config.dbDir, { recursive: true });
  fs.mkdirSync(config.workspaceRoot, { recursive: true });

  // 2. 数据库与迁移
  openDatabase();
  const version = schemaVersion();

  // 3. 启动回收
  const recovered = recoverOnStartup();

  // 4. CLI 自检：不可用不应阻止启动（health 会标出来），但要有明显日志
  const cli = await detectCli();

  const { app, runnerAvailable, runnerReason } = await buildApp();

  app.log.info(
    {
      schemaVersion: version,
      recovered,
      cli: cli.available ? cli.version : '不可用',
      credentialsConfigured: credentialsConfigured(),
      protocol: config.model.protocol,
      runnerAvailable,
      ...(runnerAvailable ? {} : { runnerReason }),
    },
    'starting cloud-agent-workbench',
  );

  if (!credentialsConfigured()) {
    app.log.warn('模型凭据未配置，发消息接口将返回 503');
  }
  if (!cli.available) {
    app.log.warn('Agent CLI 不可用，请检查镜像内是否安装了 claude');
  }

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
  } catch (error) {
    app.log.error({ err: error }, 'listen failed');
    process.exit(1);
  }

  // 优雅退出
  const shutdown = async (signal) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      closeDatabase();
    } finally {
      process.exit(0);
    }
  };
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => void shutdown(signal));
  }

  return app;
}

// 直接执行时启动（被 import 时不启动，便于测试）
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  start().catch((error) => {
    console.error('启动失败:', error);
    process.exit(1);
  });
}
