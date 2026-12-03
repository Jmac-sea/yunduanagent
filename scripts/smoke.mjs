#!/usr/bin/env node
/**
 * 端到端冒烟测试（L3）
 *
 * 对**运行中的服务**发起真实请求，走完整链路：
 *   health → 建会话 → 发消息（真实模型）→ 等待完成 → 检查文件 → 下载 zip
 *
 * 会消耗少量模型额度，仅用于交付前验证与证据采集。
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:3000 node scripts/smoke.mjs
 *
 * 可选环境变量：
 *   SMOKE_PROMPT   默认「创建 hello.txt，内容写 Hello smoke test」
 *   SMOKE_TIMEOUT  单轮等待上限，默认 300000ms
 *
 * 注意超时设置：本项目使用的 linext-5.3-luna 是推理模型，
 * 实测首个 token 可能接近 3 分钟，因此默认留到 5 分钟。
 */

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const PROMPT =
  process.env.SMOKE_PROMPT || '创建 hello.txt，内容写 Hello smoke test。做完只回复一句话。';
const TIMEOUT = Number.parseInt(process.env.SMOKE_TIMEOUT || '300000', 10);

/** 记录每一步的耗时，输出成可贴进证据文档的形式 */
const steps = [];
let failed = false;

async function step(name, fn) {
  const start = Date.now();
  process.stdout.write(`▶ ${name} ... `);
  try {
    const result = await fn();
    const ms = Date.now() - start;
    console.log(`✅ ${ms}ms`);
    steps.push({ name, ok: true, ms, detail: result });
    return result;
  } catch (error) {
    const ms = Date.now() - start;
    console.log(`❌ ${ms}ms`);
    console.log(`   原因: ${error.message}`);
    steps.push({ name, ok: false, ms, detail: error.message });
    failed = true;
    throw error;
  }
}

/** 带超时的 fetch */
async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    signal: AbortSignal.timeout(options.timeout ?? 30_000),
  });
  return res;
}

async function json(path, options = {}) {
  const res = await request(path, options);
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const message = body?.error?.message || String(body).slice(0, 200);
    throw new Error(`HTTP ${res.status}: ${message}`);
  }
  return body;
}

