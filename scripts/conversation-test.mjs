#!/usr/bin/env node
/**
 * 真实多轮对话测试
 *
 * 目标：验证「同一个会话连续追问」时，Agent 能否记住上一轮的上下文。
 * 这依赖 CLI 的 --session-id / --resume 机制与代理的协议转换共同工作。
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:3000 node scripts/conversation-test.mjs
 *
 * 会真实调用模型，产生少量额度消耗。
 */

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const TIMEOUT = Number.parseInt(process.env.TURN_TIMEOUT || '300000', 10);

async function json(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    signal: AbortSignal.timeout(options.timeout ?? 30_000),
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body?.error?.message || String(body).slice(0, 200)}`);
  return body;
}

/** 发一条消息并等它跑完，返回这一轮的事件与助手回复 */
async function turn(sessionId, content, label) {
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`👤 ${label}`);
  console.log(`   ${content}`);
  console.log('─'.repeat(60));

  const sent = await json(`/api/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  const start = Date.now();
  const terminal = new Set(['completed', 'failed', 'cancelled', 'timeout', 'interrupted']);
  let status = 'queued';
  let lastLog = 0;

  while (Date.now() - start < TIMEOUT) {
    // 必须带 withEvents=1，否则拿不到 events 字段，无法统计文本与工具调用
    const detail = await json(`/api/sessions/${sessionId}?withEvents=1`);
    const run = detail.runs.find((r) => r.id === sent.runId);
    if (!run) throw new Error('run 记录消失');

    if (run.status !== status) {
      status = run.status;
      process.stdout.write(`   · ${status}\n`);
    }
    if (terminal.has(status)) {
      const events = detail.events || [];
      const mine = events.filter((e) => e.runId === sent.runId);

      const texts = mine.filter((e) => e.type === 'text').map((e) => e.text).join('');
      const tools = mine.filter((e) => e.type === 'tool_use');
      const result = mine.find((e) => e.type === 'result');
      const errors = mine.filter((e) => e.type === 'error');

      console.log(`\n🤖 助手（${status}，${Date.now() - start}ms）`);
      if (tools.length) {
        console.log(`   工具调用 ${tools.length} 次: ${tools.map((t) => t.name).join(' → ')}`);
      }
      if (result) {
        console.log(`   用量: in=${result.inputTokens} out=${result.outputTokens} cost=$${Number(result.costUsd || 0).toFixed(4)}`);
      }
      for (const e of errors) console.log(`   ⚠️ ${e.code}: ${e.message}`);
      console.log(`   回复: ${texts.trim().slice(0, 400) || '(无文本)'}`);

      return { status, texts: texts.trim(), tools, result, events: mine };
    }
    // 每 30 秒打一次进度，避免看起来卡死
    if (Date.now() - lastLog > 30_000) {
      lastLog = Date.now();
      process.stdout.write(`   · 仍在执行（${Math.round((Date.now() - start) / 1000)}s）\n`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`第 ${label} 轮超时`);
}

async function main() {
  console.log('='.repeat(60));
  console.log('真实多轮对话测试');
  console.log(`目标: ${BASE}`);
  console.log('='.repeat(60));

  const session = await json('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '多轮对话测试' }),
  });
  console.log(`会话: ${session.id}\n`);

  const results = [];

  // 第 1 轮：建立一个需要记住的事实
  const r1 = await turn(
    session.id,
    '记住三个数字：7、13、21。只回复「已记住」，不要做其它事。',
    '第 1 轮 · 建立上下文',
  );
  results.push({ turn: 1, ...r1 });

  // 第 2 轮：考验上下文记忆（不重新给数字）
  const r2 = await turn(
    session.id,
    '刚才那三个数字加起来等于多少？直接给结果。',
    '第 2 轮 · 验记忆（未重述数字）',
  );
  results.push({ turn: 2, ...r2 });

  // 第 3 轮：让它真正写文件，验证工具链在多轮中仍可用
  const r3 = await turn(
    session.id,
    '把这三个数字和它们的和写进 sum.txt，每行一个数字，最后一行写总和。',
    '第 3 轮 · 工具调用（写文件）',
  );
  results.push({ turn: 3, ...r3 });

  // 第 4 轮：基于文件继续修改，验证能否读回自己刚写的文件
  const r4 = await turn(
    session.id,
    '在 sum.txt 最后加一行 "done"，然后告诉我文件现在有几行。',
    '第 4 轮 · 读取并修改',
  );
  results.push({ turn: 4, ...r4 });

  // 校验文件真实内容
  console.log('\n' + '='.repeat(60));
  console.log('文件校验');
  console.log('='.repeat(60));

  const detail = await json(`/api/sessions/${session.id}?withEvents=1`);
  const tree = await json(`/api/sessions/${session.id}/files`);
  console.log(`目录内容: ${tree.map((n) => n.name).join(', ') || '(空)'}`);

  let fileOk = false;
  let fileContent = '';
  try {
    const preview = await json(`/api/sessions/${session.id}/files/content?path=sum.txt`);
    fileContent = preview.content;
    console.log('\nsum.txt 内容:');
    console.log('─'.repeat(30));
    console.log(fileContent);
    console.log('─'.repeat(30));
    fileOk = fileContent.includes('41') && /done/i.test(fileContent);
  } catch (error) {
    console.log(`读取 sum.txt 失败: ${error.message}`);
  }

  // 上下文记忆判定
  const memoryOk = r2.texts.includes('41');

  // 汇总
  console.log('\n' + '='.repeat(60));
  console.log('结果汇总');
  console.log('='.repeat(60));

  const table = results.map((r) => ({
    轮次: r.turn,
    状态: r.status,
    工具调用: r.tools.length,
    输入token: r.result?.inputTokens ?? '-',
    输出token: r.result?.outputTokens ?? '-',
    耗时: r.result ? `${r.result.durationMs}ms` : '-',
  }));
  console.table(table);

  const checks = [
    { name: '第 1 轮完成', ok: r1.status === 'completed' },
    { name: '第 2 轮记住上下文（7+13+21=41）', ok: memoryOk, detail: memoryOk ? '回答含 41' : `回答: ${r2.texts.slice(0, 80)}` },
    { name: '第 3 轮调用工具写文件', ok: r3.tools.length > 0 },
    { name: '第 4 轮完成', ok: r4.status === 'completed' },
    { name: 'sum.txt 内容正确（含 41 与 done）', ok: fileOk },
  ];

  console.log('\n验收项:');
  for (const c of checks) {
    console.log(`  ${c.ok ? '✅' : '❌'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  }

  const allOk = checks.every((c) => c.ok);
  console.log(`\n${allOk ? '多轮对话验证通过 ✅' : '多轮对话验证失败 ❌'}`);

  console.log('\n--- JSON ---');
  console.log(JSON.stringify({
    ok: allOk,
    sessionId: session.id,
    checks,
    totals: {
      inputTokens: results.reduce((s, r) => s + (r.result?.inputTokens || 0), 0),
      outputTokens: results.reduce((s, r) => s + (r.result?.outputTokens || 0), 0),
      costUsd: results.reduce((s, r) => s + (r.result?.costUsd || 0), 0),
    },
    fileContent,
  }, null, 2));

  process.exit(allOk ? 0 : 1);
}

main().catch((error) => {
  console.error(`\n测试失败: ${error.message}`);
  process.exit(1);
});
