import { getDb } from '../../db/client.js';
import { toSummary } from '../format.js';
import { compareItems, encodeCursor, slicePage } from '../pagination.js';
import { matchesText, parseQuery, regexTerms } from '../match.js';

const TIPS = 'tips';
const RECIPES = 'recipes';
const META = 'content_meta';

const published = { status: 'published' };
const CAT_KEYS = ['clean', 'wear', 'save', 'store', 'house', 'sos'];

/** 检索字段与内存实现保持一致，预筛只是缩小候选，最终命中仍由 match.js 判定 */
const TIP_FIELDS = ['title', 'one_liner', 'scene_desc', 'search_text', 'query_aliases', 'materials.name', 'cat_label'];
const RECIPE_FIELDS = ['title', 'one_liner', 'search_text', 'query_aliases', 'ingredients_main', 'ingredients.name', 'tools'];

/** 发布时间：published_at 优先，其次 created_at / updated_at；统一转成 Date 才能正确倒序 */
const PUBLISH_TS_EXPR = {
  $convert: {
    input: { $ifNull: ['$published_at', { $ifNull: ['$created_at', '$updated_at'] }] },
    to: 'date',
    onError: new Date(0),
    onNull: new Date(0),
  },
};
/** 列表排序：发布时间倒序；同一时间按权重、id 兜底，与 pagination.compareItems 保持一致 */
const SORT_STAGE = { $sort: { _publish_ts: -1, _sort_weight: -1, id: 1 } };

/** 单条查询超时保护：慢查询最多占用连接 3 秒，避免拖垮连接池 */
const MAX_TIME_MS = 3000;

/* —— 读压力兜底（进程内缓存，单实例）——
 * content-pack 是最高频接口（启动 + 5 分钟轮询）：版本命中时只读 meta 一个小文档，
 * meta 再叠 10s TTL，轮询热路径实际零 Mongo 查询；版本变化时 pack 全量 JSON 按 version 缓存。
 * 多实例部署时各实例独立持有，meta 滞后 ≤10s，内容更新本就低频，可接受。 */
const PACK_TTL_MS = 10_000;
const COUNTS_TTL_MS = 10_000;
let metaCache = { version: null, at: 0 };
let packCache = { key: null, pack: null };
let tipCountsCache = { value: null, at: 0 };

/** 管理后台发布（bump version）后调用：立即失效进程内缓存，下一次 pack 请求重新组装 */
export function invalidatePackCache() {
  metaCache = { version: null, at: 0 };
  packCache = { key: null, pack: null };
  tipCountsCache = { value: null, at: 0 };
}

const cursorFilter = (cursor) => ({
  $or: [
    { _publish_ts: { $lt: new Date(cursor.ts) } },
    { _publish_ts: new Date(cursor.ts), _sort_weight: { $lt: cursor.weight } },
    { _publish_ts: new Date(cursor.ts), _sort_weight: cursor.weight, id: { $gt: cursor.id } },
  ],
});

async function queryList(col, baseFilter, { limit, cursor }) {
  const total = await col.countDocuments(baseFilter, { maxTimeMS: MAX_TIME_MS });

  // 不传 limit 时保持旧行为：全量返回，按同一规则在内存排序
  if (!limit) {
    const docs = await col.find(baseFilter, { maxTimeMS: MAX_TIME_MS }).toArray();
    docs.sort(compareItems);
    return { docs, total, has_more: false, next_cursor: null };
  }

  const pipeline = [
    { $match: baseFilter },
    { $addFields: { _publish_ts: PUBLISH_TS_EXPR, _sort_weight: { $ifNull: ['$sort_weight', 0] } } },
    ...(cursor ? [{ $match: cursorFilter(cursor) }] : []),
    SORT_STAGE,
    { $limit: limit + 1 },
  ];
  let docs = await col.aggregate(pipeline, { maxTimeMS: MAX_TIME_MS }).toArray();
  const hasMore = docs.length > limit;
  if (hasMore) docs = docs.slice(0, limit);
  return {
    docs,
    total,
    has_more: hasMore,
    next_cursor: hasMore ? encodeCursor(docs[docs.length - 1]) : null,
  };
}

function paginate(docs, limit, cursor) {
  if (!limit) return { docs, total: docs.length, has_more: false, next_cursor: null };
  const page = slicePage(docs, limit, cursor);
  return { docs: page.list, total: docs.length, has_more: page.has_more, next_cursor: page.next_cursor };
}

/**
 * 带关键词走「正则预筛 + JS 精确匹配」：
 * 预筛用转义后的查询词收紧候选（未被索引覆盖，见 README/汇报说明）；
 * 预筛为空时回退全量，保证编辑距离兜底的错别字查询不会漏。
 */
