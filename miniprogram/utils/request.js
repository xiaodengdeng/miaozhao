import { API_BASE } from '../config.js';

const TIMEOUT = 8000;

export function request(path, { method = 'GET', data, header, retry = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const send = (left) => {
      wx.request({
        url: API_BASE + path,
        method,
        data,
        timeout: TIMEOUT,
        header: { 'content-type': 'application/json', ...(header || {}) },
        success(res) {
          if (res.statusCode === 304) return resolve({ notModified: true });
          const body = res.data;
          if (res.statusCode >= 200 && res.statusCode < 300 && body && body.code === 0) {
            return resolve(body.data);
          }
          if (left > 0) return send(left - 1);
          return reject({
            code: (body && body.code) || 1000,
            msg: (body && body.msg) || '请求失败',
            status: res.statusCode,
            kind: 'server',
          });
        },
        fail(err) {
          if (left > 0) return send(left - 1);
          const errMsg = (err && err.errMsg) || '';
          let kind = 'offline';
          if (/timeout/i.test(errMsg)) kind = 'timeout';
          else if (/domain|合法域名|域名/i.test(errMsg)) kind = 'blocked';
          return reject({ code: 1006, msg: '网络不太稳，先看已缓存的内容', kind, errMsg });
        },
      });
    };
    send(retry);
  });
}
