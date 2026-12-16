import { STORAGE_KEYS } from '../config.js';

let cached = '';

export function getClientId() {
  if (cached) return cached;
  try {
    const saved = wx.getStorageSync(STORAGE_KEYS.clientId);
    if (saved) cached = saved;
  } catch (err) {
    console.warn('[clientId] 读取失败', err);
  }
  if (!cached) {
    cached = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    try {
      wx.setStorageSync(STORAGE_KEYS.clientId, cached);
    } catch (err) {
      console.warn('[clientId] 写入失败', err);
    }
  }
  return cached;
}
