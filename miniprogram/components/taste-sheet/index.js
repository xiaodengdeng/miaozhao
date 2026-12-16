import { request } from '../../utils/request.js';
import { getState, setTaste } from '../../utils/store.js';

/** config 拉不到时的兜底选项，与服务端 taste_options 保持一致 */
const FALLBACK_OPTIONS = [
  { key: 'cilantro', label: '香菜' },
  { key: 'organ', label: '内脏' },
  { key: 'spicy', label: '辣' },
  { key: 'dairy', label: '乳制品' },
  { key: 'seafood', label: '海鲜' },
  { key: 'nuts', label: '花生坚果' },
  { key: 'mushroom', label: '菌菇' },
  { key: 'raw', label: '生食' },
];

Component({
  properties: {
    visible: { type: Boolean, value: false },
  },

  data: {
    options: [],
    selected: [],
    selectedMap: {}, // WXML 表达式不支持方法调用，选中态用 map 查
    saving: false,
  },

  observers: {
    visible(value) {
      if (!value) return;
      const taste = getState('taste');
      this.setData({
        selected: taste.map((item) => item.key),
        selectedMap: this.toMap(taste.map((item) => item.key)),
        saving: false,
      });
      this.loadOptions();
    },
  },

  methods: {
    toMap(keys) {
      const map = {};
      keys.forEach((key) => {
        map[key] = true;
      });
      return map;
    },

    /** 选项由服务端下发（运营可调），拉取失败用内置兜底 */
    loadOptions() {
      request('/config')
        .then((data) => {
          if (Array.isArray(data.taste_options) && data.taste_options.length) {
            this.setData({ options: data.taste_options });
          }
        })
        .catch(() => {
          if (!this.data.options.length) this.setData({ options: FALLBACK_OPTIONS });
        });
      if (!this.data.options.length) this.setData({ options: FALLBACK_OPTIONS });
    },

    toggleOption(e) {
      const { key } = e.currentTarget.dataset;
      const option = this.data.options.find((item) => item.key === key);
      const selected = this.data.selected.includes(key)
        ? this.data.selected.filter((item) => item !== key)
        : [...this.data.selected, key];
      this.setData({ selected, selectedMap: this.toMap(selected) });
      // 选项列表异步到达时兜底记录 label（正常顺序下 options 已就绪）
      if (option && !this.labels) this.labels = {};
      if (option) this.labels[key] = option.label;
    },

    save() {
      if (this.data.saving) return;
      this.setData({ saving: true });
      const labels = this.labels || {};
      const taste = this.data.selected.map((key) => ({
        key,
        label: labels[key] || (this.data.options.find((item) => item.key === key) || {}).label || key,
      }));
      setTaste(taste);
      wx.showToast({
        title: taste.length ? '已记下你的忌口' : '已保存，不忌口',
        icon: 'none',
      });
      this.triggerEvent('close');
    },

    close() {
      this.triggerEvent('close');
    },

    stopPropagation() {},
  },
});
