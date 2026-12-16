import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const toUrl = (relative) => pathToFileURL(path.join(root, 'miniprogram', relative)).href;

const storage = new Map();
let mode = 'blocked'; // blocked | offline | hang | ok

globalThis.wx = {
  request({ url, success, fail }) {
    if (mode === 'hang') return; // 永不回调，验证 8 秒兜底
    if (mode === 'ok') {
      fetch(url)
        .then(async (res) => success({ statusCode: res.status, data: await res.json() }))
        .catch(() => fail({ errMsg: 'request:fail fetch failed' }));
      return;
    }
    const errMsg = mode === 'blocked' ? 'request:fail url not in domain list' : 'request:fail';
    setTimeout(() => fail({ errMsg }), 0);
  },
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getNetworkType: ({ success }) => success({ networkType: '4g' }),
  onNetworkStatusChange: () => {},
  navigateTo: () => {},
  setNavigationBarTitle: () => {},
  showToast: () => {},
  showLoading: () => {},
  hideLoading: () => {},
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (check, label, tries = 60) => {
  for (let i = 0; i < tries; i += 1) {
    if (check()) return;
    await sleep(100);
  }
  throw new Error(`超时：${label}`);
};

let appOptions;
globalThis.App = (options) => {
  appOptions = options;
};
let pageOptions;
globalThis.Page = (options) => {
  pageOptions = options;
};

await import(toUrl('config.js'));
await import(toUrl('app.js'));
const app = { ...appOptions };
globalThis.getApp = () => app;

const { getState, setState } = await import(toUrl('utils/store.js'));
const makePage = async (relative) => {
  pageOptions = undefined;
  await import(toUrl(relative));
  return {
    ...pageOptions,
    data: { ...pageOptions.data },
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
};

// 1. 域名被拦：应给出 blocked 错误态，骨架退出
app.onLaunch();
await waitFor(() => getState('packStatus') === 'error', '域名被拦进入错误态');
assert.equal(getState('packError').kind, 'blocked');
assert.equal(getState('packError').badge, '域名被拦');

const tip = await makePage('pages/tip/index.js');
tip.onLoad();
assert.equal(tip.data.packStatus, 'error');
assert.equal(tip.data.hasPack, false);
assert.equal(tip.data.loading, false, '错误态下骨架必须退出');
console.log('PASS 域名被拦：错误态 blocked，骨架已退出');

// 2. 点重试（服务已启动）→ 内容恢复
mode = 'ok';
tip.retryPack();
assert.equal(tip.data.packStatus, 'loading', '重试后立即回到加载态');
await waitFor(() => tip.data.packStatus === 'ready', '重试后内容就绪');
assert.equal(tip.data.list.length, 7);
assert.equal(tip.data.hasPack, true);
assert.equal(tip.data.loading, false);
console.log('PASS 重试恢复：7 条妙招正常渲染');

// 3. 服务未启动（连接失败）→ offline 文案
mode = 'offline';
app.refreshPack();
await waitFor(() => getState('packError') && getState('packError').kind === 'offline', '连接失败进入错误态');
assert.equal(getState('packError').badge, '服务未连接');
console.log('PASS 服务未启动：错误态 offline，文案指向服务');

// 4. 8 秒超时：清掉缓存后一直不回调，骨架必须自行退出
setState('pack', null);
mode = 'hang';
app.refreshPack();
assert.equal(getState('packStatus'), 'loading');
await waitFor(() => getState('packStatus') === 'error', '8 秒超时进入错误态', 100);
assert.equal(getState('packError').kind, 'timeout');
assert.equal(tip.data.loading, false, '超时后骨架退出');
assert.equal(tip.data.hasPack, false);
console.log('PASS 超时兜底：8 秒后进入 timeout 错误态，骨架退出');

// 5. 烹饪页与「我的」同样覆盖错误态，且不误报“没有内容”
const cook = await makePage('pages/cook/index.js');
cook.onLoad();
assert.equal(cook.data.packStatus, 'error');
assert.equal(cook.data.loading, false);
const mine = await makePage('pages/mine/index.js');
mine.onLoad();
assert.equal(mine.data.packStatus, 'error');
assert.equal(mine.data.loading, false, '「我的」不再把加载失败显示成空收藏');
assert.equal(mine.data.total, 0);
console.log('PASS 烹饪页与我的页：错误态覆盖，未误报空内容');

// 6. 恢复后再次重试，三个页面都回到正常内容
mode = 'ok';
app.refreshPack();
await waitFor(() => getState('packStatus') === 'ready', '全部恢复');
assert.equal(cook.data.list.length, 4);
assert.equal(mine.data.packStatus, 'ready');
assert.equal(mine.data.loading, false);
console.log('PASS 恢复：烹饪 4 条、我的收藏区进入正常态');

console.log('加载错误态冒烟通过：域名被拦 / 服务未启动 / 8 秒超时 / 重试恢复 / 三页覆盖');
process.exit(0);
