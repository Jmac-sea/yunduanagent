/**
 * 启动回收
 *
 * 容器/服务重启后，上一次进程遗留的 queued/running run 已不可能继续，
 * 统一标记为 interrupted，并把会话状态同步过去，写入一条 system 消息，
 * 让用户回来后能看懂发生了什么（而非看到一个永远转圈的会话）。
 */
import crypto from 'node:crypto';
import { getDb } from './db.js';
import { RUN_STATUS } from '../shared/events.js';

/**
 * 回收残留状态。
 * @returns {{ runs: number, sessions: number }}
 */
export function recoverOnStartup() {
  const db = getDb();
  const ts = Date.now();

  // 找出需要回收的 run 及其会话
  const stale = db
    .prepare(
      `SELECT id, session_id FROM runs
       WHERE status IN ('queued','running')`,
    )
    .all();

  if (stale.length === 0) return { runs: 0, sessions: 0 };

  const markRun = db.prepare(
    `UPDATE runs
       SET status = ?, finished_at = ?, error = COALESCE(error, ?)
     WHERE id = ?`,
  );
  const markSession = db.prepare(
    `UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?`,
  );
  const insertMessage = db.prepare(
    `INSERT INTO messages (id, session_id, run_id, role, content, attachments, created_at)
     VALUES (?, ?, ?, 'system', ?, NULL, ?)`,
  );

  const sessionIds = new Set();

  const run = db.transaction(() => {
    for (const item of stale) {
      markRun.run(RUN_STATUS.INTERRUPTED, ts, '服务重启导致中断', item.id);
      markSession.run('interrupted', ts, item.session_id);
      insertMessage.run(
        crypto.randomUUID(),
        item.session_id,
        item.id,
        '服务重启导致正在执行的任务中断。可以继续对话，让助手接着做。',
        ts,
      );
      sessionIds.add(item.session_id);
    }
  });
  run();

  return { runs: stale.length, sessions: sessionIds.size };
}
