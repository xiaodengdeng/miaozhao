/**
 * 忌口打标：内容 taste_tags 与用户本地忌口求交集，返回命中的忌口名称。
 * 只打标不过滤——列表和详情都会展示提醒，由用户自己决定。
 */
import { getState } from './store.js';

export function tasteMarksOf(tasteTags) {
  const taste = getState('taste');
  if (!Array.isArray(tasteTags) || !tasteTags.length || !taste.length) return [];
  const tags = new Set(tasteTags);
  return taste.filter((item) => tags.has(item.key)).map((item) => item.label);
}
