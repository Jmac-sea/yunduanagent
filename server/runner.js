/**
 * Agent 执行器（Runner）
 *
 * 一轮 run 的生命周期：
 *   入队 → 开始 → spawn CLI → 逐行解析成归一化事件 → 结束 → 快照 diff → 汇总
 *
 * 本模块是「状态机 + 进程管理」，对外暴露 startRun / cancelRun / 查询。
 * M2 只实现单轮执行；会话锁、全局并发队列、超时在 M3 补全，但结构上已按
 * 「一次 start 一个 run」设计，M3 在 startRun 前面加队列即可。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { EVENT, RUN_STATUS } from '../shared/events.js';
import * as sessions from './sessions.js';
import * as stream from './stream.js';
import { snapshot, diff } from './snapshot.js';
import { classifyError, tailLines } from './errors.js';
import { INTERNAL_EVENT } from './adapters/types.js';
import * as claude from './adapters/claude.js';

/** 按 provider 取适配器；M2 只有 claude-code */
const adapters = { 'claude-code': claude };

export function getAdapter(provider = config.agentProvider) {
  const adapter = adapters[provider];
  if (!adapter) throw new Error(`未知的 Agent provider：${provider}`);
  return adapter;
}

/** 会话工作目录（M2 只建目录，M4 再加文件 API） */
export function workspaceDir(sessionId) {
  return path.join(config.workspaceRoot, sessionId);
}

