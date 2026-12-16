import { STORAGE_KEYS } from '../config.js';
import { addFavorite as apiAddFavorite, mergeFavorites, removeFavorite as apiRemoveFavorite } from './api.js';
import { track } from './track.js';

const state = {
  pack: null,
  packStatus: 'idle',
  packError: null,
  favorites: [],
  dones: [],
  taste: [],
  views: [],
  guideSeen: false,
  network: true,
};

const listeners = new Map();

export function getState(key) {
  return state[key];
}

export function setState(key, value) {
  state[key] = value;
  const subs = listeners.get(key);
  if (subs) subs.forEach((fn) => fn(value));
}

export function subscribe(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key)?.delete(fn);
}

export function loadCache() {
  try {
    const pack = wx.getStorageSync(STORAGE_KEYS.pack);
    if (pack && pack.version) state.pack = pack;
  } catch (err) {
    console.warn('[store] 读取内容缓存失败', err);
  }
  try {
    state.favorites = wx.getStorageSync(STORAGE_KEYS.fav) || [];
  } catch (err) {
    console.warn('[store] 读取收藏失败', err);
  }
  try {
    state.dones = wx.getStorageSync(STORAGE_KEYS.dones) || [];
  } catch (err) {
    console.warn('[store] 读取完成记录失败', err);
  }
  try {
    state.taste = wx.getStorageSync(STORAGE_KEYS.taste) || [];
  } catch (err) {
    console.warn('[store] 读取口味忌口失败', err);
  }
  try {
    state.views = wx.getStorageSync(STORAGE_KEYS.views) || [];
  } catch (err) {
    console.warn('[store] 读取浏览记录失败', err);
  }
  try {
    state.guideSeen = Boolean(wx.getStorageSync(STORAGE_KEYS.guide));
  } catch (err) {
    console.warn('[store] 读取引导状态失败', err);
  }
}

export function savePack(pack) {
  if (!pack || !pack.version) return;
  setState('pack', pack);
  try {
    wx.setStorageSync(STORAGE_KEYS.pack, pack);
  } catch (err) {
    console.warn('[store] 写入内容缓存失败', err);
  }
}

export function findContent(id) {
  const pack = state.pack;
  if (!pack) return null;
  return [...(pack.tips || []), ...(pack.recipes || [])].find((item) => item.id === id) || null;
}

export function isFavorite(id) {
  return state.favorites.some((item) => item.id === id);
}

export function toggleFavorite(id) {
  const adding = !isFavorite(id);
  const favorites = adding
    ? [{ id, ts: Date.now() }, ...state.favorites]
    : state.favorites.filter((item) => item.id !== id);
  setState('favorites', favorites);
  try {
    wx.setStorageSync(STORAGE_KEYS.fav, favorites);
  } catch (err) {
    console.warn('[store] 写入收藏失败', err);
  }
  const sync = adding ? apiAddFavorite(id) : apiRemoveFavorite(id);
  sync.catch((err) => console.warn('[fav] 同步失败', err));
  track(adding ? 'favorite_add' : 'favorite_remove', { contentId: id, page: 'detail' });
  return adding;
}

/** 「照做完了」记录：按内容 id 去重，只存本机；用于「我的」页统计用过的妙招 / 做过的菜 */
export function recordDone(id) {
  if (!id || isDone(id)) return false;
  const dones = [{ id, ts: Date.now() }, ...state.dones];
  setState('dones', dones);
  try {
    wx.setStorageSync(STORAGE_KEYS.dones, dones);
  } catch (err) {
    console.warn('[store] 写入完成记录失败', err);
  }
  return true;
}

export function isDone(id) {
  return state.dones.some((item) => item.id === id);
}

/** 口味与忌口：只存本机，选项 key 列表；空数组表示不忌口 */
export function setTaste(keys) {
  const taste = Array.isArray(keys) ? keys : [];
  setState('taste', taste);
  try {
    wx.setStorageSync(STORAGE_KEYS.taste, taste);
  } catch (err) {
    console.warn('[store] 写入口味忌口失败', err);
  }
}

/** 浏览记录：只存本机，供首页推荐排序用；按 id 去重并保留最近 50 条 */
export function recordView(item) {
  if (!item || !item.id) return;
  const views = [
    { id: item.id, type: item.type, group: item.cat || item.category || '', ts: Date.now() },
    ...state.views.filter((view) => view.id !== item.id),
  ].slice(0, 50);
  setState('views', views);
  try {
    wx.setStorageSync(STORAGE_KEYS.views, views);
  } catch (err) {
    console.warn('[store] 写入浏览记录失败', err);
  }
}

export function syncFavorites() {
  const local = state.favorites;
  return mergeFavorites(local.map(({ id, ts }) => ({ id, ts: ts || Date.now() })))
    .then((data) => {
      if (!data || !Array.isArray(data.ids)) return;
      const favorites = data.ids.map((id) => ({
        id,
        ts: (local.find((item) => item.id === id) || {}).ts || Date.now(),
      }));
      setState('favorites', favorites);
      try {
        wx.setStorageSync(STORAGE_KEYS.fav, favorites);
      } catch (err) {
        console.warn('[store] 写入收藏失败', err);
      }
    })
    .catch((err) => console.warn('[fav] 同步失败', err));
}

export function markGuideSeen() {
  setState('guideSeen', true);
  try {
    wx.setStorageSync(STORAGE_KEYS.guide, true);
  } catch (err) {
    console.warn('[store] 写入引导状态失败', err);
  }
}
