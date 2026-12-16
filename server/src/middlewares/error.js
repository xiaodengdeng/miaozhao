import { AppError } from '../utils/errors.js';

export function notFound(req, res) {
  res.status(404).json({ code: 1004, msg: '接口不存在', data: null });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.httpStatus).json({ code: err.code, msg: err.message, data: null });
  }
  if (err?.name === 'ZodError') {
    return res.status(400).json({ code: 1001, msg: '参数错误', data: err.issues });
  }
  console.error('[error]', err);
  return res.status(500).json({ code: 5000, msg: '服务端错误', data: null });
}
