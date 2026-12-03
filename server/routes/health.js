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
 *
 * Windows 上 `claude` 常被 npm 装成 claude.cmd / claude.ps1，
 * execFile 无法直接执行这些脚本，因此按候选后缀依次尝试。
 * Linux 容器内是真二进制，第一次就会命中。
 *
 * @returns {Promise<{name: string, version: string|null, available: boolean}>}
 */
export async function detectCli() {
  if (cliCache) return cliCache;

  const candidates = [config.cliBin];
  if (process.platform === 'win32') {
    candidates.push(`${config.cliBin}.cmd`, `${config.cliBin}.exe`, `${config.cliBin}.ps1`);
  }

  for (const candidate of candidates) {
    try {
      const { stdout } = await execFileAsync(candidate, ['--version'], {
        timeout: 10_000,
        windowsHide: true,
        // .ps1 需要 PowerShell 执行
        ...(candidate.endsWith('.ps1')
          ? { shell: 'powershell.exe' }
          : {}),
      });
      const version = stdout.trim().split('\n')[0].trim();
      if (version) {
        cliCache = {
          name: config.agentProvider,
          version,
          available: true,
          bin: candidate,
        };
        return cliCache;
      }
    } catch {
      // 继续尝试下一个候选
    }
  }

  cliCache = {
    name: config.agentProvider,
    version: null,
    available: false,
  };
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
