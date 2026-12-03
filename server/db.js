/**
 * SQLite 初始化与迁移
 *
 * - WAL 模式，开启外键约束
 * - 迁移文件按文件名顺序执行，已应用的记录在 schema_migrations
 * - 迁移是幂等的：重复启动不会重复执行
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { config } from './config.js';

const migrationsDir = fileURLToPath(new URL('./migrations', import.meta.url));

/** @type {import('better-sqlite3').Database | null} */
let db = null;

/**
 * 打开（或复用）数据库连接并执行迁移。
 * @param {string} [dbPath] 测试时可传入 ':memory:' 或临时路径
 * @returns {import('better-sqlite3').Database}
 */
export function openDatabase(dbPath = config.dbPath) {
  if (db !== null) return db;

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  migrate(db);
  return db;
}

/** 获取已打开的连接，未初始化则按默认路径打开 */
export function getDb() {
  return db ?? openDatabase();
}

/** 关闭连接（测试用） */
export function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * 执行未应用的迁移。
 * @param {import('better-sqlite3').Database} database
 */
export function migrate(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    database
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((row) => row.version),
  );

  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort();

  for (const file of files) {
    const version = Number.parseInt(file, 10);
    if (!Number.isFinite(version) || applied.has(version)) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');

    // 迁移与版本记录要么都成功，要么都回滚
    const run = database.transaction(() => {
      database.exec(sql);
      database
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(version, Date.now());
    });
    run();
  }
}

/** 当前 schema 版本，供 health 与调试使用 */
export function schemaVersion() {
  const database = getDb();
  const row = database
    .prepare('SELECT MAX(version) AS version FROM schema_migrations')
    .get();
  return row?.version ?? 0;
}
