import { tasteMarksOf } from '../../utils/tasteMatch.js';

/** 列表卡片的内容形态标识：视频优先，其次音频，都没有按图文展示 */
const MEDIA_META = {
  video: { label: '视频', icon: '/assets/icons/video.svg' },
  audio: { label: '音频', icon: '/assets/icons/audio.svg' },
  text: { label: '图文', icon: '/assets/icons/article.svg' },
};

const mediaKindOf = (item) => {
  if (!item) return '';
  const media = Array.isArray(item.media) ? item.media : [];
  const hasVideo = Boolean(item.video && item.video.url) || media.some((entry) => entry.type === 'video' && entry.url);
  const hasAudio = Boolean(item.audio && item.audio.url) || media.some((entry) => entry.type === 'audio' && entry.url);
  if (hasVideo) return 'video';
  if (hasAudio) return 'audio';
  return 'text';
};

Component({
  properties: {
    item: { type: Object, value: null },
  },
  data: {
    tasteMarks: [],
    mediaLabel: '',
    mediaIcon: '',
  },
  observers: {
    item(item) {
      // 用户忌口与内容标签求交集，命中则打标；未设忌口恒为空
      const meta = MEDIA_META[mediaKindOf(item)] || {};
      this.setData({
        tasteMarks: tasteMarksOf(item?.taste_tags),
        mediaLabel: meta.label || '',
        mediaIcon: meta.icon || '',
      });
    },
  },
  methods: {
    onTap() {
      const { id, type } = this.data.item || {};
      if (id) this.triggerEvent('select', { id, type });
    },
  },
});
