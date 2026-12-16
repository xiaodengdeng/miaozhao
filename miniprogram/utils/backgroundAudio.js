/**
 * 背景音频：全局唯一 BackgroundAudioManager，离开页面继续播、锁屏出声、通知栏可控。
 * 详情页只负责把 UI 状态与这里的 store 同步，不在页面里持有播放器实例。
 * 依赖 app.json 的 requiredBackgroundModes: ["audio"]，否则真机退后台会停。
 */

import { track as trackAudio } from './track.js';

const manager = wx.getBackgroundAudioManager();

const state = {
  currentId: null, // 正在（或最后）加载的音频所属内容 id
  currentIndex: -1, // 主音频为 -1；「其他」类型音频列表为媒体下标
  playing: false,
  currentTime: 0,
  duration: 0,
  error: false,
};

// 音频列表上下文：播完自动切下一个（页面卸载后依然生效）
let playlist = null; // { id, items: [{ index, track }], playMode }

const listeners = new Set();

export function getAudioState() {
  return state;
}

export function subscribeAudio(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  listeners.forEach((fn) => fn({ ...state }));
}

/** 切换背景音频：全局只有一个播放器，换 src 会顶掉上一条 */
function loadTrack(id, index, track) {
  state.currentId = id;
  state.currentIndex = index;
  state.currentTime = 0;
  state.duration = track.duration || 0;
  state.playing = false;
  state.error = false;
  notify();
  manager.title = '粮仓光语';
  manager.epname = track.title || '生活妙招';
  manager.singer = '粮仓光语';
  manager.src = track.url;
}

/** 播放/暂停切换：同一内容在播则暂停，否则从头或续播 */
export function toggleAudio(id, audio) {
  if (!audio || !audio.url) return;
  if (state.currentId === id && state.currentIndex === -1) {
    if (state.playing) {
      manager.pause();
      return;
    }
    // 上次加载失败：再点一次（播放按钮或重试）时重设 src 重新拉流，不在错误态上 play
    if (state.error) {
      playlist = null;
      loadTrack(id, -1, audio);
      return;
    }
    manager.play();
    return;
  }
  playlist = null;
  loadTrack(id, -1, audio);
}

/** 按完整媒体列表整理出可播放的音频队列（视频项跳过） */
function makePlaylist(id, mediaList, playMode) {
  const items = (mediaList || [])
    .map((item, i) => ({ index: i, track: item }))
    .filter((item) => item.track.type === 'audio' && item.track.url);
  return { id, items, playMode };
}

/**
 * 音频列表播放（「其他」类型的分组音频）：优先走背景音频
 * @param {string} id 内容 id
 * @param {Array} mediaList 完整媒体列表（index 与页面 wx:for 一致，视频项会被跳过）
 * @param {number} index 当前点击项在 mediaList 中的下标
 * @param {'sequential'|'random'} playMode 播完后的切换方式
 */
export function toggleMediaAudio(id, mediaList, index, playMode = 'sequential') {
  const media = mediaList && mediaList[index];
  if (!media || !media.url) return;
  if (state.currentId === id && state.currentIndex === index) {
    if (state.playing) {
      manager.pause();
      return;
    }
    // 上次加载失败：重设 src 重新拉流，不在错误态上 play
    if (state.error) {
      playlist = makePlaylist(id, mediaList, playMode);
      loadTrack(id, index, media);
      return;
    }
    manager.play();
    return;
  }
  playlist = makePlaylist(id, mediaList, playMode);
  loadTrack(id, index, media);
}

/** 播完后按分组 playMode 计算下一个音频在完整列表中的下标 */
function nextMediaIndex(currentPlaylist, currentIndex) {
  const items = currentPlaylist.items || [];
  const pos = items.findIndex((item) => item.index === currentIndex);
  if (items.length < 2 || pos < 0) return -1;
  if (currentPlaylist.playMode === 'random') {
    const candidates = items.filter((item) => item.index !== currentIndex);
    return candidates[Math.floor(Math.random() * candidates.length)].index;
  }
  return items[(pos + 1) % items.length].index;
}

manager.onCanplay(() => {
  if (state.duration > 0) return;
  setTimeout(() => {
    if (!state.duration && manager.duration) {
      state.duration = manager.duration;
      notify();
    }
  }, 200);
});
manager.onPlay(() => {
  state.playing = true;
  notify();
});
manager.onPause(() => {
  state.playing = false;
  notify();
});
manager.onStop(() => {
  state.playing = false;
  notify();
});
manager.onEnded(() => {
  state.currentTime = state.duration;
  if (playlist) {
    const next = nextMediaIndex(playlist, state.currentIndex);
    const item = next >= 0 ? playlist.items.find((it) => it.index === next) : null;
    if (item) {
      loadTrack(playlist.id, item.index, item.track);
      // 播完自动切下一条时，按该条内容 id 上报播放
      if (item.track.content_id) {
        trackAudio('audio_toggle', { contentId: item.track.content_id, page: 'detail' });
      }
      return;
    }
  }
  state.playing = false;
  notify();
});
manager.onTimeUpdate(() => {
  state.currentTime = manager.currentTime;
  if (!state.duration && manager.duration) state.duration = manager.duration;
  notify();
});
manager.onError(() => {
  state.playing = false;
  state.error = true;
  notify();
});

/** 格式化音频时间：HH:MM:SS */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
