import { getState, subscribe } from '../../utils/store.js';
import { filterRecipes } from '../../utils/filter.js';
import { rankRecommendations } from '../../utils/recommend.js';
import { track } from '../../utils/track.js';
import { searchContent } from '../../utils/api.js';
import { PAGE_SIZE, mergeById } from '../../utils/pagination.js';

const INGREDIENTS = ['鸡蛋', '番茄'];
const DEBOUNCE_MS = 300;
const PAGE_LIMIT = PAGE_SIZE.recipe;

/**
 * 首屏：内容包先渲染，随后静默拉服务端第一页替换；分页与筛选重置规则同妙招页。
 */
Page({
  data: {
    q: '',
    time: '',
    fast: false,
    ing: [],
    ingredients: INGREDIENTS.map((name) => ({ name, on: false })),
    recommend: [],
    list: [],
    total: 0,
    loading: true,
    hasPack: false,
    packStatus: 'idle',
    packError: null,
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
    this.syncContent();
    // 内容包先上屏，静默取服务端第一页
    this.serverMode = true;
    this.fetchSearch({ silent: true });
  },

  onUnload() {
    clearTimeout(this.searchTimer);
    this.seq += 1;
    this.gen += 1;
    this.unsubscribePack?.();
    this.unsubscribeStatus?.();
  },

  onShow() {
    track('page_view', { page: 'cook' });
    // 收藏/做过/忌口/浏览记录可能在别的页面变过，回前台时按最新信号重排一次
    const pack = getState('pack');
    if (pack) {
      const recommend = this.buildRecommend(pack.recipes);
      this.setData({ recommend });
      this.trackRecommendImpression(recommend);
    }
  },

  /** 推荐排序：内容包为候选池，结合本机信号取前 3 条 */
  buildRecommend(items) {
    return rankRecommendations({ items, type: 'recipe', limit: 3 });
  },

  /** 推荐曝光上报：同一批推荐只报一次 */
  trackRecommendImpression(recommend) {
    if (!this.data.showRecommend || !recommend || !recommend.length) return;
    const key = recommend.map((item) => item.id).join(',');
    if (key === this.impressionKey) return;
    this.impressionKey = key;
    track('recommend_impression', { page: 'cook', props: { ids: key, type: 'recipe' } });
  },

  /** 内容包只用于首屏与弱网降级，筛选/搜索一律请求服务端 */
  syncContent() {
    const pack = getState('pack');
    const packStatus = getState('packStatus');
    const recipes = pack ? pack.recipes : [];
    const recommend = this.buildRecommend(recipes);
    const state = {
      recommend,
      hasPack: Boolean(pack),
      packStatus,
      packError: getState('packError'),
      loading: false,
    };

    if (!this.serverMode) {
      const list = filterRecipes(recipes, {
        time: this.data.time,
        fast: this.data.fast,
        ing: this.data.ing,
        q: this.data.q,
      });
      Object.assign(state, {
        list,
        total: list.length,
        loading: !pack && packStatus !== 'error',
        emptyText: '没有符合的菜谱，去掉一个条件试试',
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

  toggleTime() {
    clearTimeout(this.searchTimer);
    this.serverMode = true;
    this.setData({ time: this.data.time === '20' ? '' : '20' });
    this.fetchSearch();
  },

  toggleFast() {
    clearTimeout(this.searchTimer);
    this.serverMode = true;
    this.setData({ fast: !this.data.fast });
    this.fetchSearch();
  },

  toggleIng(e) {
    const name = e.currentTarget.dataset.name;
    const ingredients = this.data.ingredients.map((item) =>
      item.name === name ? { ...item, on: !item.on } : item,
    );
    clearTimeout(this.searchTimer);
    this.serverMode = true;
    this.setData({ ingredients, ing: ingredients.filter((item) => item.on).map((item) => item.name) });
    this.fetchSearch();
  },

  /** 第一页请求：筛选条件任意变化都重置列表与游标；seq 丢弃过期响应 */
  fetchSearch({ silent = false } = {}) {
    const seq = (this.seq += 1);
    const gen = (this.gen += 1);
    this.loadingMoreLock = false;
    const { q, time, fast, ing } = this.data;
    const hasFilter = Boolean(q || time || fast || ing.length);
    this.setData({
      searching: !silent,
      searchFailed: false,
      loadingMore: false,
      loadMoreFailed: false,
    });
    // 遮罩式 loading：首屏静默请求不挡内容包上屏；过期请求不能关掉最新请求的遮罩
    if (!silent) wx.showLoading({ title: '加载中', mask: true });

    searchContent({
      type: 'recipe',
      q,
      time,
      fast: fast ? '1' : '',
      ing,
      limit: PAGE_LIMIT,
    })
      .then((data) => {
        if (seq !== this.seq) return;
        wx.hideLoading();
        // 内容包缺失（如首次安装还没拉到）时，用服务端第一页兜底做推荐候选池
        const packRecipes = getState('pack')?.recipes || [];
        const recommend = packRecipes.length ? this.data.recommend : this.buildRecommend(data.list);
        this.setData({
          list: data.list,
          total: data.total,
          recommend,
          searching: false,
          searchFailed: false,
          fallbackLocal: false,
          hasMore: Boolean(data.has_more),
          nextCursor: data.next_cursor || null,
          showRecommend: !hasFilter,
          emptyText: q ? `没有搜到「${q}」相关的菜谱，换个说法试试` : '当前条件下没有菜谱，去掉一个条件试试',
        });
        this.trackRecommendImpression(recommend);
      })
      .catch(() => {
        if (seq !== this.seq) return;
        wx.hideLoading();
        this.applyLocalFallback();
      });
  },

  /** 触底加载下一页：加锁防重复，gen 变化说明第一页已重置 */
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
      type: 'recipe',
      q: this.data.q,
      time: this.data.time,
      fast: this.data.fast ? '1' : '',
      ing: this.data.ing,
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

  /** 弱网降级：明确告知这是本地缓存结果；本地是全量，关闭分页 */
  applyLocalFallback() {
    const pack = getState('pack');
    const list = pack
      ? filterRecipes(pack.recipes, {
          time: this.data.time,
          fast: this.data.fast,
          ing: this.data.ing,
          q: this.data.q,
        })
      : [];
    const hasFilter = Boolean(
      this.data.q || this.data.time || this.data.fast || this.data.ing.length,
    );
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
      showRecommend: !hasFilter,
      emptyText: pack ? '本地缓存里没有匹配菜谱，联网后再试' : '搜索失败，请检查网络后重试',
    });
  },

  retrySearch() {
    this.fetchSearch();
  },

  openDetail(e) {
    const { id } = e.detail;
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },

  /** 推荐位点击：单独上报，便于和列表点击区分 */
  openRecommend(e) {
    const { id } = e.detail;
    const position = this.data.recommend.findIndex((item) => item.id === id) + 1;
    track('recommend_click', { page: 'cook', contentId: id, props: { position } });
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },
});
