import { getState, subscribe, markGuideSeen } from '../../utils/store.js';
import { filterTips, tipCounts } from '../../utils/filter.js';
import { rankRecommendations } from '../../utils/recommend.js';
import { track } from '../../utils/track.js';
import { searchContent } from '../../utils/api.js';
import { PAGE_SIZE, mergeById } from '../../utils/pagination.js';

const CATS = [
  { key: 'all', label: '全部' },
  { key: 'clean', label: '清洁去渍' },
  { key: 'wear', label: '衣物护理' },
  { key: 'save', label: '食物保存' },
  { key: 'store', label: '收纳整理' },
  { key: 'house', label: '家居小修' },
  { key: 'sos', label: '应急小常识' },
];

const DEBOUNCE_MS = 300;
const PAGE_LIMIT = PAGE_SIZE.tip;

/**
 * 首屏：内容包先渲染，随后静默拉取服务端第一页替换，首屏不因等网络而空白。
 * 分页：onReachBottom 带 nextCursor 取下一页；筛选条件变化时重置列表与游标。
 */
Page({
  data: {
    q: '',
    cat: '',
    cats: [],
    recommend: [],
    list: [],
    total: 0,
    loading: true,
    hasPack: false,
    packStatus: 'idle',
    packError: null,
    guideSeen: true,
    searching: false,
    searchFailed: false,
    fallbackLocal: false,
    loadingMore: false,
    loadMoreFailed: false,
    showRecommend: true,
    emptyText: '',
    hasMore: false,
    nextCursor: null,
  },

  onLoad() {
    this.seq = 0;
    this.gen = 0;
    this.impressionKey = '';
    this.loadingMoreLock = false;
    this.serverMode = false;
    this.unsubscribePack = subscribe('pack', () => this.syncContent());
    this.unsubscribeStatus = subscribe('packStatus', () => this.syncContent());
    this.unsubscribeGuide = subscribe('guideSeen', (value) => this.setData({ guideSeen: value }));
    this.setData({ guideSeen: getState('guideSeen') });
    this.syncContent();
    // 内容包已先上屏，这里静默取服务端第一页，首屏不等待网络
    this.serverMode = true;
    this.fetchSearch({ silent: true });
  },

  onUnload() {
    clearTimeout(this.searchTimer);
    this.seq += 1;
    this.gen += 1;
    this.unsubscribePack?.();
    this.unsubscribeStatus?.();
    this.unsubscribeGuide?.();
  },

  onShow() {
    track('page_view', { page: 'tip' });
    // 收藏/做过/忌口/浏览记录可能在别的页面变过，回前台时按最新信号重排一次
    const pack = getState('pack');
    if (pack) {
      const recommend = this.buildRecommend(pack.tips);
      this.setData({ recommend });
      this.trackRecommendImpression(recommend);
    }
  },

  /** 推荐排序：内容包为候选池，结合本机信号取前 3 条 */
  buildRecommend(items) {
    return rankRecommendations({ items, type: 'tip', limit: 3 });
  },

  /** 推荐曝光上报：同一批推荐只报一次，避免 setData 重复触发 */
  trackRecommendImpression(recommend) {
    if (!this.data.showRecommend || !recommend || !recommend.length) return;
    const key = recommend.map((item) => item.id).join(',');
    if (key === this.impressionKey) return;
    this.impressionKey = key;
    track('recommend_impression', { page: 'tip', props: { ids: key, type: 'tip' } });
  },

  /** 内容包只作为首屏与弱网降级的数据源，搜索/筛选一律走服务端 */
  syncContent() {
    const pack = getState('pack');
    const packStatus = getState('packStatus');
    const tips = pack ? pack.tips : [];
    const counts = tipCounts(tips, '');
    const cats = CATS.map((item) => ({ ...item, count: counts[item.key] || 0 }));
    const recommend = this.buildRecommend(tips);
    const state = {
      cats,
      recommend,
      hasPack: Boolean(pack),
      packStatus,
      packError: getState('packError'),
      loading: false,
    };

    if (!this.serverMode) {
      const list = filterTips(tips, { cat: this.data.cat, q: this.data.q });
      Object.assign(state, {
        list,
        total: list.length,
        loading: !pack && packStatus !== 'error',
        emptyText: '没有符合条件的妙招，换个说法或点「全部」',
      });
    }
    this.setData(state);
    this.trackRecommendImpression(recommend);
  },

  retryPack() {
    getApp().refreshPack();
  },

  onSearch(e) {
    this.serverMode = true;
    this.setData({ q: e.detail.value.trim() });
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.fetchSearch(), DEBOUNCE_MS);
  },

  onSearchConfirm() {
    clearTimeout(this.searchTimer);
    this.serverMode = true;
    this.fetchSearch();
  },

  onCatTap(e) {
    const key = e.currentTarget.dataset.key;
    const cat = key === 'all' ? '' : this.data.cat === key ? '' : key;
    clearTimeout(this.searchTimer);
    this.serverMode = true;
    this.setData({ cat });
    this.fetchSearch();
  },

  /**
   * 第一页请求：每次筛选条件变化都递增 gen 并重置游标/分页状态。
   * seq 用于丢弃过期响应：连续输入时旧请求后返回也不会覆盖新结果。
   */
  fetchSearch({ silent = false } = {}) {
    const seq = (this.seq += 1);
    const gen = (this.gen += 1);
    this.loadingMoreLock = false;
    const { q, cat } = this.data;
    this.setData({
      searching: !silent,
      searchFailed: false,
      loadingMore: false,
      loadMoreFailed: false,
    });
    // 遮罩式 loading：首屏静默请求不挡内容包上屏；过期请求不能关掉最新请求的遮罩
    if (!silent) wx.showLoading({ title: '加载中', mask: true });

    searchContent({ type: 'tip', q, cat, limit: PAGE_LIMIT })
      .then((data) => {
        if (seq !== this.seq) return;
        wx.hideLoading();
        // 内容包缺失（如首次安装还没拉到）时，用服务端第一页兜底做推荐候选池
        const packTips = getState('pack')?.tips || [];
        const recommend = packTips.length ? this.data.recommend : this.buildRecommend(data.list);
        this.setData({
          list: data.list,
          total: data.total,
          recommend,
          searching: false,
          searchFailed: false,
          fallbackLocal: false,
          hasMore: Boolean(data.has_more),
          nextCursor: data.next_cursor || null,
          showRecommend: !q && !cat,
          emptyText: q ? `没有搜到「${q}」相关的内容，换个说法试试` : '这个分类下还没有内容',
        });
        this.trackRecommendImpression(recommend);
      })
      .catch(() => {
        if (seq !== this.seq) return;
        wx.hideLoading();
        this.applyLocalFallback();
      });
  },

  /** 触底加载下一页：加锁防重复，gen 变化说明第一页已重置，旧响应直接丢弃 */
  onReachBottom() {
    this.loadMore();
  },

  loadMore() {
    if (this.loadingMoreLock) return;
    if (!this.data.hasMore || !this.data.nextCursor) return;
    if (this.data.searching || this.data.fallbackLocal || this.data.searchFailed) return;

    this.loadingMoreLock = true;
    const gen = this.gen;
    const cursor = this.data.nextCursor;
    this.setData({ loadingMore: true, loadMoreFailed: false });

    searchContent({
      type: 'tip',
      q: this.data.q,
      cat: this.data.cat,
      limit: PAGE_LIMIT,
      cursor,
    })
      .then((data) => {
        this.loadingMoreLock = false;
        if (gen !== this.gen) return;
        this.setData({
          list: mergeById(this.data.list, data.list),
          total: data.total,
          hasMore: Boolean(data.has_more),
          nextCursor: data.next_cursor || null,
          loadingMore: false,
          loadMoreFailed: false,
        });
      })
      .catch(() => {
        this.loadingMoreLock = false;
        if (gen !== this.gen) return;
        this.setData({ loadingMore: false, loadMoreFailed: true });
      });
  },

  retryLoadMore() {
    this.loadMore();
  },

  /** 弱网降级：明确告诉用户当前是本地结果；本地是全量，没有分页 */
  applyLocalFallback() {
    const pack = getState('pack');
    const list = pack ? filterTips(pack.tips, { cat: this.data.cat, q: this.data.q }) : [];
    this.setData({
      list,
      total: list.length,
      searching: false,
      fallbackLocal: Boolean(pack),
      searchFailed: !pack,
      loadingMore: false,
      loadMoreFailed: false,
      hasMore: false,
      nextCursor: null,
      showRecommend: !this.data.q && !this.data.cat,
      emptyText: pack ? '本地缓存里没有匹配内容，联网后再试' : '搜索失败，请检查网络后重试',
    });
  },

  retrySearch() {
    this.fetchSearch();
  },

  closeGuide() {
    markGuideSeen();
  },

  openDetail(e) {
    const { id } = e.detail;
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },

  /** 推荐位点击：单独上报，便于和列表点击区分 */
  openRecommend(e) {
    const { id } = e.detail;
    const position = this.data.recommend.findIndex((item) => item.id === id) + 1;
    track('recommend_click', { page: 'tip', contentId: id, props: { position } });
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },
});
