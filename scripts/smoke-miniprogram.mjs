import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(import.meta.dirname, '..');
const mini = path.join(root, 'miniprogram');
const base = 'http://127.0.0.1:3010/v1';

// 原生 tabBar 配置检查：无 custom、默认妙招、顺序/图标/配色齐全、无自定义组件残留
const appJson = JSON.parse(fs.readFileSync(path.join(mini, 'app.json'), 'utf8'));
assert.equal(appJson.tabBar.custom, undefined, '已去掉 custom: true');
assert.equal(appJson.entryPagePath, 'pages/tip/index', '冷启动默认停在妙招');
assert.deepEqual(appJson.tabBar.list.map((item) => item.text), ['烹饪', '妙招', '我的']);
assert.deepEqual(
  appJson.tabBar.list.map((item) => item.pagePath),
  ['pages/cook/index', 'pages/tip/index', 'pages/mine/index'],
);
assert.equal(appJson.tabBar.color, '#8C857C');
assert.equal(appJson.tabBar.selectedColor, '#C4532E');
assert.equal(appJson.tabBar.backgroundColor, '#FBF7F0');
for (const item of appJson.tabBar.list) {
  assert.ok(fs.existsSync(path.join(mini, item.iconPath)), `${item.iconPath} 存在`);
  assert.ok(fs.existsSync(path.join(mini, item.selectedIconPath)), `${item.selectedIconPath} 存在`);
}
const legacyTabDir = ['custom', 'tab', 'bar'].join('-');
assert.equal(fs.existsSync(path.join(mini, legacyTabDir)), false, '自定义 tab 组件目录已删除');

// 全部 JSON 可解析
const pending = [mini];
while (pending.length) {
  const dir = pending.pop();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) pending.push(full);
    else if (entry.name.endsWith('.json')) JSON.parse(fs.readFileSync(full, 'utf8'));
  }
}

// 禁用 emoji 当图标：UI 图标一律走 assets/icons 的 SVG
for (const name of ['search.svg', 'heart-line.svg', 'heart-fill.svg', 'check.svg', 'chevron-right.svg']) {
  assert.ok(fs.existsSync(path.join(mini, 'assets/icons', name)), `${name} 存在`);
}
const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;
const sources = [];
const scan = [path.join(mini, 'pages'), path.join(mini, 'components'), path.join(mini, 'utils')];
while (scan.length) {
  const dir = scan.pop();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) scan.push(full);
    else if (/\.(wxml|wxss|js)$/.test(entry.name)) sources.push(full);
  }
}
const offenders = sources
  .filter((file) => emojiPattern.test(fs.readFileSync(file, 'utf8')))
  .map((file) => path.relative(mini, file));
assert.deepEqual(offenders, [], '界面文件不得包含 emoji 图标');

