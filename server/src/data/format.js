/** 列表摘要与详情序列化：两个数据驱动共用，保证返回结构一致 */

const CATEGORY_LABELS = { home: '家常菜', staple: '主食', soup: '汤' };
const DIFFICULTY_LABELS = { 1: '简单', 2: '一般', 3: '要手艺' };

const categoryLabel = (item) => CATEGORY_LABELS[item.category] ?? '菜谱';

/** 导入内容常把视频文件名当演示文案，无意义的文件名不返回给小程序 */
const FILE_NAME_PATTERN = /\.(mp4|mov|m4v|avi|mkv|webm|flv|wmv)$/i;
const captionOf = (item) => {
  const caption = typeof item.video_caption === 'string' ? item.video_caption.trim() : '';
  if (!caption || FILE_NAME_PATTERN.test(caption)) return null;
  return caption;
};

const videoOf = (item) =>
  item.video_url
    ? {
        url: item.video_url,
        poster: item.video_poster,
        duration: item.video_duration,
        caption: captionOf(item),
      }
    : null;

const audioOf = (item) =>
  item.audio_url ? { url: item.audio_url, duration: item.audio_duration } : null;

/** 多文件媒体：其他类型用 media 数组，老数据按单个音频/视频字段补齐 */
const mediaOf = (item) => {
  if (Array.isArray(item.media) && item.media.length) {
    return item.media.map((media) => ({
      content_id: media.content_id ?? null,
      type: media.type === 'video' ? 'video' : 'audio',
      url: media.url,
      title: media.title ?? null,
      fileName: media.fileName ?? null,
      duration: media.duration ?? null,
      poster: media.poster ?? null,
    }));
  }
  const list = [];
  if (item.video_url) {
    list.push({ type: 'video', url: item.video_url, fileName: null, duration: item.video_duration ?? null });
  }
  if (item.audio_url) {
    list.push({ type: 'audio', url: item.audio_url, fileName: null, duration: item.audio_duration ?? null });
  }
  return list;
};

export const toSummary = (item) => ({
  id: item.id,
  type: item.type,
  title: item.title,
  subtitle: item.type === 'tip' ? `${item.cat_label} · ${item.time_hint}` : `${categoryLabel(item)} · ${item.total_minutes} 分钟`,
  emoji: item.emoji,
  grad: item.grad,
  cover_url: item.cover_url ?? null,
  video: videoOf(item),
  audio: audioOf(item),
  taste_tags: item.taste_tags ?? [],
  ...(item.type === 'tip'
    ? { cat: item.cat, cat_label: item.cat_label, time_hint: item.time_hint, steps_count: item.steps_count }
    : {
        category: item.category,
        categoryLabel: categoryLabel(item),
        total_minutes: item.total_minutes,
        time_bucket: item.time_bucket,
        ingredients_main: item.ingredients_main,
        servings: item.servings,
        difficulty: item.difficulty,
        difficultyLabel: DIFFICULTY_LABELS[item.difficulty],
      }),
});

export const toDetail = (item) => ({
  ...item,
  categoryLabel: item.type === 'recipe' ? categoryLabel(item) : undefined,
  difficultyLabel: item.type === 'recipe' ? DIFFICULTY_LABELS[item.difficulty] : undefined,
  video: videoOf(item),
  audio: audioOf(item),
  media: mediaOf(item),
  taste_tags: item.taste_tags ?? [],
});
