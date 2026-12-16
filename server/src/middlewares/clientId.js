import { z } from 'zod';
import { fail } from '../utils/errors.js';

const clientIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export function requireClientId(req, res, next) {
  try {
    const clientId = clientIdSchema.parse(req.get('x-client-id') || '');
    req.clientId = clientId;
    next();
  } catch {
    next(fail(1002, '缺少有效的客户端标识', 401));
  }
}
