/**
 * 健康检查路由
 *
 * 前端用它在顶部显示 CLI 版本、模型名、凭据状态；
 * Docker HEALTHCHECK 也调它。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, credentialsConfigured } from '../config.js';
import { schemaVersion } from '../db.js';

const execFileAsync = promisify(execFile);

/** CLI 版本缓存：CLI 不会在运行中变化，查一次就够 */
let cliCache = null;

/**
 * 探测 CLI 是否存在与版本号。
 * @returns {Promise<{name: string, version: string|null, available: boolean}>}
 */
export async function detectCli() {
  if (cliCache) return cliCache;

  try {
    const { stdout } = await execFileAsync(config.cliBin, ['--version'], {
      timeout: 10_000,
      windowsHide: true,
    });
    const version = stdout.trim().split('\n')[0].trim();
    cliCache = {
      name: config.agentProvider,
      version: version || null,
      available: true,
    };
  } catch (error) {
    cliCache = {
      name: config.agentProvider,
      version: null,
      available: false,
    };
  }
  return cliCache;
}

/** 重置缓存（测试用） */
export function resetCliCache() {
  cliCache = null;
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export default async function healthRoutes(app) {
  app.get('/api/health', async () => {
    const cli = await detectCli();
    return {
      ok: true,
      cli,
      model: config.model.name || null,
      protocol: config.model.protocol,
      credentialsConfigured: credentialsConfigured(),
      schemaVersion: safeSchemaVersion(),
      activeRuns: 0,
    };
  });
}

/** schema 版本查询不应让 health 失败 */
function safeSchemaVersion() {
  try {
    return schemaVersion();
  } catch {
    return null;
  }
}
