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

for (const file of trackedFiles()) {
  if (ALLOWED_FILES.has(file)) continue;
  if (!existsSync(file)) continue;
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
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
      const line = content.slice(0, content.indexOf(hit)).split('\n').length;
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

console.log('✅ 凭据自检通过：仓库中无真实凭据，.env 已被忽略');