/** 轮询等待 run 进入终态 */
async function waitForRun(sessionId, runId, timeoutMs = TIMEOUT) {
  const terminal = new Set(['completed', 'failed', 'cancelled', 'timeout', 'interrupted']);
  const start = Date.now();
  let lastStatus = '';

  while (Date.now() - start < timeoutMs) {
    const detail = await json(`/api/sessions/${sessionId}`);
    const run = detail.runs.find((r) => r.id === runId);
    if (!run) throw new Error('run 记录消失');

    if (run.status !== lastStatus) {
      lastStatus = run.status;
      process.stdout.write(`\n     run 状态: ${run.status}\n     `);
    }
    if (terminal.has(run.status)) {
      // 顺带返回事件数量，作为事件落库的证据
      const withEvents = await json(`/api/sessions/${sessionId}?withEvents=1`);
      return {
        run,
        events: withEvents.events?.length ?? 0,
        messages: withEvents.messages?.length ?? 0,
      };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`等待 run 超时（${timeoutMs}ms），最后状态 ${lastStatus}`);
}

async function main() {
  console.log('='.repeat(64));
  console.log('云端 Agent 助手工作台 · 端到端冒烟');
  console.log(`目标: ${BASE}`);
  console.log(`提示词: ${PROMPT}`);
  console.log('='.repeat(64));

  // 1. 健康检查
  const health = await step('健康检查', async () => {
    const h = await json('/api/health');
    if (!h.ok) throw new Error('健康检查返回 ok=false');
    return {
      cli: `${h.cli?.name ?? '?'} ${h.cli?.version ?? '(版本未知)'}`,
      model: h.model,
      credentials: h.credentialsConfigured,
      schema: h.schemaVersion,
    };
  });
  console.log(`   CLI: ${health.cli}`);
  console.log(`   模型: ${health.model}`);
  console.log(`   凭据: ${health.credentials ? '已配置' : '未配置'}`);
  console.log(`   Schema: v${health.schema}`);

  if (!health.credentials) {
    throw new Error('服务未配置模型凭据，无法进行真实链路冒烟');
  }

  // 2. 建会话
  const session = await step('新建会话', () => json('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '冒烟测试' }),
  }));
  console.log(`   会话 ID: ${session.id}`);

  // 3. 发消息
  const sent = await step('发送消息', () => json(`/api/sessions/${session.id}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: PROMPT }),
  }));
  console.log(`   run ID: ${sent.runId}`);

  // 4. 等待执行完成（真实模型调用）
  const finished = await step('等待执行完成', () => waitForRun(session.id, sent.runId));
  console.log(`   终态: ${finished.run.status}`);
  console.log(`   事件数: ${finished.events}`);
  console.log(`   变更文件: ${(finished.run.changed_files || []).map((f) => f.path).join(', ') || '(无)'}`);

  if (finished.run.status !== 'completed') {
    throw new Error(`run 未成功完成，终态为 ${finished.run.status}`);
  }

  // 5. 检查文件真的落盘
  const tree = await step('目录树', () => json(`/api/sessions/${session.id}/files`));
  const names = tree.map((n) => n.name);
  console.log(`   顶层内容: ${names.join(', ') || '(空)'}`);
  if (!names.includes('hello.txt')) {
    throw new Error('未找到 hello.txt，任务可能没有真正写文件');
  }

  // 6. 预览文件内容
  const preview = await step('读取文件内容', () =>
    json(`/api/sessions/${session.id}/files/content?path=hello.txt`),
  );
  console.log(`   内容: ${String(preview.content).trim().slice(0, 80)}`);
  if (!String(preview.content).includes('Hello smoke test')) {
    throw new Error('文件内容与预期不符');
  }

  // 7. 下载 zip
  const zip = await step('打包下载', async () => {
    const res = await request(`/api/sessions/${session.id}/archive`, { timeout: 60_000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 100) throw new Error('zip 内容过小');
    // zip 魔数 PK\x03\x04
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error('返回值不是 zip');
    return { bytes: buffer.length };
  });
  console.log(`   大小: ${zip.bytes} 字节`);

  // 8. 多会话隔离
  const second = await step('多会话隔离', async () => {
    const s2 = await json('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '隔离测试' }),
    });
    const tree2 = await json(`/api/sessions/${s2.id}/files`);
    if (tree2.length !== 0) throw new Error('新会话不应看到其它会话的文件');
    return { id: s2.id };
  });
  console.log(`   新会话文件数: 0（符合预期）`);

  // 汇总
  console.log('\n' + '='.repeat(64));
  const total = steps.reduce((sum, s) => sum + s.ms, 0);
  console.log(`冒烟通过 ✅  共 ${steps.length} 步，总耗时 ${(total / 1000).toFixed(1)}s`);
  console.log('='.repeat(64));
  console.log('\n会话 ID（可在界面中查看）:');
  console.log(`  ${session.id}`);
  console.log(`  ${second.id}`);

  // 机器可读汇总，便于写入证据
  console.log('\n--- JSON ---');
  console.log(
    JSON.stringify(
      {
        ok: true,
        base: BASE,
        totals: { steps: steps.length, ms: total },
        steps: steps.map((s) => ({ name: s.name, ok: s.ok, ms: s.ms })),
        sessionId: session.id,
        runId: sent.runId,
        events: finished.events,
        changedFiles: (finished.run.changed_files || []).map((f) => f.path),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.log('\n' + '='.repeat(64));
  console.log(`冒烟失败 ❌  ${error.message}`);
  console.log('='.repeat(64));
  console.log(
    JSON.stringify(
      {
        ok: false,
        base: BASE,
        error: error.message,
        steps: steps.map((s) => ({ name: s.name, ok: s.ok, ms: s.ms })),
      },
      null,
      2,
    ),
  );
  process.exit(1);
});
