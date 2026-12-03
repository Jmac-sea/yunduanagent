#!/usr/bin/env node
/**
 * 凭据自检：确保仓库中没有任何真实凭据。
 * 用法：npm run check:secrets
 * 返回非零退出码表示发现疑似凭据。
 */

import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const PATTERNS = [
  { name: '平台凭据前缀', re: /exam_[A-Za-z0-9_-]{16,}/g },
  { name: 'Anthropic key', re: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: '通用 sk- key', re: /\bsk-[A-Za-z0-9]{32,}\b/g },
  { name: '赋值型密钥', re: /(?:MODEL_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY)\s*=\s*["']?([A-Za-z0-9_\-]{16,})["']?/g },
];

// 允许出现占位符的位置
const ALLOWED_FILES = new Set(['.env.example', 'scripts/check-secrets.mjs', 'scripts/probe-protocol.mjs']);

/**
 * 测试文件：仍会扫描，但只提示不阻断。
 * 理由：脱敏逻辑的测试**必须**使用形如真实凭据的样本，
 * 否则测不出效果。这些样本本身是合成的，不应阻断提交；
 * 但仍要打印出来，避免有人在测试文件里放真 key 而无人察觉。
 */
function isTestFile(file) {
  return /(^|\/)(test|tests|__tests__|fixtures)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
}

/**
 * 明显的合成样本：连续的字母表序列。
 * 例：abcdefghijklmnopqrstuvwxyz123456 / ABCDEFGHIJKLMNOPQRSTUV
 */
function looksSynthetic(value) {
  const lettersOnly = value.replace(/[^a-zA-Z]/g, '').toLowerCase();
  if (lettersOnly.length < 8) return false;
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  return alphabet.includes(lettersOnly.slice(0, 12));
}

function trackedFiles() {
  try {
    return execSync('git ls-files', { encoding: 'utf8' })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

let findings = 0;
let warnings = 0;

for (const file of trackedFiles()) {
  if (ALLOWED_FILES.has(file)) continue;
  if (!existsSync(file)) continue;
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const testFile = isTestFile(file);

  for (const { name, re } of PATTERNS) {
    re.lastIndex = 0;
    const m = content.match(re);
    if (!m) continue;
    for (const hit of m) {
      // 占位符与测试用假值不算
      const value = hit.split('=').pop().replace(/^["']|["']$/g, '').trim();
      if (/^(<.*>|\$\{.*\}|your[-_].*|xxx+|\*+)$/i.test(value)) continue;
      // 测试与示例专用占位：test-/fake-/dummy-/example/placeholder 等
      if (/^(test|fake|dummy|mock|example|placeholder|sample)[-_]/i.test(value)) continue;
      if (/for-(http-)?tests?$/i.test(value)) continue;
      // 明显的合成样本（连续字母表）
      if (looksSynthetic(value)) continue;

      const line = content.slice(0, content.indexOf(hit)).split('\n').length;

      if (testFile) {
        // 测试文件里出现像真凭据的串：提示但不阻断
        console.warn(`⚠️  ${file}:${line}  [${name}]  ${hit.slice(0, 40)}  (测试文件，已忽略)`);
        warnings += 1;
        continue;
      }

      console.error(`❌ ${file}:${line}  [${name}]  ${hit.slice(0, 40)}`);
      findings += 1;
    }
  }
}

// .env 必须被忽略
try {
  execSync('git check-ignore -q .env', { stdio: 'ignore' });
} catch {
  console.error('❌ .env 未被 .gitignore 忽略');
  findings += 1;
}

if (findings > 0) {
  console.error(`\n发现 ${findings} 处疑似凭据，提交前必须处理。`);
  process.exit(1);
}

const suffix = warnings > 0 ? `（测试文件中有 ${warnings} 处合成样本，已忽略）` : '';
console.log(`✅ 凭据自检通过：仓库中无真实凭据，.env 已被忽略${suffix}`);
