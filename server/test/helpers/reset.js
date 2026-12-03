/**
 * 模块缓存重置工具
 *
 * 多个测试需要在同一进程内用不同的环境变量重建应用。
 * ESM 的 import 有缓存，config/db 又持有单例，
 * 因此需要显式清缓存再重新 import。
 */

/** 需要清掉的模块路径片段 */
const TARGETS = [
  '/server/config.js',
  '/server/db.js',
  '/server/sessions.js',
  '/server/recovery.js',
  '/server/files.js',
  '/server/bus.js',
  '/server/index.js',
  '/server/runner.js',
  '/server/routes/',
  '/shared/events.js',
];

export async function resetModules() {
  // 尝试关闭已有连接，避免文件句柄泄漏
  try {
    const { closeDatabase } = await import('../db.js');
    closeDatabase();
  } catch {
    // 首次加载失败也无所谓
  }

  // Vitest 没有暴露通用的模块缓存清理 API，
  // 但通过动态 import 带 cache-busting 参数会创建新实例。
  // 这里改用 vitest 自身提供的 resetModules（存在时使用）。
  const vitest = await import('vitest');
  if (typeof vitest.vi?.resetModules === 'function') {
    vitest.vi.resetModules();
    return;
  }

  // 降级：什么都不做，依赖调用方自行处理
  void TARGETS;
}
