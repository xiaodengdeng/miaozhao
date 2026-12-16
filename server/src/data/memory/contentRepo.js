import { seedContent } from '../seed.js';
import { toSummary } from '../format.js';
import { compareItems, slicePage } from '../pagination.js';
import { matchesText, parseQuery } from '../match.js';

const all = [...seedContent.tips, ...seedContent.recipes].map((item) => ({
  ...item,
  search_text: item.search_text ?? '',
}));

const byId = new Map(all.map((item) => [item.id, item]));

// 管理后台会增删改内容，published 必须每次动态计算，不能模块加载时固化
const publishedOf = () => all.filter((item) => item.status === 'published');

/** 内容包版本（管理后台发布时 bump），memory 与 mongo 行为一致 */
let metaVersion = 1;

export const getMetaVersion = () => metaVersion;
export const setMetaVersion = (value) => {
  metaVersion = Math.max(1, Number(value) || 1);
};

/** 管理后台的读写句柄：与读路径共享同一份数组与索引 */
export const adminAll = all;
export const adminById = byId;

export function listTips({ cat = '', q = '', limit, cursor } = {}) {
  const published = publishedOf();
  const parsed = parseQuery(q);
  const filtered = published
    .filter((item) => item.type === 'tip')
    .filter((item) => (cat ? item.cat === cat : true))
    .filter((item) => matchesText(item, parsed))
    .sort(compareItems);

  const counts = { all: 0 };
  for (const item of published.filter((it) => it.type === 'tip')) {
    counts.all += 1;
    counts[item.cat] = (counts[item.cat] ?? 0) + 1;
  }

  if (!limit) {
    return { list: filtered.map(toSummary), total: filtered.length, counts };
  }
  const page = slicePage(filtered, limit, cursor);
  return {
    list: page.list.map(toSummary),
    total: filtered.length,
    counts,
    has_more: page.has_more,
    next_cursor: page.next_cursor,
  };
}

export function listRecipes({ time = '', fast = '', ing = [], tool = [], q = '', limit, cursor } = {}) {
  const published = publishedOf();
  const parsed = parseQuery(q);
  const bucket = time === '20' ? ['lte15', 'lte20'] : time === '40' ? ['lte15', 'lte20', 'lte40'] : null;
  const filtered = published
    .filter((item) => item.type === 'recipe')
    .filter((item) => (bucket ? bucket.includes(item.time_bucket) : true))
    .filter((item) => (fast === '1' ? item.total_minutes <= 20 : true))
    .filter((item) => (ing.length ? ing.every((name) => item.ingredients_main.includes(name)) : true))
    .filter((item) => (tool.length ? tool.every((name) => item.tools.includes(name)) : true))
    .filter((item) => matchesText(item, parsed))
    .sort(compareItems);

  if (!limit) {
    return { list: filtered.map(toSummary), total: filtered.length };
  }
  const page = slicePage(filtered, limit, cursor);
  return {
    list: page.list.map(toSummary),
    total: filtered.length,
    has_more: page.has_more,
    next_cursor: page.next_cursor,
  };
}

export function getById(id) {
  const item = byId.get(id);
  return item && item.status === 'published' ? item : null;
}

export function getPack(version) {
  // 版本命中直接短路：与 mongo 实现行为一致，304 路径不做全量组装
  if (Number(version) === metaVersion) {
    return { changed: false, pack: { version: metaVersion } };
  }
  const published = publishedOf();
  const tips = published.filter((item) => item.type === 'tip').sort(compareItems);
  const recipes = published.filter((item) => item.type === 'recipe').sort(compareItems);
  return {
    changed: true,
    pack: {
      version: metaVersion,
      tips: tips.map(toSummary),
      recipes: recipes.map(toSummary),
      cats: [
        { key: 'all', label: '全部', count: tips.length },
        ...['clean', 'wear', 'save', 'store', 'house', 'sos'].map((key) => ({
          key,
          label: tips.find((item) => item.cat === key)?.cat_label ?? key,
          count: tips.filter((item) => item.cat === key).length,
        })),
      ],
    },
  };
}