const storage = new Map();
const toasts = [];
// 背景音频管理器 stub：src 赋值即自动播放（对齐真机行为）
globalThis.__bgAudio = {
  src: '',
  title: '',
  epname: '',
  singer: '',
  duration: 15,
  currentTime: 0,
  _cbs: {},
  play() { this._cbs.play?.(); },
  pause() { this._cbs.pause?.(); },
  seek(sec) { this.currentTime = sec; this._cbs.time?.(); },
  onCanplay(cb) { this._cbs.can = cb; },
  onPlay(cb) { this._cbs.play = cb; },
  onPause(cb) { this._cbs.pause = cb; },
  onStop(cb) { this._cbs.stop = cb; },
  onEnded(cb) { this._cbs.ended = cb; },
  onTimeUpdate(cb) { this._cbs.time = cb; },
  onError(cb) { this._cbs.err = cb; },
};
Object.defineProperty(globalThis.__bgAudio, 'src', {
  set(value) {
    this._src = value;
    if (value) setTimeout(() => this._cbs.play?.(), 0);
  },
  get() {
    return this._src;
  },
});
globalThis.__requests = [];
globalThis.wx = {
  request({ url, method = 'GET', data, header, success, fail }) {
    globalThis.__requests.push(url);
    // 弱网降级与竞态测试用：__failRequests 强制失败，__delayRules 让指定请求晚返回
    if (globalThis.__failRequests) {
      setTimeout(() => fail({ errMsg: 'request:fail timeout' }), 0);
      return;
    }
    const query = method === 'GET' && data ? '?' + new URLSearchParams(data).toString() : '';
    const body = method === 'GET' ? undefined : JSON.stringify(data ?? {});
    const run = () =>
      fetch(url + query, {
        method,
        body,
        headers: { 'content-type': 'application/json', ...(header || {}) },
      })
        .then(async (res) => {
          if (res.status === 304) return success({ statusCode: 304, data: null });
          const json = await res.json();
          success({ statusCode: res.status, data: json });
        })
        .catch(() => fail({ errMsg: 'fetch failed' }));
    const delay = (globalThis.__delayRules || []).find((rule) => url.includes(rule.match));
    if (delay) setTimeout(run, delay.ms);
    else run();
  },
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getNetworkType: ({ success }) => success({ networkType: '4g' }),
  onNetworkStatusChange: () => {},
  navigateTo: () => {},
  setNavigationBarTitle: () => {},
  showShareMenu: () => {},
  createVideoContext: () => ({ play() {} }),
  showToast: (opts) => toasts.push(opts.title),
  showModal: () => {},
  showLoading: (opts) => toasts.push(`loading:${opts.title}`),
  hideLoading: () => toasts.push('loading:hide'),
  getBackgroundAudioManager: () => globalThis.__bgAudio,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (check, label) => {
  for (let i = 0; i < 50; i += 1) {
    if (check()) return;
    await sleep(100);
  }
  throw new Error(`超时：${label}`);
};

let pageOptions;
globalThis.Page = (options) => {
  pageOptions = options;
};
let appOptions;
globalThis.App = (options) => {
  appOptions = options;
};

const load = async (relative) => import(pathToFileURL(path.join(root, 'miniprogram', relative)).href);

const makePage = (options) => {
  const instance = {
    ...options,
    data: { ...options.data },
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  return instance;
};

const config = await import(pathToFileURL(path.join(root, 'miniprogram/config.js')).href);
// 开发版必须打本机服务，否则开发机上的冒烟会悄悄打到线上域名
assert.equal(config.ENV_VERSION, 'develop', 'stub 账号信息为开发版');
assert.equal(config.API_BASE, base, '开发版请求地址是本机服务');
await load('app.js');
const app = { ...appOptions };
app.onLaunch();
await waitFor(() => storage.get('lc_pack_v1'), '内容包落盘');

const { getState, setState } = await import(pathToFileURL(path.join(root, 'miniprogram/utils/store.js')).href);
const pack = getState('pack');
assert.ok(pack.version >= 1, `内容包版本（后台发布过则 >1，当前 v${pack.version}）`);
assert.equal(pack.tips.length, 7);
assert.equal(pack.recipes.length, 4);
assert.ok(pack.recipes[0].ingredients_main.includes('鸡蛋'));

pageOptions = undefined;
await load('pages/tip/index.js');
const tip = makePage(pageOptions);
tip.onLoad();
await waitFor(() => tip.data.list.length === 5 && !tip.data.searching, '妙招首屏第一页');
assert.equal(tip.data.list.length, 5, '妙招第一页 5 条');
assert.equal(tip.data.total, 7);
assert.equal(tip.data.hasMore, true, '还有下一页');
assert.ok(tip.data.nextCursor, '拿到下一页游标');
assert.equal(tip.data.recommend.length, 3);
assert.equal(tip.data.cats.find((item) => item.key === 'all').count, 7);
assert.equal(tip.data.showRecommend, true, '默认展示推荐位');

// 上拉加载：连续两次触底只发一次请求，第二页 2 条后显示没有更多
const beforeLoadMore = globalThis.__requests.length;
tip.onReachBottom();
assert.equal(tip.data.loadingMore, true, '触底立即进入底部加载提示（翻页不用遮罩）');
assert.ok(!toasts.slice(-2).includes('loading:加载中'), '翻页不弹遮罩 loading');
tip.onReachBottom();
await waitFor(() => !tip.data.loadingMore && tip.data.list.length === 7, '触底第二页');
assert.equal(globalThis.__requests.length - beforeLoadMore, 1, '快速连续触底只发一次请求');
assert.equal(tip.data.loadMoreFailed, false);
assert.equal(tip.data.hasMore, false, '底部显示没有更多了');
assert.equal(tip.data.nextCursor, null);
assert.equal(new Set(tip.data.list.map((item) => item.id)).size, 7, '拼页按 id 去重');
// 已到底后再次触底不再发请求
const afterDone = globalThis.__requests.length;
tip.onReachBottom();
await sleep(80);
assert.equal(globalThis.__requests.length, afterDone, '到底后不再请求');
// 切 tab 再回来：页面状态不被重置
tip.onShow();
assert.equal(tip.data.list.length, 7, '切 tab 回来保留已加载分页');
assert.equal(tip.data.hasMore, false);

// 筛选变化重置：不能把新条件的第二页拼到旧结果后面
tip.onCatTap({ currentTarget: { dataset: { key: 'wear' } } });
await waitFor(() => !tip.data.searching && tip.data.list.length === 1, '分类筛选');
assert.ok(toasts.includes('loading:加载中') && toasts.includes('loading:hide'), '搜索用遮罩 loading 且正常关闭');
assert.equal(tip.data.list[0].id, 't-coffee');
assert.equal(tip.data.showRecommend, false, '筛选时收起推荐位');
assert.equal(tip.data.hasMore, false);

// 取消分类 → 回到第一页 5 条，而不是残留第二页
tip.onCatTap({ currentTarget: { dataset: { key: 'wear' } } });
await waitFor(() => !tip.data.searching && tip.data.list.length === 5, '取消分类');
assert.equal(tip.data.hasMore, true);

// 关键词搜索同样分页：命中 6 条的词，翻页 5 + 1
tip.onSearch({ detail: { value: '别' } });
await sleep(350);
await waitFor(() => !tip.data.searching && tip.data.list.length === 5, '关键词第一页');
tip.onReachBottom();
await waitFor(() => !tip.data.loadingMore && tip.data.list.length === 6, '关键词第二页');
assert.equal(tip.data.hasMore, false);
tip.onSearch({ detail: { value: '' } });
await waitFor(() => !tip.data.searching && tip.data.list.length === 5, '清空关键词回第一页');

// 防抖：输入后 150ms 内不应发请求，仍保留上一批结果
tip.onSearch({ detail: { value: '鱼刺' } });
await sleep(150);
assert.equal(tip.data.list.length, 5, '防抖窗口内保留旧结果，不闪空');
await waitFor(() => !tip.data.searching && tip.data.list.length === 1, '关键词搜索');
assert.equal(tip.data.list[0].id, 't-fishbone');

// 空结果与失败文案区分
tip.onSearch({ detail: { value: '完全没有的内容' } });
await waitFor(() => !tip.data.searching && tip.data.list.length === 0, '空结果');
assert.equal(tip.data.searchFailed, false);
assert.equal(tip.data.emptyText.includes('完全没有的内容'), true, '空结果文案带上关键词');

// 竞态：先发的「鱼刺」请求延迟返回，不能覆盖后发的「砧板」结果
globalThis.__delayRules = [{ match: 'q=' + encodeURIComponent('鱼刺'), ms: 500 }];
tip.onSearch({ detail: { value: '鱼刺' } });
await sleep(360);
tip.onSearch({ detail: { value: '砧板' } });
await waitFor(() => !tip.data.searching && tip.data.list.length === 1, '后发搜索完成');
assert.equal(tip.data.list[0].id, 't-board');
await sleep(400);
assert.equal(tip.data.list[0].id, 't-board', '过期响应被丢弃，未覆盖新结果');
globalThis.__delayRules = [];

// 弱网降级：失败时展示本地结果并明确提示；本地是全量，不显示加载更多
globalThis.__failRequests = true;
tip.onSearch({ detail: { value: '鱼刺' } });
await sleep(450);
await waitFor(() => !tip.data.searching && tip.data.fallbackLocal, '弱网降级到本地');
assert.equal(tip.data.searchFailed, false);
assert.equal(tip.data.list.length, 1);
assert.equal(tip.data.hasMore, false, '本地模式没有分页');
assert.equal(tip.data.nextCursor, null);
const localCount = globalThis.__requests.length;
tip.onReachBottom();
await sleep(80);
assert.equal(globalThis.__requests.length, localCount, '本地模式触底不发请求');
globalThis.__failRequests = false;
tip.retrySearch();
await waitFor(() => !tip.data.searching && !tip.data.fallbackLocal, '重试恢复服务端结果');
assert.equal(tip.data.list.length, 1);

// 加载下一页失败：底部显示重试，点重试后正常拼页，不卡死
tip.onSearch({ detail: { value: '' } });
await waitFor(() => !tip.data.searching && tip.data.list.length === 5, '回到全量第一页');
const beforeFail = tip.data.list.length;
globalThis.__failRequests = true;
tip.onReachBottom();
await waitFor(() => !tip.data.loadingMore && tip.data.loadMoreFailed, '翻页失败');
assert.equal(tip.data.list.length, beforeFail, '失败不清空已加载内容');
assert.equal(tip.data.hasMore, true, '失败后仍保留游标');
globalThis.__failRequests = false;
tip.retryLoadMore();
await waitFor(() => !tip.data.loadingMore && !tip.data.loadMoreFailed && tip.data.list.length === 7, '重试翻页成功');
assert.equal(tip.data.hasMore, false);


pageOptions = undefined;
await load('pages/cook/index.js');
const cook = makePage(pageOptions);
cook.onLoad();
await waitFor(() => cook.data.list.length === 3 && !cook.data.searching, '菜谱首屏第一页');
assert.equal(cook.data.list.length, 3, '菜谱第一页 3 条');
assert.equal(cook.data.total, 4);
assert.equal(cook.data.hasMore, true);
assert.equal(cook.data.recommend.length, 3);

// 触底加载第二页 1 条
const cookBefore = globalThis.__requests.length;
cook.onReachBottom();
assert.equal(cook.data.loadingMore, true);
assert.ok(!toasts.slice(-2).includes('loading:加载中'), '菜谱翻页也不弹遮罩');
cook.onReachBottom();
await waitFor(() => !cook.data.loadingMore && cook.data.list.length === 4, '菜谱第二页');
assert.equal(globalThis.__requests.length - cookBefore, 1, '菜谱连续触底只发一次请求');
assert.equal(cook.data.hasMore, false, '菜谱到底');
assert.equal(new Set(cook.data.list.map((item) => item.id)).size, 4);
cook.onShow();
assert.equal(cook.data.list.length, 4, '切 tab 回来保留菜谱分页');

// 主料 chip 走服务端，逐个条件异步返回
cook.toggleIng({ currentTarget: { dataset: { name: '鸡蛋' } } });
await waitFor(() => !cook.data.searching, '鸡蛋筛选');
assert.ok(cook.data.list.every((item) => item.ingredients_main.includes('鸡蛋')));
assert.equal(cook.data.showRecommend, false, '筛选时收起推荐位');

cook.toggleIng({ currentTarget: { dataset: { name: '番茄' } } });
await waitFor(() => !cook.data.searching, '鸡蛋+番茄筛选');
assert.ok(
  cook.data.list.every(
    (item) => item.ingredients_main.includes('鸡蛋') && item.ingredients_main.includes('番茄'),
  ),
);
assert.equal(cook.data.total, 2);

cook.toggleTime();
await waitFor(() => !cook.data.searching, '20 分钟筛选');
assert.equal(cook.data.total, 2);

// 关键词 + 组合条件
cook.onSearch({ detail: { value: '西红柿' } });
await waitFor(() => !cook.data.searching && cook.data.list.length === 1, '别名搜索');
assert.equal(cook.data.list[0].id, 'r-soup');

cook.onSearch({ detail: { value: '' } });
await waitFor(() => !cook.data.searching, '清空关键词');
cook.toggleIng({ currentTarget: { dataset: { name: '鸡蛋' } } });
cook.toggleIng({ currentTarget: { dataset: { name: '番茄' } } });
cook.toggleTime();
await waitFor(() => !cook.data.searching && cook.data.list.length === 3, '清空条件回到全量第一页');
assert.equal(cook.data.hasMore, true, '重置后应重新有下一页');
assert.equal(cook.data.showRecommend, true);

pageOptions = undefined;
await load('pages/detail/index.js');
const detailOptions = pageOptions; // list 页会覆盖 pageOptions，后面 r-noodle 详情复用这份
const detail = makePage(pageOptions);
detail.onLoad({ id: 'r-tomato' });
await waitFor(() => detail.data.item, '菜谱详情加载');
assert.equal(detail.data.item.title, '番茄炒蛋，先炒蛋还是先炒番茄');
assert.equal(detail.data.item.steps.length, 3);
assert.equal(detail.data.meta.length, 4);
assert.equal(detail.data.item.video, null);
assert.equal(detail.data.item.audio, null, '无音频内容不渲染音频卡');
detail.toggleFav();
assert.equal(getState('favorites').length, 1);
assert.equal(getState('favorites')[0].id, 'r-tomato');

// 背景音频：t-coffee 带 audio_url，全局播放器单例、离开页面仍在播
const bgAudio = globalThis.__bgAudio;
const audioDetail = makePage(pageOptions);
audioDetail.onLoad({ id: 't-coffee' });
await waitFor(() => audioDetail.data.item && audioDetail.data.item.audio, '音频详情加载');
assert.equal(audioDetail.data.item.audio.url.includes('.mp3'), true, '音频地址存在');
assert.equal(audioDetail.data.audioIsMine, false);
audioDetail.onAudioToggle();
await waitFor(() => audioDetail.data.audioIsMine && audioDetail.data.audioPlaying, '音频开始播放');
assert.equal(bgAudio.src.includes('.mp3'), true, '播放器拿到音频地址');
assert.equal(bgAudio.title, '粮仓光语');
bgAudio.currentTime = 7;
bgAudio._cbs.time();
assert.equal(audioDetail.data.audioCurrentText, '00:07', '进度同步');
bgAudio.pause();
await waitFor(() => !audioDetail.data.audioPlaying, '暂停同步');
audioDetail.onAudioToggle();
await waitFor(() => audioDetail.data.audioPlaying, '再点继续播');
// 离开页面（unload）不影响播放；再进另一条详情不显示音频进度
audioDetail.onUnload();
assert.equal(bgAudio._src.includes('.mp3'), true, '离开详情页音频仍在播（背景播放）');
detail.onShow && detail.onShow();
assert.equal(detail.data.audioIsMine, false, '另一条内容不显示这条音频的状态');

pageOptions = undefined;
await load('pages/mine/index.js');
const mine = makePage(pageOptions);
mine.onLoad();
mine.onShow();
assert.equal(mine.data.favCount, 1, '统计条收藏数');
assert.equal(mine.data.doneTips, 0, '统计条用过的妙招');
assert.equal(mine.data.doneRecipes, 0, '统计条做过的菜');
assert.equal(mine.data.items, undefined, '我的页不再平铺收藏列表');
detail.toggleFav();
mine.onShow();
assert.equal(mine.data.favCount, 0);

let componentOptions;
globalThis.Component = (options) => {
  componentOptions = options;
};
const makeComponent = (options, props = {}) => ({
  ...options.methods,
  data: { ...options.data, ...props },
  setData(patch) {
    Object.assign(this.data, patch);
  },
  triggerEvent() {},
});

await load('components/feedback-sheet/index.js');
const correction = makeComponent(componentOptions, {
  mode: 'correction',
  contentId: 't-coffee',
  page: 'mine',
  selected: 'unclear',
  note: '第三步写得太笼统',
});
await correction.onSubmit();
assert.match(toasts.at(-1), /收到了/);

const done = makeComponent(componentOptions, { mode: 'done', contentId: 'r-tomato', selected: 'useful' });
await done.onSubmit();
assert.equal(toasts.at(-1), '记下了');
assert.equal(getState('dones').length, 1, '完成记录落盘');
assert.equal(getState('dones')[0].id, 'r-tomato');
// 重复记同一内容不去重数量不变，换一条再 +1
await done.onSubmit();
assert.equal(getState('dones').length, 1, '按 id 去重');
const done2 = makeComponent(componentOptions, { mode: 'done', contentId: 't-coffee', selected: 'useful' });
await done2.onSubmit();
assert.equal(getState('dones').length, 2);
mine.onShow();
assert.equal(mine.data.doneRecipes, 1, '做过的菜统计');
assert.equal(mine.data.doneTips, 1, '用过的妙招统计');

// 记录列表页：入口参数定初始 tab，页内可切换，收藏/妙招/菜谱分开
pageOptions = undefined;
await load('pages/list/index.js');
const list = makePage(pageOptions);
list.onLoad({ type: 'recipe' });
assert.equal(list.data.tab, 'recipe');
await waitFor(() => !list.data.loading && list.data.items.length === 1, '做过的菜列表');
assert.equal(list.data.items[0].id, 'r-tomato');
list.onShow();
assert.equal(list.data.items.length, 1, '详情返回后本地重算');
list.onTabTap({ currentTarget: { dataset: { key: 'tip' } } });
await waitFor(() => !list.data.loading && list.data.items.length === 1, '用过的妙招列表');
assert.equal(list.data.items[0].id, 't-coffee');
list.onTabTap({ currentTarget: { dataset: { key: 'fav' } } });
await waitFor(() => !list.data.loading && list.data.items.length === 0, '收藏列表为空');
assert.match(list.data.emptyText, /还没有收藏/);
// 收藏 r-tomato 后收藏 tab 出现内容（subscribe('favorites') 联动）
setState('favorites', [{ id: 'r-tomato', ts: Date.now() }]);
await waitFor(() => list.data.items.length === 1, '收藏联动');
assert.equal(list.data.items[0].id, 'r-tomato');
// 非法参数回退收藏 tab
const list2 = makePage(pageOptions);
list2.onLoad({ type: 'bogus' });
assert.equal(list2.data.tab, 'fav');

// 口味与忌口：半屏面板多选，保存落盘，入口文案随选择变化
await load('components/taste-sheet/index.js');
const taste = makeComponent(componentOptions);
componentOptions.observers.visible.call(taste, true);
await waitFor(() => taste.data.options.length > 0, '忌口选项下发');
assert.equal(mine.data.tasteLabel, '不忌口', '初始不忌口');
taste.toggleOption({ currentTarget: { dataset: { key: 'cilantro' } } });
taste.toggleOption({ currentTarget: { dataset: { key: 'seafood' } } });
taste.toggleOption({ currentTarget: { dataset: { key: 'cilantro' } } }); // 再点取消
assert.deepEqual(taste.data.selected, ['seafood'], '多选与取消');
taste.save();
assert.deepEqual(getState('taste'), [{ key: 'seafood', label: '海鲜' }], '保存落盘（key+label）');
assert.match(JSON.stringify(storage.get('lc_taste_v1')), /海鲜/);
mine.closeTaste();
assert.equal(mine.data.tasteLabel, '已设 1 项', '入口文案联动');
// 空选保存 = 不忌口：重新打开会恢复已保存的选择，手动取消后保存
componentOptions.observers.visible.call(taste, true);
assert.deepEqual(taste.data.selected, ['seafood'], '重开面板恢复已保存选择');
taste.toggleOption({ currentTarget: { dataset: { key: 'seafood' } } });
taste.save();
assert.deepEqual(getState('taste'), [], '清空保存');
mine.closeTaste();
assert.equal(mine.data.tasteLabel, '不忌口');
taste.detached?.();

// 忌口打标：r-noodle 标了 spicy（辣椒油），设辣后列表卡片与详情都提醒，不过滤
setState('taste', [{ key: 'spicy', label: '辣' }]);
const { tasteMarksOf } = await import(
  pathToFileURL(path.join(root, 'miniprogram/utils/tasteMatch.js')).href
);
assert.deepEqual(tasteMarksOf(['spicy']), ['辣'], '命中忌口');
assert.deepEqual(tasteMarksOf([]), [], '无标签内容不打标');
await load('components/row-card/index.js');
const card = makeComponent(componentOptions);
componentOptions.observers.item.call(card, { id: 'r-noodle', taste_tags: ['spicy'] });
assert.deepEqual(card.data.tasteMarks, ['辣'], '列表卡片打标');
componentOptions.observers.item.call(card, { id: 'r-soup', taste_tags: [] });
assert.deepEqual(card.data.tasteMarks, [], '未命中不打标');
const noodleDetail = makePage(detailOptions);
noodleDetail.onLoad({ id: 'r-noodle' });
await waitFor(() => noodleDetail.data.item, '拌面详情加载');
assert.deepEqual(noodleDetail.data.tasteMarks, ['辣'], '详情页打标');
// 清空忌口后详情重新拉取不再提示
setState('taste', []);
noodleDetail.load();
await waitFor(() => noodleDetail.data.item && noodleDetail.data.tasteMarks.length === 0, '清空忌口后不打标');
setState('taste', []);

const { flushEvents, pendingEvents } = await import(
  pathToFileURL(path.join(root, 'miniprogram/utils/track.js')).href
);
await flushEvents();
assert.equal(pendingEvents(), 0);

await load('components/about-sheet/index.js');
const about = makeComponent(componentOptions);
about.load();
await waitFor(() => about.data.version, '关于配置');
assert.equal(about.data.version, '0.1.0');

await load('components/net-bar/index.js');
const bar = makeComponent(componentOptions);
bar.attached = componentOptions.lifetimes.attached;
bar.detached = componentOptions.lifetimes.detached;
bar.attached();
setState('network', false);
assert.equal(bar.data.offline, true, '断网时显示提示条');
setState('network', true);
assert.equal(bar.data.offline, false, '恢复后自动收起');
bar.detached();

console.log(
  '小程序逻辑冒烟通过：原生 tabBar 配置（默认妙招/顺序/图标/无自定义残留）、JSON 全量可解析、' +
    'UI 图标全 SVG 且无 emoji 残留、' +
    '内容包 7+4、首屏分页 5/3、触底翻页 5+2 与 3+1、关键词翻页 5+1、筛选重置不残留、' +
    '连续触底只发一次、翻页失败重试、弱网本地模式无分页、详情/收藏/反馈等原有链路',
);
process.exit(0);
