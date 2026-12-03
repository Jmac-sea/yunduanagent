#!/usr/bin/env node
/**
 * 协议探测脚本（M0）
 *
 * 用途：判断 MODEL_API_BASE_URL 是 Anthropic 协议还是 OpenAI 协议。
 * 约束：本脚本由**人**执行，AI 编程工具不得调用该 API。
 *
 * 用法：
 *   node scripts/probe-protocol.mjs
 * 或在容器外直接：
 *   bash scripts/probe-protocol.sh
 *
 * 输出：把结果贴到 docs/evidence/protocol.md
 */

const base = (process.env.MODEL_API_BASE_URL || '').replace(/\/+$/, '');
const key = process.env.MODEL_API_KEY || '';
const model = process.env.MODEL_NAME || '';

if (!base || !key) {
  console.error('缺少 MODEL_API_BASE_URL 或 MODEL_API_KEY，请先设置环境变量（可从 .env 读取）');
  process.exit(1);
}

const mask = (s) => (s && s.length > 8 ? `${s.slice(0, 4)}****${s.slice(-4)}` : '***');

async function probe(label, url, body, headers) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    console.log(`\n=== ${label} ===`);
    console.log(`POST ${url}`);
    console.log(`HTTP ${res.status}  (${Date.now() - started}ms)`);
    console.log(`body: ${text.slice(0, 600)}`);
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    console.log(`\n=== ${label} ===`);
    console.log(`POST ${url}`);
    console.log(`FAILED: ${err.message}`);
    return { ok: false, status: 0, text: String(err.message) };
  }
}

console.log('='.repeat(60));
console.log('协议探测');
console.log('='.repeat(60));
console.log(`BASE_URL : ${base}`);
console.log(`MODEL    : ${model}`);
console.log(`API_KEY  : ${mask(key)}`);

const anthropic = await probe(
  'Anthropic 格式 /messages',
  `${base}/messages`,
  { model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] },
  { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
);

const openai = await probe(
  'OpenAI 格式 /chat/completions',
  `${base}/chat/completions`,
  { model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] },
  { authorization: `Bearer ${key}` },
);

console.log('\n' + '='.repeat(60));
console.log('结论');
console.log('='.repeat(60));
if (anthropic.ok && !openai.ok) {
  console.log('✅ Anthropic 协议 → MODEL_PROTOCOL=anthropic（CLI 可直连）');
} else if (openai.ok && !anthropic.ok) {
  console.log('✅ OpenAI 协议 → MODEL_PROTOCOL=openai（需启用容器内协议转换）');
} else if (anthropic.ok && openai.ok) {
  console.log('⚠️ 两者都通 → 优先 MODEL_PROTOCOL=anthropic');
} else {
  console.log('❌ 两者都不通 → 检查 BASE_URL 是否需带 /v1、key 是否有效、网络是否可达');
}
