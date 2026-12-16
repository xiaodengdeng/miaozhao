import { sendEvents } from './api.js';

const queue = [];

/** 这些事件立即上报，避免攒够 10 条或退出小程序才发送，播放量/收藏结果能马上看到 */
const FLUSH_NOW = new Set([
  'audio_toggle',
  'video_play',
  'cook_done',
  'favorite_add',
  'favorite_remove',
  'correction_submit',
  'taste_save',
]);

export function track(event, { page = '', contentId = null, props = {} } = {}) {
  queue.push({ event, page, content_id: contentId, props, ts: Date.now() });
  if (queue.length >= 10 || FLUSH_NOW.has(event)) flushEvents();
}

export async function flushEvents() {
  if (!queue.length) return;
  const batch = queue.splice(0, 20);
  try {
    await sendEvents(batch);
  } catch (err) {
    queue.unshift(...batch);
    if (queue.length > 40) queue.length = 40;
    console.warn('[track] 上报失败，留待下次', err);
  }
}

export function pendingEvents() {
  return queue.length;
}
