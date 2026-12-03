/**
 * 会话、消息、run 与事件的数据访问。
 *
 * 设计：
 * - 全部同步 API（better-sqlite3），与单进程模型契合
 * - JSON 字段读写时统一 parse/stringify，对外返回对象
 * - 事务封装在需要的复合操作里（建会话、发消息、结束 run）
 */
import crypto from 'node:crypto';
import { getDb } from './db.js';
import { RUN_STATUS } from '../shared/events.js';

const now = () => Date.now();
const uuid = () => crypto.randomUUID();

/** 把行里的 JSON 字段解析出来 */
function parseSession(row) {
  if (!row) return null;
  return {
    ...row,
    archived: Boolean(row.archived),
    cli_session_ready: Boolean(row.cli_session_ready),
  };
}

function parseRun(row) {
  if (!row) return null;
  return {
    ...row,
    changed_files: row.changed_files ? JSON.parse(row.changed_files) : [],
    usage: row.usage ? JSON.parse(row.usage) : null,
  };
}

function parseMessage(row) {
  if (!row) return null;
  return {
    ...row,
    attachments: row.attachments ? JSON.parse(row.attachments) : [],
  };
}

/* ------------------------------------------------------------------ 会话 */

/**
 * 新建会话。同时生成 CLI 会话 id（首轮 --session-id 用）。
 * @param {{ title?: string, provider?: string }} input
 */
export function createSession({ title = '新会话', provider = 'claude-code' } = {}) {
  const db = getDb();
  const id = uuid();
  const ts = now();

  // 标题为空时给个占位，等首条消息再更新
  const safeTitle = (title || '').trim() || '新会话';

  db.prepare(
    `INSERT INTO sessions
       (id, title, status, cli_provider, cli_session_id, cli_session_ready, archived, created_at, updated_at)
     VALUES (?, ?, 'idle', ?, ?, 0, 0, ?, ?)`,
  ).run(id, safeTitle, provider, uuid(), ts, ts);

  return getSession(id);
}

export function getSession(id) {
  const row = getDb().prepare('SELECT * FROM sessions WHERE id = ?').get(id);
  return parseSession(row);
}

export function listSessions({ archived = false } = {}) {
  const rows = getDb()
    .prepare(
      `SELECT * FROM sessions
       WHERE archived = ?
       ORDER BY updated_at DESC`,
    )
    .all(archived ? 1 : 0);
  return rows.map(parseSession);
}

export function updateSession(id, patch) {
  const db = getDb();
  const fields = [];
  const values = [];

  if (patch.title !== undefined) {
    fields.push('title = ?');
    values.push(String(patch.title).slice(0, 200));
  }
  if (patch.status !== undefined) {
    fields.push('status = ?');
    values.push(patch.status);
  }
  if (patch.archived !== undefined) {
    fields.push('archived = ?');
    values.push(patch.archived ? 1 : 0);
  }
  if (patch.cli_session_id !== undefined) {
    fields.push('cli_session_id = ?');
    values.push(patch.cli_session_id);
  }
  if (patch.cli_session_ready !== undefined) {
    fields.push('cli_session_ready = ?');
    values.push(patch.cli_session_ready ? 1 : 0);
  }
  if (patch.last_preview !== undefined) {
    fields.push('last_preview = ?');
    values.push(patch.last_preview);
  }

  if (fields.length === 0) return getSession(id);

  fields.push('updated_at = ?');
  values.push(now(), id);

  db.prepare(`UPDATE sessions SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return getSession(id);
}

/** 删除会话：级联删除消息/run/事件由外键 ON DELETE CASCADE 完成 */
export function deleteSession(id) {
  const info = getDb().prepare('DELETE FROM sessions WHERE id = ?').run(id);
  return info.changes > 0;
}

/* ------------------------------------------------------------------ 消息 */

export function addMessage({ sessionId, role, content, runId = null, attachments = null }) {
  const db = getDb();
  const id = uuid();
  const ts = now();

  db.prepare(
    `INSERT INTO messages (id, session_id, run_id, role, content, attachments, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    sessionId,
    runId,
    role,
    content,
    attachments ? JSON.stringify(attachments) : null,
    ts,
  );

  db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(ts, sessionId);
  return parseMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
}

export function listMessages(sessionId) {
  const rows = getDb()
    .prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId);
  return rows.map(parseMessage);
}

/* -------------------------------------------------------------------- run */

export function createRun({ sessionId, status = RUN_STATUS.QUEUED }) {
  const db = getDb();
  const id = uuid();
  const ts = now();

  db.prepare(
    `INSERT INTO runs (id, session_id, status, created_at) VALUES (?, ?, ?, ?)`,
  ).run(id, sessionId, status, ts);

  return getRun(id);
}

export function getRun(id) {
  const row = getDb().prepare('SELECT * FROM runs WHERE id = ?').get(id);
  return parseRun(row);
}

export function listRuns(sessionId) {
  const rows = getDb()
    .prepare('SELECT * FROM runs WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId);
  return rows.map(parseRun);
}

/** 会话当前的活跃 run（queued 或 running） */
export function getActiveRun(sessionId) {
  const row = getDb()
    .prepare(
      `SELECT * FROM runs
       WHERE session_id = ? AND status IN ('queued','running')
       LIMIT 1`,
    )
    .get(sessionId);
  return parseRun(row);
}

export function updateRun(id, patch) {
  const db = getDb();
  const allowed = {
    status: 'status',
    pid: 'pid',
    exit_code: 'exit_code',
    error: 'error',
    changed_files: 'changed_files',
    usage: 'usage',
    started_at: 'started_at',
    finished_at: 'finished_at',
  };

  const fields = [];
  const values = [];
  for (const [key, column] of Object.entries(allowed)) {
    if (patch[key] === undefined) continue;
    fields.push(`${column} = ?`);
    const value = patch[key];
    if (key === 'changed_files' || key === 'usage') {
      values.push(value === null ? null : JSON.stringify(value));
    } else {
      values.push(value);
    }
  }
  if (fields.length === 0) return getRun(id);

  values.push(id);
  db.prepare(`UPDATE runs SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return getRun(id);
}

/* ------------------------------------------------------------------ 事件 */

/**
 * 追加事件并返回带 seq 的完整记录。
 * 先落库拿 seq 再广播，保证补发顺序与实时顺序一致。
 */
export function appendEvent({ sessionId, runId, type, payload }) {
  const db = getDb();
  const ts = now();

  const info = db
    .prepare(
      `INSERT INTO events (session_id, run_id, type, payload, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(sessionId, runId, type, JSON.stringify({ ...payload, ts: payload?.ts ?? ts }), ts);

  return db.prepare('SELECT * FROM events WHERE seq = ?').get(info.lastInsertRowid);
}

/** 补发：返回 seq 大于 after 的事件 */
export function listEventsAfter(sessionId, after = 0) {
  return getDb()
    .prepare(
      `SELECT * FROM events
       WHERE session_id = ? AND seq > ?
       ORDER BY seq ASC`,
    )
    .all(sessionId, after);
}

/** 某会话最后的事件序号 */
export function lastSeq(sessionId) {
  const row = getDb()
    .prepare('SELECT MAX(seq) AS seq FROM events WHERE session_id = ?')
    .get(sessionId);
  return row?.seq ?? 0;
}
