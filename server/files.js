/**
 * 文件服务
 *
 * 安全核心是 safeResolve：所有用户传入的路径都必须经过它，
 * 保证解析结果落在会话工作目录内。这是路径穿越的唯一防线。
 *
 * 约定（agents/02-architecture.md §5）：
 * - 会话根目录：WORKSPACE_ROOT/<sessionId>/
 * - 上传落在 uploads/ 子目录
 * - 过滤噪音目录：.git node_modules __pycache__ .claude
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import { config } from './config.js';
import { fail } from './routes/_helpers.js';

/** 目录树与打包时跳过的噪音目录 */
const NOISE_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.claude', '.venv', 'dist', 'build']);

/** 文本预览大小上限 1MB */
export const MAX_PREVIEW_BYTES = 1024 * 1024;

/** 预览时按文本处理的扩展名 */
const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.cfg',
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.css', '.scss', '.less', '.html', '.htm',
  '.xml', '.svg', '.csv', '.tsv', '.sql', '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.php',
  '.vue', '.svelte', '.log', '.env', '.gitignore', '.dockerignore', '.editorconfig',
]);

/** 图片预览扩展名 */
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.svg']);

/** 常见文本类型的 Content-Type */
const MIME_BY_EXT = {
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
};

/**
 * 会话工作目录绝对路径。
 * @param {string} sessionId
 */
export function sessionRoot(sessionId) {
  return path.resolve(config.workspaceRoot, sessionId);
}

/**
 * 把用户传入的相对路径解析为会话内的绝对路径。
 *
 * 规则：
 * - 拒绝绝对路径与包含 .. 的路径
 * - 解析后必须以会话根目录 + 分隔符开头
 * - 允许传空串，代表根目录本身
 *
 * @param {string} sessionId
 * @param {string} [relative]
 * @returns {string}
 */
export function safeResolve(sessionId, relative = '') {
  const root = sessionRoot(sessionId);

  if (typeof relative !== 'string') {
    throw fail.pathForbidden('路径必须是字符串');
  }

  // 统一分隔符；Windows 下也接受反斜杠输入
  const normalized = relative.replace(/\\/g, '/').trim();

  if (normalized === '' || normalized === '.' || normalized === '/') {
    return root;
  }

  // 绝对路径直接拒绝（包括 Windows 盘符与 UNC）
  if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) {
    throw fail.pathForbidden('不允许使用绝对路径');
  }

  // 逐段拒绝 ..，同时也拦住编码后的变形
  const segments = normalized.split('/').filter((s) => s.length > 0);
  for (const segment of segments) {
    if (segment === '..') throw fail.pathForbidden('不允许访问上级目录');
  }

  const resolved = path.resolve(root, ...segments);

  // 最终校验：必须仍在会话根目录之下
  const withSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(withSep)) {
    throw fail.pathForbidden('路径超出会话工作目录');
  }

  return resolved;
}

/** 相对路径（用于返回给前端，统一用 / 分隔） */
export function toRelative(sessionId, absolute) {
  const rel = path.relative(sessionRoot(sessionId), absolute);
  return rel.split(path.sep).join('/');
}

/** 确保会话工作目录存在 */
export async function ensureSessionDir(sessionId) {
  const root = sessionRoot(sessionId);
  await fs.mkdir(root, { recursive: true });
  return root;
}

/** 上传目录 */
export async function ensureUploadsDir(sessionId) {
  const dir = path.join(sessionRoot(sessionId), config.uploadsDirName);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/** 删除会话工作目录（会话删除时调用） */
export async function removeSessionDir(sessionId) {
  const root = sessionRoot(sessionId);
  await fs.rm(root, { recursive: true, force: true });
}

/**
 * 列出一层目录内容（惰性展开）。
 * @param {string} sessionId
 * @param {string} relative
 */
export async function listDirectory(sessionId, relative = '') {
  const absolute = safeResolve(sessionId, relative);

  // 目录不存在时返回空，而不是报错——新建会话还没工作目录是正常的
  let entries;
  try {
    entries = await fs.readdir(absolute, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    if (error.code === 'ENOTDIR') throw fail.badRequest('目标不是目录');
    throw error;
  }

  const nodes = [];
  for (const entry of entries) {
    if (entry.isDirectory() && NOISE_DIRS.has(entry.name)) continue;

    const full = path.join(absolute, entry.name);
    let stat;
    try {
      stat = await fs.stat(full);
    } catch {
      continue; // 列目录与 stat 之间文件被删，跳过即可
    }

    nodes.push({
      name: entry.name,
      path: toRelative(sessionId, full),
      type: entry.isDirectory() ? 'dir' : 'file',
      size: entry.isDirectory() ? null : stat.size,
      mtime: stat.mtimeMs,
      isUpload: toRelative(sessionId, full).startsWith(`${config.uploadsDirName}/`),
    });
  }

  // 目录在前，同类按名称排序
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return nodes;
}

/** 判断扩展名是否可按文本预览 */
export function isTextFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) return true;
  // 无扩展名的小文件也按文本尝试（如 Makefile、Dockerfile）
  const base = path.basename(filePath).toLowerCase();
  return ['dockerfile', 'makefile', 'procfile', 'license', 'readme'].includes(base);
}

