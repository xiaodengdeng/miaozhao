/**
 * 首页「推荐」排序：内容包作为候选池，结合本机信号重排取前 N 条。
 * 规则：忌口命中硬过滤（候选不足时降权保留）→ 偏好分类/未看过加权
 * → 收藏/做过/近期看过降权 → 同分类最多一条 → 按「clientId + 当天日期」做确定性扰动，
 * 同一天内顺序稳定，隔天才微调。纯本地计算，弱网降级时同样可用。
 */
import { getState } from './store.js';
import { getClientId } from './clientId.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_VIEW_DAYS = 7;

/** 稳定散列：同输入永远同结果，用作每日扰动的种子 */
const hashString = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/** 可复现的伪随机序列（mulberry32） */
const mulberry32 = (seed) => {
  let next = seed;
  return () => {
    next = (next + 0x6d2b79f5) | 0;
    let t = Math.imul(next ^ (next >>> 15), 1 | next);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const dayKey = (now) => new Date(now).toDateString();
const groupOf = (item) => item.cat || item.category || '';

export function rankRecommendations({ items = [], type = 'tip', limit = 3 } = {}) {
  const pool = (items || []).filter((item) => item && item.id);
  if (!pool.length) return [];

  const favorites = new Set((getState('favorites') || []).map((item) => item.id));
  const dones = new Set((getState('dones') || []).map((item) => item.id));
  const taste = new Set((getState('taste') || []).map((item) => item.key));
  const now = Date.now();

  // 本机浏览记录：seen 用于「没看过」加权，近 7 天的分类用于偏好加权
  const seen = new Set();
  const recentIds = new Set();
  const recentGroups = new Set();
  (getState('views') || []).forEach((view) => {
    if (!view || !view.id) return;
    seen.add(view.id);
    if (view.type !== type || now - view.ts > RECENT_VIEW_DAYS * DAY_MS) return;
    recentIds.add(view.id);
    if (view.group) recentGroups.add(view.group);
  });

  const random = mulberry32(hashString(`${getClientId()}|${dayKey(now)}|${type}`));

  const scored = pool.map((item, index) => {
    const group = groupOf(item);
    const hitTaste = (item.taste_tags || []).some((tag) => taste.has(tag.key));
    let score = (pool.length - index) * 2; // 保留编辑权重顺序作基础分
    if (group && recentGroups.has(group)) score += 12;
    if (!seen.has(item.id)) score += 6;
    if (recentIds.has(item.id)) score -= 8;
    if (favorites.has(item.id)) score -= 25;
    if (dones.has(item.id)) score -= 35;
    score += random() * 4; // 扰动幅度小于强信号，只影响分数接近的候选
    return { item, group, hitTaste, score };
  });

  // 忌口硬过滤；候选不够凑满推荐位时再降权放回来，保证始终有内容可展示
  const safe = scored.filter((entry) => !entry.hitTaste);
  const candidates = (safe.length >= limit
    ? safe
    : scored.map((entry) => (entry.hitTaste ? { ...entry, score: entry.score - 20 } : entry))
  ).sort((a, b) => b.score - a.score);

  // 多样性：同分类最多一条；凑不满时再按分数补齐
  const picked = [];
  const usedGroups = new Set();
  candidates.forEach((entry) => {
    if (picked.length >= limit) return;
    if (entry.group && usedGroups.has(entry.group)) return;
    picked.push(entry.item);
    if (entry.group) usedGroups.add(entry.group);
  });
  candidates.forEach((entry) => {
    if (picked.length >= limit) return;
    if (!picked.includes(entry.item)) picked.push(entry.item);
  });
  return picked;
}
