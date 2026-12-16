import { request } from '../../utils/request.js';

Component({
  properties: {
    visible: { type: Boolean, value: false },
  },

  data: {
    aboutText: '生活常识与烹饪，一条一条写清楚。',
    version: '',
  },

  observers: {
    visible(value) {
      if (value) this.load();
    },
  },

  methods: {
    load() {
      if (this.loaded) return;
      this.loaded = true;
      request('/config')
        .then((data) => {
          this.setData({ aboutText: data.about_text, version: data.app_version });
        })
        .catch((err) => console.warn('[about] 读取配置失败', err));
    },

    close() {
      this.triggerEvent('close');
    },

    stopPropagation() {},
  },
});
