import { request } from './utils/request.js';
import { getState, loadCache, savePack, setState, syncFavorites } from './utils/store.js';
import { flushEvents } from './utils/track.js';
import { describePackError, PACK_TIMEOUT_MS, TIMEOUT_ERROR } from './utils/packError.js';

const PACK_CHECK_INTERVAL = 5 * 60 * 1000;

App({
  onLaunch() {
    loadCache();
    this.refreshPack();
    this.watchNetwork();
    syncFavorites();
  },

  onShow() {
    if (!this.lastPackAt || Date.now() - this.lastPackAt >= PACK_CHECK_INTERVAL) {
      this.refreshPack();
    }
  },

  onHide() {
    flushEvents();
  },

  refreshPack() {
    const cached = getState('pack');
    const path = cached ? `/content-pack?version=${cached.version}` : '/content-pack';
    this.lastPackAt = Date.now();
    setState('packError', null);
    setState('packStatus', 'loading');

    // 超时兜底：请求即使一直不回调，骨架屏也必须退出
    clearTimeout(this.packTimer);
    this.packTimer = setTimeout(() => {
      if (getState('packStatus') !== 'loading') return;
      setState('packError', describePackError(TIMEOUT_ERROR));
      setState('packStatus', 'error');
    }, PACK_TIMEOUT_MS);

    request(path)
      .then((data) => {
        clearTimeout(this.packTimer);
        if (data && !data.notModified) savePack(data);
        setState('packError', null);
        setState('packStatus', 'ready');
      })
      .catch((err) => {
        clearTimeout(this.packTimer);
        setState('packError', describePackError(err));
        setState('packStatus', 'error');
        console.warn('[pack] 拉取失败', (err && err.errMsg) || err);
      });
  },

  watchNetwork() {
    wx.getNetworkType({
      success: (res) => setState('network', res.networkType !== 'none'),
    });
    wx.onNetworkStatusChange((res) => setState('network', res.isConnected));
  },
});
