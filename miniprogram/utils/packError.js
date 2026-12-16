/** 内容包加载错误文案：按“为什么失败”给出不同提示，避免用户把“加载失败”误读成“没有内容” */
import { ENV_VERSION } from '../config.js';

export const PACK_TIMEOUT_MS = 8000;

const IS_DEV = ENV_VERSION === 'develop';

// 开发版：提示指向开发者工具与本机服务，方便自己排查
const DEV_COPY = {
  blocked: {
    badge: '域名被拦',
    title: '请求被开发者工具拦住了',
    desc: '在开发者工具「详情 → 本地设置」勾选「不校验合法域名」后，点重试。',
  },
  offline: {
    badge: '服务未连接',
    title: '连不上本地服务',
    desc: '服务没启动，或地址、端口不对。确认 server 目录里 npm start 在跑，再点重试。',
  },
};

// 体验版/正式版：用户看不懂开发者工具和 npm start，只说明可重试
const USER_COPY = {
  blocked: {
    badge: '网络异常',
    title: '内容暂时没加载出来',
    desc: '网络或服务暂时不可用，请稍后重试。',
  },
  offline: {
    badge: '网络异常',
    title: '内容暂时没加载出来',
    desc: '网络或服务暂时不可用，请稍后重试。',
  },
};

const COPY = {
  ...(IS_DEV ? DEV_COPY : USER_COPY),
  timeout: {
    badge: '加载超时',
    title: '超过 8 秒没有响应',
    desc: '网络慢或服务卡住了，稍后点重试。',
  },
  server: {
    badge: '服务异常',
    title: '服务返回了错误',
    desc: '接口暂时不可用，稍后点重试。',
  },
  unknown: {
    badge: '加载失败',
    title: '内容没加载出来',
    desc: '网络或服务出了点问题，点重试再试一次。',
  },
};

export function describePackError(err = {}) {
  const kind = Object.prototype.hasOwnProperty.call(COPY, err.kind) ? err.kind : 'unknown';
  const copy = COPY[kind];
  return {
    kind,
    ...copy,
    desc: kind === 'server' && err.status ? `服务返回 ${err.status}，稍后点重试。` : copy.desc,
  };
}

export const TIMEOUT_ERROR = { kind: 'timeout' };
