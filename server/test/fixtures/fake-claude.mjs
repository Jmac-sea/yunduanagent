#!/usr/bin/env node
/**
 * Fake Claude Code CLI（测试专用）
 *
 * 按 FAKE_SCENARIO 输出预置的 stream-json 行，行为尽量贴近真实 CLI 的形状：
 * 第一行永远是 system/init，最后一行是 result，中间按场景不同。
 *
 * 关键点：它必须真的创建文件，这样 runner 的「快照 diff」才能被真正验证。
 *
 * 环境变量：
 *   FAKE_SCENARIO  ok | slow | auth-error | rate-limit | resume-error | crash | garbage
 *   FAKE_DELAY_MS  每行之间的间隔（slow 场景默认 200ms）
 *   FAKE_MARKER    内容写入 hello.txt 的标记，便于断言本轮确实动手了
 */
import fs from 'node:fs';

const scenario = process.env.FAKE_SCENARIO || 'ok';
const delayMs = Number.parseInt(process.env.FAKE_DELAY_MS || (scenario === 'slow' ? '200' : '0'), 10);
const marker = process.env.FAKE_MARKER || 'hello from fake claude';

// 从 argv 里还原出 session id，让 --resume 回显和真实 CLI 一致
const argv = process.argv.slice(2);
const sessionFlag = argv.indexOf('--session-id') >= 0 ? '--session-id' : '--resume';
const sessionId = argv[argv.indexOf(sessionFlag) + 1] || 'fake-session-id';

const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 每行之间可插入延迟，用于取消/超时场景 */
async function line(obj) {
  out(obj);
  if (delayMs > 0) await sleep(delayMs);
}

const assistant = (content) => ({ type: 'assistant', message: { role: 'assistant', content } });

async function run() {
  await line({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
    cwd: process.cwd(),
    model: 'fake-model',
  });

  switch (scenario) {
    case 'ok': {
      await line(assistant([{ type: 'thinking', thinking: '先写一个文件，再确认它存在' }]));

      const writeInput = { file_path: 'hello.txt', content: `${marker}\n` };
      await line(assistant([{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: writeInput }]));
      fs.writeFileSync('hello.txt', `${marker}\n`);
      await line({
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'File created successfully' }],
        },
      });

      await line(assistant([{ type: 'text', text: '已创建 ' }, { type: 'text', text: 'hello.txt。' }]));
      await line({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: '',
        duration_ms: 42,
        usage: { input_tokens: 100, output_tokens: 20 },
        total_cost_usd: 0.0012,
      });
      return 0;
    }

    case 'slow': {
      for (let i = 0; i < 100; i += 1) {
        await line(assistant([{ type: 'text', text: `tick ${i}` }]));
      }
      return 0;
    }

    case 'auth-error': {
      process.stderr.write(
        'API Error: 401 {"error":{"message":"invalid api key","type":"authentication_error"}}\n',
      );
      return 1;
    }

    case 'rate-limit': {
      process.stderr.write('API Error: 429 rate limit exceeded, please retry later\n');
      return 1;
    }

    case 'resume-error': {
      // 只在 --resume 时报错；首轮（重建后）应能成功
      if (argv.includes('--resume')) {
        process.stderr.write('No conversation found with session ID: ' + sessionId + '\n');
        return 1;
      }
      await line(assistant([{ type: 'text', text: '上下文已重建，任务继续。' }]));
      await line({ type: 'result', subtype: 'success', is_error: false, result: '', duration_ms: 10 });
      return 0;
    }

    case 'crash': {
      process.stderr.write('Segmentation fault (simulated)\nsecond line of stderr\n');
      return 7;
    }

    case 'garbage': {
      process.stdout.write('Warning: this is not JSON at all\n');
      process.stdout.write('{"broken": \n');
      await line(assistant([{ type: 'text', text: '仍然工作' }]));
      await line({ type: 'result', subtype: 'success', is_error: false, result: '', duration_ms: 5 });
      return 0;
    }

    default: {
      process.stderr.write(`未知 FAKE_SCENARIO: ${scenario}\n`);
      return 2;
    }
  }
}

run()
  .then((code) => process.exit(code))
  .catch((err) => {
    process.stderr.write(`fake-claude failed: ${err?.stack || err}\n`);
    process.exit(1);
  });