/** 判断是否图片 */
export function isImageFile(filePath) {
  return IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/** 取 Content-Type */
export function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

/**
 * 读取文件内容用于预览。
 * 超过上限的文本返回 truncated，二进制返回 unsupported。
 * @param {string} sessionId
 * @param {string} relative
 */
export async function readFileForPreview(sessionId, relative) {
  const absolute = safeResolve(sessionId, relative);
  const stat = await statOrThrow(absolute);

  if (stat.isDirectory()) throw fail.badRequest('目标是一个目录');

  const base = {
    path: toRelative(sessionId, absolute),
    size: stat.size,
    mtime: stat.mtimeMs,
    contentType: contentTypeFor(absolute),
  };

  if (!isTextFile(absolute)) {
    return {
      ...base,
      previewable: isImageFile(absolute) ? 'image' : false,
      content: null,
      truncated: false,
    };
  }

  const handle = await fs.open(absolute, 'r');
  try {
    const length = Math.min(stat.size, MAX_PREVIEW_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);

    return {
      ...base,
      previewable: 'text',
      content: buffer.toString('utf8'),
      truncated: stat.size > MAX_PREVIEW_BYTES,
    };
  } finally {
    await handle.close();
  }
}

/** stat 封装：不存在时给 404 */
async function statOrThrow(absolute) {
  try {
    return await fs.stat(absolute);
  } catch (error) {
    if (error.code === 'ENOENT') throw fail.notFound('文件不存在');
    throw error;
  }
}

/**
 * 清洗上传文件名：去掉路径与控制字符，保留可读部分。
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeFileName(raw) {
  let name = String(raw || '').trim();

  // 只取最后一段，防止上传时带路径
  name = name.replace(/\\/g, '/').split('/').pop() || '';

  // 去掉控制字符与 Windows 非法字符
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '');

  // 去掉首尾的点与空格，避免生成隐藏文件或歧义名
  name = name.replace(/^[.\s]+|[.\s]+$/g, '');

  if (!name) name = 'upload';

  // 限制长度，保留扩展名
  if (name.length > 180) {
    const ext = path.extname(name).slice(0, 20);
    name = name.slice(0, 180 - ext.length) + ext;
  }

  return name;
}

/**
 * 在目录内生成不冲突的文件名：同名时追加 -1、-2 …
 * @param {string} dir
 * @param {string} fileName
 */
export async function uniqueFileName(dir, fileName) {
  const parsed = path.parse(fileName);
  let candidate = fileName;
  let counter = 1;

  // 上限防止极端情况死循环
  while (counter < 1000) {
    try {
      await fs.access(path.join(dir, candidate));
    } catch {
      return candidate;
    }
    candidate = `${parsed.name}-${counter}${parsed.ext}`;
    counter += 1;
  }

  return `${parsed.name}-${Date.now()}${parsed.ext}`;
}

/**
 * 打包会话工作目录为 zip 流。
 * @param {string} sessionId
 * @returns {import('archiver').Archiver}
 */
export function createArchive(sessionId) {
  const root = sessionRoot(sessionId);

  const archive = archiver('zip', { zlib: { level: 6 } });

  archive.on('warning', (err) => {
    if (err.code !== 'ENOENT') archive.emit('error', err);
  });

  if (fsSync.existsSync(root)) {
    archive.directory(root, false, (entry) => {
      const base = path.basename(entry.name);
      if (NOISE_DIRS.has(base)) return false;
      return entry;
    });
  } else {
    // 空会话也给一个可下载的空包，而不是报错
    archive.append('', { name: '.gitkeep' });
  }

  return archive;
}

/** 写文件（上传用），返回落盘信息 */
export async function saveUpload(sessionId, fileName, stream) {
  const dir = await ensureUploadsDir(sessionId);
  const safeName = sanitizeFileName(fileName);
  const finalName = await uniqueFileName(dir, safeName);
  const target = path.join(dir, finalName);

  // 二次校验：即便 name 被清洗过，仍然确认最终路径在会话内
  safeResolve(sessionId, `${config.uploadsDirName}/${finalName}`);

  await new Promise((resolve, reject) => {
    const out = fsSync.createWriteStream(target);
    stream.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    stream.on('error', reject);
  });

  const stat = await fs.stat(target);
  return {
    name: finalName,
    path: `${config.uploadsDirName}/${finalName}`,
    size: stat.size,
  };
}
