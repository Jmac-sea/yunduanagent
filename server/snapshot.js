/**
 * 工作区快照与 diff
 *
 * 每轮 run 开始前拍一次快照、结束后再拍一次，两者对比得到「本轮成果清单」。
 * 这比只看 Write/Edit 的 tool_use 更可靠：Agent 可能用 Bash 生成文件。
 *
 * 快照只记录 path + size + mtime，不读文件内容，几十万文件也能秒级完成。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 噪音目录：不进快照、不进文件树 */
export const NOISE_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.claude',
  '.venv',
  'venv',
  '.cache',
  '.next',
  'dist',
  'build',
]);

/** 单次快照最多遍历的文件数，防止病态目录把进程卡死 */
const MAX_ENTRIES = 50_000;

/**
 * 生成工作区快照。
 *
 * @param {string} root 工作区绝对路径
 * @returns {Map<string, { size: number, mtimeMs: number }>} key 为相对路径（POSIX 分隔）
 */
export function snapshot(root) {
  /** @type {Map<string, { size: number, mtimeMs: number }>} */
  const result = new Map();
  const walk = (dir, relBase) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // 目录消失/无权限：跳过，不影响本轮
    }

    for (const entry of entries) {
      if (result.size >= MAX_ENTRIES) return;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (NOISE_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), rel);
        continue;
      }
      // 符号链接不跟随，避免逃逸与环路
      if (!entry.isFile()) continue;

      try {
        const stat = fs.statSync(path.join(dir, entry.name));
        result.set(rel, { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs) });
      } catch {
        /* 竞态删除：忽略 */
      }
    }
  };

  walk(root, '');
  return result;
}

/**
 * 对比两次快照，得到新增/修改清单。
 *
 * @param {Map<string, { size: number, mtimeMs: number }>} before
 * @param {Map<string, { size: number, mtimeMs: number }>} after
 * @returns {Array<{ path: string, change: 'added'|'modified', size: number }>}
 */
export function diff(before, after) {
  const changed = [];

  for (const [filePath, meta] of after) {
    const prev = before.get(filePath);
    if (!prev) {
      changed.push({ path: filePath, change: 'added', size: meta.size });
    } else if (prev.size !== meta.size || prev.mtimeMs !== meta.mtimeMs) {
      changed.push({ path: filePath, change: 'modified', size: meta.size });
    }
  }

  // 路径排序保证事件与 UI 稳定
  return changed.sort((a, b) => a.path.localeCompare(b.path));
}