export function ensureWorkspace(sessionId) {
  const dir = workspaceDir(sessionId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 内存中的活跃 run：sessionId → { runId, child, cancelRequested } */
const active = new Map();

/** 发布事件（统一走 stream.publish → 落库拿 seq → 广播） */
function emit(ctx, type, payload = {}) {
  return stream.publish({ sessionId: ctx.sessionId, runId: ctx.runId, type, payload });
}

/** run 终态 → session.status（agents/03-database.md §2） */
export function deriveSessionStatus(runStatus) {
  switch (runStatus) {
    case RUN_STATUS.COMPLETED:
    case RUN_STATUS.CANCELLED:
      return 'idle';
    case RUN_STATUS.FAILED:
    case RUN_STATUS.TIMEOUT:
      return 'error';
    case RUN_STATUS.INTERRUPTED:
      return 'interrupted';
    default:
      return 'running';
  }
}

/**
 * 构造一轮执行的上下文。所有可变状态集中在这里，便于测试。
 */
function createContext({ run, session, prompt, useResume }) {
  return {
    run,
    runId: run.id,
    session,
    sessionId: session.id,
    adapter: getAdapter(session.cli_provider),
    prompt,
    useResume,
    cwd: ensureWorkspace(session.id),
    child: null,
    stderr: '',
    buffered: '',
    textParts: [],
    result: null,
    sessionFound: false,
    before: new Map(),
    startedAt: Date.now(),
    finalized: false,
  };
}

/**
 * 处理一行 stdout。
 * 内部信号（session_init）不落库，只标记会话可续接；其余直接发布。
 */
function handleLine(ctx, line) {
  let events;
  try {
    events = ctx.adapter.parseLine(line);
  } catch (err) {
    // 适配器解析失败不能中断整轮
    console.error('[runner] parseLine error:', err?.message);
    return;
  }

  for (const event of events) {
    if (event.type === INTERNAL_EVENT.SESSION_INIT) {
      if (!ctx.sessionFound) {
        ctx.sessionFound = true;
        sessions.updateSession(ctx.sessionId, {
          cli_session_ready: true,
          cli_session_id: event.sessionId || ctx.session.cli_session_id,
        });
      }
      continue;
    }

    if (event.type === EVENT.TEXT) ctx.textParts.push(event.text);
    // 结果事件里的耗时与用量是本轮 run 的权威统计
    if (event.type === EVENT.RESULT) ctx.result = event;
    emit(ctx, event.type, event);
  }
}

/** 按行切分 stdout 缓冲 */
function consumeStdout(ctx, chunk) {
  ctx.buffered += chunk;
  let index;
  while ((index = ctx.buffered.indexOf('\n')) >= 0) {
    const line = ctx.buffered.slice(0, index);
    ctx.buffered = ctx.buffered.slice(index + 1);
    if (line.trim()) handleLine(ctx, line);
  }
}

/**
 * 收尾：assistant 消息、快照 diff、run/session 状态、成果事件、释放活跃标记。
 *
 * @param {object} ctx
 * @param {{ status:string, exitCode?:number|null, error?:string, usage?:object }} outcome
 * @returns {object|null} 最终的 run 记录
 */
function finalize(ctx, outcome) {
  if (ctx.finalized) return sessions.getRun(ctx.runId);
  ctx.finalized = true;

  const finishedAt = Date.now();

  try {
    // 1) 快照 diff：本轮改了哪些文件（覆盖 Bash 等间接产物）
    const changedFiles = diff(ctx.before, snapshot(ctx.cwd));

    // 2) assistant 消息：本轮说过话就留档，中断时也能看到已产出的部分
    const text = ctx.textParts.join('').trim();
    if (text) {
      sessions.addMessage({
        sessionId: ctx.sessionId,
        role: 'assistant',
        content: text,
        runId: ctx.runId,
      });
    }

    // 3) run 记录：优先用 CLI result 里的真实用量，没有就用实际墙钟耗时
    const usage =
      outcome.usage ??
      (ctx.result
        ? {
            durationMs: ctx.result.durationMs ?? finishedAt - ctx.startedAt,
            inputTokens: ctx.result.inputTokens,
            outputTokens: ctx.result.outputTokens,
            costUsd: ctx.result.costUsd,
          }
        : { durationMs: finishedAt - ctx.startedAt });
    sessions.updateRun(ctx.runId, {
      status: outcome.status,
      exit_code: outcome.exitCode ?? null,
      error: outcome.error ?? null,
      changed_files: changedFiles,
      usage,
      finished_at: finishedAt,
    });

    // 4) 会话派生态
    sessions.updateSession(ctx.sessionId, { status: deriveSessionStatus(outcome.status) });

    // 5) 对外事件：成果清单 + 状态
    if (changedFiles.length > 0) {
      emit(ctx, EVENT.FILE_CHANGE, {
        paths: changedFiles.map((item) => item.path),
        changed: changedFiles,
        final: true,
      });
    }
    emit(ctx, EVENT.RUN_STATUS, { status: outcome.status, runId: ctx.runId });

    return sessions.getRun(ctx.runId);
  } finally {
    active.delete(ctx.sessionId);
  }
}

/** 把异常转成可见错误事件并结束 run */
function failWith(ctx, err) {
  const classified = classifyError(String(err?.message || err), '');
  emit(ctx, EVENT.ERROR, { code: classified.code, message: classified.message });
  return finalize(ctx, { status: RUN_STATUS.FAILED, error: classified.message });
}

/**
 * 跨平台解析可执行文件：
 * - 指向 .js/.mjs/.cjs 时用当前 node 运行（fake CLI 与脚本化 CLI）
 * - Windows 的 .cmd/.bat 需要经过 cmd.exe
 */
function resolveExecutable(bin) {
  if (/\.(mjs|cjs|js)$/i.test(bin)) {
    return { cmd: process.execPath, args: [bin] };
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', bin] };
  }
  return { cmd: bin, args: [] };
}

/**
 * spawn 一次 CLI 并等它退出。
 *
 * @returns {Promise<{ code:number|null, cancelled:boolean, spawnError?:Error }>}
 */
function spawnAndWait(ctx) {
  return new Promise((resolve) => {
    const spec = ctx.adapter.buildCommand({
      prompt: ctx.prompt,
      sessionId: ctx.session.cli_session_id,
      resume: ctx.useResume,
      model: config.model.name,
      bin: config.cliBin,
      protocol: config.model.protocol,
      baseUrl: config.model.baseUrl,
      apiKey: config.model.apiKey,
      proxyPort: config.proxyPort,
    });

    const exe = resolveExecutable(spec.cmd);
    let child;
    try {
      child = spawn(exe.cmd, [...exe.args, ...spec.args], {
        cwd: ctx.cwd,
        env: { ...process.env, ...spec.env },
        // 独立进程组：取消时可以整组杀掉（Windows 无进程组语义）
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      resolve({ code: null, cancelled: false, spawnError: err });
      return;
    }

    ctx.child = child;
    const entry = active.get(ctx.sessionId);
    if (entry) entry.child = child;
    sessions.updateRun(ctx.runId, { pid: child.pid ?? null });

    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => consumeStdout(ctx, chunk));

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      ctx.stderr = `${ctx.stderr}${chunk}`.slice(-64 * 1024); // 只留尾部
    });

    child.on('error', (err) => done({ code: null, cancelled: false, spawnError: err }));

    child.on('close', (code) => {
      // 刷掉最后一行没有换行的输出
      if (ctx.buffered.trim()) handleLine(ctx, ctx.buffered);
      ctx.buffered = '';
      done({ code, cancelled: Boolean(active.get(ctx.sessionId)?.cancelRequested) });
    });
  });
}

/** 新的 CLI 会话 id（重建上下文时用） */
function newSessionId() {
  return globalThis.crypto.randomUUID();
}

/**
 * 写一条系统提示（前端按 role=system 渲染，不进事件流）
 */
function systemNotice(sessionId, content) {
  sessions.addMessage({ sessionId, role: 'system', content });
}

/**
 * 执行一轮 run（含 --resume 失败的一次重建）。
 *
 * @param {string} runId
 * @param {string} prompt
 * @param {{ resumeFallback?: boolean }} [options]
 * @returns {Promise<object|null>} 最终 run 记录
 */
export async function startRun(runId, prompt, options = {}) {
  const run = sessions.getRun(runId);
  if (!run) throw new Error(`run 不存在：${runId}`);

  const session = sessions.getSession(run.session_id);
  if (!session) throw new Error(`会话不存在：${run.session_id}`);

  const ctx = createContext({
    run,
    session,
    prompt,
    // 重建上下文时强制走首轮（新 session-id）
    useResume: Boolean(session.cli_session_ready) && !options.resumeFallback,
  });

  active.set(session.id, { runId: run.id, ctx, child: null, cancelRequested: false });

  try {
    ctx.before = snapshot(ctx.cwd);
    sessions.updateSession(session.id, { status: 'running' });
    sessions.updateRun(run.id, { status: RUN_STATUS.RUNNING, started_at: ctx.startedAt });
    emit(ctx, EVENT.RUN_STATUS, { status: RUN_STATUS.RUNNING, runId: run.id });

    const result = await spawnAndWait(ctx);

    if (result.spawnError) {
      emit(ctx, EVENT.ERROR, {
        code: 'CLI_EXIT',
        message: `无法启动 Agent CLI：${result.spawnError.message}`,
      });
      return finalize(ctx, { status: RUN_STATUS.FAILED, error: result.spawnError.message });
    }

    if (result.cancelled) {
      // 主动停止不是错误：只推 run_status(cancelled)
      return finalize(ctx, { status: RUN_STATUS.CANCELLED, exitCode: result.code });
    }

    if (result.code === 0) {
      return finalize(ctx, { status: RUN_STATUS.COMPLETED, exitCode: 0 });
    }

    // --resume 的会话不存在：本地故障、未产生上游调用，允许重建一次
    if (ctx.useResume && ctx.adapter.isResumeError(ctx.stderr)) {
      sessions.updateSession(session.id, {
        cli_session_ready: false,
        cli_session_id: newSessionId(),
      });
      systemNotice(session.id, '上下文已重建：之前的 CLI 会话已失效，正在以新会话重跑本轮。');
      return startRun(runId, prompt, { resumeFallback: true });
    }

    const classified = classifyError(ctx.stderr, '');
    emit(ctx, EVENT.ERROR, {
      code: classified.code,
      message: classified.message,
      stderrTail: tailLines(ctx.stderr, 50),
    });
    return finalize(ctx, {
      status: RUN_STATUS.FAILED,
      exitCode: result.code,
      error: classified.message,
    });
  } catch (err) {
    return failWith(ctx, err);
  }
}

/**
 * 取消当前活跃 run（M2 提供进程级实现，路由在 M3 接）
 * @param {string} sessionId
 * @returns {boolean} 是否找到并终止了进程
 */
export function cancelRun(sessionId) {
  const entry = active.get(sessionId);
  if (!entry?.child) return false;
  entry.cancelRequested = true;
  killTree(entry.child);
  return true;
}

/** 杀掉子进程（连带进程组），3 秒后补 SIGKILL */
export function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32') child.kill('SIGTERM');
    else process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      /* 已退出 */
    }
  }

  const timer = setTimeout(() => {
    try {
      if (process.platform === 'win32') child.kill('SIGKILL');
      else process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* 已退出 */
    }
  }, 3000);
  timer.unref?.();
}

