import { getState, setState, subscribe } from '../../utils/store.js';
import { track } from '../../utils/track.js';

Page({
  data: {
    favCount: 0,
    doneTips: 0,
    doneRecipes: 0,
    hasPack: false,
    packStatus: 'idle',
    packError: null,
    aboutVisible: false,
    tasteVisible: false,
    tasteLabel: '未设置',
  },

  onLoad() {
    this.unsubscribeFav = subscribe('favorites', () => this.render());
    this.unsubscribePack = subscribe('pack', () => this.render());
    this.unsubscribeStatus = subscribe('packStatus', () => this.render());
    this.setData({ tasteLabel: this.tasteLabel() });
    this.render();
  },

  onUnload() {
    this.unsubscribeFav?.();
    this.unsubscribePack?.();
    this.unsubscribeStatus?.();
  },

  onShow() {
    track('page_view', { page: 'mine' });
    // 收藏可能在详情页变化，这里只从本地状态重算，不发网络请求
    this.render();
  },

  render() {
    const pack = getState('pack');
    const packStatus = getState('packStatus');
    const favorites = getState('favorites');
    const state = {
      hasPack: Boolean(pack),
      packStatus,
      packError: getState('packError'),
      favCount: 0,
      doneTips: 0,
      doneRecipes: 0,
    };
    if (pack) {
      const tips = new Map((pack.tips || []).map((item) => [item.id, item]));
      const recipes = new Map((pack.recipes || []).map((item) => [item.id, item]));
      const dones = getState('dones');
      // 统计只数仍存在于当前内容包里的记录，内容下线后不计
      state.favCount = favorites.filter((fav) => tips.has(fav.id) || recipes.has(fav.id)).length;
      state.doneTips = dones.filter((done) => tips.has(done.id)).length;
      state.doneRecipes = dones.filter((done) => recipes.has(done.id)).length;
    }
    this.setData(state);
  },

  /** 统计条三栏分别进入对应记录列表，共用 pages/list/index */
  openList(e) {
    const { type } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/list/index?type=${type}` });
  },

  retryPack() {
    getApp().refreshPack();
  },

  showAbout() {
    this.setData({ aboutVisible: true });
  },

  closeAbout() {
    this.setData({ aboutVisible: false });
  },

  /** 口味与忌口：半屏面板多选，只存本机 */
  onTasteTap() {
    this.setData({ tasteVisible: true });
  },

  closeTaste() {
    this.setData({ tasteVisible: false, tasteLabel: this.tasteLabel() });
    track('taste_save', { page: 'mine' });
  },

  tasteLabel() {
    const taste = getState('taste');
    if (!taste.length) return '不忌口';
    return `已设 ${taste.length} 项`;
  },
});
