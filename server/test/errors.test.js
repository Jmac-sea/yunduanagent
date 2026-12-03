import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyError, tailLines, AppError, ERROR_CODE, toAppError } from '../errors.js';
import { config } from '../config.js';
import { snapshot, diff, NOISE_DIRS } from '../snapshot.js';

describe('T-ERR-CLASSIFY 错误分类', () => {
  it.each([
    ['401 unauthorized', 'API Error: 401 {"error":"invalid api key"}'],
    ['authentication_error', 'authentication_error: bad key'],
    ['大小写混合', 'Invalid API Key'],
  ])('鉴权失败：%s', (_label, text) => {
    const result = classifyError(text);
    expect(result.code).toBe(ERROR_CODE.AUTH_FAILED);
    expect(result.message).toContain('凭据');
  });

  it.each([
    ['429', 'API Error: 429 Too Many Requests'],
    ['rate limit', 'rate limit exceeded'],
    ['quota', 'quota exceeded for today'],
  ])('限流：%s', (_label, text) => {
    expect(classifyError(text).code).toBe(ERROR_CODE.RATE_LIMITED);
  });

  it.each([
    ['500', 'API Error: 500 internal server error'],
    ['502', 'bad gateway 502'],
    ['overloaded', 'overloaded_error'],
    ['ECONNRESET', 'Error: ECONNRESET'],
    ['fetch failed', 'TypeError: fetch failed'],
  ])('上游故障：%s', (_label, text) => {
    expect(classifyError(text).code).toBe(ERROR_CODE.UPSTREAM_ERROR);
  });

  it('无法归类的非零退出归为 CLI_EXIT', () => {
    const result = classifyError('Segmentation fault');
    expect(result.code).toBe(ERROR_CODE.CLI_EXIT);
    expect(result.stderrTail).toContain('Segmentation fault');
  });

  it('同时出现多类错误时优先鉴权（不能把 401 当成上游 5xx）', () => {
    expect(classifyError('401 unauthorized, upstream returned 500').code).toBe(ERROR_CODE.AUTH_FAILED);
  });

  it('从 result 文本也能分类', () => {
    expect(classifyError('', 'API Error: 429 rate limit').code).toBe(ERROR_CODE.RATE_LIMITED);
  });

  it('空输入不抛错', () => {
    expect(() => classifyError('')).not.toThrow();
    expect(classifyError('').code).toBe(ERROR_CODE.CLI_EXIT);
  });
});

describe('T-ERR-REDACT 凭据脱敏', () => {
  const saved = config.model.apiKey;

  beforeEach(() => {
    config.model.apiKey = 'sk-abcdefghijklmnopqrstuvwxyz123456';
  });

  afterEach(() => {
    config.model.apiKey = saved;
  });

  it('错误文本里的真实 key 被替换', () => {
    const result = classifyError('401 unauthorized with key sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(result.stderrTail).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(result.stderrTail).toContain('***');
  });

  it('形如平台凭据的串被替换', () => {
    const result = classifyError('boom exam_ABCDEFGHIJKLMNOPQRSTUV');
    expect(result.stderrTail).not.toContain('ABCDEFGHIJKLMNOPQRSTUV');
  });

  it('tailLines 也做脱敏', () => {
    expect(tailLines('key=sk-abcdefghijklmnopqrstuvwxyz123456')).toContain('***');
  });
});

describe('tailLines 取尾部', () => {
  it('只保留最后 N 行', () => {
    const text = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
    const tail = tailLines(text, 5).split('\n');
    expect(tail).toHaveLength(5);
    expect(tail[4]).toBe('line 99');
  });

  it('空文本返回空串', () => {
    expect(tailLines('', 10)).toBe('');
    expect(tailLines(undefined, 10)).toBe('');
  });
});

describe('AppError', () => {
  it('按错误码给默认 HTTP 状态', () => {
    expect(new AppError(ERROR_CODE.NOT_FOUND, 'x').status).toBe(404);
    expect(new AppError(ERROR_CODE.RUN_ACTIVE, 'x').status).toBe(409);
    expect(new AppError(ERROR_CODE.NO_CREDENTIALS, 'x').status).toBe(503);
  });

  it('序列化为统一错误体', () => {
    const body = new AppError(ERROR_CODE.PATH_FORBIDDEN, '非法路径').toJSON();
    expect(body).toEqual({ error: { code: 'PATH_FORBIDDEN', message: '非法路径' } });
  });

  it('普通异常包装成 INTERNAL', () => {
    const err = toAppError(new Error('boom'));
    expect(err.code).toBe(ERROR_CODE.INTERNAL);
    expect(err.status).toBe(500);
  });
});

describe('快照与 diff', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-snap-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('空目录快照为空', () => {
    expect(snapshot(dir).size).toBe(0);
  });

  it('识别新增文件', () => {
    const before = snapshot(dir);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
    const changed = diff(before, snapshot(dir));
    expect(changed).toEqual([{ path: 'a.txt', change: 'added', size: 5 }]);
  });

  it('识别修改文件（内容变化）', () => {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'v1');
    const before = snapshot(dir);
    // 保证 mtime 变化
    const future = new Date(Date.now() + 5000);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'version2');
    fs.utimesSync(path.join(dir, 'a.txt'), future, future);

    const changed = diff(before, snapshot(dir));
    expect(changed).toEqual([{ path: 'a.txt', change: 'modified', size: 8 }]);
  });

  it('未变化的文件不出现在 diff 里', () => {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'same');
    const before = snapshot(dir);
    expect(diff(before, snapshot(dir))).toEqual([]);
  });

  it('嵌套路径用 POSIX 分隔符', () => {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'x.js'), '1');
    expect(diff(snapshot(dir), snapshot(dir))).toEqual([]);
    expect([...snapshot(dir).keys()]).toContain('src/x.js');
  });

  it('噪音目录被跳过', () => {
    for (const noise of NOISE_DIRS) {
      fs.mkdirSync(path.join(dir, noise), { recursive: true });
      fs.writeFileSync(path.join(dir, noise, 'x.txt'), 'x');
    }
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'k');

    const keys = [...snapshot(dir).keys()];
    expect(keys).toEqual(['keep.txt']);
  });

  it('目录消失不抛错', () => {
    const missing = path.join(dir, 'nope');
    expect(() => snapshot(missing)).not.toThrow();
    expect(snapshot(missing).size).toBe(0);
  });

  it('结果按路径排序，保证事件稳定', () => {
    for (const name of ['c.txt', 'a.txt', 'b.txt']) fs.writeFileSync(path.join(dir, name), 'x');
    const changed = diff(new Map(), snapshot(dir));
    expect(changed.map((c) => c.path)).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });
});

describe('config 默认值', () => {
  it('DATA_DIR 解析为绝对路径', () => {
    expect(path.isAbsolute(config.dataDir)).toBe(true);
  });

  it('并发与超时有正数默认值', () => {
    expect(config.maxConcurrentRuns).toBeGreaterThan(0);
    expect(config.runTimeoutMs).toBeGreaterThan(0);
    expect(config.runIdleTimeoutMs).toBeGreaterThan(0);
  });
});
