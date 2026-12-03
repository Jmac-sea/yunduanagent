/**
 * 配置加载与校验
 *
 * 约定：应用层统一使用 MODEL_* 变量；CLI 需要的 ANTHROPIC_* 由
 * scripts/entrypoint.sh 在容器启动时映射，不在应用代码里做映射。
 */
import path from 'node:path';

/** 读取必填字符串 */
function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) return '';
  return value.trim();
}

/** 读取整数，带默认值与范围保护 */
function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** 读取枚举 */
function oneOf(name, allowed, fallback) {
  const raw = (process.env[name] || '').trim();
  return allowed.includes(raw) ? raw : fallback;
}

const dataDir = path.resolve(process.env.DATA_DIR || './data');

export const config = {
  port: int('PORT', 3000),

  /** 数据根目录：db / workspaces / agent-home 都在其下 */
  dataDir,
  dbDir: path.join(dataDir, 'db'),
  dbPath: process.env.DB_PATH || path.join(dataDir, 'db', 'workbench.db'),
  workspaceRoot: process.env.WORKSPACE_ROOT || path.join(dataDir, 'workspaces'),
  uploadsDirName: 'uploads',

  /** 模型 API（凭据永不返回前端、永不写入日志） */
  model: {
    baseUrl: required('MODEL_API_BASE_URL'),
    apiKey: required('MODEL_API_KEY'),
    name: required('MODEL_NAME'),
    /**
     * 协议：由 M0 探测确定。
     * - anthropic：CLI 直连
     * - openai：需经本地转换代理（proxy/），CLI 指向 127.0.0.1:8787
     */
    protocol: oneOf('MODEL_PROTOCOL', ['anthropic', 'openai'], 'anthropic'),
  },

  /** Agent 适配器 */
  agentProvider: oneOf('AGENT_PROVIDER', ['claude-code', 'opencode'], 'claude-code'),
  /** CLI 可执行文件覆盖（测试时指向 fake CLI） */
  cliBin: process.env.CLI_BIN || 'claude',
  /** 协议转换代理监听地址（仅 openai 协议时使用） */
  proxyPort: int('PROXY_PORT', 8787),

  /** 运行保护 */
  maxConcurrentRuns: int('MAX_CONCURRENT_RUNS', 3),
  runTimeoutMs: int('RUN_TIMEOUT_MS', 600_000),
  /**
   * 空闲超时：多久没有新输出就判定为卡死。
   * 本项目模型是推理模型，首个 token 实测可能接近 3 分钟，
   * 因此默认给到 5 分钟，避免把正常的长推理误杀。
   */
  runIdleTimeoutMs: int('RUN_IDLE_TIMEOUT_MS', 300_000),
  maxUploadBytes: int('MAX_UPLOAD_BYTES', 52_428_800),

  logLevel: process.env.LOG_LEVEL || 'info',
};

/** 凭据是否齐全（缺失时服务仍可启动，但禁止发消息） */
export function credentialsConfigured() {
  return Boolean(config.model.baseUrl && config.model.apiKey && config.model.name);
}

/**
 * 危险信息脱敏：把可能出现的 key 值替换掉。
 * 用于日志、错误文本、事件入库前的兜底。
 * @param {unknown} input
 * @returns {string}
 */
export function redact(input) {
  let text = typeof input === 'string' ? input : String(input ?? '');
  const key = config.model.apiKey;
  if (key && key.length >= 8) {
    text = text.split(key).join('***');
  }
  // 兜底：任何形如平台凭据的串
  return text.replace(/exam_[A-Za-z0-9_-]{16,}/g, '***').replace(/sk-[A-Za-z0-9_-]{20,}/g, '***');
}
