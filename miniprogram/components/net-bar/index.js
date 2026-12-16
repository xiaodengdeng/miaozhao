import { getState, subscribe } from '../../utils/store.js';

Component({
  data: {
    offline: false,
  },

  lifetimes: {
    attached() {
      this.setData({ offline: !getState('network') });
      this.unsubscribe = subscribe('network', (online) => this.setData({ offline: !online }));
    },
    detached() {
      this.unsubscribe?.();
    },
  },

  methods: {
    retry() {
      const app = getApp();
      if (app && app.refreshPack) app.refreshPack();
    },
  },
});