/** 是否有活跃 run（M3 会话锁用） */
export function hasActiveRun(sessionId) {
  return active.has(sessionId);
}

/** 活跃 run 数（M3 全局并发用，health 也用） */
export function activeCount() {
  return active.size;
}

/** 清空活跃表（仅测试用） */
export function resetActive() {
  active.clear();
  queue.length = 0;
}

/* -------------------------------------------------------- 对外调度接口（M3 契约） */

/**
 * 等待队列：run 在等待全局并发名额。
 * @type {Array<{ sessionId:string, runId:string }>}
 */
const queue = [];

/** 运行中的 run 数（受 MAX_CONCURRENT_RUNS 限制） */
let runningCount = 0;

/**
 * 取本轮要发给 CLI 的用户消息。
 * 路由先写了 user message 再建 run，所以这里直接读最后一条。
 *
 * @param {string} sessionId
 * @returns {string}
 */
function lastUserPrompt(sessionId) {
  const messages = sessions.listMessages(sessionId);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') return messages[i].content;
  }
  return '';
}

/**
 * 入队执行（M3 路由的调用点）。
 *
 * - 同会话已有活跃 run：直接拒绝，避免数据库唯一索引报错（路由层已先拦一次，这里是最后防线）
 * - 全局并发未满：立即开始
 * - 已满：保持 queued，推一条 run_status(queued, position) 让前端显示「排队中（第 n 位）」
 *
 * @param {string} sessionId
 * @param {string} runId
 * @returns {{ started:boolean, position?:number }}
 */
