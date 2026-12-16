import { getClientId } from './clientId.js';
import { request } from './request.js';

const withClient = (options = {}) => ({
  ...options,
  header: { ...(options.header || {}), 'x-client-id': getClientId() },
});

export function fetchFavorites() {
  return request('/favorites', withClient());
}

export function addFavorite(contentId) {
  return request('/favorites', withClient({ method: 'POST', data: { content_id: contentId } }));
}

export function removeFavorite(contentId) {
  return request(`/favorites/${contentId}`, withClient({ method: 'DELETE' }));
}

export function mergeFavorites(items) {
  return request('/favorites/merge', withClient({ method: 'POST', data: { items } }));
}

export function submitFeedback({ contentId, reason, note, page }) {
  return request(
    '/feedback',
    withClient({
      method: 'POST',
      retry: 0,
      data: {
        content_id: contentId || null,
        reason,
        note: note || '',
        page: page || '',
      },
    }),
  );
}

export function sendEvents(events) {
  return request('/events', withClient({ method: 'POST', retry: 0, data: { events } }));
}

/**
 * 服务端搜索/筛选：q 为空等价筛选列表，返回 { list, total, has_more, next_cursor }。
 * 手动拼 query：ing/tool 是重复键数组，交给 wx.request 的 data 会被序列化成对象形式。
 */
export function searchContent({
  type,
  q = '',
  cat = '',
  time = '',
  fast = '',
  ing = [],
  tool = [],
  limit,
  cursor,
} = {}) {
  const params = [['type', type]];
  const push = (key, value) => {
    if (value === undefined || value === null || value === '') return;
    params.push([key, String(value)]);
  };
  push('q', q);
  push('cat', cat);
  push('time', time);
  if (fast) push('fast', '1');
  ing.forEach((name) => push('ing', name));
  tool.forEach((name) => push('tool', name));
  push('limit', limit);
  push('cursor', cursor);
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  return request(`/search?${query}`, { retry: 0 });
}
