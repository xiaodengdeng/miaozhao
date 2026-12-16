import { submitFeedback } from '../../utils/api.js';
import { flushEvents, track } from '../../utils/track.js';
import { recordDone } from '../../utils/store.js';

const REASONS = {
  correction: [
    { key: 'steps_wrong', label: '步骤不对' },
    { key: 'unclear', label: '说不清楚' },
    { key: 'not_fit', label: '不适用我家' },
    { key: 'outdated', label: '信息过时' },
  ],
  done: [
    { key: 'useful', label: '管用' },
    { key: 'useless', label: '没效果' },
    { key: 'troublesome', label: '太麻烦' },
    { key: 'confusing', label: '没看懂' },
  ],
};

Component({
  properties: {
    visible: { type: Boolean, value: false },
    mode: { type: String, value: 'correction' },
    contentId: { type: String, value: '' },
    page: { type: String, value: '' },
  },

  data: {
    title: '这一条不太对',
    reasons: REASONS.correction,
    selected: 'steps_wrong',
    note: '',
    submitting: false,
  },

  observers: {
    'visible, mode'(visible) {
      if (!visible) return;
      const mode = this.data.mode === 'done' ? 'done' : 'correction';
      const reasons = REASONS[mode];
      this.setData({
        title: mode === 'done' ? '做完了，记一笔' : '这一条不太对',
        reasons,
        selected: reasons[0].key,
        note: '',
        submitting: false,
      });
    },
  },

  methods: {
    close() {
      this.triggerEvent('close');
    },

    stopPropagation() {},

    selectReason(e) {
      this.setData({ selected: e.currentTarget.dataset.key });
    },

    onNote(e) {
      this.setData({ note: e.detail.value });
    },

    async onSubmit() {
      if (this.data.submitting) return;
      this.setData({ submitting: true });
      const { mode, selected, note, contentId, page } = this.data;
      try {
        if (mode === 'done') {
          track('cook_done', { contentId: contentId || null, props: { result: selected } });
          flushEvents();
          // 记到本机，「我的」页统计「用过的妙招 / 做过的菜」用
          recordDone(contentId);
        } else {
          await submitFeedback({ contentId, reason: selected, note, page });
          track('correction_submit', { contentId: contentId || null, props: { reason: selected } });
        }
        wx.showToast({
          title: mode === 'done' ? '记下了' : '收到了 · 编辑复核后再改',
          icon: 'none',
        });
        this.triggerEvent('close');
      } catch (err) {
        console.warn('[feedback] 提交失败', err);
        wx.showToast({ title: '提交失败，稍后再试', icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },
  },
});
