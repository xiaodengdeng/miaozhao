import { config } from '../config.js';

/**
 * 数据驱动选择：DATA_DRIVER=mongo|memory 显式优先。
 * 未显式设置时：有 MONGO_URI 用 mongo；生产环境缺 URI 直接失败，绝不静默降级；
 * 开发环境缺 URI 才退回内存并打 WARN。
 */
function resolveDriver() {
  const raw = (process.env.DATA_DRIVER ?? '').trim().toLowerCase();

  if (raw === 'memory') {
    if (config.env === 'production') throw new Error('生产环境不允许使用内存仓库');
    return 'memory';
  }
  if (raw === 'mongo') {
    if (!config.mongo.uri) throw new Error('DATA_DRIVER=mongo 但缺少 MONGO_URI');
    return 'mongo';
  }
  if (raw) throw new Error(`DATA_DRIVER 只能是 mongo 或 memory，当前为 ${raw}`);

  if (config.mongo.uri) return 'mongo';
  if (config.env === 'production') throw new Error('生产环境必须配置 MONGO_URI');
  console.warn('[data] 未配置 MONGO_URI，使用内存仓库（重启即清空，仅适合本地开发与测试）');
  return 'memory';
}

export const DATA_DRIVER = resolveDriver();
