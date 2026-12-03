# 03 · 数据库规范

- 引擎：SQLite，`better-sqlite3`，文件 `${DATA_DIR}/db/workbench.db`。
- 连接初始化：`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;`
- 迁移：`schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER)`；迁移文件 `server/src/migrations/NNN-*.sql`，启动时顺序执行未应用项。
- 时间字段：毫秒整数。JSON 字段以 TEXT 存储，读写时 `JSON.parse/stringify`。

## 1. 表结构（迁移 001）

```sql
CREATE TABLE sessions (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'idle'
                    CHECK (status IN ('idle','queued','running','error','interrupted')),
  cli_provider      TEXT NOT NULL DEFAULT 'claude-code',
  cli_session_id    TEXT NOT NULL,
  cli_session_ready INTEGER NOT NULL DEFAULT 0,
  last_preview      TEXT,
  archived          INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE INDEX idx_sessions_updated ON sessions(archived, updated_at DESC);

CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id      TEXT,
  role        TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  content     TEXT NOT NULL,
  attachments TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_messages_session ON messages(session_id, created_at);

CREATE TABLE runs (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status        TEXT NOT NULL
                CHECK (status IN ('queued','running','completed','failed','cancelled','timeout','interrupted')),
  pid           INTEGER,
  exit_code     INTEGER,
  error         TEXT,
  changed_files TEXT,
  usage         TEXT,
  started_at    INTEGER,
  finished_at   INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_runs_session ON runs(session_id, created_at);
CREATE UNIQUE INDEX idx_runs_one_active
  ON runs(session_id) WHERE status IN ('queued','running');   -- 数据库层保证单会话单活跃 run

CREATE TABLE events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id     TEXT NOT NULL,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_session ON events(session_id, seq);
CREATE INDEX idx_events_run ON events(run_id, seq);
```

## 2. 状态机

**Run**：`queued → running → completed | failed | cancelled | timeout`；任意非终态 + 重启 → `interrupted`。终态不可再变。

**Session.status**（由 run 派生）：
| run 事件 | session.status |
|---|---|
| 入队 | queued |
| 开始 | running |
| completed / cancelled | idle |
| failed / timeout | error |
| 重启回收 | interrupted |
下次成功发送消息时 error/interrupted 允许回到 queued。

## 3. 字段 JSON 约定

- `messages.attachments`: `[{ "name": "sales.csv", "path": "uploads/sales.csv", "size": 1234 }]`
- `runs.changed_files`: `[{ "path": "index.html", "change": "added|modified", "size": 1234 }]`
- `runs.usage`: `{ "durationMs": 0, "inputTokens": 0, "outputTokens": 0, "costUsd": 0 }`（CLI 未提供则留空）
- `events.payload`：见 04-api 的归一化事件 schema（不含 `seq`，seq 来自主键）。

## 4. 数据保留

- 会话删除：先终止进程 → 删除记录（级联）→ 删除工作区目录。
- 归档：仅置 `archived=1`，数据和文件保留。
- 事件不自动清理（单用户体量可接受）；`result`/大 `tool_result` 内容截断到 50KB 再入库。
