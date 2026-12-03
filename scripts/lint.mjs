#!/usr/bin/env node
/**
 * 语法自检（M2 DoD 要求的 npm run lint）
 *
 * 本项目是纯 ESM JavaScript，没有 TS 编译步骤，所以「lint」只需保证
 * 每个源文件都能被 Node 正确解析。真正的静态检查等引入 ESLint 后再补。
 *
 * 用法：
 *   node scripts/lint.mjs          # 检查全部源文件
 *   node scripts/lint.mjs server   # 只检查某个目录
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

/** 参与检查的目录（相对仓库根） */
const TARGETS = ['server', 'shared', 'scripts', 'web/src', 'proxy'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', 'test']);
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);

/** 递归收集待检查文件 */
function collect(dir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc; // 目录不存在（例如尚未建好的 web/src）
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collect(path.join(dir, entry.name), acc);
      continue;
    }
    if (EXTENSIONS.has(path.extname(entry.name))) acc.push(path.join(dir, entry.name));
  }
  return acc;
}

const only = process.argv[2];
const bases = only ? [path.resolve(root, only)] : TARGETS.map((dir) => path.join(root, dir));

const files = [...new Set(bases.flatMap((base) => collect(base, [])))].sort();
const failed = [];

for (const file of files) {
  try {
    // node --check 只解析不执行，安全且快
    await execFileAsync(process.execPath, ['--check', file], { cwd: root });
  } catch (error) {
    failed.push({ file: path.relative(root, file), message: String(error.stderr || error.message).trim() });
  }
}

if (failed.length === 0) {
  console.log(`✅ 语法检查通过：${files.length} 个文件`);
  process.exit(0);
}

console.error(`❌ 语法检查失败：${failed.length}/${files.length} 个文件`);
for (const item of failed) {
  console.error(`\n--- ${item.file} ---\n${item.message}`);
}
process.exit(1);
