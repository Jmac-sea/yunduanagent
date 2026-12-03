#!/usr/bin/env node
/**
 * M2 验收：用真实 CLI + 真实模型跑一轮极短任务
 *
 * 这是**应用内 Agent 运行时**的联调验证，不是辅助编程：
 * 只调用一次模型，任务固定为「创建 hello.txt」，用来确认
 * 「CLI → 事件 → 落库 → changed_files」这条主链路真的通。
 *
 * 用法（容器内，代理已启动）：
 *   node scripts/verify-real-cli.mjs
 *
 * 环境变量：MODEL_* / DATA_DIR / CLI_BIN / MODEL_PROTOCOL
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../server/config.js';
import { openDatabase, closeDatabase } from '../server/db.js';
import * as sessions from '../server/sessions.js';
import * as runner from '../server/runner.js';
import * as stream from '../server/stream.js';

const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-real-'));

// 独立的库与工作区，不污染运行数据
config.workspaceRoot = path.join(workRoot, 'workspaces');
openDatabase(path.join(workRoot, 'verify.db'));

const events = [];
const session = sessions.createSession({ title: '真实 CLI 验收' });
stream.subscribe(session.id, 0, (event) => events.push(event));

const run = sessions.createRun({ sessionId: session.id });
const started = Date.now();

console.log(`[verify] provider=${config.agentProvider} protocol=${config.model.protocol}`);
console.log(`[verify] model=${config.model.name} cli=${config.cliBin}`);
console.log('[verify] 第一轮：创建 hello.txt');

const first = await runner.startRun(run.id, '在當前目錄創建 hello.txt，內容寫 ok，不要做其它事情。');

console.log(`[verify] 第一轮结果：${first?.status} exit=${first?.exit_code} 耗时=${Date.now() - started}ms`);
console.log(`[verify] changed_files=${JSON.stringify(first?.changed_files)}`);

const after = sessions.getSession(session.id);
console.log(`[verify] cli_session_ready=${after.cli_session_ready}`);
console.log(`[verify] 事件数=${events.length}`);
console.log(`[verify] 事件类型=${[...new Set(events.map((e) => e.type))].join(',')}`);

const summary = {
  status: first?.status,
  changedFiles: first?.changed_files,
  eventCount: events.length,
  eventTypes: [...new Set(events.map((e) => e.type))],
  cliSessionReady: after.cli_session_ready,
  usage: first?.usage,
};

// 第二轮只在第一轮成功时跑，用来验证 --resume 能记住上文
if (first?.status === 'completed') {
  const second = sessions.createRun({ sessionId: session.id });
  console.log('[verify] 第二轮：问它刚才写了什么（验证 --resume）');
  const result2 = await runner.startRun(second.id, '我刚才让你创建的文件叫什么？只回答文件名。');
  const texts = sessions
    .listEventsAfter(session.id, 0)
    .filter((row) => row.run_id === second.id && row.type === 'text')
    .map((row) => JSON.parse(row.payload).text);
  summary.secondStatus = result2?.status;
  summary.secondText = texts.join('').slice(0, 200);
  console.log(`[verify] 第二轮结果：${result2?.status} 回答=${summary.secondText}`);
}

closeDatabase();
fs.rmSync(workRoot, { recursive: true, force: true });

console.log('\n=== SUMMARY ===');
console.log(JSON.stringify(summary, null, 2));
process.exit(first?.status === 'completed' ? 0 : 1);
