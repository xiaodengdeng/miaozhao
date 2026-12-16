/** 列表分页：游标为 (发布时间, 权重, id) 的 keyset，新增内容不会导致翻页重复或漏条 */

export const MAX_LIMIT = 50;

/** 发布时间的毫秒值：published_at 优先，其次 created_at / updated_at，兼容字符串与 Date */
export const publishTimeOf = (item) => {
  if (typeof item?.sort_ts === 'number') return item.sort_ts;
  if (item?._publish_ts instanceof Date) return item._publish_ts.getTime();
  const raw = item?.published_at ?? item?.created_at ?? item?.updated_at;
  const ts = raw instanceof Date ? raw.getTime() : Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
};

/** 排序权重只在发布时间完全相同时兜底，保证同一批内容顺序稳定 */
export const sortWeightOf = (item) => item?._sort_weight ?? item?.sort_weight ?? 0;

export const encodeCursor = (item) =>
  Buffer.from(`${publishTimeOf(item)}:${sortWeightOf(item)}:${item.id}`, 'utf8').toString('base64url');

export function decodeCursor(value) {
  try {
    const raw = Buffer.from(value, 'base64url').toString('utf8');
    const first = raw.indexOf(':');
    const last = raw.lastIndexOf(':');
    if (first <= 0 || last <= first) return null;
    const ts = Number(raw.slice(0, first));
    const weight = Number(raw.slice(first + 1, last));
    const id = raw.slice(last + 1);
    if (!Number.isFinite(ts) || !Number.isFinite(weight) || !id) return null;
    return { ts, weight, id };
  } catch {
    return null;
  }
}

/** 与列表同序：发布时间降序；同一时间按权重降序、id 升序兜底，保证游标可复现 */
export const compareItems = (a, b) =>
  publishTimeOf(b) - publishTimeOf(a) ||
  sortWeightOf(b) - sortWeightOf(a) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const isAfter = (item, cursor) => {
  const ts = publishTimeOf(item);
  if (ts !== cursor.ts) return ts < cursor.ts;
  const weight = sortWeightOf(item);
  if (weight !== cursor.weight) return weight < cursor.weight;
  return item.id > cursor.id;
};

/** 内存驱动：对已排序列表切片，返回分页元信息 */
export function slicePage(sorted, limit, cursor) {
  const rest = cursor ? sorted.filter((item) => isAfter(item, cursor)) : sorted;
  const page = rest.slice(0, limit);
  return {
    list: page,
    has_more: rest.length > limit,
    next_cursor: rest.length > limit ? encodeCursor(page[page.length - 1]) : null,
  };
}
