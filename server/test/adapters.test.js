import { describe, it, expect } from 'vitest';
import { parseLine, buildCommand, isResumeError } from '../adapters/claude.js';
import { summarizeTool, truncateUtf8, MAX_EVENT_CONTENT } from '../../shared/events.js';
import { INTERNAL_EVENT } from '../adapters/types.js';

describe('T-ADAPTER-MAP 归一化事件映射', () => {
  it('system/init 转成内部 session_init 信号（不落库）', () => {
    const events = parseLine(
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'abc-123', model: 'm' }),
    );
    expect(events).toEqual([{ type: INTERNAL_EVENT.SESSION_INIT, sessionId: 'abc-123' }]);
  });

  it('其它 system 事件不下发', () => {
    expect(parseLine(JSON.stringify({ type: 'system', subtype: 'status' }))).toEqual([]);
  });

  it('thinking 块 → thinking 事件', () => {
    const events = parseLine(
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '想一想' }] } }),
    );
    expect(events).toEqual([{ type: 'thinking', text: '想一想' }]);
  });

  it('text 块 → text 事件，多个 text 块拆成多条', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] },
      }),
    );
    expect(events).toEqual([
      { type: 'text', text: 'a' },
      { type: 'text', text: 'b' },
    ]);
  });

  it('tool_use → tool_use 事件（含 summary）', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'ls -la\nsecond line' } }],
        },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'tool_use',
      toolId: 'toolu_9',
      name: 'Bash',
      summary: 'ls -la',
    });
  });

  it('Write 工具额外下发一条非终态 file_change', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'a/b.txt', content: 'x' } }],
        },
      }),
    );
    expect(events[0]).toMatchObject({ type: 'tool_use', summary: 'a/b.txt' });
    expect(events[1]).toEqual({ type: 'file_change', paths: ['a/b.txt'], final: false });
  });

  it('Read 不产生 file_change（只读不改）', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.txt' } }] },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('tool_use');
  });

  it('tool_result → tool_result 事件（保留错误标记）', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_9', is_error: true, content: '命令失败' },
          ],
        },
      }),
    );
    expect(events[0]).toMatchObject({ type: 'tool_result', toolId: 'toolu_9', isError: true });
    expect(events[0].content).toBe('命令失败');
  });

  it('tool_result 的 content 为 block 数组时拼成文本', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't',
              content: [{ type: 'text', text: '第一段' }, { type: 'text', text: '第二段' }],
            },
          ],
        },
      }),
    );
    expect(events[0].content).toBe('第一段\n第二段');
  });

  it('超长 tool_result 按字节截断并标记 truncated', () => {
    const big = 'x'.repeat(MAX_EVENT_CONTENT + 1000);
    const events = parseLine(
      JSON.stringify({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't', content: big }] },
      }),
    );
    expect(events[0].truncated).toBe(true);
    expect(events[0].content.length).toBeLessThan(big.length);
  });

  it('result 事件 → result（含耗时与 tokens）', () => {
    const events = parseLine(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        duration_ms: 1234,
        usage: { input_tokens: 11, output_tokens: 22 },
        total_cost_usd: 0.003,
      }),
    );
    expect(events).toEqual([
      { type: 'result', durationMs: 1234, inputTokens: 11, outputTokens: 22, costUsd: 0.003 },
    ]);
  });

  it('is_error 的 result 追加一条 error 事件', () => {
    const events = parseLine(
      JSON.stringify({ type: 'result', is_error: true, result: 'API Error: 401 invalid api key' }),
    );
    expect(events[0].type).toBe('result');
    expect(events[1]).toMatchObject({ type: 'error', code: 'CLI_RESULT_ERROR' });
    expect(events[1].message).toContain('401');
  });

  it('未知 type 忽略', () => {
    expect(parseLine(JSON.stringify({ type: 'mystery', foo: 1 }))).toEqual([]);
  });
});

describe('T-ADAPTER-BADLINE 非法行不抛错', () => {
  it.each([
    ['空行', ''],
    ['纯文本', 'Warning: something happened'],
    ['截断 JSON', '{"type":"assistant",'],
    ['JSON 数组', '[1,2,3]'],
    ['JSON null', 'null'],
    ['JSON 标量', '42'],
    ['console.log', 'console.log("hi")'],
  ])('%s 返回空数组而不是抛错', (_label, line) => {
    expect(() => parseLine(line)).not.toThrow();
    expect(parseLine(line)).toEqual([]);
  });

  it('content 不是数组时忽略该条消息', () => {
    expect(parseLine(JSON.stringify({ type: 'assistant', message: { content: 'string' } }))).toEqual([]);
    expect(parseLine(JSON.stringify({ type: 'assistant' }))).toEqual([]);
  });
});

