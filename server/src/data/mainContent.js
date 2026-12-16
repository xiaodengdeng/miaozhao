import { ObjectId } from 'mongodb';
import { getDbByName } from '../db/client.js';

/**
 * 粮仓分享内容适配：读取主内容库（admin.contents / admin.groups），
 * 把起航的图文/音视频/分组映射成妙招详情结构（type: 'other'）。
 * 仅允许 platform=liangcang 且已发布、未删除的内容。
 */
const MAIN_DB = process.env.MAIN_DB_NAME ?? 'admin';
const CDN_HOST_PATTERN = /^https:\/\/[a-z0-9-]+\.peacejoy\.top/;

const normalizeCdn = (url) => {
  if (typeof url !== 'string') return url;
  const clean = url.split('?')[0];
  if (!CDN_HOST_PATTERN.test(clean)) return url;
  return clean.replace(CDN_HOST_PATTERN, 'https://files.peacejoy.top');
};

const stripExt = (name) => String(name || '').replace(/\.[^.]+$/, '');

const mediaOfItem = (item, contentType) => ({
  // 分组内每条媒体对应的主内容 id，用于小程序把播放事件归到具体内容
  content_id: item._id.toString(),
  type: contentType,
  title: stripExt(item.title) || stripExt(item.mediaFile?.fileName) || '',
  url: normalizeCdn(item.mediaFile?.url || ''),
  fileName: item.mediaFile?.fileName || '',
  duration: item.mediaFile?.duration ?? null,
  poster: normalizeCdn(item.mediaFile?.thumbnail || item.coverImage || ''),
});

export async function getMainContentById(id) {
  if (!ObjectId.isValid(id)) return null;
  const db = getDbByName(MAIN_DB);
  const contents = db.collection('contents');
  const content = await contents.findOne({
    _id: new ObjectId(id),
    status: 'published',
    isDeleted: false,
    platform: 'liangcang',
  });
  if (!content) return null;

  const contentType = ['audio', 'video'].includes(content.contentType)
    ? content.contentType
    : 'article';
  const groupId = content.group || null;
  let group = null;
  let media = [];

  if (groupId) {
    group = await db.collection('groups').findOne({
      _id: groupId,
      isDeleted: false,
    });
    const items = await contents
      .find({
        group: groupId,
        status: 'published',
        isDeleted: false,
        platform: 'liangcang',
      })
      .sort({ groupSortOrder: 1, createdAt: 1 })
      .toArray();
    media = items
      .filter((item) => item.mediaFile?.url)
      .map((item) => mediaOfItem(item, contentType));
  } else if (content.mediaFile?.url) {
    media = [mediaOfItem(content, contentType)];
  }

  return {
    id: content._id.toString(),
    type: 'other',
    platform: 'liangcang',
    format: contentType,
    title: content.title ?? '',
    one_liner: content.description ?? '',
    cover_url: normalizeCdn(group?.coverImage || content.coverImage || ''),
    content_html: contentType === 'article' ? content.content || null : null,
    media,
    group: group
      ? {
          groupId: group._id.toString(),
          groupName: group.groupName ?? '',
          groupDescription: group.groupDescription ?? '',
          playMode: group.playMode === 'random' ? 'random' : 'sequential',
          coverImage: normalizeCdn(group.coverImage || ''),
        }
      : null,
    author_name: content.authorName ?? '',
    created_at: content.createdAt ?? null,
  };
}
