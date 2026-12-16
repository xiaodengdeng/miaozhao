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
    audioCurrent: 0, // 播放进度（秒）
    audioSliderValue: 0, // 滑块位置，拖动时单独更新，避免被播放进度拉回
    audioDuration: 0,
    audioRemainText: '00:00:00', // 倒计时（剩余时长）
    audioDurationText: '00:00:00',
    audioIsMine: false, // 全局播放器正在播的就是当前这条
    audioError: '', // 播放失败提示，带重试入口
    // 其他类型多音频：同样走全局背景音频，同一时间只播一个
    mediaAudioIndex: -1,
    mediaAudioPlaying: false,
    mediaAudioCurrent: 0,
    mediaAudioDuration: 0,
    mediaAudioRemainText: '00:00:00',
    mediaAudioDurationText: '00:00:00',
    mediaAudioError: '',
    mediaDurationTexts: [], // 各音频总时长（HH:MM:SS），与 media 下标对齐
  },

  onLoad(options) {
    this.id = options.id;
    this.audioSeeking = false; // 主音频进度条拖动中
    this.mediaSeeking = false; // 分组音频进度条拖动中
    this.audioSecond = -1; // 上次回写的整数秒，用于进度节流
    this.audioDurationMark = -1; // 上次回写的总时长
    this.autoPlayAttempted = false; // 每个页面实例只自动起播一次
    this.autoPlayStarted = false; // 自动起播是否真的播起来
    this.autoPlayIndex = -1; // 自动起播的目标：-1 主音频，>=0 分组音频下标
    this.autoPlayHint = ''; // 主音频自动起播未成功的提示
    this.mediaAutoPlayHint = ''; // 分组音频自动起播未成功的提示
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

  /** 从其他页面或后台回来：只按全局播放器状态同步进度，不重新起播 */
  onShow() {
    this.syncAudio(getAudioState());
  },

  onUnload() {
    clearTimeout(this.autoPlayTimer);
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
        this.autoPlay(item);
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
        this.syncAudio(getAudioState());
        this.autoPlay(cached);
      });
  },

  /**
   * 详情加载完成后自动起播一次：普通内容播主音频，「其他」类型播第一条分组音频。
   * 每个页面实例只尝试一次，onShow 与状态同步都不会再次触发；
   * 全局播放器本来就是这一条时（在播或暂停）只续播/同步，不打断。
   */
  autoPlay(item) {
    if (!item) return;
    const audio = getAudioState();

    if (item.type === 'other') {
      const list = item.media || [];
      const index = list.findIndex((media) => media.type === 'audio' && media.url);
      if (index < 0 || this.autoPlayAttempted) return;
      this.autoPlayAttempted = true;
      this.autoPlayIndex = index;
      const playMode = item.group?.playMode || 'sequential';
      if (audio.currentId === this.id && audio.currentIndex === index) return;
      toggleMediaAudio(this.id, list, index, playMode);
      this.watchAutoPlay();
      return;
    }

    if (!item.audio || !item.audio.url || this.autoPlayAttempted) return;
    this.autoPlayAttempted = true;
    this.autoPlayIndex = -1;
    if (audio.currentId === this.id && audio.currentIndex === -1) return;
    toggleAudio(this.id, { ...item.audio, title: item.title });
    this.watchAutoPlay();
  },

  /**
   * 自动起播兜底：起播请求发出后既没播起来也没报错（被系统/微信静默拦截），
   * 给一次可见提示，让用户手动点「播放」。真的播起来或失败时不打扰。
   */
  watchAutoPlay() {
    clearTimeout(this.autoPlayTimer);
    this.autoPlayTimer = setTimeout(() => {
      const audio = getAudioState();
      if (this.autoPlayStarted || audio.playing || audio.error) return;
      if (audio.currentId !== this.id || audio.currentIndex !== this.autoPlayIndex) return;
      if (this.autoPlayIndex < 0) this.autoPlayHint = '自动播放没起来，点播放按钮开始';
      else this.mediaAutoPlayHint = '自动播放没起来，点播放按钮开始';
      this.syncAudio(audio);
    }, 2000);
  },

  /** 全局音频状态 → 页面 UI；只有播的是当前这条才显示进度 */
  syncAudio(audio) {
    if (audio.currentId !== this.id) {
      this.audioSecond = -1;
      this.audioDurationMark = -1;
      this.autoPlayHint = '';
      this.mediaAutoPlayHint = '';
      this.setData({
        audioIsMine: false,
        audioPlaying: false,
        audioError: '',
        audioSliderValue: 0,
        audioRemainText: '00:00:00',
        mediaAudioIndex: -1,
        mediaAudioPlaying: false,
        mediaAudioCurrent: 0,
        mediaAudioDuration: 0,
        mediaAudioRemainText: '00:00:00',
        mediaAudioDurationText: '00:00:00',
        mediaAudioError: '',
      });
      return;
    }
    const isMedia = audio.currentIndex >= 0;
    const current = Math.max(0, audio.currentTime || 0);
    const second = Math.floor(current);
    const duration = audio.duration || 0;
    const remain = Math.max(0, duration - current);
    if (audio.playing) {
      // 真的播起来了：记下自动起播已生效，并清掉兜底提示
      if (audio.currentIndex === this.autoPlayIndex) this.autoPlayStarted = true;
      if (isMedia) this.mediaAutoPlayHint = '';
      else this.autoPlayHint = '';
    }
    const patch = {
      audioIsMine: !isMedia,
      audioPlaying: !isMedia && audio.playing,
      audioError: isMedia ? '' : audio.error ? '语音加载失败，点播放再听一次' : this.autoPlayHint,
      audioDuration: isMedia ? 0 : duration,
      audioDurationText: formatClock(isMedia ? 0 : duration),
      mediaAudioIndex: isMedia ? audio.currentIndex : -1,
      mediaAudioPlaying: isMedia && audio.playing,
      mediaAudioDuration: isMedia ? duration : 0,
      mediaAudioDurationText: formatClock(isMedia ? duration : 0),
      mediaAudioError: isMedia ? (audio.error ? '这段音频加载失败，点播放再听一次' : this.mediaAutoPlayHint) : '',
    };
    // 进度回写节流：整数秒没变就不刷新，避免 onTimeUpdate 每 250ms 拉一次 setData
    if (second !== this.audioSecond || duration !== this.audioDurationMark) {
      this.audioSecond = second;
      this.audioDurationMark = duration;
      if (isMedia) {
        // 拖动过程中不被 onTimeUpdate 拉回，松手后再跟随实际进度
        if (!this.mediaSeeking) {
          patch.mediaAudioCurrent = current;
          patch.mediaAudioRemainText = formatClock(remain);
        }
      } else if (!this.audioSeeking) {
        patch.audioCurrent = current;
        patch.audioSliderValue = current;
        patch.audioRemainText = formatClock(remain);
      }
    }
    this.setData(patch);
  },

  onAudioToggle() {
    const { item } = this.data;
    if (!item || !item.audio) return;
    // 用户手动点了播放：撤掉自动起播兜底提示
    clearTimeout(this.autoPlayTimer);
    this.autoPlayHint = '';
    toggleAudio(this.id, { ...item.audio, title: item.title });
    track('audio_toggle', { contentId: this.id, page: 'detail' });
  },

  /** 拖动主音频进度条：只更新滑块位置，不写播放进度，松手前不 seek */
  onAudioChanging(e) {
    this.audioSeeking = true;
    this.setData({ audioSliderValue: e.detail.value });
  },

  /** 松开进度条：背景音频管理器只有整秒 seek，seek 后清拖动标记 */
  onAudioSeek(e) {
    // 不是当前这条在播时不能 seek：清标记并复位滑块，避免卡在拖动态
    if (!this.data.audioIsMine) {
      this.audioSeeking = false;
      this.setData({ audioSliderValue: 0 });
      return;
    }
    const value = Math.floor(e.detail.value);
    const duration = this.data.audioDuration || 0;
    this.audioSeeking = false;
    // seek 落地前的旧进度不再回写，避免松手瞬间回弹
    this.audioSecond = value;
    wx.getBackgroundAudioManager().seek(value);
    this.setData({
      audioCurrent: value,
      audioSliderValue: value,
      audioRemainText: formatClock(duration - value),
    });
  },

  /** 播放失败重试（也用于自动起播被拦后的手动「播放」） */
  onAudioRetry() {
    const { item } = this.data;
    if (!item || !item.audio) return;
    this.audioSeeking = false;
    this.autoPlayHint = '';
    toggleAudio(this.id, { ...item.audio, title: item.title });
  },

  /** 「其他」类型的分组音频：同样走全局背景音频，离开页面可继续播放 */
  onMediaAudioToggle(e) {
    const index = Number(e.currentTarget.dataset.index);
    const list = this.data.item?.media || [];
    const media = list[index];
    if (!media || media.type !== 'audio') return;
    // 用户手动点了播放：撤掉自动起播兜底提示
    clearTimeout(this.autoPlayTimer);
    this.mediaAutoPlayHint = '';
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
    const value = Math.floor(e.detail.value);
    // seek 落地前的旧进度不再回写，避免松手瞬间回弹
    this.audioSecond = value;
    wx.getBackgroundAudioManager().seek(value);
    const duration = this.data.mediaAudioDuration || this.data.item?.media?.[index]?.duration || 0;
    this.setData({
      mediaAudioCurrent: value,
      mediaAudioRemainText: formatClock(duration - value),
    });
  },

  /** 分组音频播放失败重试（也用于自动起播被拦后的手动「播放」） */
  onMediaAudioRetry(e) {
    const index = Number(e.currentTarget.dataset.index);
    const item = this.data.item;
    const list = item?.media || [];
    const media = list[index];
    if (!media || media.type !== 'audio') return;
    this.mediaSeeking = false;
    this.mediaAutoPlayHint = '';
    toggleMediaAudio(this.id, list, index, item?.group?.playMode || 'sequential');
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