describe('buildCommand 拼装', () => {
  const base = {
    prompt: '你好',
    sessionId: 'sid-1',
    model: 'linext-5.3-luna',
    bin: 'claude',
    protocol: 'anthropic',
    baseUrl: 'https://example.test/v1',
    apiKey: 'k-123',
    proxyPort: 8787,
  };

  it('首轮带 --session-id', () => {
    const { cmd, args } = buildCommand({ ...base, resume: false });
    expect(cmd).toBe('claude');
    expect(args).toContain('--session-id');
    expect(args).toContain('sid-1');
    expect(args).not.toContain('--resume');
  });

  it('就绪后只带 --resume', () => {
    const { args } = buildCommand({ ...base, resume: true });
    expect(args).toContain('--resume');
    expect(args).not.toContain('--session-id');
  });

  it('必备参数齐全（stream-json + verbose + skip-permissions）', () => {
    const { args } = buildCommand({ ...base, resume: false });
    expect(args.slice(0, 2)).toEqual(['-p', '你好']);
    expect(args).toEqual(expect.arrayContaining(['--output-format', 'stream-json', '--verbose']));
    expect(args).toContain('--dangerously-skip-permissions');
    expect(args).toEqual(expect.arrayContaining(['--model', 'linext-5.3-luna']));
  });

  it('anthropic 协议直连上游地址', () => {
    const { env } = buildCommand({ ...base, resume: false });
    expect(env.ANTHROPIC_BASE_URL).toBe('https://example.test/v1');
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe('k-123');
    expect(env.ANTHROPIC_MODEL).toBe('linext-5.3-luna');
  });

  it('openai 协议指向本地转换代理', () => {
    const { env } = buildCommand({ ...base, protocol: 'openai', resume: false });
    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:8787');
  });
});

describe('isResumeError 识别', () => {
  it.each([
    'No conversation found with session ID: abc',
    'Error: No conversation found',
    'Session abc not found',
  ])('识别为 resume 失败：%s', (text) => {
    expect(isResumeError(text)).toBe(true);
  });

  it.each([
    'API Error: 401 invalid api key',
    '429 rate limit',
    'Segmentation fault',
    '',
  ])('其它错误不误判：%s', (text) => {
    expect(isResumeError(text)).toBe(false);
  });
});

describe('summarizeTool 摘要规则', () => {
  it('Bash 取命令首行并截断', () => {
    expect(summarizeTool('Bash', { command: 'echo 1\necho 2' })).toBe('echo 1');
    expect(summarizeTool('Bash', { command: 'x'.repeat(200) })).toHaveLength(120);
  });

  it('文件类工具取路径，检索类取 pattern', () => {
    expect(summarizeTool('Write', { file_path: 'a.md' })).toBe('a.md');
    expect(summarizeTool('Edit', { path: 'b.md' })).toBe('b.md');
    expect(summarizeTool('Grep', { pattern: 'TODO' })).toBe('TODO');
    expect(summarizeTool('Glob', { pattern: '**/*.js' })).toBe('**/*.js');
  });

  it('未知工具回落为工具名', () => {
    expect(summarizeTool('CustomTool', {})).toBe('CustomTool');
  });
});

describe('truncateUtf8 字节级截断', () => {
  it('未超限原样返回', () => {
    expect(truncateUtf8('abc', 10)).toEqual({ text: 'abc', truncated: false });
  });

  it('不切断多字节字符', () => {
    const { text, truncated } = truncateUtf8('中文字符', 7); // 每个汉字 3 字节
    expect(truncated).toBe(true);
    // 7 字节落在第三个字的中间，回退到字符边界 → 两个字（6 字节）
    expect(text).toBe('中文');
    expect(new TextEncoder().encode(text).length).toBe(6);
  });

  it('精确落在字符边界时不回退', () => {
    expect(truncateUtf8('ab', 2)).toEqual({ text: 'ab', truncated: false });
  });
});
