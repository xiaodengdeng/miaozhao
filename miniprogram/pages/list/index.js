import { getState, subscribe } from '../../utils/store.js';
import { track } from '../../utils/track.js';

/** 三个记录 tab 与「我的」页统计条一一对应，入口参数决定初始 tab，页内可切换 */
const TABS = [
  { key: 'fav', label: '收藏' },
  { key: 'tip', label: '用过的妙招' },
  { key: 'recipe', label: '做过的菜' },
];
const VALID_KEYS = new Set(TABS.map((item) => item.key));

const EMPTY_TEXT = {
  fav: '还没有收藏。看到有用的，在详情页点「收藏」，就会出现在这里。',
  tip: '还没有用过的妙招。在详情页点「照做完了」记一笔，就会出现在这里。',
  recipe: '还没做过菜。做完一道，在详情页点「做完了，记一笔」，就会出现在这里。',
};

Page({
  data: {
    tabs: TABS,
    tab: 'fav',
    items: [],
    loading: true,
    hasPack: false,
    packStatus: 'idle',
    packError: null,
    emptyText: EMPTY_TEXT.fav,
  },

  onLoad(options) {
    const tab = VALID_KEYS.has(options.type) ? options.type : 'fav';
    this.setData({ tab, emptyText: EMPTY_TEXT[tab] });
    this.unsubscribeFav = subscribe('favorites', () => this.render());
    this.unsubscribePack = subscribe('pack', () => this.render());
    this.unsubscribeStatus = subscribe('packStatus', () => this.render());
    this.render();
  },

  onUnload() {
    this.unsubscribeFav?.();
    this.unsubscribePack?.();
    this.unsubscribeStatus?.();
  },

  onShow() {
    track('page_view', { page: 'list' });
    // 从详情页返回时收藏/完成记录可能变化，只从本地状态重算，不发网络请求
    this.render();
  },

  onTabTap(e) {
    const key = e.currentTarget.dataset.key;
    if (!VALID_KEYS.has(key) || key === this.data.tab) return;
    this.setData({ tab: key, emptyText: EMPTY_TEXT[key] });
    this.render();
  },

  render() {
    const pack = getState('pack');
    const packStatus = getState('packStatus');
    this.setData({
      hasPack: Boolean(pack),
      packStatus,
      packError: getState('packError'),
    });
    if (!pack) {
      this.setData({ items: [], loading: packStatus !== 'error' });
      return;
    }
    const tips = new Map((pack.tips || []).map((item) => [item.id, item]));
    const recipes = new Map((pack.recipes || []).map((item) => [item.id, item]));
    const { tab } = this.data;
    let items;
    if (tab === 'fav') {
      items = getState('favorites')
        .map((fav) => tips.get(fav.id) || recipes.get(fav.id))
        .filter(Boolean);
    } else {
      const source = tab === 'tip' ? tips : recipes;
      items = getState('dones')
        .filter((done) => source.has(done.id))
        .map((done) => source.get(done.id));
    }
    this.setData({ items, loading: false });
  },

  retryPack() {
    getApp().refreshPack();
  },

  openDetail(e) {
    const { id } = e.detail;
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },
});