async function searchDocs(col, fields, baseFilter, { q, limit, cursor }) {
  const parsed = parseQuery(q);
  if (!parsed.isQuery) return queryList(col, baseFilter, { limit, cursor });

  let docs = (
    await col
      .find({ $and: [baseFilter, regexTerms(fields, parsed.terms)] }, { maxTimeMS: MAX_TIME_MS })
      .toArray()
  ).filter((doc) => matchesText(doc, parsed));

  if (!docs.length) {
    docs = (await col.find(baseFilter, { maxTimeMS: MAX_TIME_MS }).toArray()).filter((doc) =>
      matchesText(doc, parsed),
    );
  }

  // 发布时间倒序与普通列表一致，分页在内存切片
  docs.sort(compareItems);
  return paginate(docs, limit, cursor);
}

export async function listTips({ cat = '', q = '', limit, cursor } = {}) {
  const col = getDb().collection(TIPS);
  const baseFilter = { ...published, ...(cat ? { cat } : {}) };
  const result = await searchDocs(col, TIP_FIELDS, baseFilter, { q, limit, cursor });

  // 分类计数：短 TTL 缓存，避免每次搜索都跑一遍聚合
  const now = Date.now();
  if (!tipCountsCache.value || now - tipCountsCache.at > COUNTS_TTL_MS) {
    const grouped = await col
      .aggregate(
        [{ $match: published }, { $group: { _id: '$cat', n: { $sum: 1 } } }],
        { maxTimeMS: MAX_TIME_MS },
      )
      .toArray();
    const counts = { all: 0 };
    for (const row of grouped) {
      counts[row._id] = row.n;
      counts.all += row.n;
    }
    tipCountsCache = { value: counts, at: now };
  }

  const data = { list: result.docs.map(toSummary), total: result.total, counts: tipCountsCache.value };
  if (limit) Object.assign(data, { has_more: result.has_more, next_cursor: result.next_cursor });
  return data;
}

export async function listRecipes({ time = '', fast = '', ing = [], tool = [], q = '', limit, cursor } = {}) {
  const bucket = time === '20' ? ['lte15', 'lte20'] : time === '40' ? ['lte15', 'lte20', 'lte40'] : null;
  const baseFilter = {
    ...published,
    ...(bucket ? { time_bucket: { $in: bucket } } : {}),
    ...(fast === '1' ? { total_minutes: { $lte: 20 } } : {}),
    ...(ing.length ? { ingredients_main: { $all: ing } } : {}),
    ...(tool.length ? { tools: { $all: tool } } : {}),
  };
  const result = await searchDocs(getDb().collection(RECIPES), RECIPE_FIELDS, baseFilter, {
    q,
    limit,
    cursor,
  });

  const data = { list: result.docs.map(toSummary), total: result.total };
  if (limit) Object.assign(data, { has_more: result.has_more, next_cursor: result.next_cursor });
  return data;
}

export async function getById(id) {
  const col = getDb().collection(id.startsWith('t-') ? TIPS : RECIPES);
  return col.findOne({ id, ...published }, { projection: { _id: 0 } });
}

export async function getPack(version) {
  // 热路径：版本命中只读 meta 小文档（TTL 内零查询），不做全量拉取
  const now = Date.now();
  let packVersion = metaCache.version;
  if (!packVersion || now - metaCache.at > PACK_TTL_MS) {
    const metaDoc = await getDb()
      .collection(META)
      .findOne({ _id: 'pack' }, { projection: { version: 1 }, maxTimeMS: MAX_TIME_MS });
    packVersion = metaDoc?.version ?? 1;
    metaCache = { version: packVersion, at: now };
  }

  if (Number(version) === packVersion) {
    return { changed: false, pack: { version: packVersion } };
  }

  // 变更路径：全量组装并按 version 缓存，同版本重复请求不再打 Mongo
  if (packCache.key === packVersion && packCache.pack) {
    return { changed: true, pack: packCache.pack };
  }

  const db = getDb();
  const [tips, recipes] = await Promise.all([
    db.collection(TIPS).find(published, { maxTimeMS: MAX_TIME_MS }).toArray(),
    db.collection(RECIPES).find(published, { maxTimeMS: MAX_TIME_MS }).toArray(),
  ]);
  // 内容包与列表同序：发布时间倒序
  tips.sort(compareItems);
  recipes.sort(compareItems);

  const cats = CAT_KEYS.map((key) => ({
    key,
    label: tips.find((item) => item.cat === key)?.cat_label ?? key,
    count: tips.filter((item) => item.cat === key).length,
  }));

  const pack = {
    version: packVersion,
    tips: tips.map(toSummary),
    recipes: recipes.map(toSummary),
    cats: [{ key: 'all', label: '全部', count: tips.length }, ...cats],
  };
  packCache = { key: packVersion, pack };
  return { changed: true, pack };
}
