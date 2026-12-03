/**
 * 文件路由（M4）
 *
 * 全部路径参数经 files.safeResolve 校验，任何越界一律 400 PATH_FORBIDDEN。
 */
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { fail } from './_helpers.js';
import {
  listDirectory,
  readFileForPreview,
  safeResolve,
  toRelative,
  sessionRoot,
  createArchive,
  saveUpload,
  ensureSessionDir,
  contentTypeFor,
  isImageFile,
} from '../files.js';

/**
 * @param {import('fastify').FastifyInstance} app
 */
export default async function fileRoutes(app) {
  /** 目录树：惰性一层 */
  app.get('/api/sessions/:id/files', async (request) => {
    const { id } = request.params;
    const relative = request.query?.path ?? '';
    await ensureSessionDir(id);
    return listDirectory(id, relative);
  });

  /** 文本预览（JSON） */
  app.get('/api/sessions/:id/files/content', async (request) => {
    const { id } = request.params;
    const relative = request.query?.path;
    if (!relative) throw fail.badRequest('缺少 path 参数');

    const result = await readFileForPreview(id, relative);
    if (result.previewable === false) {
      throw fail.unsupportedType('该文件类型不支持预览，请下载查看');
    }
    return result;
  });

  /** 原始流：图片、HTML iframe、下载都用它 */
  app.get('/api/sessions/:id/files/raw', async (request, reply) => {
    const { id } = request.params;
    const relative = request.query?.path;
    if (!relative) throw fail.badRequest('缺少 path 参数');

    const absolute = safeResolve(id, relative);

    let stat;
    try {
      stat = await fs.promises.stat(absolute);
    } catch {
      throw fail.notFound('文件不存在');
    }
    if (stat.isDirectory()) throw fail.badRequest('目标是目录');

    const type = contentTypeFor(absolute);
    const headers = {
      'content-type': type,
      'content-length': stat.size,
      'cache-control': 'no-cache',
    };

    // HTML 预览安全：加 CSP sandbox，禁止访问父页面上下文
    if (type.startsWith('text/html')) {
      headers['content-security-policy'] = 'sandbox allow-scripts';
    }
    // SVG 同样按图片处理，禁止脚本
    if (isImageFile(absolute) && absolute.toLowerCase().endsWith('.svg')) {
      headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'";
    }

    reply.raw.writeHead(200, headers);
    await pipeline(fs.createReadStream(absolute), reply.raw);
    return reply;
  });

  /** 单文件下载（附件形式） */
  app.get('/api/sessions/:id/files/download', async (request, reply) => {
    const { id } = request.params;
    const relative = request.query?.path;
    if (!relative) throw fail.badRequest('缺少 path 参数');

    const absolute = safeResolve(id, relative);
    let stat;
    try {
      stat = await fs.promises.stat(absolute);
    } catch {
      throw fail.notFound('文件不存在');
    }
    if (stat.isDirectory()) {
      // 目录走打包
      throw fail.badRequest('目录请使用归档接口');
    }

    const name = toRelative(id, absolute).split('/').pop() || 'download';
    reply.raw.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': stat.size,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    });
    await pipeline(fs.createReadStream(absolute), reply.raw);
    return reply;
  });

  /** 整包 zip */
  app.get('/api/sessions/:id/archive', async (request, reply) => {
    const { id } = request.params;
    await ensureSessionDir(id);

    const archive = createArchive(id);
    const name = `session-${id.slice(0, 8)}.zip`;

    reply.raw.writeHead(200, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${name}"`,
    });

    archive.on('error', (err) => {
      request.log.error({ err }, 'archive error');
      if (!reply.raw.writableEnded) reply.raw.destroy(err);
    });

    archive.pipe(reply.raw);
    await archive.finalize();
    return reply;
  });

  /** 上传 */
  app.post('/api/sessions/:id/upload', async (request, reply) => {
    const { id } = request.params;
    await ensureSessionDir(id);

    if (!request.isMultipart()) {
      throw fail.badRequest('请使用 multipart/form-data 上传');
    }

    const saved = [];
    const rejected = [];

    for await (const part of request.parts()) {
      if (part.type !== 'file') continue;

      // multipart 的 limit 已在 Fastify 层限制，这里再兜底判断一次
      if (part.file.readableLength > config.maxUploadBytes) {
        rejected.push({ name: part.filename, reason: '文件过大' });
        part.file.resume();
        continue;
      }

      try {
        const info = await saveUpload(id, part.filename, part.file);
        saved.push(info);
      } catch (error) {
        rejected.push({ name: part.filename, reason: error.message });
        part.file.resume();
      }
    }

    // 单个文件超限时 Fastify 会抛 FST_REQ_FILE_TOO_LARGE，这里只在全部失败时报错
    if (saved.length === 0 && rejected.length > 0) {
      throw fail.fileTooLarge(rejected.map((r) => `${r.name}: ${r.reason}`).join('; '));
    }

    reply.code(201);
    return { files: saved, rejected };
  });
}

/** 会话删除时的目录清理，供 sessions 路由调用 */
export async function cleanupSessionFiles(sessionId) {
  const root = sessionRoot(sessionId);
  await fs.promises.rm(root, { recursive: true, force: true });
}
