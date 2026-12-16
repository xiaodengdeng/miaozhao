import { request } from '../../utils/request.js';
import { findContent, isFavorite, recordView, subscribe, toggleFavorite } from '../../utils/store.js';
import { getAudioState, subscribeAudio, toggleAudio, toggleMediaAudio, formatClock } from '../../utils/backgroundAudio.js';
import { tasteMarksOf } from '../../utils/tasteMatch.js';
import { track } from '../../utils/track.js';

Page({
  data: {
    id: '',
    item: null,
    loading: true,
    error: '',
    favorite: false,
    meta: [],
    feedbackVisible: false,
    feedbackMode: 'done',
    tasteMarks: [],
    // 背景音频 UI 状态：与全局播放器 store 同步
    audioPlaying: false,
    audioCurrent: 0,
    audioDuration: 0,
    audioRemainText: '00:00:00', // 倒计时（剩余时长）
    audioDurationText: '00:00:00',
    audioIsMine: false, // 全局播放器正在播的就是当前这条
    // 其他类型多音频：同样走全局背景音频，同一时间只播一个
    mediaAudioIndex: -1,
    mediaAudioPlaying: false,
    mediaAudioCurrent: 0,
    mediaAudioDuration: 0,
    mediaAudioRemainText: '00:00:00',
    mediaAudioDurationText: '00:00:00',
    mediaDurationTexts: [], // 各音频总时长（HH:MM:SS），与 media 下标对齐
  },

  onLoad(options) {
    this.id = options.id;
    this.autoPlayed = false;
    this.setData({ id: options.id, favorite: isFavorite(this.id) });
    this.unsubscribeFav = subscribe('favorites', () => {
      this.setData({ favorite: isFavorite(this.id) });
    });
    this.unsubscribeAudio = subscribeAudio((audio) => this.syncAudio(audio));
    // 打开右上角菜单的「转发给朋友 / 分享到朋友圈」入口
    wx.showShareMenu({ withShareTicket: true });
    track('detail_open', { contentId: this.id, page: 'detail' });
    this.load();
  },

  onUnload() {
    this.unsubscribeFav?.();
    this.unsubscribeAudio?.();
  },

  /** 「其他」类型不进入列表，仅支持通过转发分享打开详情 */
  onShareAppMessage() {
    const item = this.data.item;
    return {
      title: item?.title || '粮仓光语',
      path: `/pages/detail/index?id=${this.id}`,
    };
  },

  /** 分享到朋友圈：单页模式会带 query 打开本详情页；封面缺失时用默认截图 */
  onShareTimeline() {
    const item = this.data.item;
    const share = {
      title: item?.title || '粮仓光语',
      query: `id=${this.id}`,
    };
    if (item?.cover_url) share.imageUrl = item.cover_url;
    return share;
  },

  load() {
    this.setData({ loading: true, error: '' });
    request(`/contents/${this.id}`)
      .then((item) => {
        this.setData({
          item,
          loading: false,
          meta: this.buildMeta(item),
          tasteMarks: tasteMarksOf(item.taste_tags),
          mediaDurationTexts: (item.media || []).map((media) => formatClock(media.duration)),
        });
        wx.setNavigationBarTitle({
          title: item.type === 'tip' ? '这事怎么办' : item.type === 'recipe' ? '这道怎么做' : '详情',
        });
        recordView(item);
        this.syncAudio(getAudioState());
        this.autoplayAudio(item);
      })
      .catch(() => {
        const cached = findContent(this.id);
        if (cached) recordView(cached);
        this.setData({
          item: cached || null,
          loading: false,
          error: cached ? '详情没拉下来，先看已缓存的摘要' : '内容没找到，回去再试一次',
          tasteMarks: tasteMarksOf(cached?.taste_tags),
          mediaDurationTexts: ((cached && cached.media) || []).map((media) => formatClock(media.duration)),
        });
        this.autoplayAudio(cached);
      });
  },

  /**
   * 进入详情自动播放：普通内容播主音频，「其他」类型播第一条分组音频。
   * 每次打开页面只尝试一次；若全局播放器本来就是这条，只在暂停时续播，不打断正在播的音频。
   */
  autoplayAudio(item) {
    if (!item || this.autoPlayed) return;
    const audio = getAudioState();

    if (item.type === 'other') {
      const list = item.media || [];
      const index = list.findIndex((media) => media.type === 'audio' && media.url);
      if (index < 0) return;
      this.autoPlayed = true;
      const playMode = item.group?.playMode || 'sequential';
      // 同一条且在播就不打断；同一条但暂停则续播，其他情况从头播
      if (audio.currentId === this.id && audio.currentIndex === index && audio.playing) return;
      toggleMediaAudio(this.id, list, index, playMode);
      track('audio_toggle', { contentId: list[index].content_id || this.id, page: 'detail' });
      return;
    }

    if (!item.audio || !item.audio.url) return;
    this.autoPlayed = true;
    if (audio.currentId === this.id && audio.currentIndex === -1 && audio.playing) return;
    toggleAudio(this.id, { ...item.audio, title: item.title });
  },

  /** 全局音频状态 → 页面 UI；只有播的是当前这条才显示进度 */
  syncAudio(audio) {
    if (audio.currentId !== this.id) {
      this.setData({
        audioIsMine: false,
        audioPlaying: false,
        audioRemainText: '00:00:00',
        mediaAudioIndex: -1,
        mediaAudioPlaying: false,
        mediaAudioCurrent: 0,
        mediaAudioDuration: 0,
        mediaAudioRemainText: '00:00:00',
        mediaAudioDurationText: '00:00:00',
      });
      return;
    }
    const isMedia = audio.currentIndex >= 0;
    const remain = Math.max(0, (audio.duration || 0) - (audio.currentTime || 0));
    this.setData({
      audioIsMine: !isMedia,
      audioPlaying: !isMedia && audio.playing,
      audioCurrent: isMedia ? 0 : audio.currentTime,
      audioDuration: isMedia ? 0 : audio.duration,
      audioRemainText: formatClock(isMedia ? 0 : remain),
      audioDurationText: formatClock(isMedia ? 0 : audio.duration),
      mediaAudioIndex: isMedia ? audio.currentIndex : -1,
      mediaAudioPlaying: isMedia && audio.playing,
      // 拖动过程中不被 onTimeUpdate 拉回，松手后再跟随实际进度
      mediaAudioCurrent: isMedia ? (this.mediaSeeking ? this.data.mediaAudioCurrent : audio.currentTime) : 0,
      mediaAudioDuration: isMedia ? audio.duration : 0,
      mediaAudioRemainText: formatClock(isMedia ? remain : 0),
      mediaAudioDurationText: formatClock(isMedia ? audio.duration : 0),
    });
  },

  onAudioToggle() {
    const { item } = this.data;
    if (!item || !item.audio) return;
    toggleAudio(this.id, { ...item.audio, title: item.title });
    track('audio_toggle', { contentId: this.id, page: 'detail' });
  },

  /** 拖动进度条：背景音频管理器只有整秒 seek */
  onAudioSeek(e) {
    if (!this.data.audioIsMine) return;
    const manager = wx.getBackgroundAudioManager();
    const { value } = e.detail;
    manager.seek(Math.floor(value));
    const duration = this.data.audioDuration || 0;
    this.setData({ audioCurrent: value, audioRemainText: formatClock(duration - value) });
  },

  /** 「其他」类型的分组音频：同样走全局背景音频，离开页面可继续播放 */
  onMediaAudioToggle(e) {
    const index = Number(e.currentTarget.dataset.index);
    const list = this.data.item?.media || [];
    const media = list[index];
    if (!media || media.type !== 'audio') return;
    toggleMediaAudio(this.id, list, index, this.data.item?.group?.playMode || 'sequential');
    // 分组音频按媒体所属内容 id 归集播放量，缺省回退到当前详情 id
    track('audio_toggle', { contentId: media.content_id || this.id, page: 'detail' });
  },

  /** 拖动分组音频进度条：拖动中先只更新展示，松手后再 seek */
  onMediaAudioChanging(e) {
    this.mediaSeeking = true;
    this.setData({ mediaAudioCurrent: e.detail.value });
  },

  onMediaAudioSeek(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.mediaSeeking = false;
    // 只有当前已加载的那条音频可以拖动
    if (this.data.mediaAudioIndex !== index) return;
    const { value } = e.detail;
    wx.getBackgroundAudioManager().seek(Math.floor(value));
    const duration = this.data.mediaAudioDuration || this.data.item?.media?.[index]?.duration || 0;
    this.setData({
      mediaAudioCurrent: value,
      mediaAudioRemainText: formatClock(duration - value),
    });
  },

  /** 视频播完后，按分组 playMode 自动切下一个 */
  onMediaVideoEnded(e) {
    const index = Number(e.currentTarget.dataset.index);
    const list = this.data.item?.media || [];
    const indexes = list.map((m, i) => (m.type === 'video' ? i : -1)).filter((i) => i >= 0);
    if (indexes.length < 2) return;
    let next;
    if (this.data.item?.group?.playMode === 'random') {
      const candidates = indexes.filter((i) => i !== index);
      next = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      const pos = indexes.indexOf(index);
      next = indexes[(pos + 1) % indexes.length];
    }
    wx.createVideoContext(`media-video-${next}`, this).play();
  },

  buildMeta(item) {
    if (item.type === 'tip') return [item.steps_count ? `${item.steps_count} 步` : '', item.time_hint].filter(Boolean);
    if (item.type === 'other') return item.time_hint ? [item.time_hint] : [];
    return [
      `${item.total_minutes} 分钟`,
      item.servings,
      item.difficultyLabel,
      item.categoryLabel,
    ].filter(Boolean);
  },

  toggleFav() {
    const favorite = toggleFavorite(this.id);
    wx.showToast({ title: favorite ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  retry() {
    this.load();
  },

  openDone() {
    this.setData({ feedbackVisible: true, feedbackMode: 'done' });
  },

  openCorrection() {
    this.setData({ feedbackVisible: true, feedbackMode: 'correction' });
  },

  closeFeedback() {
    this.setData({ feedbackVisible: false });
  },
});
