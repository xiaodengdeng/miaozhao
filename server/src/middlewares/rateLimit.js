import { config } from '../config.js';

const buckets = new Map();

export function rateLimit(req, res, next) {
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  const bucket = buckets.get(key) ?? { start: now, count: 0 };

  if (now - bucket.start > config.rateLimit.windowMs) {
    bucket.start = now;
    bucket.count = 0;
  }

  bucket.count += 1;
  buckets.set(key, bucket);

  if (bucket.count > config.rateLimit.max) {
    return res.status(429).json({ code: 1007, msg: '请求过于频繁', data: null });
  }
  return next();
}
