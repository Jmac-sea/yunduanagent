-- 001-init.sql
-- 初始表结构。依据 agents/03-database.md。
-- 时间字段统一为毫秒整数；JSON 字段以 TEXT 存储。

CREATE TABLE IF NOT EXISTS sessions (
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

CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(archived, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id      TEXT,
  role        TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  content     TEXT NOT NULL,
  attachments TEXT,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS runs (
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

CREATE INDEX IF NOT EXISTS idx_runs_session ON runs(session_id, created_at);

-- 数据库层保证单会话只有一个活跃 run
CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_one_active
  ON runs(session_id) WHERE status IN ('queued','running');

CREATE TABLE IF NOT EXISTS events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id     TEXT NOT NULL,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, seq);
CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, seq);