export function enqueue(sessionId, runId) {
  if (active.has(sessionId)) {
    const err = new Error('该会话已有任务在执行');
    err.code = 'RUN_ACTIVE';
    throw err;
  }

  const prompt = lastUserPrompt(sessionId);
  if (!prompt) {
    const err = new Error('没有可执行的用户消息');
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const job = { sessionId, runId, prompt };

  if (runningCount >= config.maxConcurrentRuns) {
    queue.push(job);
    // 占位，防止同一会话重复入队
    active.set(sessionId, { runId, child: null, cancelRequested: false, queued: true });
    stream.publish({
      sessionId,
      runId,
      type: EVENT.RUN_STATUS,
      payload: { status: RUN_STATUS.QUEUED, position: queue.length },
    });
    return { started: false, position: queue.length };
  }

  void execute(job);
  return { started: true };
}

/**
 * 执行一个已占位/已入队的 job，结束后调度队列里的下一个。
 * @param {{ sessionId:string, runId:string, prompt:string }} job
 */
async function execute(job) {
  runningCount += 1;
  try {
    await startRun(job.runId, job.prompt);
  } catch (error) {
    // startRun 内部已把错误落成事件；这里只兜底日志，绝不让 rejection 逃逸
    console.error('[runner] run failed unexpectedly:', error?.message);
  } finally {
    runningCount -= 1;
    const next = queue.shift();
    // 排队位置变了，刷新剩余等待者的位置
    queue.forEach((item, index) => {
      stream.publish({
        sessionId: item.sessionId,
        runId: item.runId,
        type: EVENT.RUN_STATUS,
        payload: { status: RUN_STATUS.QUEUED, position: index + 1 },
      });
    });
    if (next) void execute(next);
  }
}

/** 取消当前会话的 run（路由契约：返回 boolean） */
export function cancel(sessionId) {
  return cancelRun(sessionId);
}

/** 会话是否正在执行（路由契约） */
export function isRunning(sessionId) {
  return Boolean(active.get(sessionId)?.child);
}

/** 当前排队中的数量（health 展示用） */
export function queuedCount() {
  return queue.length;
}
