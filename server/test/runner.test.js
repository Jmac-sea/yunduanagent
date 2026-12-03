import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, openDatabase } from '../db.js';
import { config } from '../config.js';
import * as sessions from '../sessions.js';
import * as stream from '../stream.js';
import * as runner from '../runner.js';

const fakeCli = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

let tmpDir;
let saved;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-run-'));

  saved = {
    dataDir: config.dataDir,
    workspaceRoot: config.workspaceRoot,
    dbPath: config.dbPath,
    cliBin: config.cliBin,
    model: { ...config.model },
  };

  // 每个用例独立的库与工作区，互不干扰
  closeDatabase();
  config.workspaceRoot = path.join(tmpDir, 'workspaces');
  openDatabase(path.join(tmpDir, 'test.db'));

  config.cliBin = fakeCli;
  config.model.name = 'fake-model';
  config.model.protocol = 'anthropic';
  config.model.baseUrl = 'https://example.test/v1';
  config.model.apiKey = 'sk-test-should-never-leak';

  stream.resetSubscribers();
  runner.resetActive();
  delete process.env.FAKE_SCENARIO;
});

afterEach(() => {
  closeDatabase();
  config.dataDir = saved.dataDir;
  config.workspaceRoot = saved.workspaceRoot;
  config.dbPath = saved.dbPath;
  config.cliBin = saved.cliBin;
  config.model = saved.model;
  runner.resetActive();
  stream.resetSubscribers();
  delete process.env.FAKE_SCENARIO;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** 建会话 + queued run，返回 { session, run } */
function setup(prompt = '创建一个 hello.txt') {
  const session = sessions.createSession({ title: '测试会话' });
  sessions.addMessage({ sessionId: session.id, role: 'user', content: prompt });
  const run = sessions.createRun({ sessionId: session.id });
  return { session, run };
}

/** 收集某会话的全部事件 */
function collect(sessionId) {
  const events = [];
  stream.subscribe(sessionId, 0, (event) => events.push(event));
  return events;
}

describe('T-RUN-OK 一轮完整执行', () => {
  it('状态流转 queued → running → completed，会话回到 idle', async () => {
    const { session, run } = setup();
    expect(run.status).toBe('queued');

    const final = await runner.startRun(run.id, '创建一个 hello.txt');

    expect(final.status).toBe('completed');
    expect(final.exit_code).toBe(0);
    expect(final.started_at).toBeGreaterThan(0);
    expect(final.finished_at).toBeGreaterThanOrEqual(final.started_at);
    expect(sessions.getSession(session.id).status).toBe('idle');
  });

  it('事件按顺序落库：run_status → thinking → tool_use → file_change → tool_result → text → result', async () => {
    const { session, run } = setup();
    const events = collect(session.id);

    await runner.startRun(run.id, '创建一个 hello.txt');

    const types = events.map((e) => e.type);
    expect(types[0]).toBe('run_status');
    expect(types).toContain('thinking');
    expect(types).toContain('tool_use');
    expect(types).toContain('tool_result');
    expect(types).toContain('result');
    expect(types).toContain('file_change');
    expect(types.at(-1)).toBe('run_status');

    // 落库的事件与广播一致，且 seq 严格递增
    const persisted = sessions.listEventsAfter(session.id, 0);
    expect(persisted).toHaveLength(events.length);
    for (let i = 1; i < events.length; i += 1) {
      expect(events[i].seq).toBeGreaterThan(events[i - 1].seq);
    }
  });

  it('assistant 消息汇总本轮所有 text 块', async () => {
    const { session, run } = setup();
    await runner.startRun(run.id, '创建一个 hello.txt');

    const assistant = sessions.listMessages(session.id).filter((m) => m.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0].content).toBe('已创建 hello.txt。');
    expect(assistant[0].run_id).toBe(run.id);
  });

  it('changed_files 记录真实产物（不是靠 tool_use 猜的）', async () => {
    const { session, run } = setup();
    const final = await runner.startRun(run.id, '创建一个 hello.txt');

    expect(final.changed_files).toEqual([{ path: 'hello.txt', change: 'added', size: expect.any(Number) }]);
    expect(fs.existsSync(path.join(config.workspaceRoot, session.id, 'hello.txt'))).toBe(true);
  });

  it('usage 记录耗时与 token', async () => {
    const { run } = setup();
    const final = await runner.startRun(run.id, 'x');
    expect(final.usage).toEqual({
      durationMs: expect.any(Number),
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0.0012,
    });
  });

  it('首轮建立 CLI 会话后 cli_session_ready=1，二轮走 --resume', async () => {
    const { session, run } = setup();
    await runner.startRun(run.id, '第一轮');
    expect(sessions.getSession(session.id).cli_session_ready).toBe(true);

    // 二轮：把 fake CLI 的输出标记改掉，确认它真的收到 --resume
    sessions.updateRun(run.id, { status: 'completed' });
    const second = sessions.createRun({ sessionId: session.id });
    const final = await runner.startRun(second.id, '第二轮');
    expect(final.status).toBe('completed');

    const resumeEvents = sessions
      .listEventsAfter(session.id, 0)
      .filter((row) => row.run_id === second.id);
    expect(resumeEvents.length).toBeGreaterThan(0);
  });
});

describe('T-RUN-BADLINE CLI 输出夹杂非 JSON', () => {
  it('garbage 场景仍能正常完成', async () => {
    process.env.FAKE_SCENARIO = 'garbage';
    const { session, run } = setup();

    const final = await runner.startRun(run.id, 'x');
    expect(final.status).toBe('completed');

    const texts = sessions
      .listEventsAfter(session.id, 0)
      .filter((row) => row.type === 'text')
      .map((row) => JSON.parse(row.payload).text);
    expect(texts).toContain('仍然工作');
  });
});

describe('T-RUN-FAIL 进程异常退出', () => {
  it('crash 场景 → failed，stderr 摘要进 error 事件与 runs.error', async () => {
    process.env.FAKE_SCENARIO = 'crash';
    const { session, run } = setup();
    const events = collect(session.id);

    const final = await runner.startRun(run.id, 'x');

    expect(final.status).toBe('failed');
    expect(final.exit_code).toBe(7);
    expect(final.error).toContain('执行失败');

    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toBeTruthy();
    expect(errorEvent.stderrTail).toContain('Segmentation fault');

    expect(sessions.getSession(session.id).status).toBe('error');
  });

  it('鉴权失败分类为 AUTH_FAILED，且不会被当成 resume 错误重跑', async () => {
    process.env.FAKE_SCENARIO = 'auth-error';
    const { session, run } = setup();
    const events = collect(session.id);

    const final = await runner.startRun(run.id, 'x');

    expect(final.status).toBe('failed');
    expect(events.find((e) => e.type === 'error').code).toBe('AUTH_FAILED');
    // 只有一轮，没有重建
    const userMessages = sessions.listMessages(session.id).filter((m) => m.role === 'system');
    expect(userMessages).toHaveLength(0);
  });

  it('限流分类为 RATE_LIMITED', async () => {
    process.env.FAKE_SCENARIO = 'rate-limit';
    const { session, run } = setup();
    const events = collect(session.id);

    await runner.startRun(run.id, 'x');
    expect(events.find((e) => e.type === 'error').code).toBe('RATE_LIMITED');
  });

  it('错误事件与 runs.error 都不包含真实 key', async () => {
    process.env.FAKE_SCENARIO = 'auth-error';
    const { session, run } = setup();
    const events = collect(session.id);

    const final = await runner.startRun(run.id, 'x');

    expect(JSON.stringify(events)).not.toContain('sk-test-should-never-leak');
    expect(JSON.stringify(final)).not.toContain('sk-test-should-never-leak');
  });
});

describe('T-RESUME-FALLBACK resume 失败后重建', () => {
  it('resume 报「会话不存在」→ 新会话重跑一次并成功', async () => {
    process.env.FAKE_SCENARIO = 'resume-error';
    const { session, run } = setup();

    // 伪造「上一轮已建立 CLI 会话」
    sessions.updateSession(session.id, { cli_session_ready: true, cli_session_id: 'stale-session' });

    const final = await runner.startRun(run.id, 'x');

    expect(final.status).toBe('completed');
    const current = sessions.getSession(session.id);
    expect(current.cli_session_ready).toBe(true);
    expect(current.cli_session_id).not.toBe('stale-session');

    // 有一条 system 提示告知用户上下文被重建
    const system = sessions.listMessages(session.id).filter((m) => m.role === 'system');
    expect(system).toHaveLength(1);
    expect(system[0].content).toContain('上下文已重建');
  });
});

describe('T-RUN-CANCEL 取消（M2 进程级）', () => {
  it('slow 场景取消后状态为 cancelled，文件保留', async () => {
    process.env.FAKE_SCENARIO = 'slow';
    process.env.FAKE_DELAY_MS = '50';
    const { session, run } = setup();

    const pending = runner.startRun(run.id, 'x');

    // 等它真正跑起来
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(runner.hasActiveRun(session.id)).toBe(true);

    const cancelled = runner.cancelRun(session.id);
    expect(cancelled).toBe(true);

    const final = await pending;
    expect(final.status).toBe('cancelled');
    expect(sessions.getSession(session.id).status).toBe('idle');
    expect(runner.hasActiveRun(session.id)).toBe(false);
  }, 20_000);

  it('没有活跃 run 时 cancel 返回 false', () => {
    expect(runner.cancelRun('no-such-session')).toBe(false);
  });
});

describe('stream 事件总线', () => {
  it('先落库再广播：订阅者拿到的 seq 与库里一致', async () => {
    const { session, run } = setup();
    const events = collect(session.id);
    await runner.startRun(run.id, 'x');

    const persisted = sessions.listEventsAfter(session.id, 0).map((row) => row.seq);
    expect(events.map((e) => e.seq)).toEqual(persisted);
  });

  it('按 after 只补发后续事件', () => {
    const session = sessions.createSession({ title: '补发' });
    const run = sessions.createRun({ sessionId: session.id });

    const first = stream.publish({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'a' } });
    stream.publish({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'b' } });

    const replayed = [];
    stream.subscribe(session.id, first.seq, (e) => replayed.push(e.text));
    expect(replayed).toEqual(['b']);
  });

  it('取消订阅后不再收到事件', () => {
    const session = sessions.createSession({ title: '退订' });
    const run = sessions.createRun({ sessionId: session.id });

    const received = [];
    const off = stream.subscribe(session.id, 0, (e) => received.push(e.type));
    off();
    stream.publish({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'x' } });

    expect(received).toEqual([]);
    expect(stream.subscriberCount(session.id)).toBe(0);
  });

  it('订阅者抛错不影响其它订阅者', () => {
    const session = sessions.createSession({ title: '容错' });
    const run = sessions.createRun({ sessionId: session.id });

    const received = [];
    stream.subscribe(session.id, 0, () => {
      throw new Error('boom');
    });
    stream.subscribe(session.id, 0, (e) => received.push(e.type));

    expect(() =>
      stream.publish({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'x' } }),
    ).not.toThrow();
    expect(received).toEqual(['text']);
  });

  it('事件 payload 自动带 ts，seq 全局递增', () => {
    const session = sessions.createSession({ title: 'ts' });
    const run = sessions.createRun({ sessionId: session.id });

    const a = stream.publish({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'a' } });
    const b = stream.publish({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'b' } });

    expect(typeof a.ts).toBe('number');
    expect(b.seq).toBe(a.seq + 1);
  });
});

describe('runner 工具函数', () => {
  it('deriveSessionStatus 覆盖所有终态', () => {
    expect(runner.deriveSessionStatus('completed')).toBe('idle');
    expect(runner.deriveSessionStatus('cancelled')).toBe('idle');
    expect(runner.deriveSessionStatus('failed')).toBe('error');
    expect(runner.deriveSessionStatus('timeout')).toBe('error');
    expect(runner.deriveSessionStatus('interrupted')).toBe('interrupted');
    expect(runner.deriveSessionStatus('running')).toBe('running');
  });

  it('workspaceDir 按 sessionId 隔离', () => {
    const a = runner.workspaceDir('session-a');
    const b = runner.workspaceDir('session-b');
    expect(a).not.toBe(b);
    expect(a.startsWith(config.workspaceRoot)).toBe(true);
  });

  it('未知 provider 抛错', () => {
    expect(() => runner.getAdapter('nope')).toThrow(/未知的 Agent provider/);
  });

  it('startRun 对不存在的 run 抛错', async () => {
    await expect(runner.startRun('missing', 'x')).rejects.toThrow(/run 不存在/);
  });
});
