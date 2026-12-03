import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  openDatabase,
  closeDatabase,
  migrate,
  schemaVersion,
} from '../db.js';
import {
  createSession,
  getSession,
  listSessions,
  updateSession,
  deleteSession,
  addMessage,
  listMessages,
  createRun,
  getRun,
  listRuns,
  getActiveRun,
  updateRun,
  appendEvent,
  listEventsAfter,
  lastSeq,
} from '../sessions.js';
import { recoverOnStartup } from '../recovery.js';

let tmpDir;
let dbPath;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-db-'));
  dbPath = path.join(tmpDir, 'test.db');
  closeDatabase();
  openDatabase(dbPath);
});

afterEach(() => {
  closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('T-DB-INIT 迁移与表结构', () => {
  it('迁移后 schema 版本为 1', () => {
    expect(schemaVersion()).toBe(1);
  });

  it('四张业务表都存在', () => {
    const db = openDatabase(dbPath);
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => r.name);
    for (const table of ['sessions', 'messages', 'runs', 'events', 'schema_migrations']) {
      expect(names).toContain(table);
    }
  });

  it('迁移幂等：重复执行不报错、不重复记录', () => {
    const db = openDatabase(dbPath);
    expect(() => migrate(db)).not.toThrow();
    expect(() => migrate(db)).not.toThrow();

    const rows = db.prepare('SELECT version FROM schema_migrations').all();
    expect(rows).toHaveLength(1);
    expect(rows[0].version).toBe(1);
  });

  it('WAL 与外键约束已启用', () => {
    const db = openDatabase(dbPath);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('唯一活跃 run 索引阻止同会话两个活跃 run', () => {
    const session = createSession({ title: '并发测试' });
    createRun({ sessionId: session.id });

    // 第二个 queued/running run 应被唯一索引拒绝
    expect(() => createRun({ sessionId: session.id })).toThrow();
  });

  it('终态 run 不占用唯一索引', () => {
    const session = createSession({ title: '终态测试' });
    const run1 = createRun({ sessionId: session.id });
    updateRun(run1.id, { status: 'completed', finished_at: Date.now() });

    // 前一个已结束，允许再建
    expect(() => createRun({ sessionId: session.id })).not.toThrow();
  });
});

describe('T-DB-CASCADE 级联删除', () => {
  it('删除会话时级联清理 messages / runs / events', () => {
    const db = openDatabase(dbPath);
    const session = createSession({ title: '级联' });
    const run = createRun({ sessionId: session.id });

    addMessage({ sessionId: session.id, role: 'user', content: '你好' });
    addMessage({ sessionId: session.id, role: 'assistant', content: '在' });
    appendEvent({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'x' } });

    expect(listMessages(session.id)).toHaveLength(2);
    expect(listRuns(session.id)).toHaveLength(1);

    expect(deleteSession(session.id)).toBe(true);

    const countOf = (table) =>
      db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE session_id = ?`).get(session.id).c;

    expect(countOf('messages')).toBe(0);
    expect(countOf('runs')).toBe(0);
    expect(countOf('events')).toBe(0);
  });

  it('删除不存在的会话返回 false', () => {
    expect(deleteSession('not-exist')).toBe(false);
  });
});

describe('会话 CRUD', () => {
  it('创建会话带默认状态与 CLI 会话 id', () => {
    const session = createSession({ title: '我的会话' });
    expect(session.title).toBe('我的会话');
    expect(session.status).toBe('idle');
    expect(session.cli_session_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.cli_session_ready).toBe(false);
    expect(session.archived).toBe(false);
  });

  it('空标题回退为占位标题', () => {
    expect(createSession({ title: '   ' }).title).toBe('新会话');
  });

  it('列表按更新时间倒序', () => {
    const a = createSession({ title: 'A' });
    const b = createSession({ title: 'B' });
    updateSession(a.id, { title: 'A2' });
    const list = listSessions();
    expect(list[0].id).toBe(a.id);
    expect(list[1].id).toBe(b.id);
  });

  it('归档后不再出现在默认列表', () => {
    const session = createSession({ title: '归档' });
    updateSession(session.id, { archived: true });
    expect(listSessions()).toHaveLength(0);
    expect(listSessions({ archived: true })).toHaveLength(1);
  });

  it('更新不存在的会话不抛错', () => {
    expect(() => updateSession('nope', { title: 'x' })).not.toThrow();
  });
});

describe('消息与事件', () => {
  it('消息 attachments 以 JSON 往返', () => {
    const session = createSession({ title: '附件' });
    const attachments = [{ name: 'a.csv', path: 'uploads/a.csv', size: 12 }];
    const msg = addMessage({
      sessionId: session.id,
      role: 'user',
      content: '看这个',
      attachments,
    });
    expect(msg.attachments).toEqual(attachments);
    expect(listMessages(session.id)[0].attachments).toEqual(attachments);
  });

  it('事件 seq 自增且可按 after 补发', () => {
    const session = createSession({ title: '事件' });
    const run = createRun({ sessionId: session.id });

    const e1 = appendEvent({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'a' } });
    const e2 = appendEvent({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'b' } });
    const e3 = appendEvent({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'c' } });

    expect(e2.seq).toBe(e1.seq + 1);
    expect(e3.seq).toBe(e2.seq + 1);

    const after = listEventsAfter(session.id, e1.seq);
    expect(after).toHaveLength(2);
    expect(after.map((e) => JSON.parse(e.payload).text)).toEqual(['b', 'c']);

    expect(lastSeq(session.id)).toBe(e3.seq);
  });

  it('事件 payload 自动带 ts', () => {
    const session = createSession({ title: 'ts' });
    const run = createRun({ sessionId: session.id });
    const e = appendEvent({ sessionId: session.id, runId: run.id, type: 'text', payload: { text: 'x' } });
    expect(typeof JSON.parse(e.payload).ts).toBe('number');
  });
});

describe('run 状态', () => {
  it('getActiveRun 只返回非终态', () => {
    const session = createSession({ title: '活跃' });
    const run = createRun({ sessionId: session.id });
    expect(getActiveRun(session.id)?.id).toBe(run.id);

    updateRun(run.id, { status: 'completed', finished_at: Date.now() });
    expect(getActiveRun(session.id)).toBeNull();
  });

  it('changed_files 与 usage 以 JSON 往返', () => {
    const session = createSession({ title: 'json' });
    const run = createRun({ sessionId: session.id });
    const changed = [{ path: 'a.js', change: 'added', size: 10 }];
    const usage = { durationMs: 100, inputTokens: 5, outputTokens: 2, costUsd: 0.01 };

    updateRun(run.id, { changed_files: changed, usage });

    const fresh = getRun(run.id);
    expect(fresh.changed_files).toEqual(changed);
    expect(fresh.usage).toEqual(usage);
  });
});

describe('T-RECOVERY 启动回收', () => {
  it('running/queued 变 interrupted，会话写 system 消息', () => {
    const session = createSession({ title: '重启' });
    const run = createRun({ sessionId: session.id });
    updateRun(run.id, { status: 'running', started_at: Date.now() });
    updateSession(session.id, { status: 'running' });

    const result = recoverOnStartup();
    expect(result.runs).toBe(1);
    expect(result.sessions).toBe(1);

    expect(getRun(run.id).status).toBe('interrupted');
    expect(getSession(session.id).status).toBe('interrupted');

    const systemMessages = listMessages(session.id).filter((m) => m.role === 'system');
    expect(systemMessages).toHaveLength(1);
    expect(systemMessages[0].content).toContain('重启');
  });

  it('没有残留时返回 0 且不写消息', () => {
    const session = createSession({ title: '干净' });
    const result = recoverOnStartup();
    expect(result).toEqual({ runs: 0, sessions: 0 });
    expect(listMessages(session.id)).toHaveLength(0);
  });

  it('已完成的 run 不被改动', () => {
    const session = createSession({ title: '已完成' });
    const run = createRun({ sessionId: session.id });
    updateRun(run.id, { status: 'completed', finished_at: Date.now() });

    recoverOnStartup();
    expect(getRun(run.id).status).toBe('completed');
  });
});
