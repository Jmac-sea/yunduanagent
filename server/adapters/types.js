/**
 * Agent 适配器契约
 *
 * 适配器只做两件事：把归一化上下文拼成一条 CLI 命令；把 CLI 输出行翻译成
 * 归一化事件。它不访问数据库、不感知 HTTP，方便替换 CLI（claude-code /
 * opencode）时前端零改动。
 *
 * @typedef {Object} RunContext
 * @property {string} prompt       本轮用户输入
 * @property {string} sessionId    CLI 会话 id（首轮 --session-id，续接 --resume）
 * @property {boolean} resume      true 表示会话已就绪，使用 --resume
 * @property {string} model        模型名
 * @property {string} bin          CLI 可执行文件
 * @property {'anthropic'|'openai'} protocol 上游协议（openai 时指向本地代理）
 * @property {string} [baseUrl]    上游地址（anthropic 直连时使用）
 * @property {string} [apiKey]     凭据（只进子进程 env，不落日志）
 * @property {number} [proxyPort]  协议转换代理端口
 */

/**
 * @typedef {Object} CommandSpec
 * @property {string} cmd
 * @property {string[]} args
 * @property {Record<string, string>} env 追加到子进程的环境变量
 */

/**
 * 适配器内部信号：让 runner 知道 CLI 已建立会话，不进入事件流、不落库。
 * 用独立命名空间避免和 shared/events.js 的归一化事件混淆。
 */
export const INTERNAL_EVENT = {
  SESSION_INIT: 'session_init',
};

/**
 * @typedef {Object} AgentAdapter
 * @property {string} name
 * @property {(ctx: RunContext) => CommandSpec} buildCommand
 * @property {(line: string) => Array<Record<string, unknown>>} parseLine
 * @property {(stderr: string) => boolean} isResumeError
 */

export {};
