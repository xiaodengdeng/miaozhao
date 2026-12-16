import 'dotenv/config';

const int = (value, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: int(process.env.PORT, 3010),
  rateLimit: {
    windowMs: 60_000,
    max: int(process.env.RATE_LIMIT_MAX, 120),
  },
  mongo: {
    uri: process.env.MONGO_URI ?? '',
    db: process.env.MONGO_DB ?? 'tools',
    maxPoolSize: int(process.env.MONGO_MAX_POOL_SIZE, 10),
    serverSelectionTimeoutMS: int(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS, 5000),
    connectTimeoutMS: int(process.env.MONGO_CONNECT_TIMEOUT_MS, 10_000),
  },
};

/** 日志与报错只输出打码后的连接信息，绝不出现账号密码 */
export const maskUri = (uri) => {
  if (!uri) return '(未配置)';
  const at = uri.lastIndexOf('@');
  if (!at) return uri;
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) return uri;
  const head = uri.slice(0, schemeEnd + 3);
  return `${head}***:***@${uri.slice(at + 1)}`;
};

export const mongoTarget = () => `${maskUri(config.mongo.uri).replace(/\?.*$/, '')} · 库 ${config.mongo.db}`;

if (config.env === 'production' && !process.env.INTERNAL_TOKEN) {
  throw new Error('生产环境必须设置 INTERNAL_TOKEN');
}
